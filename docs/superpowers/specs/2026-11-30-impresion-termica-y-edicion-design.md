# Impresión térmica, edición revestida, segmento que se pierde y tarjetas más limpias

Fecha: 2026-11-30
Rama: `feat/impresion-termica-y-edicion`

Cuatro cambios independientes sobre la interfaz nueva recién publicada. Se pueden
implementar y revisar por separado; no comparten código.

---

## 1. Botón de impresión térmica directa en «Mis Pedidos»

### Problema

Para imprimir la guía térmica de un pedido hay que entrar al detalle y pasar por
el diálogo de configuración (`ThermalReceiptConfig`: ancho de papel, letra,
márgenes). En el PC de despacho eso son varios clics por pedido, todos los días,
siempre con los mismos valores.

La impresión automática (`ImpresionAutomatica`) ya imprime directo y sin
diálogo propio, pero solo se dispara sola cuando entra un pedido nuevo: no hay
forma de pedirla a mano para un pedido que ya está en la lista.

### Solución

Un botón por pedido que mete ese pedido en la cola que la impresión automática
ya consume. No se construye nada de impresión: se reutiliza el camino existente.

**`App.tsx`** — `ImpresionAutomatica` ya está montado siempre (línea ~2003),
alimentado por el estado `colaImpresion`. Se agrega una prop a `HomeScreen`:

```ts
onImprimirTermico={(order: Order) => setColaImpresion((cola) => [...cola, order])}
```

Sin estado nuevo ni componente nuevo.

**`HomeScreen.tsx`** — en la fila superior de la tarjeta de pedido, después del
chip de estado, un botón con ícono de impresora que:

- se muestra solo si `isAdmin || user.role === 'dispatch'` (misma condición que
  ya usa la línea 201 para el resumen);
- llama a `e.stopPropagation()` antes de nada, porque la tarjeta entera es un
  botón que abre el detalle;
- llama a `onImprimirTermico(order)`.

### Decisiones

| Decisión | Por qué |
|---|---|
| Solo `admin` y `dispatch` | Pedido del usuario. La impresora está en el PC de despacho. |
| Solo en pantallas ≥768px | La térmica se imprime desde el PC con Chrome; en el teléfono el botón sería ruido. Se bajó de 1024px tras verificar: a 1024 no aparecía en una ventana de PC a medio ancho. |
| Media query a mano, no `lg:` de Tailwind | El CSS de Tailwind está precompilado y casi no trae variantes `lg:`. Usar una clase inexistente falla **en silencio**. Ya hay un bloque `<style>` con `@media (min-width: 1024px)` en esta misma pantalla; se agrega ahí. |
| Tooltip con `title` nativo | El componente `ui/tooltip` se borró por código muerto en `c3d7f8cc`. No tiene sentido resucitarlo para un tooltip. |
| Reusar la cola en vez de imprimir aparte | Garantiza misma plantilla, mismo ancho de papel y mismos márgenes que la guía automática, y evita dos componentes dibujando en `#print-root` a la vez. |
| Aparece en **todos** los estados, incluso anulados | No se conversó. Se elige lo simple: reimprimir una guía no tiene efectos secundarios, y esconder el botón según el estado obliga a adivinar cuál es el corte. Si molesta en algún estado, se acota después. |
| `aria-label` además de `title` | Un botón de solo ícono sin texto accesible no se puede identificar con lector de pantalla; `title` solo no alcanza. |

### Límite conocido, no es un defecto

No existe forma de imprimir desde el navegador sin que se abra el diálogo de
Chrome: `window.print()` siempre lo muestra y no hay API para saltearlo (ya
documentado en `src/utils/impresionAutomatica.ts` y en
`docs/impresion-automatica.md`).

El botón deja la guía armada y el diálogo abierto: sale con un Enter. **Si el PC
de despacho ya abre Chrome con `--kiosk-printing`** —el truco que esa misma
documentación describe para la impresión automática— entonces sí imprime sin
ningún clic extra.

---

## 2. Revestir la edición de pedido

### Problema

`EditOrderDialog.tsx` (517 líneas) es lo único que quedó fuera del rediseño:
**cero usos** del lenguaje iOS (`IOS.*`, `fila-ios`, `boton-ios`), contra 27 en
`OrderDetail` y 42 en `NewOrderForm`. Al abrirlo desde cualquier pantalla nueva,
el salto visual es evidente.

### Solución

Revestir en el lugar: **cambiar solo la presentación, sin tocar la lógica.**

Se conserva intacto:

- la previsualización de precio real por lotes FIFO (`previewLotPriceEdicion`);
- el alta y baja de productos y el cambio de cantidades;
- las validaciones, incluida la que impide guardar un pedido sin productos.

