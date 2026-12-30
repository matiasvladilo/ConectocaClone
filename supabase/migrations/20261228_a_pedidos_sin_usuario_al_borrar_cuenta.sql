-- Eliminar una cuenta que tiene pedidos fallaba (23502).
--
-- `orders.user_id` y `production_orders.created_by` tienen FK a auth.users con
-- ON DELETE SET NULL, pero las columnas eran NOT NULL: al borrar el usuario
-- (DELETE /account → auth.admin.deleteUser, la ruta que revisa Apple por la
-- 5.1.1(v)) Postgres intentaba poner NULL y la restricción lo impedía. Pasaba
-- con cualquier local o dueño que tuviera un solo pedido.
--
-- Decisión (28/12/2026): los pedidos son registros del negocio y se conservan
-- sin usuario asociado. `customer_name` guarda el nombre del local, así que el
-- pedido sigue identificable. Es lo que ya describía el comentario de la ruta.
-- No se cambia la FK: SET NULL es lo que se quería; faltaba permitir el NULL.

ALTER TABLE public.orders ALTER COLUMN user_id DROP NOT NULL;
ALTER TABLE public.production_orders ALTER COLUMN created_by DROP NOT NULL;

COMMENT ON COLUMN public.orders.user_id IS
  'Quién hizo el pedido. NULL = la cuenta se eliminó; el local queda en customer_name.';
COMMENT ON COLUMN public.production_orders.created_by IS
  'Quién creó la orden de producción. NULL = la cuenta se eliminó.';
