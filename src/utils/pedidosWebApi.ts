import type { SupabaseClient } from '@supabase/supabase-js';
import { createClient } from './supabase/client';
import type { EstadoWeb, PasoLocal } from './pedidosWeb';
import { projectId } from './supabase/info';

/** gratis: la empanada de regalo de la promo "paga 5, lleva 6" (línea aparte a $0). */
export interface ItemPedidoWeb { productId: string; nombre: string; cantidad: number; precioUnitario: number; subtotal: number; gratis?: boolean }
export interface PedidoWebLocal {
  codigo: string; cliente_nombre: string; cliente_telefono: string; fecha_retiro: string; total: number;
  items: ItemPedidoWeb[]; estado: EstadoWeb; estado_pedido: string | null; entregado_at: string | null; created_at: string;
  recibido_at: string | null;
}
export interface ProductoWeb { product_id: string; nombre_publico: string; precio_publico: number; marca: string; dibujo: string; orden: number; activo: boolean; entra_promo: boolean; nombre_interno: string }
export interface LocalWeb { profile_id: string; nombre_cuenta: string; nombre_publico: string; direccion: string; horario: string; acepta_pedidos: boolean; orden: number; existe: boolean }
export interface AjustesWeb { hora_corte: string; dias_maximos: number; feriados: string[]; promo_activa: boolean }

/** El cliente compartido no lleva el esquema de la base: sin este tipo, TypeScript ve las tablas y RPCs como `never`. */
function db(): SupabaseClient {
  return createClient() as unknown as SupabaseClient;
}

const URL_PUERTA = `https://${projectId}.supabase.co/functions/v1/pedidos-web`;

/** "Recibido" y "Entregar" pasan por la puerta: marca el paso y le manda el correo al cliente. */
async function pasoLocal(paso: PasoLocal, codigo: string): Promise<{ correo: boolean }> {
  const { data } = await db().auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new Error('NO_AUTORIZADO');
  let r: Response;
  try {
    r = await fetch(`${URL_PUERTA}/local/${paso}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ codigo }),
    });
  } catch {
    throw new Error('SIN_CONEXION');
  }
  const cuerpo = (await r.json().catch(() => null)) as { error?: unknown; correo?: unknown } | null;
  if (!r.ok) throw new Error(typeof cuerpo?.error === 'string' ? cuerpo.error : 'ERROR_INTERNO');
  return { correo: cuerpo?.correo === true };
}

export const pedidosWebApi = {
  async listarLocal(desde: string): Promise<PedidoWebLocal[]> {
    const { data, error } = await db().rpc('listar_pedidos_web_local', { p_desde: desde, p_codigo: null });
    if (error) throw new Error('No se pudieron cargar los pedidos web');
    return (data ?? []) as PedidoWebLocal[];
  },

  async buscarLocal(codigo: string): Promise<PedidoWebLocal | null> {
    const { data, error } = await db().rpc('listar_pedidos_web_local', { p_desde: null, p_codigo: codigo });
    if (error) throw new Error('No se pudo buscar el código');
    return ((data ?? []) as PedidoWebLocal[])[0] ?? null;
  },

  /** Lanzan Error cuyo message es el código del servidor (CODIGO_NO_ENCONTRADO, YA_ENTREGADO:…, YA_RECIBIDO, etc.). */
  recibir(codigo: string): Promise<{ correo: boolean }> {
    return pasoLocal('recibir', codigo);
  },

  entregar(codigo: string): Promise<{ correo: boolean }> {
    return pasoLocal('entregar', codigo);
  },

  async localAceptaPedidos(profileId: string): Promise<boolean> {
    const { data, error } = await db().from('web_locales').select('acepta_pedidos').eq('profile_id', profileId).maybeSingle();
    if (error) return false;
    return Boolean(data?.acepta_pedidos);
  },

  async cargarAdmin(businessId: string): Promise<{ productos: ProductoWeb[]; locales: LocalWeb[]; ajustes: AjustesWeb }> {
    const sb = db();
    const [prods, cuentas, locales, ajustes] = await Promise.all([
      sb.from('web_productos').select('product_id, nombre_publico, precio_publico, marca, dibujo, orden, activo, entra_promo, products(name)').eq('business_id', businessId).order('orden'),
      // profiles solo deja leer el perfil propio: las cuentas de local las entrega una función solo para el admin.
      sb.rpc('cuentas_locales_web', { p_business: businessId }),
      sb.from('web_locales').select('profile_id, nombre_publico, direccion, horario, acepta_pedidos, orden').eq('business_id', businessId),
      sb.from('web_ajustes').select('hora_corte, dias_maximos, feriados, promo_activa').eq('business_id', businessId).maybeSingle(),
    ]);
    if (prods.error || cuentas.error || locales.error || ajustes.error) throw new Error('No se pudo cargar la configuración de pedidos web');
    const porPerfil = new Map((locales.data ?? []).map((l: any) => [l.profile_id, l]));
    return {
      productos: (prods.data ?? []).map((p: any) => ({ ...p, nombre_interno: p.products?.name ?? '' })),
      locales: (cuentas.data ?? []).map((c: any, i: number) => {
        const l: any = porPerfil.get(c.id);
        return l
          ? { ...l, nombre_cuenta: c.name, existe: true }
          : { profile_id: c.id, nombre_cuenta: c.name, nombre_publico: c.name.trim(), direccion: '', horario: '', acepta_pedidos: false, orden: i, existe: false };
      }),
      ajustes: ajustes.data
        ? { hora_corte: ajustes.data.hora_corte, dias_maximos: ajustes.data.dias_maximos, feriados: ajustes.data.feriados ?? [], promo_activa: ajustes.data.promo_activa === true }
        : { hora_corte: '18:00', dias_maximos: 14, feriados: [], promo_activa: false },
    };
  },

  async guardarProducto(p: Pick<ProductoWeb, 'product_id' | 'nombre_publico' | 'precio_publico' | 'activo' | 'entra_promo' | 'orden'>): Promise<void> {
    const { error } = await db().from('web_productos')
      .update({ nombre_publico: p.nombre_publico, precio_publico: p.precio_publico, activo: p.activo, entra_promo: p.entra_promo, orden: p.orden })
      .eq('product_id', p.product_id);
    if (error) throw new Error('No se pudo guardar la empanada');
  },

  async guardarLocal(businessId: string, l: Omit<LocalWeb, 'nombre_cuenta' | 'existe'>): Promise<void> {
    const { error } = await db().from('web_locales').upsert({ ...l, business_id: businessId }, { onConflict: 'profile_id' });
    if (error) throw new Error('No se pudo guardar el local');
  },

  async guardarAjustes(businessId: string, a: AjustesWeb): Promise<void> {
    const { error } = await db().from('web_ajustes').upsert({ ...a, business_id: businessId }, { onConflict: 'business_id' });
    if (error) throw new Error('No se pudieron guardar los ajustes');
  },
};
