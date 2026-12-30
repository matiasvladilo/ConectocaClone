// Reglas del pago con SumUp (sin Deno ni Supabase): modo, límites, huella y confirmación.
import type { Checkout } from './sumup.ts';
import type { PedidoRpc } from './logica.ts';

export const NEGOCIO_PRUEBA = 'a0171978-eff4-4416-938f-5501018b292f';
export const LIMITE_POR_EQUIPO = 10;
export const LIMITE_POR_CORREO = 5;
export const MINUTOS_INTENTO = 30;
/** Margen tras el vencimiento antes de dar por vencido un intento que SumUp aún muestra PENDING. */
const GRACIA_VENCIDO_MS = 5 * 60 * 1000;
export const LIMITE_BARRIDO = 20;
/** Un pago en 'revisar' se reintenta solo durante este tiempo; después lo resuelve una persona. */
export const MINUTOS_REINTENTO_REVISAR = 30;

export function reintentaHasta(revisarDesde: string): Date {
  return new Date(Date.parse(revisarDesde) + MINUTOS_REINTENTO_REVISAR * 60 * 1000);
}

/** El barrido revisa intentos creados entre hace 3 días y hace 35 minutos (ya vencidos). */
export function ventanaBarrido(ahora = new Date()): { desde: string; hasta: string } {
  return {
    desde: new Date(ahora.getTime() - 3 * 24 * 60 * 60 * 1000).toISOString(),
    hasta: new Date(ahora.getTime() - 35 * 60 * 1000).toISOString(),
  };
}

/** Uno a uno: el error de un intento se registra y no detiene a los demás. */
export async function barrer(ids: string[], confirmar: (pagoId: string) => Promise<unknown>): Promise<number> {
  for (const id of ids) {
    try {
      await confirmar(id);
    } catch (err) {
      console.error('barrido de pagos', id, err);
    }
  }
  return ids.length;
}

/** En prueba solo se opera sobre "La Oca Pruebas"; en real, nunca sobre ella. */
export function modoValido(modo: string | undefined, negocio: string): boolean {
  if (modo === 'prueba') return negocio === NEGOCIO_PRUEBA;
  if (modo === 'real') return negocio !== NEGOCIO_PRUEBA;
  return false;
}

export async function huella(ip: string, sal: string): Promise<string> {
  const datos = new TextEncoder().encode(`${sal}:${ip}`);
  const hash = await crypto.subtle.digest('SHA-256', datos);
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function ipDe(c: { forwarded?: string | null; real?: string | null }): string {
  const primero = (c.forwarded ?? '').split(',')[0].trim();
  return primero || (c.real ?? '').trim() || 'desconocido';
}

export function decidir(checkout: Checkout, total: number): 'pagado' | 'pendiente' | 'fallido' | 'monto_distinto' {
  if (checkout.status === 'PAID') {
    return checkout.currency === 'CLP' && Number(checkout.amount) === total ? 'pagado' : 'monto_distinto';
  }
  if (checkout.status === 'FAILED' || checkout.status === 'EXPIRED') return 'fallido';
  return 'pendiente';
}

export type PedidoRpcConId = PedidoRpc & { pedidoWebId: string };
export type Confirmacion =
  | { estado: 'pagado'; pedido: PedidoRpcConId }
  | { estado: 'pendiente' }
  | { estado: 'fallido' }
  /** SumUp cobró pero no hay pedido: lo resuelve una persona (se reintenta solo los primeros 30 minutos). */
  | { estado: 'revisar' }
  | { estado: 'no_encontrado' };

export interface DepsConfirmar {
  leerIntento(id: string): Promise<{ id: string; checkout_id: string | null; estado: string; total: number; valido_hasta: string; revisar_desde: string | null } | null>;
  obtenerCheckout(id: string): Promise<Checkout>;
  crearPedido(pagoId: string): Promise<PedidoRpcConId>;
  marcar(pagoId: string, estado: 'fallido' | 'vencido'): Promise<void>;
  /** true solo la primera vez que el intento pasa a 'revisar'. */
  marcarRevisar(pagoId: string, problema: string): Promise<boolean>;
  alertarAdmin(pagoId: string, problema: string): Promise<unknown>;
  avisarCompra(pedidoWebId: string): Promise<unknown>;
}

/** Marca el intento para revisión y, solo la primera vez, avisa. Devuelve si fue la primera. */
async function pasarARevisar(deps: DepsConfirmar, pagoId: string, problema: string): Promise<boolean> {
  const primera = await deps.marcarRevisar(pagoId, problema);
  if (primera) {
    try {
      await deps.alertarAdmin(pagoId, problema);
    } catch (err) {
      console.error('confirmarPago: aviso al admin', pagoId, err);
    }
  }
  return primera;
}

/**
 * Confirma un intento consultando a SumUp (nunca al navegador). La usan la web,
 * el aviso de SumUp, el barrido y la consulta al retomar: crearPedido es
 * idempotente, así que si llegan juntas no se duplica nada.
 */
export async function confirmarPago(deps: DepsConfirmar, pagoId: string, ahora = new Date()): Promise<Confirmacion> {
  const intento = await deps.leerIntento(pagoId);
  if (!intento || !intento.checkout_id) return { estado: 'no_encontrado' };
  // Pasado el plazo (o sin fecha) ya avisamos al admin: no se reintenta más.
  if (intento.estado === 'revisar' && (!intento.revisar_desde || ahora.getTime() > reintentaHasta(intento.revisar_desde).getTime())) {
    return { estado: 'revisar' };
  }

  if (intento.estado !== 'pagado') {
    const checkout = await deps.obtenerCheckout(intento.checkout_id);
    const decision = decidir(checkout, intento.total);
    if (decision === 'monto_distinto') {
      console.error('confirmarPago: monto o moneda distintos', pagoId, checkout.amount, checkout.currency);
      await pasarARevisar(deps, pagoId, 'SumUp cobró un monto o moneda distintos');
      return { estado: 'revisar' };
    }
    if (decision !== 'pagado') {
      // Ya hubo un cobro: nunca se invita a pagar de nuevo.
      if (intento.estado === 'revisar') return { estado: 'revisar' };
      if (decision === 'fallido') {
        await deps.marcar(pagoId, checkout.status === 'EXPIRED' ? 'vencido' : 'fallido');
        return { estado: 'fallido' };
      }
      if (checkout.status === 'PENDING' && ahora.getTime() - Date.parse(intento.valido_hasta) > GRACIA_VENCIDO_MS) {
        await deps.marcar(pagoId, 'vencido');
        return { estado: 'fallido' };
      }
      return { estado: 'pendiente' };
    }
  }

  let pedido: PedidoRpcConId;
  try {
    pedido = await deps.crearPedido(pagoId);
  } catch (err) {
    console.error('confirmarPago: crear el pedido', pagoId, err);
    // Los errores de Supabase no son instancias de Error, pero traen message.
    const problema = String((err as { message?: unknown } | null)?.message ?? err).slice(0, 200);
    if (await pasarARevisar(deps, pagoId, problema)) return { estado: 'revisar' };
    // No se marcó: o ya estaba en revisión, o una confirmación paralela sí creó el pedido.
    if ((await deps.leerIntento(pagoId))?.estado !== 'pagado') return { estado: 'revisar' };
    pedido = await deps.crearPedido(pagoId);
  }
  try {
    await deps.avisarCompra(pedido.pedidoWebId);
  } catch (err) {
    console.error('confirmarPago: correo de compra', err);
  }
  return { estado: 'pagado', pedido };
}
