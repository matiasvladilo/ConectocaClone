/**
 * Orden de los productos en la guía de despacho.
 *
 * El problema que resuelve: `order_items` se borra y se reinserta entero en
 * cada edición del pedido (RPC update_order_with_stock), así que las 44 líneas
 * quedan con el mismo `created_at` al milisegundo y ninguna consulta pide un
 * ORDER BY. Postgres devuelve entonces el orden físico del heap, que es
 * arbitrario: dos impresiones del MISMO pedido salían con los productos
 * barajados y eran imposibles de comparar línea por línea.
 *
 * El criterio es agrupar por la categoría propia del producto (la hoja del
 * árbol: "Bebidas y Aguas", "Galletas y cereales", "Abarrotes"…, no la raíz
 * "DISTRIBUIDORA"), y dentro de cada grupo por nombre. Las categorías van en
 * el orden de ORDEN_PRIORITARIO y después alfabético. Así la guía sigue el
 * recorrido de la bodega y además queda determinista.
 */

export interface ItemGuia {
  name: string;
  categoryName?: string | null;
}

// 'es' con sensitivity base para que "Lácteos" no se vaya al final por la
// tilde y "ABARROTES" ordene junto a "Abarrotes".
const colator = new Intl.Collator('es', { sensitivity: 'base', numeric: true });

/**
 * Categorías que van primero, en este orden. Lo que no esté acá sigue después,
 * alfabético. Es el recorrido de la bodega: las bebidas se cargan primero
 * porque son el volumen grande del pedido.
 *
 * Para cambiarlo, basta agregar o reordenar nombres en esta lista (se comparan
 * sin distinguir tildes ni mayúsculas).
 */
const ORDEN_PRIORITARIO = ['Bebidas y Aguas'];

function categoria(item: ItemGuia): string {
  return (item.categoryName ?? '').trim();
}

function prioridad(cat: string): number {
  const i = ORDEN_PRIORITARIO.findIndex((c) => colator.compare(c, cat) === 0);
  return i === -1 ? ORDEN_PRIORITARIO.length : i;
}

export function ordenarPorCategoria<T extends ItemGuia>(items: T[]): T[] {
  // Si ninguna línea trae categoría, se respeta el orden original en vez de
  // reordenar por nombre: pasa con los pedidos de productos libres (sin
  // product_id) y mientras la Edge Function vieja siga desplegada. Reordenar
  // ahí sería un cambio silencioso sin el beneficio de agrupar.
  if (!items.some((item) => categoria(item) !== '')) return [...items];

  return [...items].sort((a, b) => {
    const ca = categoria(a);
    const cb = categoria(b);

    // Lo que no tiene categoría va al final, no mezclado al principio.
    if (ca === '' !== (cb === '')) return ca === '' ? 1 : -1;

    const porPrioridad = prioridad(ca) - prioridad(cb);
    if (porPrioridad !== 0) return porPrioridad;

    const porCategoria = colator.compare(ca, cb);
    if (porCategoria !== 0) return porCategoria;

    return colator.compare(a.name ?? '', b.name ?? '');
  });
}
