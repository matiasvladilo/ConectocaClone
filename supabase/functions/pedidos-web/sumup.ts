// Cliente mínimo de SumUp (Checkouts API v0.1). Sin Deno: se prueba con node --test.
// La clave vive solo en el servidor y nunca se registra en logs ni mensajes.

export interface Checkout { id: string; status: string; amount: number; currency: string; checkout_reference: string }

export class ErrorSumUp extends Error {
  status: number;
  constructor(status: number, mensaje: string) {
    super(mensaje);
    this.name = 'ErrorSumUp';
    this.status = status;
  }
}

const BASE = 'https://api.sumup.com/v0.1';
const TIEMPO_MAXIMO_MS = 10_000;

export function crearClienteSumUp(apiKey: string, fetchFn: typeof fetch = fetch, base = BASE) {
  async function llamar(metodo: 'GET' | 'POST', ruta: string, cuerpo?: unknown): Promise<Checkout> {
    if (!apiKey) throw new Error('Falta SUMUP_API_KEY');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIEMPO_MAXIMO_MS);
    try {
      const r = await fetchFn(`${base}${ruta}`, {
        method: metodo,
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json', Accept: 'application/json' },
        body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
        signal: controller.signal,
      });
      const datos = await r.json().catch(() => null);
      if (!r.ok) {
        const codigo = typeof datos?.error_code === 'string' ? datos.error_code : '';
        throw new ErrorSumUp(r.status, `SumUp respondió ${r.status}${codigo ? ` (${codigo})` : ''}`);
      }
      return datos as Checkout;
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    crearCheckout(d: { referencia: string; monto: number; codigoComercio: string; descripcion: string; urlAviso: string; validoHasta: string }) {
      return llamar('POST', '/checkouts', {
        checkout_reference: d.referencia,
        amount: d.monto,
        currency: 'CLP',
        merchant_code: d.codigoComercio,
        description: d.descripcion,
        return_url: d.urlAviso,
        valid_until: d.validoHasta,
      });
    },
    obtenerCheckout(id: string) {
      return llamar('GET', `/checkouts/${encodeURIComponent(id)}`);
    },
  };
}
