-- Barrido de pagos pendientes: si se pierden los avisos de SumUp, cada 15 minutos
-- se pide a la puerta que vuelva a preguntar por ellos.
CREATE EXTENSION IF NOT EXISTS pg_cron;

CREATE OR REPLACE FUNCTION public.disparar_barrido_pagos_web()
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  v_url     text;
  v_secreto text;
BEGIN
  SELECT decrypted_secret INTO v_url FROM vault.decrypted_secrets WHERE name = 'pedidos_web_barrido_url';
  SELECT decrypted_secret INTO v_secreto FROM vault.decrypted_secrets WHERE name = 'pedidos_web_secreto_interno';
  IF v_url IS NULL OR v_secreto IS NULL THEN RETURN; END IF;
  -- El barrido consulta a SumUp intento por intento: se le da más que los 5 s por defecto.
  PERFORM net.http_post(
    url := v_url,
    body := '{}'::jsonb,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-secreto-interno', v_secreto),
    timeout_milliseconds := 60000);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.disparar_barrido_pagos_web() FROM PUBLIC, anon, authenticated;

SELECT cron.schedule('barrido-pagos-web', '*/15 * * * *', $$SELECT public.disparar_barrido_pagos_web()$$);
