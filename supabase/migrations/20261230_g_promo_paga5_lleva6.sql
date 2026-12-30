-- Promo "paga 5, lleva 6" en la web de pedidos.
-- · web_ajustes.promo_activa: la enciende o apaga el admin en "Pedidos web".
-- · web_productos.entra_promo: qué empanadas cuentan (la Chaparrita no).
-- · valorizar_pedido_web: por cada 6 empanadas que entran, la más barata va gratis
--   (se repite: 12 → 2 gratis). Lo gratis va en su propia línea a $0 en el pedido
--   de Conectoca, para que producción y despacho armen todo y no se cuente como venta.
-- · _registrar_pedido_web: el precio de cada línea se fija por producto Y nombre.

ALTER TABLE public.web_ajustes ADD COLUMN IF NOT EXISTS promo_activa boolean NOT NULL DEFAULT false;
ALTER TABLE public.web_productos ADD COLUMN IF NOT EXISTS entra_promo boolean NOT NULL DEFAULT true;

CREATE OR REPLACE FUNCTION public.valorizar_pedido_web(p_business uuid, p_pedido jsonb, p_ahora timestamptz DEFAULT now())
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  v_nombre    text := regexp_replace(trim(coalesce(p_pedido #>> '{cliente,nombre}', '')), '\s+', ' ', 'g');
  v_correo    text := lower(trim(coalesce(p_pedido #>> '{cliente,correo}', '')));
  v_tel       text := trim(coalesce(p_pedido #>> '{cliente,telefono}', ''));
  v_digitos   text;
  v_local_id  uuid;
  v_fecha     date;
  v_item      jsonb;
  v_cantidad  integer;
  v_prod      record;
  v_vistos    uuid[] := ARRAY[]::uuid[];
  v_items     jsonb := '[]'::jsonb;
  v_productos jsonb := '[]'::jsonb;
  v_total     integer := 0;
  -- Promo "paga 5, lleva 6": por cada 6 empanadas que entran, la más barata va gratis.
  v_lineas    jsonb := '[]'::jsonb;
  v_unidades_promo integer := 0;
  v_gratis    integer := 0;
  v_restante  integer;
  v_gratis_por jsonb := '{}'::jsonb;
  v_l         jsonb;
  v_f         integer;
  v_pagadas   integer;
  v_precio    integer;
  v_descuento integer := 0;
BEGIN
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
     OR length(v_digitos) <> 9 THEN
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

  -- 4. Productos (el total se calcula después, con la promo)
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

    SELECT wp.product_id, wp.nombre_publico, wp.precio_publico, wp.entra_promo, p.name AS nombre_interno, p.production_area_id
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

    v_lineas := v_lineas || jsonb_build_object(
      'i', jsonb_array_length(v_lineas), 'productId', v_prod.product_id, 'nombre', v_prod.nombre_publico,
      'nombreInterno', v_prod.nombre_interno, 'precio', v_prod.precio_publico, 'cantidad', v_cantidad,
      'area', v_prod.production_area_id, 'promo', v_prod.entra_promo);
    IF v_prod.entra_promo THEN
      v_unidades_promo := v_unidades_promo + v_cantidad;
    END IF;
  END LOOP;

  -- 5. Promo: cuántas van gratis y de qué líneas (las más baratas; a igual precio, la primera).
  IF coalesce((SELECT wa.promo_activa FROM web_ajustes wa WHERE wa.business_id = p_business), false) THEN
    v_gratis := v_unidades_promo / 6;
  END IF;
  v_restante := v_gratis;
  FOR v_l IN
    SELECT value FROM jsonb_array_elements(v_lineas)
     WHERE (value ->> 'promo')::boolean
     ORDER BY (value ->> 'precio')::integer, (value ->> 'i')::integer
  LOOP
    EXIT WHEN v_restante = 0;
    v_f := least(v_restante, (v_l ->> 'cantidad')::integer);
    v_gratis_por := v_gratis_por || jsonb_build_object(v_l ->> 'i', v_f);
    v_restante := v_restante - v_f;
  END LOOP;

  -- 6. Líneas: lo pagado a precio público y lo gratis en su propia línea a $0, para que
  --    producción y despacho armen todas las empanadas sin contar la gratis como venta.
  FOR v_l IN SELECT value FROM jsonb_array_elements(v_lineas) ORDER BY (value ->> 'i')::integer LOOP
    v_f := coalesce((v_gratis_por ->> (v_l ->> 'i'))::integer, 0);
    v_pagadas := (v_l ->> 'cantidad')::integer - v_f;
    v_precio := (v_l ->> 'precio')::integer;
    IF v_pagadas > 0 THEN
      v_total := v_total + v_precio * v_pagadas;
      v_items := v_items || jsonb_build_object(
        'productId', v_l -> 'productId', 'nombre', v_l -> 'nombre', 'cantidad', v_pagadas,
        'precioUnitario', v_precio, 'subtotal', v_precio * v_pagadas);
      v_productos := v_productos || jsonb_build_object(
        'productId', v_l -> 'productId', 'name', v_l -> 'nombreInterno', 'quantity', v_pagadas,
        'price', v_precio, 'productionAreaId', v_l -> 'area', 'areaStatus', 'pending');
    END IF;
    IF v_f > 0 THEN
      v_descuento := v_descuento + v_precio * v_f;
      v_items := v_items || jsonb_build_object(
        'productId', v_l -> 'productId', 'nombre', v_l -> 'nombre', 'cantidad', v_f,
        'precioUnitario', 0, 'subtotal', 0, 'gratis', true);
      v_productos := v_productos || jsonb_build_object(
        'productId', v_l -> 'productId', 'name', (v_l ->> 'nombreInterno') || ' · GRATIS (promo 5+1)', 'quantity', v_f,
        'price', 0, 'productionAreaId', v_l -> 'area', 'areaStatus', 'pending');
    END IF;
  END LOOP;

  RETURN jsonb_build_object(
    'items', v_items, 'productos', v_productos, 'total', v_total, 'descuento', v_descuento,
    'localId', v_local_id, 'fechaRetiro', to_char(v_fecha, 'YYYY-MM-DD'),
    'cliente', jsonb_build_object('nombre', v_nombre, 'correo', v_correo, 'telefono', '+56' || v_digitos));
END;
$$;

CREATE OR REPLACE FUNCTION public._registrar_pedido_web(p_business uuid, p_valorizado jsonb, p_pago_ref text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  v_local_id  uuid := (p_valorizado ->> 'localId')::uuid;
  v_fecha     date := (p_valorizado ->> 'fechaRetiro')::date;
  v_total     integer := (p_valorizado ->> 'total')::integer;
  v_items     jsonb := p_valorizado -> 'items';
  v_nombre    text := p_valorizado #>> '{cliente,nombre}';
  v_codigo    text;
  v_order_id  uuid := gen_random_uuid();
  v_pw_id     uuid;
  v_sub_previo text := current_setting('request.jwt.claim.sub', true);
BEGIN
  LOOP
    v_codigo := generar_codigo_pedido_web();
    EXIT WHEN NOT EXISTS (SELECT 1 FROM pedidos_web WHERE business_id = p_business AND codigo = v_codigo);
  END LOOP;

  PERFORM set_config('request.jwt.claim.sub', v_local_id::text, true);
  PERFORM create_order_with_stock(v_order_id::text, jsonb_build_object(
    'products', p_valorizado -> 'productos',
    'total', v_total,
    'deadline', to_char(v_fecha, 'YYYY-MM-DD') || 'T00:00:00+00:00',
    'status', 'pending',
    'progress', 0,
    'notes', 'Cliente web · ' || v_nombre || ' · ' || v_codigo,
    'areaStatuses', '{}'::jsonb
  ));
  PERFORM set_config('request.jwt.claim.sub', coalesce(v_sub_previo, ''), true);

  -- Precio de cada línea tal como se valorizó. Por nombre además de producto: con la
  -- promo, un mismo producto puede tener su línea pagada y su línea gratis a $0.
  UPDATE order_items oi
     SET price = (pr ->> 'price')::numeric
    FROM jsonb_array_elements(p_valorizado -> 'productos') AS pr
   WHERE oi.order_id = v_order_id AND oi.product_id = (pr ->> 'productId')::uuid
     AND oi.product_name = pr ->> 'name';
  UPDATE orders SET total = v_total WHERE id = v_order_id;

  INSERT INTO pedidos_web (business_id, order_id, local_profile_id, codigo, cliente_nombre, cliente_correo,
                           cliente_telefono, fecha_retiro, total, items, pago_ref)
  VALUES (p_business, v_order_id, v_local_id, v_codigo, v_nombre, p_valorizado #>> '{cliente,correo}',
          p_valorizado #>> '{cliente,telefono}', v_fecha, v_total, v_items, p_pago_ref)
  RETURNING id INTO v_pw_id;

  INSERT INTO notifications (user_id, business_id, title, message, type, order_id)
  VALUES (v_local_id, p_business, 'Nuevo pedido web',
          v_nombre || ' retira el ' || to_char(v_fecha, 'DD/MM') || ' · ' || v_codigo,
          'order_created', v_order_id);

  RETURN jsonb_build_object(
    'codigoRetiro', v_codigo, 'fechaRetiro', to_char(v_fecha, 'YYYY-MM-DD'), 'total', v_total,
    'items', v_items, 'localId', v_local_id, 'pedidoWebId', v_pw_id);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.valorizar_pedido_web(uuid, jsonb, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.valorizar_pedido_web(uuid, jsonb, timestamptz) TO service_role;
REVOKE EXECUTE ON FUNCTION public._registrar_pedido_web(uuid, jsonb, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._registrar_pedido_web(uuid, jsonb, text) TO service_role;
