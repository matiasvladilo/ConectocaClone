import React from 'react';
import { ArrowLeft, ChevronRight, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { agruparPorDia, avisoPaso, estadoVisible, fechaHoySantiago, mensajeEntrega, normalizarCodigo, type PasoLocal, type Tono } from '../utils/pedidosWeb';
import { pedidosWebApi, type PedidoWebLocal } from '../utils/pedidosWebApi';

const IOS = {
  fondo: '#F2F2F7',
  tarjeta: '#FFFFFF',
  texto: '#000000',
  secundario: '#8E8E93',
  separador: 'rgba(60, 60, 67, 0.18)',
  azul: '#007AFF',
};

const COLOR_TONO: Record<Tono, string> = {
  gris: '#8E8E93',
  azul: '#007AFF',
  naranja: '#FF9500',
  verde: '#34C759',
  rojo: '#FF3B30',
};

const pesos = (monto: number) => `$${monto.toLocaleString('es-CL')}`;

// La fecha de retiro es un día sin hora: se formatea en UTC para que no se corra.
const nombreDia = (fecha: string) =>
  new Date(`${fecha}T00:00:00Z`)
    .toLocaleDateString('es-CL', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' })
    .replace(',', '');

export function ClientesWeb({ onBack }: { onBack: () => void }) {
  const [entrada, setEntrada] = React.useState('');
  const [buscando, setBuscando] = React.useState(false);
  const [aviso, setAviso] = React.useState<string | null>(null);
  const [detalle, setDetalle] = React.useState<PedidoWebLocal | null>(null);
  const [procesando, setProcesando] = React.useState<PasoLocal | null>(null);
  const [pedidos, setPedidos] = React.useState<PedidoWebLocal[]>([]);
  const [cargando, setCargando] = React.useState(true);
  const [errorLista, setErrorLista] = React.useState(false);
  // Una respuesta de búsqueda que llega tarde no debe pisar lo que se abrió después.
  const turnoBusqueda = React.useRef(0);

  const cargar = React.useCallback(async () => {
    setCargando(true);
    setErrorLista(false);
    try {
      setPedidos(await pedidosWebApi.listarLocal(fechaHoySantiago()));
    } catch (err) {
      console.error('Error cargando pedidos web:', err);
      setErrorLista(true);
    } finally {
      setCargando(false);
    }
  }, []);

  React.useEffect(() => {
    cargar();
  }, [cargar]);

  const buscar = async (e: React.FormEvent) => {
    e.preventDefault();
    const turno = ++turnoBusqueda.current;
    const codigo = normalizarCodigo(entrada);
    setDetalle(null);
    setAviso(null);
    if (!/^OCA-[A-Z0-9]{4}$/.test(codigo)) {
      setBuscando(false);
      setAviso('Escribe los 4 caracteres del código, por ejemplo OCA-4F7K.');
      return;
    }
    setBuscando(true);
    try {
      const pedido = await pedidosWebApi.buscarLocal(codigo);
      if (turno !== turnoBusqueda.current) return;
      if (pedido) setDetalle(pedido);
      else setAviso(mensajeEntrega('CODIGO_NO_ENCONTRADO'));
    } catch (err) {
      console.error('Error buscando el código:', err);
      if (turno === turnoBusqueda.current) setAviso('No se pudo buscar el código. Intenta de nuevo.');
    } finally {
      if (turno === turnoBusqueda.current) setBuscando(false);
    }
  };

  const abrir = (pedido: PedidoWebLocal) => {
    turnoBusqueda.current++;
    setBuscando(false);
    setAviso(null);
    setDetalle(pedido);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const ejecutarPaso = async (paso: PasoLocal, pedido: PedidoWebLocal) => {
    const pregunta = paso === 'recibir'
      ? `¿Marcar como recibido el pedido ${pedido.codigo}? Le avisaremos a ${pedido.cliente_nombre} por correo que ya puede retirarlo.`
      : `¿Entregar el pedido ${pedido.codigo} a ${pedido.cliente_nombre}?`;
    if (!window.confirm(pregunta)) return;
    setProcesando(paso);
    try {
      const { correo } = paso === 'recibir' ? await pedidosWebApi.recibir(pedido.codigo) : await pedidosWebApi.entregar(pedido.codigo);
      const aviso = avisoPaso(paso, correo);
      if (aviso.tipo === 'exito') toast.success(aviso.texto);
      else toast.warning(aviso.texto);
    } catch (err) {
      toast.error(mensajeEntrega(err instanceof Error ? err.message : '', paso));
    }
    // Se recarga también cuando falla: el estado pudo cambiar en otro equipo.
    try {
      const actual = await pedidosWebApi.buscarLocal(pedido.codigo);
      setDetalle((abierto) => (abierto?.codigo === pedido.codigo ? actual : abierto));
    } catch (err) {
      console.error('Error actualizando el pedido:', err);
      setDetalle((abierto) => (abierto?.codigo === pedido.codigo ? null : abierto));
    }
    await cargar();
    setProcesando(null);
  };

  return (
    <div className="min-h-screen" style={{ background: IOS.fondo }}>
      {/* Encabezado */}
      <div style={{ background: 'linear-gradient(135deg, #0047BA 0%, #0078FF 100%)', paddingTop: 'max(env(safe-area-inset-top), 16px)' }}>
        <div style={{ ...columna, padding: '8px 16px 14px', display: 'flex', alignItems: 'center', gap: 12 }}>
          <button type="button" onClick={onBack} aria-label="Volver" className="boton-ios" style={botonRedondo}>
            <ArrowLeft style={{ width: 20, height: 20, color: '#fff' }} />
          </button>
          <div className="min-w-0 flex-1">
            <h1 className="truncate" style={{ color: '#fff', fontSize: 20, fontWeight: 700, lineHeight: 1.2 }}>Clientes</h1>
            <p className="truncate" style={{ color: 'rgba(255,255,255,0.75)', fontSize: 13 }}>Pedidos de la web</p>
          </div>
        </div>
      </div>

      <div style={{ ...columna, padding: '16px 16px calc(env(safe-area-inset-bottom) + 32px)' }}>
        <form onSubmit={buscar} style={{ ...tarjeta, padding: 16 }}>
          <label htmlFor="codigo-web" style={{ display: 'block', fontSize: 15, fontWeight: 600, color: IOS.texto, marginBottom: 8 }}>
            Escribe el código
          </label>
          <div style={{ display: 'flex', gap: 8 }}>
            <input
              id="codigo-web"
              type="text"
              value={entrada}
              onChange={(e) => setEntrada(e.target.value)}
              placeholder="OCA-4F7K"
              autoCapitalize="characters"
              autoComplete="off"
              autoCorrect="off"
              spellCheck={false}
              style={{ flex: 1, minWidth: 0, height: 44, borderRadius: 10, border: 'none', background: IOS.fondo, color: IOS.texto, fontSize: 17, padding: '0 12px', textTransform: 'uppercase' }}
            />
            <button type="submit" disabled={buscando} className="boton-ios" style={{ ...botonPrimario, padding: '0 18px', opacity: buscando ? 0.6 : 1 }}>
              Buscar
            </button>
          </div>
          {aviso && <p role="alert" style={{ marginTop: 10, fontSize: 15, color: COLOR_TONO.rojo }}>{aviso}</p>}
        </form>

        {detalle && (
          <Detalle
            pedido={detalle}
            procesando={procesando}
            onRecibir={() => ejecutarPaso('recibir', detalle)}
            onEntregar={() => ejecutarPaso('entregar', detalle)}
            onCerrar={() => setDetalle(null)}
          />
        )}

        {cargando && pedidos.length === 0 ? (
          <div style={{ display: 'flex', justifyContent: 'center', padding: 40 }}>
            <Loader2 className="animate-spin" aria-label="Cargando" style={{ width: 24, height: 24, color: IOS.secundario }} />
          </div>
        ) : errorLista ? (
          <div style={{ textAlign: 'center', padding: 32 }}>
            <p style={{ fontSize: 15, color: IOS.secundario, marginBottom: 12 }}>No se pudieron cargar los pedidos web.</p>
            <button type="button" onClick={cargar} className="boton-ios" style={{ ...botonPrimario, padding: '0 20px' }}>
              Reintentar
            </button>
          </div>
        ) : pedidos.length === 0 ? (
          <p style={{ textAlign: 'center', padding: 32, fontSize: 15, color: IOS.secundario }}>No hay pedidos web por retirar.</p>
        ) : (
          agruparPorDia(pedidos).map((grupo) => (
            <div key={grupo.fecha} style={{ marginTop: 20 }}>
              <h2 style={{ fontSize: 13, color: IOS.secundario, textTransform: 'uppercase', padding: '0 16px 6px' }}>
                {nombreDia(grupo.fecha)}
              </h2>
              <div style={tarjeta}>
                {grupo.filas.map((p, i) => (
                  <div key={p.codigo}>
                    {i > 0 && <div style={{ height: 0.5, background: IOS.separador, marginLeft: 16 }} />}
                    <button type="button" onClick={() => abrir(p)} className="fila-ios"
                      style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 10, padding: '10px 12px 10px 16px', border: 'none', background: 'transparent', textAlign: 'left', cursor: 'pointer' }}>
                      <span className="min-w-0 flex-1">
                        <span className="truncate" style={{ display: 'block', fontSize: 17, color: IOS.texto }}>{p.cliente_nombre}</span>
                        <span style={{ display: 'block', fontSize: 13, color: IOS.secundario }}>
                          {p.codigo} · {totalEmpanadas(p)} {totalEmpanadas(p) === 1 ? 'empanada' : 'empanadas'} · {pesos(p.total)}
                        </span>
                        <span style={{ display: 'block', marginTop: 4 }}><Etiqueta pedido={p} /></span>
                      </span>
                      <ChevronRight style={{ width: 18, height: 18, color: '#C7C7CC', flexShrink: 0 }} />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}

const totalEmpanadas = (pedido: PedidoWebLocal) => pedido.items.reduce((suma, item) => suma + item.cantidad, 0);

function Etiqueta({ pedido }: { pedido: PedidoWebLocal }) {
  const { etiqueta, tono } = estadoVisible(pedido.estado, pedido.estado_pedido, pedido.recibido_at);
  return (
    <span style={{ display: 'inline-block', borderRadius: 999, padding: '2px 10px', fontSize: 12, fontWeight: 600, color: '#fff', background: COLOR_TONO[tono] }}>
      {etiqueta}
    </span>
  );
}

function Detalle({ pedido, procesando, onRecibir, onEntregar, onCerrar }: {
  pedido: PedidoWebLocal;
  procesando: PasoLocal | null;
  onRecibir: () => void;
  onEntregar: () => void;
  onCerrar: () => void;
}) {
  const { puedeEntregar, puedeRecibir } = estadoVisible(pedido.estado, pedido.estado_pedido, pedido.recibido_at);
  return (
    <div style={{ ...tarjeta, padding: 16, marginTop: 12 }}>
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12 }}>
        <div className="min-w-0 flex-1">
          <p style={{ fontSize: 13, color: IOS.secundario }}>{pedido.codigo}</p>
          <p style={{ fontSize: 20, fontWeight: 700, color: IOS.texto }}>{pedido.cliente_nombre}</p>
          <a href={`tel:${pedido.cliente_telefono.replace(/[^\d+]/g, '')}`} style={{ fontSize: 17, color: IOS.azul }}>
            {pedido.cliente_telefono}
          </a>
          <p style={{ fontSize: 15, color: IOS.secundario, marginTop: 4 }}>Retira el {nombreDia(pedido.fecha_retiro)}</p>
        </div>
        <button type="button" onClick={onCerrar} style={{ border: 'none', background: 'transparent', color: IOS.azul, fontSize: 15, cursor: 'pointer', padding: 0 }}>
          Cerrar
        </button>
      </div>

      <div style={{ borderTop: `0.5px solid ${IOS.separador}`, borderBottom: `0.5px solid ${IOS.separador}`, margin: '12px 0', padding: '8px 0' }}>
        {pedido.items.map((item, i) => (
          <p key={`${item.productId}-${i}`} style={{ fontSize: 17, color: IOS.texto, padding: '2px 0', display: 'flex', alignItems: 'center', gap: 8 }}>
            {item.cantidad} × {item.nombre}
            {item.gratis && (
              <span style={{ fontSize: 12, fontWeight: 700, color: '#fff', background: '#34C759', borderRadius: 99, padding: '1px 8px' }}>
                Gratis · promo 5+1
              </span>
            )}
          </p>
        ))}
      </div>

      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
        <Etiqueta pedido={pedido} />
        <span style={{ fontSize: 17, fontWeight: 700, color: IOS.texto }}>Total {pesos(pedido.total)}</span>
      </div>

      {puedeRecibir && (
        <button type="button" onClick={onRecibir} disabled={procesando !== null} className="boton-ios"
          style={{ ...botonPrimario, width: '100%', height: 50, marginTop: 14, opacity: procesando ? 0.6 : 1 }}>
          {procesando === 'recibir' ? 'Marcando…' : 'Recibido'}
        </button>
      )}
      {puedeEntregar && (
        <button type="button" onClick={onEntregar} disabled={procesando !== null} className="boton-ios"
          style={{ ...botonPrimario, width: '100%', height: 50, marginTop: 14, opacity: procesando ? 0.6 : 1 }}>
          {procesando === 'entregar' ? 'Entregando…' : 'Entregar'}
        </button>
      )}
      {puedeRecibir && (
        <p style={{ fontSize: 13, color: IOS.secundario, marginTop: 8, textAlign: 'center' }}>
          Toca "Recibido" cuando el pedido llegue al local: le avisamos al cliente por correo. Después podrás entregarlo.
        </p>
      )}
    </div>
  );
}

const columna: React.CSSProperties = { maxWidth: 640, margin: '0 auto' };

const tarjeta: React.CSSProperties = { background: IOS.tarjeta, borderRadius: 12, overflow: 'hidden' };

const botonRedondo: React.CSSProperties = {
  width: 36, height: 36, borderRadius: 18, flexShrink: 0,
  display: 'flex', alignItems: 'center', justifyContent: 'center',
  background: 'rgba(255,255,255,0.18)', border: 'none', cursor: 'pointer',
};

const botonPrimario: React.CSSProperties = {
  height: 44, borderRadius: 12, border: 'none', background: IOS.azul, color: '#fff',
  fontSize: 17, fontWeight: 600, cursor: 'pointer',
};

