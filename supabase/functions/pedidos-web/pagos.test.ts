import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MINUTOS_REINTENTO_REVISAR, NEGOCIO_PRUEBA, barrer, confirmarPago, decidir, huella, ipDe, modoValido, reintentaHasta, ventanaBarrido, type DepsConfirmar } from './pagos.ts';

const chk = (status: string, amount = 7200, currency = 'CLP') => ({ id: 'chk_1', status, amount, currency, checkout_reference: 'p1' });

test('modoValido: prueba solo con el negocio de prueba; real nunca con él', () => {
  assert.equal(modoValido('prueba', NEGOCIO_PRUEBA), true);
  assert.equal(modoValido('prueba', 'otro'), false);
  assert.equal(modoValido('real', 'otro'), true);
  assert.equal(modoValido('real', NEGOCIO_PRUEBA), false);
  assert.equal(modoValido(undefined, NEGOCIO_PRUEBA), false);
  assert.equal(modoValido('otra cosa', 'otro'), false);
});

test('decidir solo da pagado con PAID, CLP y el monto exacto', () => {
  assert.equal(decidir(chk('PAID'), 7200), 'pagado');
  assert.equal(decidir(chk('PAID', 7000), 7200), 'monto_distinto');
  assert.equal(decidir(chk('PAID', 7200, 'EUR'), 7200), 'monto_distinto');
  assert.equal(decidir(chk('PENDING'), 7200), 'pendiente');
  assert.equal(decidir(chk('FAILED'), 7200), 'fallido');
  assert.equal(decidir(chk('EXPIRED'), 7200), 'fallido');
  assert.equal(decidir(chk('RARO'), 7200), 'pendiente');
});

test('huella no expone el IP y depende de la sal', async () => {
  const a = await huella('200.1.2.3', 'sal');
  assert.match(a, /^[0-9a-f]{64}$/);
  assert.ok(!a.includes('200.1.2.3'));
  assert.notEqual(a, await huella('200.1.2.3', 'otra'));
  assert.equal(a, await huella('200.1.2.3', 'sal'));
});

test('ipDe toma el primer IP de x-forwarded-for', () => {
  assert.equal(ipDe({ forwarded: '200.1.2.3, 10.0.0.1', real: '9.9.9.9' }), '200.1.2.3');
  assert.equal(ipDe({ forwarded: null, real: '9.9.9.9' }), '9.9.9.9');
  assert.equal(ipDe({}), 'desconocido');
});

const pedido = { codigoRetiro: 'OCA-K3F4', fechaRetiro: '2026-12-31', total: 7200, localId: 'l', items: [], pedidoWebId: 'pw-1' };
const intento = (cambios: { estado?: string; checkout_id?: string | null; total?: number; valido_hasta?: string; revisar_desde?: string | null } = {}) =>
  ({ id: 'p1', checkout_id: 'chk_1', estado: 'pendiente', total: 7200, valido_hasta: '2999-01-01T00:00:00Z', revisar_desde: null, ...cambios });
/** En revisión desde hace `min` minutos. */
const haceMin = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
function deps(cambios: Partial<DepsConfirmar> = {}) {
  const reg = { creados: 0, marcados: [] as string[], avisos: [] as string[], revisar: [] as string[], alertas: [] as string[] };
  const d: DepsConfirmar = {
    leerIntento: async () => intento(),
    obtenerCheckout: async () => chk('PAID'),
    crearPedido: async () => { reg.creados++; return pedido; },
    marcar: async (_id, e) => { reg.marcados.push(e); },
    avisarCompra: async (id) => { reg.avisos.push(id); },
    marcarRevisar: async (_id, problema) => { reg.revisar.push(problema); return reg.revisar.length === 1; },
    alertarAdmin: async (_id, problema) => { reg.alertas.push(problema); },
    ...cambios,
  };
  return { d, reg };
}

