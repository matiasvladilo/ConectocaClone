import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  REMITENTE, RESPONDER_A, correoCancelado, correoCompra, correoEntregado, correoRecibido, correoRevisar, enSantiago, urlComoLlegar, enviarCorreo, escapar, fechaLarga, pesos, primerNombre,
  type DatosCorreo,
} from './correos.ts';

const datos: DatosCorreo = {
  codigo: 'OCA-K3F4',
  clienteNombre: 'Ana Pérez',
  fechaRetiro: '2026-12-30',
  total: 7200,
  items: [{ nombre: 'Pino', cantidad: 2, subtotal: 5000 }, { nombre: 'Queso', cantidad: 1, subtotal: 2200 }],
  local: { nombre: 'La Oca La Reina', direccion: 'Av. Ejemplo 1234, La Reina', horario: 'Lun a sáb · 08:00 a 20:00' },
  entregadoAt: '2026-12-30T15:41:00Z',
};
const opciones = { logoUrl: 'https://x.supabase.co/storage/v1/object/public/make-6d979413-products/marca/la-oca-correo.png' };
const checks = (html: string) => (html.match(/✓/g) ?? []).length;

test('ayudantes de formato', () => {
  assert.equal(pesos(7200), '$7.200');
  assert.equal(pesos(1800), '$1.800');
  assert.equal(pesos(1234567), '$1.234.567');
  assert.equal(pesos(900), '$900');
  assert.equal(fechaLarga('2026-12-30'), 'miércoles 30 de diciembre');
  assert.equal(fechaLarga('2027-01-02'), 'sábado 2 de enero');
  assert.deepEqual(enSantiago('2026-12-30T15:41:00Z'), { fecha: '2026-12-30', hora: '12:41' });
  assert.equal(primerNombre('  Ana   Pérez '), 'Ana');
  assert.equal(primerNombre(''), '');
  assert.equal(escapar(`<a href="x">'&'</a>`), '&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;');
});

test('correo de compra: comprobante con código, retiro y detalle', () => {
  const c = correoCompra(datos, opciones);
  assert.equal(c.subject, 'Tu pedido OCA-K3F4 está confirmado');
  for (const t of ['COMPROBANTE DE COMPRA', '¡Gracias por tu pedido, Ana!', 'OCA-K3F4', 'TU CÓDIGO DE RETIRO',
    'La Oca La Reina', 'Miércoles 30 de diciembre', 'Av. Ejemplo 1234, La Reina', '2 × Pino', '$5.000', 'Total pagado', '$7.200',
    opciones.logoUrl, 'alt="La Oca"', '#053b84', '#f9c404']) {
    assert.ok(c.html.includes(t), `falta ${t}`);
  }
  assert.equal(checks(c.html), 1);
  assert.doesNotMatch(c.html, /qr/i);
  assert.doesNotMatch(c.html, /<svg/i);
  for (const t of ['OCA-K3F4', 'La Oca La Reina', 'miércoles 30 de diciembre', '$7.200']) assert.ok(c.text.includes(t), `texto sin ${t}`);
});

test('correo de recibido: listo para retirar', () => {
  const c = correoRecibido(datos, opciones);
  assert.equal(c.subject, 'Tu pedido ya está en La Oca La Reina');
  for (const t of ['TU PEDIDO ESTÁ LISTO', 'Ya puedes pasar a retirarlo', 'OCA-K3F4', 'Lleva', '2 Pino · 1 Queso', 'Lun a sáb · 08:00 a 20:00']) {
    assert.ok(c.html.includes(t), `falta ${t}`);
  }
  assert.equal(checks(c.html), 2);
  assert.ok(c.text.includes('OCA-K3F4'));
});

