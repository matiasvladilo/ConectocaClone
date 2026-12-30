import React from 'react';
import { ArrowDown, ArrowLeft, ArrowUp, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { Switch } from './ui/switch';
import { createClient } from '../utils/supabase/client';
import { conFeriado } from '../utils/feriados';
import { pedidosWebApi, type AjustesWeb, type LocalWeb, type ProductoWeb } from '../utils/pedidosWebApi';

const IOS = {
  fondo: '#F2F2F7',
  tarjeta: '#FFFFFF',
  texto: '#000000',
  secundario: '#8E8E93',
  separador: 'rgba(60, 60, 67, 0.18)',
  azul: '#007AFF',
  rojo: '#FF3B30',
};

const pesos = (monto: number) => `$${monto.toLocaleString('es-CL')}`;

const fechaLarga = (fecha: string) =>
  new Date(`${fecha}T00:00:00Z`).toLocaleDateString('es-CL', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

/** Entero mayor que cero escrito solo con dígitos; `null` si no lo es. */
const enteroPositivo = (texto: string) => (/^\d+$/.test(texto.trim()) && Number(texto) > 0 ? Number(texto) : null);

interface Config {
  businessId: string;
  productos: ProductoWeb[];
  locales: LocalWeb[];
  ajustes: AjustesWeb;
}

export function PedidosWebAdmin({ onBack }: { onBack: () => void }) {
  const [config, setConfig] = React.useState<Config | null>(null);
  const [error, setError] = React.useState(false);

  const cargar = React.useCallback(async () => {
    setError(false);
    setConfig(null);
    try {
      const { data } = await createClient().auth.getUser();
      const businessId = data.user?.user_metadata?.businessId;
      if (!businessId) throw new Error('El usuario no tiene negocio asignado');
      setConfig({ businessId, ...(await pedidosWebApi.cargarAdmin(businessId)) });
    } catch (err) {
      console.error('Error cargando la configuración de pedidos web:', err);
      setError(true);
    }
  }, []);

  React.useEffect(() => {
    cargar();
  }, [cargar]);

  return (
    <div className="min-h-screen" style={{ background: IOS.fondo }}>
      {/* Encabezado */}
      <div style={{ background: 'linear-gradient(135deg, #0047BA 0%, #0078FF 100%)', paddingTop: 'max(env(safe-area-inset-top), 16px)' }}>
        <div style={{ ...columna, padding: '8px 16px 14px', display: 'flex', alignItems: 'center', gap: 12 }}>
          <button type="button" onClick={onBack} aria-label="Volver" className="boton-ios" style={botonRedondo}>
            <ArrowLeft style={{ width: 20, height: 20, color: '#fff' }} />
          </button>
          <div className="min-w-0 flex-1">
            <h1 className="truncate" style={{ color: '#fff', fontSize: 20, fontWeight: 700, lineHeight: 1.2 }}>Pedidos web</h1>
            <p className="truncate" style={{ color: 'rgba(255,255,255,0.75)', fontSize: 13 }}>Lo que ve el cliente en la web</p>
          </div>
        </div>
      </div>

      <div style={{ ...columna, padding: '16px 16px calc(env(safe-area-inset-bottom) + 32px)' }}>
        {error ? (
          <div style={{ textAlign: 'center', padding: 32 }}>
            <p style={{ fontSize: 15, color: IOS.secundario, marginBottom: 12 }}>No se pudo cargar la configuración de pedidos web.</p>
            <button type="button" onClick={cargar} className="boton-ios" style={{ ...botonPrimario, padding: '0 20px' }}>
              Reintentar
            </button>
          </div>
        ) : !config ? (
          <div style={{ display: 'flex', justifyContent: 'center', padding: 40 }}>
            <Loader2 className="animate-spin" aria-label="Cargando" style={{ width: 24, height: 24, color: IOS.secundario }} />
          </div>
        ) : (
          <>
            <Empanadas iniciales={config.productos} />

            <h2 style={tituloSeccion}>Locales</h2>
            {config.locales.length === 0 ? (
              <p style={vacio}>Todavía no hay cuentas de local.</p>
            ) : (
              <div style={tarjeta}>
                {config.locales.map((l, i) => (
                  <div key={l.profile_id}>
                    {i > 0 && <div style={separador} />}
                    <FilaLocal businessId={config.businessId} inicial={l} />
                  </div>
                ))}
              </div>
            )}
            <p style={notaSeccion}>
              Aquí salen todas las cuentas de local. Para que un local aparezca en la web, activa "Acepta pedidos web" y
              guarda; para sacarlo, apágalo. Un local nuevo aparece solo al crear su cuenta.
            </p>

            <Ajustes businessId={config.businessId} iniciales={config.ajustes} />
          </>
        )}
      </div>
    </div>
  );
}

interface Borrador { nombre: string; precio: string; activo: boolean; entraPromo: boolean }

const borradorDe = (p: ProductoWeb): Borrador => ({ nombre: p.nombre_publico, precio: String(p.precio_publico), activo: p.activo, entraPromo: p.entra_promo });

function Empanadas({ iniciales }: { iniciales: ProductoWeb[] }) {
  // `filas` es lo que está en la base; `borradores`, lo editado y aún sin guardar.
  const [filas, setFilas] = React.useState(iniciales);
  const [borradores, setBorradores] = React.useState<Record<string, Borrador>>({});
  const [guardando, setGuardando] = React.useState(false);

  const editar = (p: ProductoWeb, cambio: Partial<Borrador>) =>
    setBorradores((b) => ({ ...b, [p.product_id]: { ...(b[p.product_id] ?? borradorDe(p)), ...cambio } }));

  const guardar = async (p: ProductoWeb) => {
    const borrador = borradores[p.product_id] ?? borradorDe(p);
    const nombre = borrador.nombre.trim();
    const precio = enteroPositivo(borrador.precio);
    if (!nombre) return void toast.error('Escribe el nombre público');
    if (precio === null) return void toast.error('El precio debe ser un número entero mayor que cero');
    const nueva = { ...p, nombre_publico: nombre, precio_publico: precio, activo: borrador.activo, entra_promo: borrador.entraPromo };
    setGuardando(true);
    try {
      await pedidosWebApi.guardarProducto(nueva);
      setFilas((actuales) => actuales.map((f) => (f.product_id === p.product_id ? nueva : f)));
      setBorradores(({ [p.product_id]: _, ...resto }) => resto);
      toast.success('Guardado');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'No se pudo guardar la empanada');
    } finally {
      setGuardando(false);
    }
  };

  const mover = async (indice: number, paso: -1 | 1) => {
    const destino = indice + paso;
    const reordenadas = [...filas];
    [reordenadas[indice], reordenadas[destino]] = [reordenadas[destino], reordenadas[indice]];
    // Se intercambian los dos `orden`; si están repetidos, intercambiarlos no movería nada y se numera todo de nuevo.
    const repetidos = filas[indice].orden === filas[destino].orden;
    const nuevas = reordenadas.map((f, i) => {
      if (repetidos) return { ...f, orden: i };
      if (i === indice || i === destino) return { ...f, orden: filas[i].orden };
      return f;
    });
    const cambiadas = nuevas.filter((f) => filas.find((o) => o.product_id === f.product_id)!.orden !== f.orden);
    setGuardando(true);
    try {
      // Se guardan los valores que ya están en la base: mover no publica lo que aún se está editando.
      await Promise.all(cambiadas.map((f) => pedidosWebApi.guardarProducto(f)));
      setFilas(nuevas);
      toast.success('Guardado');
    } catch (err) {
      toast.error('No se pudo cambiar el orden');
    } finally {
      setGuardando(false);
    }
  };

  return (
    <>
      <h2 style={{ ...tituloSeccion, marginTop: 0 }}>Empanadas</h2>
      {filas.length === 0 ? (
        <p style={vacio}>Todavía no hay empanadas configuradas para la web.</p>
      ) : (
        <div style={tarjeta}>
          {filas.map((p, i) => {
            const b = borradores[p.product_id] ?? borradorDe(p);
            const cambio = b.nombre !== p.nombre_publico || b.precio !== String(p.precio_publico) || b.activo !== p.activo || b.entraPromo !== p.entra_promo;
            const precio = enteroPositivo(b.precio);
            return (
              <div key={p.product_id}>
                {i > 0 && <div style={separador} />}
                <div style={{ padding: '12px 16px' }}>
                  <input type="text" aria-label="Nombre público" placeholder="Nombre público" value={b.nombre}
                    onChange={(e) => editar(p, { nombre: e.target.value })} style={campo} />
                  <p style={{ fontSize: 13, color: IOS.secundario, marginTop: 4 }}>{p.nombre_interno}</p>

                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 8 }}>
                    <input type="number" inputMode="numeric" min={1} step={1} aria-label="Precio público" value={b.precio}
                      onChange={(e) => editar(p, { precio: e.target.value })} style={{ ...campo, width: 110 }} />
                    <span style={{ fontSize: 17, color: IOS.texto }}>{precio === null ? '' : pesos(precio)}</span>
                    <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginLeft: 'auto', fontSize: 15, color: IOS.texto }}>
                      Activo
                      <Switch checked={b.activo} onCheckedChange={(activo) => editar(p, { activo })} />
                    </label>
                  </div>
                  <label style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 8, marginTop: 8, fontSize: 15, color: IOS.texto }}>
                    Entra en la promo 5+1
                    <Switch checked={b.entraPromo} onCheckedChange={(entraPromo) => editar(p, { entraPromo })} />
                  </label>

                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 10 }}>
                    <button type="button" aria-label={`Subir ${p.nombre_publico}`} className="boton-ios"
                      disabled={guardando || i === 0} onClick={() => mover(i, -1)}
                      style={{ ...botonOrden, opacity: i === 0 ? 0.3 : 1 }}>
                      <ArrowUp style={{ width: 18, height: 18 }} />
                    </button>
                    <button type="button" aria-label={`Bajar ${p.nombre_publico}`} className="boton-ios"
                      disabled={guardando || i === filas.length - 1} onClick={() => mover(i, 1)}
                      style={{ ...botonOrden, opacity: i === filas.length - 1 ? 0.3 : 1 }}>
                      <ArrowDown style={{ width: 18, height: 18 }} />
                    </button>
                    {cambio && (
                      <button type="button" onClick={() => guardar(p)} disabled={guardando} className="boton-ios"
                        style={{ ...botonPrimario, height: 36, padding: '0 18px', marginLeft: 'auto', fontSize: 15, opacity: guardando ? 0.6 : 1 }}>
                        Guardar
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </>
  );
}

// Solo las columnas de `web_locales`: `guardarLocal` manda el objeto tal cual a la base.
const columnasLocal = ({ profile_id, nombre_publico, direccion, horario, acepta_pedidos, orden }: LocalWeb) =>
  ({ profile_id, nombre_publico, direccion, horario, acepta_pedidos, orden });

function FilaLocal({ businessId, inicial }: { businessId: string; inicial: LocalWeb }) {
  const [guardado, setGuardado] = React.useState(inicial);
  const [borrador, setBorrador] = React.useState(inicial);
  const [guardando, setGuardando] = React.useState(false);
  const cambio = JSON.stringify(columnasLocal(borrador)) !== JSON.stringify(columnasLocal(guardado));
  const editar = (parcial: Partial<LocalWeb>) => setBorrador((b) => ({ ...b, ...parcial }));

  const guardar = async () => {
    const nombre = borrador.nombre_publico.trim();
    if (!nombre) return void toast.error('Escribe el nombre público');
    const nuevo = { ...borrador, nombre_publico: nombre, direccion: borrador.direccion.trim(), horario: borrador.horario.trim() };
    setGuardando(true);
    try {
      await pedidosWebApi.guardarLocal(businessId, columnasLocal(nuevo));
      setGuardado(nuevo);
      setBorrador(nuevo);
      toast.success('Guardado');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'No se pudo guardar el local');
    } finally {
      setGuardando(false);
    }
  };

  return (
    <div style={{ padding: '12px 16px', display: 'flex', flexDirection: 'column', gap: 8 }}>
      <p style={{ fontSize: 13, color: IOS.secundario }}>{inicial.nombre_cuenta}</p>
      <input type="text" aria-label="Nombre público" placeholder="Nombre público" value={borrador.nombre_publico}
        onChange={(e) => editar({ nombre_publico: e.target.value })} style={campo} />
      <input type="text" aria-label="Dirección" placeholder="Dirección" value={borrador.direccion}
        onChange={(e) => editar({ direccion: e.target.value })} style={campo} />
      <input type="text" aria-label="Horario" placeholder="Horario" value={borrador.horario}
        onChange={(e) => editar({ horario: e.target.value })} style={campo} />
      <label style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, fontSize: 16, color: IOS.texto, minHeight: 32 }}>
        Acepta pedidos web
        <Switch checked={borrador.acepta_pedidos} onCheckedChange={(acepta_pedidos) => editar({ acepta_pedidos })} />
      </label>
      {cambio && (
        <button type="button" onClick={guardar} disabled={guardando} className="boton-ios"
          style={{ ...botonPrimario, height: 36, padding: '0 18px', alignSelf: 'flex-end', fontSize: 15, opacity: guardando ? 0.6 : 1 }}>
          Guardar
        </button>
      )}
    </div>
  );
}

