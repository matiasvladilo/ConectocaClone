# Impresión térmica, edición revestida, segmento persistente y tarjetas limpias

> **Para quien ejecute esto:** usar `superpowers:subagent-driven-development` o
> `superpowers:executing-plans` para ir tarea por tarea. Los pasos usan
> checkbox (`- [ ]`).

**Objetivo:** cuatro cambios sobre la interfaz nueva: un botón para imprimir la
guía térmica desde la lista de pedidos, revestir el diálogo de edición, arreglar
que el segmento vuelva a «Hoy», y sacar las unidades de las tarjetas.

**Diseño:** `docs/superpowers/specs/2026-11-30-impresion-termica-y-edicion-design.md`

**Arquitectura:** nada de infraestructura nueva. El botón de impresión reutiliza
la cola que `ImpresionAutomatica` ya consume; el bug del segmento se arregla
subiendo estado a `App`; el revestimiento del diálogo cambia solo presentación.

**Stack:** React 19 + TypeScript + Vite. Estilos inline con tokens `IOS` locales
(Tailwind está precompilado).

---

## Restricción que define cómo se verifica este plan

**No hay forma de hacer TDD acá.** El proyecto no tiene infraestructura para
probar componentes: ni `vitest`, ni `jest`, ni `jsdom`, ni `@testing-library`.
Los 450 tests corren con `node --test` sobre lógica pura (`src/utils/*.test.ts`,
reclamos y Edge Functions) y no renderizan React.

Los cuatro cambios son UI y cableado de props. Escribir tests que fallen primero
exigiría montar toda esa infraestructura, que nadie pidió.

**Entonces cada tarea se verifica así, y hay que correrlo de verdad, no asumirlo:**

```bash
npm test                 # regresión: tiene que seguir en 450/450
npx tsc --noEmit 2>&1 | grep -c "error TS"   # tiene que dar 88, nunca más
npm run build            # tiene que salir con exit 0
```

El `88` no es decoración: ese número se bajó desde 190 en el commit `c3d7f8cc`.
Si una tarea lo sube, dejó código muerto o rompió un tipo.

Además, cada tarea tiene una **comprobación visual** concreta, descrita en sus
pasos. Lo que ninguna tarea puede verificar desde acá queda listado al final.

## Restricciones globales

| Restricción | Detalle |
|---|---|
| Tailwind está precompilado | Una clase que no exista en `src/index.css` **falla en silencio**: no da error, simplemente no aplica estilo. Para cualquier cosa que no esté ya en el archivo, usar estilos inline o un bloque `<style>` con media query. Nunca asumir que `lg:`, `xl:` o una variante nueva funciona. |
| No tocar la lógica de precios | `EditOrderDialog` calcula precio real por lotes FIFO (`previewLotPriceEdicion`). La tarea 4 es **solo presentación**. |
| Tokens `IOS` por archivo | El patrón del repo es declarar un `const IOS = {...}` local en cada componente (hay 10+). Seguirlo, no crear un módulo compartido. |
| Commits en español | Imperativo, estilo conventional commits, como el resto del historial. |
| Rama | `feat/impresion-termica-y-edicion`. No commitear en `main`: despliega a producción automáticamente. |

---

## Estructura de archivos

| Archivo | Qué cambia | Tareas |
|---|---|---|
| `src/App.tsx` | Estado del segmento + prop de impresión | 1, 3 |
| `src/components/HomeScreen.tsx` | Props del segmento, botón de imprimir, sacar unidades | 1, 2, 3 |
| `src/components/OrderHistory.tsx` | Sacar unidades | 2 |
| `src/components/EditOrderDialog.tsx` | Revestimiento visual | 4 |

Las tareas 1, 2 y 3 tocan `HomeScreen.tsx`: hacerlas **en orden** para evitar
conflictos al editar.

---

## Tarea 1: el segmento deja de perderse al abrir un pedido

Arregla el bug: estando en «Próximos», abrir un pedido y volver deja la pantalla
en «Hoy» y el pedido parece perdido.

**Causa:** `App.tsx:1702` renderiza `{currentScreen === "home" && ...}`, así que
al navegar React **desmonta** `HomeScreen` y destruye su estado local, donde vive
`segmento` (`HomeScreen.tsx:87`).

