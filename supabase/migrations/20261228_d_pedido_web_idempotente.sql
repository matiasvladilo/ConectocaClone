-- crear_pedido_web idempotente por pagoRef.
--
-- Si la respuesta se pierde (mala señal, el cliente aprieta dos veces), la web
-- reintenta la misma compra con el mismo pagoRef. Sin esto cada reintento
-- creaba otro pedido, con otro código, otro descuento de stock y otro aviso al
-- local. Ahora el reintento recibe el pedido que ya existe, aunque entretanto
-- haya pasado la hora de corte.
--
-- La restricción única es la garantía en la base; el candado de la función evita
-- que dos envíos simultáneos terminen en error.

ALTER TABLE public.pedidos_web DROP CONSTRAINT IF EXISTS pedidos_web_pago_ref_unico;
ALTER TABLE public.pedidos_web ADD CONSTRAINT pedidos_web_pago_ref_unico UNIQUE (business_id, pago_ref);

CREATE OR REPLACE FUNCTION public.crear_pedido_web(p_business uuid, p_pedido jsonb, p_ahora timestamptz DEFAULT now())
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  v_nombre    text := regexp_replace(trim(coalesce(p_pedido #>> '{cliente,nombre}', '')), '\s+', ' ', 'g');
  v_correo    text := lower(trim(coalesce(p_pedido #>> '{cliente,correo}', '')));
  v_tel       text := trim(coalesce(p_pedido #>> '{cliente,telefono}', ''));
  v_pago_ref  text := trim(coalesce(p_pedido ->> 'pagoRef', ''));
  v_digitos   text;
  v_local_id  uuid;
  v_fecha     date;
  v_item      jsonb;
  v_cantidad  integer;
  v_prod      record;
  v_vistos    uuid[] := ARRAY[]::uuid[];
  v_items     jsonb := '[]'::jsonb;  -- snapshot para pedidos_web y la respuesta
  v_productos jsonb := '[]'::jsonb;  -- formato que espera create_order_with_stock
  v_total     integer := 0;
  v_codigo    text;
  v_order_id  uuid := gen_random_uuid();
  v_sub_previo text := current_setting('request.jwt.claim.sub', true);
  v_existente jsonb;
BEGIN
  -- 0. Reintento de una compra ya registrada: se devuelve ese pedido sin validar
  -- ni crear nada. El candado hace esperar a un segundo envío simultáneo hasta
  -- que el primero termine, para que encuentre su fila.
  IF v_pago_ref <> '' THEN
    PERFORM pg_advisory_xact_lock(hashtextextended(p_business::text || ':' || v_pago_ref, 0));
    SELECT jsonb_build_object(
             'codigoRetiro', pw.codigo,
             'fechaRetiro', to_char(pw.fecha_retiro, 'YYYY-MM-DD'),
             'total', pw.total,
             'items', pw.items,
             'localId', pw.local_profile_id)
      INTO v_existente
      FROM pedidos_web pw
     WHERE pw.business_id = p_business AND pw.pago_ref = v_pago_ref;
    IF FOUND THEN
      RETURN v_existente;
    END IF;
  END IF;

  -- 1. Cliente: mismas reglas que LaOcaWeb/src/pedido/cliente.ts
  IF v_tel LIKE '+56%' THEN
    v_digitos := regexp_replace(substr(v_tel, 4), '\D', '', 'g');
  ELSE
    v_digitos := regexp_replace(v_tel, '\D', '', 'g');
    IF length(v_digitos) = 11 AND left(v_digitos, 2) = '56' THEN
      v_digitos := substr(v_digitos, 3);
    END IF;
  END IF;
  IF length(v_nombre) < 2
     OR v_correo !~ '^[^\s@]+@[^\s@]+\.[^\s@]{2,}$'
     OR length(v_digitos) <> 9
     OR v_pago_ref = '' THEN
    RAISE EXCEPTION 'DATOS_INVALIDOS';
  END IF;

  -- 2. Local: activo para la web y cuenta local de este mismo negocio
  BEGIN
    v_local_id := (p_pedido ->> 'localId')::uuid;
  EXCEPTION WHEN others THEN
    RAISE EXCEPTION 'LOCAL_NO_DISPONIBLE';
  END;
  IF v_local_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM web_locales wl JOIN profiles pr ON pr.id = wl.profile_id
    WHERE wl.profile_id = v_local_id AND wl.business_id = p_business AND wl.acepta_pedidos
      AND pr.business_id = p_business AND pr.role = 'local'
  ) THEN
    RAISE EXCEPTION 'LOCAL_NO_DISPONIBLE';
  END IF;

  -- 3. Fecha: calculada en el momento de recibir el pedido
  BEGIN
    v_fecha := (p_pedido ->> 'fechaRetiro')::date;
  EXCEPTION WHEN others THEN
    RAISE EXCEPTION 'FECHA_NO_DISPONIBLE';
  END;
  IF v_fecha IS NULL OR NOT (v_fecha = ANY (fechas_disponibles_web(p_business, p_ahora))) THEN
    RAISE EXCEPTION 'FECHA_NO_DISPONIBLE';
  END IF;

  -- 4. Productos y total
  IF jsonb_typeof(p_pedido -> 'items') IS DISTINCT FROM 'array' OR jsonb_array_length(p_pedido -> 'items') = 0 THEN
    RAISE EXCEPTION 'PRODUCTO_NO_DISPONIBLE';
  END IF;
  FOR v_item IN SELECT value FROM jsonb_array_elements(p_pedido -> 'items') LOOP
    BEGIN
      v_cantidad := (v_item ->> 'cantidad')::integer;
    EXCEPTION WHEN others THEN
      RAISE EXCEPTION 'DATOS_INVALIDOS';
    END;
    IF v_cantidad IS NULL OR v_cantidad < 1 OR v_cantidad > 99 THEN
      RAISE EXCEPTION 'DATOS_INVALIDOS';
    END IF;

    SELECT wp.product_id, wp.nombre_publico, wp.precio_publico, p.name AS nombre_interno, p.production_area_id
      INTO v_prod
      FROM web_productos wp JOIN products p ON p.id = wp.product_id
     WHERE wp.product_id::text = (v_item ->> 'empanadaId')
       AND wp.business_id = p_business AND wp.activo
       AND p.business_id = p_business AND p.archived_at IS NULL AND p.paused_at IS NULL;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'PRODUCTO_NO_DISPONIBLE';
    END IF;
    IF v_prod.product_id = ANY (v_vistos) THEN
      RAISE EXCEPTION 'DATOS_INVALIDOS';
    END IF;
    v_vistos := v_vistos || v_prod.product_id;

    v_total := v_total + v_prod.precio_publico * v_cantidad;
    v_items := v_items || jsonb_build_object(
      'productId', v_prod.product_id, 'nombre', v_prod.nombre_publico, 'cantidad', v_cantidad,
      'precioUnitario', v_prod.precio_publico, 'subtotal', v_prod.precio_publico * v_cantidad);
    v_productos := v_productos || jsonb_build_object(
      'productId', v_prod.product_id, 'name', v_prod.nombre_interno, 'quantity', v_cantidad,
      'price', v_prod.precio_publico, 'productionAreaId', v_prod.production_area_id, 'areaStatus', 'pending');
  END LOOP;

  -- 5. Código único dentro del negocio
  LOOP
    v_codigo := generar_codigo_pedido_web();
    EXIT WHEN NOT EXISTS (SELECT 1 FROM pedidos_web WHERE business_id = p_business AND codigo = v_codigo);
  END LOOP;

  -- 6. Pedido de Conectoca, como si lo pidiera el local
  PERFORM set_config('request.jwt.claim.sub', v_local_id::text, true);
  PERFORM create_order_with_stock(v_order_id::text, jsonb_build_object(
    'products', v_productos,
    'total', v_total,
    'deadline', to_char(v_fecha, 'YYYY-MM-DD') || 'T00:00:00+00:00',
    'status', 'pending',
    'progress', 0,
    'notes', 'Cliente web · ' || v_nombre || ' · ' || v_codigo,
    'areaStatuses', '{}'::jsonb
  ));
  PERFORM set_config('request.jwt.claim.sub', coalesce(v_sub_previo, ''), true);

  -- Si algún producto usa lotes, create_order_with_stock reemplaza el precio por
  -- el costo del lote. El pedido web va siempre a precio público.
  UPDATE order_items oi
     SET price = (it ->> 'precioUnitario')::numeric
    FROM jsonb_array_elements(v_items) AS it
   WHERE oi.order_id = v_order_id AND oi.product_id = (it ->> 'productId')::uuid;
  UPDATE orders SET total = v_total WHERE id = v_order_id;

  -- 7. Registro de la compra y aviso al local
  INSERT INTO pedidos_web (business_id, order_id, local_profile_id, codigo, cliente_nombre, cliente_correo,
                           cliente_telefono, fecha_retiro, total, items, pago_ref)
  VALUES (p_business, v_order_id, v_local_id, v_codigo, v_nombre, v_correo,
          '+56' || v_digitos, v_fecha, v_total, v_items, v_pago_ref);

  INSERT INTO notifications (user_id, business_id, title, message, type, order_id)
  VALUES (v_local_id, p_business, 'Nuevo pedido web',
          v_nombre || ' retira el ' || to_char(v_fecha, 'DD/MM') || ' · ' || v_codigo,
          'order_created', v_order_id);

  RETURN jsonb_build_object(
    'codigoRetiro', v_codigo,
    'fechaRetiro', to_char(v_fecha, 'YYYY-MM-DD'),
    'total', v_total,
    'items', v_items,
    'localId', v_local_id);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.crear_pedido_web(uuid, jsonb, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crear_pedido_web(uuid, jsonb, timestamptz) TO service_role;
