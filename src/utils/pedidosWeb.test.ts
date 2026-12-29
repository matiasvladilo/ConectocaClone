import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agruparPorDia, avisoPaso, estadoVisible, fechaHoySantiago, mensajeEntrega, normalizarCodigo } from './pedidosWeb.ts';

test('normalizarCodigo acepta cómo lo dicta o escribe el cliente', () => {
  assert.equal(normalizarCodigo('OCA-4F7K'), 'OCA-4F7K');
  assert.equal(normalizarCodigo(' oca-4f7k '), 'OCA-4F7K');
  assert.equal(normalizarCodigo('oca 4f7k'), 'OCA-4F7K');
  assert.equal(normalizarCodigo('oca4f7k'), 'OCA-4F7K');
  assert.equal(normalizarCodigo('4f7k'), 'OCA-4F7K');
  assert.equal(normalizarCodigo(''), '');
});

test('estadoVisible combina el registro web con el pedido de Conectoca', () => {
  assert.deepEqual(estadoVisible('pagado', 'pending'), { etiqueta: 'En preparación', tono: 'gris', puedeEntregar: false, puedeRecibir: false });
  assert.deepEqual(estadoVisible('pagado', 'in_progress'), { etiqueta: 'En preparación', tono: 'gris', puedeEntregar: false, puedeRecibir: false });
  // Sin "Recibido" no se puede entregar: primero se marca y se avisa al cliente.
  assert.deepEqual(estadoVisible('pagado', 'completed'), { etiqueta: 'Listo en producción', tono: 'azul', puedeEntregar: false, puedeRecibir: true });
  assert.deepEqual(estadoVisible('pagado', 'dispatched'), { etiqueta: 'En camino', tono: 'naranja', puedeEntregar: false, puedeRecibir: true });
  // Marcado "Recibido" en Mis Pedidos pero no en Clientes: igual hay que tocar "Recibido" aquí.
  assert.deepEqual(estadoVisible('pagado', 'delivered'), { etiqueta: 'En el local', tono: 'azul', puedeEntregar: false, puedeRecibir: true });
  assert.deepEqual(estadoVisible('pagado', 'delivered', '2026-12-30T15:00:00Z'), { etiqueta: 'En el local', tono: 'azul', puedeEntregar: true, puedeRecibir: false });
  assert.deepEqual(estadoVisible('entregado', 'delivered', '2026-12-30T15:00:00Z'), { etiqueta: 'Entregado al cliente', tono: 'verde', puedeEntregar: false, puedeRecibir: false });
  assert.deepEqual(estadoVisible('pagado', 'cancelled'), { etiqueta: 'Cancelado', tono: 'rojo', puedeEntregar: false, puedeRecibir: false });
  assert.deepEqual(estadoVisible('cancelado', null), { etiqueta: 'Cancelado', tono: 'rojo', puedeEntregar: false, puedeRecibir: false });
});

test('agruparPorDia respeta el orden de llegada', () => {
  const g = agruparPorDia([{ fecha_retiro: '2026-12-31', id: 1 }, { fecha_retiro: '2026-12-31', id: 2 }, { fecha_retiro: '2027-01-02', id: 3 }]);
  assert.deepEqual(g.map((x) => [x.fecha, x.filas.length]), [['2026-12-31', 2], ['2027-01-02', 1]]);
});

test('fechaHoySantiago usa la hora de Chile', () => {
  assert.equal(fechaHoySantiago(new Date('2026-12-31T02:30:00Z')), '2026-12-30'); // 23:30 del 30 en Santiago
  assert.equal(fechaHoySantiago(new Date('2026-12-31T03:30:00Z')), '2026-12-31');
});

test('mensajeEntrega explica cada rechazo', () => {
  assert.equal(mensajeEntrega('CODIGO_NO_ENCONTRADO'), 'No hay un pedido web con ese código en este local.');
  assert.equal(mensajeEntrega('YA_ENTREGADO:30/12 13:05'), 'Este pedido ya fue entregado el 30/12 13:05.');
  assert.equal(mensajeEntrega('AUN_NO_LLEGA'), 'Este pedido todavía no sale de producción.');
  assert.equal(mensajeEntrega('PEDIDO_CANCELADO'), 'Este pedido fue cancelado.');
  assert.equal(mensajeEntrega('YA_RECIBIDO', 'recibir'), 'Este pedido ya estaba marcado como recibido.');
  assert.equal(mensajeEntrega('NO_RECIBIDO'), 'Primero marca "Recibido": así le avisamos al cliente que ya puede retirar.');
  assert.equal(mensajeEntrega('NO_AUTORIZADO'), 'Tu sesión venció. Cierra sesión y vuelve a entrar.');
  assert.equal(mensajeEntrega('SIN_CONEXION'), 'No hay conexión. Revisa internet e intenta de nuevo.');
  assert.equal(mensajeEntrega('otra cosa'), 'No se pudo entregar. Intenta de nuevo.');
  assert.equal(mensajeEntrega('otra cosa', 'recibir'), 'No se pudo marcar como recibido. Intenta de nuevo.');
});

test('avisoPaso dice si el cliente recibió el correo', () => {
  assert.deepEqual(avisoPaso('recibir', true), { tipo: 'exito', texto: 'Listo. Le avisamos al cliente que ya puede retirar.' });
  assert.deepEqual(avisoPaso('entregar', true), { tipo: 'exito', texto: 'Pedido entregado. Le enviamos la confirmación al cliente.' });
  assert.deepEqual(avisoPaso('recibir', false), { tipo: 'advertencia', texto: 'Se marcó como recibido, pero no se pudo enviar el correo al cliente.' });
  assert.deepEqual(avisoPaso('entregar', false), { tipo: 'advertencia', texto: 'Pedido entregado, pero no se pudo enviar el correo al cliente.' });
});
