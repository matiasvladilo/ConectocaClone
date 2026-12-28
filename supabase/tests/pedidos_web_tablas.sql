-- Prueba autorrevertida: correr con execute_sql. Éxito = error 'PRUEBAS_OK'.
DO $$
DECLARE
  b1 uuid := gen_random_uuid(); b2 uuid := gen_random_uuid();
  adm uuid := gen_random_uuid(); loc uuid := gen_random_uuid(); otro uuid := gen_random_uuid();
  prod uuid := gen_random_uuid();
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

  -- RLS: el admin de su negocio puede escribir; otro admin no ve nada
  PERFORM set_config('request.jwt.claim.sub', adm::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  INSERT INTO web_productos (product_id, business_id, nombre_publico, precio_publico, dibujo) VALUES (prod, b1, 'X', 2000, 'pino');
  INSERT INTO web_locales (profile_id, business_id, nombre_publico) VALUES (loc, b1, 'Local A');
  BEGIN
    INSERT INTO web_locales (profile_id, business_id, nombre_publico) VALUES (adm, b1, 'No es local');
    RAISE EXCEPTION 'R1 un admin no puede ser local web';
  EXCEPTION WHEN insufficient_privilege OR check_violation THEN NULL; END;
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
  EXECUTE 'RESET ROLE';

  -- El local lee su propia fila de web_locales
  PERFORM set_config('request.jwt.claim.sub', loc::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  SELECT count(*) INTO n FROM web_locales WHERE profile_id = loc;
  IF n <> 1 THEN RAISE EXCEPTION 'R5 el local debe ver su fila'; END IF;
  SELECT count(*) INTO n FROM web_productos;
  IF n <> 0 THEN RAISE EXCEPTION 'R6 el local no lee web_productos'; END IF;
  EXECUTE 'RESET ROLE';

  RAISE EXCEPTION 'PRUEBAS_OK';
END $$;
