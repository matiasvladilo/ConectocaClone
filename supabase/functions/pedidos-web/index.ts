// Puerta pública de la web de pedidos de La Oca (LaOcaWeb).
// Solo dos operaciones: leer el catálogo y registrar una compra. Opera sobre el
// negocio de PEDIDOS_WEB_BUSINESS_ID (nunca sobre uno que mande la web).
// Se despliega con verify_jwt = false: la web la llama sin sesión.
import { Hono } from 'npm:hono@4.12.5';
import { cors } from 'npm:hono@4.12.5/cors';
import { bodyLimit } from 'npm:hono@4.12.5/body-limit';
import { createClient } from 'jsr:@supabase/supabase-js@2';
import { armarCatalogo, entradaPedido, errorDesdeRpc, listaOrigenes, origenPermitido, respuestaPedido, type PedidoRpc } from './logica.ts';

function requerida(nombre: string): string {
  const v = Deno.env.get(nombre)?.trim();
  if (!v) throw new Error(`Falta la variable de entorno ${nombre}`);
  return v;
}

const negocio = requerida('PEDIDOS_WEB_BUSINESS_ID');
const origenes = listaOrigenes(Deno.env.get('PEDIDOS_WEB_ORIGENES'));
const supabase = createClient(requerida('SUPABASE_URL'), requerida('SUPABASE_SERVICE_ROLE_KEY'), {
  auth: { persistSession: false, autoRefreshToken: false },
});

const app = new Hono();

app.use('/pedidos-web/*', cors({
  origin: (origen) => (origenPermitido(origen, origenes) ? origen : undefined),
  allowHeaders: ['Content-Type'],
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
  return c.json(respuestaPedido(data as PedidoRpc), 201);
});

app.notFound((c) => c.json({ error: 'NO_ENCONTRADO', mensaje: 'Ruta no encontrada.' }, 404));

app.onError((err, c) => {
  console.error('pedidos-web', err);
  return c.json({ error: 'ERROR_INTERNO', mensaje: 'Algo falló. Intenta de nuevo.' }, 500);
});

Deno.serve(app.fetch);
