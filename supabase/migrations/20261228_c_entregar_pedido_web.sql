-- Sección "Clientes" del local: listar sus pedidos web y entregarlos con el código.

CREATE OR REPLACE FUNCTION public.listar_pedidos_web_local(p_desde date DEFAULT NULL, p_codigo text DEFAULT NULL)
RETURNS TABLE (
  codigo text, cliente_nombre text, cliente_telefono text, fecha_retiro date, total integer,
  items jsonb, estado text, estado_pedido text, entregado_at timestamptz, created_at timestamptz
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT pw.codigo, pw.cliente_nombre, pw.cliente_telefono, pw.fecha_retiro, pw.total,
         pw.items, pw.estado, o.status::text, pw.entregado_at, pw.created_at
    FROM pedidos_web pw
    LEFT JOIN orders o ON o.id = pw.order_id
   WHERE pw.local_profile_id = auth.uid()
     AND (p_codigo IS NULL OR pw.codigo = upper(trim(p_codigo)))
     AND (p_codigo IS NOT NULL OR p_desde IS NULL OR pw.fecha_retiro >= p_desde)
   ORDER BY pw.fecha_retiro, pw.created_at;
$$;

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

  UPDATE pedidos_web SET estado = 'entregado', entregado_at = v_ahora, entregado_por = auth.uid() WHERE id = v_pw.id;
  IF v_status <> 'delivered' THEN
    UPDATE orders SET status = 'delivered', progress = 100 WHERE id = v_pw.order_id;
  END IF;

  RETURN jsonb_build_object('codigo', v_pw.codigo, 'entregadoAt', v_ahora);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.listar_pedidos_web_local(date, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.listar_pedidos_web_local(date, text) TO authenticated;
REVOKE EXECUTE ON FUNCTION public.entregar_pedido_web(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.entregar_pedido_web(text) TO authenticated;