**Archivos:**
- Modificar: `src/App.tsx` (estado nuevo cerca de la línea 258; props en la 1703)
- Modificar: `src/components/HomeScreen.tsx` (tipo, props, líneas 87 y 181-187)

**Interfaces que produce:**
- `export type SegmentoInicio = 'hoy' | 'proximos' | 'anteriores'` en `HomeScreen.tsx`
- `HomeScreenProps.segmento: SegmentoInicio` (requerida)
- `HomeScreenProps.onSegmentoChange: (s: SegmentoInicio) => void` (requerida)

`HomeScreen` se usa en un solo lugar (`App.tsx:1703`), así que las props pueden
ser requeridas sin romper nada.

- [ ] **Paso 1: exportar el tipo del segmento**

En `src/components/HomeScreen.tsx`, arriba de `interface HomeScreenProps`:

```tsx
/** Segmentos de "Mis Pedidos". Vive acá porque lo usan App y esta pantalla. */
export type SegmentoInicio = 'hoy' | 'proximos' | 'anteriores';
```

- [ ] **Paso 2: agregar las props a la interfaz**

En `interface HomeScreenProps`, después de `onPageChange`:

```tsx
  // El segmento visible vive en App, no acá: esta pantalla se desmonta al
  // abrir un pedido (App.tsx renderiza por condición), y con el estado local
  // se perdía la selección y el pedido "desaparecía" al volver.
  segmento: SegmentoInicio;
  onSegmentoChange: (s: SegmentoInicio) => void;
```

- [ ] **Paso 3: sacar el estado local y usar las props**

Borrar la línea 87:

```tsx
const [segmento, setSegmento] = React.useState<'hoy' | 'proximos' | 'anteriores'>('hoy');
```

Agregar `segmento` y `onSegmentoChange` a la desestructuración de props de la
función `HomeScreen` (donde ya están `pagination`, `onPageChange`, etc.).

Cambiar `cambiarSegmento` (líneas ~181-187) para que use la prop:

```tsx
  // Hoy y Próximos salen de la página 1 (la API ordena por fecha de creación,
  // así que lo reciente está ahí); la paginación solo tiene sentido en Anteriores.
  const cambiarSegmento = (nuevo: SegmentoInicio) => {
    onSegmentoChange(nuevo);
    if (nuevo !== 'anteriores' && pagination && pagination.page !== 1 && onPageChange) {
      onPageChange(1);
    }
  };
```

Reemplazar también el tipo inline en la firma: antes decía
`(nuevo: 'hoy' | 'proximos' | 'anteriores')`.

- [ ] **Paso 4: crear el estado en App**

En `src/App.tsx`, junto a `colaImpresion` (línea ~258):

```tsx
  // Segmento visible de "Mis Pedidos". Vive acá y no en HomeScreen porque esa
  // pantalla se desmonta al abrir un pedido: con estado local, al volver
  // aparecía en "Hoy" y un pedido de "Próximos" parecía haberse perdido.
  const [segmentoInicio, setSegmentoInicio] = useState<SegmentoInicio>('hoy');
```

Cambiar la línea 4 de `App.tsx`, que hoy dice
`import { HomeScreen } from "./components/HomeScreen";`, por:

```tsx
import { HomeScreen, type SegmentoInicio } from "./components/HomeScreen";
```

- [ ] **Paso 5: pasar las props**

En `App.tsx:1703`, dentro de `<HomeScreen ... />`:

```tsx
          segmento={segmentoInicio}
          onSegmentoChange={setSegmentoInicio}
```

- [ ] **Paso 6: verificar**

```bash
npm test
npx tsc --noEmit 2>&1 | grep -c "error TS"
npm run build
```

Esperado: 450/450, `88`, exit 0.

Si `tsc` da **más** de 88, lo más probable es que falte pasar alguna de las dos
props nuevas, o que quedó una referencia a `setSegmento`.

- [ ] **Paso 7: comprobación visual**

Levantar el preview de producción (no el dev: con 4263 módulos sin
code-splitting puede quedarse en blanco y confunde):

```bash
npm run build && npx vite preview --port 4173 --strictPort
```

