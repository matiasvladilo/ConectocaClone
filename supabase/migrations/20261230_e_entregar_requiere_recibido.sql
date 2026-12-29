-- Entregar un pedido web exige que el local haya marcado "Recibido" antes.
-- Si se podía saltar, nadie lo marcaba y el cliente nunca recibía el aviso de
-- que ya podía retirar (decisión del dueño, 30-12-2026).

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
  IF v_pw.recibido_at IS NULL THEN
    RAISE EXCEPTION 'NO_RECIBIDO';
  END IF;

  UPDATE pedidos_web
     SET estado = 'entregado', entregado_at = v_ahora, entregado_por = auth.uid()
   WHERE id = v_pw.id;
  IF v_status <> 'delivered' THEN
    UPDATE orders SET status = 'delivered', progress = 100 WHERE id = v_pw.order_id;
  END IF;

  RETURN jsonb_build_object('id', v_pw.id, 'codigo', v_pw.codigo, 'entregadoAt', v_ahora);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.entregar_pedido_web(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.entregar_pedido_web(text) TO authenticated;
