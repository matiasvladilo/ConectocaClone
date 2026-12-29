// Reglas del pago con SumUp (sin Deno ni Supabase): modo, límites, huella y confirmación.
import type { Checkout } from './sumup.ts';
import type { PedidoRpc } from './logica.ts';

export const NEGOCIO_PRUEBA = 'a0171978-eff4-4416-938f-5501018b292f';
export const LIMITE_POR_EQUIPO = 10;
export const LIMITE_POR_CORREO = 5;
export const MINUTOS_INTENTO = 30;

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
  | { estado: 'no_encontrado' };

export interface DepsConfirmar {
  leerIntento(id: string): Promise<{ id: string; checkout_id: string | null; estado: string; total: number } | null>;
  obtenerCheckout(id: string): Promise<Checkout>;
  crearPedido(pagoId: string): Promise<PedidoRpcConId>;
  marcar(pagoId: string, estado: 'fallido' | 'vencido'): Promise<void>;
  avisarCompra(pedidoWebId: string): Promise<unknown>;
}

/**
 * Confirma un intento consultando a SumUp (nunca al navegador). La usan la web,
 * el aviso de SumUp y la consulta al retomar: crearPedido es idempotente, así
 * que si llegan juntas no se duplica nada.
 */
export async function confirmarPago(deps: DepsConfirmar, pagoId: string): Promise<Confirmacion> {
  const intento = await deps.leerIntento(pagoId);
  if (!intento || !intento.checkout_id) return { estado: 'no_encontrado' };

  if (intento.estado !== 'pagado') {
    const checkout = await deps.obtenerCheckout(intento.checkout_id);
    const decision = decidir(checkout, intento.total);
    if (decision === 'pendiente') return { estado: 'pendiente' };
    if (decision === 'monto_distinto') {
      console.error('confirmarPago: monto o moneda distintos', pagoId, checkout.amount, checkout.currency);
      await deps.marcar(pagoId, 'fallido');
      return { estado: 'fallido' };
    }
    if (decision === 'fallido') {
      await deps.marcar(pagoId, checkout.status === 'EXPIRED' ? 'vencido' : 'fallido');
      return { estado: 'fallido' };
    }
  }

  const pedido = await deps.crearPedido(pagoId);
  try {
    await deps.avisarCompra(pedido.pedidoWebId);
  } catch (err) {
    console.error('confirmarPago: correo de compra', err);
  }
  return { estado: 'pagado', pedido };
}
