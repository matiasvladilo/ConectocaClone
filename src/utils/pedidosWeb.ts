// Lógica pura de las pantallas "Clientes" (local) y "Pedidos web" (admin).

export type EstadoWeb = 'pagado' | 'entregado' | 'cancelado';
export type Tono = 'gris' | 'azul' | 'naranja' | 'verde' | 'rojo';

export function normalizarCodigo(entrada: string): string {
  const limpio = entrada.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!limpio) return '';
  const resto = limpio.startsWith('OCA') ? limpio.slice(3) : limpio;
  return `OCA-${resto}`;
}

export function estadoVisible(estado: EstadoWeb, estadoPedido: string | null): { etiqueta: string; tono: Tono; puedeEntregar: boolean } {
  if (estado === 'entregado') return { etiqueta: 'Entregado al cliente', tono: 'verde', puedeEntregar: false };
  if (estado === 'cancelado' || estadoPedido === 'cancelled' || estadoPedido === null) {
    return { etiqueta: 'Cancelado', tono: 'rojo', puedeEntregar: false };
  }
  switch (estadoPedido) {
    case 'completed': return { etiqueta: 'Listo en producción', tono: 'azul', puedeEntregar: true };
    case 'dispatched': return { etiqueta: 'En camino', tono: 'naranja', puedeEntregar: true };
    case 'delivered': return { etiqueta: 'En el local', tono: 'azul', puedeEntregar: true };
    default: return { etiqueta: 'En preparación', tono: 'gris', puedeEntregar: false };
  }
}

export function agruparPorDia<T extends { fecha_retiro: string }>(filas: T[]): { fecha: string; filas: T[] }[] {
  const grupos: { fecha: string; filas: T[] }[] = [];
  for (const fila of filas) {
    const ultimo = grupos[grupos.length - 1];
    if (ultimo && ultimo.fecha === fila.fecha_retiro) ultimo.filas.push(fila);
    else grupos.push({ fecha: fila.fecha_retiro, filas: [fila] });
  }
  return grupos;
}

export function fechaHoySantiago(ahora: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Santiago', year: 'numeric', month: '2-digit', day: '2-digit' }).format(ahora);
}

export function mensajeEntrega(error: string): string {
  if (error.startsWith('YA_ENTREGADO:')) return `Este pedido ya fue entregado el ${error.slice('YA_ENTREGADO:'.length)}.`;
  switch (error) {
    case 'CODIGO_NO_ENCONTRADO': return 'No hay un pedido web con ese código en este local.';
    case 'AUN_NO_LLEGA': return 'Este pedido todavía no sale de producción.';
    case 'PEDIDO_CANCELADO': return 'Este pedido fue cancelado.';
    default: return 'No se pudo entregar. Intenta de nuevo.';
  }
}
