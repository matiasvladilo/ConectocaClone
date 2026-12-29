-- Prueba autorrevertida: correr con execute_sql. Éxito = error 'PRUEBAS_OK'.
DO $$
DECLARE
  b uuid := gen_random_uuid(); loc uuid := gen_random_uuid(); p1 uuid := gen_random_uuid();
  ahora timestamptz := '2026-12-30 15:00:00+00';
  pedido jsonb; v jsonb; r1 jsonb; r2 jsonb; pago uuid := gen_random_uuid();
  n_ped int; n_ord int; st text; est text;
BEGIN
  INSERT INTO businesses (id, name) VALUES (b, 'Prueba pagos');
  INSERT INTO auth.users (id, email) VALUES (loc, loc || '@x.test');
  INSERT INTO profiles (id, name, email, role, business_id) VALUES (loc, 'Local A', loc || '@x.test', 'local', b);
  INSERT INTO products (id, name, business_id, unlimited_stock, track_stock) VALUES (p1, 'Empanada Pino', b, true, false);
  INSERT INTO web_ajustes (business_id) VALUES (b);
  INSERT INTO web_productos (product_id, business_id, nombre_publico, precio_publico, dibujo) VALUES (p1, b, 'Pino', 2500, 'pino');
  INSERT INTO web_locales (profile_id, business_id, nombre_publico, acepta_pedidos) VALUES (loc, b, 'La Oca A', true);
  pedido := jsonb_build_object(
    'items', jsonb_build_array(jsonb_build_object('empanadaId', p1, 'cantidad', 2)),
    'localId', loc, 'fechaRetiro', '2026-12-31',
    'cliente', jsonb_build_object('nombre', '  Ana   Pérez ', 'correo', 'ANA@correo.cl', 'telefono', '+56 9 8765 4321'));

  -- P1: valorizar no crea nada y normaliza
  v := valorizar_pedido_web(b, pedido, ahora);
  SELECT count(*) INTO n_ped FROM pedidos_web WHERE business_id = b;
  SELECT count(*) INTO n_ord FROM orders WHERE business_id = b;
  IF n_ped <> 0 OR n_ord <> 0 THEN RAISE EXCEPTION 'P1 valorizar creó algo'; END IF;
  IF (v ->> 'total')::int <> 5000 OR v #>> '{cliente,nombre}' <> 'Ana Pérez' OR v #>> '{cliente,correo}' <> 'ana@correo.cl'
     OR v #>> '{cliente,telefono}' <> '+56987654321' OR v ->> 'fechaRetiro' <> '2026-12-31'
     OR jsonb_array_length(v -> 'productos') <> 1 THEN
    RAISE EXCEPTION 'P1 valorizado %', v;
  END IF;

  -- P2: valorizar rechaza un día no disponible
  BEGIN
    PERFORM valorizar_pedido_web(b, pedido || jsonb_build_object('fechaRetiro', '2026-12-30'), ahora);
    RAISE EXCEPTION 'P2 aceptó hoy';
  EXCEPTION WHEN others THEN
    IF SQLERRM <> 'FECHA_NO_DISPONIBLE' THEN RAISE EXCEPTION 'P2: %', SQLERRM; END IF;
  END;

  -- P3: pagado = aceptado (se pausa el local después de iniciar) y es idempotente
  INSERT INTO pagos_web (id, business_id, checkout_id, estado, pedido, total, correo, origen, valido_hasta)
  VALUES (pago, b, 'chk-prueba-1', 'pendiente', v, 5000, 'ana@correo.cl', 'h', ahora + interval '30 minutes');
  UPDATE web_locales SET acepta_pedidos = false WHERE profile_id = loc;
  r1 := crear_pedido_web_pagado(pago);
  r2 := crear_pedido_web_pagado(pago);
  IF r1 ->> 'codigoRetiro' IS NULL OR r1 ->> 'codigoRetiro' <> r2 ->> 'codigoRetiro' OR r1 ->> 'pedidoWebId' IS NULL THEN
    RAISE EXCEPTION 'P3 respuestas % %', r1, r2;
  END IF;
  SELECT count(*) INTO n_ped FROM pedidos_web WHERE business_id = b;
  IF n_ped <> 1 THEN RAISE EXCEPTION 'P3 pedidos_web = %', n_ped; END IF;
  SELECT estado INTO est FROM pagos_web WHERE id = pago;
  IF est <> 'pagado' THEN RAISE EXCEPTION 'P3 estado del pago %', est; END IF;
  IF (SELECT pago_ref FROM pedidos_web WHERE business_id = b) <> 'chk-prueba-1' THEN RAISE EXCEPTION 'P3 pago_ref'; END IF;
  IF (SELECT total FROM orders WHERE business_id = b) <> 5000 THEN RAISE EXCEPTION 'P3 total del pedido'; END IF;

  -- P4: un pedido web no se borra
  BEGIN
    DELETE FROM orders WHERE business_id = b;
    RAISE EXCEPTION 'P4 se borró';
  EXCEPTION WHEN others THEN
    IF SQLERRM <> 'PEDIDO_WEB_NO_SE_BORRA' THEN RAISE EXCEPTION 'P4: %', SQLERRM; END IF;
  END;

  -- P5: cancelar el pedido marca el registro web como cancelado
  UPDATE orders SET status = 'cancelled' WHERE business_id = b;
  SELECT estado INTO est FROM pedidos_web WHERE business_id = b;
  IF est <> 'cancelado' THEN RAISE EXCEPTION 'P5 estado web %', est; END IF;

  -- P6: un pago sin checkout no crea pedido
  INSERT INTO pagos_web (id, business_id, checkout_id, estado, pedido, total, correo, origen, valido_hasta)
  VALUES (gen_random_uuid(), b, NULL, 'pendiente', v, 5000, 'ana@correo.cl', 'h', ahora) RETURNING id INTO pago;
  BEGIN
    PERFORM crear_pedido_web_pagado(pago);
    RAISE EXCEPTION 'P6 creó sin checkout';
  EXCEPTION WHEN others THEN
    IF SQLERRM <> 'PAGO_SIN_CHECKOUT' THEN RAISE EXCEPTION 'P6: %', SQLERRM; END IF;
  END;

  -- P7: crear_pedido_web de la etapa 2 sigue funcionando igual
  UPDATE web_locales SET acepta_pedidos = true WHERE profile_id = loc;
  r1 := crear_pedido_web(b, pedido || jsonb_build_object('pagoRef', 'simulado-p7'), ahora);
  r2 := crear_pedido_web(b, pedido || jsonb_build_object('pagoRef', 'simulado-p7'), ahora);
  IF r1 ->> 'codigoRetiro' <> r2 ->> 'codigoRetiro' OR r1 ? 'pedidoWebId' THEN RAISE EXCEPTION 'P7 % %', r1, r2; END IF;

  RAISE EXCEPTION 'PRUEBAS_OK';
END $$;
