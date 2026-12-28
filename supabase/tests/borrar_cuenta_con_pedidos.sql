-- Prueba autorrevertida: correr con execute_sql. Éxito = error 'PRUEBAS_OK'.
-- Todo lo que crea se deshace con el RAISE final (no deja datos).
--
-- Borra de auth.users (lo mismo que hace auth.admin.deleteUser) a un local con
-- pedidos y al dueño único de un negocio con pedidos, y verifica que los
-- pedidos quedan con user_id NULL, conservando líneas y nombre del local.
-- Antes de 20261228_a_pedidos_sin_usuario_al_borrar_cuenta fallaba con 23502.
DO $$
DECLARE
  b1 uuid := gen_random_uuid(); b2 uuid := gen_random_uuid();
  adm uuid := gen_random_uuid(); loc uuid := gen_random_uuid(); solo uuid := gen_random_uuid();
  ped1 uuid := gen_random_uuid(); ped2 uuid := gen_random_uuid(); ped3 uuid := gen_random_uuid();
  prodord uuid := gen_random_uuid();
  r record;
  n int;
BEGIN
  INSERT INTO auth.users (id, email) VALUES (adm, adm || '@x.test'), (loc, loc || '@x.test'), (solo, solo || '@x.test');
  INSERT INTO businesses (id, name, owner_id) VALUES (b1, 'Prueba A', adm), (b2, 'Prueba Solo', solo);
  INSERT INTO profiles (id, name, email, role, business_id) VALUES
    (adm, 'Admin A', adm || '@x.test', 'admin', b1),
    (loc, 'Local A', loc || '@x.test', 'local', b1),
    (solo, 'Dueño Solo', solo || '@x.test', 'admin', b2);

  INSERT INTO orders (id, business_id, user_id, customer_name) VALUES
    (ped1, b1, loc, 'LOCAL A'),
    (ped2, b1, adm, 'LOCAL ADMIN'),
    (ped3, b2, solo, 'SOLO');
  INSERT INTO order_items (order_id, product_name, quantity, price) VALUES
    (ped1, 'Empanada X', 3, 1000), (ped3, 'Empanada Y', 2, 1500);
  INSERT INTO production_orders (id, business_id, created_by, product_name) VALUES (prodord, b1, loc, 'Empanada X');

  -- 1. Un local con pedidos elimina su cuenta
  BEGIN
    DELETE FROM auth.users WHERE id = loc;
  EXCEPTION WHEN others THEN
    RAISE EXCEPTION 'D1 borrar un local con pedidos debe funcionar: % (%)', SQLERRM, SQLSTATE;
  END;
  IF EXISTS (SELECT 1 FROM profiles WHERE id = loc) THEN RAISE EXCEPTION 'D2 el perfil del local debe borrarse'; END IF;
  SELECT user_id, customer_name, total INTO r FROM orders WHERE id = ped1;
  IF NOT FOUND THEN RAISE EXCEPTION 'D3 el pedido del local debe conservarse'; END IF;
  IF r.user_id IS NOT NULL THEN RAISE EXCEPTION 'D4 el pedido debe quedar sin usuario: %', r.user_id; END IF;
  IF r.customer_name <> 'LOCAL A' THEN RAISE EXCEPTION 'D5 customer_name debe conservarse: %', r.customer_name; END IF;
  SELECT count(*) INTO n FROM order_items WHERE order_id = ped1;
  IF n <> 1 THEN RAISE EXCEPTION 'D6 las líneas del pedido deben conservarse: %', n; END IF;
  IF (SELECT created_by FROM production_orders WHERE id = prodord) IS NOT NULL THEN
    RAISE EXCEPTION 'D7 la orden de producción debe quedar sin creador';
  END IF;
  IF (SELECT user_id FROM orders WHERE id = ped2) IS DISTINCT FROM adm THEN
    RAISE EXCEPTION 'D8 los pedidos de otros usuarios no se tocan';
  END IF;

  -- 2. El dueño único de un negocio con pedidos elimina su cuenta
  BEGIN
    DELETE FROM auth.users WHERE id = solo;
  EXCEPTION WHEN others THEN
    RAISE EXCEPTION 'S1 borrar al dueño único con pedidos debe funcionar: % (%)', SQLERRM, SQLSTATE;
  END;
  IF (SELECT user_id FROM orders WHERE id = ped3) IS NOT NULL THEN RAISE EXCEPTION 'S2 su pedido debe quedar sin usuario'; END IF;
  SELECT count(*) INTO n FROM order_items WHERE order_id = ped3;
  IF n <> 1 THEN RAISE EXCEPTION 'S3 las líneas de su pedido deben conservarse: %', n; END IF;
  IF (SELECT owner_id FROM businesses WHERE id = b2) IS NOT NULL THEN RAISE EXCEPTION 'S4 el negocio debe quedar sin dueño'; END IF;

  -- 3. Las columnas aceptan NULL (lo que hace la migración)
  IF (SELECT attnotnull FROM pg_attribute WHERE attrelid = 'public.orders'::regclass AND attname = 'user_id') THEN
    RAISE EXCEPTION 'N1 orders.user_id debe aceptar NULL';
  END IF;
  IF (SELECT attnotnull FROM pg_attribute WHERE attrelid = 'public.production_orders'::regclass AND attname = 'created_by') THEN
    RAISE EXCEPTION 'N2 production_orders.created_by debe aceptar NULL';
  END IF;

  RAISE EXCEPTION 'PRUEBAS_OK';
END $$;
