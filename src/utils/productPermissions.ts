/**
 * Espejo en el cliente de los permisos de productos de authz.ts.
 *
 * Existe para que las puertas de la interfaz y las del servidor no se
 * desincronicen. Antes estaban escritas a mano en cuatro lugares
 * (`role === 'admin' || role === 'production'` en App.tsx dos veces, en
 * UserProfile y en ProductManagement) y ya habían divergido: la fila de
 * "Movimientos de stock" miraba `role === 'admin'` y se los escondía a
 * `production`, que del lado del servidor sí los tenía permitidos.
 *
 * ESTO NO ES SEGURIDAD. Es solo para no ofrecer una pantalla que va a
 * responder 403. Quien manda es la matriz de authz.ts, en el servidor.
 * Al tocar una de las dos listas, tocar la otra.
 */

/** `productos.escribir`: crear, editar, pausar y eliminar productos. */
const ROLES_ESCRIBIR_PRODUCTOS = new Set(['admin', 'production', 'dispatch']);

/** `productos.kardex`: ver los movimientos de stock de un producto. */
const ROLES_KARDEX = new Set(['admin', 'production', 'dispatch']);

/**
 * Quién puede ABRIR la pantalla de Categorías (App.tsx).
 *
 * No incluye a `dispatch`: la puerta de `currentScreen === 'categories'` es
 * admin/production, así que un dispatch que tocara el botón caería en una
 * pantalla en blanco sin forma de volver. Gestión de Productos usa esto para
 * esconder ese botón.
 *
 * Ojo, no es el permiso del servidor: `categorias.gestionar` en authz.ts es
 * SOLO admin, así que a `production` la pantalla se le ofrece pero las
 * escrituras le dan 403. Eso ya era así antes y no se toca acá; esta lista
 * replica a propósito lo que la navegación permite hoy, no lo que debería ser.
 */
const ROLES_ABRIR_CATEGORIAS = new Set(['admin', 'production']);

export function puedeGestionarProductos(role?: string | null): boolean {
  return Boolean(role && ROLES_ESCRIBIR_PRODUCTOS.has(role));
}

export function puedeAbrirCategorias(role?: string | null): boolean {
  return Boolean(role && ROLES_ABRIR_CATEGORIAS.has(role));
}

export function puedeVerKardexProductos(role?: string | null): boolean {
  return Boolean(role && ROLES_KARDEX.has(role));
}
