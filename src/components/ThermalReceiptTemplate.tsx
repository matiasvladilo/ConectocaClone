import React from 'react';
import { Order } from '../App';
import { formatCLP } from '../utils/format';
import { ordenarPorCategoria } from '../utils/ordenarGuia';
import logo from '../assets/logo.png';

interface ThermalReceiptTemplateProps {
    order: Order;
    businessName: string;
    businessRut: string;
    businessAddress: string;
    fontSize: number;
}

export const ThermalReceiptTemplate = ({
    order,
    businessName,
    businessRut,
    businessAddress,
    fontSize
}: ThermalReceiptTemplateProps) => {

    const formatDate = (dateString: string) => {
        if (!dateString) return '-';
        // Handle both ISO strings and Date objects if necessary, though type says string
        return new Date(dateString).toLocaleDateString('es-CL', {
            day: '2-digit',
            month: '2-digit',
            year: 'numeric'
        });
    };

    const formatTime = (dateString: string) => {
        if (!dateString) return '-';
        return new Date(dateString).toLocaleTimeString('es-CL', {
            hour: '2-digit',
            minute: '2-digit'
        });
    };

    const cantidadProductos = order.products && order.products.length > 0 ? order.products.length : 1;

    // Agrupadas por categoría: sin esto las líneas salen en el orden arbitrario
    // en que Postgres las devuelve, y dos impresiones del mismo pedido quedan
    // barajadas entre sí (pasa después de cada edición). Ver ordenarGuia.ts.
    const productos = ordenarPorCategoria(order.products || []);

    return (
        <div style={{
            fontFamily: 'Arial, sans-serif',
            fontSize: `${fontSize}px`,
            color: 'black',
            lineHeight: '1.2'
        }}>
            {/* 1. Header: Logo Left, Text Right */}
            <div style={{ display: 'flex', gap: '5px', marginBottom: '10px', alignItems: 'flex-start' }}>
                {/* Logo Area */}
                <div style={{ width: '35%', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center' }}>
                    <img
                        src={logo}
                        alt="Logo"
                        style={{
                            width: '100%',
                            maxWidth: '60px',
                            filter: 'grayscale(100%) contrast(150%)', // High contrast for thermal
                            marginBottom: '2px'
                        }}
                    />
                    <div style={{ fontSize: '10px', fontWeight: 'bold', textAlign: 'center' }}>La Oca</div>
                </div>

                {/* Business Details */}
                <div style={{ width: '65%', paddingLeft: '5px' }}>
                    <div style={{ fontWeight: 'bold', fontSize: '1.1em', lineHeight: '1.1', marginBottom: '2px' }}>
                        {businessName}
                    </div>
                    <div style={{ fontSize: '0.9em', marginBottom: '1px' }}>
                        RUT: {businessRut}
                    </div>
                    <div style={{ fontSize: '0.9em', marginBottom: '4px' }}>
                        Dirección: {businessAddress}
                    </div>

                    <div style={{ fontWeight: 'bold', fontSize: '1em', marginTop: '4px' }}>
                        GUÍA DE DESPACHO
                    </div>
                    {/* Mismo id que muestra el resto de la app ("Pedido
                        #4210C619") y que entiende el buscador. Antes salía
                        `D-4210`: 4 caracteres y con prefijo, así que buscar en
                        la app lo que decía el papel no encontraba nada. Además
                        4 caracteres no alcanzan para identificar un pedido —
                        de 6.558 pedidos, 607 compartían esos 4 con otro. */}
                    <div style={{ fontSize: '0.9em' }}>
                        ID Despacho: {order.id ? '#' + order.id.slice(0, 8).toUpperCase() : '???'}
                    </div>
                </div>
            </div>

            {/* 2. Customer Info */}
            <div style={{
                borderTop: '1px solid black',
                borderBottom: '1px solid black',
                padding: '5px 0',
                marginBottom: '10px',
                fontSize: '0.95em'
            }}>
                <div style={{ display: 'flex', marginBottom: '2px' }}>
                    <span style={{ fontWeight: 'bold', width: '70px' }}>Cliente:</span>
                    <span>{order.customerName}</span>
                </div>
                <div style={{ display: 'flex', marginBottom: '2px' }}>
                    <span style={{ fontWeight: 'bold', width: '70px' }}>Dirección:</span>
                    <span>{order.deliveryAddress || '-'}</span>
                </div>
                <div style={{ display: 'flex', marginBottom: '2px' }}>
                    <span style={{ fontWeight: 'bold', width: '70px' }}>Pedido:</span>
                    <span>{formatDate(order.createdAt || order.date)}</span>
                </div>
                <div style={{ display: 'flex', marginBottom: '2px' }}>
                    <span style={{ fontWeight: 'bold', width: '70px' }}>Hora:</span>
                    <span>{formatTime(order.createdAt || order.date)}</span>
                </div>
                <div style={{ display: 'flex', marginBottom: '2px' }}>
                    <span style={{ fontWeight: 'bold', width: '70px' }}>Despacho:</span>
                    <span style={{ fontWeight: 'bold' }}>
                        {order.deadline ? formatDate(order.deadline + 'T12:00:00') : '-'}
                    </span>
                </div>
                {order.notes && (
                    <div style={{ display: 'flex', marginTop: '2px' }}>
                        <span style={{ fontWeight: 'bold', width: '70px' }}>Obs:</span>
                        <span style={{ flex: 1, whiteSpace: 'pre-wrap' }}>{order.notes}</span>
                    </div>
                )}
            </div>

            {/* 3. Products Table.
                Los productos van numerados a propósito: en un pedido largo es
                la única forma de ver de un vistazo si la guía salió completa
                (el conteo del pie tiene que coincidir con el último número). */}
            <table style={{ width: '100%', borderCollapse: 'collapse', marginBottom: '10px', fontSize: '0.9em' }}>
                <thead>
                    <tr style={{ borderBottom: '1px solid black' }}>
                        <th style={{ textAlign: 'right', padding: '2px 4px 2px 0', width: '22px' }}>#</th>
                        <th style={{ textAlign: 'left', padding: '2px' }}>Producto</th>
                        <th style={{ textAlign: 'center', padding: '2px', width: '40px' }}>Cant.</th>
                        <th style={{ textAlign: 'right', padding: '2px', width: '60px' }}>Subtotal</th>
                    </tr>
                </thead>
                <tbody>
                    {productos.length > 0 ? (
                        productos.map((p, i) => (
                            <tr key={i} style={{ borderBottom: '1px dotted #ccc' }}>
                                <td style={{ padding: '4px 4px 4px 0', textAlign: 'right', verticalAlign: 'top', color: '#555' }}>
                                    {i + 1}
                                </td>
                                <td style={{ padding: '4px 2px', verticalAlign: 'top' }}>
                                    {p.name}
                                </td>
                                <td style={{ padding: '4px 2px', textAlign: 'center', verticalAlign: 'top' }}>
                                    {p.quantity}
                                </td>
                                <td style={{ padding: '4px 2px', textAlign: 'right', verticalAlign: 'top' }}>
                                    {formatCLP(p.price * p.quantity)}
                                </td>
                            </tr>
                        ))
                    ) : (
                        <tr>
                            <td style={{ padding: '4px 4px 4px 0', textAlign: 'right', color: '#555' }}>1</td>
                            <td style={{ padding: '4px 2px' }}>{order.productName}</td>
                            <td style={{ padding: '4px 2px', textAlign: 'center' }}>{order.quantity}</td>
                            <td style={{ padding: '4px 2px', textAlign: 'right' }}>{formatCLP(order.total || 0)}</td>
                        </tr>
                    )}
                </tbody>
            </table>

            {/* 4. Total y cierre. El conteo y el "FIN DE GUÍA" son el control
                de que no se cortó nada: si falta el cierre, falta papel. */}
            <div style={{ textAlign: 'right', fontWeight: 'bold', fontSize: '1.2em' }}>
                Total: {formatCLP(order.total || 0)}
            </div>
            <div style={{ textAlign: 'right', fontSize: '0.85em', marginTop: '2px' }}>
                {cantidadProductos} {cantidadProductos === 1 ? 'producto' : 'productos'} en esta guía
            </div>
            <div style={{
                textAlign: 'center',
                fontWeight: 'bold',
                fontSize: '0.9em',
                letterSpacing: '0.08em',
                margin: '12px 0 18px'
            }}>
                — FIN DE GUÍA —
            </div>

            {/* 5. Footer / Signature */}
            <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '30px' }}>
                <div style={{ textAlign: 'center', width: '120px' }}>
                    <div style={{ fontSize: '0.8em', color: '#666', marginBottom: '25px' }}>Firma Empresa:</div>
                    <div style={{ borderTop: '1px solid black', paddingTop: '2px', fontSize: '0.8em' }}>
                        Recibí Conforme
                    </div>
                </div>
            </div>
        </div>
    );
};
