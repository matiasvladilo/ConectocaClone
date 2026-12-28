-- Prueba autorrevertida: correr con execute_sql. Éxito = error 'PRUEBAS_OK'.
DO $$
DECLARE
  b1 uuid := gen_random_uuid(); b2 uuid := gen_random_uuid();
  adm uuid := gen_random_uuid(); loc uuid := gen_random_uuid(); otro uuid := gen_random_uuid();
  prod uuid := gen_random_uuid();
  loc2 uuid := gen_random_uuid(); prod2 uuid := gen_random_uuid();
  ped uuid := gen_random_uuid(); loc3 uuid := gen_random_uuid();
  f date[];
  n int;
BEGIN
  INSERT INTO businesses (id, name) VALUES (b1, 'Prueba A'), (b2, 'Prueba B');
  INSERT INTO auth.users (id, email) VALUES (adm, adm || '@x.test'), (loc, loc || '@x.test'), (otro, otro || '@x.test');
  INSERT INTO profiles (id, name, email, role, business_id) VALUES
    (adm, 'Admin A', adm || '@x.test', 'admin', b1),
    (loc, 'Local A', loc || '@x.test', 'local', b1),
    (otro, 'Admin B', otro || '@x.test', 'admin', b2);
  INSERT INTO products (id, name, business_id, unlimited_stock, track_stock) VALUES (prod, 'Empanada X', b1, true, false);

  -- fechas_disponibles_web: sin ajustes → vacío
  IF coalesce(array_length(fechas_disponibles_web(b1, now()), 1), 0) <> 0 THEN RAISE EXCEPTION 'F0 sin ajustes debe ser vacío'; END IF;

  INSERT INTO web_ajustes (business_id, hora_corte, dias_maximos, feriados) VALUES (b1, '18:00', 3, ARRAY['2027-01-01']::date[]);
  -- 30 dic 2026 17:59 Santiago (UTC-3 en verano) → primer día 31 dic
  f := fechas_disponibles_web(b1, '2026-12-30 20:59:00+00');
  IF f <> ARRAY['2026-12-31','2027-01-02','2027-01-03']::date[] THEN RAISE EXCEPTION 'F1 antes del corte, salta feriado: %', f; END IF;
  -- 30 dic 2026 18:00 Santiago → primer día 1 ene (feriado) → 2 ene
  f := fechas_disponibles_web(b1, '2026-12-30 21:00:00+00');
  IF f <> ARRAY['2027-01-02','2027-01-03','2027-01-04']::date[] THEN RAISE EXCEPTION 'F2 desde el corte: %', f; END IF;
  -- invierno (UTC-4): 15 jun 2027 17:59 Santiago = 21:59 UTC
  f := fechas_disponibles_web(b1, '2027-06-15 21:59:00+00');
  IF f[1] <> '2027-06-16' THEN RAISE EXCEPTION 'F3 invierno: %', f; END IF;

  -- feriados no admite elementos NULL (colgaría fechas_disponibles_web)
  BEGIN
    INSERT INTO web_ajustes (business_id, feriados) VALUES (b2, ARRAY[NULL]::date[]);
    RAISE EXCEPTION 'C1 insert de feriados con NULL debe fallar';
  EXCEPTION WHEN check_violation THEN NULL; END;
  BEGIN
    UPDATE web_ajustes SET feriados = ARRAY['2027-01-01', NULL]::date[] WHERE business_id = b1;
    RAISE EXCEPTION 'C2 update de feriados con NULL debe fallar';
  EXCEPTION WHEN check_violation THEN NULL; END;

  -- Datos para el RLS de pedidos_web (como dueño, antes de cambiar de rol)
  INSERT INTO auth.users (id, email) VALUES (loc2, loc2 || '@x.test');
  INSERT INTO profiles (id, name, email, role, business_id) VALUES (loc2, 'Local A2', loc2 || '@x.test', 'local', b1);
  INSERT INTO products (id, name, business_id, unlimited_stock, track_stock) VALUES (prod2, 'Empanada B', b2, true, false);
  INSERT INTO orders (id, business_id, user_id) VALUES (ped, b1, loc);
  INSERT INTO pedidos_web (business_id, order_id, local_profile_id, codigo, cliente_nombre, cliente_correo, cliente_telefono, fecha_retiro, total, items, pago_ref)
    VALUES (b1, ped, loc, 'OCA-AB23', 'Cliente', 'cliente@x.test', '+56900000000', '2027-01-02', 2000, '[]', 'x');

  -- RLS: el admin de su negocio puede escribir; otro admin no ve nada
  PERFORM set_config('request.jwt.claim.sub', adm::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  INSERT INTO web_productos (product_id, business_id, nombre_publico, precio_publico, dibujo) VALUES (prod, b1, 'X', 2000, 'pino');
  INSERT INTO web_locales (profile_id, business_id, nombre_publico) VALUES (loc, b1, 'Local A');
  BEGIN
    INSERT INTO web_locales (profile_id, business_id, nombre_publico) VALUES (adm, b1, 'No es local');
    RAISE EXCEPTION 'R1 un admin no puede ser local web';
  EXCEPTION WHEN insufficient_privilege OR check_violation THEN NULL; END;
  BEGIN
    INSERT INTO web_productos (product_id, business_id, nombre_publico, precio_publico, dibujo) VALUES (prod2, b1, 'Ajeno', 2000, 'pino');
    RAISE EXCEPTION 'R7 el admin no puede publicar un producto de otro negocio';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  SELECT count(*) INTO n FROM pedidos_web WHERE business_id = b1;
  IF n <> 1 THEN RAISE EXCEPTION 'P2 el admin del negocio debe ver el pedido web: %', n; END IF;
  EXECUTE 'RESET ROLE';

  PERFORM set_config('request.jwt.claim.sub', otro::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  SELECT count(*) INTO n FROM web_productos WHERE business_id = b1;
  IF n <> 0 THEN RAISE EXCEPTION 'R2 otro negocio no debe ver productos web'; END IF;
  BEGIN
    INSERT INTO web_ajustes (business_id) VALUES (b2);  -- su propio negocio: permitido
  EXCEPTION WHEN others THEN RAISE EXCEPTION 'R3 admin debe poder crear sus ajustes: %', SQLERRM; END;
  BEGIN
    PERFORM fechas_disponibles_web(b1, now());
    RAISE EXCEPTION 'R4 authenticated no debe ejecutar fechas_disponibles_web';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  SELECT count(*) INTO n FROM pedidos_web WHERE business_id = b1;
  IF n <> 0 THEN RAISE EXCEPTION 'P3 el admin de otro negocio no debe ver pedidos web: %', n; END IF;
  EXECUTE 'RESET ROLE';

  -- El local lee su propia fila de web_locales
  PERFORM set_config('request.jwt.claim.sub', loc::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  SELECT count(*) INTO n FROM web_locales WHERE profile_id = loc;
  IF n <> 1 THEN RAISE EXCEPTION 'R5 el local debe ver su fila'; END IF;
  SELECT count(*) INTO n FROM web_productos;
  IF n <> 0 THEN RAISE EXCEPTION 'R6 el local no lee web_productos'; END IF;
  SELECT count(*) INTO n FROM pedidos_web WHERE business_id = b1;
  IF n <> 1 THEN RAISE EXCEPTION 'P1 el local debe ver su pedido web: %', n; END IF;
  BEGIN
    INSERT INTO pedidos_web (business_id, local_profile_id, codigo, cliente_nombre, cliente_correo, cliente_telefono, fecha_retiro, total, items, pago_ref)
      VALUES (b1, loc, 'OCA-CD45', 'Cliente', 'cliente@x.test', '+56900000000', '2027-01-02', 2000, '[]', 'x');
    RAISE EXCEPTION 'P5 authenticated no debe insertar pedidos web';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    UPDATE pedidos_web SET estado = 'entregado' WHERE business_id = b1;
    RAISE EXCEPTION 'P6 authenticated no debe actualizar pedidos web';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  EXECUTE 'RESET ROLE';

  -- Otro local del mismo negocio no ve pedidos ajenos
  PERFORM set_config('request.jwt.claim.sub', loc2::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  SELECT count(*) INTO n FROM pedidos_web WHERE business_id = b1;
  IF n <> 0 THEN RAISE EXCEPTION 'P4 otro local no debe ver el pedido web: %', n; END IF;
  EXECUTE 'RESET ROLE';

  -- Borrar la cuenta de un local con pedidos web: el registro del pedido queda, sin referencias.
  -- El local de este caso no tiene filas en orders: orders.user_id es NOT NULL con FK
  -- ON DELETE SET NULL, así que un pedido de Conectoca a su nombre todavía impide borrarlo.
  INSERT INTO auth.users (id, email) VALUES (loc3, loc3 || '@x.test');
  INSERT INTO profiles (id, name, email, role, business_id) VALUES (loc3, 'Local A3', loc3 || '@x.test', 'local', b1);
  INSERT INTO pedidos_web (business_id, local_profile_id, codigo, cliente_nombre, cliente_correo, cliente_telefono, fecha_retiro, total, items, pago_ref, estado, entregado_at, entregado_por)
    VALUES (b1, loc3, 'OCA-EF67', 'Cliente', 'cliente@x.test', '+56900000000', '2027-01-02', 2000, '[]', 'y', 'entregado', now(), loc3);
  DELETE FROM auth.users WHERE id = loc3;
  SELECT count(*) INTO n FROM pedidos_web WHERE business_id = b1 AND codigo = 'OCA-EF67' AND local_profile_id IS NULL AND entregado_por IS NULL;
  IF n <> 1 THEN RAISE EXCEPTION 'B1 el pedido web debe quedar sin local ni entregador: %', n; END IF;

  RAISE EXCEPTION 'PRUEBAS_OK';
END $$;
