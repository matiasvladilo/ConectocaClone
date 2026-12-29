import { pedidoWeb } from './pedidoWeb.ts';

const ORDER_EDIT_ROLES = new Set(['admin', 'dispatch', 'production']);
const EDITABLE_ORDER_STATUSES = new Set(['pending', 'in_progress', 'completed']);

// Un pedido web ya está pagado por el cliente: editarlo o cancelarlo implica
// devolver dinero en SumUp, así que solo el admin puede.
export function canEditOrder(role?: string, notas?: string | null): boolean {
  if (pedidoWeb(notas)) return role === 'admin';
  return Boolean(role && ORDER_EDIT_ROLES.has(role));
}

export function canCancelOrder(role?: string, notas?: string | null): boolean {
  if (pedidoWeb(notas)) return role === 'admin';
  return canEditOrder(role);
}

/** Los pedidos web no se borran (queda el registro del pago): se cancelan. */
export function canDeleteOrder(notas?: string | null): boolean {
  return !pedidoWeb(notas);
}

export function isOrderEditableStatus(status?: string): boolean {
  return Boolean(status && EDITABLE_ORDER_STATUSES.has(status));
}
