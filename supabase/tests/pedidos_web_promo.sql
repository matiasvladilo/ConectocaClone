-- Prueba autorrevertida: correr con execute_sql. Éxito = error 'PRUEBAS_OK'.
-- Promo "paga 5, lleva 6".
DO $$
DECLARE
  b uuid := gen_random_uuid(); loc uuid := gen_random_uuid();
  pino uuid := gen_random_uuid(); queso uuid := gen_random_uuid(); chapa uuid := gen_random_uuid();
  ahora timestamptz := '2026-12-30 15:00:00+00';
  base jsonb; v jsonb; r jsonb; o record; n int;
  lin jsonb;
BEGIN
  INSERT INTO businesses (id, name) VALUES (b, 'Prueba promo');
  INSERT INTO auth.users (id, email) VALUES (loc, loc || '@x.test');
  INSERT INTO profiles (id, name, email, role, business_id) VALUES (loc, 'Local A', loc || '@x.test', 'local', b);
  INSERT INTO products (id, name, business_id, unlimited_stock, track_stock, price) VALUES
    (pino, 'Empanada Pino', b, true, false, 1800), (queso, 'Empanada Queso', b, true, false, 1800),
    (chapa, 'Empanada Chaparrita', b, true, false, 900);
  INSERT INTO web_ajustes (business_id, hora_corte, dias_maximos, feriados, promo_activa) VALUES (b, '18:00', 5, ARRAY[]::date[], true);
  INSERT INTO web_productos (product_id, business_id, nombre_publico, precio_publico, dibujo, activo, entra_promo) VALUES
    (pino, b, 'Pino', 3200, 'pino', true, true), (queso, b, 'Queso', 3000, 'queso', true, true),
    (chapa, b, 'Chaparrita', 1750, 'pino', true, false);
  INSERT INTO web_locales (profile_id, business_id, nombre_publico, acepta_pedidos) VALUES (loc, b, 'La Oca A', true);

  base := jsonb_build_object('localId', loc, 'fechaRetiro', '2026-12-31',
    'cliente', jsonb_build_object('nombre', 'Ana Pérez', 'correo', 'ana@correo.cl', 'telefono', '987654321'));

  -- P1: 5 empanadas que entran (+ chaparritas, que no cuentan) → sin gratis
  v := valorizar_pedido_web(b, base || jsonb_build_object('items', jsonb_build_array(
         jsonb_build_object('empanadaId', pino, 'cantidad', 5), jsonb_build_object('empanadaId', chapa, 'cantidad', 4))), ahora);
  IF (v->>'total')::int <> 5*3200 + 4*1750 OR (v->>'descuento')::int <> 0 THEN RAISE EXCEPTION 'P1 sin promo con 5: %', v; END IF;

  -- P2: 4 pino + 2 queso → 1 gratis, la más barata (queso)
  v := valorizar_pedido_web(b, base || jsonb_build_object('items', jsonb_build_array(
         jsonb_build_object('empanadaId', pino, 'cantidad', 4), jsonb_build_object('empanadaId', queso, 'cantidad', 2))), ahora);
  IF (v->>'total')::int <> 4*3200 + 3000 OR (v->>'descuento')::int <> 3000 THEN RAISE EXCEPTION 'P2 total/descuento: %', v; END IF;
  lin := v->'items';
  IF jsonb_array_length(lin) <> 3
     OR lin->0->>'nombre' <> 'Pino' OR (lin->0->>'cantidad')::int <> 4 OR (lin->0->>'subtotal')::int <> 12800
     OR lin->1->>'nombre' <> 'Queso' OR (lin->1->>'cantidad')::int <> 1 OR (lin->1->>'subtotal')::int <> 3000
     OR lin->2->>'nombre' <> 'Queso' OR (lin->2->>'cantidad')::int <> 1 OR (lin->2->>'precioUnitario')::int <> 0
     OR (lin->2->>'gratis')::boolean IS NOT TRUE THEN
    RAISE EXCEPTION 'P2 líneas: %', lin;
  END IF;
  IF v->'productos'->2->>'name' <> 'Empanada Queso · GRATIS (promo 5+1)' OR (v->'productos'->2->>'price')::int <> 0 THEN
    RAISE EXCEPTION 'P2 línea gratis del pedido: %', v->'productos';
  END IF;

  -- P3: se repite y la chaparrita no cuenta: 13 pino + 3 chaparrita → 2 gratis
  v := valorizar_pedido_web(b, base || jsonb_build_object('items', jsonb_build_array(
         jsonb_build_object('empanadaId', pino, 'cantidad', 13), jsonb_build_object('empanadaId', chapa, 'cantidad', 3))), ahora);
  IF (v->>'total')::int <> 11*3200 + 3*1750 OR (v->>'descuento')::int <> 2*3200 THEN RAISE EXCEPTION 'P3 repetición: %', v; END IF;

  -- P4: 6 chaparritas → no hay gratis (no entran)
  v := valorizar_pedido_web(b, base || jsonb_build_object('items', jsonb_build_array(jsonb_build_object('empanadaId', chapa, 'cantidad', 6))), ahora);
  IF (v->>'descuento')::int <> 0 OR (v->>'total')::int <> 6*1750 THEN RAISE EXCEPTION 'P4 chaparrita no entra: %', v; END IF;

  -- P5: exactamente 6 del mismo sabor → la línea entera pasa a 5 pagadas + 1 gratis
  v := valorizar_pedido_web(b, base || jsonb_build_object('items', jsonb_build_array(jsonb_build_object('empanadaId', pino, 'cantidad', 6))), ahora);
  IF (v->>'total')::int <> 16000 OR jsonb_array_length(v->'items') <> 2 THEN RAISE EXCEPTION 'P5: %', v; END IF;

  -- P6: el pedido en Conectoca: línea gratis a $0 y total = lo pagado
  r := crear_pedido_web(b, base || jsonb_build_object('pagoRef', 'promo-1', 'items', jsonb_build_array(
         jsonb_build_object('empanadaId', pino, 'cantidad', 4), jsonb_build_object('empanadaId', queso, 'cantidad', 2))), ahora);
  SELECT ord.* INTO o FROM orders ord JOIN pedidos_web pw ON pw.order_id = ord.id WHERE pw.codigo = r->>'codigoRetiro' AND pw.business_id = b;
  IF o.total <> 15800 THEN RAISE EXCEPTION 'P6 orders.total: %', o.total; END IF;
  SELECT count(*) INTO n FROM order_items WHERE order_id = o.id;
  IF n <> 3 THEN RAISE EXCEPTION 'P6 líneas: %', n; END IF;
  SELECT count(*) INTO n FROM order_items WHERE order_id = o.id AND product_id = queso AND price = 0 AND quantity = 1
     AND product_name = 'Empanada Queso · GRATIS (promo 5+1)';
  IF n <> 1 THEN RAISE EXCEPTION 'P6 línea gratis'; END IF;
  SELECT count(*) INTO n FROM order_items WHERE order_id = o.id AND product_id = queso AND price = 3000 AND quantity = 1 AND product_name = 'Empanada Queso';
  IF n <> 1 THEN RAISE EXCEPTION 'P6 línea pagada de queso'; END IF;
  SELECT count(*) INTO n FROM order_items WHERE order_id = o.id AND product_id = pino AND price = 3200 AND quantity = 4;
  IF n <> 1 THEN RAISE EXCEPTION 'P6 línea de pino'; END IF;
  SELECT sum(price * quantity) INTO n FROM order_items WHERE order_id = o.id;
  IF n <> 15800 THEN RAISE EXCEPTION 'P6 suma de líneas: %', n; END IF;
  SELECT count(*) INTO n FROM pedidos_web WHERE order_id = o.id AND total = 15800 AND jsonb_array_length(items) = 3;
  IF n <> 1 THEN RAISE EXCEPTION 'P6 pedidos_web'; END IF;

  -- P7: promo apagada → precio normal
  UPDATE web_ajustes SET promo_activa = false WHERE business_id = b;
  v := valorizar_pedido_web(b, base || jsonb_build_object('items', jsonb_build_array(jsonb_build_object('empanadaId', pino, 'cantidad', 6))), ahora);
  IF (v->>'total')::int <> 6*3200 OR (v->>'descuento')::int <> 0 OR jsonb_array_length(v->'items') <> 1 THEN RAISE EXCEPTION 'P7 apagada: %', v; END IF;

  RAISE EXCEPTION 'PRUEBAS_OK';
END $$;
