-- Productos pausados ("fuera de temporada").
--
-- Hay productos que por temporada o por una decisión del negocio dejan de
-- usarse un tiempo, pero no se eliminan: conservan receta, precio, SKU e
-- historial, y vuelven más adelante. Hasta ahora no había forma de expresar
-- eso, así que seguían contando como "stock bajo" y seguían apareciendo para
-- reponer y para vender, generando ruido permanente.
--
-- No se reusa ninguna de las columnas que ya existen porque significan otra cosa:
--
--   archived_at     -> eliminado desde la app pero con pedidos asociados. No se
--                      lista en ningún lado y no se puede reactivar desde la UI.
--   unlimited_stock -> no se controla el stock, pero el producto se vende normal.
--
-- Pausado es un tercer estado: visible y reactivable en Gestión de productos,
-- pero fuera del catálogo de venta y fuera de la reposición.
--
-- Timestamp y no booleano, por consistencia con archived_at y porque deja
-- registro de desde cuándo está pausado sin costo extra.

ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS paused_at timestamptz;

COMMENT ON COLUMN public.products.paused_at IS
  'Fecha en que se pausó el producto (fuera de temporada: no se vende ni se repone, pero conserva receta, precio e historial). NULL = activo.';
