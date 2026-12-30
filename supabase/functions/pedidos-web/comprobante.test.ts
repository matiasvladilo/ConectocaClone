import { test } from 'node:test';
import assert from 'node:assert/strict';
import { comprobanteDesdeRecibo, ivaIncluido, transaccionDe } from './comprobante.ts';
import type { ReciboSumUp } from './sumup.ts';

// Forma real del recibo de SumUp (compra de prueba OCA-CF7S, modo prueba): los montos vienen como texto.
const recibo: ReciboSumUp = {
  transaction_data: {
    transaction_code: 'TAAA9DDZAC6', transaction_id: 'cf23ec6a', amount: '5300.0', vat_amount: '0.0', currency: 'CLP',
    timestamp: '2026-12-30T13:18:57.273Z', status: 'SUCCESSFUL', receipt_no: 'S20260000002', installments_count: 1,
    card: { last_4_digits: '0091', type: 'VISA' },
  },
  merchant_data: { merchant_profile: { business_name: 'minimarket la oca limitada' } },
  acquirer_data: { authorization_code: '000001' },
};

test('arma el comprobante con los datos del voucher', () => {
  assert.deepEqual(comprobanteDesdeRecibo(recibo, 5300), {
    comercio: 'minimarket la oca limitada', fechaHora: '2026-12-30T13:18:57.273Z', tarjeta: 'Visa •••• 0091', cuotas: 1,
    total: 5300, iva: 846, numeroRecibo: 'S20260000002', numeroTransaccion: 'TAAA9DDZAC6', codigoAutorizacion: '000001',
  });
});

test('IVA: el de SumUp si viene, si no el 19 % incluido en el total', () => {
  assert.equal(ivaIncluido(5300), 846);
  assert.equal(ivaIncluido(7200), 1150);
  const conIva = { ...recibo, transaction_data: { ...recibo.transaction_data, vat_amount: '846.22' } };
  assert.equal(comprobanteDesdeRecibo(conIva, 5300)!.iva, 846);
  const numerico = { ...recibo, transaction_data: { ...recibo.transaction_data, amount: 5300, vat_amount: 846 } };
  assert.equal(comprobanteDesdeRecibo(numerico, 5300)!.iva, 846);
});

test('sin comprobante si el cobro no es exitoso o no calza el monto', () => {
  assert.equal(comprobanteDesdeRecibo({ ...recibo, transaction_data: { ...recibo.transaction_data, status: 'FAILED' } }, 5300), null);
  assert.equal(comprobanteDesdeRecibo(recibo, 7200), null);
  assert.equal(comprobanteDesdeRecibo({}, 5300), null);
  assert.equal(comprobanteDesdeRecibo({ ...recibo, transaction_data: { ...recibo.transaction_data, amount: 'abc' } }, 5300), null);
});

test('tarjeta y cuotas', () => {
  const td = recibo.transaction_data!;
  const otra = (card: { last_4_digits?: string; type?: string }, installments_count: number | string = 1) =>
    comprobanteDesdeRecibo({ ...recibo, transaction_data: { ...td, card, installments_count } }, 5300)!;
  assert.equal(otra({ last_4_digits: '1234', type: 'MASTERCARD' }, 3).tarjeta, 'Mastercard •••• 1234');
  assert.equal(otra({ last_4_digits: '1234', type: 'MASTERCARD' }, '3').cuotas, 3);
  assert.equal(otra({ last_4_digits: '1234' }).tarjeta, 'Tarjeta •••• 1234');
  assert.equal(otra({}).tarjeta, null);
});

test('transacción del checkout: la exitosa, o la que trae el checkout', () => {
  const base = { id: 'c', status: 'PAID', amount: 5300, currency: 'CLP', checkout_reference: 'r' };
  assert.equal(transaccionDe({ ...base, transaction_id: 'x', transactions: [{ id: 'f', status: 'FAILED' }, { id: 'ok', status: 'SUCCESSFUL' }] }), 'ok');
  assert.equal(transaccionDe({ ...base, transaction_id: 'x' }), 'x');
  assert.equal(transaccionDe(base), null);
});
