-- create_order_with_stock ya no sobrescribe pedidos existentes.
--
-- Hueco que cierra: la función (SECURITY DEFINER, ejecutable por authenticated)
-- llama a create_order_kv, que hace INSERT ... ON CONFLICT (id) DO UPDATE del
-- estado, total y notas y borra/reinserta las líneas. Nunca revisaba si el
-- order_id ya existía ni de quién era. Cualquier usuario con sesión (por
-- ejemplo una cuenta de local) que conociera el UUID de un pedido podía
-- sobrescribirlo o cancelarlo, incluso de otro negocio. Con un pedido web eso
-- además saltaba la regla "solo el admin cancela un pedido web" y disparaba el
-- correo de cancelación al cliente.
--
-- Ningún camino legítimo reenvía el mismo id: la app genera un UUID nuevo en
-- cada ordersAPI.create (src/utils/api.tsx), no hay cola offline de pedidos, y
-- _registrar_pedido_web usa gen_random_uuid(). Igual, un reenvío del MISMO
-- usuario y negocio con un id suyo se acepta sin hacer nada (idempotente), por
-- si algún día hay reintentos tras una respuesta perdida.
--
-- Único cambio respecto de 20261103_b (que es lo que hay hoy en producción):
-- el bloque marcado "20261229_b". create_order_kv no se toca: solo la pueden
-- ejecutar postgres y service_role. Los grants quedan idénticos.

CREATE OR REPLACE FUNCTION public.create_order_with_stock(order_id text, new_data jsonb)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  item jsonb;
  prod record;
  qty  numeric;
  pid  uuid;
  v_order_id uuid := order_id::uuid;
  v_consumo record;
  v_consumos public.consumo_lote[] := ARRAY[]::public.consumo_lote[];
  v_item_id uuid;
  v_product_id uuid;
  v_business_id uuid;
  v_datos jsonb;
  v_existente record;
