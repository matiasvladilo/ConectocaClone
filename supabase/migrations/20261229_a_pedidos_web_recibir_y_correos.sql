-- Correos al cliente: paso "Recibido" del local y registro de cada correo enviado.

ALTER TABLE public.pedidos_web
  ADD COLUMN recibido_at timestamptz,
  ADD COLUMN recibido_por uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN correo_compra_at timestamptz,
  ADD COLUMN correo_recibido_at timestamptz,
  ADD COLUMN correo_entregado_at timestamptz;

-- La lista del local suma recibido_at (cambia el tipo de retorno: hay que recrearla).
DROP FUNCTION public.listar_pedidos_web_local(date, text);
CREATE FUNCTION public.listar_pedidos_web_local(p_desde date DEFAULT NULL, p_codigo text DEFAULT NULL)
RETURNS TABLE (
  codigo text, cliente_nombre text, cliente_telefono text, fecha_retiro date, total integer,
  items jsonb, estado text, estado_pedido text, entregado_at timestamptz, created_at timestamptz,
  recibido_at timestamptz
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT pw.codigo, pw.cliente_nombre, pw.cliente_telefono, pw.fecha_retiro, pw.total,
         pw.items, pw.estado, o.status::text, pw.entregado_at, pw.created_at, pw.recibido_at
    FROM pedidos_web pw
    LEFT JOIN orders o ON o.id = pw.order_id
   WHERE pw.local_profile_id = auth.uid()
     AND (p_codigo IS NULL OR pw.codigo = upper(trim(p_codigo)))
     AND (p_codigo IS NOT NULL OR p_desde IS NULL OR pw.fecha_retiro >= p_desde)
   ORDER BY pw.fecha_retiro, pw.created_at;
$$;

-- El local marca que el pedido llegó. También deja el pedido de Conectoca como recibido.
CREATE OR REPLACE FUNCTION public.recibir_pedido_web(p_codigo text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  v_pw     pedidos_web%ROWTYPE;
  v_status order_status;
  v_ahora  timestamptz := now();
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'NO_AUTORIZADO';
  END IF;

  SELECT * INTO v_pw FROM pedidos_web
   WHERE local_profile_id = auth.uid() AND codigo = upper(trim(coalesce(p_codigo, '')))
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'CODIGO_NO_ENCONTRADO';
  END IF;
  IF v_pw.estado = 'entregado' THEN
    RAISE EXCEPTION 'YA_ENTREGADO:%', to_char(v_pw.entregado_at AT TIME ZONE 'America/Santiago', 'DD/MM HH24:MI');
  END IF;
  IF v_pw.estado = 'cancelado' THEN
    RAISE EXCEPTION 'PEDIDO_CANCELADO';
  END IF;
  IF v_pw.recibido_at IS NOT NULL THEN
    RAISE EXCEPTION 'YA_RECIBIDO';
  END IF;

  SELECT status INTO v_status FROM orders WHERE id = v_pw.order_id FOR UPDATE;
  IF v_status IS NULL OR v_status = 'cancelled' THEN
    RAISE EXCEPTION 'PEDIDO_CANCELADO';
  END IF;
  IF v_status IN ('pending', 'in_progress') THEN
    RAISE EXCEPTION 'AUN_NO_LLEGA';
  END IF;

  UPDATE pedidos_web SET recibido_at = v_ahora, recibido_por = auth.uid() WHERE id = v_pw.id;
  IF v_status <> 'delivered' THEN
    UPDATE orders SET status = 'delivered', progress = 100 WHERE id = v_pw.order_id;
  END IF;

  RETURN jsonb_build_object('id', v_pw.id, 'codigo', v_pw.codigo, 'recibidoAt', v_ahora);
END;
$$;

-- Entregar: igual que antes, pero si el local no tocó "Recibido", lo marca también.
CREATE OR REPLACE FUNCTION public.entregar_pedido_web(p_codigo text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  v_pw     pedidos_web%ROWTYPE;
  v_status order_status;
  v_ahora  timestamptz := now();
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'NO_AUTORIZADO';
  END IF;

  SELECT * INTO v_pw FROM pedidos_web
   WHERE local_profile_id = auth.uid() AND codigo = upper(trim(coalesce(p_codigo, '')))
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'CODIGO_NO_ENCONTRADO';
  END IF;
  IF v_pw.estado = 'entregado' THEN
    RAISE EXCEPTION 'YA_ENTREGADO:%', to_char(v_pw.entregado_at AT TIME ZONE 'America/Santiago', 'DD/MM HH24:MI');
  END IF;
  IF v_pw.estado = 'cancelado' THEN
    RAISE EXCEPTION 'PEDIDO_CANCELADO';
  END IF;

  SELECT status INTO v_status FROM orders WHERE id = v_pw.order_id FOR UPDATE;
  IF v_status IS NULL OR v_status = 'cancelled' THEN
    RAISE EXCEPTION 'PEDIDO_CANCELADO';
  END IF;
  IF v_status IN ('pending', 'in_progress') THEN
    RAISE EXCEPTION 'AUN_NO_LLEGA';
  END IF;

  UPDATE pedidos_web
     SET estado = 'entregado', entregado_at = v_ahora, entregado_por = auth.uid(),
         recibido_at = coalesce(recibido_at, v_ahora),
         recibido_por = CASE WHEN recibido_at IS NULL THEN auth.uid() ELSE recibido_por END
   WHERE id = v_pw.id;
  IF v_status <> 'delivered' THEN
    UPDATE orders SET status = 'delivered', progress = 100 WHERE id = v_pw.order_id;
  END IF;

  RETURN jsonb_build_object('id', v_pw.id, 'codigo', v_pw.codigo, 'entregadoAt', v_ahora);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.listar_pedidos_web_local(date, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.listar_pedidos_web_local(date, text) TO authenticated;
REVOKE EXECUTE ON FUNCTION public.recibir_pedido_web(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.recibir_pedido_web(text) TO authenticated;
REVOKE EXECUTE ON FUNCTION public.entregar_pedido_web(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.entregar_pedido_web(text) TO authenticated;
