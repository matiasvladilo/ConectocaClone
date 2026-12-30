import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ErrorSumUp, crearClienteSumUp } from './sumup.ts';

function fetchQueResponde(status: number, cuerpo: unknown, registro: { url?: string; init?: RequestInit } = {}) {
  return (async (url: string, init: RequestInit) => {
    registro.url = url; registro.init = init;
    return new Response(JSON.stringify(cuerpo), { status });
  }) as unknown as typeof fetch;
}
const checkout = { id: 'chk_1', status: 'PENDING', amount: 7200, currency: 'CLP', checkout_reference: 'pago-1' };

test('crearCheckout manda pesos enteros en CLP y la referencia del intento', async () => {
  const reg: { url?: string; init?: RequestInit } = {};
  const sumup = crearClienteSumUp('sup_sk_x', fetchQueResponde(201, checkout, reg));
  const r = await sumup.crearCheckout({
    referencia: 'pago-1', monto: 7200, codigoComercio: 'MNGTRUE2', descripcion: 'Pedido web La Oca',
    urlAviso: 'https://x/pedidos-web/sumup/aviso', validoHasta: '2026-12-30T15:30:00.000Z',
  });
  assert.equal(r.id, 'chk_1');
  assert.equal(reg.url, 'https://api.sumup.com/v0.1/checkouts');
  assert.equal(reg.init!.method, 'POST');
  assert.equal((reg.init!.headers as Record<string, string>).Authorization, 'Bearer sup_sk_x');
  assert.deepEqual(JSON.parse(String(reg.init!.body)), {
    checkout_reference: 'pago-1', amount: 7200, currency: 'CLP', merchant_code: 'MNGTRUE2',
    description: 'Pedido web La Oca', return_url: 'https://x/pedidos-web/sumup/aviso', valid_until: '2026-12-30T15:30:00.000Z',
  });
});

test('obtenerCheckout consulta por id', async () => {
  const reg: { url?: string; init?: RequestInit } = {};
  const sumup = crearClienteSumUp('k', fetchQueResponde(200, { ...checkout, status: 'PAID' }, reg));
  const r = await sumup.obtenerCheckout('chk_1');
  assert.equal(r.status, 'PAID');
  assert.equal(reg.url, 'https://api.sumup.com/v0.1/checkouts/chk_1');
  assert.equal(reg.init!.method, 'GET');
});

test('una respuesta no 2xx lanza ErrorSumUp con el status, sin la clave en el mensaje', async () => {
  const sumup = crearClienteSumUp('sup_sk_secreta', fetchQueResponde(409, { error_code: 'DUPLICATED_CHECKOUT' }));
  await assert.rejects(sumup.obtenerCheckout('chk_1'), (e: unknown) => {
    assert.ok(e instanceof ErrorSumUp);
    assert.equal((e as ErrorSumUp).status, 409);
    assert.ok(!String((e as Error).message).includes('sup_sk_secreta'));
    return true;
  });
});

test('sin clave no llama a SumUp', async () => {
  let llamadas = 0;
  const f = (async () => { llamadas++; return new Response('{}'); }) as unknown as typeof fetch;
  await assert.rejects(crearClienteSumUp('', f).obtenerCheckout('x'), /SUMUP_API_KEY/);
  assert.equal(llamadas, 0);
});

test('obtenerRecibo pide el voucher v1.1 de la transacción con el código de comercio', async () => {
  const reg: { url?: string; init?: RequestInit } = {};
  const sumup = crearClienteSumUp('k', fetchQueResponde(200, { transaction_data: { status: 'SUCCESSFUL' } }, reg));
  const r = await sumup.obtenerRecibo('tx/1', 'MA7KZ9TB');
  assert.equal(reg.url, 'https://api.sumup.com/v1.1/receipts/tx%2F1?mid=MA7KZ9TB');
  assert.equal(reg.init?.method, 'GET');
  assert.equal(r.transaction_data?.status, 'SUCCESSFUL');
});
