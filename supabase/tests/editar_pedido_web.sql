-- Prueba autorrevertida: correr con execute_sql. Éxito = error 'PRUEBAS_OK'.
DO $$
DECLARE
  b uuid := gen_random_uuid(); loc uuid := gen_random_uuid(); adm uuid := gen_random_uuid();
  des uuid := gen_random_uuid(); pro uuid := gen_random_uuid(); p1 uuid := gen_random_uuid();
  normal uuid := gen_random_uuid(); web uuid; codigo_web text;
  ahora timestamptz := '2026-12-30 15:00:00+00';
  cambio jsonb; q numeric;
BEGIN
  INSERT INTO businesses (id, name) VALUES (b, 'Prueba editar');
  INSERT INTO auth.users (id, email) VALUES
    (loc, loc || '@x.test'), (adm, adm || '@x.test'), (des, des || '@x.test'), (pro, pro || '@x.test');
  INSERT INTO profiles (id, name, email, role, business_id) VALUES
    (loc, 'Local A', loc || '@x.test', 'local', b), (adm, 'Admin', adm || '@x.test', 'admin', b),
    (des, 'Despacho', des || '@x.test', 'dispatch', b), (pro, 'Producción', pro || '@x.test', 'production', b);
  INSERT INTO products (id, name, business_id, unlimited_stock, track_stock) VALUES (p1, 'Empanada Pino', b, true, false);
  INSERT INTO web_ajustes (business_id) VALUES (b);
  INSERT INTO web_productos (product_id, business_id, nombre_publico, precio_publico, dibujo) VALUES (p1, b, 'Pino', 2500, 'pino');
  INSERT INTO web_locales (profile_id, business_id, nombre_publico, acepta_pedidos) VALUES (loc, b, 'La Oca A', true);

  codigo_web := crear_pedido_web(b, jsonb_build_object(
    'items', jsonb_build_array(jsonb_build_object('empanadaId', p1, 'cantidad', 2)),
    'localId', loc, 'fechaRetiro', '2026-12-31',
    'cliente', jsonb_build_object('nombre', 'Ana Pérez', 'correo', 'ana@correo.cl', 'telefono', '987654321'),
    'pagoRef', 'simulado-e1'), ahora) ->> 'codigoRetiro';
  SELECT order_id INTO web FROM pedidos_web WHERE business_id = b AND codigo = codigo_web;

  INSERT INTO orders (id, user_id, business_id, total, status, deadline)
    VALUES (normal, loc, b, 5000, 'pending', ahora);
  INSERT INTO order_items (order_id, product_id, product_name, quantity, price) VALUES (normal, p1, 'Empanada Pino', 2, 2500);

  cambio := jsonb_build_object('products',
    jsonb_build_array(jsonb_build_object('productId', p1, 'name', 'Empanada Pino', 'quantity', 3, 'price', 2500)));

  -- E1: despacho no puede editar un pedido web
  PERFORM set_config('request.jwt.claim.sub', des::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  BEGIN
    PERFORM update_order_with_stock(web::text, cambio);
    RAISE EXCEPTION 'E1 despacho editó un pedido web';
  EXCEPTION WHEN others THEN
    IF SQLERRM <> 'NO_AUTORIZADO' THEN RAISE EXCEPTION 'E1: %', SQLERRM; END IF;
  END;

  -- E2: producción tampoco
  PERFORM set_config('request.jwt.claim.sub', pro::text, true);
  BEGIN
    PERFORM update_order_with_stock(web::text, cambio);
    RAISE EXCEPTION 'E2 producción editó un pedido web';
  EXCEPTION WHEN others THEN
    IF SQLERRM <> 'NO_AUTORIZADO' THEN RAISE EXCEPTION 'E2: %', SQLERRM; END IF;
  END;

  -- E3: el admin del mismo negocio sí
  PERFORM set_config('request.jwt.claim.sub', adm::text, true);
  PERFORM update_order_with_stock(web::text, cambio);

  -- E4: despacho sigue editando un pedido normal
  PERFORM set_config('request.jwt.claim.sub', des::text, true);
  PERFORM update_order_with_stock(normal::text, cambio);

  EXECUTE 'RESET ROLE';
  SELECT sum(quantity) INTO q FROM order_items WHERE order_id = web;
  IF q IS DISTINCT FROM 3 THEN RAISE EXCEPTION 'E3 cantidad del pedido web: %', q; END IF;
  SELECT sum(quantity) INTO q FROM order_items WHERE order_id = normal;
  IF q IS DISTINCT FROM 3 THEN RAISE EXCEPTION 'E4 cantidad del pedido normal: %', q; END IF;

  RAISE EXCEPTION 'PRUEBAS_OK';
END $$;
