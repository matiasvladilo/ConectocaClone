// Lógica pura de las pantallas "Clientes" (local) y "Pedidos web" (admin).

export type EstadoWeb = 'pagado' | 'entregado' | 'cancelado';
export type Tono = 'gris' | 'azul' | 'naranja' | 'verde' | 'rojo';

export function normalizarCodigo(entrada: string): string {
  const limpio = entrada.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!limpio) return '';
  const resto = limpio.startsWith('OCA') ? limpio.slice(3) : limpio;
  return `OCA-${resto}`;
}

export type PasoLocal = 'recibir' | 'entregar';

export function estadoVisible(
  estado: EstadoWeb,
  estadoPedido: string | null,
  recibidoAt: string | null = null,
): { etiqueta: string; tono: Tono; puedeEntregar: boolean; puedeRecibir: boolean } {
  if (estado === 'entregado') return { etiqueta: 'Entregado al cliente', tono: 'verde', puedeEntregar: false, puedeRecibir: false };
  if (estado === 'cancelado' || estadoPedido === 'cancelled' || estadoPedido === null) {
    return { etiqueta: 'Cancelado', tono: 'rojo', puedeEntregar: false, puedeRecibir: false };
  }
  if (recibidoAt) return { etiqueta: 'En el local', tono: 'azul', puedeEntregar: true, puedeRecibir: false };
  switch (estadoPedido) {
    // Sin "Recibido" no se entrega: primero se marca y el cliente recibe el aviso de que puede retirar.
    case 'completed': return { etiqueta: 'Listo en producción', tono: 'azul', puedeEntregar: false, puedeRecibir: true };
    case 'dispatched': return { etiqueta: 'En camino', tono: 'naranja', puedeEntregar: false, puedeRecibir: true };
    case 'delivered': return { etiqueta: 'En el local', tono: 'azul', puedeEntregar: false, puedeRecibir: true };
    default: return { etiqueta: 'En preparación', tono: 'gris', puedeEntregar: false, puedeRecibir: false };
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

export function mensajeEntrega(error: string, paso: PasoLocal = 'entregar'): string {
  if (error.startsWith('YA_ENTREGADO:')) return `Este pedido ya fue entregado el ${error.slice('YA_ENTREGADO:'.length)}.`;
  switch (error) {
    case 'CODIGO_NO_ENCONTRADO': return 'No hay un pedido web con ese código en este local.';
    case 'AUN_NO_LLEGA': return 'Este pedido todavía no sale de producción.';
    case 'PEDIDO_CANCELADO': return 'Este pedido fue cancelado.';
    case 'YA_RECIBIDO': return 'Este pedido ya estaba marcado como recibido.';
    case 'NO_RECIBIDO': return 'Primero marca "Recibido": así le avisamos al cliente que ya puede retirar.';
    case 'NO_AUTORIZADO': return 'Tu sesión venció. Cierra sesión y vuelve a entrar.';
    case 'SIN_CONEXION': return 'No hay conexión. Revisa internet e intenta de nuevo.';
    default: return paso === 'recibir' ? 'No se pudo marcar como recibido. Intenta de nuevo.' : 'No se pudo entregar. Intenta de nuevo.';
  }
}

export function avisoPaso(paso: PasoLocal, correo: boolean): { tipo: 'exito' | 'advertencia'; texto: string } {
  if (paso === 'recibir') {
    return correo
      ? { tipo: 'exito', texto: 'Listo. Le avisamos al cliente que ya puede retirar.' }
      : { tipo: 'advertencia', texto: 'Se marcó como recibido, pero no se pudo enviar el correo al cliente.' };
  }
  return correo
    ? { tipo: 'exito', texto: 'Pedido entregado. Le enviamos la confirmación al cliente.' }
    : { tipo: 'advertencia', texto: 'Pedido entregado, pero no se pudo enviar el correo al cliente.' };
}