test('PAID: crea el pedido, manda el comprobante y lo devuelve', async () => {
  const { d, reg } = deps();
  assert.deepEqual(await confirmarPago(d, 'p1'), { estado: 'pagado', pedido });
  assert.equal(reg.creados, 1);
  assert.deepEqual(reg.avisos, ['pw-1']);
});

test('un intento ya pagado no vuelve a consultar SumUp', async () => {
  let consultas = 0;
  const { d, reg } = deps({
    leerIntento: async () => intento({ estado: 'pagado' }),
    obtenerCheckout: async () => { consultas++; return chk('PAID'); },
  });
  assert.equal((await confirmarPago(d, 'p1')).estado, 'pagado');
  assert.equal(consultas, 0);
  assert.equal(reg.creados, 1); // crearPedido es idempotente: devuelve el existente
});

test('PENDING no crea nada', async () => {
  const { d, reg } = deps({ obtenerCheckout: async () => chk('PENDING') });
  assert.deepEqual(await confirmarPago(d, 'p1'), { estado: 'pendiente' });
  assert.equal(reg.creados, 0);
});

test('FAILED y EXPIRED marcan el intento', async () => {
  const f = deps({ obtenerCheckout: async () => chk('FAILED') });
  assert.deepEqual(await confirmarPago(f.d, 'p1'), { estado: 'fallido' });
  assert.deepEqual(f.reg.marcados, ['fallido']);
  const e = deps({ obtenerCheckout: async () => chk('EXPIRED') });
  assert.deepEqual(await confirmarPago(e.d, 'p1'), { estado: 'fallido' });
  assert.deepEqual(e.reg.marcados, ['vencido']);
});

test('monto distinto no crea el pedido: queda en revisar y avisa una sola vez', async () => {
  const { d, reg } = deps({ obtenerCheckout: async () => chk('PAID', 100) });
  assert.deepEqual(await confirmarPago(d, 'p1'), { estado: 'revisar' });
  assert.deepEqual(await confirmarPago(d, 'p1'), { estado: 'revisar' });
  assert.equal(reg.creados, 0);
  assert.deepEqual(reg.marcados, []);
  assert.deepEqual(reg.alertas, ['SumUp cobró un monto o moneda distintos']);
});

test('si crear el pedido falla: revisar con el motivo, y la segunda vez no vuelve a avisar', async () => {
  // Como los errores de Supabase: un objeto con message, no un Error.
  const { d, reg } = deps({ crearPedido: async () => { throw { message: 'SIN_STOCK ' + 'x'.repeat(300) }; } });
  assert.deepEqual(await confirmarPago(d, 'p1'), { estado: 'revisar' });
  assert.deepEqual(await confirmarPago(d, 'p1'), { estado: 'revisar' });
  assert.equal(reg.alertas.length, 1);
  assert.equal(reg.alertas[0].length, 200);
  assert.ok(reg.alertas[0].startsWith('SIN_STOCK'));
  assert.deepEqual(reg.avisos, []);
});

test('si el aviso al admin falla, el resultado sigue siendo revisar', async () => {
  const { d } = deps({ crearPedido: async () => { throw new Error('x'); }, alertarAdmin: async () => { throw new Error('resend'); } });
  assert.deepEqual(await confirmarPago(d, 'p1'), { estado: 'revisar' });
});

test('un intento en revisar se reintenta y puede quedar pagado', async () => {
  const { d, reg } = deps({ leerIntento: async () => intento({ estado: 'revisar', revisar_desde: haceMin(10) }) });
  assert.deepEqual(await confirmarPago(d, 'p1'), { estado: 'pagado', pedido });
  assert.equal(reg.creados, 1);
  assert.deepEqual(reg.avisos, ['pw-1']);
});

test('un intento en revisar nunca invita a pagar de nuevo', async () => {
  for (const estado of ['PENDING', 'FAILED', 'EXPIRED']) {
    const { d, reg } = deps({ leerIntento: async () => intento({ estado: 'revisar', revisar_desde: haceMin(10) }), obtenerCheckout: async () => chk(estado) });
    assert.deepEqual(await confirmarPago(d, 'p1'), { estado: 'revisar' });
    assert.deepEqual(reg.marcados, []);
  }
});