function Ajustes({ businessId, iniciales }: { businessId: string; iniciales: AjustesWeb }) {
  // La base devuelve la hora con segundos ("18:00:00"); el campo trabaja con HH:MM.
  const [hora, setHora] = React.useState(iniciales.hora_corte.slice(0, 5));
  const [dias, setDias] = React.useState(String(iniciales.dias_maximos));
  const [feriados, setFeriados] = React.useState(() => [...iniciales.feriados].sort());
  const [nuevoFeriado, setNuevoFeriado] = React.useState('');
  const [feriadosGuardados, setFeriadosGuardados] = React.useState(feriados);
  const [promo, setPromo] = React.useState(iniciales.promo_activa);
  const [guardando, setGuardando] = React.useState(false);

  const agregar = () => {
    if (!nuevoFeriado) return;
    setFeriados((f) => conFeriado(f, nuevoFeriado));
    setNuevoFeriado('');
  };

  const guardar = async () => {
    const diasMaximos = enteroPositivo(dias);
    if (!hora) return void toast.error('Indica la hora de corte');
    if (diasMaximos === null || diasMaximos > 60) return void toast.error('Los días máximos deben estar entre 1 y 60');
    // Una fecha elegida sin pulsar «Agregar» también se guarda.
    const lista = conFeriado(feriados, nuevoFeriado);
    setFeriados(lista);
    setNuevoFeriado('');
    setGuardando(true);
    try {
      await pedidosWebApi.guardarAjustes(businessId, { hora_corte: hora, dias_maximos: diasMaximos, feriados: lista, promo_activa: promo });
      setFeriadosGuardados(lista);
      toast.success('Guardado');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'No se pudieron guardar los ajustes');
    } finally {
      setGuardando(false);
    }
  };

  return (
    <>
      <h2 style={tituloSeccion}>Ajustes</h2>
      <div style={{ ...tarjeta, padding: '4px 16px 12px' }}>
        <label style={filaAjuste}>
          <span>
            Promo paga 5, lleva 6
            <span style={{ display: 'block', fontSize: 13, color: IOS.secundario }}>Por cada 6 empanadas que entran, una gratis</span>
          </span>
          <Switch checked={promo} onCheckedChange={setPromo} />
        </label>
        <label style={filaAjuste}>
          Hora de corte
          <input type="time" value={hora} onChange={(e) => setHora(e.target.value)} style={{ ...campo, width: 130 }} />
        </label>
        <label style={filaAjuste}>
          Días máximos
          <input type="number" inputMode="numeric" min={1} max={60} step={1} value={dias}
            onChange={(e) => setDias(e.target.value)} style={{ ...campo, width: 130 }} />
        </label>

        <p style={{ fontSize: 16, color: IOS.texto, padding: '10px 0 4px' }}>Feriados</p>
        {feriados.map((fecha) => (
          <div key={fecha} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, padding: '6px 0' }}>
            <span style={{ fontSize: 16, color: IOS.texto }}>{fechaLarga(fecha)}</span>
            <button type="button" onClick={() => setFeriados((f) => f.filter((x) => x !== fecha))} className="boton-ios"
              style={{ border: 'none', background: 'transparent', color: IOS.rojo, fontSize: 15, cursor: 'pointer', padding: 4 }}>
              Quitar
            </button>
          </div>
        ))}
        <div style={{ display: 'flex', gap: 8, marginTop: 4 }}>
          <input type="date" aria-label="Fecha del feriado" value={nuevoFeriado}
            onChange={(e) => setNuevoFeriado(e.target.value)} style={{ ...campo, flex: 1, minWidth: 0 }} />
          <button type="button" onClick={agregar} disabled={!nuevoFeriado} className="boton-ios"
            style={{ ...botonPrimario, height: 40, padding: '0 16px', fontSize: 15, opacity: nuevoFeriado ? 1 : 0.5 }}>
            Agregar
          </button>
        </div>
      </div>

      {feriados.join() !== feriadosGuardados.join() && (
        <p role="status" style={{ textAlign: 'center', fontSize: 13, color: IOS.secundario, marginTop: 12 }}>Cambios sin guardar</p>
      )}
      <button type="button" onClick={guardar} disabled={guardando} className="boton-ios"
        style={{ ...botonPrimario, width: '100%', height: 50, marginTop: 14, opacity: guardando ? 0.6 : 1 }}>
        Guardar ajustes
      </button>
    </>
  );
}

