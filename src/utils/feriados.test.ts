import { test } from 'node:test';
import assert from 'node:assert/strict';
import { conFeriado } from './feriados.ts';

test('agrega la fecha en orden', () => {
  assert.deepEqual(conFeriado(['2027-01-01', '2027-05-01'], '2027-04-02'), ['2027-01-01', '2027-04-02', '2027-05-01']);
});

test('no repite una fecha que ya está', () => {
  assert.deepEqual(conFeriado(['2027-01-01'], '2027-01-01'), ['2027-01-01']);
});

test('sin fecha escrita deja la lista igual', () => {
  assert.deepEqual(conFeriado(['2027-01-01'], ''), ['2027-01-01']);
});
