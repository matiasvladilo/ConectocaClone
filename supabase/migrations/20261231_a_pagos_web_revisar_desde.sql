-- Un pago en 'revisar' se reintenta solo 30 minutos (la puerta mira revisar_desde);
-- el aviso a los admin dice hasta qué hora, para que sepan cuándo actuar a mano.
ALTER TABLE public.pagos_web ADD COLUMN revisar_desde timestamptz;

CREATE OR REPLACE FUNCTION public.marcar_pago_web_revisar(p_pago uuid, p_problema text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  v_pago pagos_web%ROWTYPE;
BEGIN
  UPDATE pagos_web SET estado = 'revisar', problema = p_problema, revisar_desde = now()
   WHERE id = p_pago AND estado NOT IN ('pagado', 'revisar')
   RETURNING * INTO v_pago;
  IF NOT FOUND THEN RETURN false; END IF;

  INSERT INTO notifications (user_id, business_id, title, message, type)
  SELECT pr.id, v_pago.business_id, 'Pago web sin pedido',
         v_pago.correo || ' pagó $' || replace(to_char(v_pago.total, 'FM9,999,999,999'), ',', '.')
           || ' (SumUp ' || coalesce(v_pago.checkout_id, 'sin checkout') || ') y el pedido no se pudo crear: '
           || coalesce(p_problema, 'sin detalle') || '. Se reintenta solo hasta las '
           || to_char((v_pago.revisar_desde + interval '30 minutes') AT TIME ZONE 'America/Santiago', 'HH24:MI')
           || '; si a esa hora no aparece, devuelve el pago en SumUp o crea el pedido a mano.',
         'warning'
    FROM profiles pr
   WHERE pr.business_id = v_pago.business_id AND pr.role = 'admin';
  RETURN true;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.marcar_pago_web_revisar(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.marcar_pago_web_revisar(uuid, text) TO service_role;
