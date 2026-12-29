// Los pedidos de la web de La Oca (LaOcaWeb) entran como pedidos normales del
// local de retiro. Lo único que los distingue es la observación que escribe
// crear_pedido_web: "Cliente web · <nombre> · OCA-XXXX". De ahí sale la
// etiqueta "Web" que ven producción, despacho y admin.

export interface PedidoWebInfo {
  cliente: string;
  codigo: string;
}

const PREFIJO = 'Cliente web · ';
const CODIGO_AL_FINAL = / · (OCA-[A-Z0-9]{4})$/;

export function pedidoWeb(notas: string | null | undefined): PedidoWebInfo | null {
  const primera = (notas ?? '').trim().split('\n')[0].trim();
  if (!primera.startsWith(PREFIJO)) return null;
  const resto = primera.slice(PREFIJO.length);
  const m = CODIGO_AL_FINAL.exec(resto);
  if (!m) return null;
  const cliente = resto.slice(0, m.index).trim();
  return cliente ? { cliente, codigo: m[1] } : null;
}
