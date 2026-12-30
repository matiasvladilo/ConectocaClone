// Manda un correo al cliente una sola vez: primero lo "reserva" en la base
// (correo_X_at = now() solo si estaba vacío), después lo envía; si el envío
// falla, libera la reserva. Sin Deno ni Supabase aquí: el index le pasa las
// operaciones (deps), así se prueba con node --test.
import type { ComprobantePago } from './comprobante.ts';
import { correoCancelado, correoCompra, correoEntregado, correoRecibido, type Correo, type DatosCorreo, type OpcionesCorreo } from './correos.ts';

export type TipoAviso = 'compra' | 'recibido' | 'entregado' | 'cancelado';
export type ResultadoAviso = 'enviado' | 'ya_enviado' | 'fallo';

export const COLUMNA_CORREO: Record<TipoAviso, string> = {
  compra: 'correo_compra_at',
  recibido: 'correo_recibido_at',
  entregado: 'correo_entregado_at',
  cancelado: 'correo_cancelado_at',
};

export interface FilaAviso {
  id: string;
  codigo: string;
  cliente_nombre: string;
  cliente_correo: string;
  fecha_retiro: string;
  total: number;
  items: { productId: string; nombre: string; cantidad: number; precioUnitario: number; subtotal: number; gratis?: boolean }[];
  entregado_at: string | null;
  local_profile_id: string;
}

export interface DepsAviso {
  /** update pedidos_web set <columna> = now() where id = $id and <columna> is null returning ... — null si ya estaba. */
  reservar(id: string, columna: string): Promise<FilaAviso | null>;
  /** Vuelve a dejar <columna> en null. */
  liberar(id: string, columna: string): Promise<void>;
  local(profileId: string): Promise<{ nombre: string; direccion: string; horario: string } | null>;
  enviar(to: string, correo: Correo, idempotencia: string): Promise<void>;
  /** Voucher de SumUp del pago del pedido (solo para el correo de compra). Opcional: sin él, el correo sale igual. */
  comprobante?(pedidoWebId: string, total: number): Promise<ComprobantePago | null>;
}

const PLANTILLA: Record<TipoAviso, (d: DatosCorreo, o: OpcionesCorreo) => Correo> = {
  compra: correoCompra,
  recibido: correoRecibido,
  entregado: correoEntregado,
  cancelado: correoCancelado,
};

/** Si SumUp no entrega el recibo, el comprobante de compra sale igual, sin ese recuadro. */
async function comprobanteSeguro(deps: DepsAviso, id: string, total: number): Promise<ComprobantePago | null> {
  if (!deps.comprobante) return null;
  try {
    return await deps.comprobante(id, total);
  } catch (err) {
    console.error('avisar: comprobante de pago', id, err);
    return null;
  }
}

export async function avisar(deps: DepsAviso, id: string, tipo: TipoAviso, opciones: OpcionesCorreo): Promise<ResultadoAviso> {
  const columna = COLUMNA_CORREO[tipo];
  let fila: FilaAviso | null;
  try {
    fila = await deps.reservar(id, columna);
  } catch (err) {
    console.error('avisar: reservar', tipo, err);
    return 'fallo';
  }
  if (!fila) return 'ya_enviado';

  try {
    const local = await deps.local(fila.local_profile_id);
    if (!local) throw new Error(`Sin web_locales para ${fila.local_profile_id}`);
    const datos: DatosCorreo = {
      codigo: fila.codigo,
      clienteNombre: fila.cliente_nombre,
      fechaRetiro: fila.fecha_retiro,
      total: fila.total,
      items: fila.items.map((i) => ({ nombre: i.nombre, cantidad: i.cantidad, subtotal: i.subtotal, ...(i.gratis ? { gratis: true } : {}) })),
      local,
      entregadoAt: fila.entregado_at,
      pago: tipo === 'compra' ? await comprobanteSeguro(deps, id, fila.total) : null,
    };
    await deps.enviar(fila.cliente_correo, PLANTILLA[tipo](datos, opciones), `${id}:${tipo}`);
    return 'enviado';
  } catch (err) {
    console.error('avisar: enviar', tipo, err);
    await deps.liberar(id, columna).catch((e) => console.error('avisar: liberar', tipo, e));
    return 'fallo';
  }
}
