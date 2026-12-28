import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LIMITES, armarCatalogo, entradaPedido, errorDesdeRpc, listaOrigenes, origenPermitido, respuestaPedido } from './logica.ts';

test('origenPermitido acepta localhost y los orígenes configurados', () => {
  const lista = ['https://laoca.info'];
  assert.equal(origenPermitido('http://localhost:5191', lista), true);
  assert.equal(origenPermitido('http://127.0.0.1:4173', lista), true);
  assert.equal(origenPermitido('https://laoca.info', lista), true);
  assert.equal(origenPermitido('https://laoca.info.evil.com', lista), false);
  assert.equal(origenPermitido('', lista), false);
});

test('entradaPedido deja solo los campos esperados y descarta precios', () => {
  const r = entradaPedido({
    items: [{ empanadaId: 'a', cantidad: 2, precioUnitario: 1 }],
    localId: 'l', fechaRetiro: '2026-12-31', total: 1,
    cliente: { nombre: 'Ana', correo: 'a@b.cl', telefono: '987654321', extra: 'x' },
    pagoRef: 'simulado-1',
  });
  assert.deepEqual(r, {
    items: [{ empanadaId: 'a', cantidad: 2 }],
    localId: 'l', fechaRetiro: '2026-12-31',
    cliente: { nombre: 'Ana', correo: 'a@b.cl', telefono: '987654321' },
    pagoRef: 'simulado-1',
  });
});

test('entradaPedido rechaza formas inválidas', () => {
  assert.equal(entradaPedido(null), null);
  assert.equal(entradaPedido({ items: 'x' }), null);
  assert.equal(entradaPedido({ items: [], localId: 'l', fechaRetiro: 'f', cliente: {}, pagoRef: 'p' }), null);
  assert.equal(entradaPedido({ items: new Array(51).fill({ empanadaId: 'a', cantidad: 1 }), localId: 'l', fechaRetiro: 'f', cliente: { nombre: '', correo: '', telefono: '' }, pagoRef: 'p' }), null);
});

test('errorDesdeRpc traduce los códigos conocidos', () => {
  assert.deepEqual(errorDesdeRpc('FECHA_NO_DISPONIBLE'), { status: 409, error: 'FECHA_NO_DISPONIBLE', mensaje: 'El día que elegiste ya no está disponible. Elige otro día.' });
  assert.equal(errorDesdeRpc('LOCAL_NO_DISPONIBLE').status, 409);
  assert.equal(errorDesdeRpc('PRODUCTO_NO_DISPONIBLE').status, 409);
  assert.equal(errorDesdeRpc('STOCK_INSUFICIENTE:Empanada Pino').error, 'PRODUCTO_NO_DISPONIBLE');
  assert.equal(errorDesdeRpc('CATEGORIA_NO_PERMITIDA:Empanada Pino').error, 'PRODUCTO_NO_DISPONIBLE');
  assert.equal(errorDesdeRpc('DATOS_INVALIDOS').status, 400);
  assert.deepEqual(errorDesdeRpc('algo raro'), { status: 500, error: 'ERROR_INTERNO', mensaje: 'No pudimos registrar tu pedido. Intenta de nuevo.' });
});

test('armarCatalogo da la forma que usa la web', () => {
  const c = armarCatalogo(
    [{ product_id: 'p1', nombre_publico: 'Pino', marca: 'Cuadrada', dibujo: 'pino', precio_publico: 2500 }],
    [{ profile_id: 'l1', nombre_publico: 'La Oca PV', direccion: 'Av. 1', horario: 'Lun a dom' }],
    { hora_corte: '18:00', dias_maximos: 14, zona_horaria: 'America/Santiago', feriados: ['2027-01-01'] },
  );
  assert.deepEqual(c, {
    empanadas: [{ id: 'p1', nombre: 'Pino', marca: 'Cuadrada', imagen: '/empanadas/pino.svg', precio: 2500 }],
    locales: [{ id: 'l1', nombre: 'La Oca PV', direccion: 'Av. 1', horario: 'Lun a dom', aceptaPedidosWeb: true }],
    config: { horaCorte: '18:00', diasMaximos: 14, zonaHoraria: 'America/Santiago', feriados: ['2027-01-01'] },
  });
});

const conLargo = (campo: keyof typeof LIMITES, largo: number) => {
  const v = (c: keyof typeof LIMITES) => 'a'.repeat(c === campo ? largo : 1);
  return {
    items: [{ empanadaId: v('empanadaId'), cantidad: 1 }],
    localId: v('localId'), fechaRetiro: v('fechaRetiro'),
    cliente: { nombre: v('nombre'), correo: v('correo'), telefono: v('telefono') },
    pagoRef: v('pagoRef'),
  };
};

test('entradaPedido acepta cada campo justo en su límite y rechaza uno más', () => {
  for (const [campo, max] of Object.entries(LIMITES) as [keyof typeof LIMITES, number][]) {
    assert.notEqual(entradaPedido(conLargo(campo, max)), null, `${campo} en el límite`);
    assert.equal(entradaPedido(conLargo(campo, max + 1)), null, `${campo} sobre el límite`);
  }
});

test('listaOrigenes limpia espacios y entradas vacías', () => {
  assert.deepEqual(listaOrigenes(' https://a.cl , ,https://b.cl,'), ['https://a.cl', 'https://b.cl']);
  assert.deepEqual(listaOrigenes(''), []);
  assert.deepEqual(listaOrigenes(null), []);
  assert.deepEqual(listaOrigenes(undefined), []);
});

test('respuestaPedido cambia productId por empanadaId y no deja pasar otros campos', () => {
  const item = { productId: 'p1', nombre: 'Pino', cantidad: 2, precioUnitario: 2500, subtotal: 5000 };
  const data = { codigoRetiro: 'OCA-AB23', fechaRetiro: '2026-12-31', total: 5000, localId: 'l1', items: [item], interno: 'x' };
  assert.deepEqual(respuestaPedido(data), {
    codigoRetiro: 'OCA-AB23', fechaRetiro: '2026-12-31', total: 5000, localId: 'l1',
    items: [{ empanadaId: 'p1', nombre: 'Pino', cantidad: 2, precioUnitario: 2500, subtotal: 5000 }],
  });
});
