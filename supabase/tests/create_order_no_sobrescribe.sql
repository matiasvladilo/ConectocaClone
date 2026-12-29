-- Prueba autorrevertida: correr con execute_sql. Éxito = error 'PRUEBAS_OK'.
-- Cubre 20261229_b_create_order_no_sobrescribe: create_order_with_stock con el id
-- de un pedido que ya existe no lo puede sobrescribir ni cancelar.
DO $$
DECLARE
  b1 uuid := gen_random_uuid(); b2 uuid := gen_random_uuid();
  locA uuid := gen_random_uuid(); locB uuid := gen_random_uuid();
  adm uuid := gen_random_uuid(); locX uuid := gen_random_uuid();
  p1 uuid := gen_random_uuid(); pw uuid := gen_random_uuid(); px uuid := gen_random_uuid();
  oA uuid := gen_random_uuid(); oW uuid;
  pedido jsonb; ataque jsonb; r jsonb;
  o record; n int; st numeric; quien uuid; caso text;
BEGIN
  INSERT INTO businesses (id, name) VALUES (b1, 'Prueba no sobrescribe'), (b2, 'Prueba otro negocio');
  INSERT INTO auth.users (id, email) VALUES
    (locA, locA || '@x.test'), (locB, locB || '@x.test'), (adm, adm || '@x.test'), (locX, locX || '@x.test');
  INSERT INTO profiles (id, name, email, role, business_id) VALUES
    (locA, 'Local A', locA || '@x.test', 'local', b1),
    (locB, 'Local B', locB || '@x.test', 'local', b1),
    (adm,  'Admin',   adm  || '@x.test', 'admin', b1),
    (locX, 'Local X', locX || '@x.test', 'local', b2);
  INSERT INTO products (id, name, business_id, stock, unlimited_stock, track_stock, price) VALUES
    (p1, 'Pan con stock', b1, 10, false, true, 1000),
    (pw, 'Empanada Pino', b1, 0, true, false, 1800),
    (px, 'Pan otro negocio', b2, 0, true, false, 500);

  pedido := jsonb_build_object(
    'products', jsonb_build_array(jsonb_build_object('productId', p1, 'name', 'Pan con stock', 'quantity', 2, 'price', 1000)),
    'total', 2000, 'deadline', '2026-12-31T00:00:00+00:00', 'status', 'pending', 'progress', 0,
    'notes', 'pedido original', 'areaStatuses', '{}'::jsonb);
  ataque := jsonb_build_object(
    'products', '[]'::jsonb, 'total', 0, 'deadline', '2026-12-31T00:00:00+00:00',
    'status', 'cancelled', 'progress', 0, 'notes', 'sobrescrito', 'areaStatuses', '{}'::jsonb);

  -- T1: el local A crea su pedido normalmente
  PERFORM set_config('request.jwt.claim.sub', locA::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  PERFORM create_order_with_stock(oA::text, pedido);
  EXECUTE 'RESET ROLE';
  SELECT * INTO o FROM orders WHERE id = oA;
  IF o.user_id <> locA OR o.business_id <> b1 OR o.status <> 'pending' OR o.notes <> 'pedido original' OR o.total <> 2000 THEN
    RAISE EXCEPTION 'T1 pedido creado mal: % % % % %', o.user_id, o.business_id, o.status, o.notes, o.total;
  END IF;
  SELECT stock INTO st FROM products WHERE id = p1;
  IF st <> 8 THEN RAISE EXCEPTION 'T1 stock: %', st; END IF;

  -- T2..T4: otro local del mismo negocio, el admin y un local de otro negocio
  -- no pueden pisar el pedido de A (ni cancelarlo, ni cambiarle las líneas).
  FOR caso, quien IN SELECT * FROM (VALUES ('T2 otro local', locB), ('T3 admin', adm), ('T4 otro negocio', locX)) AS t(c, u)
  LOOP
    BEGIN
      PERFORM set_config('request.jwt.claim.sub', quien::text, true);
      EXECUTE 'SET LOCAL ROLE authenticated';
      PERFORM create_order_with_stock(oA::text, ataque);
      RAISE EXCEPTION '% pudo sobrescribir', caso;
    EXCEPTION WHEN others THEN
      IF SQLERRM <> 'NO_AUTORIZADO' THEN RAISE EXCEPTION '% esperaba NO_AUTORIZADO y vino %', caso, SQLERRM; END IF;
    END;
    EXECUTE 'RESET ROLE';
    SELECT * INTO o FROM orders WHERE id = oA;
    SELECT count(*) INTO n FROM order_items WHERE order_id = oA AND product_id = p1 AND quantity = 2;
    IF o.status <> 'pending' OR o.notes <> 'pedido original' OR o.total <> 2000 OR o.user_id <> locA OR n <> 1 THEN
      RAISE EXCEPTION '% cambió el pedido: % % % líneas=%', caso, o.status, o.notes, o.total, n;
    END IF;
  END LOOP;

  -- T5: el mismo local reenvía el mismo pedido → no falla, no duplica, no vuelve a descontar stock
  PERFORM set_config('request.jwt.claim.sub', locA::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  PERFORM create_order_with_stock(oA::text, pedido);
  EXECUTE 'RESET ROLE';
  SELECT stock INTO st FROM products WHERE id = p1;
  SELECT count(*) INTO n FROM order_items WHERE order_id = oA;
  IF st <> 8 OR n <> 1 THEN RAISE EXCEPTION 'T5 reenvío: stock % líneas %', st, n; END IF;
  SELECT count(*) INTO n FROM stock_events WHERE order_id = oA;
  IF n <> 1 THEN RAISE EXCEPTION 'T5 reenvío registró % movimientos de stock', n; END IF;

  -- T6: ni el dueño puede cambiar o cancelar su pedido por esta vía (eso es update_order_with_stock)
  PERFORM set_config('request.jwt.claim.sub', locA::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  PERFORM create_order_with_stock(oA::text, ataque);
  EXECUTE 'RESET ROLE';
  SELECT * INTO o FROM orders WHERE id = oA;
  SELECT count(*) INTO n FROM order_items WHERE order_id = oA AND product_id = p1 AND quantity = 2;
  IF o.status <> 'pending' OR o.notes <> 'pedido original' OR n <> 1 THEN
    RAISE EXCEPTION 'T6 el dueño cambió su pedido: % % líneas=%', o.status, o.notes, n;
  END IF;

  -- T7: un pedido nuevo sigue funcionando para cualquier usuario (otro negocio incluido)
  PERFORM set_config('request.jwt.claim.sub', locX::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  PERFORM create_order_with_stock(gen_random_uuid()::text, jsonb_build_object(
    'products', jsonb_build_array(jsonb_build_object('productId', px, 'name', 'Pan otro negocio', 'quantity', 1, 'price', 500)),
    'total', 500, 'deadline', '2026-12-31T00:00:00+00:00', 'status', 'pending'));
  EXECUTE 'RESET ROLE';
  SELECT count(*) INTO n FROM orders WHERE business_id = b2 AND user_id = locX;
  IF n <> 1 THEN RAISE EXCEPTION 'T7 pedido nuevo de otro negocio: %', n; END IF;

  -- T8: pedido web (crear_pedido_web sigue creando su pedido con un id nuevo)
  PERFORM set_config('request.jwt.claim.sub', '', true);
  INSERT INTO web_ajustes (business_id) VALUES (b1);
  INSERT INTO web_productos (product_id, business_id, nombre_publico, precio_publico, dibujo) VALUES (pw, b1, 'Pino', 2500, 'pino');
  INSERT INTO web_locales (profile_id, business_id, nombre_publico, acepta_pedidos) VALUES (locA, b1, 'La Oca A', true);
  r := crear_pedido_web(b1, jsonb_build_object(
    'items', jsonb_build_array(jsonb_build_object('empanadaId', pw, 'cantidad', 2)),
    'localId', locA, 'fechaRetiro', '2026-12-31', 'pagoRef', 'prueba-no-sobrescribe',
    'cliente', jsonb_build_object('nombre', 'Ana Pérez', 'correo', 'ana@correo.cl', 'telefono', '+56 9 8765 4321')),
    '2026-12-30 15:00:00+00');
  SELECT order_id INTO oW FROM pedidos_web WHERE business_id = b1 AND codigo = r->>'codigoRetiro';
  IF oW IS NULL THEN RAISE EXCEPTION 'T8 crear_pedido_web no creó el pedido: %', r; END IF;

  -- T9: ni otro local ni el propio local pueden cancelar el pedido web por esta vía
  BEGIN
    PERFORM set_config('request.jwt.claim.sub', locB::text, true);
    EXECUTE 'SET LOCAL ROLE authenticated';
    PERFORM create_order_with_stock(oW::text, ataque);
    RAISE EXCEPTION 'T9 otro local pudo pisar el pedido web';
  EXCEPTION WHEN others THEN
    IF SQLERRM <> 'NO_AUTORIZADO' THEN RAISE EXCEPTION 'T9 vino %', SQLERRM; END IF;
  END;
  EXECUTE 'RESET ROLE';
  PERFORM set_config('request.jwt.claim.sub', locA::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  PERFORM create_order_with_stock(oW::text, ataque);
  EXECUTE 'RESET ROLE';
  SELECT * INTO o FROM orders WHERE id = oW;
  SELECT count(*) INTO n FROM order_items WHERE order_id = oW AND product_id = pw AND quantity = 2 AND price = 2500;
  IF o.status <> 'pending' OR o.total <> 5000 OR n <> 1 THEN
    RAISE EXCEPTION 'T9 el pedido web cambió: % % líneas=%', o.status, o.total, n;
  END IF;
  SELECT count(*) INTO n FROM pedidos_web WHERE order_id = oW AND estado = 'pagado';
  IF n <> 1 THEN RAISE EXCEPTION 'T9 pedidos_web cambió de estado'; END IF;

  PERFORM set_config('request.jwt.claim.sub', '', true);
  RAISE EXCEPTION 'PRUEBAS_OK';
END $$;
