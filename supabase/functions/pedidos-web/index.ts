// Puerta pública de la web de pedidos de La Oca (LaOcaWeb).
// La web: leer el catálogo y registrar una compra (sin sesión), sobre el
// negocio de PEDIDOS_WEB_BUSINESS_ID. La app Conectoca: "Recibido" y
// "Entregar" de la sección Clientes, con la sesión del local.
// Cada paso le manda un correo al cliente (correos.ts / avisos.ts).
// Se despliega con verify_jwt = false: la web la llama sin sesión; las rutas
// del local validan el token llamando a la base con él.
import { Hono, type Context } from 'npm:hono@4.12.5';
import { cors } from 'npm:hono@4.12.5/cors';
import { bodyLimit } from 'npm:hono@4.12.5/body-limit';
import { createClient } from 'jsr:@supabase/supabase-js@2';
import {
  ORIGENES_APP, armarCatalogo, codigoEntrada, entradaPedido, errorDesdeRpc, errorLocal, listaOrigenes, origenPermitido,
  respuestaPedido, tokenDe, type PedidoRpc,
} from './logica.ts';
import { avisar, type DepsAviso, type FilaAviso, type TipoAviso } from './avisos.ts';
import { enviarCorreo, type OpcionesCorreo } from './correos.ts';

function requerida(nombre: string): string {
  const v = Deno.env.get(nombre)?.trim();
  if (!v) throw new Error(`Falta la variable de entorno ${nombre}`);
  return v;
}

const URL_SUPABASE = requerida('SUPABASE_URL');
const CLAVE_ANONIMA = requerida('SUPABASE_ANON_KEY');
const negocio = requerida('PEDIDOS_WEB_BUSINESS_ID');
const origenes = [
  ...listaOrigenes(Deno.env.get('PEDIDOS_WEB_ORIGENES')),
  ...listaOrigenes(Deno.env.get('APP_PUBLIC_URL')),
  ...ORIGENES_APP,
];
const supabase = createClient(URL_SUPABASE, requerida('SUPABASE_SERVICE_ROLE_KEY'), {
  auth: { persistSession: false, autoRefreshToken: false },
});

const opcionesCorreo: OpcionesCorreo = {
  logoUrl: `${URL_SUPABASE}/storage/v1/object/public/make-6d979413-products/marca/la-oca-correo.png`,
  urlPedidos: Deno.env.get('PEDIDOS_WEB_URL')?.trim() || null,
};
const claveResend = Deno.env.get('RESEND_API_KEY')?.trim() ?? '';
const COLUMNAS_AVISO = 'id, codigo, cliente_nombre, cliente_correo, fecha_retiro, total, items, entregado_at, local_profile_id';

const depsAviso: DepsAviso = {
  async reservar(id, columna) {
    const { data, error } = await supabase.from('pedidos_web')
      .update({ [columna]: new Date().toISOString() })
      .eq('id', id).is(columna, null)
      .select(COLUMNAS_AVISO).maybeSingle();
    if (error) throw error;
    return data as FilaAviso | null;
  },
  async liberar(id, columna) {
    const { error } = await supabase.from('pedidos_web').update({ [columna]: null }).eq('id', id);
    if (error) throw error;
  },
  async local(profileId) {
    const { data, error } = await supabase.from('web_locales').select('nombre_publico, direccion, horario').eq('profile_id', profileId).maybeSingle();
    if (error) throw error;
    return data ? { nombre: data.nombre_publico, direccion: data.direccion, horario: data.horario } : null;
  },
  enviar: (to, correo, idempotencia) => enviarCorreo(claveResend, to, correo, fetch, idempotencia),
};

const app = new Hono();

app.use('/pedidos-web/*', cors({
  origin: (origen) => (origenPermitido(origen, origenes) ? origen : undefined),
  allowHeaders: ['Content-Type', 'Authorization'],
  allowMethods: ['GET', 'POST', 'OPTIONS'],
  maxAge: 600,
}));

