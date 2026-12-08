/**
 * Un producto pausado está "fuera de temporada": no se vende ni se repone,
 * pero conserva receta, precio, SKU e historial y se puede reactivar.
 *
 * El backend NO filtra los pausados de `GET /products` —Gestión de productos
 * los necesita para poder reactivarlos, y el historial de pedidos para mostrar
 * su nombre—, así que cada pantalla que venda o reponga tiene que llamar a
 * esto. Está acá, y no inline en cada componente, para que la definición de
 * "pausado" sea una sola.
 *
 * Mira `pausedAt` con `!= null` a propósito: el campo llega como `null` del
 * backend nuevo, pero como `undefined` desde cualquier objeto armado antes de
 * que existiera la columna (una foto del carrito, un mock, una respuesta
 * cacheada por el service worker), y ninguno de esos casos está pausado.
 */
export function estaPausado(producto: { pausedAt?: string | null }): boolean {
  return producto.pausedAt != null;
}

/** Inverso de `estaPausado`, para usar directo como predicado de `.filter()`. */
export function estaActivo(producto: { pausedAt?: string | null }): boolean {
  return !estaPausado(producto);
}