Se cambia: el envoltorio del diálogo por la hoja estilo iOS, las filas, la
tipografía, los espaciados y los botones, siguiendo el patrón de `OrderDetail`.

### Por qué no rehacerlo con la experiencia de «Nuevo pedido»

Sería más coherente, pero implica reescribir 517 líneas con el cálculo de
precios por lotes adentro. El riesgo de romper el precio de un pedido real no
se justifica para un cambio que el usuario planteó como visual.

### Alcance gratis

Lo abren tres pantallas (`OrderDetail`, `DispatchOrders`, `OrderHistory`), así
que el revestimiento las arregla a las tres de una.

---

## 3. Bug: el segmento vuelve a «Hoy» al cerrar un pedido

### Síntoma

Estando en «Próximos», al abrir un pedido y volver, la pantalla aparece en
«Hoy». El pedido parece haberse perdido: sigue existiendo, pero es de entrega
futura y «Hoy» no lo contiene.

### Causa raíz

`App.tsx:1702` monta la pantalla por renderizado condicional:

```jsx
{currentScreen === "home" && currentUser && ( <HomeScreen ... /> )}
```

y el segmento vive en el estado local de esa pantalla, `HomeScreen.tsx:87`:

```jsx
const [segmento, setSegmento] = React.useState<'hoy'|'proximos'|'anteriores'>('hoy');
```

Al abrir un pedido, `currentScreen` pasa a `"orderDetail"`, la condición da
`false` y React **desmonta `HomeScreen`**, destruyendo `segmento`. Al volver se
monta de cero con su valor por defecto, `'hoy'`.

Es determinista y estructural: no depende de timing ni de datos.

### Solución

Subir `segmento` a `App.tsx` y pasarlo como prop junto con su setter. `App` no
se desmonta al navegar, así que el valor sobrevive a ir y volver del detalle.

Es el mismo patrón que ya usa la paginación de la pantalla, cuyo estado
(`pagination`, `onPageChange`) también vive en `App`.

### Alcance del arreglo

Cubre volver desde cualquier pantalla, no solo desde el detalle del pedido. El
segmento se mantiene durante toda la sesión y se reinicia al recargar, que es el
comportamiento esperable.

---

## 4. Sacar las unidades de las tarjetas de pedido

### Problema

La tarjeta muestra `94 unid.` junto a la hora y el local. Es ruido: el dato que
importa al mirar la lista es de quién es el pedido y en qué estado está, no
cuántas unidades suma.

### Solución

Quitar el dato en las dos pantallas donde aparece en una tarjeta de lista:

- **`HomeScreen.tsx:601`** — el bloque con ícono `Package` y
  `{formatearCantidad(order.quantity)} unid.` dentro de la fila de metadatos.
  La fila queda con hora y local.
- **`OrderHistory.tsx:782`** — el `· N unid.` que acompaña al total. La fila
  queda con el total en pesos y el botón de editar.

No se tocan `NewOrderForm` (unidades en el carrito, mientras se arma el pedido)
ni `Analytics` (unidades vendidas por producto, que es el punto del informe).

### Lo que arrastra

| Cabo | Qué se hace |
|---|---|
| `formatearCantidad` (`HomeScreen.tsx:80`) queda sin usar | Se borra. Si se deja, `tsc` lo marca `TS6133` y el typecheck sube de 88 errores, justo después de haberlo bajado. |
| Ícono `Package` en `HomeScreen` | **Se queda**: también lo usa el estado vacío («No tienes pedidos aún»). |
| Comentario de `HomeScreen.tsx:592-596` | Explica la fila de metadatos y cita el bug de decimales (`"2.5000000001 unid."`), que deja de existir. Se recorta a lo que siga siendo cierto. |
| `OrderHistory.tsx:782` | Usa `Intl.NumberFormat` en línea, sin helper: no deja nada huérfano. |

---

## Verificación

| Qué | Cómo |
|---|---|
| Nada se rompe | `npm test` (450 pruebas) y `npm run build` |
| Typecheck sin regresión | `npx tsc --noEmit` debe seguir en 88 errores, no más |
| Botón visible y bien ubicado | Revisión visual en escritorio ≥768px |

**Lo que no se puede verificar desde acá, y queda para el usuario:**

- La impresión real en la térmica de 80 mm. La pantalla está detrás del login y
  no se usan las credenciales del usuario; además el resultado físico solo se
  comprueba imprimiendo.
- Que el botón aparezca para `admin` y `dispatch` y no para los demás roles:
  requiere iniciar sesión con cada rol.
