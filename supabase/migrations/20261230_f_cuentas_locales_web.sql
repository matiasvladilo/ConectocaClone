-- "Pedidos web" (pantalla del admin) arma la lista de locales con las cuentas de
-- local del negocio, pero profiles solo deja leer el perfil propio: al admin le
-- salía vacía. Esta función devuelve solo id y nombre de las cuentas de local, y
-- solo a un admin de ese negocio.
CREATE OR REPLACE FUNCTION public.cuentas_locales_web(p_business uuid)
RETURNS TABLE (id uuid, name text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT p.id, p.name::text
  FROM profiles p
  WHERE p.business_id = p_business
    AND p.role = 'local'
    AND es_admin_del_negocio(p_business)
  ORDER BY p.name;
$$;

REVOKE ALL ON FUNCTION public.cuentas_locales_web(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cuentas_locales_web(uuid) TO authenticated;