test('si otra confirmación creó el pedido mientras esta fallaba, devuelve pagado', async () => {
  let lecturas = 0;
  let intentos = 0;
  const { d, reg } = deps({
    leerIntento: async () => intento({ estado: lecturas++ === 0 ? 'pendiente' : 'pagado' }),
    crearPedido: async () => { if (intentos++ === 0) throw new Error('corte'); return pedido; },
    marcarRevisar: async () => false,
  });
  assert.equal((await confirmarPago(d, 'p1')).estado, 'pagado');
  assert.deepEqual(reg.alertas, []);
});

test('PENDING pasado el vencimiento por más de 5 minutos queda vencido', async () => {
  const cambios = { leerIntento: async () => intento({ valido_hasta: '2026-12-29T12:00:00Z' }), obtenerCheckout: async () => chk('PENDING') };
  const dentro = deps(cambios);
  assert.deepEqual(await confirmarPago(dentro.d, 'p1', new Date('2026-12-29T12:05:00Z')), { estado: 'pendiente' });
  assert.deepEqual(dentro.reg.marcados, []);
  const fuera = deps(cambios);
  assert.deepEqual(await confirmarPago(fuera.d, 'p1', new Date('2026-12-29T12:05:01Z')), { estado: 'fallido' });
  assert.deepEqual(fuera.reg.marcados, ['vencido']);
});

test('un PAID que llega después del vencimiento igual crea el pedido', async () => {
  const { d } = deps({ leerIntento: async () => intento({ estado: 'vencido', valido_hasta: '2020-01-01T00:00:00Z' }) });
  assert.equal((await confirmarPago(d, 'p1')).estado, 'pagado');
});

test('ventanaBarrido va de hace 3 días a hace 35 minutos', () => {
  assert.deepEqual(ventanaBarrido(new Date('2026-12-29T12:00:00Z')), { desde: '2026-12-26T12:00:00.000Z', hasta: '2026-12-29T11:25:00.000Z' });
});

test('barrer sigue con el resto si un intento falla', async () => {
  const vistos: string[] = [];
  assert.equal(await barrer(['a', 'b', 'c'], async (id) => { vistos.push(id); if (id === 'b') throw new Error('x'); }), 3);
  assert.deepEqual(vistos, ['a', 'b', 'c']);
});

test('intento inexistente o sin checkout', async () => {
  assert.deepEqual(await confirmarPago(deps({ leerIntento: async () => null }).d, 'x'), { estado: 'no_encontrado' });
  assert.deepEqual(await confirmarPago(deps({ leerIntento: async () => intento({ checkout_id: null }) }).d, 'p1'), { estado: 'no_encontrado' });
});

test('si el correo falla, el pago igual queda confirmado', async () => {
  const { d } = deps({ avisarCompra: async () => { throw new Error('resend caído'); } });
  assert.equal((await confirmarPago(d, 'p1')).estado, 'pagado');
});

test('pasados 30 minutos en revisar ya no se reintenta: ni SumUp ni pedido ni aviso', async () => {
  for (const revisar_desde of [haceMin(MINUTOS_REINTENTO_REVISAR + 1), null]) {
    let consultas = 0;
    const { d, reg } = deps({
      leerIntento: async () => intento({ estado: 'revisar', revisar_desde }),
      obtenerCheckout: async () => { consultas++; return chk('PAID'); },
    });
    assert.deepEqual(await confirmarPago(d, 'p1'), { estado: 'revisar' });
    assert.equal(consultas, 0);
    assert.equal(reg.creados, 0);
    assert.deepEqual(reg.revisar, []);
    assert.deepEqual(reg.alertas, []);
  }
});

test('reintentaHasta: 30 minutos después de pasar a revisar', () => {
  assert.equal(MINUTOS_REINTENTO_REVISAR, 30);
  assert.equal(reintentaHasta('2026-12-30T16:00:00.000Z').toISOString(), '2026-12-30T16:30:00.000Z');
});