Entrar, ir a «Próximos», abrir un pedido, volver con atrás. **Tiene que seguir
en «Próximos» y el pedido tiene que estar ahí.** Repetir con «Anteriores».

- [ ] **Paso 8: commit**

```bash
git add src/App.tsx src/components/HomeScreen.tsx
git commit -m "fix(inicio): no perder el segmento al abrir y cerrar un pedido

HomeScreen se desmonta al navegar (App renderiza por condición), así que
el segmento, que era estado local, se destruía: al volver de un pedido la
pantalla aparecía en Hoy y un pedido de Próximos parecía perdido.

El segmento pasa a vivir en App, igual que la paginación."
```

---

## Tarea 2: sacar las unidades de las tarjetas

**Archivos:**
- Modificar: `src/components/HomeScreen.tsx` (líneas 80-82 y 592-603)
- Modificar: `src/components/OrderHistory.tsx` (línea 782)

- [ ] **Paso 1: sacar el dato de la tarjeta del inicio**

En `src/components/HomeScreen.tsx`, borrar este bloque entero (líneas ~599-603),
que es el primer hijo del `<span>` de metadatos:

```tsx
                                    <span className="flex items-center gap-1" style={{ flexShrink: 0 }}>
                                      <Package className="w-3.5 h-3.5" />
                                      {formatearCantidad(order.quantity)} unid.
                                    </span>
```

El siguiente hijo (el del ícono `Clock`) pasa a ser el primero. No tocar nada
más del `<span>` contenedor.

- [ ] **Paso 2: borrar el helper que queda huérfano**

`formatearCantidad` se usaba **solo ahí**. Borrar las líneas 78-82:

```tsx
// Cantidad total del pedido: hasta 2 decimales y con coma ("2,5"), para que
// los productos que se piden en decimales no muestren errores de redondeo.
const formatearCantidad = (n: number) =>
  new Intl.NumberFormat('es-CL', { maximumFractionDigits: 2 }).format(n || 0);
```

**No borrar el import de `Package`:** se sigue usando en el estado vacío
(«No tienes pedidos aún», línea ~481).

- [ ] **Paso 3: recortar el comentario que quedó obsoleto**

El comentario de las líneas ~592-596 explica la fila de metadatos y cita el bug
de decimales, que ya no existe. Reemplazarlo por:

```tsx
                                {/* Metadatos en dos líneas fijas en vez de una fila que se
                                    partía en cualquier lado: con varias categorías el badge
                                    ocupaba un renglón entero y los "•" quedaban colgando al
                                    final de línea. */}
```

- [ ] **Paso 4: sacar el dato de la tarjeta del historial**

En `src/components/OrderHistory.tsx`, borrar la línea 782 completa:

```tsx
                    <span style={{ fontSize: 13, color: IOS.secundario }}>· {new Intl.NumberFormat('es-CL', { maximumFractionDigits: 2 }).format(order.quantity || 0)} unid.</span>
```

La fila queda con el total en pesos y el botón de editar. No deja nada huérfano:
usaba `Intl.NumberFormat` en línea, sin helper.

- [ ] **Paso 5: verificar**

```bash
npm test
npx tsc --noEmit 2>&1 | grep -c "error TS"
npm run build
```

Esperado: 450/450, `88`, exit 0.

Si da **89**, quedó `formatearCantidad` sin borrar: `tsc` lo marca `TS6133`.

- [ ] **Paso 6: comprobación visual**

En el preview, mirar una tarjeta del inicio: tiene que mostrar hora y local, sin
«N unid.». Después entrar a Historial y confirmar que las tarjetas muestran solo
el total en pesos.

- [ ] **Paso 7: commit**

```bash
git add src/components/HomeScreen.tsx src/components/OrderHistory.tsx
git commit -m "feat(pedidos): sacar las unidades de las tarjetas de la lista

Al mirar la lista importa de quién es el pedido y en qué estado está, no
cuántas unidades suma. Se saca de Inicio y de Historial; el carrito y las
analíticas lo siguen mostrando, que es donde el dato sirve.

Se borra formatearCantidad, que quedaba sin usar."
```

---

## Tarea 3: botón de impresión térmica en la tarjeta

