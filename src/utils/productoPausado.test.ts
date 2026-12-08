import { test } from 'node:test';
import assert from 'node:assert/strict';
import { estaPausado, estaActivo } from './productoPausado.ts';

test('un producto con fecha de pausa está pausado', () => {
  assert.equal(estaPausado({ pausedAt: '2026-12-08T12:00:00.000Z' }), true);
  assert.equal(estaActivo({ pausedAt: '2026-12-08T12:00:00.000Z' }), false);
});

test('null es activo (el backend manda null, no undefined)', () => {
  assert.equal(estaPausado({ pausedAt: null }), false);
  assert.equal(estaActivo({ pausedAt: null }), true);
});

// El caso que importa de verdad: cualquier objeto armado antes de que la
// columna existiera (foto del carrito, respuesta cacheada por el service
// worker, mock) no trae el campo. Tratarlo como pausado escondería productos
// vendibles del catálogo — un bug invisible y difícil de atribuir.
test('sin el campo es activo, no pausado', () => {
  assert.equal(estaPausado({}), false);
  assert.equal(estaActivo({}), true);
});

test('undefined explícito es activo', () => {
  assert.equal(estaPausado({ pausedAt: undefined }), false);
});

// Un string vacío no es una fecha válida, pero `!= null` lo deja pasar como
// "pausado". Queda documentado: el backend solo escribe un ISO o NULL, así que
// este valor no existe en la práctica; el test está para que si algún día
// alguien hace `pausedAt: ''` sepa que cuenta como pausado.
test('string vacío cuenta como pausado (el backend nunca lo manda)', () => {
  assert.equal(estaPausado({ pausedAt: '' }), true);
});
