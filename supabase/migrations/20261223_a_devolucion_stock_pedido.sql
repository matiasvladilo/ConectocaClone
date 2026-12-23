-- Devolución de stock al cancelar o borrar un pedido, atómica e idempotente.
--
-- Dos bugs que esto arregla (incidente del 22/12/2026, pedido 4656160b…):
--   1. Cancelar un pedido solo cambiaba `status`: el stock despachado nunca volvía.
--   2. Borrar devolvía el stock producto por producto desde la Edge Function y
--      recién al final borraba el pedido. Con 37 líneas tardó ~28 s; un segundo
--      DELETE del mismo pedido llegó en el medio, lo encontró todavía vivo y
--      devolvió todo otra vez (258 unidades por 129 despachadas).
--
-- Ahora las dos operaciones son una sola transacción con el pedido bloqueado
-- (FOR UPDATE), y `stock_devuelto_at` marca que el stock ya volvió: cancelar y
-- después borrar no devuelve dos veces, y dos requests simultáneos se
-- serializan (el segundo espera, ve el pedido ya borrado o ya devuelto, y no
-- hace nada).

ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS stock_devuelto_at timestamptz;

COMMENT ON COLUMN public.orders.stock_devuelto_at IS
  'Cuándo se devolvió al inventario el stock de este pedido (al cancelarlo). NULL = el stock sigue descontado.';

-- Interna: devuelve stock + lotes de cada línea y escribe el kardex. Asume que
-- quien la llama ya tiene el pedido bloqueado.
CREATE OR REPLACE FUNCTION public._devolver_stock_pedido(p_order_id uuid, p_user uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_item record;
  v_prod record;
  v_ol record;
  v_con_lotes boolean;
BEGIN
  FOR v_item IN
    SELECT oi.id, oi.product_id, oi.quantity
    FROM order_items oi
    WHERE oi.order_id = p_order_id AND oi.product_id IS NOT NULL
    ORDER BY oi.product_id, oi.id
  LOOP
    SELECT p.id, p.name, p.business_id, p.stock, p.unlimited_stock, p.track_stock
      INTO v_prod FROM products p WHERE p.id = v_item.product_id FOR UPDATE;
    IF NOT FOUND THEN CONTINUE; END IF;
    IF v_prod.unlimited_stock OR v_prod.track_stock = false OR v_prod.stock = -1 THEN CONTINUE; END IF;

    UPDATE products SET stock = stock + v_item.quantity WHERE id = v_prod.id;
    INSERT INTO stock_events (business_id, product_id, product_name, type, quantity, stock_after, order_id, created_by)
      VALUES (v_prod.business_id, v_prod.id, v_prod.name, 'devolucion', v_item.quantity,
              v_prod.stock + v_item.quantity, p_order_id, p_user);

    -- Cada unidad vuelve al lote exacto del que salió (se reabre aunque esté en 0).
    v_con_lotes := false;
    FOR v_ol IN SELECT ol.lot_id, ol.cantidad FROM order_item_lots ol WHERE ol.order_item_id = v_item.id
    LOOP
      PERFORM public.devolver_a_lote(v_ol.lot_id, v_ol.cantidad);
      v_con_lotes := true;
    END LOOP;
    IF v_con_lotes THEN
      PERFORM public.recalcular_precio_producto(v_prod.id);
    END IF;
  END LOOP;

  UPDATE orders SET stock_devuelto_at = now() WHERE id = p_order_id;
END;
$function$;

-- Cancela el pedido y devuelve su stock. Devuelve true si devolvió stock en
-- esta llamada; false si ya estaba cancelado o ya se había devuelto.
CREATE OR REPLACE FUNCTION public.cancelar_pedido_con_stock(p_order_id uuid, p_user uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_order record;
BEGIN
  SELECT id, status, stock_devuelto_at INTO v_order FROM orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'PEDIDO_NO_ENCONTRADO'; END IF;

  -- Un pedido que ya estaba cancelado antes de este arreglo nunca devolvió su
  -- stock, pero tampoco se le devuelve acá: esos casos se revisan a mano (el
  -- inventario pudo haberse corregido con conteos desde entonces).
  IF v_order.status = 'cancelled' OR v_order.stock_devuelto_at IS NOT NULL THEN
    UPDATE orders SET status = 'cancelled' WHERE id = p_order_id;
    RETURN false;
  END IF;

  PERFORM public._devolver_stock_pedido(p_order_id, p_user);
  UPDATE orders SET status = 'cancelled' WHERE id = p_order_id;
  RETURN true;
END;
$function$;

-- Borra el pedido devolviendo su stock solo si todavía no volvió. Devuelve
-- false si el pedido ya no existe (p. ej. un segundo DELETE que esperó al primero).
CREATE OR REPLACE FUNCTION public.eliminar_pedido_con_stock(p_order_id uuid, p_user uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_order record;
BEGIN
  SELECT id, stock_devuelto_at INTO v_order FROM orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;

  IF v_order.stock_devuelto_at IS NULL THEN
    PERFORM public._devolver_stock_pedido(p_order_id, p_user);
  END IF;

  DELETE FROM orders WHERE id = p_order_id;
  RETURN true;
END;
$function$;

-- Reciben el usuario por parámetro y saltan el RLS: solo la Edge Function
-- (service_role), que ya autorizó al usuario, puede llamarlas.
REVOKE ALL ON FUNCTION public._devolver_stock_pedido(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.cancelar_pedido_con_stock(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.eliminar_pedido_con_stock(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cancelar_pedido_con_stock(uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.eliminar_pedido_con_stock(uuid, uuid) TO service_role;

-- Editar un pedido cuyo stock ya volvió calcularía los deltas contra líneas
-- que ya no están descontadas. La UI no ofrece editar un cancelado, pero la
-- RPC se llama directo desde el cliente: se bloquea también acá. Se inserta el
-- chequeo en la definición viva para no reescribir a mano la función entera.
DO $$
DECLARE
  v_def text := pg_get_functiondef('public.update_order_with_stock(text,jsonb)'::regprocedure);
  v_ancla text := '  -- Tabla de trabajo con el desglose de lotes del pedido.';
  v_chequeo text := E'  IF EXISTS (SELECT 1 FROM orders WHERE id = v_order_id AND stock_devuelto_at IS NOT NULL) THEN\n'
                 || E'    RAISE EXCEPTION ''PEDIDO_CANCELADO'';\n'
                 || E'  END IF;\n\n';
BEGIN
  IF position('PEDIDO_CANCELADO' IN v_def) > 0 THEN RETURN; END IF;
  IF position(v_ancla IN v_def) = 0 THEN
    RAISE EXCEPTION 'No se encontró el punto de inserción en update_order_with_stock';
  END IF;
  EXECUTE replace(v_def, v_ancla, v_chequeo || v_ancla);
END $$;
