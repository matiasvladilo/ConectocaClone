import { useState, useEffect } from 'react';
import {
    Dialog,
    DialogContent,
    DialogHeader,
    DialogTitle,
    DialogFooter,
} from './ui/dialog';
import { Input } from './ui/input';
import { Label } from './ui/label';
import { Textarea } from './ui/textarea';
import { ScrollArea } from './ui/scroll-area';
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from './ui/select';
import {
    Plus,
    Minus,
    Trash2,
    Save,
    X,
    Search,
    AlertCircle,
    Edit,
    Calendar
} from 'lucide-react';
import { toast } from 'sonner';
import { Order } from '../App';
import { productsAPI, ordersAPI, categoriesAPI, type Product as APIProduct, type Category } from '../utils/api';
import { formatCLP } from '../utils/format';
import { Badge } from './ui/badge';
import { Separator } from './ui/separator';
import { canEditOrder } from '../utils/orderPermissions';
import { productoUsaLotes } from '../utils/productLots';
import { estaActivo } from '../utils/productoPausado';


interface EditOrderDialogProps {
    isOpen: boolean;
    onClose: () => void;
    order: Order;
    accessToken: string;
    userRole?: string;
    onOrderUpdated: () => void;
}

interface OrderItem {
    productId: string;
    name: string;
    quantity: number;
    price: number;
    originalQuantity: number; // To track changes
}

// Paleta de sistema de iOS (la misma familia que el resto de la app).
const IOS = {
    fondo: '#F2F2F7',
    tarjeta: '#FFFFFF',
    texto: '#000000',
    secundario: '#8E8E93',
    separador: 'rgba(60, 60, 67, 0.18)',
    relleno: 'rgba(118, 118, 128, 0.12)',
    azul: '#007AFF',
};