**Archivos:**
- Modificar: `src/App.tsx` (prop nueva en la línea ~1703)
- Modificar: `src/components/HomeScreen.tsx` (props, fila superior de la tarjeta, bloque `<style>`)

**Interfaces que consume:** `colaImpresion` / `setColaImpresion` ya existen en
`App.tsx` (línea ~258) y alimentan al `<ImpresionAutomatica>` montado en la
~2003. No crear estado ni componente nuevo.

**Interfaces que produce:** `HomeScreenProps.onImprimirTermico?: (order: Order) => void`

- [ ] **Paso 1: agregar la prop a HomeScreen**

En `interface HomeScreenProps`:

```tsx
  /** Manda la guía térmica del pedido a la cola de impresión. Si no se pasa,
      el botón no se muestra. */
  onImprimirTermico?: (order: Order) => void;
```

Agregarla también a la desestructuración de props de la función.

- [ ] **Paso 2: importar el ícono**

La línea 5 de `HomeScreen.tsx` ya importa íconos. Agregar `Printer` ahí, no
crear un import nuevo:

```tsx
import { Package, Plus, Menu, Bell, Clock, CheckCircle2, Truck, TrendingUp, ChevronRight, MessageSquare, BarChart3, X, Store, Printer } from 'lucide-react';
```

- [ ] **Paso 3: agregar la regla de visibilidad**

En el bloque `<style>` que ya existe (línea ~303), dentro del
`@media (min-width: 1024px)` y con su contraparte por defecto:

```tsx
      <style>{`
        .boton-imprimir-termico { display: none; }
        @media (min-width: 1024px) {
          .home-contenedor { max-width: 64rem; }
          .home-segmentos { max-width: 420px; }
          .boton-imprimir-termico { display: inline-flex; }
        }
      `}</style>
```

Va acá y no con una clase `lg:` de Tailwind porque el CSS está precompilado:
una variante inexistente no da error, simplemente no aplica.

- [ ] **Paso 4: agregar el botón**

En la fila superior de la tarjeta, **después** del `</Badge>` de estado
(línea ~590) y antes del `</div>` que cierra la fila:

```tsx
                                  {onImprimirTermico && (isAdmin || user.role === 'dispatch') && (
                                    <button
                                      type="button"
                                      className="boton-imprimir-termico flex-shrink-0 items-center justify-center rounded-md"
                                      style={{ width: 28, height: 28, border: 'none', background: 'rgba(118,118,128,0.12)', cursor: 'pointer' }}
                                      title="Imprimir guía térmica"
                                      aria-label="Imprimir guía térmica"
                                      onClick={(e) => {
                                        // La tarjeta entera abre el detalle: sin esto,
                                        // imprimir también navegaría.
                                        e.stopPropagation();
                                        onImprimirTermico(order);
                                      }}
                                    >
                                      <Printer className="w-3.5 h-3.5" style={{ color: '#007AFF' }} />
                                    </button>
                                  )}
```

`isAdmin` ya existe en el componente (línea ~195).

- [ ] **Paso 5: cablear desde App**

En `App.tsx:1703`, dentro de `<HomeScreen ... />`:

```tsx
          onImprimirTermico={(order) => setColaImpresion((cola) => [...cola, order])}
```

Esto mete el pedido en la misma cola que consume la impresión automática, así
que sale con la misma plantilla, el mismo ancho de papel y los mismos márgenes.

- [ ] **Paso 6: verificar**

```bash
npm test
npx tsc --noEmit 2>&1 | grep -c "error TS"
npm run build
```

Esperado: 450/450, `88`, exit 0.

- [ ] **Paso 7: comprobación visual**

En el preview, con la ventana en **1280px o más**, entrar con una cuenta de
administrador o despacho. El botón tiene que aparecer a la derecha del chip de
estado. Achicar la ventana por debajo de 1024px: tiene que desaparecer.

Hacer click en el botón: **no tiene que abrirse el detalle del pedido**, tiene
que abrirse el diálogo de impresión de Chrome con la guía térmica armada.

- [ ] **Paso 8: commit**

