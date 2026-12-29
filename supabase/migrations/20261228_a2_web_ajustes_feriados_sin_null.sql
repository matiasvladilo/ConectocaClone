-- Un NULL dentro de web_ajustes.feriados hacía que fechas_disponibles_web no
-- avanzara nunca (fecha = ANY(...) da NULL) hasta el statement timeout.
ALTER TABLE public.web_ajustes DROP CONSTRAINT IF EXISTS web_ajustes_feriados_sin_null;
ALTER TABLE public.web_ajustes ADD CONSTRAINT web_ajustes_feriados_sin_null
  CHECK (array_position(feriados, NULL) IS NULL);
