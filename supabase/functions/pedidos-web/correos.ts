// Correos al cliente de la web de pedidos: comprobante, listo para retirar y entregado.
// Funciones puras (arman asunto, HTML y texto) + el envío con Resend.
// Diseño aprobado: LaOcaWeb/docs/mockups/correos-cliente/correos.html.
// HTML de correo: solo tablas y estilos en línea (Gmail/Outlook ignoran CSS externo y SVG).

import type { ComprobantePago } from './comprobante.ts';

export const REMITENTE = 'La Oca <no-responder@laoca.info>';
export const RESPONDER_A = 'contacto@laoca.info';

export interface DatosCorreo {
  codigo: string;
  clienteNombre: string;
  fechaRetiro: string; // YYYY-MM-DD
  total: number;
  /** gratis: la empanada de regalo de la promo "paga 5, lleva 6" (va a $0). */
  items: { nombre: string; cantidad: number; subtotal: number; gratis?: boolean }[];
  local: { nombre: string; direccion: string; horario: string };
  entregadoAt?: string | null; // ISO
  /** Voucher de SumUp: solo en el correo de compra; null si SumUp no lo entregó. */
  pago?: ComprobantePago | null;
}
/** Datos fijos de la empresa que cobra (los del RUT de la cuenta de SumUp). */
export interface Emisor { razonSocial?: string | null; rut?: string | null; direccion?: string | null }
export interface OpcionesCorreo { logoUrl: string; urlPedidos?: string | null; emisor?: Emisor | null }
export interface Correo { subject: string; html: string; text: string }

const C = {
  navy: '#053b84', soft: '#4d77b8', mostaza: '#f9c404', texto: '#111827', texto2: '#6b7280',
  borde: '#e5e7eb', bordeSuave: '#f3f4f6', activo: '#fff7e0', fondo: '#f5f6fa',
};
const FUENTE = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

export const escapar = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

/** $7.200 — sin depender de los datos regionales del entorno (Node y Deno difieren). */
export const pesos = (monto: number) => '$' + Math.round(monto).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');

/** '2026-12-30' → 'miércoles 30 de diciembre'. La fecha de retiro es un día sin hora. */
export function fechaLarga(iso: string): string {
  const [a, m, d] = iso.slice(0, 10).split('-').map(Number);
  const dia = new Date(Date.UTC(a, m - 1, d)).getUTCDay();
  return `${DIAS[dia]} ${d} de ${MESES[m - 1]}`;
}

/** Fecha (YYYY-MM-DD) y hora (HH:MM) de un instante, en hora de Chile. */
export function enSantiago(isoTs: string): { fecha: string; hora: string } {
  const partes = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Santiago', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date(isoTs));
  const p = Object.fromEntries(partes.map((x) => [x.type, x.value]));
  return { fecha: `${p.year}-${p.month}-${p.day}`, hora: `${p.hour}:${p.minute}` };
}

export const primerNombre = (nombre: string) => nombre.trim().split(/\s+/)[0] ?? '';

const saludo = (base: string, nombre: string) => {
  const n = primerNombre(nombre);
  return n ? `${base}, ${escapar(n)}!` : `${base}!`;
};

function pasos(cumplidos: number): string {
  const celdas = ['Pagado', 'En el local', 'Entregado'].map((nombre, i) => {
    const hecho = i < cumplidos;
    const circulo = hecho
      ? `background:${C.navy};color:#ffffff;border:2px solid ${C.navy}`
      : `background:#ffffff;color:${C.texto2};border:2px solid ${C.borde}`;
    return `<td align="center" width="33%" style="padding:0 4px">
<div style="width:26px;height:26px;line-height:26px;border-radius:50%;${circulo};font-size:13px;font-weight:700;margin:0 auto">${hecho ? '✓' : i + 1}</div>
<div style="margin-top:6px;font-size:12px;font-weight:600;color:${hecho ? C.navy : C.texto2}">${nombre}</div></td>`;
  }).join('');
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 24px"><tr>${celdas}</tr></table>`;
}

