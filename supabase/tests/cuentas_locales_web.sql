-- Prueba autorrevertida: correr con execute_sql. Éxito = error 'PRUEBAS_OK'.
DO $$
DECLARE
  b1 uuid := gen_random_uuid(); b2 uuid := gen_random_uuid();
  adm uuid := gen_random_uuid(); loc uuid := gen_random_uuid(); loc2 uuid := gen_random_uuid(); otro uuid := gen_random_uuid();
  n int; nombres text;
BEGIN
  INSERT INTO businesses (id, name) VALUES (b1, 'Prueba A'), (b2, 'Prueba B');
  INSERT INTO auth.users (id, email) VALUES (adm, adm || '@x.test'), (loc, loc || '@x.test'), (loc2, loc2 || '@x.test'), (otro, otro || '@x.test');
  INSERT INTO profiles (id, name, email, role, business_id) VALUES
    (adm, 'Admin A', adm || '@x.test', 'admin', b1),
    (loc, 'Local Z', loc || '@x.test', 'local', b1),
    (loc2, 'Local B', loc2 || '@x.test', 'local', b2),
    (otro, 'Admin B', otro || '@x.test', 'admin', b2);

  -- Admin de A: ve solo las cuentas de local de A (no el admin, no las de B).
  PERFORM set_config('request.jwt.claim.sub', adm::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  SELECT count(*), string_agg(name, ',') INTO n, nombres FROM cuentas_locales_web(b1);
  IF n <> 1 OR nombres <> 'Local Z' THEN RAISE EXCEPTION 'L1 admin ve sus locales: % %', n, nombres; END IF;
  SELECT count(*) INTO n FROM cuentas_locales_web(b2);
  IF n <> 0 THEN RAISE EXCEPTION 'L2 admin de A no ve locales de B: %', n; END IF;
  -- Sin la función, profiles sigue sin dejar leer otros perfiles.
  SELECT count(*) INTO n FROM profiles WHERE business_id = b1;
  IF n <> 1 THEN RAISE EXCEPTION 'L3 profiles sigue mostrando solo el propio: %', n; END IF;
  EXECUTE 'RESET ROLE';

  -- Un local no ve la lista.
  PERFORM set_config('request.jwt.claim.sub', loc::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  SELECT count(*) INTO n FROM cuentas_locales_web(b1);
  IF n <> 0 THEN RAISE EXCEPTION 'L4 un local no ve la lista: %', n; END IF;
  EXECUTE 'RESET ROLE';

  -- anon no puede ejecutarla.
  BEGIN
    EXECUTE 'SET LOCAL ROLE anon';
    PERFORM * FROM cuentas_locales_web(b1);
    RAISE EXCEPTION 'L5 anon no debe poder ejecutarla';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  EXECUTE 'RESET ROLE';

  RAISE EXCEPTION 'PRUEBAS_OK';
END $$;
