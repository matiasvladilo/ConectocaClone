import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canCancelOrder, canDeleteOrder, canEditOrder, isOrderEditableStatus } from './orderPermissions.ts';

test('permite editar pedidos a distribución, producción y administración', () => {
  assert.equal(canEditOrder('dispatch'), true);
  assert.equal(canEditOrder('admin'), true);
  assert.equal(canEditOrder('production'), true);

  for (const role of ['local', 'user', 'worker', 'pastry']) {
    assert.equal(canEditOrder(role), false);
  }

  assert.equal(canEditOrder(undefined), false);
});

test('solo permite editar pedidos pendientes, en preparación o listos', () => {
  for (const status of ['pending', 'in_progress', 'completed']) {
    assert.equal(isOrderEditableStatus(status), true);
  }

  for (const status of ['dispatched', 'delivered', 'cancelled']) {
    assert.equal(isOrderEditableStatus(status), false);
  }
});

const WEB = 'Cliente web · Ana Pérez · OCA-4F7K';

test('pedidos normales: igual que antes', () => {
  for (const r of ['admin', 'dispatch', 'production']) assert.equal(canEditOrder(r, 'sin cebolla'), true);
  assert.equal(canEditOrder('local', ''), false);
  assert.equal(canEditOrder(undefined), false);
  assert.equal(canDeleteOrder('sin cebolla'), true);
  assert.equal(canCancelOrder('dispatch', ''), true);
});

test('pedidos web: solo el admin edita o cancela; nadie borra', () => {
  assert.equal(canEditOrder('admin', WEB), true);
  for (const r of ['dispatch', 'production', 'local']) {
    assert.equal(canEditOrder(r, WEB), false);
    assert.equal(canCancelOrder(r, WEB), false);
  }
  assert.equal(canCancelOrder('admin', WEB), true);
  assert.equal(canDeleteOrder(WEB), false);
});
