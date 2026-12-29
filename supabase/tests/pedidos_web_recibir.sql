-- Prueba autorrevertida: correr con execute_sql. Éxito = error 'PRUEBAS_OK'.
DO $$
DECLARE
  b uuid := gen_random_uuid(); loc uuid := gen_random_uuid(); loc2 uuid := gen_random_uuid();
  p1 uuid := gen_random_uuid();
  ahora timestamptz := '2026-12-30 15:00:00+00';
  pedido jsonb;
  c1 text; c2 text;
  r jsonb;
  fila pedidos_web%ROWTYPE;
  st text; pr int; n int;
BEGIN
  INSERT INTO businesses (id, name) VALUES (b, 'Prueba recibir');
  INSERT INTO auth.users (id, email) VALUES (loc, loc || '@x.test'), (loc2, loc2 || '@x.test');
  INSERT INTO profiles (id, name, email, role, business_id) VALUES
    (loc, 'Local A', loc || '@x.test', 'local', b), (loc2, 'Local B', loc2 || '@x.test', 'local', b);
  INSERT INTO products (id, name, business_id, unlimited_stock, track_stock) VALUES (p1, 'Empanada Pino', b, true, false);
  INSERT INTO web_ajustes (business_id) VALUES (b);
  INSERT INTO web_productos (product_id, business_id, nombre_publico, precio_publico, dibujo) VALUES (p1, b, 'Pino', 2500, 'pino');
  INSERT INTO web_locales (profile_id, business_id, nombre_publico, acepta_pedidos) VALUES (loc, b, 'La Oca A', true);

  pedido := jsonb_build_object(
    'items', jsonb_build_array(jsonb_build_object('empanadaId', p1, 'cantidad', 2)),
    'localId', loc, 'fechaRetiro', '2026-12-31',
    'cliente', jsonb_build_object('nombre', 'Ana Pérez', 'correo', 'ana@correo.cl', 'telefono', '987654321'),
    'pagoRef', 'simulado-r1');
  c1 := crear_pedido_web(b, pedido, ahora) ->> 'codigoRetiro';
  c2 := crear_pedido_web(b, pedido || jsonb_build_object('pagoRef', 'simulado-r2'), ahora) ->> 'codigoRetiro';

  -- R1: en preparación no se puede recibir
  PERFORM set_config('request.jwt.claim.sub', loc::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  BEGIN
    PERFORM recibir_pedido_web(c1);
    RAISE EXCEPTION 'R1 recibió en preparación';
  EXCEPTION WHEN others THEN
    IF SQLERRM <> 'AUN_NO_LLEGA' THEN RAISE EXCEPTION 'R1: %', SQLERRM; END IF;
  END;

  -- Despacho marca los dos pedidos como despachados
  EXECUTE 'RESET ROLE';
  UPDATE orders SET status = 'dispatched'
   WHERE id IN (SELECT order_id FROM pedidos_web WHERE business_id = b);

  -- R2: otro local no puede recibir
  PERFORM set_config('request.jwt.claim.sub', loc2::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  BEGIN
    PERFORM recibir_pedido_web(c1);
    RAISE EXCEPTION 'R2 otro local recibió';
  EXCEPTION WHEN others THEN
    IF SQLERRM <> 'CODIGO_NO_ENCONTRADO' THEN RAISE EXCEPTION 'R2: %', SQLERRM; END IF;
  END;

  -- R3: el local recibe (acepta minúsculas y espacios)
  PERFORM set_config('request.jwt.claim.sub', loc::text, true);
  r := recibir_pedido_web(' ' || lower(c1) || ' ');
  IF r ->> 'codigo' <> c1 OR r ->> 'id' IS NULL OR r ->> 'recibidoAt' IS NULL THEN RAISE EXCEPTION 'R3 respuesta %', r; END IF;

  -- R4: recibir dos veces falla
  BEGIN
    PERFORM recibir_pedido_web(c1);
    RAISE EXCEPTION 'R4 recibió dos veces';
  EXCEPTION WHEN others THEN
    IF SQLERRM <> 'YA_RECIBIDO' THEN RAISE EXCEPTION 'R4: %', SQLERRM; END IF;
  END;

  -- R5: la lista del local trae recibido_at
  SELECT count(*) INTO n FROM listar_pedidos_web_local(NULL, c1) l WHERE l.recibido_at IS NOT NULL;
  IF n <> 1 THEN RAISE EXCEPTION 'R5 listar sin recibido_at'; END IF;

  -- R6: entregar sin recibir se rechaza; después de recibir, sí
  BEGIN
    PERFORM entregar_pedido_web(c2);
    RAISE EXCEPTION 'R6 entregó sin Recibido';
  EXCEPTION WHEN others THEN
    IF SQLERRM <> 'NO_RECIBIDO' THEN RAISE EXCEPTION 'R6: %', SQLERRM; END IF;
  END;
  PERFORM recibir_pedido_web(c2);
  r := entregar_pedido_web(c2);
  IF r ->> 'id' IS NULL OR r ->> 'entregadoAt' IS NULL THEN RAISE EXCEPTION 'R6 respuesta %', r; END IF;

  -- R7: recibir uno entregado falla con YA_ENTREGADO
  BEGIN
    PERFORM recibir_pedido_web(c2);
    RAISE EXCEPTION 'R7 recibió uno entregado';
  EXCEPTION WHEN others THEN
    IF SQLERRM NOT LIKE 'YA_ENTREGADO:%' THEN RAISE EXCEPTION 'R7: %', SQLERRM; END IF;
  END;

  -- Verificación de datos (sin RLS)
  EXECUTE 'RESET ROLE';
  SELECT * INTO fila FROM pedidos_web WHERE business_id = b AND codigo = c1;
  IF fila.recibido_at IS NULL OR fila.recibido_por <> loc OR fila.estado <> 'pagado' THEN RAISE EXCEPTION 'R8 fila c1 %', row_to_json(fila); END IF;
  SELECT status::text, progress INTO st, pr FROM orders WHERE id = fila.order_id;
  IF st <> 'delivered' OR pr <> 100 THEN RAISE EXCEPTION 'R8 pedido c1 % %', st, pr; END IF;
  SELECT * INTO fila FROM pedidos_web WHERE business_id = b AND codigo = c2;
  IF fila.recibido_at IS NULL OR fila.recibido_por <> loc OR fila.estado <> 'entregado' THEN RAISE EXCEPTION 'R9 fila c2 %', row_to_json(fila); END IF;
  IF fila.correo_compra_at IS NOT NULL OR fila.correo_recibido_at IS NOT NULL OR fila.correo_entregado_at IS NOT NULL THEN
    RAISE EXCEPTION 'R10 columnas de correo deben partir vacías';
  END IF;

  RAISE EXCEPTION 'PRUEBAS_OK';
END $$;
