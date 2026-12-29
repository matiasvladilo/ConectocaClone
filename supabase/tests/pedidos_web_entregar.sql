-- Prueba autorrevertida: correr con execute_sql. Éxito = error 'PRUEBAS_OK'.
DO $$
DECLARE
  b uuid := gen_random_uuid(); loc uuid := gen_random_uuid(); loc2 uuid := gen_random_uuid();
  p1 uuid := gen_random_uuid();
  ahora timestamptz := '2026-12-30 15:00:00+00';
  pedido jsonb;
  c1 text; c2 text;
  r jsonb;
  n int;
  st text;
BEGIN
  INSERT INTO businesses (id, name) VALUES (b, 'Prueba entregar');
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
    'pagoRef', 'simulado-1');
  c1 := crear_pedido_web(b, pedido, ahora) ->> 'codigoRetiro';
  c2 := crear_pedido_web(b, pedido || jsonb_build_object('fechaRetiro', '2027-01-02', 'pagoRef', 'simulado-2'), ahora) ->> 'codigoRetiro';

  -- Otro local no ve ni entrega
  PERFORM set_config('request.jwt.claim.sub', loc2::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  SELECT count(*) INTO n FROM listar_pedidos_web_local(NULL, NULL);
  IF n <> 0 THEN RAISE EXCEPTION 'E1 otro local no ve pedidos'; END IF;
  SELECT count(*) INTO n FROM pedidos_web;
  IF n <> 0 THEN RAISE EXCEPTION 'E1b RLS de pedidos_web'; END IF;
  BEGIN
    PERFORM entregar_pedido_web(c1);
    RAISE EXCEPTION 'E2 otro local no entrega';
  EXCEPTION WHEN others THEN
    IF SQLERRM <> 'CODIGO_NO_ENCONTRADO' THEN RAISE EXCEPTION 'E2 vino %', SQLERRM; END IF;
  END;
  EXECUTE 'RESET ROLE';

  -- El local ve los suyos, por fecha y por código (sin importar mayúsculas ni espacios)
  PERFORM set_config('request.jwt.claim.sub', loc::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  SELECT count(*) INTO n FROM listar_pedidos_web_local('2027-01-01', NULL);
  IF n <> 1 THEN RAISE EXCEPTION 'E3 filtro por fecha: %', n; END IF;
  SELECT count(*) INTO n FROM listar_pedidos_web_local('2027-06-01', '  ' || lower(c1) || ' ');
  IF n <> 1 THEN RAISE EXCEPTION 'E4 búsqueda por código ignora fecha'; END IF;
  SELECT estado_pedido INTO st FROM listar_pedidos_web_local(NULL, c1);
  IF st <> 'pending' THEN RAISE EXCEPTION 'E5 estado_pedido: %', st; END IF;

  -- Todavía en producción: no se entrega
  BEGIN
    PERFORM entregar_pedido_web(c1);
    RAISE EXCEPTION 'E6 debía rechazar';
  EXCEPTION WHEN others THEN
    IF SQLERRM <> 'AUN_NO_LLEGA' THEN RAISE EXCEPTION 'E6 vino %', SQLERRM; END IF;
  END;
  EXECUTE 'RESET ROLE';

  UPDATE orders SET status = 'dispatched', progress = 75 WHERE id = (SELECT order_id FROM pedidos_web WHERE codigo = c1 AND business_id = b);
  UPDATE orders SET status = 'cancelled' WHERE id = (SELECT order_id FROM pedidos_web WHERE codigo = c2 AND business_id = b);

  PERFORM set_config('request.jwt.claim.sub', loc::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  -- Despachado pero sin "Recibido": no se entrega
  BEGIN
    PERFORM entregar_pedido_web(c1);
    RAISE EXCEPTION 'E6b debía exigir Recibido';
  EXCEPTION WHEN others THEN
    IF SQLERRM <> 'NO_RECIBIDO' THEN RAISE EXCEPTION 'E6b vino %', SQLERRM; END IF;
  END;
  PERFORM recibir_pedido_web(c1);
  r := entregar_pedido_web(lower(c1));
  IF r->>'codigo' <> c1 THEN RAISE EXCEPTION 'E7 respuesta: %', r; END IF;
  BEGIN
    PERFORM entregar_pedido_web(c1);
    RAISE EXCEPTION 'E8 doble entrega';
  EXCEPTION WHEN others THEN
    IF SQLERRM NOT LIKE 'YA_ENTREGADO:%' THEN RAISE EXCEPTION 'E8 vino %', SQLERRM; END IF;
  END;
  BEGIN
    PERFORM entregar_pedido_web(c2);
    RAISE EXCEPTION 'E9 cancelado';
  EXCEPTION WHEN others THEN
    IF SQLERRM <> 'PEDIDO_CANCELADO' THEN RAISE EXCEPTION 'E9 vino %', SQLERRM; END IF;
  END;
  BEGIN
    PERFORM entregar_pedido_web('OCA-ZZZZ');
    RAISE EXCEPTION 'E10 inexistente';
  EXCEPTION WHEN others THEN
    IF SQLERRM <> 'CODIGO_NO_ENCONTRADO' THEN RAISE EXCEPTION 'E10 vino %', SQLERRM; END IF;
  END;
  EXECUTE 'RESET ROLE';

  SELECT o.status::text INTO st FROM orders o JOIN pedidos_web pw ON pw.order_id = o.id WHERE pw.codigo = c1 AND pw.business_id = b;
  IF st <> 'delivered' THEN RAISE EXCEPTION 'E11 orders.status: %', st; END IF;
  SELECT count(*) INTO n FROM pedidos_web WHERE codigo = c1 AND business_id = b AND estado = 'entregado' AND entregado_por = loc AND entregado_at IS NOT NULL;
  IF n <> 1 THEN RAISE EXCEPTION 'E12 registro de entrega'; END IF;

  -- Sin sesión
  PERFORM set_config('request.jwt.claim.sub', '', true);
  BEGIN
    PERFORM entregar_pedido_web(c1);
    RAISE EXCEPTION 'E13 sin sesión';
  EXCEPTION WHEN others THEN
    IF SQLERRM <> 'NO_AUTORIZADO' THEN RAISE EXCEPTION 'E13 vino %', SQLERRM; END IF;
  END;

  RAISE EXCEPTION 'PRUEBAS_OK';
END $$;
