import { Globe } from 'lucide-react';
import { pedidoWeb } from '../utils/pedidoWeb';

// Distintivo de los pedidos que llegan desde la web de La Oca (un cliente que
// pagó y retira en el local). Estilos en línea: el CSS de Tailwind está
// precompilado y una clase nueva no existiría.
const MORADO = '#AF52DE';

/** Pastilla "Web · OCA-XXXX". Con `conCliente` agrega el nombre de quien retira. */
export function EtiquetaWeb({ notas, conCliente = false }: { notas: string | null | undefined; conCliente?: boolean }) {
  const web = pedidoWeb(notas);
  if (!web) return null;
  return (
    <span
      title={`Pedido web de ${web.cliente} · retira con ${web.codigo}`}
      style={{
        display: 'inline-flex', alignItems: 'center', gap: 4, flexShrink: 0, maxWidth: '100%',
        borderRadius: 999, padding: '1px 8px', background: MORADO, color: '#fff',
        fontSize: 12, fontWeight: 700, lineHeight: '18px', whiteSpace: 'nowrap', verticalAlign: 'middle',
      }}
    >
      <Globe style={{ width: 12, height: 12, flexShrink: 0 }} aria-hidden="true" />
      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
        Web · {web.codigo}{conCliente ? ` · ${web.cliente}` : ''}
      </span>
    </span>
  );
}

/** Bloque para la guía de despacho impresa: en negro, se lee en la térmica. */
export function AvisoWebGuia({ notas }: { notas: string | null | undefined }) {
  const web = pedidoWeb(notas);
  if (!web) return null;
  return (
    <div style={{ border: '2px solid #000', borderRadius: 6, padding: '6px 8px', margin: '6px 0', color: '#000' }}>
      <p style={{ fontSize: 14, fontWeight: 800, margin: 0 }}>PEDIDO WEB · CLIENTE RETIRA EN EL LOCAL</p>
      <p style={{ fontSize: 13, margin: '2px 0 0' }}>Cliente: {web.cliente} · Código {web.codigo}</p>
    </div>
  );
}
