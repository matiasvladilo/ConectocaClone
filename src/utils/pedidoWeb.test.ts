import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pedidoWeb } from './pedidoWeb.ts';

test('reconoce la observación que escribe crear_pedido_web', () => {
  assert.deepEqual(pedidoWeb('Cliente web · Ana Pérez · OCA-4F7K'), { cliente: 'Ana Pérez', codigo: 'OCA-4F7K' });
  assert.deepEqual(pedidoWeb('  Cliente web · María José Soto · OCA-N3F9  '), { cliente: 'María José Soto', codigo: 'OCA-N3F9' });
});

test('acepta un nombre con el separador adentro: el código es lo último', () => {
  assert.deepEqual(pedidoWeb('Cliente web · Ana · Pérez · OCA-YKHG'), { cliente: 'Ana · Pérez', codigo: 'OCA-YKHG' });
});

test('si alguien agregó texto en otra línea, la etiqueta se mantiene', () => {
  assert.deepEqual(pedidoWeb('Cliente web · Ana Pérez · OCA-4F7K\nSin cebolla'), { cliente: 'Ana Pérez', codigo: 'OCA-4F7K' });
});

test('los pedidos normales no son web', () => {
  assert.equal(pedidoWeb(''), null);
  assert.equal(pedidoWeb(undefined), null);
  assert.equal(pedidoWeb(null), null);
  assert.equal(pedidoWeb('Entregar antes de las 10'), null);
  assert.equal(pedidoWeb('Cliente web pidió sin sal'), null);
  assert.equal(pedidoWeb('Cliente web · Ana Pérez · 4F7K'), null);
  assert.equal(pedidoWeb('Cliente web ·  · OCA-4F7K'), null);
});