function codigo(cod: string, nota: string): string {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 24px"><tr><td align="center" style="background:${C.activo};border-radius:14px;padding:20px 16px">
<div style="font-size:11px;font-weight:700;letter-spacing:2px;color:${C.texto2}">TU CÓDIGO DE RETIRO</div>
<div style="margin:6px 0 4px;font-size:34px;font-weight:800;letter-spacing:4px;color:${C.navy}">${escapar(cod)}</div>
<div style="font-size:13px;color:${C.texto2}">${nota}</div></td></tr></table>`;
}

const seccion = (titulo: string) =>
  `<div style="margin:0 0 10px;font-size:11px;font-weight:700;letter-spacing:2px;color:${C.soft}">${titulo}</div>`;

/** Pares [rótulo, valor] — el valor ya viene escapado. */
function filas(pares: [string, string][]): string {
  const r = pares.map(([a, b]) => `<tr><td style="padding:7px 0;font-size:14px;color:${C.texto2};width:38%;vertical-align:top">${a}</td><td style="padding:7px 0;font-size:14px;color:${C.texto};font-weight:600">${b}</td></tr>`).join('');
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 24px;border-top:1px solid ${C.borde}">${r}</table>`;
}

function detalle(d: DatosCorreo): string {
  const celda = `font-size:14px;color:${C.texto};border-bottom:1px solid ${C.borde}`;
  let r = d.items.map((i) => i.gratis
    ? `<tr><td style="padding:9px 0;${celda}">${i.cantidad} × ${escapar(i.nombre)} <span style="display:inline-block;margin-left:4px;padding:1px 8px;border-radius:99px;background:${C.activo};color:${C.navy};font-size:11px;font-weight:700;letter-spacing:.3px">PROMO 5+1</span></td><td align="right" style="padding:9px 0;${celda};color:${C.navy};font-weight:700">Gratis</td></tr>`
    : `<tr><td style="padding:9px 0;${celda}">${i.cantidad} × ${escapar(i.nombre)}</td><td align="right" style="padding:9px 0;${celda}">${pesos(i.subtotal)}</td></tr>`).join('');
  r += `<tr><td style="padding:12px 0 0;font-size:15px;font-weight:700;color:${C.texto}">Total pagado</td><td align="right" style="padding:12px 0 0;font-size:18px;font-weight:800;color:${C.navy}">${pesos(d.total)}</td></tr>`;
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 24px;border-top:1px solid ${C.borde}">${r}</table>`;
}

function boton(texto: string, url: string): string {
  return `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 0 26px"><tr><td style="background:${C.navy};border-radius:12px"><a href="${escapar(url)}" style="display:inline-block;padding:13px 22px;font-size:15px;font-weight:600;color:#ffffff;text-decoration:none">${texto}</a></td></tr></table>`;
}