test('correo de entregado: fecha y hora de Chile, botón solo con URL', () => {
  const sin = correoEntregado(datos, opciones);
  assert.equal(sin.subject, 'Retiraste tu pedido OCA-K3F4');
  for (const t of ['PEDIDO ENTREGADO', '¡Que lo disfrutes, Ana!', 'miércoles 30 de diciembre', '12:41', '$7.200']) {
    assert.ok(sin.html.includes(t), `falta ${t}`);
  }
  assert.equal(checks(sin.html), 3);
  assert.ok(!sin.html.includes('Hacer otro pedido'));
  const con = correoEntregado(datos, { ...opciones, urlPedidos: 'https://laoca.info/pedidos' });
  assert.ok(con.html.includes('Hacer otro pedido'));
  assert.ok(con.html.includes('href="https://laoca.info/pedidos"'));
  assert.ok(con.text.includes('https://laoca.info/pedidos'));
});

test('escapa lo que escribe el cliente o el admin', () => {
  const c = correoCompra({ ...datos, clienteNombre: '<script>x</script> Pérez', local: { ...datos.local, direccion: '<b>calle</b>' } }, opciones);
  assert.ok(!c.html.includes('<script>'));
  assert.ok(c.html.includes('&lt;script&gt;x&lt;/script&gt;'));
  assert.ok(!c.html.includes('<b>calle</b>'));
});

test('sin nombre, el saludo no queda con una coma colgando', () => {
  const c = correoCompra({ ...datos, clienteNombre: '   ' }, opciones);
  assert.ok(c.html.includes('¡Gracias por tu pedido!'));
});

test('enviarCorreo manda a Resend con el remitente de La Oca', async () => {
  let llamada: { url: string; init: RequestInit } | null = null;
  const fakeFetch = (async (url: string, init: RequestInit) => {
    llamada = { url, init };
    return new Response('{}', { status: 200 });
  }) as unknown as typeof fetch;
  await enviarCorreo('clave', 'ana@correo.cl', correoCompra(datos, opciones), fakeFetch);
  assert.equal(llamada!.url, 'https://api.resend.com/emails');
  const cuerpo = JSON.parse(String(llamada!.init.body));
  assert.equal(cuerpo.from, REMITENTE);
  assert.equal(cuerpo.to, 'ana@correo.cl');
  assert.equal(cuerpo.subject, 'Tu pedido OCA-K3F4 está confirmado');
  assert.equal((llamada!.init.headers as Record<string, string>).Authorization, 'Bearer clave');
});

test('los cuatro correos invitan a responder y no dicen "no lo respondas"', () => {
  for (const c of [correoCompra(datos, opciones), correoRecibido(datos, opciones), correoEntregado(datos, opciones), correoCancelado(datos, opciones)]) {
    assert.ok(c.html.includes('¿Dudas sobre tu pedido? Responde este correo y te ayudamos.'));
    assert.ok(c.text.includes('¿Dudas sobre tu pedido? Responde este correo y te ayudamos.'));
    assert.ok(!c.html.includes('no lo respondas'));
  }
});

test('correo de cancelación', () => {
  const c = correoCancelado(datos, opciones);
  assert.equal(c.subject, 'Tu pedido OCA-K3F4 fue cancelado');
  for (const t of ['PEDIDO CANCELADO', 'OCA-K3F4', 'La Oca La Reina', 'miércoles 30 de diciembre', '$7.200', 'Te devolveremos $7.200 a tu tarjeta']) {
    assert.ok(c.html.includes(t), `falta ${t}`);
  }
  assert.equal((c.html.match(/✓/g) ?? []).length, 0);
  assert.ok(c.text.includes('Te devolveremos $7.200 a tu tarjeta'));
});

test('enviarCorreo manda reply_to a contacto@laoca.info', async () => {
  let cuerpo: any = null;
  const f = (async (_u: string, init: RequestInit) => { cuerpo = JSON.parse(String(init.body)); return new Response('{}', { status: 200 }); }) as unknown as typeof fetch;
  await enviarCorreo('k', 'a@b.cl', correoCompra(datos, opciones), f);
  assert.equal(RESPONDER_A, 'contacto@laoca.info');
  assert.equal(cuerpo.reply_to, 'contacto@laoca.info');
});

