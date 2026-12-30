-- Prueba autorrevertida: correr con execute_sql. Éxito = error 'PRUEBAS_OK'.
DO $$
DECLARE
  neg uuid := 'a0171978-eff4-4416-938f-5501018b292f'; -- La Oca Pruebas
  pago uuid := gen_random_uuid();
  fila pagos_web%ROWTYPE;
  admins int;
  avisos int;
  msg text;
  hora text;
BEGIN
  INSERT INTO pagos_web (id, business_id, checkout_id, estado, pedido, total, correo, origen, valido_hasta)
  VALUES (pago, neg, 'chk_prueba_revisar', 'pendiente', '{}'::jsonb, 3200, 'prueba@example.com', 'prueba', now() + interval '30 minutes');

  -- R1: primera vez → true, guarda estado, motivo y revisar_desde.
  IF NOT marcar_pago_web_revisar(pago, 'sin stock') THEN RAISE EXCEPTION 'R1: debía devolver true'; END IF;
  SELECT * INTO fila FROM pagos_web WHERE id = pago;
  IF fila.estado <> 'revisar' OR fila.problema <> 'sin stock' THEN RAISE EXCEPTION 'R1: estado/problema %/%', fila.estado, fila.problema; END IF;
  IF fila.revisar_desde IS NULL OR abs(extract(epoch FROM now() - fila.revisar_desde)) > 5 THEN RAISE EXCEPTION 'R1: revisar_desde %', fila.revisar_desde; END IF;

  -- R2: un aviso por admin, con la hora (Chile) hasta la que se reintenta.
  SELECT count(*) INTO admins FROM profiles WHERE business_id = neg AND role = 'admin';
  SELECT count(*), max(message) INTO avisos, msg FROM notifications
   WHERE business_id = neg AND title = 'Pago web sin pedido' AND message LIKE '%chk_prueba_revisar%';
  IF avisos <> admins THEN RAISE EXCEPTION 'R2: % avisos para % admin', avisos, admins; END IF;
  hora := to_char((fila.revisar_desde + interval '30 minutes') AT TIME ZONE 'America/Santiago', 'HH24:MI');
  IF admins > 0 AND position(('hasta las ' || hora) IN msg) = 0 THEN RAISE EXCEPTION 'R2: falta la hora % en: %', hora, msg; END IF;

  -- R3: la segunda vez no vuelve a avisar ni mueve revisar_desde.
  UPDATE pagos_web SET revisar_desde = now() - interval '1 hour' WHERE id = pago;
  IF marcar_pago_web_revisar(pago, 'otra vez') THEN RAISE EXCEPTION 'R3: debía devolver false'; END IF;
  SELECT * INTO fila FROM pagos_web WHERE id = pago;
  IF fila.revisar_desde > now() - interval '59 minutes' THEN RAISE EXCEPTION 'R3: revisar_desde cambió'; END IF;
  SELECT count(*) INTO avisos FROM notifications WHERE business_id = neg AND message LIKE '%chk_prueba_revisar%';
  IF avisos <> admins THEN RAISE EXCEPTION 'R3: avisos duplicados'; END IF;

  RAISE EXCEPTION 'PRUEBAS_OK';
END;
$$;
