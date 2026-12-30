// Puerta pública de la web de pedidos de La Oca (LaOcaWeb), sobre el negocio
// de PEDIDOS_WEB_BUSINESS_ID.
// La web: catálogo, iniciar y confirmar el pago (SumUp), sin sesión.
// SumUp: aviso de cambio de estado. La base: aviso interno de cancelación y barrido.
// La app Conectoca: "Recibido" y "Entregar" de la sección Clientes, con la
// sesión del local.
// Cada paso le manda un correo al cliente (correos.ts / avisos.ts).
// Se despliega con verify_jwt = false: la web la llama sin sesión; las rutas
// del local validan el token llamando a la base con él.
import { Hono, type Context } from 'npm:hono@4.12.5';
import { cors } from 'npm:hono@4.12.5/cors';
import { bodyLimit } from 'npm:hono@4.12.5/body-limit';
import { createClient } from 'jsr:@supabase/supabase-js@2';
import {
  ORIGENES_APP, armarCatalogo, codigoEntrada, entradaPago, errorDesdeRpc, errorLocal, esJson, listaOrigenes, mismoSecreto,
  origenPermitido, respuestaPedido, tokenDe,
} from './logica.ts';
import { avisar, type DepsAviso, type FilaAviso, type TipoAviso } from './avisos.ts';
import { RESPONDER_A, correoRevisar, enviarCorreo, type OpcionesCorreo } from './correos.ts';
import { crearClienteSumUp } from './sumup.ts';
import { comprobanteDesdeRecibo, transaccionDe } from './comprobante.ts';
import {
  LIMITE_BARRIDO, LIMITE_POR_CORREO, LIMITE_POR_EQUIPO, MINUTOS_INTENTO, barrer, confirmarPago, huella, ipDe, modoValido,
  ventanaBarrido,
  reintentaHasta,
  type DepsConfirmar, type PedidoRpcConId,
} from './pagos.ts';

function requerida(nombre: string): string {
  const v = Deno.env.get(nombre)?.trim();
  if (!v) throw new Error(`Falta la variable de entorno ${nombre}`);
  return v;
}

const URL_SUPABASE = requerida('SUPABASE_URL');
const URL_AVISO_SUMUP = `${URL_SUPABASE}/functions/v1/pedidos-web/sumup/aviso`;
const CLAVE_ANONIMA = requerida('SUPABASE_ANON_KEY');
const negocio = requerida('PEDIDOS_WEB_BUSINESS_ID');
const modo = Deno.env.get('PEDIDOS_WEB_MODO')?.trim();
if (!modoValido(modo, negocio)) {
  throw new Error('PEDIDOS_WEB_MODO y PEDIDOS_WEB_BUSINESS_ID no cuadran (prueba = La Oca Pruebas; real = otro negocio)');
}
const secretoInterno = requerida('PEDIDOS_WEB_SECRETO_INTERNO');
const codigoComercio = requerida('SUMUP_MERCHANT_CODE');
const sumup = crearClienteSumUp(requerida('SUMUP_API_KEY'));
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
  // Empresa que cobra (la del RUT de la cuenta de SumUp), en el comprobante de pago del correo de compra.
  emisor: {
    razonSocial: Deno.env.get('PEDIDOS_WEB_RAZON_SOCIAL')?.trim() || null,
    rut: Deno.env.get('PEDIDOS_WEB_RUT')?.trim() || null,
    direccion: Deno.env.get('PEDIDOS_WEB_DIRECCION')?.trim() || null,
  },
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
  async comprobante(pedidoWebId, total) {
    const { data, error } = await supabase.from('pagos_web').select('checkout_id')
      .eq('pedido_web_id', pedidoWebId).eq('estado', 'pagado').maybeSingle();
    if (error) throw error;
    if (!data?.checkout_id) return null;
    const transaccion = transaccionDe(await sumup.obtenerCheckout(data.checkout_id));
    if (!transaccion) return null;
    return comprobanteDesdeRecibo(await sumup.obtenerRecibo(transaccion, codigoComercio), total);
  },
};

