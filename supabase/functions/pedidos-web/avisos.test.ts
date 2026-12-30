import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COLUMNA_CORREO, avisar, type DepsAviso, type FilaAviso } from './avisos.ts';

const fila: FilaAviso = {
  id: 'pw-1', codigo: 'OCA-K3F4', cliente_nombre: 'Ana Pérez', cliente_correo: 'ana@correo.cl', fecha_retiro: '2026-12-30',
  total: 7200, items: [{ productId: 'p', nombre: 'Pino', cantidad: 2, precioUnitario: 2500, subtotal: 5000 }],
  entregado_at: '2026-12-30T15:41:00Z', local_profile_id: 'loc-1',
};
const opciones = { logoUrl: 'https://x/logo.png' };

function deps(cambios: Partial<DepsAviso> = {}) {
  const registro = {
    reservas: [] as string[], liberados: [] as string[], enviados: [] as { to: string; subject: string }[], idempotencias: [] as string[],
  };
  const d: DepsAviso = {
    reservar: async (_id, columna) => { registro.reservas.push(columna); return fila; },
    liberar: async (_id, columna) => { registro.liberados.push(columna); },
    local: async () => ({ nombre: 'La Oca La Reina', direccion: 'Av. Ejemplo 1234', horario: 'Lun a sáb' }),
    enviar: async (to, correo, idempotencia) => { registro.enviados.push({ to, subject: correo.subject }); registro.idempotencias.push(idempotencia); },
    ...cambios,
  };
  return { d, registro };
}

test('cada tipo reserva su columna y manda su correo', async () => {
  for (const [tipo, asunto] of [
    ['compra', 'Tu pedido OCA-K3F4 está confirmado'],
    ['recibido', 'Tu pedido ya está en La Oca La Reina'],
    ['entregado', 'Retiraste tu pedido OCA-K3F4'],
    ['cancelado', 'Tu pedido OCA-K3F4 fue cancelado'],
  ] as const) {
    const { d, registro } = deps();
    assert.equal(await avisar(d, 'pw-1', tipo, opciones), 'enviado');
    assert.deepEqual(registro.reservas, [COLUMNA_CORREO[tipo]]);
    assert.deepEqual(registro.enviados, [{ to: 'ana@correo.cl', subject: asunto }]);
    assert.deepEqual(registro.idempotencias, [`pw-1:${tipo}`]);
    assert.deepEqual(registro.liberados, []);
  }
  assert.deepEqual(COLUMNA_CORREO, { compra: 'correo_compra_at', recibido: 'correo_recibido_at', entregado: 'correo_entregado_at', cancelado: 'correo_cancelado_at' });
});

test('si ya se mandó, no se manda de nuevo', async () => {
  const { d, registro } = deps({ reservar: async () => null });
  assert.equal(await avisar(d, 'pw-1', 'compra', opciones), 'ya_enviado');
  assert.deepEqual(registro.enviados, []);
});

test('si Resend falla, libera la reserva para no marcarlo como enviado', async () => {
  const { d, registro } = deps({ enviar: async () => { throw new Error('caído'); } });
  assert.equal(await avisar(d, 'pw-1', 'recibido', opciones), 'fallo');
  assert.deepEqual(registro.liberados, ['correo_recibido_at']);
});

test('si falta el local, también libera y avisa fallo', async () => {
  const { d, registro } = deps({ local: async () => null });
  assert.equal(await avisar(d, 'pw-1', 'compra', opciones), 'fallo');
  assert.deepEqual(registro.liberados, ['correo_compra_at']);
  assert.deepEqual(registro.enviados, []);
});

test('si la reserva misma falla, no libera nada', async () => {
  const { d, registro } = deps({ reservar: async () => { throw new Error('db'); } });
  assert.equal(await avisar(d, 'pw-1', 'entregado', opciones), 'fallo');
  assert.deepEqual(registro.liberados, []);
});

const pago = {
  comercio: 'minimarket la oca limitada', fechaHora: '2026-12-30T13:18:57Z', tarjeta: 'Visa •••• 0091', cuotas: 1,
  total: 7200, iva: 1150, numeroRecibo: 'S1', numeroTransaccion: 'TX1', codigoAutorizacion: '000001',
};

test('el comprobante de pago se pide solo para el correo de compra', async () => {
  const pedidos: [string, number][] = [];
  const html: string[] = [];
  for (const tipo of ['compra', 'recibido', 'entregado', 'cancelado'] as const) {
    const { d } = deps({
      comprobante: async (id, total) => { pedidos.push([id, total]); return pago; },
      enviar: async (_to, correo) => { html.push(correo.html); },
    });
    assert.equal(await avisar(d, 'pw-1', tipo, opciones), 'enviado');
  }
  assert.deepEqual(pedidos, [['pw-1', 7200]]);
  assert.ok(html[0].includes('COMPROBANTE DE PAGO'));
  for (const h of html.slice(1)) assert.ok(!h.includes('COMPROBANTE DE PAGO'));
});

test('si SumUp no entrega el recibo, el comprobante de compra sale igual, sin el recuadro', async () => {
  const html: string[] = [];
  const { d, registro } = deps({
    comprobante: async () => { throw new Error('SumUp caído'); },
    enviar: async (_to, correo) => { html.push(correo.html); },
  });
  assert.equal(await avisar(d, 'pw-1', 'compra', opciones), 'enviado');
  assert.deepEqual(registro.liberados, []);
  assert.equal(html.length, 1);
  assert.ok(!html[0].includes('COMPROBANTE DE PAGO'));
});