app.get('/pedidos-web/catalogo', async (c) => {
  const [productos, locales, ajustes] = await Promise.all([
    supabase.from('web_productos').select('product_id, nombre_publico, marca, dibujo, precio_publico, products!inner(archived_at, paused_at)')
      .eq('business_id', negocio).eq('activo', true).is('products.archived_at', null).is('products.paused_at', null).order('orden'),
    supabase.from('web_locales').select('profile_id, nombre_publico, direccion, horario')
      .eq('business_id', negocio).eq('acepta_pedidos', true).order('orden'),
    supabase.from('web_ajustes').select('hora_corte, dias_maximos, zona_horaria, feriados').eq('business_id', negocio).maybeSingle(),
  ]);
  if (productos.error || locales.error || ajustes.error || !ajustes.data) {
    console.error('catalogo', productos.error ?? locales.error ?? ajustes.error ?? 'sin web_ajustes');
    return c.json({ error: 'ERROR_INTERNO', mensaje: 'No pudimos cargar las empanadas.' }, 500);
  }
  return c.json(armarCatalogo(productos.data as any, locales.data as any, ajustes.data as any), 200, { 'Cache-Control': 'public, max-age=60' });
});

const limiteCuerpo = bodyLimit({
  maxSize: 16 * 1024,
  onError: (c) => c.json({ error: 'DATOS_INVALIDOS', mensaje: 'Revisa los datos del pedido.' }, 413),
});

app.post('/pedidos-web/pedidos', limiteCuerpo, async (c) => {
  const entrada = entradaPedido(await c.req.json().catch(() => null));
  if (!entrada) return c.json({ error: 'DATOS_INVALIDOS', mensaje: 'Revisa los datos del pedido.' }, 400);

  const { data, error } = await supabase.rpc('crear_pedido_web', { p_business: negocio, p_pedido: entrada });
  if (error) {
    const r = errorDesdeRpc(error.message ?? '');
    if (r.status === 500) console.error('crear_pedido_web', error);
    return c.json({ error: r.error, mensaje: r.mensaje }, r.status);
  }
  if (!data) {
    console.error('crear_pedido_web', 'respuesta vacía');
    return c.json({ error: 'ERROR_INTERNO', mensaje: 'No pudimos registrar tu pedido. Intenta de nuevo.' }, 500);
  }

  // Correo 1. Un reintento con el mismo pagoRef devuelve el mismo pedido y la reserva evita mandarlo de nuevo.
  // Si falla, la compra igual queda registrada: la respuesta a la web no cambia.
  const pedido = data as PedidoRpc;
  const { data: fila, error: errFila } = await supabase.from('pedidos_web').select('id')
    .eq('business_id', negocio).eq('codigo', pedido.codigoRetiro).maybeSingle();
  if (errFila || !fila) console.error('correo compra: no se encontró el pedido', pedido.codigoRetiro, errFila);
  else await avisar(depsAviso, fila.id, 'compra', opcionesCorreo);

  return c.json(respuestaPedido(pedido), 201);
});

const limiteLocal = bodyLimit({
  maxSize: 1024,
  onError: (c) => c.json({ error: 'DATOS_INVALIDOS' }, 413),
});

async function pasoLocal(c: Context, rpc: 'recibir_pedido_web' | 'entregar_pedido_web', tipo: TipoAviso) {
  const token = tokenDe(c.req.header('Authorization'));
  if (!token) return c.json({ error: 'NO_AUTORIZADO' }, 401);
  const codigo = codigoEntrada(await c.req.json().catch(() => null));
  if (!codigo) return c.json({ error: 'DATOS_INVALIDOS' }, 400);

  // La base decide con auth.uid() si este local puede tocar este pedido.
  const comoLocal = createClient(URL_SUPABASE, CLAVE_ANONIMA, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await comoLocal.rpc(rpc, { p_codigo: codigo });
  if (error) {
    const r = errorLocal(error.message ?? '');
    if (r.status === 500) console.error(rpc, error);
    return c.json({ error: r.error }, r.status);
  }
  const id = (data as { id?: string } | null)?.id;
  const resultado = id ? await avisar(depsAviso, id, tipo, opcionesCorreo) : 'fallo';
  return c.json({ ok: true, correo: resultado !== 'fallo' }, 200);
}

app.post('/pedidos-web/local/recibir', limiteLocal, (c) => pasoLocal(c, 'recibir_pedido_web', 'recibido'));
app.post('/pedidos-web/local/entregar', limiteLocal, (c) => pasoLocal(c, 'entregar_pedido_web', 'entregado'));

app.notFound((c) => c.json({ error: 'NO_ENCONTRADO', mensaje: 'Ruta no encontrada.' }, 404));

app.onError((err, c) => {
  console.error('pedidos-web', err);
  return c.json({ error: 'ERROR_INTERNO', mensaje: 'Algo falló. Intenta de nuevo.' }, 500);
});

Deno.serve(app.fetch);
