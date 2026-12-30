// Comprobante del pago con tarjeta (voucher de SumUp) para el correo de compra.
// Función pura: se prueba con node --test.
import type { Checkout, ReciboSumUp } from './sumup.ts';

export interface ComprobantePago {
  comercio: string;           // nombre del comercio en SumUp (respaldo si no hay razón social configurada)
  fechaHora: string;          // ISO del momento del pago
  tarjeta: string | null;     // "Visa •••• 0091"
  cuotas: number;
  total: number;
  iva: number;                // IVA incluido en el total
  numeroRecibo: string | null;
  numeroTransaccion: string;
  codigoAutorizacion: string | null;
}

/** IVA de Chile (19 %) incluido en un total bruto. */
export const ivaIncluido = (total: number) => Math.round((total * 19) / 119);

const MARCAS: Record<string, string> = {
  VISA: 'Visa', MASTERCARD: 'Mastercard', AMEX: 'American Express', AMERICAN_EXPRESS: 'American Express',
  DINERS: 'Diners Club', DINERS_CLUB: 'Diners Club', MAESTRO: 'Maestro', ELO: 'Elo',
};

/** SumUp manda los montos como texto ("5300.0"); NaN si no es un número. */
const numero = (v: unknown) => (typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN);

/** Transacción exitosa de un checkout pagado (la que tiene recibo). */
export function transaccionDe(checkout: Checkout): string | null {
  const exitosa = checkout.transactions?.find((t) => t.status === 'SUCCESSFUL' && t.id);
  return exitosa?.id ?? checkout.transaction_id ?? null;
}

/** null si el recibo no corresponde a un cobro exitoso por ese total: mejor no mostrar nada que datos dudosos. */
export function comprobanteDesdeRecibo(r: ReciboSumUp, total: number): ComprobantePago | null {
  const t = r.transaction_data;
  if (!t || t.status !== 'SUCCESSFUL' || !t.transaction_code || !t.timestamp) return null;
  const monto = numero(t.amount);
  if (!Number.isFinite(monto) || Math.round(monto) !== Math.round(total)) return null;
  const iva = numero(t.vat_amount);
  const cuotas = numero(t.installments_count);
  const marca = t.card?.type ? (MARCAS[t.card.type.toUpperCase()] ?? t.card.type) : null;
  const ultimos = t.card?.last_4_digits?.trim();
  return {
    comercio: r.merchant_data?.merchant_profile?.business_name?.trim() ?? '',
    fechaHora: t.timestamp,
    tarjeta: marca && ultimos ? `${marca} •••• ${ultimos}` : ultimos ? `Tarjeta •••• ${ultimos}` : marca,
    cuotas: Number.isFinite(cuotas) && cuotas > 1 ? Math.round(cuotas) : 1,
    total,
    iva: Number.isFinite(iva) && iva > 0 ? Math.round(iva) : ivaIncluido(total),
    numeroRecibo: t.receipt_no?.trim() || null,
    numeroTransaccion: t.transaction_code,
    codigoAutorizacion: r.acquirer_data?.authorization_code?.trim() || null,
  };
}
