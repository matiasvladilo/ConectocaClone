// Lógica pura de la puerta de la web de pedidos (sin Deno ni Supabase): se
// prueba con node --test.

export interface EntradaPago {
  items: { empanadaId: string; cantidad: number }[];
  localId: string;
  fechaRetiro: string;
  cliente: { nombre: string; correo: string; telefono: string };
}

const LOCAL_DEV = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;
const MAX_LINEAS = 50;

/** Largo máximo (ya sin espacios en los extremos) de cada texto que manda la web. */
export const LIMITES = {
  nombre: 80,
  correo: 254,
  telefono: 20,
  localId: 64,
  fechaRetiro: 10,
  empanadaId: 64,
} as const;

export function origenPermitido(origen: string, permitidos: string[]): boolean {
  if (!origen) return false;
  return LOCAL_DEV.test(origen) || permitidos.includes(origen);
}

export function listaOrigenes(raw: string | undefined | null): string[] {
  return (raw ?? '').split(',').map((s) => s.trim().replace(/\/+$/, '')).filter(Boolean);
}

const texto = (v: unknown) => (typeof v === 'string' ? v : '');

/** Copia solo lo que la RPC necesita. Precios y totales de la web se descartan. */
export function entradaPago(cuerpo: unknown): EntradaPago | null {
  if (!cuerpo || typeof cuerpo !== 'object') return null;
  const c = cuerpo as Record<string, any>;
  if (!Array.isArray(c.items) || c.items.length === 0 || c.items.length > MAX_LINEAS) return null;
  if (!c.cliente || typeof c.cliente !== 'object') return null;
  const entrada: EntradaPago = {
    items: c.items.map((i: any) => ({ empanadaId: texto(i?.empanadaId), cantidad: Number(i?.cantidad) })),
    localId: texto(c.localId),
    fechaRetiro: texto(c.fechaRetiro),
    cliente: { nombre: texto(c.cliente.nombre), correo: texto(c.cliente.correo), telefono: texto(c.cliente.telefono) },
  };
  return dentroDeLimites(entrada) ? entrada : null;
}

function dentroDeLimites(e: EntradaPago): boolean {
  const cabe = (v: string, campo: keyof typeof LIMITES) => v.trim().length <= LIMITES[campo];
  return cabe(e.cliente.nombre, 'nombre') && cabe(e.cliente.correo, 'correo') && cabe(e.cliente.telefono, 'telefono')
    && cabe(e.localId, 'localId') && cabe(e.fechaRetiro, 'fechaRetiro')
    && e.items.every((i) => cabe(i.empanadaId, 'empanadaId'));
}

export interface RespuestaError { status: 400 | 409 | 500; error: string; mensaje: string }

const MENSAJES: Record<string, Omit<RespuestaError, 'error'>> = {
  FECHA_NO_DISPONIBLE: { status: 409, mensaje: 'El día que elegiste ya no está disponible. Elige otro día.' },
  LOCAL_NO_DISPONIBLE: { status: 409, mensaje: 'Ese local no está recibiendo pedidos web ahora. Elige otro local.' },
  PRODUCTO_NO_DISPONIBLE: { status: 409, mensaje: 'Una de las empanadas ya no está disponible. Revisa tu pedido.' },
  DATOS_INVALIDOS: { status: 400, mensaje: 'Revisa los datos del pedido.' },
};

export function errorDesdeRpc(mensajeRpc: string): RespuestaError {
  const codigo = /^(STOCK_INSUFICIENTE|CATEGORIA_NO_PERMITIDA)/.test(mensajeRpc) ? 'PRODUCTO_NO_DISPONIBLE' : mensajeRpc;
  const conocido = MENSAJES[codigo];
  if (conocido) return { status: conocido.status, error: codigo, mensaje: conocido.mensaje };
  return { status: 500, error: 'ERROR_INTERNO', mensaje: 'No pudimos registrar tu pedido. Intenta de nuevo.' };
}