export function EditOrderDialog({
    isOpen,
    onClose,
    order,
    accessToken,
    userRole,
    onOrderUpdated
}: EditOrderDialogProps) {
    const [isLoading, setIsLoading] = useState(false);
    const [isSaving, setIsSaving] = useState(false);
    const [products, setProducts] = useState<APIProduct[]>([]);
    const [categories, setCategories] = useState<Category[]>([]);
    const [orderItems, setOrderItems] = useState<OrderItem[]>([]);
    const [notes, setNotes] = useState('');
    const [deadline, setDeadline] = useState('');
    const [searchTerm, setSearchTerm] = useState('');
    const [selectedProductToAdd, setSelectedProductToAdd] = useState<string>('');
    const [decimalInputs, setDecimalInputs] = useState<Record<string, string>>({});
    // Precio real (promedio ponderado de lotes FIFO) por producto, igual que en
    // NewOrderForm: price × quantity es una estimación con el precio de
    // catálogo, y puede quedar lejos del cobro real si la cantidad editada
    // cruza dos lotes de costo distinto.
    const [lotPreviews, setLotPreviews] = useState<Record<string, { quantity: number; precioUnitario: number; total: number }>>({});
    // Evita que el primer render (antes de que initializeForm corra) muestre
    // "Sin productos" para un pedido que en realidad sí tiene productos.
    const [isInitialized, setIsInitialized] = useState(false);

    // Initialize form when order changes or dialog opens
    useEffect(() => {
        if (isOpen && order) {
            initializeForm();
            loadProducts();
            loadCategories();
            setLotPreviews({});
        } else {
            setIsInitialized(false);
        }
    }, [isOpen, order]);

    // Previsualización del precio real de lotes FIFO para las líneas en
    // alcance de costeo por lotes. Usa previewLotPriceEdicion (no
    // previewLotPrice, el de NewOrderForm): simula contra el desglose que
    // este pedido YA tiene reservado, no contra los lotes "vivos" desde cero
    // — si no, un producto cuyo lote más viejo este mismo pedido ya agotó
    // mostraría el costo del lote siguiente para esas mismas unidades.
    // Debounce de 300ms para no disparar una consulta por cada click de +/-.
    useEffect(() => {
        if (categories.length === 0 || orderItems.length === 0) return;

        const itemsEnLotes = orderItems.filter(item => {
            const productDef = products.find(p => p.id === item.productId);
            return productDef ? productoUsaLotes(productDef, categories) : false;
        });
        if (itemsEnLotes.length === 0) return;

        const timeoutId = setTimeout(() => {
            itemsEnLotes.forEach(item => {
                const cantidad = item.quantity;
                productsAPI.previewLotPriceEdicion(accessToken, order.id, item.productId, cantidad)
                    .then(preview => {
                        if (!preview) return;
                        setLotPreviews(prev => ({ ...prev, [item.productId]: { quantity: cantidad, ...preview } }));
                    })
                    .catch(() => {}); // Fallo silencioso: se sigue mostrando price × quantity.
            });
        }, 300);

        return () => clearTimeout(timeoutId);
    }, [orderItems, categories, products, accessToken, order.id]);

    const loadProducts = async () => {
        try {
            setIsLoading(true);
            const allProducts = await productsAPI.getAll(accessToken);
            setProducts(allProducts);
        } catch (error) {
            console.error('Error loading products:', error);
            toast.error('Error al cargar productos');
        } finally {
            setIsLoading(false);
        }
    };

    const loadCategories = async () => {
        try {
            const data = await categoriesAPI.getAll(accessToken);
            setCategories(data);
        } catch (error) {
            console.error('Error loading categories:', error);
        }
    };

    const initializeForm = () => {
        // Map existing products to editable items
        const items = order.products?.map(p => ({
            productId: p.productId,
            name: p.name,
            quantity: p.quantity,
            price: p.price,
            originalQuantity: p.quantity
        })) || [];

        setOrderItems(items);
        setNotes(order.notes || '');
        // Normalize deadline to YYYY-MM-DD for the date input
        const dl = order.deadline ? order.deadline.split('T')[0] : '';
        setDeadline(dl);
        setIsInitialized(true);
    };

    const handleQuantityChange = (productId: string, delta: number) => {
        setOrderItems(prev => prev.map(item => {
            if (item.productId === productId) {
                const productDef = products.find(p => p.id === productId);
                const allowDecimal = (productDef as any)?.allowDecimal === true;
                const min = allowDecimal ? 0.5 : 1;
                const newQuantity = Math.max(min, Math.round((item.quantity + delta) * 1000) / 1000);
                return { ...item, quantity: newQuantity };
            }
            return item;
        }));
    };

    const handleRemoveItem = (productId: string) => {
        setOrderItems(prev => prev.filter(item => item.productId !== productId));
    };

    const handleAddProduct = () => {
        if (!selectedProductToAdd) return;

        const product = products.find(p => p.id === selectedProductToAdd);
        if (!product) return;

        // Check if already in order
        if (orderItems.some(item => item.productId === product.id)) {
            toast.warning('El producto ya está en el pedido');
            return;
        }

        setOrderItems(prev => [...prev, {
            productId: product.id,
            name: product.name,
            quantity: 1,
            price: product.price,
            originalQuantity: 0 // New item, so original quantity is 0
        }]);

        setSelectedProductToAdd('');
        toast.success('Producto agregado');
    };

    // Si hay una previsualización vigente para la cantidad actual del item, usa
    // el precio real de lotes FIFO; si no (todavía no llegó, o el producto no
    // está en alcance), cae a price × quantity como antes.
    const getItemUnitPrice = (item: OrderItem): number => {
        const preview = lotPreviews[item.productId];
        return preview && preview.quantity === item.quantity ? preview.precioUnitario : item.price;
    };

    const getItemTotal = (item: OrderItem): number => {
        const preview = lotPreviews[item.productId];
        return preview && preview.quantity === item.quantity ? preview.total : item.price * item.quantity;
    };

    const isPrecioMixto = (item: OrderItem): boolean => {
        const preview = lotPreviews[item.productId];
        return !!preview && preview.quantity === item.quantity && preview.precioUnitario !== item.price;
    };

    const calculateTotal = () => {
        return orderItems.reduce((sum, item) => sum + getItemTotal(item), 0);
    };

    const handleSave = async () => {
        if (!canEditOrder(userRole, order.notes)) {
            toast.error('No tienes permiso para editar este pedido');
            return;
        }

        if (orderItems.length === 0) {
            toast.error('El pedido debe tener al menos un producto');
            return;
        }

        try {
            setIsSaving(true);

            const enrichedProducts = orderItems.map(item => {
                const productDef = products.find(p => p.id === item.productId);
                const existingItem = order.products?.find(p => p.productId === item.productId);
                return {
                    productId: item.productId,
                    name: item.name,
                    quantity: item.quantity,
                    price: item.price,
                    productionAreaId: productDef?.productionAreaId || (existingItem as any)?.productionAreaId || null,
                    areaStatus: (existingItem as any)?.areaStatus || 'pending'
                };
            });

            if (enrichedProducts.length === 0) {
                console.error('Error Crítico: Intentando guardar pedido sin productos. Abortando.');
                toast.error('Error interno: Lista de productos vacía. No se guardaron cambios.');
                setIsSaving(false);
                return;
            }

            await ordersAPI.updateWithStock(accessToken, order.id, {
                products: enrichedProducts,
                total: calculateTotal(),
                notes,
                deadline: deadline || order.deadline,
                customerName: order.customerName,
                deliveryAddress: order.deliveryAddress,
            });

            toast.success('Pedido actualizado correctamente');
            onOrderUpdated();
            onClose();

        } catch (error: any) {
            console.error('Error updating order:', error);
            toast.error(error.message || 'Error al actualizar: verifica la conexión');
        } finally {
            setIsSaving(false);
        }
    };

    // Este selector es el segundo camino para meter un producto en un pedido
    // (el otro es NewOrderForm), así que también excluye los pausados. El
    // filtro está solo acá y no sobre `products`: las líneas que YA están en el
    // pedido siguen leyendo de esa lista para su precio y su stock, y un
    // producto pausado después de armarse el pedido se tiene que poder
    // despachar y editar igual.
    const filteredProducts = products.filter(p =>
        estaActivo(p) &&
        p.name.toLowerCase().includes(searchTerm.toLowerCase()) &&
        !orderItems.some(item => item.productId === p.id)
    );

    return (
        <Dialog open={isOpen} onOpenChange={(open) => !isSaving && !open && onClose()}>
            <DialogContent
                className="max-w-3xl max-h-[90vh] flex flex-col p-0 gap-0"
                style={{ background: IOS.fondo, borderRadius: 14, overflow: 'hidden' }}
            >
                <DialogHeader
                    style={{
                        padding: 16,
                        borderBottom: `0.5px solid ${IOS.separador}`,
                        background: IOS.tarjeta,
                    }}
                >
                    <DialogTitle className="flex items-center gap-2" style={{ fontSize: 17, fontWeight: 600, color: IOS.texto }}>
                        <Edit className="w-5 h-5 text-blue-600" />
                        Editar Pedido #{order.id.slice(0, 8)}
                    </DialogTitle>
                </DialogHeader>

                <div className="flex-1 overflow-y-auto p-6 space-y-6">
                    {/* Add Product Section */}
                    <div style={{ background: IOS.tarjeta, borderRadius: 14, padding: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
                        <Label style={{ fontSize: 13, fontWeight: 600, color: IOS.secundario, textTransform: 'uppercase', letterSpacing: 0.2 }}>
                            Agregar Producto
                        </Label>
                        <div className="flex gap-2">
                            <div className="relative flex-1">
                                <Search className="absolute h-4 w-4" style={{ color: IOS.secundario, left: 10, top: 10 }} />
                                <Select
                                    value={selectedProductToAdd}
                                    onValueChange={setSelectedProductToAdd}
                                >
                                    <SelectTrigger
                                        className="w-full pl-9"
                                        style={{ height: 44, borderRadius: 10, background: IOS.relleno, border: 'none' }}
                                    >
                                        <SelectValue placeholder="Seleccionar producto..." />
                                    </SelectTrigger>
                                    <SelectContent>
                                        <div className="p-2 border-b">
                                            <Input
                                                placeholder="Buscar..."
                                                value={searchTerm}
                                                onChange={(e) => setSearchTerm(e.target.value)}
                                                onKeyDown={(e) => e.stopPropagation()}
                                                style={{ height: 44, borderRadius: 10, background: IOS.relleno, border: 'none' }}
                                                autoFocus
                                            />
                                        </div>
                                        <ScrollArea className="h-60">
                                            {filteredProducts.map((product) => (
                                                <SelectItem key={product.id} value={product.id}>
                                                    <div className="flex justify-between w-full gap-4">
                                                        <span>{product.name}</span>
                                                        <span style={{ color: IOS.secundario }}>{formatCLP(product.price)}</span>
                                                    </div>
                                                </SelectItem>
                                            ))}
                                            {filteredProducts.length === 0 && (
                                                <div className="p-2 text-sm text-center" style={{ color: IOS.secundario }}>No encontrado</div>
                                            )}
                                        </ScrollArea>
                                    </SelectContent>
                                </Select>
                            </div>
                            <button
                                type="button"
                                onClick={handleAddProduct}
                                disabled={!selectedProductToAdd}
                                style={{
                                    height: 44, borderRadius: 10, border: 'none', padding: '0 16px',
                                    background: IOS.azul, color: '#fff',
                                    display: 'flex', alignItems: 'center', gap: 6,
                                    fontSize: 15, fontWeight: 600,
                                    cursor: !selectedProductToAdd ? 'default' : 'pointer',
                                    opacity: !selectedProductToAdd ? 0.5 : 1,
                                }}
                            >
                                <Plus className="w-4 h-4" />
                                Agregar
                            </button>
                        </div>
                    </div>

                    {/* Order Items List */}
                    <div style={{ background: IOS.tarjeta, borderRadius: 14, overflow: 'hidden' }}>
                        {!isInitialized ? null : orderItems.length === 0 ? (
                            <div style={{ padding: '32px 16px', textAlign: 'center' }}>
                                <AlertCircle style={{ width: 28, height: 28, color: IOS.secundario, margin: '0 auto 8px' }} />
                                <p style={{ fontSize: 16, fontWeight: 600, color: IOS.texto }}>Sin productos</p>
                                <p style={{ fontSize: 14, color: IOS.secundario, marginTop: 4 }}>
                                    Agregá al menos uno para poder guardar los cambios.
                                </p>
                            </div>
                        ) : orderItems.map((item, index) => {
                            const productDef = products.find(p => p.id === item.productId);
                            const allowDecimal = (productDef as any)?.allowDecimal === true;
                            const step = allowDecimal ? 0.5 : 1;
                            return (
                                <div key={item.productId}>
                                    {index > 0 && <div style={{ height: 0.5, background: IOS.separador, marginLeft: 16 }} />}
                                    <div style={{ display: 'flex', alignItems: 'center', gap: 12, minHeight: 44, padding: '10px 16px' }}>
                                        <div className="flex-1 min-w-0">
                                            <div className="flex items-center gap-2">
                                                <span style={{ fontSize: 16, color: IOS.texto }}>{item.name}</span>
                                                {item.originalQuantity === 0 && (
                                                    <Badge variant="outline" className="bg-green-50 text-green-700 border-green-200 text-[10px]">
                                                        Nuevo
                                                    </Badge>
                                                )}
                                            </div>
                                            {isPrecioMixto(item) && (
                                                <div style={{ fontSize: 11, color: IOS.azul, marginTop: 2 }}>
                                                    Cruza stock de distinto costo: precio promedio
                                                </div>
                                            )}
                                            <div style={{ fontSize: 15, color: IOS.secundario, marginTop: 2 }}>
                                                {formatCLP(getItemUnitPrice(item))} c/u
                                            </div>
                                        </div>

                                        <div className="flex items-center gap-2 flex-shrink-0">
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    setDecimalInputs(prev => { const n = { ...prev }; delete n[item.productId]; return n; });
                                                    handleQuantityChange(item.productId, -step);
                                                }}
                                                style={{
                                                    width: 28, height: 28, borderRadius: '50%', border: 'none',
                                                    background: IOS.relleno, display: 'flex', alignItems: 'center', justifyContent: 'center',
                                                    cursor: 'pointer', flexShrink: 0,
                                                }}
                                            >
                                                <Minus className="w-3 h-3" style={{ color: IOS.texto }} />
                                            </button>
                                            {allowDecimal ? (
                                                <input
                                                    type="text"
                                                    inputMode="decimal"
                                                    value={decimalInputs[item.productId] ?? item.quantity}
                                                    onChange={(e) => {
                                                        const raw = e.target.value.replace(',', '.');
                                                        if (!/^[\d]*\.?[\d]*$/.test(raw)) return;
                                                        setDecimalInputs(prev => ({ ...prev, [item.productId]: raw }));
                                                        const parsed = parseFloat(raw);
                                                        if (!isNaN(parsed) && parsed > 0) {
                                                            setOrderItems(prev => prev.map(i =>
                                                                i.productId === item.productId ? { ...i, quantity: Math.round(parsed * 1000) / 1000 } : i
                                                            ));
                                                        }
                                                    }}
                                                    onBlur={() => setDecimalInputs(prev => { const n = { ...prev }; delete n[item.productId]; return n; })}
                                                    className="w-14 text-center text-sm"
                                                    style={{ border: 'none', background: IOS.relleno, borderRadius: 8, padding: '4px 2px', color: IOS.texto }}
                                                />
                                            ) : (
                                                <span style={{ width: 24, textAlign: 'center', fontSize: 15, color: IOS.texto }}>{item.quantity}</span>
                                            )}
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    setDecimalInputs(prev => { const n = { ...prev }; delete n[item.productId]; return n; });
                                                    handleQuantityChange(item.productId, step);
                                                }}
                                                style={{
                                                    width: 28, height: 28, borderRadius: '50%', border: 'none',
                                                    background: IOS.relleno, display: 'flex', alignItems: 'center', justifyContent: 'center',
                                                    cursor: 'pointer', flexShrink: 0,
                                                }}
                                            >
                                                <Plus className="w-3 h-3" style={{ color: IOS.texto }} />
                                            </button>
                                        </div>

                                        <div style={{ minWidth: 90, whiteSpace: 'nowrap', textAlign: 'right', fontSize: 15, fontWeight: 600, color: IOS.texto, flexShrink: 0 }}>
                                            {formatCLP(getItemTotal(item))}
                                        </div>

                                        <button
                                            type="button"
                                            onClick={() => handleRemoveItem(item.productId)}
                                            style={{
                                                width: 28, height: 28, borderRadius: '50%', border: 'none',
                                                background: 'rgba(255, 59, 48, 0.12)', display: 'flex', alignItems: 'center', justifyContent: 'center',
                                                cursor: 'pointer', flexShrink: 0,
                                            }}
                                        >
                                            <Trash2 className="w-3.5 h-3.5" style={{ color: '#FF3B30' }} />
                                        </button>
                                    </div>
                                </div>
                            );
                        })}
                    </div>

                    {/* Totals & Notes */}
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                        <div className="space-y-4">
                            <div className="space-y-2">
                                <Label htmlFor="deadline" className="flex items-center gap-1.5" style={{ color: IOS.texto }}>
                                    <Calendar className="w-4 h-4" style={{ color: IOS.secundario }} />
                                    Fecha de entrega
                                </Label>
                                <Input
                                    id="deadline"
                                    type="date"
                                    value={deadline}
                                    onChange={(e) => setDeadline(e.target.value)}
                                    style={{ height: 44, borderRadius: 10, background: IOS.relleno, border: 'none' }}
                                />
                            </div>
                            <div className="space-y-2">
                                <Label htmlFor="notes" style={{ color: IOS.texto }}>Notas del Pedido</Label>
                                <Textarea
                                    id="notes"
                                    placeholder="Instrucciones especiales..."
                                    value={notes}
                                    onChange={(e) => setNotes(e.target.value)}
                                    className="resize-none"
                                    style={{ minHeight: 80, borderRadius: 10, background: IOS.relleno, border: 'none' }}
                                />
                            </div>
                        </div>
                        <div style={{ background: IOS.tarjeta, borderRadius: 14, padding: 16, display: 'flex', flexDirection: 'column', gap: 12, height: 'fit-content' }}>
                            <div className="flex justify-between" style={{ fontSize: 14 }}>
                                <span style={{ color: IOS.secundario }}>Items ({orderItems.length})</span>
                                <span style={{ color: IOS.texto }}>{orderItems.reduce((acc, item) => acc + item.quantity, 0)} unidades</span>
                            </div>
                            <Separator style={{ background: IOS.separador, height: 0.5 }} />
                            <div className="flex justify-between items-center">
                                <span style={{ fontSize: 17, fontWeight: 700, color: IOS.texto }}>Total</span>
                                <span style={{ fontSize: 17, fontWeight: 700, color: IOS.azul }}>{formatCLP(calculateTotal())}</span>
                            </div>
                        </div>
                    </div>
                </div>

                <DialogFooter
                    style={{
                        display: 'flex', gap: 10, padding: 16,
                        borderTop: `0.5px solid ${IOS.separador}`, background: IOS.tarjeta,
                    }}
                >
                    <button
                        type="button"
                        onClick={onClose}
                        disabled={isSaving}
                        style={{
                            flex: 1, height: 48, borderRadius: 12, border: 'none',
                            background: IOS.relleno, color: IOS.azul,
                            fontSize: 17, fontWeight: 600,
                            cursor: isSaving ? 'default' : 'pointer', opacity: isSaving ? 0.5 : 1,
                        }}
                    >
                        Cancelar
                    </button>
                    <button
                        type="button"
                        onClick={handleSave}
                        disabled={isSaving || orderItems.length === 0}
                        style={{
                            flex: 1, height: 48, borderRadius: 12, border: 'none',
                            background: IOS.azul, color: '#fff',
                            fontSize: 17, fontWeight: 600,
                            display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8,
                            cursor: isSaving || orderItems.length === 0 ? 'default' : 'pointer',
                            opacity: isSaving || orderItems.length === 0 ? 0.5 : 1,
                        }}
                    >
                        {isSaving ? (
                            <>Guardando...</>
                        ) : (
                            <>
                                <Save className="w-4 h-4" />
                                Guardar Cambios
                            </>
                        )}
                    </button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}
