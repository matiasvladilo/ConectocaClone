import { test } from 'node:test';
import assert from 'node:assert/strict';
import { puedeGestionarProductos, puedeVerKardexProductos } from './productPermissions.ts';

// Estas listas tienen que coincidir con MATRIZ['productos.escribir'] y
// MATRIZ['productos.kardex'] en supabase/functions/make-server-6d979413/authz.ts.
// Si este archivo y authz.test.ts no dicen lo mismo, la interfaz está ofreciendo
// (o escondiendo) algo que el servidor no acompaña.
test('gestionar productos: admin, production y dispatch', () => {
  for (const rol of ['admin', 'production', 'dispatch']) {
    assert.equal(puedeGestionarProductos(rol), true, `${rol} debería gestionar productos`);
  }
  for (const rol of ['local', 'worker', 'user', 'pastry']) {
    assert.equal(puedeGestionarProductos(rol), false, `${rol} NO debería gestionar productos`);
  }
});

test('kardex: admin, production y dispatch', () => {
  for (const rol of ['admin', 'production', 'dispatch']) {
    assert.equal(puedeVerKardexProductos(rol), true, `${rol} debería ver el kardex`);
  }
  for (const rol of ['local', 'worker', 'user', 'pastry']) {
    assert.equal(puedeVerKardexProductos(rol), false, `${rol} NO debería ver el kardex`);
  }
});

// Un rol ausente es el estado real mientras el perfil todavía no cargó: tiene
// que dar false, o la interfaz parpadea mostrando accesos que después saca.
test('sin rol no se puede nada', () => {
  for (const valor of [undefined, null, '']) {
    assert.equal(puedeGestionarProductos(valor), false);
    assert.equal(puedeVerKardexProductos(valor), false);
  }
});

test('un rol inventado no hereda permisos', () => {
  assert.equal(puedeGestionarProductos('superadmin'), false);
  assert.equal(puedeVerKardexProductos('distribuidora'), false);
});