BEGIN
  -- ── Autorización ───────────────────────────────────────────────────────────
  -- Sin sesión, auth.uid() es NULL y no hay perfil: se rechaza. Esto es lo que
  -- vuelve inofensiva una llamada anónima incluso si el GRANT se reinstaurara
  -- por error en algún entorno.
  SELECT business_id INTO v_business_id FROM profiles WHERE id = auth.uid();

  IF v_business_id IS NULL THEN
    RAISE EXCEPTION 'NO_AUTORIZADO';
  END IF;

  -- ── El id del pedido no puede ser uno que ya existe (20261229_b) ───────────
  -- create_order_kv hace INSERT ... ON CONFLICT (id) DO UPDATE: con el UUID de
  -- un pedido existente, esta función lo SOBRESCRIBÍA (estado, total, notas,
  -- líneas), fuera de quien fuera y del negocio que fuera. Ahora:
  --   · si el pedido es del mismo usuario y negocio → se devuelve sin tocar nada
  --     (reenvío idempotente: no se vuelve a descontar stock ni se cambia nada);
  --   · si es de otro usuario o de otro negocio → NO_AUTORIZADO.
  -- Editar o cancelar un pedido va por update_order_with_stock, que tiene su
  -- propia autorización. El candado serializa dos llamadas simultáneas con el
  -- mismo id: la segunda espera a que la primera termine y ve el pedido creado.
  PERFORM pg_advisory_xact_lock(hashtextextended('create_order_with_stock:' || v_order_id::text, 0));

  SELECT o.user_id, o.business_id INTO v_existente FROM orders o WHERE o.id = v_order_id;
  IF FOUND THEN
    IF v_existente.user_id = auth.uid() AND v_existente.business_id = v_business_id THEN
      RETURN;
    END IF;
    RAISE EXCEPTION 'NO_AUTORIZADO';
  END IF;

  -- El negocio y el usuario del pedido se DERIVAN de la sesión y se reescriben
  -- sobre el payload. No se compara contra lo que mandó el cliente: se ignora.
  -- Comparar obligaría al frontend a adivinar bien y dejaría la puerta
  -- entreabierta; sobrescribir no.
  v_datos := new_data
    || jsonb_build_object(
         'businessId', v_business_id::text,
         'userId', auth.uid()::text
       );

  -- Ningún producto del pedido puede ser de otro negocio. Se valida ANTES de
  -- descontar nada: un pedido que mezcla productos de dos negocios no se arregla
  -- a medias.
  IF EXISTS (
    SELECT 1
    FROM jsonb_array_elements(COALESCE(v_datos->'products', '[]'::jsonb)) AS t(value)
    JOIN products p ON p.id = (t.value->>'productId')::uuid
    WHERE (t.value->>'productId') IS NOT NULL
      AND (t.value->>'productId') <> ''
      AND (t.value->>'productId') <> 'null'
      AND p.business_id IS DISTINCT FROM v_business_id
  ) THEN
    RAISE EXCEPTION 'NO_AUTORIZADO';
  END IF;

  -- 1. Descuento atómico de stock (solo productos con stock controlado)
  FOR item IN
    SELECT value FROM jsonb_array_elements(COALESCE(v_datos->'products', '[]'::jsonb)) AS t(value)
  LOOP
    IF (item->>'productId') IS NULL
       OR (item->>'productId') = ''
       OR (item->>'productId') = 'null' THEN
      CONTINUE;
    END IF;

    pid := (item->>'productId')::uuid;
    qty := GREATEST(COALESCE((item->>'quantity')::numeric, 0), 0);

    -- El filtro por business_id acá es redundante con la validación de arriba,
    -- y está igual: es la línea que hace que el descuento no pueda salirse del
    -- negocio ni aunque alguien agregue después otro camino de entrada.
    SELECT id, name, stock, unlimited_stock, track_stock, business_id
      INTO prod
      FROM products
      WHERE id = pid AND business_id = v_business_id
      FOR UPDATE;

    IF NOT FOUND THEN
      CONTINUE;
    END IF;

    IF prod.unlimited_stock OR NOT prod.track_stock OR prod.stock = -1 THEN
      CONTINUE;
    END IF;

    IF prod.stock < qty THEN
      RAISE EXCEPTION 'STOCK_INSUFICIENTE:%', prod.name;
    END IF;

    UPDATE products SET stock = stock - qty WHERE id = pid;

    IF qty > 0 THEN
      INSERT INTO public.stock_events (
        business_id, product_id, product_name, type, quantity, stock_after, order_id, created_by
      ) VALUES (
        prod.business_id, pid, prod.name, 'despacho', qty, prod.stock - qty, v_order_id, auth.uid()
      );

      -- Costeo por lotes: solo para productos de Distribuidora sin receta
      -- (y, desde 20261004_e2, sin allow_decimal). Se consume ACÁ, en la
      -- misma transacción y bajo el mismo FOR UPDATE que ya protege el
      -- descuento de stock de arriba.
      IF public.producto_usa_lotes(pid) THEN
        FOR v_consumo IN SELECT * FROM public.consumir_lotes_fifo(pid, qty::integer)
        LOOP
          v_consumos := v_consumos || ROW(pid, v_consumo.lot_id, v_consumo.cantidad, v_consumo.costo_unitario)::public.consumo_lote;
        END LOOP;
      END IF;
    END IF;
  END LOOP;

  -- 2. Crear el pedido reutilizando la función existente (misma transacción).
  --    Se le pasa v_datos, no new_data: es la versión con businessId y userId
  --    derivados de la sesión.
  PERFORM create_order_kv(order_id, v_datos);

  -- 3. Repartir el consumo de lotes sobre los order_items recién creados.
  --    Tiene que ir DESPUÉS de create_order_kv: hasta acá no existían las
  --    filas de order_items a las que referenciar.
  IF array_length(v_consumos, 1) IS NOT NULL THEN
    FOR v_product_id IN
      SELECT DISTINCT (c).product_id FROM unnest(v_consumos) AS c
    LOOP
      SELECT id INTO v_item_id
      FROM order_items
      WHERE order_items.order_id = v_order_id AND order_items.product_id = v_product_id;

      IF v_item_id IS NOT NULL THEN
        INSERT INTO order_item_lots (order_item_id, lot_id, cantidad, costo_unitario)
        SELECT v_item_id, (c).lot_id, (c).cantidad, (c).costo_unitario
        FROM unnest(v_consumos) AS c
        WHERE (c).product_id = v_product_id;

        -- order_items.price pasa a ser el promedio ponderado exacto de los
        -- lotes consumidos para esa línea: price × quantity sigue dando el
        -- total correcto aunque la línea haya cruzado dos costos distintos.
        UPDATE order_items
          SET price = (
            SELECT SUM((c).cantidad * (c).costo_unitario) / SUM((c).cantidad)
            FROM unnest(v_consumos) AS c
            WHERE (c).product_id = v_product_id
          )
          WHERE id = v_item_id;
      END IF;
    END LOOP;
  END IF;

  -- 4. Sincronizar orders.total con el costo real de las líneas.
  --    Incondicional: para pedidos sin ninguna línea de lotes, esto
  --    reconstruye el mismo total que ya mandó el cliente (no-op en los
  --    valores); para pedidos que cruzaron lotes, corrige el total al valor
  --    exacto en vez de dejar el que el cliente calculó con el precio de
  --    catálogo previo al despacho.
  --
  --    Nota de seguridad: esto es también lo que vuelve irrelevante el `total`
  --    que manda el cliente. No hace falta validarlo porque se descarta.
  UPDATE orders SET total = (
    SELECT COALESCE(SUM(price * quantity), 0) FROM order_items WHERE order_items.order_id = v_order_id
  ) WHERE orders.id = v_order_id;
END;
$function$;

-- Se repiten los grants porque CREATE OR REPLACE no los altera, pero dejarlos
-- explícitos acá hace que esta migración sea autocontenida si se aplica sola.
REVOKE EXECUTE ON FUNCTION public.create_order_with_stock(text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_order_with_stock(text, jsonb) TO authenticated, service_role;