test('enviarCorreo manda Idempotency-Key si se pasa, y no la manda si no', async () => {
  const cabeceras: Record<string, string>[] = [];
  const fakeFetch = (async (_url: string, init: RequestInit) => {
    cabeceras.push(init.headers as Record<string, string>);
    return new Response('{}', { status: 200 });
  }) as unknown as typeof fetch;
  await enviarCorreo('clave', 'ana@correo.cl', correoCompra(datos, opciones), fakeFetch, 'pw-1:compra');
  await enviarCorreo('clave', 'ana@correo.cl', correoCompra(datos, opciones), fakeFetch);
  assert.equal(cabeceras[0]['Idempotency-Key'], 'pw-1:compra');
  assert.equal('Idempotency-Key' in cabeceras[1], false);
});

test('enviarCorreo lanza si Resend rechaza o falta la clave', async () => {
  const rechaza = (async () => new Response('{}', { status: 422 })) as unknown as typeof fetch;
  await assert.rejects(enviarCorreo('clave', 'a@b.cl', correoCompra(datos, opciones), rechaza));
  let llamadas = 0;
  const aceptaSiLlega = (async () => { llamadas++; return new Response('{}', { status: 200 }); }) as unknown as typeof fetch;
  await assert.rejects(enviarCorreo('', 'a@b.cl', correoCompra(datos, opciones), aceptaSiLlega), /RESEND_API_KEY/);
  assert.equal(llamadas, 0);
});

test('correoRevisar lleva los datos del pago y escapa el HTML', () => {
  const c = correoRevisar({ pagoId: 'p1', checkoutId: 'chk_1', total: 7200, correo: 'ana@correo.cl', problema: '<b>stock</b>', reintentaHasta: '2026-12-30T16:30:00.000Z' });
  assert.equal(c.subject, 'Pago web sin pedido · revisar');
  for (const dato of ['p1', 'chk_1', '$7.200', 'ana@correo.cl', '<b>stock</b>', 'hasta las 13:30']) assert.ok(c.text.includes(dato), dato);
  assert.ok(c.html.includes('hasta las 13:30'));
  assert.ok(c.html.includes('&lt;b&gt;stock&lt;/b&gt;'));
});

test('"Cómo llegar" a Google Maps en el comprobante y en el de recibido, no en los demás', () => {
  const url = 'https://www.google.com/maps/search/?api=1&query=Av.%20Ejemplo%201234%2C%20La%20Reina%2C%20Regi%C3%B3n%20Metropolitana%2C%20Chile';
  assert.equal(urlComoLlegar(datos.local), url);
  for (const c of [correoCompra(datos, opciones), correoRecibido(datos, opciones)]) {
    assert.ok(c.html.includes('Cómo llegar →'));
    assert.ok(c.html.includes(`href="${escapar(url)}"`));
    assert.ok(c.text.includes(`Cómo llegar: ${url}`));
  }
  for (const c of [correoEntregado(datos, opciones), correoCancelado(datos, opciones)]) {
    assert.ok(!c.html.includes('Cómo llegar'));
  }
});

test('sin dirección real no hay botón de mapa', () => {
  for (const direccion of ['', '   ', 'Dirección por confirmar']) {
    const local = { ...datos.local, direccion };
    assert.equal(urlComoLlegar(local), null);
    const c = correoCompra({ ...datos, local }, opciones);
    assert.ok(!c.html.includes('Cómo llegar') && !c.text.includes('Cómo llegar'));
  }
});

test('el horario va en una línea por tramo', () => {
  const local = { ...datos.local, horario: 'Lun a vie 08:00 a 21:00 · Sáb y dom 09:00 a 21:00' };
  for (const c of [correoCompra({ ...datos, local }, opciones), correoRecibido({ ...datos, local }, opciones)]) {
    assert.ok(c.html.includes('Lun a vie 08:00 a 21:00<br>Sáb y dom 09:00 a 21:00'));
  }
  // Días y hora en tramos distintos: no se separan.
  assert.ok(correoCompra(datos, opciones).html.includes('Lun a sáb · 08:00 a 20:00'));
});

