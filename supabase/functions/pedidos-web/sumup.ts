// Cliente mínimo de SumUp (Checkouts API v0.1 y recibos v1.1). Sin Deno: se prueba con node --test.
// La clave vive solo en el servidor y nunca se registra en logs ni mensajes.

export interface Checkout {
  id: string; status: string; amount: number; currency: string; checkout_reference: string;
  transaction_id?: string; transactions?: { id?: string; status?: string }[];
}

/** Lo que usamos del recibo de SumUp (GET /v1.1/receipts/{transaccion}). Los montos llegan como texto ("5300.0"). */
export interface ReciboSumUp {
  transaction_data?: {
    transaction_code?: string; transaction_id?: string; amount?: number | string; vat_amount?: number | string; currency?: string;
    timestamp?: string; status?: string; receipt_no?: string; installments_count?: number | string;
    card?: { last_4_digits?: string; type?: string };
  };
  merchant_data?: { merchant_profile?: { business_name?: string } };
  acquirer_data?: { authorization_code?: string };
}

export class ErrorSumUp extends Error {
  status: number;
  constructor(status: number, mensaje: string) {
    super(mensaje);
    this.name = 'ErrorSumUp';
    this.status = status;
  }
}

const BASE = 'https://api.sumup.com';
const TIEMPO_MAXIMO_MS = 10_000;

export function crearClienteSumUp(apiKey: string, fetchFn: typeof fetch = fetch, base = BASE) {
  async function llamar<T = Checkout>(metodo: 'GET' | 'POST', ruta: string, cuerpo?: unknown): Promise<T> {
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
      return datos as T;
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    crearCheckout(d: { referencia: string; monto: number; codigoComercio: string; descripcion: string; urlAviso: string; validoHasta: string }) {
      return llamar('POST', '/v0.1/checkouts', {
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
      return llamar('GET', `/v0.1/checkouts/${encodeURIComponent(id)}`);
    },
    /** Datos del comprobante (voucher) de una transacción: tarjeta, autorización, n° de recibo. */
    obtenerRecibo(transaccion: string, codigoComercio: string) {
      return llamar<ReciboSumUp>('GET', `/v1.1/receipts/${encodeURIComponent(transaccion)}?mid=${encodeURIComponent(codigoComercio)}`);
    },
  };
}
