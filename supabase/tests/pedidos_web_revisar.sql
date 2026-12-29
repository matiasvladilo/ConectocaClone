-- Prueba autorrevertida: correr con execute_sql. Éxito = error 'PRUEBAS_OK'.
DO $$
DECLARE
  b uuid := gen_random_uuid(); ad1 uuid := gen_random_uuid(); ad2 uuid := gen_random_uuid(); loc uuid := gen_random_uuid();
  pago uuid := gen_random_uuid(); pagado uuid := gen_random_uuid();
  n int; est text; prob text; msg text; u uuid;
BEGIN
  INSERT INTO businesses (id, name) VALUES (b, 'Prueba revisar');
  FOREACH u IN ARRAY ARRAY[ad1, ad2, loc] LOOP
    INSERT INTO auth.users (id, email) VALUES (u, u || '@x.test');
    INSERT INTO profiles (id, name, email, role, business_id)
    VALUES (u, 'P', u || '@x.test', (CASE WHEN u = loc THEN 'local' ELSE 'admin' END)::user_role, b);
  END LOOP;
  INSERT INTO pagos_web (id, business_id, checkout_id, estado, pedido, total, correo, origen, valido_hasta)
  VALUES (pago, b, 'chk-revisar-1', 'pendiente', '{}', 1234500, 'ana@correo.cl', 'h', now()),
         (pagado, b, 'chk-revisar-2', 'pagado', '{}', 5000, 'ana@correo.cl', 'h', now());

  -- R1: la primera marca cambia el estado y avisa a cada admin (no al local)
  IF marcar_pago_web_revisar(pago, 'SIN_STOCK') IS NOT TRUE THEN RAISE EXCEPTION 'R1 no devolvió true'; END IF;
  SELECT estado, problema INTO est, prob FROM pagos_web WHERE id = pago;
  IF est <> 'revisar' OR prob <> 'SIN_STOCK' THEN RAISE EXCEPTION 'R1 % %', est, prob; END IF;
  SELECT count(*), min(message) INTO n, msg FROM notifications
   WHERE business_id = b AND title = 'Pago web sin pedido' AND type = 'warning' AND user_id IN (ad1, ad2);
  IF n <> 2 OR (SELECT count(*) FROM notifications WHERE business_id = b) <> 2 THEN RAISE EXCEPTION 'R1 avisos %', n; END IF;
  IF msg <> 'ana@correo.cl pagó $1.234.500 (SumUp chk-revisar-1) y el pedido no se pudo crear: SIN_STOCK. Revísalo y devuelve o crea el pedido.' THEN
    RAISE EXCEPTION 'R1 mensaje %', msg;
  END IF;

  -- R2: la segunda no cambia nada ni vuelve a avisar
  IF marcar_pago_web_revisar(pago, 'otro') IS NOT FALSE THEN RAISE EXCEPTION 'R2 no devolvió false'; END IF;
  IF (SELECT problema FROM pagos_web WHERE id = pago) <> 'SIN_STOCK' THEN RAISE EXCEPTION 'R2 cambió el problema'; END IF;
  IF (SELECT count(*) FROM notifications WHERE business_id = b) <> 2 THEN RAISE EXCEPTION 'R2 avisó de nuevo'; END IF;

  -- R3: un pago pagado no se marca
  IF marcar_pago_web_revisar(pagado, 'x') IS NOT FALSE THEN RAISE EXCEPTION 'R3 marcó un pagado'; END IF;
  IF (SELECT estado FROM pagos_web WHERE id = pagado) <> 'pagado' THEN RAISE EXCEPTION 'R3 estado'; END IF;
  IF (SELECT count(*) FROM notifications WHERE business_id = b) <> 2 THEN RAISE EXCEPTION 'R3 avisó'; END IF;

  RAISE EXCEPTION 'PRUEBAS_OK';
END $$;
