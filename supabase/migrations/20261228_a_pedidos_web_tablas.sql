-- Pedidos web de empanadas (LaOcaWeb, etapa 2).
-- Spec: LaOcaWeb/docs/specs/2026-12-28-backend-etapa2-design.md
--
-- La web nunca toca estas tablas: entra por la Edge Function pedidos-web, que
-- usa service role. Desde Conectoca: el admin configura productos, locales y
-- ajustes; el local solo lee su propia fila de web_locales y sus pedidos web.

CREATE TABLE IF NOT EXISTS public.web_productos (
  product_id     uuid PRIMARY KEY REFERENCES public.products(id) ON DELETE CASCADE,
  business_id    uuid NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  nombre_publico text NOT NULL CHECK (length(trim(nombre_publico)) > 0),
  precio_publico integer NOT NULL CHECK (precio_publico > 0),
  marca          text NOT NULL DEFAULT '',
  dibujo         text NOT NULL CHECK (dibujo ~ '^[a-z0-9-]+$'),
  orden          integer NOT NULL DEFAULT 0,
  activo         boolean NOT NULL DEFAULT true,
  updated_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS web_productos_business_idx ON public.web_productos (business_id);

CREATE TABLE IF NOT EXISTS public.web_locales (
  profile_id     uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  business_id    uuid NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  nombre_publico text NOT NULL CHECK (length(trim(nombre_publico)) > 0),
  direccion      text NOT NULL DEFAULT '',
  horario        text NOT NULL DEFAULT '',
  acepta_pedidos boolean NOT NULL DEFAULT false,
  orden          integer NOT NULL DEFAULT 0,
  updated_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS web_locales_business_idx ON public.web_locales (business_id);

CREATE TABLE IF NOT EXISTS public.web_ajustes (
  business_id  uuid PRIMARY KEY REFERENCES public.businesses(id) ON DELETE CASCADE,
  hora_corte   text NOT NULL DEFAULT '18:00' CHECK (hora_corte ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  dias_maximos integer NOT NULL DEFAULT 14 CHECK (dias_maximos BETWEEN 1 AND 60),
  zona_horaria text NOT NULL DEFAULT 'America/Santiago',
  feriados     date[] NOT NULL DEFAULT '{}',
  updated_at   timestamptz NOT NULL DEFAULT now()
);

-- order_id queda en NULL si alguien borra el pedido de Conectoca: el registro
-- de lo que pagó el cliente no debe desaparecer con él.
CREATE TABLE IF NOT EXISTS public.pedidos_web (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id      uuid NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  order_id         uuid UNIQUE REFERENCES public.orders(id) ON DELETE SET NULL,
  local_profile_id uuid NOT NULL REFERENCES public.profiles(id),
  codigo           text NOT NULL CHECK (codigo ~ '^OCA-[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{4}$'),
  cliente_nombre   text NOT NULL,
  cliente_correo   text NOT NULL,
  cliente_telefono text NOT NULL,
  fecha_retiro     date NOT NULL,
  total            integer NOT NULL CHECK (total > 0),
  items            jsonb NOT NULL,
  estado           text NOT NULL DEFAULT 'pagado' CHECK (estado IN ('pagado', 'entregado', 'cancelado')),
  pago_ref         text NOT NULL,
  entregado_at     timestamptz,
  entregado_por    uuid REFERENCES public.profiles(id),
  created_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (business_id, codigo)
);
CREATE INDEX IF NOT EXISTS pedidos_web_local_fecha_idx ON public.pedidos_web (local_profile_id, fecha_retiro);

CREATE OR REPLACE FUNCTION public.web_tocar_updated_at()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS web_productos_updated_at ON public.web_productos;
CREATE TRIGGER web_productos_updated_at BEFORE UPDATE ON public.web_productos FOR EACH ROW EXECUTE FUNCTION public.web_tocar_updated_at();
DROP TRIGGER IF EXISTS web_locales_updated_at ON public.web_locales;
CREATE TRIGGER web_locales_updated_at BEFORE UPDATE ON public.web_locales FOR EACH ROW EXECUTE FUNCTION public.web_tocar_updated_at();
DROP TRIGGER IF EXISTS web_ajustes_updated_at ON public.web_ajustes;
CREATE TRIGGER web_ajustes_updated_at BEFORE UPDATE ON public.web_ajustes FOR EACH ROW EXECUTE FUNCTION public.web_tocar_updated_at();

-- Helpers para las políticas (security definer: no dependen del RLS de profiles/products).
CREATE OR REPLACE FUNCTION public.es_local_del_negocio(p_profile uuid, p_business uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT EXISTS (SELECT 1 FROM profiles WHERE id = p_profile AND business_id = p_business AND role = 'local');
$$;

CREATE OR REPLACE FUNCTION public.es_producto_del_negocio(p_product uuid, p_business uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT EXISTS (SELECT 1 FROM products WHERE id = p_product AND business_id = p_business);
$$;

ALTER TABLE public.web_productos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.web_locales   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.web_ajustes   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pedidos_web   ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.web_productos, public.web_locales, public.web_ajustes, public.pedidos_web FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.web_productos, public.web_locales, public.web_ajustes TO authenticated;
GRANT SELECT ON public.pedidos_web TO authenticated;

DROP POLICY IF EXISTS web_productos_admin ON public.web_productos;
CREATE POLICY web_productos_admin ON public.web_productos FOR ALL
  USING (public.es_admin_del_negocio(business_id))
  WITH CHECK (public.es_admin_del_negocio(business_id) AND public.es_producto_del_negocio(product_id, business_id));

DROP POLICY IF EXISTS web_locales_admin ON public.web_locales;
CREATE POLICY web_locales_admin ON public.web_locales FOR ALL
  USING (public.es_admin_del_negocio(business_id))
  WITH CHECK (public.es_admin_del_negocio(business_id) AND public.es_local_del_negocio(profile_id, business_id));

DROP POLICY IF EXISTS web_locales_propio ON public.web_locales;
CREATE POLICY web_locales_propio ON public.web_locales FOR SELECT
  USING (profile_id = auth.uid());

DROP POLICY IF EXISTS web_ajustes_admin ON public.web_ajustes;
CREATE POLICY web_ajustes_admin ON public.web_ajustes FOR ALL
  USING (public.es_admin_del_negocio(business_id))
  WITH CHECK (public.es_admin_del_negocio(business_id));

DROP POLICY IF EXISTS pedidos_web_select ON public.pedidos_web;
CREATE POLICY pedidos_web_select ON public.pedidos_web FOR SELECT
  USING (local_profile_id = auth.uid() OR public.es_admin_del_negocio(business_id));

-- Fechas en que se puede retirar, calculadas al momento p_ahora.
-- Misma regla que LaOcaWeb/src/pedido/fechas.ts: antes de la hora de corte el
-- primer día es mañana; desde la hora de corte, pasado mañana; se saltan los
-- feriados y se devuelven dias_maximos fechas.
CREATE OR REPLACE FUNCTION public.fechas_disponibles_web(p_business uuid, p_ahora timestamptz DEFAULT now())
RETURNS date[] LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  a        web_ajustes%ROWTYPE;
  v_local  timestamp;
  v_min    integer;
  v_corte  integer;
  v_fecha  date;
  v_fechas date[] := ARRAY[]::date[];
BEGIN
  SELECT * INTO a FROM web_ajustes WHERE business_id = p_business;
  IF NOT FOUND THEN
    RETURN v_fechas;
  END IF;
  v_local := p_ahora AT TIME ZONE a.zona_horaria;
  v_min   := extract(hour FROM v_local)::integer * 60 + extract(minute FROM v_local)::integer;
  v_corte := split_part(a.hora_corte, ':', 1)::integer * 60 + split_part(a.hora_corte, ':', 2)::integer;
  v_fecha := v_local::date + CASE WHEN v_min >= v_corte THEN 2 ELSE 1 END;
  WHILE coalesce(array_length(v_fechas, 1), 0) < a.dias_maximos LOOP
    IF NOT (v_fecha = ANY (a.feriados)) THEN
      v_fechas := v_fechas || v_fecha;
    END IF;
    v_fecha := v_fecha + 1;
  END LOOP;
  RETURN v_fechas;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.fechas_disponibles_web(uuid, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fechas_disponibles_web(uuid, timestamptz) TO service_role;
REVOKE EXECUTE ON FUNCTION public.es_local_del_negocio(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.es_local_del_negocio(uuid, uuid) TO authenticated;
REVOKE EXECUTE ON FUNCTION public.es_producto_del_negocio(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.es_producto_del_negocio(uuid, uuid) TO authenticated;