```bash
git add src/App.tsx src/components/HomeScreen.tsx
git commit -m "feat(inicio): imprimir la guía térmica desde la tarjeta del pedido

Botón por pedido que manda la guía a la misma cola que ya consume la
impresión automática, así sale idéntica a la que imprime sola al llegar
un pedido. Evita entrar al detalle y pasar por el diálogo de ajustes.

Solo para administrador y despacho, y solo en escritorio (>=1024px): la
térmica está enchufada al PC de despacho."
```

---

## Tarea 4: revestir el diálogo de edición

Es la única pantalla que quedó fuera del rediseño: **cero usos** del lenguaje
iOS contra 27 en `OrderDetail`.

**Regla que manda sobre todo lo demás en esta tarea: se cambia presentación, no
comportamiento.** No tocar `previewLotPriceEdicion`, ni el cálculo de totales,
ni las validaciones, ni los handlers. Si un cambio obliga a mover lógica, no es
parte de esta tarea.

**Archivos:**
- Modificar: `src/components/EditOrderDialog.tsx`

Los 7 componentes de `ui/` que usa (`button`, `input`, `label`, `textarea`,
`scroll-area`, `badge`, `separator`) sobrevivieron la limpieza de `c3d7f8cc`:
se pueden seguir usando.

- [ ] **Paso 1: agregar los tokens**

Arriba del componente, siguiendo el patrón del repo (un `const` local por
archivo, igual que `OrderHistory.tsx:85`):

```tsx
const IOS = {
  fondo: '#F2F2F7',
  tarjeta: '#FFFFFF',
  texto: '#000000',
  secundario: '#8E8E93',
  separador: 'rgba(60, 60, 67, 0.18)',
  relleno: 'rgba(118, 118, 128, 0.12)',
  azul: '#007AFF',
};
```

- [ ] **Paso 2: revestir el encabezado**

`DialogContent` (línea ~296) y `DialogHeader` (~297). Sacar las clases
`p-6 pb-2 border-b` y `text-xl` por estilos inline: fondo `IOS.fondo`, título de
17px peso 600 en `IOS.texto`, separador de 0.5px con `IOS.separador`, esquinas
de 14px. No cambiar el texto del título.

- [ ] **Paso 3: revestir el bloque de agregar producto**

Líneas ~305-350. El `Select` de producto, el `Input` de búsqueda y el `Button`
de agregar pasan a alto 44px, radio 10px, fondo `IOS.relleno` en los campos y
`IOS.azul` en el botón con texto blanco. **No cambiar** `handleAddProduct` ni la
condición `disabled={!selectedProductToAdd}`.

- [ ] **Paso 4: revestir la lista de productos**

Líneas ~352-454. Pasar la tabla a filas estilo iOS: cada producto en una fila de
alto mínimo 44px sobre `IOS.tarjeta`, separadas por una línea de 0.5px con
`marginLeft: 16`, nombre en 16px y precio/subtotal en 15px `IOS.secundario`.
Los botones de cantidad y el de eliminar quedan como controles redondos de 28px.

**Conservar tal cual** los textos de precio que vienen de la previsualización de
lotes: ese valor sale de `previewLotPriceEdicion` y no se recalcula acá.

- [ ] **Paso 5: revestir totales y notas**

Líneas ~455-494. El total en 17px peso 700, el campo de notas con fondo
`IOS.relleno`, radio 10px y alto mínimo 80px.

- [ ] **Paso 6: revestir el pie**

Líneas 495-513. Este es el patrón completo para los pasos 2 a 6: **cambia el
envoltorio y los estilos, los handlers y las condiciones quedan idénticos.**

Antes:

```tsx
                <DialogFooter className="p-6 border-t bg-gray-50">
                    <Button variant="outline" onClick={onClose} disabled={isSaving}>
                        Cancelar
                    </Button>
                    <Button
                        onClick={handleSave}
                        disabled={isSaving || orderItems.length === 0}
                        className="bg-blue-600 hover:bg-blue-700 min-w-[140px]"
                    >
                        {isSaving ? (
                            <>Guardando...</>
                        ) : (
                            <>
                                <Save className="w-4 h-4 mr-2" />
                                Guardar Cambios
                            </>
                        )}
                    </Button>
                </DialogFooter>
```

Después:

