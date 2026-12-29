import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NEGOCIO_PRUEBA, confirmarPago, decidir, huella, ipDe, modoValido, type DepsConfirmar } from './pagos.ts';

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
function deps(cambios: Partial<DepsConfirmar> = {}) {
  const reg = { creados: 0, marcados: [] as string[], avisos: [] as string[] };
  const d: DepsConfirmar = {
    leerIntento: async () => ({ id: 'p1', checkout_id: 'chk_1', estado: 'pendiente', total: 7200 }),
    obtenerCheckout: async () => chk('PAID'),
    crearPedido: async () => { reg.creados++; return pedido; },
    marcar: async (_id, e) => { reg.marcados.push(e); },
    avisarCompra: async (id) => { reg.avisos.push(id); },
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
    leerIntento: async () => ({ id: 'p1', checkout_id: 'chk_1', estado: 'pagado', total: 7200 }),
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

test('monto distinto no crea el pedido y queda fallido', async () => {
  const { d, reg } = deps({ obtenerCheckout: async () => chk('PAID', 100) });
  assert.deepEqual(await confirmarPago(d, 'p1'), { estado: 'fallido' });
  assert.equal(reg.creados, 0);
  assert.deepEqual(reg.marcados, ['fallido']);
});

test('intento inexistente o sin checkout', async () => {
  assert.deepEqual(await confirmarPago(deps({ leerIntento: async () => null }).d, 'x'), { estado: 'no_encontrado' });
  assert.deepEqual(await confirmarPago(deps({ leerIntento: async () => ({ id: 'p1', checkout_id: null, estado: 'pendiente', total: 1 }) }).d, 'p1'), { estado: 'no_encontrado' });
});

test('si el correo falla, el pago igual queda confirmado', async () => {
  const { d } = deps({ avisarCompra: async () => { throw new Error('resend caído'); } });
  assert.equal((await confirmarPago(d, 'p1')).estado, 'pagado');
});
