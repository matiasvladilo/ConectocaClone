-- Etapa 3: pago real con SumUp.
-- El pedido se crea recién cuando SumUp confirma el pago, desde un intento
-- (pagos_web) guardado al iniciar. "Pagado = aceptado": al confirmar no se
-- revisa disponibilidad; vale lo validado al iniciar.

CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions;

CREATE TABLE public.pagos_web (
  id            uuid PRIMARY KEY,
  business_id   uuid NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  checkout_id   text UNIQUE,
  estado        text NOT NULL DEFAULT 'pendiente' CHECK (estado IN ('pendiente', 'pagado', 'fallido', 'vencido')),
  pedido        jsonb NOT NULL,
  total         integer NOT NULL CHECK (total > 0),
  correo        text NOT NULL,
  origen        text NOT NULL,
  pedido_web_id uuid REFERENCES public.pedidos_web(id) ON DELETE SET NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  valido_hasta  timestamptz NOT NULL
);
CREATE INDEX pagos_web_origen_idx ON public.pagos_web (origen, created_at);
CREATE INDEX pagos_web_correo_idx ON public.pagos_web (correo, created_at);
ALTER TABLE public.pagos_web ENABLE ROW LEVEL SECURITY;  -- sin políticas: solo service_role

ALTER TABLE public.pedidos_web ADD COLUMN correo_cancelado_at timestamptz;

-- 1. Validar y valorizar sin crear nada (pasos 1-4 de la etapa 2, sin pagoRef).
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

  RETURN jsonb_build_object(
    'items', v_items, 'productos', v_productos, 'total', v_total,
    'localId', v_local_id, 'fechaRetiro', to_char(v_fecha, 'YYYY-MM-DD'),
    'cliente', jsonb_build_object('nombre', v_nombre, 'correo', v_correo, 'telefono', '+56' || v_digitos));
END;
$$;

-- 2. Registrar (pasos 5-7 de la etapa 2) a partir de lo valorizado.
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

  UPDATE order_items oi
     SET price = (it ->> 'precioUnitario')::numeric
    FROM jsonb_array_elements(v_items) AS it
   WHERE oi.order_id = v_order_id AND oi.product_id = (it ->> 'productId')::uuid;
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

-- 3. crear_pedido_web de la etapa 2: misma firma y respuesta, ahora en dos pasos.
CREATE OR REPLACE FUNCTION public.crear_pedido_web(p_business uuid, p_pedido jsonb, p_ahora timestamptz DEFAULT now())
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  v_pago_ref  text := trim(coalesce(p_pedido ->> 'pagoRef', ''));
  v_existente jsonb;
BEGIN
  IF v_pago_ref <> '' THEN
    PERFORM pg_advisory_xact_lock(hashtextextended(p_business::text || ':' || v_pago_ref, 0));
    SELECT jsonb_build_object('codigoRetiro', pw.codigo, 'fechaRetiro', to_char(pw.fecha_retiro, 'YYYY-MM-DD'),
             'total', pw.total, 'items', pw.items, 'localId', pw.local_profile_id)
      INTO v_existente
      FROM pedidos_web pw WHERE pw.business_id = p_business AND pw.pago_ref = v_pago_ref;
    IF FOUND THEN RETURN v_existente; END IF;
  END IF;
  -- Igual que en la etapa 2: sin pagoRef es DATOS_INVALIDOS antes de revisar local, fecha o productos.
  IF v_pago_ref = '' THEN
    RAISE EXCEPTION 'DATOS_INVALIDOS';
  END IF;
  RETURN _registrar_pedido_web(p_business, valorizar_pedido_web(p_business, p_pedido, p_ahora), v_pago_ref) - 'pedidoWebId';
END;
$$;