```tsx
                <DialogFooter
                    style={{
                        display: 'flex', gap: 10, padding: 16,
                        borderTop: `0.5px solid ${IOS.separador}`, background: IOS.tarjeta,
                    }}
                >
                    <button
                        type="button"
                        onClick={onClose}
                        disabled={isSaving}
                        style={{
                            flex: 1, height: 48, borderRadius: 12, border: 'none',
                            background: IOS.relleno, color: IOS.azul,
                            fontSize: 17, fontWeight: 600,
                            cursor: isSaving ? 'default' : 'pointer', opacity: isSaving ? 0.5 : 1,
                        }}
                    >
                        Cancelar
                    </button>
                    <button
                        type="button"
                        onClick={handleSave}
                        disabled={isSaving || orderItems.length === 0}
                        style={{
                            flex: 1, height: 48, borderRadius: 12, border: 'none',
                            background: IOS.azul, color: '#fff',
                            fontSize: 17, fontWeight: 600,
                            display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8,
                            cursor: isSaving || orderItems.length === 0 ? 'default' : 'pointer',
                            opacity: isSaving || orderItems.length === 0 ? 0.5 : 1,
                        }}
                    >
                        {isSaving ? (
                            <>Guardando...</>
                        ) : (
                            <>
                                <Save className="w-4 h-4" />
                                Guardar Cambios
                            </>
                        )}
                    </button>
                </DialogFooter>
```

Fijarse en lo que **no** cambió: `onClick`, las dos condiciones de `disabled`,
y el ternario de `isSaving` con sus textos. Solo cambió el envoltorio visual.

Si al reemplazar un `<Button>` por un `<button>` queda algún import de `ui/`
sin usar, borrarlo: si no, `tsc` lo marca `TS6133` y sube de 88.

- [ ] **Paso 7: verificar**

```bash
npm test
npx tsc --noEmit 2>&1 | grep -c "error TS"
npm run build
```

Esperado: 450/450, `88`, exit 0.

Si `tsc` sube, lo más probable es que haya quedado un import de `ui/` sin usar
después de reemplazar un control: borrarlo.

- [ ] **Paso 8: comprobación visual y funcional**

En el preview, abrir la edición desde las **tres** pantallas que la usan
(`OrderDetail`, `DispatchOrders`, `OrderHistory`) y confirmar en cada una:

1. se ve coherente con el resto de la app;
2. agregar un producto funciona;
3. cambiar una cantidad **actualiza el precio** (es la previsualización de lotes);
4. dejar el pedido sin productos muestra el aviso y no deja guardar;
5. guardar persiste los cambios.

El punto 3 es el que no puede fallar: si el precio deja de actualizarse, el
revestimiento tocó lógica y hay que volver atrás.

- [ ] **Paso 9: commit**

```bash
git add src/components/EditOrderDialog.tsx
git commit -m "feat(pedidos): editar un pedido con el diseño del resto de la app

EditOrderDialog era lo único que quedaba del diseño viejo, y se abre desde
el detalle, despacho e historial, así que el salto visual aparecía en las
tres.

Solo presentación: el precio por lotes FIFO, las validaciones y los
handlers quedan intactos."
```

---

## Lo que este plan no puede verificar

Decirlo al entregar, no dejarlo implícito:

- **La impresión real en la térmica de 80 mm.** Solo se comprueba imprimiendo.
  El CSS de impresión ya cortó guías largas una vez, así que conviene probar con
  un pedido de muchos productos y confirmar que sale el cierre «— FIN DE GUÍA —».
- **Que el botón aparezca para `admin` y `dispatch` y no para los demás roles.**
  Requiere entrar con una cuenta de cada rol.
- **Que imprimir sin clics funcione.** Depende de que ese PC abra Chrome con
  `--kiosk-printing`; sin eso es un clic más un Enter, que no es un defecto.

## Si hace falta poder probar componentes

Queda fuera de este plan, pero si en algún momento molesta no poder testear UI,
lo mínimo sería `vitest` + `jsdom` + `@testing-library/react`, con un primer
test de regresión sobre el bug de la tarea 1: montar `App`, cambiar de segmento,
navegar al detalle, volver, y afirmar que el segmento se mantuvo. Es la prueba
que hoy no existe y que habría atajado este bug.