const pagoEj = {
  comercio: 'minimarket la oca limitada', fechaHora: '2026-12-30T13:18:57.273Z', tarjeta: 'Visa •••• 0091', cuotas: 1,
  total: 7200, iva: 1150, numeroRecibo: 'S20260000002', numeroTransaccion: 'TAAA9DDZAC6', codigoAutorizacion: '000001',
};
const emisor = { razonSocial: 'Minimarket La Oca Limitada', rut: '76.123.456-7', direccion: 'Av. Ejemplo 1234, Ñuñoa' };

test('comprobante de pago en el correo de compra, con los datos fijos de la empresa', () => {
  const c = correoCompra({ ...datos, pago: pagoEj }, { ...opciones, emisor });
  for (const t of ['COMPROBANTE DE PAGO', 'Minimarket La Oca Limitada', 'RUT 76.123.456-7', 'Av. Ejemplo 1234, Ñuñoa',
    '30 de diciembre de 2026, 10:18', 'Tarjeta Visa •••• 0091', 'S20260000002', 'TAAA9DDZAC6', '000001', 'IVA incluido (19%)', '$1.150',
    'procesado por SumUp']) {
    assert.ok(c.html.includes(t), `falta ${t}`);
  }
  assert.ok(!/válido como boleta/i.test(c.html));
  for (const t of ['COMPROBANTE DE PAGO', 'RUT 76.123.456-7', 'N° de transacción: TAAA9DDZAC6', 'IVA incluido: $1.150']) {
    assert.ok(c.text.includes(t), `falta en texto ${t}`);
  }
});

test('sin datos de la empresa usa el nombre de SumUp; sin pago no hay recuadro', () => {
  const c = correoCompra({ ...datos, pago: { ...pagoEj, cuotas: 3 } }, opciones);
  assert.ok(c.html.includes('minimarket la oca limitada'));
  assert.ok(!c.html.includes('RUT '));
  assert.ok(c.html.includes('· 3 cuotas'));
  assert.ok(!correoCompra(datos, opciones).html.includes('COMPROBANTE DE PAGO'));
});

test('el comprobante de pago no sale en los otros correos y escapa lo que viene de SumUp', () => {
  const d = { ...datos, pago: { ...pagoEj, comercio: '<b>x</b>', numeroRecibo: '<i>r</i>' } };
  for (const c of [correoRecibido(d, opciones), correoEntregado(d, opciones), correoCancelado(d, opciones)]) {
    assert.ok(!c.html.includes('COMPROBANTE DE PAGO'));
  }
  const html = correoCompra(d, opciones).html;
  assert.ok(html.includes('&lt;b&gt;x&lt;/b&gt;') && html.includes('&lt;i&gt;r&lt;/i&gt;'));
  assert.ok(!html.includes('<b>x</b>'));
});

test('la empanada gratis de la promo sale como "Gratis" en los correos', () => {
  const d = { ...datos, total: 16000, items: [{ nombre: 'Pino', cantidad: 5, subtotal: 16000 }, { nombre: 'Pino', cantidad: 1, subtotal: 0, gratis: true }] };
  const compra = correoCompra(d, opciones);
  assert.ok(compra.html.includes('PROMO 5+1') && compra.html.includes('>Gratis<'));
  assert.ok(!compra.html.includes('$0'));
  assert.ok(compra.text.includes('1 × Pino: gratis (promo 5+1)'));
  const recibido = correoRecibido(d, opciones);
  assert.ok(recibido.html.includes('5 Pino · 1 Pino (gratis)'));
  assert.ok(recibido.text.includes('1 Pino (gratis)'));
});
