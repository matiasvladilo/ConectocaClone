-- Borrar la cuenta de un local (auth.users → profiles en cascada) fallaba si el
-- local tenía pedidos web. El registro de lo que pagó el cliente se conserva,
-- solo sin la referencia a la cuenta borrada.

ALTER TABLE public.pedidos_web ALTER COLUMN local_profile_id DROP NOT NULL;

ALTER TABLE public.pedidos_web
  DROP CONSTRAINT IF EXISTS pedidos_web_local_profile_id_fkey,
  ADD CONSTRAINT pedidos_web_local_profile_id_fkey
    FOREIGN KEY (local_profile_id) REFERENCES public.profiles(id) ON DELETE SET NULL;

ALTER TABLE public.pedidos_web
  DROP CONSTRAINT IF EXISTS pedidos_web_entregado_por_fkey,
  ADD CONSTRAINT pedidos_web_entregado_por_fkey
    FOREIGN KEY (entregado_por) REFERENCES public.profiles(id) ON DELETE SET NULL;
