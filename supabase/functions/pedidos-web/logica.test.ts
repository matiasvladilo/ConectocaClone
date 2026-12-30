import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LIMITES, ORIGENES_APP, codigoEntrada, errorLocal, tokenDe, armarCatalogo, entradaPago, errorDesdeRpc, listaOrigenes, origenPermitido, respuestaPedido, esJson, mismoSecreto } from './logica.ts';

test('origenPermitido acepta localhost y los orígenes configurados', () => {
  const lista = ['https://laoca.info'];
  assert.equal(origenPermitido('http://localhost:5191', lista), true);
  assert.equal(origenPermitido('http://127.0.0.1:4173', lista), true);
  assert.equal(origenPermitido('https://laoca.info', lista), true);
  assert.equal(origenPermitido('https://laoca.info.evil.com', lista), false);
  assert.equal(origenPermitido('', lista), false);
});

test('entradaPago deja solo los campos esperados y descarta precios', () => {
  const r = entradaPago({
    items: [{ empanadaId: 'a', cantidad: 2, precioUnitario: 1 }],
    localId: 'l', fechaRetiro: '2026-12-31', total: 1,
    cliente: { nombre: 'Ana', correo: 'a@b.cl', telefono: '987654321', extra: 'x' },
  });
  assert.deepEqual(r, {
    items: [{ empanadaId: 'a', cantidad: 2 }],
    localId: 'l', fechaRetiro: '2026-12-31',
    cliente: { nombre: 'Ana', correo: 'a@b.cl', telefono: '987654321' },
  });
});

test('entradaPago rechaza formas inválidas', () => {
  assert.equal(entradaPago(null), null);
  assert.equal(entradaPago({ items: 'x' }), null);
  assert.equal(entradaPago({ items: [], localId: 'l', fechaRetiro: 'f', cliente: {} }), null);
  assert.equal(entradaPago({ items: new Array(51).fill({ empanadaId: 'a', cantidad: 1 }), localId: 'l', fechaRetiro: 'f', cliente: { nombre: '', correo: '', telefono: '' } }), null);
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
    empanadas: [{ id: 'p1', nombre: 'Pino', marca: 'Cuadrada', imagen: '/empanadas/pino.svg', precio: 2500, entraPromo: true }],
    locales: [{ id: 'l1', nombre: 'La Oca PV', direccion: 'Av. 1', horario: 'Lun a dom', aceptaPedidosWeb: true }],
    config: { horaCorte: '18:00', diasMaximos: 14, zonaHoraria: 'America/Santiago', feriados: ['2027-01-01'], promo: null },
  });
});

test('armarCatalogo: promo encendida y empanadas que no entran', () => {
  const c = armarCatalogo(
    [{ product_id: 'p1', nombre_publico: 'Pino', marca: 'm', dibujo: 'pino', precio_publico: 3200, entra_promo: true },
     { product_id: 'p2', nombre_publico: 'Chaparrita', marca: 'm', dibujo: 'chaparrita', precio_publico: 1750, entra_promo: false }],
    [],
    { hora_corte: '18:00', dias_maximos: 14, zona_horaria: 'America/Santiago', feriados: [], promo_activa: true },
  );
  assert.deepEqual(c.empanadas.map((e) => e.entraPromo), [true, false]);
  assert.deepEqual(c.config.promo, { lleva: 6, paga: 5 });
});

const conLargo = (campo: keyof typeof LIMITES, largo: number) => {
  const v = (c: keyof typeof LIMITES) => 'a'.repeat(c === campo ? largo : 1);
  return {
    items: [{ empanadaId: v('empanadaId'), cantidad: 1 }],
    localId: v('localId'), fechaRetiro: v('fechaRetiro'),
    cliente: { nombre: v('nombre'), correo: v('correo'), telefono: v('telefono') },
  };
};

test('entradaPago acepta cada campo justo en su límite y rechaza uno más', () => {
  for (const [campo, max] of Object.entries(LIMITES) as [keyof typeof LIMITES, number][]) {
    assert.notEqual(entradaPago(conLargo(campo, max)), null, `${campo} en el límite`);
    assert.equal(entradaPago(conLargo(campo, max + 1)), null, `${campo} sobre el límite`);
  }
});