function marco(o: OpcionesCorreo, eyebrow: string, titulo: string, intro: string, cuerpo: string): string {
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:${C.fondo}">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${C.fondo};font-family:${FUENTE}"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;border-radius:16px;overflow:hidden;background:#ffffff">
<tr><td style="background:${C.navy};padding:22px 28px"><img src="${escapar(o.logoUrl)}" alt="La Oca" height="34" style="display:block;height:34px;width:auto;border:0;color:${C.mostaza};font-size:22px;font-weight:700"></td></tr>
<tr><td style="background:${C.mostaza};height:4px;line-height:4px;font-size:0">&nbsp;</td></tr>
<tr><td style="padding:30px 28px 8px">
<div style="margin:0 0 8px;font-size:11px;font-weight:700;letter-spacing:2px;color:${C.soft}">${eyebrow}</div>
<h1 style="margin:0 0 10px;font-size:24px;line-height:1.25;color:${C.texto}">${titulo}</h1>
<p style="margin:0 0 24px;font-size:15px;line-height:1.55;color:${C.texto2}">${intro}</p>
${cuerpo}
</td></tr>
<tr><td style="padding:18px 28px 26px;border-top:1px solid ${C.bordeSuave}">
<p style="margin:0 0 4px;font-size:13px;font-weight:700;color:${C.navy}">La Oca</p>
<p style="margin:0;font-size:12px;line-height:1.5;color:${C.texto2}">Recibes este correo porque hiciste un pedido en la web de La Oca. ¿Dudas sobre tu pedido? Responde este correo y te ayudamos.</p>
</td></tr></table></td></tr></table></body></html>`;
}

/** Enlace de Google Maps a la dirección del local; null si el local no tiene dirección. */
export function urlComoLlegar(local: DatosCorreo['local']): string | null {
  const direccion = local.direccion.trim();
  if (!direccion || /por confirmar/i.test(direccion)) return null;
  return 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(`${direccion}, Región Metropolitana, Chile`);
}
const botonMapa = (d: DatosCorreo) => {
  const url = urlComoLlegar(d.local);
  return url ? boton('Cómo llegar →', url) : '';
};
const textoMapa = (d: DatosCorreo) => {
  const url = urlComoLlegar(d.local);
  return url ? `\nCómo llegar: ${url}` : '';
};

/** "Lun a vie 08:00 a 21:00 · Sáb y dom 09:00 a 21:00" va en una línea por tramo para que no se corte a la mitad.
 *  Solo si cada tramo trae su hora: "Lun a dom · 08:00 a 20:00" queda en una línea. */
const horarioHtml = (d: DatosCorreo) => {
  const tramos = d.local.horario.split(' · ');
  return tramos.length > 1 && tramos.every((t) => /\d{1,2}:\d{2}/.test(t)) ? tramos.map(escapar).join('<br>') : escapar(d.local.horario);
};

/** "30 de diciembre de 2026, 10:18" en hora de Chile. */
export function fechaHoraLarga(isoTs: string): string {
  const { fecha, hora } = enSantiago(isoTs);
  const [a, m, d] = fecha.split('-').map(Number);
  return `${d} de ${MESES[m - 1]} de ${a}, ${hora}`;
}

/** Filas del comprobante de pago: [rótulo, valor sin escapar]. */
function filasPago(p: ComprobantePago): [string, string][] {
  const r: [string, string][] = [['Fecha y hora', fechaHoraLarga(p.fechaHora)]];
  if (p.tarjeta) r.push(['Medio de pago', `Tarjeta ${p.tarjeta}${p.cuotas > 1 ? ` · ${p.cuotas} cuotas` : ''}`]);
  if (p.numeroRecibo) r.push(['N° de recibo', p.numeroRecibo]);
  r.push(['N° de transacción', p.numeroTransaccion]);
  if (p.codigoAutorizacion) r.push(['Código de autorización', p.codigoAutorizacion]);
  return r;
}

const cabeceraEmisor = (p: ComprobantePago, o: OpcionesCorreo) => {
  const e = o.emisor ?? {};
  return {
    razon: e.razonSocial?.trim() || p.comercio,
    datos: [e.rut?.trim() ? `RUT ${e.rut.trim()}` : '', e.direccion?.trim() ?? ''].filter(Boolean),
  };
};

/** Recuadro "Comprobante de pago" con los datos del voucher de SumUp; vacío si no hay pago. */
function comprobantePago(d: DatosCorreo, o: OpcionesCorreo): string {
  const p = d.pago;
  if (!p) return '';
  const { razon, datos } = cabeceraEmisor(p, o);
  const fila = ([a, b]: [string, string]) => `<tr><td style="padding:5px 12px 5px 0;font-size:13px;color:${C.texto2}">${a}</td><td align="right" style="padding:5px 0;font-size:13px;color:${C.texto};font-weight:600">${escapar(b)}</td></tr>`;
  const linea = `<tr><td colspan="2" style="padding:6px 0"><div style="border-top:1px solid ${C.borde};height:1px;line-height:1px;font-size:0">&nbsp;</div></td></tr>`;
  return seccion('COMPROBANTE DE PAGO')
    + `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 24px;border:1px solid ${C.borde};border-radius:12px"><tr><td style="padding:16px 18px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0">
${razon ? `<tr><td colspan="2" style="padding:0 0 2px;font-size:14px;font-weight:700;color:${C.navy}">${escapar(razon)}</td></tr>` : ''}
${datos.length ? `<tr><td colspan="2" style="padding:0 0 4px;font-size:12px;color:${C.texto2}">${datos.map(escapar).join(' · ')}</td></tr>` : ''}
${linea}
${filasPago(p).map(fila).join('')}
${linea}
<tr><td style="padding:5px 0;font-size:14px;font-weight:700;color:${C.texto}">Monto pagado</td><td align="right" style="padding:5px 0;font-size:15px;font-weight:800;color:${C.navy}">${pesos(p.total)}</td></tr>
<tr><td style="padding:2px 0 0;font-size:12px;color:${C.texto2}">IVA incluido (19%)</td><td align="right" style="padding:2px 0 0;font-size:12px;color:${C.texto2}">${pesos(p.iva)}</td></tr>
</table>
<p style="margin:12px 0 0;font-size:11px;line-height:1.5;color:${C.texto2}">Pago con tarjeta procesado por SumUp.</p>
</td></tr></table>`;
}

function comprobantePagoTexto(d: DatosCorreo, o: OpcionesCorreo): string {
  const p = d.pago;
  if (!p) return '';
  const { razon, datos } = cabeceraEmisor(p, o);
  const filas = filasPago(p).map(([a, b]) => `${a}: ${b}`);
  return `\n\nCOMPROBANTE DE PAGO\n${[razon, ...datos].filter(Boolean).join(' · ')}\n${filas.join('\n')}\nMonto pagado: ${pesos(p.total)} (IVA incluido: ${pesos(p.iva)})`;
}

const negrita = (s: string) => `<b style="color:${C.texto}">${s}</b>`;
const lineasTexto = (d: DatosCorreo) => d.items.map((i) => `${i.cantidad} × ${i.nombre}: ${i.gratis ? 'gratis (promo 5+1)' : pesos(i.subtotal)}`).join('\n');
const PIE_TEXTO = 'La Oca · Recibes este correo porque hiciste un pedido en la web de La Oca. ¿Dudas sobre tu pedido? Responde este correo y te ayudamos.';

export function correoCompra(d: DatosCorreo, o: OpcionesCorreo): Correo {
  const dia = fechaLarga(d.fechaRetiro);
  const cuerpo = pasos(1) + codigo(d.codigo, 'Muéstralo en el local al retirar')
    + seccion('RETIRO') + filas([['Local', escapar(d.local.nombre)], ['Día de retiro', dia[0].toUpperCase() + dia.slice(1)], ['Dirección', escapar(d.local.direccion)], ['Horario', horarioHtml(d)]])
    + botonMapa(d) + seccion('TU PEDIDO') + detalle(d) + comprobantePago(d, o);
  return {
    subject: `Tu pedido ${d.codigo} está confirmado`,
    html: marco(o, 'COMPROBANTE DE COMPRA', saludo('¡Gracias por tu pedido', d.clienteNombre),
      'Recibimos tu pago. Te avisaremos por correo cuando tu pedido esté listo para retirar.', cuerpo),
    text: `Gracias por tu pedido.\n\nTu código de retiro: ${d.codigo}\n\nRetiro: ${d.local.nombre}, ${dia}\n${d.local.direccion}\n${d.local.horario}${textoMapa(d)}\n\n${lineasTexto(d)}\nTotal pagado: ${pesos(d.total)}${comprobantePagoTexto(d, o)}\n\n${PIE_TEXTO}`,
  };
}

export function correoRecibido(d: DatosCorreo, o: OpcionesCorreo): Correo {
  const lleva = d.items.map((i) => `${i.cantidad} ${escapar(i.nombre)}${i.gratis ? ' (gratis)' : ''}`).join(' · ');
  const cuerpo = pasos(2) + codigo(d.codigo, 'Dilo o muéstralo en caja')
    + seccion('DÓNDE RETIRAR') + filas([['Local', escapar(d.local.nombre)], ['Dirección', escapar(d.local.direccion)], ['Horario', horarioHtml(d)]])
    + botonMapa(d) + seccion('TU PEDIDO') + filas([['Lleva', lleva]]);
  return {
    subject: `Tu pedido ya está en ${d.local.nombre}`,
    html: marco(o, 'TU PEDIDO ESTÁ LISTO', 'Ya puedes pasar a retirarlo',
      `Tu pedido llegó a ${negrita(escapar(d.local.nombre))}. Te esperamos en el horario del local.`, cuerpo),
    text: `Tu pedido ya está en ${d.local.nombre}. Ya puedes pasar a retirarlo.\n\nTu código de retiro: ${d.codigo}\n\n${d.local.direccion}\n${d.local.horario}${textoMapa(d)}\n\nLleva: ${d.items.map((i) => `${i.cantidad} ${i.nombre}${i.gratis ? ' (gratis)' : ''}`).join(' · ')}\n\n${PIE_TEXTO}`,
  };
}

export function correoEntregado(d: DatosCorreo, o: OpcionesCorreo): Correo {
  const { fecha, hora } = enSantiago(d.entregadoAt ?? new Date().toISOString());
  const cuando = `el ${fechaLarga(fecha)} a las ${hora}`;
  const url = o.urlPedidos?.trim() || null;
  const cuerpo = pasos(3) + seccion('RESUMEN') + detalle(d) + (url ? boton('Hacer otro pedido →', url) : '');
  return {
    subject: `Retiraste tu pedido ${d.codigo}`,
    html: marco(o, 'PEDIDO ENTREGADO', saludo('¡Que lo disfrutes', d.clienteNombre),
      `Retiraste tu pedido ${negrita(escapar(d.codigo))} en ${escapar(d.local.nombre)} ${cuando}. Gracias por preferirnos.`, cuerpo),
    text: `Retiraste tu pedido ${d.codigo} en ${d.local.nombre} ${cuando}. Gracias por preferirnos.\n\n${lineasTexto(d)}\nTotal pagado: ${pesos(d.total)}${url ? `\n\nHacer otro pedido: ${url}` : ''}\n\n${PIE_TEXTO}`,
  };
}

export function correoCancelado(d: DatosCorreo, o: OpcionesCorreo): Correo {
  const dia = fechaLarga(d.fechaRetiro);
  const cuerpo = seccion('TU PEDIDO') + detalle(d);
  return {
    subject: `Tu pedido ${d.codigo} fue cancelado`,
    html: marco(o, 'PEDIDO CANCELADO', 'Cancelamos tu pedido',
      `Cancelamos tu pedido ${negrita(escapar(d.codigo))} de ${escapar(d.local.nombre)} para el ${dia}. Te devolveremos ${pesos(d.total)} a tu tarjeta; según tu banco, puede tardar algunos días hábiles.`, cuerpo),
    text: `Cancelamos tu pedido ${d.codigo} de ${d.local.nombre} para el ${dia}. Te devolveremos ${pesos(d.total)} a tu tarjeta; según tu banco, puede tardar algunos días hábiles.\n\n${lineasTexto(d)}\nTotal pagado: ${pesos(d.total)}\n\n${PIE_TEXTO}`,
  };
}

/** Aviso interno: SumUp cobró y no hay pedido. */
export function correoRevisar(d: { pagoId: string; checkoutId: string; total: number; correo: string; problema: string; reintentaHasta: string }): Correo {
  const datos: [string, string][] = [
    ['Pago', d.pagoId], ['Checkout SumUp', d.checkoutId], ['Total', pesos(d.total)], ['Cliente', d.correo], ['Problema', d.problema],
  ];
  const hora = enSantiago(d.reintentaHasta).hora;
  const intro = `SumUp cobró un pago web y el pedido no se pudo crear. El sistema lo reintenta solo hasta las ${hora}; si a esa hora no aparece el pedido, revísalo y devuelve el pago en SumUp o crea el pedido a mano.`;
  return {
    subject: 'Pago web sin pedido · revisar',
    html: `<!doctype html><html lang="es"><body><p>${intro}</p><ul>${datos.map(([a, b]) => `<li><b>${a}:</b> ${escapar(b)}</li>`).join('')}</ul></body></html>`,
    text: `${intro}\n\n${datos.map(([a, b]) => `${a}: ${b}`).join('\n')}`,
  };
}

/** Envía con Resend. Lanza si falta la clave, si Resend rechaza o si tarda más de 8 s. */
export async function enviarCorreo(apiKey: string, to: string, correo: Correo, fetchFn: typeof fetch = fetch, idempotencia?: string): Promise<void> {
  if (!apiKey) throw new Error('Falta RESEND_API_KEY');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8_000);
  const cabeceras: Record<string, string> = { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' };
  // Resend: misma clave dentro de 24 h → el correo sale una sola vez, aunque se reintente.
  if (idempotencia) cabeceras['Idempotency-Key'] = idempotencia;
  try {
    const r = await fetchFn('https://api.resend.com/emails', {
      method: 'POST',
      headers: cabeceras,
      body: JSON.stringify({ from: REMITENTE, to, reply_to: RESPONDER_A, subject: correo.subject, html: correo.html, text: correo.text }),
      signal: controller.signal,
    });
    if (!r.ok) {
      const cuerpo = await r.text().catch(() => '');
      throw new Error(`Resend rechazó el envío (${r.status})${cuerpo ? `: ${cuerpo.slice(0, 200)}` : ''}`);
    }
  } finally {
    clearTimeout(timer);
  }
}