export function armarCatalogo(
  productos: { product_id: string; nombre_publico: string; marca: string; dibujo: string; precio_publico: number; entra_promo?: boolean }[],
  locales: { profile_id: string; nombre_publico: string; direccion: string; horario: string }[],
  ajustes: { hora_corte: string; dias_maximos: number; zona_horaria: string; feriados: string[]; promo_activa?: boolean },
) {
  return {
    empanadas: productos.map((p) => ({
      id: p.product_id, nombre: p.nombre_publico, marca: p.marca, imagen: `/empanadas/${p.dibujo}.svg`, precio: p.precio_publico,
      entraPromo: p.entra_promo !== false,
    })),
    locales: locales.map((l) => ({
      id: l.profile_id, nombre: l.nombre_publico, direccion: l.direccion, horario: l.horario, aceptaPedidosWeb: true,
    })),
    config: {
      horaCorte: ajustes.hora_corte, diasMaximos: ajustes.dias_maximos, zonaHoraria: ajustes.zona_horaria, feriados: [...ajustes.feriados],
      // Promo "paga 5, lleva 6": por cada 6 empanadas que entran, una gratis. null = apagada.
      promo: ajustes.promo_activa ? { lleva: 6, paga: 5 } : null,
    },
  };
}

export interface PedidoRpc {
  codigoRetiro: string;
  fechaRetiro: string;
  total: number;
  localId: string;
  items: { productId: string; nombre: string; cantidad: number; precioUnitario: number; subtotal: number; gratis?: boolean }[];
}

/** Lo que devuelve crear_pedido_web, con los nombres que usa la web. */
export function respuestaPedido(d: PedidoRpc) {
  return {
    codigoRetiro: d.codigoRetiro,
    fechaRetiro: d.fechaRetiro,
    total: d.total,
    localId: d.localId,
    items: d.items.map((i) => ({
      empanadaId: i.productId, nombre: i.nombre, cantidad: i.cantidad, precioUnitario: i.precioUnitario, subtotal: i.subtotal,
      ...(i.gratis ? { gratis: true } : {}),
    })),
  };
}

/** Orígenes de la app Conectoca en el celular (constantes de Capacitor: iOS y Android). */
export const ORIGENES_APP = ['capacitor://localhost', 'https://localhost'];

export function tokenDe(cabecera: string | undefined | null): string | null {
  const m = /^Bearer\s+(\S+)$/i.exec((cabecera ?? '').trim());
  return m ? m[1] : null;
}

export function codigoEntrada(cuerpo: unknown): string | null {
  const c = (cuerpo as { codigo?: unknown } | null)?.codigo;
  if (typeof c !== 'string') return null;
  const t = c.trim();
  return t && t.length <= 20 ? t : null;
}

/** Rechazos de recibir_pedido_web / entregar_pedido_web → respuesta HTTP. */
export function errorLocal(mensajeRpc: string): { status: 401 | 404 | 409 | 500; error: string } {
  const m = mensajeRpc.trim();
  if (m === 'CODIGO_NO_ENCONTRADO') return { status: 404, error: m };
  if (['AUN_NO_LLEGA', 'PEDIDO_CANCELADO', 'YA_RECIBIDO', 'NO_RECIBIDO'].includes(m) || m.startsWith('YA_ENTREGADO:')) return { status: 409, error: m };
  if (m === 'NO_AUTORIZADO' || /jwt/i.test(m)) return { status: 401, error: 'NO_AUTORIZADO' };
  return { status: 500, error: 'ERROR_INTERNO' };
}

export function esJson(tipo: string | undefined | null): boolean {
  return (tipo ?? '').split(';')[0].trim().toLowerCase() === 'application/json';
}

/** Comparación de largo fijo: no corta en el primer carácter distinto. */
export function mismoSecreto(recibido: string | undefined | null, esperado: string): boolean {
  const a = recibido ?? '';
  if (!a || !esperado || a.length !== esperado.length) return false;
  let distinto = 0;
  for (let i = 0; i < a.length; i++) distinto |= a.charCodeAt(i) ^ esperado.charCodeAt(i);
  return distinto === 0;
}
