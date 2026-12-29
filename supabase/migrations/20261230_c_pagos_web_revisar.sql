-- Un pago que SumUp aprobó pero no se pudo convertir en pedido (o con monto distinto)
-- queda en 'revisar' y avisa a los admin del negocio.
ALTER TABLE public.pagos_web DROP CONSTRAINT pagos_web_estado_check;
ALTER TABLE public.pagos_web ADD CONSTRAINT pagos_web_estado_check
  CHECK (estado IN ('pendiente', 'pagado', 'fallido', 'vencido', 'revisar'));
ALTER TABLE public.pagos_web ADD COLUMN problema text;

-- true solo la primera vez: así el aviso sale una sola vez.
CREATE OR REPLACE FUNCTION public.marcar_pago_web_revisar(p_pago uuid, p_problema text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  v_pago pagos_web%ROWTYPE;
BEGIN
  UPDATE pagos_web SET estado = 'revisar', problema = p_problema
   WHERE id = p_pago AND estado NOT IN ('pagado', 'revisar')
   RETURNING * INTO v_pago;
  IF NOT FOUND THEN RETURN false; END IF;

  INSERT INTO notifications (user_id, business_id, title, message, type)
  SELECT pr.id, v_pago.business_id, 'Pago web sin pedido',
         v_pago.correo || ' pagó $' || replace(to_char(v_pago.total, 'FM9,999,999,999'), ',', '.')
           || ' (SumUp ' || coalesce(v_pago.checkout_id, 'sin checkout') || ') y el pedido no se pudo crear: '
           || coalesce(p_problema, 'sin detalle') || '. Revísalo y devuelve o crea el pedido.',
         'warning'
    FROM profiles pr
   WHERE pr.business_id = v_pago.business_id AND pr.role = 'admin';
  RETURN true;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.marcar_pago_web_revisar(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.marcar_pago_web_revisar(uuid, text) TO service_role;