const columna: React.CSSProperties = { maxWidth: 640, margin: '0 auto' };

const tarjeta: React.CSSProperties = { background: IOS.tarjeta, borderRadius: 12, overflow: 'hidden' };

const tituloSeccion: React.CSSProperties = {
  fontSize: 13, color: IOS.secundario, textTransform: 'uppercase', padding: '0 16px 6px', marginTop: 24,
};

const notaSeccion: React.CSSProperties = { fontSize: 13, color: IOS.secundario, padding: '6px 16px 0', lineHeight: 1.4 };
const vacio: React.CSSProperties = { textAlign: 'center', padding: 24, fontSize: 15, color: IOS.secundario };

const separador: React.CSSProperties = { height: 0.5, background: IOS.separador, marginLeft: 16 };

// 16px o más: con menos, iOS hace zoom al enfocar.
const campo: React.CSSProperties = {
  width: '100%', height: 40, borderRadius: 10, border: 'none', background: IOS.fondo,
  color: IOS.texto, fontSize: 16, padding: '0 12px',
};

const filaAjuste: React.CSSProperties = {
  display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12,
  fontSize: 16, color: IOS.texto, padding: '8px 0',
};

const botonRedondo: React.CSSProperties = {
  width: 36, height: 36, borderRadius: 18, flexShrink: 0,
  display: 'flex', alignItems: 'center', justifyContent: 'center',
  background: 'rgba(255,255,255,0.18)', border: 'none', cursor: 'pointer',
};

const botonOrden: React.CSSProperties = {
  width: 36, height: 36, borderRadius: 10, border: 'none', background: IOS.fondo, color: IOS.azul,
  display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer',
};

const botonPrimario: React.CSSProperties = {
  height: 44, borderRadius: 12, border: 'none', background: IOS.azul, color: '#fff',
  fontSize: 17, fontWeight: 600, cursor: 'pointer',
};
