import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ordenarPorCategoria } from './ordenarGuia.ts';

const nombres = (items: Array<{ name: string }>) => items.map((i) => i.name);

test('Bebidas y Aguas va primero y después el resto, alfabético', () => {
  const items = [
    { name: 'Sprite 591ml', categoryName: 'Bebidas y Aguas' },
    { name: 'Azúcar iansa 900g', categoryName: 'Abarrotes' },
    { name: 'Coca cola 591ml', categoryName: 'Bebidas y Aguas' },
    { name: 'Harina mont blanc sin polvo de hornear', categoryName: 'Abarrotes' },
  ];

  assert.deepEqual(nombres(ordenarPorCategoria(items)), [
    'Coca cola 591ml',
    'Sprite 591ml',
    'Azúcar iansa 900g',
    'Harina mont blanc sin polvo de hornear',
  ]);
});

test('las tildes y las mayúsculas no mandan la categoría al final', () => {
  const items = [
    { name: 'Limpiavidrios', categoryName: 'Limpieza' },
    { name: 'Leche entera colun 1lt', categoryName: 'Lácteos' },
    { name: 'GALLETA NIK LIMON', categoryName: 'galletas y cereales' },
  ];

  assert.deepEqual(nombres(ordenarPorCategoria(items)), [
    'GALLETA NIK LIMON',
    'Leche entera colun 1lt',
    'Limpiavidrios',
  ]);
});

test('los productos sin categoría van al final, no al principio', () => {
  const items = [
    { name: 'Producto libre', categoryName: null },
    { name: 'Coca cola 591ml', categoryName: 'Bebidas y Aguas' },
    { name: 'Otro libre', categoryName: '  ' },
    { name: 'Azúcar iansa 900g', categoryName: 'Abarrotes' },
  ];

  // Dentro del grupo sin categoría se ordena por nombre, igual que en los
  // demás grupos: el objetivo es que la guía salga siempre igual.
  assert.deepEqual(nombres(ordenarPorCategoria(items)), [
    'Coca cola 591ml',
    'Azúcar iansa 900g',
    'Otro libre',
    'Producto libre',
  ]);
});

test('sin ninguna categoría respeta el orden original', () => {
  // Pedido de productos libres, o Edge Function vieja todavía desplegada: no
  // se reordena por nombre, porque agrupar es lo único que justifica mover las
  // líneas de lugar.
  const items = [
    { name: 'Zapallo' },
    { name: 'Ajo' },
    { name: 'Melón', categoryName: '' },
  ];

  assert.deepEqual(nombres(ordenarPorCategoria(items)), ['Zapallo', 'Ajo', 'Melón']);
});

test('es determinista: dos impresiones del mismo pedido dan el mismo orden', () => {
  // El bug original: las líneas llegaban barajadas desde Postgres (mismo
  // created_at, sin ORDER BY) y cada impresión salía distinta.
  const base = [
    { name: 'Coca cola 591ml', categoryName: 'Bebidas y Aguas' },
    { name: 'Azúcar iansa 900g', categoryName: 'Abarrotes' },
    { name: 'Sprite 591ml', categoryName: 'Bebidas y Aguas' },
  ];
  const barajado = [base[2], base[0], base[1]];

  assert.deepEqual(nombres(ordenarPorCategoria(base)), nombres(ordenarPorCategoria(barajado)));
});

test('no muta el arreglo recibido', () => {
  const items = [
    { name: 'Sprite 591ml', categoryName: 'Bebidas y Aguas' },
    { name: 'Azúcar iansa 900g', categoryName: 'Abarrotes' },
  ];

  ordenarPorCategoria(items);
  assert.deepEqual(nombres(items), ['Sprite 591ml', 'Azúcar iansa 900g']);
});

test('la prioridad de Bebidas no depende de tildes ni mayúsculas', () => {
  const items = [
    { name: 'Azúcar iansa 900g', categoryName: 'Abarrotes' },
    { name: 'Coca cola 591ml', categoryName: 'BEBIDAS Y AGUAS' },
  ];

  assert.deepEqual(nombres(ordenarPorCategoria(items)), [
    'Coca cola 591ml',
    'Azúcar iansa 900g',
  ]);
});