test('entradaPago ignora pagoRef, precios y totales que mande la web', () => {
  const r = entradaPago({
    items: [{ empanadaId: 'a', cantidad: 2, precio: 1 }], localId: 'l', fechaRetiro: '2026-12-31',
    cliente: { nombre: 'Ana', correo: 'a@b.cl', telefono: '912345678' }, pagoRef: 'x', total: 1,
  });
  assert.deepEqual(r, { items: [{ empanadaId: 'a', cantidad: 2 }], localId: 'l', fechaRetiro: '2026-12-31', cliente: { nombre: 'Ana', correo: 'a@b.cl', telefono: '912345678' } });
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
  const gratis = { productId: 'p1', nombre: 'Pino', cantidad: 1, precioUnitario: 0, subtotal: 0, gratis: true };
  assert.deepEqual(respuestaPedido({ ...data, items: [item, gratis] }).items[1],
    { empanadaId: 'p1', nombre: 'Pino', cantidad: 1, precioUnitario: 0, subtotal: 0, gratis: true });
});

test('tokenDe lee solo cabeceras Bearer', () => {
  assert.equal(tokenDe('Bearer abc.def'), 'abc.def');
  assert.equal(tokenDe('bearer   xyz'), 'xyz');
  assert.equal(tokenDe('Basic abc'), null);
  assert.equal(tokenDe(undefined), null);
  assert.equal(tokenDe('Bearer '), null);
});

test('codigoEntrada acepta solo un código corto', () => {
  assert.equal(codigoEntrada({ codigo: ' oca-k3f4 ' }), 'oca-k3f4');
  assert.equal(codigoEntrada({ codigo: '' }), null);
  assert.equal(codigoEntrada({ codigo: 'x'.repeat(21) }), null);
  assert.equal(codigoEntrada({ codigo: 7 }), null);
  assert.equal(codigoEntrada(null), null);
});

test('errorLocal traduce los rechazos de la base', () => {
  assert.deepEqual(errorLocal('CODIGO_NO_ENCONTRADO'), { status: 404, error: 'CODIGO_NO_ENCONTRADO' });
  assert.deepEqual(errorLocal('AUN_NO_LLEGA'), { status: 409, error: 'AUN_NO_LLEGA' });
  assert.deepEqual(errorLocal('PEDIDO_CANCELADO'), { status: 409, error: 'PEDIDO_CANCELADO' });
  assert.deepEqual(errorLocal('YA_RECIBIDO'), { status: 409, error: 'YA_RECIBIDO' });
  assert.deepEqual(errorLocal('NO_RECIBIDO'), { status: 409, error: 'NO_RECIBIDO' });
  assert.deepEqual(errorLocal('YA_ENTREGADO:30/12 12:41'), { status: 409, error: 'YA_ENTREGADO:30/12 12:41' });
  assert.deepEqual(errorLocal('NO_AUTORIZADO'), { status: 401, error: 'NO_AUTORIZADO' });
  assert.deepEqual(errorLocal('JWT expired'), { status: 401, error: 'NO_AUTORIZADO' });
  assert.deepEqual(errorLocal('invalid JWT: unable to parse'), { status: 401, error: 'NO_AUTORIZADO' });
  assert.deepEqual(errorLocal('otra cosa'), { status: 500, error: 'ERROR_INTERNO' });
});

test('listaOrigenes quita la barra final y ORIGENES_APP trae las apps móviles', () => {
  assert.deepEqual(listaOrigenes('https://conectoca.app/, https://laoca.info'), ['https://conectoca.app', 'https://laoca.info']);
  assert.deepEqual(ORIGENES_APP, ['capacitor://localhost', 'https://localhost']);
});

test('esJson exige application/json', () => {
  assert.equal(esJson('application/json'), true);
  assert.equal(esJson('application/json; charset=utf-8'), true);
  assert.equal(esJson('text/plain'), false);
  assert.equal(esJson(undefined), false);
});

test('mismoSecreto compara sin atajos y rechaza vacíos', () => {
  assert.equal(mismoSecreto('abc123', 'abc123'), true);
  assert.equal(mismoSecreto('abc124', 'abc123'), false);
  assert.equal(mismoSecreto('abc', 'abc123'), false);
  assert.equal(mismoSecreto('', ''), false);
  assert.equal(mismoSecreto(undefined, 'abc'), false);
});
