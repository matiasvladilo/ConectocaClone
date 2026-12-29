-- Prueba autorrevertida: correr con execute_sql. Éxito = error 'PRUEBAS_OK'.
DO $$
DECLARE
  b uuid := gen_random_uuid(); loc uuid := gen_random_uuid(); loc2 uuid := gen_random_uuid();
  p1 uuid := gen_random_uuid(); p2 uuid := gen_random_uuid(); p3 uuid := gen_random_uuid();
  ahora timestamptz := '2026-12-30 15:00:00+00'; -- 12:00 en Santiago → primer día 31 dic
  base jsonb;
  r jsonb;
  r2 jsonb;
  n int;
BEGIN
  INSERT INTO businesses (id, name) VALUES (b, 'Prueba idempotente');
  INSERT INTO auth.users (id, email) VALUES (loc, loc || '@x.test'), (loc2, loc2 || '@x.test');
  INSERT INTO profiles (id, name, email, role, business_id) VALUES
    (loc, 'Local A', loc || '@x.test', 'local', b), (loc2, 'Local B', loc2 || '@x.test', 'local', b);
  INSERT INTO products (id, name, business_id, unlimited_stock, track_stock, price) VALUES
    (p1, 'Empanada Pino', b, true, false, 1800), (p2, 'Empanada Queso Hoja', b, true, false, 1800),
    (p3, 'Empanada Pausada', b, true, false, 1800);
  INSERT INTO web_ajustes (business_id, hora_corte, dias_maximos, feriados) VALUES (b, '18:00', 5, ARRAY['2027-01-01']::date[]);
  INSERT INTO web_productos (product_id, business_id, nombre_publico, precio_publico, dibujo, activo) VALUES
    (p1, b, 'Pino', 2500, 'pino', true), (p2, b, 'Queso', 2200, 'queso', true), (p3, b, 'Pausada', 1000, 'pino', false);
  INSERT INTO web_locales (profile_id, business_id, nombre_publico, acepta_pedidos) VALUES
    (loc, b, 'La Oca A', true), (loc2, b, 'La Oca B', false);

  base := jsonb_build_object(
    'items', jsonb_build_array(jsonb_build_object('empanadaId', p1, 'cantidad', 3), jsonb_build_object('empanadaId', p2, 'cantidad', 2)),
    'localId', loc, 'fechaRetiro', '2026-12-31',
    'cliente', jsonb_build_object('nombre', '  Ana   Pérez ', 'correo', ' Ana@Correo.CL ', 'telefono', '+56 9 8765 4321'),
    'pagoRef', 'idem-1',
    'total', 1);  -- un total manipulado: se ignora

  -- I1: el reintento devuelve el mismo pedido y no crea nada
  r := crear_pedido_web(b, base, ahora);
  r2 := crear_pedido_web(b, base, ahora);
  IF r2->>'codigoRetiro' IS DISTINCT FROM r->>'codigoRetiro' OR r2->>'total' IS DISTINCT FROM r->>'total' THEN
    RAISE EXCEPTION 'I1 respuesta distinta: % / %', r, r2;
  END IF;
  IF r2 IS DISTINCT FROM r THEN RAISE EXCEPTION 'I1 forma de la respuesta: % / %', r, r2; END IF;
  SELECT count(*) INTO n FROM orders WHERE business_id = b;
  IF n <> 1 THEN RAISE EXCEPTION 'I1 orders: %', n; END IF;
  SELECT count(*) INTO n FROM pedidos_web WHERE business_id = b AND pago_ref = 'idem-1';
  IF n <> 1 THEN RAISE EXCEPTION 'I1 pedidos_web: %', n; END IF;
  SELECT count(*) INTO n FROM notifications WHERE user_id = loc AND title = 'Nuevo pedido web';
  IF n <> 1 THEN RAISE EXCEPTION 'I1 notificaciones: %', n; END IF;

  -- I2: pasada la hora de corte (la fecha ya no sería válida) sigue entregando su pedido
  r2 := crear_pedido_web(b, base, '2026-12-30 21:00:00+00');
  IF r2->>'codigoRetiro' IS DISTINCT FROM r->>'codigoRetiro' THEN RAISE EXCEPTION 'I2: % / %', r, r2; END IF;

  -- I3: otro pagoRef es otra compra
  r2 := crear_pedido_web(b, base || jsonb_build_object('pagoRef', 'idem-2'), ahora);
  IF r2->>'codigoRetiro' = r->>'codigoRetiro' THEN RAISE EXCEPTION 'I3 mismo código: %', r2; END IF;
  SELECT count(*) INTO n FROM orders WHERE business_id = b;
  IF n <> 2 THEN RAISE EXCEPTION 'I3 orders: %', n; END IF;
  SELECT count(*) INTO n FROM pedidos_web WHERE business_id = b;
  IF n <> 2 THEN RAISE EXCEPTION 'I3 pedidos_web: %', n; END IF;

  RAISE EXCEPTION 'PRUEBAS_OK';
END $$;