const depsConfirmar: DepsConfirmar = {
  async leerIntento(id) {
    const { data, error } = await supabase.from('pagos_web').select('id, checkout_id, estado, total, valido_hasta, revisar_desde')
      .eq('id', id).eq('business_id', negocio).maybeSingle();
    if (error) throw error;
    return data;
  },
  obtenerCheckout: (id) => sumup.obtenerCheckout(id),
  async crearPedido(pagoId) {
    const { data, error } = await supabase.rpc('crear_pedido_web_pagado', { p_pago: pagoId });
    if (error) throw error;
    return data as PedidoRpcConId;
  },
  async marcar(pagoId, estado) {
    const { error } = await supabase.from('pagos_web').update({ estado }).eq('id', pagoId).eq('estado', 'pendiente');
    if (error) throw error;
  },
  async marcarRevisar(pagoId, problema) {
    const { data, error } = await supabase.rpc('marcar_pago_web_revisar', { p_pago: pagoId, p_problema: problema });
    if (error) throw error;
    return data === true;
  },
  async alertarAdmin(pagoId, problema) {
    const { data, error } = await supabase.from('pagos_web').select('checkout_id, total, correo, revisar_desde').eq('id', pagoId).single();
    if (error) throw error;
    const hasta = reintentaHasta(data.revisar_desde ?? new Date().toISOString()).toISOString();
    const correo = correoRevisar({ pagoId, checkoutId: data.checkout_id ?? '', total: data.total, correo: data.correo, problema, reintentaHasta: hasta });
    await enviarCorreo(claveResend, RESPONDER_A, correo, fetch, `revisar:${pagoId}`);
  },
  avisarCompra: (pedidoWebId) => avisar(depsAviso, pedidoWebId, 'compra', opcionesCorreo),
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function responderConfirmacion(c: Context) {
  const pagoId = c.req.param('pagoId') ?? '';
  if (!UUID.test(pagoId)) return c.json({ estado: 'no_encontrado' }, 404);
  const r = await confirmarPago(depsConfirmar, pagoId);
  if (r.estado === 'no_encontrado') return c.json(r, 404);
  if (r.estado === 'pagado') return c.json({ estado: 'pagado', pedido: respuestaPedido(r.pedido) }, 200);
  return c.json(r, 200);
}

const app = new Hono();

app.use('/pedidos-web/*', cors({
  origin: (origen) => (origenPermitido(origen, origenes) ? origen : undefined),
  allowHeaders: ['Content-Type', 'Authorization'],
  allowMethods: ['GET', 'POST', 'OPTIONS'],
  maxAge: 600,
}));

app.get('/pedidos-web/catalogo', async (c) => {
  const [productos, locales, ajustes] = await Promise.all([
    supabase.from('web_productos').select('product_id, nombre_publico, marca, dibujo, precio_publico, entra_promo, products!inner(archived_at, paused_at)')
      .eq('business_id', negocio).eq('activo', true).is('products.archived_at', null).is('products.paused_at', null).order('orden'),
    supabase.from('web_locales').select('profile_id, nombre_publico, direccion, horario')
      .eq('business_id', negocio).eq('acepta_pedidos', true).order('orden'),
    supabase.from('web_ajustes').select('hora_corte, dias_maximos, zona_horaria, feriados, promo_activa').eq('business_id', negocio).maybeSingle(),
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

app.post('/pedidos-web/pagos', limiteCuerpo, async (c) => {
  if (!esJson(c.req.header('Content-Type'))) return c.json({ error: 'DATOS_INVALIDOS', mensaje: 'Revisa los datos del pedido.' }, 415);
  const entrada = entradaPago(await c.req.json().catch(() => null));
  if (!entrada) return c.json({ error: 'DATOS_INVALIDOS', mensaje: 'Revisa los datos del pedido.' }, 400);

  const origen = await huella(ipDe({ forwarded: c.req.header('x-forwarded-for'), real: c.req.header('x-real-ip') }), secretoInterno);
  const correo = entrada.cliente.correo.trim().toLowerCase();
  const haceUnaHora = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  const [porEquipo, porCorreo] = await Promise.all([
    supabase.from('pagos_web').select('id', { count: 'exact', head: true }).eq('origen', origen).gte('created_at', haceUnaHora),
    supabase.from('pagos_web').select('id', { count: 'exact', head: true }).eq('correo', correo).gte('created_at', haceUnaHora),
  ]);
  if (porEquipo.error || porCorreo.error) throw porEquipo.error ?? porCorreo.error;
  if ((porEquipo.count ?? 0) >= LIMITE_POR_EQUIPO || (porCorreo.count ?? 0) >= LIMITE_POR_CORREO) {
    return c.json({ error: 'DEMASIADOS_INTENTOS', mensaje: 'Hiciste muchos intentos. Espera un rato y vuelve a intentarlo.' }, 429);
  }

  const { data: valorizado, error } = await supabase.rpc('valorizar_pedido_web', { p_business: negocio, p_pedido: entrada });
  if (error) {
    const r = errorDesdeRpc(error.message ?? '');
    if (r.status === 500) console.error('valorizar_pedido_web', error);
    return c.json({ error: r.error, mensaje: r.mensaje }, r.status);
  }

  const pagoId = crypto.randomUUID();
  const validoHasta = new Date(Date.now() + MINUTOS_INTENTO * 60 * 1000).toISOString();
  const total = Number(valorizado.total);
  const { error: errInsert } = await supabase.from('pagos_web').insert({
    id: pagoId, business_id: negocio, estado: 'pendiente', pedido: valorizado, total, correo, origen, valido_hasta: validoHasta,
  });
  if (errInsert) throw errInsert;

  let checkoutId: string;
  try {
    const checkout = await sumup.crearCheckout({
      referencia: pagoId, monto: total, codigoComercio, descripcion: 'Pedido web La Oca', urlAviso: URL_AVISO_SUMUP, validoHasta,
    });
    checkoutId = checkout.id;
  } catch (err) {
    console.error('crearCheckout', err);
    await supabase.from('pagos_web').update({ estado: 'fallido' }).eq('id', pagoId);
    return c.json({ error: 'PAGO_NO_DISPONIBLE', mensaje: 'No pudimos iniciar el pago. Intenta de nuevo en un momento.' }, 502);
  }
  const { error: errChk } = await supabase.from('pagos_web').update({ checkout_id: checkoutId }).eq('id', pagoId);
  if (errChk) throw errChk;

  return c.json({ pagoId, checkoutId, total, descuento: Number(valorizado.descuento ?? 0), items: valorizado.items, fechaRetiro: valorizado.fechaRetiro }, 201);
});

app.post('/pedidos-web/pagos/:pagoId/confirmar', responderConfirmacion);
app.get('/pedidos-web/pagos/:pagoId', responderConfirmacion);

// SumUp no manda Origin ni firma: se ignora el cuerpo salvo el id y siempre se re-consulta el checkout.
app.post('/pedidos-web/sumup/aviso', limiteLocal, async (c) => {
  const cuerpo = await c.req.json().catch(() => null) as { event_type?: unknown; id?: unknown } | null;
  if (cuerpo?.event_type !== 'CHECKOUT_STATUS_CHANGED' || typeof cuerpo.id !== 'string' || cuerpo.id.length > 100) {
    return c.body(null, 204);
  }
  const { data, error } = await supabase.from('pagos_web').select('id').eq('checkout_id', cuerpo.id).eq('business_id', negocio).maybeSingle();
  if (error) { console.error('aviso SumUp: buscar intento', error); return c.body(null, 500); }
  if (!data) return c.body(null, 204);
  try {
    const r = await confirmarPago(depsConfirmar, data.id);
    // 500 en 'revisar': SumUp reintenta y un fallo pasajero se recupera solo.
    return c.body(null, r.estado === 'revisar' ? 500 : 204);
  } catch (err) {
    console.error('aviso SumUp: confirmar', err);
    return c.body(null, 500);
  }
});

app.post('/pedidos-web/interno/cancelado', limiteLocal, async (c) => {
  if (!mismoSecreto(c.req.header('x-secreto-interno'), secretoInterno)) return c.json({ error: 'NO_AUTORIZADO' }, 401);
  const cuerpo = await c.req.json().catch(() => null) as { pedidoWebId?: unknown } | null;
  const id = typeof cuerpo?.pedidoWebId === 'string' ? cuerpo.pedidoWebId : '';
  if (!UUID.test(id)) return c.json({ error: 'DATOS_INVALIDOS' }, 400);
  await avisar(depsAviso, id, 'cancelado', opcionesCorreo);
  return c.body(null, 204);
});

// Lo llama pg_cron cada 15 minutos: recupera pagos cuyo aviso de SumUp se perdió.
app.post('/pedidos-web/interno/barrido', limiteLocal, async (c) => {
  if (!mismoSecreto(c.req.header('x-secreto-interno'), secretoInterno)) return c.json({ error: 'NO_AUTORIZADO' }, 401);
  const { desde, hasta } = ventanaBarrido();
  const { data, error } = await supabase.from('pagos_web').select('id')
    .eq('business_id', negocio).in('estado', ['pendiente', 'revisar']).not('checkout_id', 'is', null)
    .gte('created_at', desde).lte('created_at', hasta)
    // Los pendientes primero: los que siguen en 'revisar' no les quitan el cupo.
    .order('estado').order('created_at').limit(LIMITE_BARRIDO);
  if (error) throw error;
  const revisados = await barrer((data ?? []).map((p) => p.id as string), (id) => confirmarPago(depsConfirmar, id));
  return c.json({ revisados }, 200);
});

app.notFound((c) => c.json({ error: 'NO_ENCONTRADO', mensaje: 'Ruta no encontrada.' }, 404));

app.onError((err, c) => {
  console.error('pedidos-web', err);
  return c.json({ error: 'ERROR_INTERNO', mensaje: 'Algo falló. Intenta de nuevo.' }, 500);
});

Deno.serve(app.fetch);