-- 4. Crear desde un pago confirmado: una sola vez, sin revisar disponibilidad.
CREATE OR REPLACE FUNCTION public.crear_pedido_web_pagado(p_pago uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  v_pago pagos_web%ROWTYPE;
  v_r    jsonb;
BEGIN
  SELECT * INTO v_pago FROM pagos_web WHERE id = p_pago FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'PAGO_NO_ENCONTRADO'; END IF;
  IF v_pago.checkout_id IS NULL THEN RAISE EXCEPTION 'PAGO_SIN_CHECKOUT'; END IF;
  IF v_pago.pedido_web_id IS NOT NULL THEN
    SELECT jsonb_build_object('codigoRetiro', pw.codigo, 'fechaRetiro', to_char(pw.fecha_retiro, 'YYYY-MM-DD'),
             'total', pw.total, 'items', pw.items, 'localId', pw.local_profile_id, 'pedidoWebId', pw.id)
      INTO v_r FROM pedidos_web pw WHERE pw.id = v_pago.pedido_web_id;
    RETURN v_r;
  END IF;
  IF v_pago.estado = 'pagado' THEN RAISE EXCEPTION 'PAGO_YA_USADO'; END IF;

  v_r := _registrar_pedido_web(v_pago.business_id, v_pago.pedido, v_pago.checkout_id);
  UPDATE pagos_web SET estado = 'pagado', pedido_web_id = (v_r ->> 'pedidoWebId')::uuid WHERE id = p_pago;
  RETURN v_r;
END;
$$;

-- 5. Cancelar un pedido web: marca el registro y pide a la puerta el correo de cancelación.
CREATE OR REPLACE FUNCTION public.pedido_web_cancelado()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  v_pw      uuid;
  v_url     text;
  v_secreto text;
BEGIN
  UPDATE pedidos_web SET estado = 'cancelado' WHERE order_id = NEW.id AND estado <> 'cancelado' RETURNING id INTO v_pw;
  IF v_pw IS NULL THEN RETURN NEW; END IF;
  SELECT decrypted_secret INTO v_url FROM vault.decrypted_secrets WHERE name = 'pedidos_web_aviso_cancelado_url';
  SELECT decrypted_secret INTO v_secreto FROM vault.decrypted_secrets WHERE name = 'pedidos_web_secreto_interno';
  IF v_url IS NULL OR v_secreto IS NULL THEN
    RAISE WARNING 'pedido_web_cancelado: faltan secretos en Vault; no se avisa al cliente';
    RETURN NEW;
  END IF;
  -- pg_net encola la llamada: si la transacción se deshace, no sale nada.
  PERFORM net.http_post(
    url := v_url,
    body := jsonb_build_object('pedidoWebId', v_pw),
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-secreto-interno', v_secreto));
  RETURN NEW;
END;
$$;
CREATE TRIGGER pedido_web_cancelado
  AFTER UPDATE OF status ON public.orders
  FOR EACH ROW WHEN (NEW.status = 'cancelled' AND OLD.status IS DISTINCT FROM 'cancelled')
  EXECUTE FUNCTION public.pedido_web_cancelado();

-- 6. Los pedidos web no se borran: se cancelan (queda el registro del pago).
CREATE OR REPLACE FUNCTION public.no_borrar_pedido_web()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM pedidos_web WHERE order_id = OLD.id) THEN
    RAISE EXCEPTION 'PEDIDO_WEB_NO_SE_BORRA';
  END IF;
  RETURN OLD;
END;
$$;
CREATE TRIGGER no_borrar_pedido_web BEFORE DELETE ON public.orders FOR EACH ROW EXECUTE FUNCTION public.no_borrar_pedido_web();

REVOKE EXECUTE ON FUNCTION public.valorizar_pedido_web(uuid, jsonb, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.valorizar_pedido_web(uuid, jsonb, timestamptz) TO service_role;
REVOKE EXECUTE ON FUNCTION public._registrar_pedido_web(uuid, jsonb, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._registrar_pedido_web(uuid, jsonb, text) TO service_role;
REVOKE EXECUTE ON FUNCTION public.crear_pedido_web(uuid, jsonb, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crear_pedido_web(uuid, jsonb, timestamptz) TO service_role;
REVOKE EXECUTE ON FUNCTION public.crear_pedido_web_pagado(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crear_pedido_web_pagado(uuid) TO service_role;
REVOKE EXECUTE ON FUNCTION public.pedido_web_cancelado() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.no_borrar_pedido_web() FROM PUBLIC, anon, authenticated;
