-- Prueba autorrevertida: correr con execute_sql. Éxito = error 'PRUEBAS_OK'.
DO $$
DECLARE
  b uuid := gen_random_uuid(); loc uuid := gen_random_uuid(); loc2 uuid := gen_random_uuid();
  p1 uuid := gen_random_uuid(); p2 uuid := gen_random_uuid(); p3 uuid := gen_random_uuid();
  ahora timestamptz := '2026-12-30 15:00:00+00'; -- 12:00 en Santiago → primer día 31 dic
  base jsonb;
  caso jsonb;
  r jsonb;
  o record;
  n int;
  esperado text;
BEGIN
  INSERT INTO businesses (id, name) VALUES (b, 'Prueba crear');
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
    'pagoRef', 'simulado-1',
    'total', 1);  -- un total manipulado: se ignora

  -- C1: caso feliz
  r := crear_pedido_web(b, base, ahora);
  IF (r->>'total')::int <> 3*2500 + 2*2200 THEN RAISE EXCEPTION 'C1 total recalculado: %', r; END IF;
  IF r->>'codigoRetiro' !~ '^OCA-[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{4}$' THEN RAISE EXCEPTION 'C1 código: %', r; END IF;
  SELECT ord.* INTO o FROM orders ord JOIN pedidos_web pw ON pw.order_id = ord.id WHERE pw.codigo = r->>'codigoRetiro' AND pw.business_id = b;
  IF o.user_id <> loc OR o.business_id <> b OR o.status <> 'pending' THEN RAISE EXCEPTION 'C1 pedido: % % %', o.user_id, o.business_id, o.status; END IF;
  IF o.total <> 11900 THEN RAISE EXCEPTION 'C1 orders.total: %', o.total; END IF;
  IF o.deadline <> '2026-12-31 00:00:00+00' THEN RAISE EXCEPTION 'C1 deadline: %', o.deadline; END IF;
  esperado := 'Cliente web · Ana Pérez · ' || (r->>'codigoRetiro');
  IF o.notes <> esperado THEN RAISE EXCEPTION 'C1 notes: %', o.notes; END IF;
  IF o.customer_name IS NOT NULL THEN RAISE EXCEPTION 'C1 customer_name debe ser NULL'; END IF;
  SELECT count(*) INTO n FROM order_items WHERE order_id = o.id AND ((product_id = p1 AND price = 2500 AND quantity = 3 AND product_name = 'Empanada Pino') OR (product_id = p2 AND price = 2200 AND quantity = 2));
  IF n <> 2 THEN RAISE EXCEPTION 'C1 order_items a precio público'; END IF;
  SELECT count(*) INTO n FROM pedidos_web WHERE order_id = o.id AND cliente_nombre = 'Ana Pérez' AND cliente_correo = 'ana@correo.cl' AND cliente_telefono = '+56987654321' AND total = 11900 AND estado = 'pagado' AND pago_ref = 'simulado-1';
  IF n <> 1 THEN RAISE EXCEPTION 'C1 registro pedidos_web'; END IF;
  SELECT count(*) INTO n FROM notifications WHERE user_id = loc AND order_id = o.id AND title = 'Nuevo pedido web';
  IF n <> 1 THEN RAISE EXCEPTION 'C1 notificación al local'; END IF;
  IF coalesce(current_setting('request.jwt.claim.sub', true), '') <> '' THEN RAISE EXCEPTION 'C1 dejó la sesión suplantada'; END IF;

  -- Desde aquí son compras distintas a la de C1: con su mismo pagoRef, la función
  -- devolvería el pedido de C1 (idempotencia) en vez de validar.
  base := base || jsonb_build_object('pagoRef', 'rechazo');

  -- C2..C9: rechazos (cada uno debe lanzar exactamente su código)
  FOR esperado, caso IN
    SELECT * FROM (VALUES
      ('FECHA_NO_DISPONIBLE',    base || jsonb_build_object('fechaRetiro', '2026-12-30')),          -- hoy
      ('FECHA_NO_DISPONIBLE',    base || jsonb_build_object('fechaRetiro', '2027-01-01')),          -- feriado
      ('FECHA_NO_DISPONIBLE',    base || jsonb_build_object('fechaRetiro', 'mañana')),
      ('LOCAL_NO_DISPONIBLE',    base || jsonb_build_object('localId', loc2)),                       -- pausado
      ('LOCAL_NO_DISPONIBLE',    base || jsonb_build_object('localId', 'no-es-uuid')),
      ('PRODUCTO_NO_DISPONIBLE', base || jsonb_build_object('items', jsonb_build_array(jsonb_build_object('empanadaId', p3, 'cantidad', 1)))),
      ('PRODUCTO_NO_DISPONIBLE', base || jsonb_build_object('items', '[]'::jsonb)),
      ('DATOS_INVALIDOS',        base || jsonb_build_object('items', jsonb_build_array(jsonb_build_object('empanadaId', p1, 'cantidad', 100)))),
      ('DATOS_INVALIDOS',        base || jsonb_build_object('items', jsonb_build_array(jsonb_build_object('empanadaId', p1, 'cantidad', 1.5)))),
      ('DATOS_INVALIDOS',        base || jsonb_build_object('items', jsonb_build_array(jsonb_build_object('empanadaId', p1, 'cantidad', 1), jsonb_build_object('empanadaId', p1, 'cantidad', 2)))),
      ('DATOS_INVALIDOS',        base || jsonb_build_object('cliente', jsonb_build_object('nombre', 'Ana', 'correo', 'ana@correo.cl', 'telefono', '+56 9 8765 43'))),
      ('DATOS_INVALIDOS',        base || jsonb_build_object('cliente', jsonb_build_object('nombre', 'A', 'correo', 'ana@correo.cl', 'telefono', '987654321'))),
      ('DATOS_INVALIDOS',        base || jsonb_build_object('cliente', jsonb_build_object('nombre', 'Ana', 'correo', 'ana@correo', 'telefono', '987654321'))),
      ('DATOS_INVALIDOS',        base || jsonb_build_object('pagoRef', ''))
    ) AS t(e, j)
  LOOP
    BEGIN
      PERFORM crear_pedido_web(b, caso, ahora);
      RAISE EXCEPTION 'C debía rechazar con %: %', esperado, caso;
    EXCEPTION WHEN others THEN
      IF SQLERRM <> esperado THEN RAISE EXCEPTION 'C esperado % y vino %', esperado, SQLERRM; END IF;
    END;
  END LOOP;

  -- C10: después de las 18:00 de Santiago, mañana ya no se puede
  BEGIN
    PERFORM crear_pedido_web(b, base || jsonb_build_object('pagoRef', 'simulado-10'), '2026-12-30 21:00:00+00');
    RAISE EXCEPTION 'C10 debía rechazar';
  EXCEPTION WHEN others THEN
    IF SQLERRM <> 'FECHA_NO_DISPONIBLE' THEN RAISE EXCEPTION 'C10 vino %', SQLERRM; END IF;
  END;

  -- C11: 11 dígitos con 56 sin + se acepta
  r := crear_pedido_web(b, jsonb_set(base, '{cliente,telefono}', '"56987654321"') || jsonb_build_object('pagoRef', 'simulado-11', 'fechaRetiro', '2027-01-02', 'items', jsonb_build_array(jsonb_build_object('empanadaId', p1, 'cantidad', 1))), ahora);
  IF (r->>'total')::int <> 2500 THEN RAISE EXCEPTION 'C11: %', r; END IF;

  -- C12: authenticated no puede llamarla
  EXECUTE 'SET LOCAL ROLE authenticated';
  BEGIN
    PERFORM crear_pedido_web(b, base, ahora);
    RAISE EXCEPTION 'C12 authenticated no debe ejecutar';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  EXECUTE 'RESET ROLE';

  RAISE EXCEPTION 'PRUEBAS_OK';
END $$;
