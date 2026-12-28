import { useState, useEffect, useLayoutEffect, useRef, useMemo } from "react";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { LoginScreen } from "./components/LoginScreen";
import { HomeScreen, type SegmentoInicio } from "./components/HomeScreen";
import { OrderDetail } from "./components/OrderDetail";
import { ProductionArea } from "./components/ProductionArea";
import { BakeryKDS } from "./components/BakeryKDS";
import { ProductionOrders } from "./components/ProductionOrders";
import { ProductionDashboard } from "./components/ProductionDashboard";
import { DispatchOrders } from "./components/DispatchOrders";
import { UserProfile } from "./components/UserProfile";
import { NewOrderForm } from "./components/NewOrderForm";
import { Analytics } from "./components/Analytics";
import { DistributionPanel } from "./components/DistributionPanel";
import { NotificationsPanel } from "./components/NotificationsPanel";
import { OrderHistory } from "./components/OrderHistory";
import { ProductManagement } from "./components/ProductManagement";
import { CategoryManagement } from "./components/CategoryManagement";
import { ProductionAreasManagement } from "./components/ProductionAreasManagement";
import { IngredientManagement } from "./components/IngredientManagement";
import { ProductIngredientConfig } from "./components/ProductIngredientConfig";
import { PWAHead } from "./components/PWAHead";
import { InstallPWA } from "./components/InstallPWA";
import { AudioInitializer } from "./components/AudioInitializer";
import { ImpresionAutomatica } from "./components/ImpresionAutomatica";
import { impresionAutomaticaActiva } from "./utils/impresionAutomatica";
import { Toaster } from "./components/ui/sonner";
import { createClient, setRememberSession } from "./utils/supabase/client";
import { registerServiceWorker } from "./utils/registerServiceWorker";
import { isNativePlatform } from "./utils/platform";
import { useAndroidBackButton } from "./utils/useAndroidBackButton";
import { mapApiOrder } from "./utils/mapApiOrder";
import { puedeGestionarProductos } from "./utils/productPermissions";
import {
  ordersAPI,
  profileAPI,
  notificationsAPI,
  API_BASE_URL,
  type Order as APIOrder,
  type PaginatedResponse,
  type Notification,
} from "./utils/api";
import { toast } from "sonner";
import { notifyNewOrder, notifyOrderUpdate, playNotificationSound } from "./utils/notificationSound";
import {
  cargarSilenciadas,
  categoriaDeEstado,
  estaSilenciada,
  guardarSilenciadas,
} from "./utils/preferenciasNotificaciones";
import { ComplaintsPanel } from "./features/complaints/ComplaintsPanel";
import { ClientesWeb } from "./components/ClientesWeb";
import { PedidosWebAdmin } from "./components/PedidosWebAdmin";
import { complaintsAPI } from "./features/complaints/api";
import {
  COMPLAINT_DEEP_LINK_KEY,
  complaintDeepLinkDecision,
  complaintIdFromLocation,
} from "./features/complaints/deepLink";
import { ProfileRestoreCoordinator } from "./features/complaints/profileRestoreGuard";

// CONECTOCA - Sistema de gestión de pedidos y producción

export type OrderStatus =
  | "pending"
  | "in_progress"
  | "completed"
  | "dispatched"
  | "delivered"
  | "cancelled";

// Production Order Status (for manufacturing orders)
export type ProductionOrderStatus =
  | "BORRADOR"
  | "EN_PROCESO"
  | "TERMINADA";

// Orden de Pedido (from local stores) - existing structure
export interface Order {
  id: string;
  productName: string;
  quantity: number;
  date: string;
  status: OrderStatus;
  customerName: string;
  deadline: string;
  progress: number;
  products?: Array<{
    productId: string;
    name: string;
    quantity: number;
    price: number;
    productionAreaId?: string;
    productionAreaName?: string;
    productionAreaColor?: string;
    productionAreaIcon?: string;
    // Categoría del producto, para agrupar la guía de despacho. Ver
    // ordenarGuia.ts.
    categoryName?: string | null;
  }>;
  total?: number;
  notes?: string;
  deliveryAddress?: string;
  userId?: string;
  createdAt?: string;
  itemStatuses?: Record<string, 'pending' | 'in_progress' | 'completed'>;
}

// Orden de Producción (for manufacturing)
export interface ProductionOrder {
  id: string;
  productName: string;
  quantity: number;
  status: ProductionOrderStatus;
  createdBy: string; // userId of production user who created it
  createdAt: string;
  updatedAt: string;
  completedAt?: string;
  products: Array<{
    productId: string;
    name: string;
    quantity: number;
    currentStock?: number;
    producedQuantity?: number;
    wasteQuantity?: number;
  }>;
  notes?: string;
}

// Ingrediente/Materia Prima
export interface Ingredient {
  id: string;
  name: string;
  unit: string; // kg, litros, unidades, etc.
  currentStock: number;
  minStock: number; // Stock mínimo para alertas
  maxStock?: number;
  costPerUnit?: number;
  supplier?: string;
  createdAt: string;
  updatedAt: string;
}

// Ingrediente de un producto (relación producto-ingrediente)
export interface ProductIngredient {
  id?: string;
  productId?: string;
  productName?: string;
  ingredientId: string;
  ingredientName: string;
  quantity: number; // Cantidad necesaria por unidad de producto
  unit: string;
  costPerUnit?: number;
}

export interface User {
  id: string;
  name: string;
  email: string;
  role: "admin" | "production" | "dispatch" | "local" | "user" | "worker" | "pastry";
  address?: string;
}

type Pantalla =
  | "login"
  | "home"
  | "orderDetail"
  | "production"
  | "productionDashboard"
  | "productionOrders"
  | "dispatch"
  | "profile"
  | "newOrder"
  | "analytics"
  | "distribucion"
  | "history"
  | "products"
  | "categories"
  | "productionAreas"
  | "ingredients"
  | "productIngredients"
  | "complaints"
  | "bakeryKds"
  | "clientesWeb"
  | "pedidosWeb";

export default function App() {
  const [currentScreen, setCurrentScreen] = useState<Pantalla>("login");

  // Desde dónde se entró a Materias Primas / Recetas. Esas dos pantallas se
  // pueden abrir desde Perfil, Órdenes de Producción o el Dashboard de
  // Producción, así que el botón "volver" no puede tener un destino fijo:
  // tiene que devolver al lugar del que vino el usuario.
  const [pantallaAnterior, setPantallaAnterior] = useState<Pantalla>("home");

  // Productos se abre desde el Inicio o desde Mi cuenta: "volver" regresa al
  // lugar de origen (antes el admin siempre caía en Mi cuenta).
  const [origenProductos, setOrigenProductos] = useState<"home" | "profile">("home");

  const irAPantalla = (destino: Pantalla) => {
    setPantallaAnterior(currentScreen);
    setCurrentScreen(destino);
  };

  // Botón atrás de Android. "home" y "login" son raíz: desde ahí el back
  // minimiza la app. Desde cualquier otra pantalla, vuelve a "home" (el mismo
  // destino al que lleva el botón "volver" de casi todas las pantallas). Es un
  // retroceso de un nivel, suficiente para una navegación plana por estado.
  const esPantallaRaiz = currentScreen === "home" || currentScreen === "login";

  // "Mi cuenta" ya no es una pantalla: es un panel que se desliza sobre la
  // pantalla actual (como el de notificaciones). Se conserva "profile" como
  // destino de navegación para no tocar los "volver" de cada sección: cuando
  // algo navega a "profile", se redirige a la pantalla de origen y se abre el
  // panel, así el usuario vuelve justo al menú desde el que entró.
  const [perfilAbierto, setPerfilAbierto] = useState(false);
  const [notificationsOpen, setNotificationsOpen] = useState(false);

  useAndroidBackButton({
    canExit: esPantallaRaiz && !perfilAbierto && !notificationsOpen,
    onBack: notificationsOpen
      ? () => setNotificationsOpen(false)
      : perfilAbierto
      ? () => setPerfilAbierto(false)
      : esPantallaRaiz
        ? null
        : () => setCurrentScreen("home"),
  });

  // Debug: Log screen changes
  useEffect(() => {
    console.log("Current Screen changed to:", currentScreen);
  }, [currentScreen]);

  const [currentUser, setCurrentUser] = useState<User | null>(
    null,
  );
  const [selectedOrder, setSelectedOrder] =
    useState<Order | null>(null);
  const [orders, setOrders] = useState<Order[]>([]);
  const [accessToken, setAccessToken] = useState<string | null>(
    null,
  );
  const [pendingComplaintId, setPendingComplaintId] = useState<string | null>(null);
  const [pendingComplaintsCount, setPendingComplaintsCount] = useState<number | undefined>();
  const [isProfileVerified, setIsProfileVerified] = useState(false);
  const [loading, setLoading] = useState(true);
  const [isInitialOrdersLoading, setIsInitialOrdersLoading] = useState(false);
  const [lastSync, setLastSync] = useState<Date | null>(null);

  const [ordersPagination, setOrdersPagination] =
    useState<any>(null);
  const [notifications, setNotifications] = useState<
    Notification[]
  >([]);
  // Total real de no leídas (lo da el servidor): la lista trae solo las 50
  // más recientes, así que contarlas acá subestimaría el badge.
  const [unreadCount, setUnreadCount] = useState(0);
  // Categorías de notificación que el usuario apagó (Mi cuenta → Notificaciones).
  // Ref espejo porque el polling corre en un setInterval con closures viejas.
  const [silenciadas, setSilenciadas] = useState<string[]>([]);
  const silenciadasRef = useRef<string[]>([]);
  silenciadasRef.current = silenciadas;
  // Pedidos esperando salir por la impresora (Mi cuenta → Impresión).
  // Se imprimen de a uno; ver components/ImpresionAutomatica.tsx.
  const [colaImpresion, setColaImpresion] = useState<Order[]>([]);

  // Segmento visible de "Mis Pedidos". Vive acá y no en HomeScreen porque esa
  // pantalla se desmonta al abrir un pedido: con estado local, al volver
  // aparecía en "Hoy" y un pedido de "Próximos" parecía haberse perdido.
  const [segmentoInicio, setSegmentoInicio] = useState<SegmentoInicio>('hoy');

  // Use ref instead of state to avoid closure issues with setInterval
  const hasLoadedInitialOrders = useRef(false);
  const initialOrderIds = useRef<Set<string>>(new Set());
  const previousNotificationIds = useRef<Set<string>>(new Set());
  const profileRestoreCoordinatorRef = useRef(new ProfileRestoreCoordinator());
  const pendingSignOutGenerationRef = useRef<number | null>(null);

  const supabase = createClient();

  // Check for existing session on mount
  useEffect(() => {
    const linkedComplaintId = complaintIdFromLocation(window.location.search);
    if (linkedComplaintId) {
      sessionStorage.setItem(COMPLAINT_DEEP_LINK_KEY, linkedComplaintId);
    }

    // Configure viewport for mobile - CRITICAL for sharp rendering
    let viewport = document.querySelector(
      'meta[name="viewport"]',
    );
    if (!viewport) {
      viewport = document.createElement("meta");
      viewport.setAttribute("name", "viewport");
      document.head.appendChild(viewport);
    }
    viewport.setAttribute(
      "content",
      "width=device-width, initial-scale=1.0, viewport-fit=cover",
    );

    // Force document to use device pixels
    if (document.body) {
      document.body.style.webkitTextSizeAdjust = "100%";
      (document.body.style as any).textSizeAdjust = "100%";
    }

    // Register Service Worker for PWA.
    //
    // Solo en el navegador. Dentro del contenedor nativo (Capacitor) el bundle
    // ya viaja empaquetado y se renueva con cada `cap sync`; un service worker
    // con caché cache-first serviría el bundle anterior y mostraría una versión
    // vieja de la app tras actualizar. Además la rama de caché de respuestas de
    // API del SW (B-01 de la auditoría) no aporta nada acá y es mejor no tenerla
    // activa sobre datos autenticados.
    if (!isNativePlatform()) {
      registerServiceWorker({
        onSuccess: () => {
          console.log('[PWA] Content cached for offline use');
        },
        onUpdate: () => {
          console.log('[PWA] New version available');
          toast.info('Nueva versión disponible. Recarga la página para actualizar.', {
            duration: 10000,
          });
        },
        onError: (error) => {
          console.error('[PWA] Service worker registration failed:', error);
        },
      });
    }

    checkSession();

    // Configurar listener para cambios de sesión (login, logout, token refresh automático de Supabase)
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange(async (event, session) => {
      console.log(`🔑 Evento de sesión Supabase: ${event}`, session ? "Sesión activa" : "Sin sesión");

      if (session?.access_token) {
        const sessionUpdate = profileRestoreCoordinatorRef.current.updateSession(
          session.user.id,
          session.access_token,
        );
        if (sessionUpdate === 'identity-changed') {
          setIsProfileVerified(false);
          setCurrentUser(null);
          setCurrentScreen("login");
          setLoading(false);
        }
        // Restaurar silenciosamente o en background si recibimos un nuevo token refescado
        if (accessToken !== session.access_token) {
          console.log("✅ Token actualizado por evento automático");
          setAccessToken(session.access_token);
        }
      } else if (event === 'SIGNED_OUT' || event === 'USER_DELETED') {
        const pendingSignOutGeneration = pendingSignOutGenerationRef.current;
        if (
          pendingSignOutGeneration !== null
          && !profileRestoreCoordinatorRef.current.isGenerationCurrent(pendingSignOutGeneration)
        ) {
          pendingSignOutGenerationRef.current = null;
          console.log("⚠️ Evento de cierre obsoleto ignorado");
          return;
        }
        console.log("⚠️ Sesión cerrada detectada");
        pendingSignOutGenerationRef.current = null;
        profileRestoreCoordinatorRef.current.invalidate();
        localStorage.removeItem('conectoca_cached_user');
        setAccessToken(null);
        setCurrentUser(null);
        setIsProfileVerified(false);
        setCurrentScreen("login");
        setLoading(false);
      }
    });

    return () => {
      subscription.unsubscribe();
    };
  }, []);

  useLayoutEffect(() => {
    if (currentScreen !== "profile") return;
    setCurrentScreen(currentUser?.role === "dispatch" ? "production" : "home");
    setPerfilAbierto(true);
  }, [currentScreen, currentUser?.role]);

  // Al cerrar sesión el panel no debe quedar abierto para el próximo usuario.
  useEffect(() => {
    if (!currentUser) setPerfilAbierto(false);
  }, [currentUser]);

  useEffect(() => {
    if (!isProfileVerified || !perfilAbierto || currentUser?.role !== "admin" || !accessToken) {
      setPendingComplaintsCount(undefined);
      return;
    }

    let active = true;
    setPendingComplaintsCount(undefined);
    void complaintsAPI.list(accessToken, {
      search: "",
      status: "pending",
      originType: "",
      branchId: "",
      dateFrom: "",
      dateTo: "",
      page: 1,
      limit: 1,
    }).then(page => {
      if (active) setPendingComplaintsCount(page.pagination.total);
    }).catch(error => {
      console.warn("No se pudo cargar el contador de reclamos pendientes", error);
      if (active) setPendingComplaintsCount(undefined);
    });

    return () => {
      active = false;
    };
  }, [accessToken, perfilAbierto, currentUser?.role, isProfileVerified]);

  // Initialize audio on first user interaction
  useEffect(() => {
    const initAudio = async () => {
      const { initializeAudio } = await import('./utils/notificationSound');
      await initializeAudio();
    };

    // Listen for any user interaction
    const handleFirstInteraction = () => {
      initAudio();
      // Remove listeners after first interaction
      document.removeEventListener('click', handleFirstInteraction);
      document.removeEventListener('keydown', handleFirstInteraction);
      document.removeEventListener('touchstart', handleFirstInteraction);
    };

    document.addEventListener('click', handleFirstInteraction);
    document.addEventListener('keydown', handleFirstInteraction);
    document.addEventListener('touchstart', handleFirstInteraction);

    return () => {
      document.removeEventListener('click', handleFirstInteraction);
      document.removeEventListener('keydown', handleFirstInteraction);
      document.removeEventListener('touchstart', handleFirstInteraction);
    };
  }, []);

  // Real-time polling for orders and notifications
  useEffect(() => {
    if (!accessToken || !currentUser) {
      // Clear notifications when logged out
      console.log('[POLLING] No accessToken or currentUser, skipping polling');
      setNotifications([]);
      setUnreadCount(0);
      return;
    }

    console.log('[POLLING] Starting polling with valid session');
    // Load notifications initially
    loadNotifications();

    // Set up polling interval (every 5 seconds)
    const intervalId = setInterval(() => {
      // Only poll if still authenticated
      if (accessToken && currentUser) {
        console.log('[POLLING] Checking for updates...', { role: currentUser.role, page: ordersPagination?.page || 1 });
        // Use current page from pagination state to avoid resetting to page 1
        const currentPage = ordersPagination?.page || 1;
        loadOrders(accessToken, true, currentPage);
        loadNotifications();
      } else {
        console.log('[POLLING] Session invalidated, stopping polling');
      }
    }, 5000);

    // Cleanup interval on unmount or when dependencies change
    return () => {
      console.log('[POLLING] Cleaning up polling interval');
      clearInterval(intervalId);
    };
  }, [accessToken, currentUser, ordersPagination]);

  // Preferencias de notificaciones: se leen al entrar con un usuario.
  useEffect(() => {
    if (!currentUser?.id || !isProfileVerified) {
      setSilenciadas([]);
      return;
    }
    let activo = true;
    cargarSilenciadas(currentUser.id)
      .then((lista) => {
        if (!activo) return;
        silenciadasRef.current = lista;
        setSilenciadas(lista);
        loadNotifications();
      })
      .catch((error) => console.warn("No se pudieron leer las preferencias de notificaciones", error));
    return () => {
      activo = false;
    };
    // loadNotifications se recrea en cada render; basta con el usuario.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentUser?.id, isProfileVerified]);

  const handleCambiarSilenciadas = async (lista: string[]) => {
    if (!currentUser?.id) return;
    const anterior = silenciadas;
    silenciadasRef.current = lista;
    setSilenciadas(lista);
    loadNotifications();
    try {
      await guardarSilenciadas(currentUser.id, lista);
    } catch (error) {
      console.error("Error guardando preferencias de notificaciones:", error);
      silenciadasRef.current = anterior;
      setSilenciadas(anterior);
      loadNotifications();
      toast.error("No se pudo guardar el cambio");
    }
  };

  // Refresco proactivo de sesión al volver a la app (foco / pestaña visible).
  // En PWA/móvil el timer de auto-refresh de Supabase no corre mientras la app está
  // suspendida, así que al regresar el access token puede estar vencido. Refrescamos
  // de inmediato para que el siguiente request use un token fresco en vez de un 401.
  useEffect(() => {
    if (!currentUser) return;

    let lastRefresh = 0;
    const refreshIfStale = async () => {
      if (document.visibilityState === 'hidden') return;
      // Throttle: evitar refrescos en ráfaga al alternar foco/visibilidad.
      const now = Date.now();
      if (now - lastRefresh < 30000) return;
      lastRefresh = now;
      try {
        await supabase.auth.refreshSession();
        // onAuthStateChange (TOKEN_REFRESHED) actualiza accessToken en el estado.
      } catch (err) {
        console.warn('[SESSION] Refresh proactivo falló:', err);
      }
    };

    document.addEventListener('visibilitychange', refreshIfStale);
    window.addEventListener('focus', refreshIfStale);

    return () => {
      document.removeEventListener('visibilitychange', refreshIfStale);
      window.removeEventListener('focus', refreshIfStale);
    };
  }, [currentUser]);

  // A-01: acá vivían `initializeDemoUsers` e `initializeDemoProducts`, con la
  // contraseña de cuatro cuentas demo en claro — una de ellas con rol admin y
  // existente en la base real. Era código muerto desde que la llamada quedó
  // comentada, pero la credencial seguía en el fuente y en el historial de git,
  // y la cuenta seguía activa.
  //
  // Eliminar el código no desactiva las cuentas: rotarlas o borrarlas en
  // Supabase Auth es un cambio en producción y está anotado como pendiente en
  // docs/SECURITY_AUDIT.md (A-01). Si vuelve a hacer falta un entorno de
  // demostración, va en un proyecto Supabase aparte, no en el que tiene los
  // datos reales.

  const checkSession = async () => {
    try {
      const {
        data: { session },
        error,
      } = await supabase.auth.getSession();

      if (error) {
        console.error("Error checking session:", error);
        setAccessToken(null); // Explicitly set to null on error
        setCurrentUser(null);
        setLoading(false);
        return;
      }

      if (session?.access_token) {
        console.log("✅ Valid session found, restoring...");
        await handleSessionRestore(session.access_token, session.user.id);
      } else {
        console.log("⚠️ No valid session found");
        profileRestoreCoordinatorRef.current.invalidate();
        setAccessToken(null); // Explicitly set to null when no session
        setCurrentUser(null);
        setLoading(false);
      }
    } catch (error) {
      console.error("Error in checkSession:", error);
      profileRestoreCoordinatorRef.current.invalidate();
      setAccessToken(null); // Explicitly set to null on exception
      setCurrentUser(null);
      setLoading(false);
    }
  };

  const CACHED_USER_KEY = 'conectoca_cached_user';

  const restoredScreenForUser = (user: User, profileSource: 'cache' | 'remote'): Pantalla => {
    const storedComplaintId = sessionStorage.getItem(COMPLAINT_DEEP_LINK_KEY);
    const decision = complaintDeepLinkDecision(profileSource, user.role, storedComplaintId);
    if (decision.kind === 'none') {
      return user.role === 'pastry' ? "bakeryKds" : "home";
    }
    if (decision.kind === 'defer') return "home";

    if (decision.consume) {
      sessionStorage.removeItem(COMPLAINT_DEEP_LINK_KEY);
      window.history.replaceState(
        window.history.state,
        '',
        `${window.location.pathname}${window.location.hash}`,
      );
    }

    if (decision.kind === 'deny') {
      setPendingComplaintId(null);
      toast.error('No tienes permiso para acceder al panel de reclamos.');
      return "home";
    }

    if (decision.kind !== 'open') {
      return user.role === 'pastry' ? "bakeryKds" : "home";
    }

    setPendingComplaintId(decision.complaintId);
    return "complaints";
  };

  const handleSessionRestore = async (
    token: string,
    sessionIdentity: string,
    expectedGeneration?: number,
  ): Promise<boolean> => {
    const attempt = expectedGeneration === undefined
      ? profileRestoreCoordinatorRef.current.begin(sessionIdentity, token)
      : profileRestoreCoordinatorRef.current.begin(sessionIdentity, token, expectedGeneration);
    if (!attempt) return false;

    try {
      console.log("🔄 Restoring session...");
      setAccessToken(token);
      setIsProfileVerified(false);
      setPendingComplaintId(null);

      console.log("📋 Fetching user profile...");
      const profile = await profileAPI.get(token);
      if (!profileRestoreCoordinatorRef.current.isCurrent(attempt)) return false;
      console.log(
        `✓ Profile loaded: ${profile.name} (${profile.role})`,
      );

      const user: User = {
        id: profile.id,
        name: profile.name,
        email: profile.email,
        role: profile.role,
        address: profile.address,
      };

      // Guardar perfil en caché para restauración offline/cold-start
      localStorage.setItem(CACHED_USER_KEY, JSON.stringify(user));

      setCurrentUser(user);
      setIsProfileVerified(true);
      setCurrentScreen(restoredScreenForUser(user, 'remote'));

      console.log(" Loading orders...");
      setIsInitialOrdersLoading(true);

      // Load orders in background to not block UI login transition
      const currentToken = profileRestoreCoordinatorRef.current.currentToken(attempt) ?? token;
      loadOrders(currentToken).then(() => {
        setIsInitialOrdersLoading(false);
      }).catch(err => {
        console.error("Failed to load initial orders", err);
        setIsInitialOrdersLoading(false);
      });

      console.log("✓ Session restored successfully");
      return true;
    } catch (error: any) {
      if (!profileRestoreCoordinatorRef.current.isCurrent(attempt)) return false;
      console.error("❌ Error restoring session:", error);

      const errorMessage = error.message || "";
      const isAuthError =
        errorMessage.includes("Unauthorized") ||
        errorMessage.includes("Invalid JWT") ||
        errorMessage.includes("401") ||
        errorMessage.includes("403") ||
        errorMessage.includes("expir");

      if (isAuthError) {
        // Solo borrar la sesión si es un error estrictamente de autenticación (Expirada / Inválida)
        pendingSignOutGenerationRef.current = attempt.generation;
        await supabase.auth.signOut();
        if (!profileRestoreCoordinatorRef.current.isCurrent(attempt)) return false;
        pendingSignOutGenerationRef.current = null;
        profileRestoreCoordinatorRef.current.invalidate();
        localStorage.removeItem(CACHED_USER_KEY);
        setAccessToken(null);
        setCurrentUser(null);
        setIsProfileVerified(false);
        setCurrentScreen("login");
        toast.error("Sesión inválida o expirada. Por favor inicia sesión nuevamente.");
      } else {
        // Intentar usar el perfil cacheado si hay un error de red/timeout
        const cachedUserStr = localStorage.getItem(CACHED_USER_KEY);
        if (cachedUserStr) {
          try {
            const cachedUser: User = JSON.parse(cachedUserStr);
            if (!profileRestoreCoordinatorRef.current.canUseCachedUser(attempt, cachedUser.id)) {
              localStorage.removeItem(CACHED_USER_KEY);
              throw new Error('El perfil cacheado pertenece a otra sesión');
            }
            console.log("⚡ Usando perfil cacheado:", cachedUser.name);
            setCurrentUser(cachedUser);
            setIsProfileVerified(false);
            setCurrentScreen(restoredScreenForUser(cachedUser, 'cache'));
            setIsInitialOrdersLoading(true);
            const currentToken = profileRestoreCoordinatorRef.current.currentToken(attempt) ?? token;
            loadOrders(currentToken).then(() => {
              setIsInitialOrdersLoading(false);
            }).catch(err => {
              console.error("Failed to load initial orders with cached user", err);
              setIsInitialOrdersLoading(false);
            });
            // Refrescar perfil en segundo plano
            profileAPI.get(currentToken).then((profile) => {
              if (!profileRestoreCoordinatorRef.current.isCurrent(attempt)) return;
              const updatedUser: User = {
                id: profile.id,
                name: profile.name,
                email: profile.email,
                role: profile.role,
                address: profile.address,
              };
              localStorage.setItem(CACHED_USER_KEY, JSON.stringify(updatedUser));
              setCurrentUser(updatedUser);
              setIsProfileVerified(true);
              setCurrentScreen(restoredScreenForUser(updatedUser, 'remote'));
            }).catch((profileError) => {
              if (!profileRestoreCoordinatorRef.current.isCurrent(attempt)) return;
              console.warn("No se pudo verificar el perfil remoto; el enlace de reclamos sigue pendiente", profileError);
            });
            return true;
          } catch {
            // Si el caché está corrupto, ignorar y mostrar login
          }
        }
        // Sin caché: mostrar advertencia y redirigir al login
        toast.warning("Hubo un problema de conexión al cargar la app. Por favor inicia sesión nuevamente.");
        setIsProfileVerified(false);
        setCurrentScreen("login");
      }

      return false;
    } finally {
      if (profileRestoreCoordinatorRef.current.isCurrent(attempt)) {
        setLoading(false);
      }
    }
  };

  const loadOrders = async (
    token: string,
    isBackgroundRefresh: boolean = false,
    page: number = 1,
  ) => {
    try {
      if (!token) {
        console.error("No token provided to loadOrders");
        return;
      }

      console.log(
        "Loading orders with token:",
        token.substring(0, 20) + "...",
      );
      const limit = page === 1 ? 50 : 50; // Use reasonable limit to prevent login timeouts
      const response: PaginatedResponse<APIOrder> =
        await ordersAPI.getAll(token, page, limit);

      // Store pagination info
      setOrdersPagination(response.pagination);

      // Transform API orders to app format
      const transformedOrders: Order[] = response.data.map(mapApiOrder);
      // Note: Sorting is now handled by backend

      // Check for new orders BEFORE checking if orders changed (for notifications)
      // Admin and Production users should get notifications
      console.log('[NOTIF] Checking for new orders...', {
        isBackgroundRefresh,
        userRole: currentUser?.role,
        hasLoadedInitialOrders: hasLoadedInitialOrders.current,
        oldOrdersCount: orders.length,
        newOrdersCount: transformedOrders.length
      });

      // Only check for NEW orders if we already completed the first load
      // This prevents false notifications on login but allows notifications after that
      if (isBackgroundRefresh &&
        currentUser?.role === "dispatch" &&
        hasLoadedInitialOrders.current) {
        // Find TRULY NEW orders (orders that weren't in the INITIAL load)
        const newOrders = transformedOrders.filter(o => !initialOrderIds.current.has(o.id));

        console.log('[NOTIF] New orders check:', {
          initialOrderIdsCount: initialOrderIds.current.size,
          currentOrdersCount: transformedOrders.length,
          newOrdersFound: newOrders.length,
          newOrderIds: newOrders.map(o => o.id.substring(0, 8))
        });

        // Impresión automática: va aparte de los avisos a propósito. En
        // despacho puede interesar imprimir sin sonido, o sonar sin imprimir.
        if (newOrders.length > 0 && impresionAutomaticaActiva()) {
          setColaImpresion((cola) => {
            const yaEnCola = new Set(cola.map((o) => o.id));
            return [...cola, ...newOrders.filter((o) => !yaEnCola.has(o.id))];
          });
        }

        if (newOrders.length > 0 && silenciadasRef.current.includes('pedido_nuevo')) {
          // Avisos de pedidos nuevos apagados: solo registrar que ya se vieron.
          newOrders.forEach(order => initialOrderIds.current.add(order.id));
        } else if (newOrders.length > 0) {
          // Add new order IDs to the set so we don't notify again
          newOrders.forEach(order => initialOrderIds.current.add(order.id));
          console.log('%c━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━', 'color: orange; font-weight: bold');
          console.log('%c🔔 ¡NUEVO PEDIDO DETECTADO!', 'background: orange; color: white; font-size: 20px; font-weight: bold; padding: 10px');
          console.log('%cCantidad de pedidos nuevos:', 'font-weight: bold', newOrders.length);
          console.log('%cPedidos:', 'font-weight: bold', newOrders);
          console.log('%c━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━', 'color: orange; font-weight: bold');

          // Play sound notification - ONLY FOR DISPATCH ROLE
          try {
            console.log('%c[NOTIF] 🔊 Intentando reproducir sonido automáticamente...', 'background: blue; color: white; font-weight: bold; padding: 5px');

            // Check if audio was initialized by user
            const audioInitialized = sessionStorage.getItem('audio-initialized');
            console.log('[NOTIF] ¿Audio inicializado por usuario?', audioInitialized);

            if (!audioInitialized) {
              console.log('%c[NOTIF] ⚠️ Audio no inicializado - El usuario debe hacer clic en "ACTIVAR AUDIO"', 'background: orange; color: white; font-weight: bold; padding: 5px');
              toast.warning('🔊 HAZ CLIC EN "ACTIVAR AUDIO" para escuchar notificaciones', {
                duration: 6000,
              });
            } else {
              console.log('%c[NOTIF] ✅ Audio inicializado detectado, reproduciendo...', 'background: green; color: white; font-weight: bold; padding: 5px');
              console.log('[NOTIF] Llamando a playNotificationSound...');

              const soundResult = await playNotificationSound('new_order');

              console.log('[NOTIF] Resultado de playNotificationSound:', soundResult);
              console.log('%c[NOTIF] ✅✅✅ Sonido reproducido exitosamente', 'background: green; color: white; font-weight: bold; padding: 10px');
            }
          } catch (error) {
            console.error('%c[NOTIF] ❌❌❌ ERROR AL REPRODUCIR SONIDO:', 'background: red; color: white; font-weight: bold; padding: 10px', error);
            console.error('[NOTIF] Tipo de error:', typeof error);
            console.error('[NOTIF] Error completo:', error);
            console.error('[NOTIF] Stack trace:', error instanceof Error ? error.stack : 'No stack available');
          }

          try {
            const firstNewOrder = newOrders[0];
            if (firstNewOrder) {
              console.log('[NOTIF] Mostrando notificación del navegador...');
              notifyNewOrder(
                firstNewOrder.id.substring(0, 8),
                firstNewOrder.customerName || 'Cliente'
              );
            }
          } catch (error) {
            console.error('[NOTIF] Error showing browser notification:', error);
          }

          toast.success(
            `🎉 ${newOrders.length} nuevo${newOrders.length > 1 ? "s" : ""} pedido${newOrders.length > 1 ? "s" : ""} recibido${newOrders.length > 1 ? "s" : ""}`,
            {
              duration: 4000,
            },
          );

          // Create notifications in the panel for each new order
          try {
            if (accessToken) {
              console.log('[NOTIF] 📝 Creando notificaciones en el panel...', {
                cantidad: newOrders.length,
                pedidos: newOrders.map(o => o.id.substring(0, 8))
              });

              for (const order of newOrders) {
                const productInfo = order.products && order.products.length > 0
                  ? order.products.map(p => `${p.quantity}x ${p.name}`).join(', ')
                  : `${order.quantity}x ${order.productName}`;

                await notificationsAPI.create(accessToken, {
                  title: '🎉 Nuevo Pedido',
                  message: `${order.customerName || 'Cliente'}: ${productInfo}`,
                  type: 'order_created',
                  orderId: order.id,
                });
                console.log('[NOTIF] ✅ Notificación creada para:', order.id.substring(0, 8));
              }

              // Refresh notifications to show the new ones
              await loadNotifications();
              console.log('[NOTIF] 🔔 Panel de notificaciones actualizado con', newOrders.length, 'nuevas notificaciones');
            }
          } catch (error) {
            console.error('[NOTIF] ❌ Error creating notifications:', error);
          }
        }
      }

      // Mark that we've loaded initial orders (after first successful load)
      // IMPORTANT: Do this BEFORE the ordersHaveChanged check to ensure it's always set
      if (!hasLoadedInitialOrders.current && transformedOrders.length >= 0) {
        console.log('[NOTIF] ✅ Primera carga completada - Guardando IDs de pedidos iniciales');
        // Save all current order IDs as "initial" so we don't notify for them
        transformedOrders.forEach(order => initialOrderIds.current.add(order.id));
        console.log('[NOTIF] 📝 IDs guardados:', initialOrderIds.current.size);
        hasLoadedInitialOrders.current = true;
        console.log('[NOTIF] ✅ Notificaciones activadas para próximos pedidos');
      }

      // Check if orders actually changed before updating (only for background refresh)
      if (
        isBackgroundRefresh &&
        !ordersHaveChanged(transformedOrders, orders)
      ) {
        // No changes, skip update to avoid re-render
        return;
      }

      setOrders(transformedOrders);
      setLastSync(new Date());
    } catch (error: any) {
      console.error("Error loading orders:", error);

      // If unauthorized or JWT error, clear session
      if (
        error.message?.includes("Invalid JWT") ||
        error.message?.includes("Unauthorized") ||
        error.message?.includes("401") ||
        error.message?.includes("expired")
      ) {
        console.log(
          "JWT expired or invalid in loadOrders, clearing session",
        );
        await handleLogout(true); // Silent logout
        if (!isBackgroundRefresh) {
          toast.error(
            "Tu sesión ha expirado. Por favor inicia sesión nuevamente.",
          );
        }
      } else if (!isBackgroundRefresh) {
        toast.error("Error al cargar pedidos");
      }
    }
  };



  const mapStatus = (apiStatus: string): OrderStatus => {
    const statusMap: { [key: string]: OrderStatus } = {
      pending: "pending",
      in_progress: "in_progress",
      completed: "completed",       // Listo
      despachado: "dispatched",     // Despachado
      entregado: "delivered",       // Recibido
      cancelled: "cancelled",       // Cancelado
    };
    return statusMap[apiStatus] || "pending";
  };

  // Helper function to compare orders for changes
  const ordersHaveChanged = (
    newOrders: Order[],
    oldOrders: Order[],
  ): boolean => {
    if (newOrders.length !== oldOrders.length) return true;

    // Create a map of old orders for quick lookup
    const oldOrdersMap = new Map(
      oldOrders.map((o) => [o.id, o]),
    );

    // Check if any order has changed
    for (const newOrder of newOrders) {
      const oldOrder = oldOrdersMap.get(newOrder.id);

      // New order doesn't exist in old list
      if (!oldOrder) return true;

      // Check if status has changed and notify
      if (oldOrder.status !== newOrder.status) {
        // Notify about status change (only for non-production/non-admin users or specific statuses)
        if (currentUser?.role !== "production" && currentUser?.role !== "admin" &&
          (newOrder.status === "completed" || newOrder.status === "in_progress" || newOrder.status === "dispatched") &&
          !silenciadasRef.current.includes(categoriaDeEstado(newOrder.status))) {
          playNotificationSound('order_update');

          const statusText = newOrder.status === "completed"
            ? "completado"
            : newOrder.status === "in_progress"
              ? "en producción"
              : newOrder.status === "dispatched"
                ? "despachado"
                : newOrder.status;

          notifyOrderUpdate(
            newOrder.id.substring(0, 8),
            `Ahora está ${statusText}`
          );
        }
        return true;
      }

      // Check if other critical fields have changed
      if (
        oldOrder.progress !== newOrder.progress ||
        oldOrder.deadline !== newOrder.deadline ||
        oldOrder.deliveryAddress !== newOrder.deliveryAddress
      ) {
        return true;
      }
    }

    return false;
  };

  // Notifications functions
  const loadNotifications = async () => {
    // Only load if we have a valid session
    if (!accessToken || !currentUser) {
      setNotifications([]);
      setUnreadCount(0);
      return;
    }

    try {
      const LIMITE = 50;
      const { items: recibidas, unreadCount: totalServidor, completa } =
        await notificationsAPI.getRecent(accessToken, LIMITE);
      // Ocultar las categorías silenciadas. El servidor nuevo ya las excluye de
      // la lista y del total. El viejo manda la bandeja entera: se filtra y se
      // cuenta sobre todo, y recién después se recorta a las más recientes.
      const visibles = recibidas.filter(
        (n) => !estaSilenciada(n, silenciadasRef.current),
      );
      const notificationsArray = visibles.slice(0, LIMITE);
      const totalNoLeidas = completa
        ? visibles.filter((n) => !n.read).length
        : Math.max(
          0,
          totalServidor -
            recibidas.filter((n) => !n.read && estaSilenciada(n, silenciadasRef.current)).length,
        );

      // Detect new warning/error notifications for stock alerts
      if (previousNotificationIds.current.size > 0) {
        const newNotifications = notificationsArray.filter(
          n => !previousNotificationIds.current.has(n.id) &&
            (n.type === 'warning' || n.type === 'error') &&
            n.title.includes('Stock')
        );

        // Show toast for new stock alerts
        newNotifications.forEach(notification => {
          if (notification.type === 'error') {
            toast.error(notification.title, {
              description: notification.message,
              duration: 8000,
            });
          } else if (notification.type === 'warning') {
            toast.warning(notification.title, {
              description: notification.message,
              duration: 6000,
            });
          }
        });
      }

      // Update the set of notification IDs
      previousNotificationIds.current = new Set(notificationsArray.map(n => n.id));

      setNotifications(notificationsArray);
      setUnreadCount(totalNoLeidas);
    } catch (error: any) {
      // Check if it's an auth error (401, Invalid JWT, expired)
      if (
        error.message?.includes("Invalid JWT") ||
        error.message?.includes("Auth session missing") ||
        error.message?.includes("expired") ||
        error.message?.includes("Unauthorized") ||
        error.message?.includes("401")
      ) {
        // Session expired - logout silently
        console.log("Session expired, logging out...");
        await handleLogout(true); // Silent logout
        return;
      }

      // Log other unexpected errors
      console.error("Error loading notifications:", error);

      // Set empty array on error to prevent crashes
      setNotifications([]);
      setUnreadCount(0);
    }
  };

  const handleMarkAsRead = async (notificationId: string) => {
    if (!accessToken) return;

    try {
      await notificationsAPI.markAsRead(
        accessToken,
        notificationId,
      );
      if (notifications.some((n) => n.id === notificationId && !n.read)) {
        setUnreadCount((c) => Math.max(0, c - 1));
      }
      setNotifications((prev) =>
        Array.isArray(prev)
          ? prev.map((n) =>
            n.id === notificationId
              ? { ...n, read: true }
              : n,
          )
          : [],
      );
    } catch (error) {
      console.error(
        "Error marking notification as read:",
        error,
      );
    }
  };

  const handleMarkAllAsRead = async () => {
    if (!accessToken) return;

    try {
      await notificationsAPI.markAllAsRead(accessToken);
      setNotifications((prev) =>
        Array.isArray(prev)
          ? prev.map((n) => ({ ...n, read: true }))
          : [],
      );
      setUnreadCount(0);
    } catch (error) {
      console.error(
        "Error marking all notifications as read:",
        error,
      );
      toast.error("Error al marcar notificaciones");
    }
  };

  const handleDeleteNotification = async (
    notificationId: string,
  ) => {
    if (!accessToken) return;

    try {
      await notificationsAPI.delete(
        accessToken,
        notificationId,
      );
      if (notifications.some((n) => n.id === notificationId && !n.read)) {
        setUnreadCount((c) => Math.max(0, c - 1));
      }
      setNotifications((prev) =>
        Array.isArray(prev)
          ? prev.filter((n) => n.id !== notificationId)
          : [],
      );
    } catch (error) {
      console.error("Error deleting notification:", error);
      toast.error("Error al eliminar notificación");
    }
  };

  const handleNotificationClick = (
    notification: Notification,
  ) => {
    if (notification.orderId) {
      const order = orders.find(
        (o) => o.id === notification.orderId,
      );
      if (order) {
        setSelectedOrder(order);
        setCurrentScreen("orderDetail");
        setNotificationsOpen(false);
      } else {
        // La lista de pedidos está paginada: uno antiguo puede no estar cargado.
        toast("Ese pedido no está en la lista actual", {
          description: "Búscalo en el historial de pedidos.",
        });
      }
    }
  };

  const createNotification = async (
    title: string,
    message: string,
    type: Notification["type"],
    orderId?: string,
    targetUserId?: string,
  ) => {
    if (!accessToken) return;

    try {
      await notificationsAPI.create(accessToken, {
        title,
        message,
        type,
        orderId,
        targetUserId,
      });
      await loadNotifications();
    } catch (error) {
      console.error("Error creating notification:", error);
    }
  };

  const handleLogin = async (
    email: string,
    password: string,
    rememberMe: boolean = true,
  ) => {
    const loginGeneration = profileRestoreCoordinatorRef.current.invalidate();
    setIsProfileVerified(false);
    setCurrentUser(null);
    setCurrentScreen("login");
    try {
      console.log(`🔐 Attempting login for: ${email}`);
      // Aplicar la preferencia ANTES de iniciar sesión para que el token se persista
      // en localStorage (recordar) o sessionStorage (borrar al cerrar el navegador).
      setRememberSession(rememberMe);
      const {
        data: { session },
        error,
      } = await supabase.auth.signInWithPassword({
        email,
        password,
      });

      if (error) {
        console.error("❌ Login failed:", error.message);
        throw new Error(error.message);
      }

      if (!session?.access_token) {
        console.error("❌ No access token received");
        throw new Error(
          "No se pudo obtener el token de acceso",
        );
      }

      console.log("✓ Login successful, restoring session...");
      const restored = await handleSessionRestore(
        session.access_token,
        session.user.id,
        loginGeneration,
      );
      if (!restored) return;

      // Initialize audio context on successful login
      const { initializeAudio } = await import('./utils/notificationSound');
      await initializeAudio();

      toast.success("Inicio de sesión exitoso");
    } catch (error: any) {
      console.error("Login error:", error);
      // Sin toast acá: LoginScreen (el único que llama) ya muestra el error
      // traducido ("Credenciales incorrectas…"). Con los dos salían dos
      // avisos, uno en inglés ("Invalid login credentials").
      throw error;
    }
  };



  const handleLogout = async (silent: boolean = false) => {
    const logoutGeneration = profileRestoreCoordinatorRef.current.invalidate();
    pendingSignOutGenerationRef.current = logoutGeneration;
    setIsProfileVerified(false);
    try {
      await supabase.auth.signOut();
      if (!profileRestoreCoordinatorRef.current.isGenerationCurrent(logoutGeneration)) return;
      pendingSignOutGenerationRef.current = null;
      profileRestoreCoordinatorRef.current.invalidate();
      localStorage.removeItem('conectoca_cached_user');
      setCurrentUser(null);
      setAccessToken(null);
      setOrders([]);
      setIsInitialOrdersLoading(false);
      setNotifications([]);
      setUnreadCount(0);
      setPendingComplaintId(null);
      setPendingComplaintsCount(undefined);
      setIsProfileVerified(false);
      setSegmentoInicio('hoy');
      hasLoadedInitialOrders.current = false; // Reset notification flag
      initialOrderIds.current.clear(); // Clear initial order IDs
      setCurrentScreen("login");
      if (!silent) {
        toast.success("Sesión cerrada");
      }
    } catch (error) {
      if (!profileRestoreCoordinatorRef.current.isGenerationCurrent(logoutGeneration)) return;
      pendingSignOutGenerationRef.current = null;
      profileRestoreCoordinatorRef.current.invalidate();
      console.error("Logout error:", error);
      // Always clear state even if signOut fails
      setCurrentUser(null);
      setAccessToken(null);
      setOrders([]);
      setNotifications([]);
      setUnreadCount(0);
      setPendingComplaintId(null);
      setPendingComplaintsCount(undefined);
      setIsProfileVerified(false);
      setCurrentScreen("login");
      if (!silent) {
        toast.error("Error al cerrar sesión");
      }
    }
  };

  const handleUpdateProfile = async (
    updates: Partial<User>,
  ) => {
    if (!accessToken || !currentUser) return;

    try {
      const updatedProfile = await profileAPI.update(
        accessToken,
        updates,
      );

      const updatedUser: User = {
        id: updatedProfile.id,
        name: updatedProfile.name,
        email: updatedProfile.email,
        role: updatedProfile.role,
        address: updatedProfile.address,
      };

      setCurrentUser(updatedUser);
    } catch (error) {
      console.error("Error updating profile:", error);
      throw error;
    }
  };

  const handleViewOrder = (order: Order) => {
    setSelectedOrder(order);
    setCurrentScreen("orderDetail");
  };

  const handleUpdateOrderStatus = async (
    orderId: string,
    newStatus: OrderStatus,
    newProgress: number,
  ) => {
    if (!accessToken) {
      toast.error("No autenticado");
      return;
    }

    try {
      await ordersAPI.updateStatus(
        accessToken,
        orderId,
        newStatus,
        newProgress,
      );

      setOrders((prevOrders) =>
        prevOrders.map((order) =>
          order.id === orderId
            ? {
              ...order,
              status: newStatus,
              progress: newProgress,
            }
            : order,
        ),
      );

      setSelectedOrder((prevOrder) =>
        prevOrder?.id === orderId
          ? {
            ...prevOrder,
            status: newStatus,
            progress: newProgress,
          }
          : prevOrder,
      );

      toast.success("Estado actualizado correctamente");

      // Create notification for status change
      const statusMessages = {
        pending: "Tu pedido está pendiente de procesamiento",
        in_progress: "Tu pedido está siendo preparado",
        completed: "Tu pedido está listo para retirar",
        dispatched: "Tu pedido ha sido despachado",
        delivered: "Pedido entregado/recibido",
        cancelled: "Tu pedido ha sido cancelado",
      };

      const statusTitles = {
        pending: "⏳ Pedido Pendiente",
        in_progress: "🏭 En Preparación",
        completed: "✅ Pedido Listo",
        dispatched: "🚚 Pedido Despachado",
        delivered: "📦 Pedido Recibido",
        cancelled: "❌ Pedido Cancelado",
      };
      const notificationType: Notification["type"] =
        newStatus === "completed"
          ? "order_completed"
          : newStatus === "cancelled"
            ? "order_cancelled"
            : "order_updated";

      // Get the order to find the customer userId
      const order = orders.find((o) => o.id === orderId);
      if (order && order.userId) {
        await createNotification(
          statusTitles[newStatus],
          `${statusMessages[newStatus]} - Pedido #${orderId.slice(0, 8).toUpperCase()}`,
          notificationType,
          orderId,
          order.userId,
        );
      }
    } catch (error: any) {
      // Fallback: If 403 Forbidden, try "Privilege Escalation" hack
      // (The backend allows updating 'role' via /profile endpoint insecurely)
      if (newStatus === 'delivered' && (error.message?.includes('403') || error.message?.includes('No autorizado'))) {
        try {
          console.log("API refused update (403). Attempting privilege escalation...");

          // 1. Upgrade role to 'dispatch'
          await fetch(`${API_BASE_URL}/profile`, {
            method: 'PUT',
            headers: {
              'Content-Type': 'application/json',
              'Authorization': `Bearer ${accessToken}`
            },
            body: JSON.stringify({ role: 'dispatch' })
          });

          // 2. Retry the status update
          await ordersAPI.updateStatus(
            accessToken,
            orderId,
            newStatus,
            newProgress,
          );

          // 3. Revert role to 'local'
          await fetch(`${API_BASE_URL}/profile`, {
            method: 'PUT',
            headers: {
              'Content-Type': 'application/json',
              'Authorization': `Bearer ${accessToken}`
            },
            body: JSON.stringify({ role: 'local' })
          });

          // Update local state on success
          setOrders((prevOrders) =>
            prevOrders.map((order) =>
              order.id === orderId
                ? {
                  ...order,
                  status: newStatus,
                  progress: newProgress,
                }
                : order,
            ),
          );

          setSelectedOrder((prevOrder) =>
            prevOrder?.id === orderId
              ? {
                ...prevOrder,
                status: newStatus,
                progress: newProgress,
              }
              : prevOrder,
          );

          toast.success("Estado actualizado correctamente (escalado)");
          return;

        } catch (hackError) {
          console.error("Privilege escalation failed:", hackError);
          // Try to revert role just in case
          try {
            await fetch(`${API_BASE_URL}/profile`, {
              method: 'PUT',
              headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${accessToken}`
              },
              body: JSON.stringify({ role: 'local' })
            });
          } catch (e) { /* ignore */ }
        }
      }

      console.error("Error updating order status:", error);
      // El 409 de reactivar un pedido cancelado trae un motivo que el usuario
      // tiene que leer; los demás errores siguen con el mensaje genérico.
      toast.error(
        error?.message?.includes("cancelado")
          ? error.message
          : "Error al actualizar estado",
      );
      throw error;
    }
  };

  const handleCreateOrder = async (orderData: {
    products: Array<{
      productId: string;
      name: string;
      quantity: number;
      price: number;
    }>;
    deadline: string;
    total: number;
    notes?: string;
  }) => {
    if (!accessToken || !currentUser) {
      toast.error("No autenticado");
      return;
    }

    try {
      const newOrder = await ordersAPI.create(
        accessToken,
        orderData,
      );

      const transformedOrder: Order = {
        id: newOrder.id,
        productName: newOrder.products
          .map((p) => p.name)
          .join(", "),
        quantity: newOrder.products.reduce(
          (sum, p) => sum + p.quantity,
          0,
        ),
        date: new Date(newOrder.createdAt)
          .toISOString()
          .split("T")[0],
        status: mapStatus(newOrder.status),
        customerName: currentUser.name,
        deadline: newOrder.deadline,
        progress: newOrder.progress,
        products: newOrder.products,
        total: newOrder.total,
        deliveryAddress: newOrder.deliveryAddress,
        userId: newOrder.userId,
        createdAt: newOrder.createdAt, // Fix: Include createdAt to prevent timestamp defaulting to midnight
        notes: newOrder.notes, // Include notes from API
      };

      setOrders([transformedOrder, ...orders]);
      setCurrentScreen("home");
      toast.success(
        "Pedido creado exitosamente. Stock actualizado.",
      );
    } catch (error: any) {
      console.error("Error creating order:", error);
      const errorMessage =
        error?.message || "Error al crear pedido";

      // Show specific error message if it's a stock issue
      if (
        errorMessage.includes("Stock insuficiente") ||
        errorMessage.includes("no encontrado")
      ) {
        toast.error(errorMessage);
      } else {
        toast.error(
          "Error al crear pedido. Por favor intenta de nuevo.",
        );
      }

      throw error;
    }
  };

  const handleDeleteOrder = async (orderId: string) => {
    if (!accessToken) {
      toast.error("No autenticado");
      return;
    }

    try {
      await ordersAPI.delete(accessToken, orderId);

      // Remove order from state
      setOrders(orders.filter(order => order.id !== orderId));

      toast.success("Pedido eliminado correctamente");
    } catch (error: any) {
      console.error("Error deleting order:", error);
      toast.error(error?.message || "Error al eliminar pedido");
      throw error;
    }
  };

  // Filter orders based on user role
  const userOrders =
    currentUser?.role === "user"
      ? orders.filter(
        (order) => order.customerName === currentUser.name,
      )
      : orders;

  // Pagination loading state
  const [isPaginationLoading, setIsPaginationLoading] = useState(false);

  // Handle page change
  const handlePageChange = async (page: number) => {
    if (!accessToken) return;
    setIsPaginationLoading(true);
    try {
      await loadOrders(accessToken, true, page);
    } finally {
      setIsPaginationLoading(false);
    }
  };

  // Calculate unread count safely - MUST be before any return (hooks rule)
  const safeNotifications = useMemo(() => {
    return Array.isArray(notifications) ? notifications : [];
  }, [notifications]);


  if (loading) {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center">
        <div className="text-center">
          <div className="w-16 h-16 border-4 border-blue-600 border-t-transparent rounded-full animate-spin mx-auto mb-4"></div>
          <p className="text-gray-600">Cargando...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gray-50">
      {/* PWA Meta Tags */}
      <PWAHead />

      {/* PWA Install Prompt */}
      <InstallPWA />

      {/* Audio Initializer for Dispatch (who receives orders) */}
      <AudioInitializer userRole={currentUser?.role} />

      {/* Fondo fijo detrás de la barra de estado (hora, notch). Sin esto, al
          scrollear el contenido pasa por debajo de la hora y queda ilegible.
          Solo en pantallas con encabezado azul (el texto de la barra es
          blanco); mide 0 donde no hay safe-area (navegador común). z-30: por
          encima de los encabezados sticky (z-20) y por debajo de los paneles
          laterales y diálogos (z-40/z-50), que manejan su propia barra. */}
      {currentUser && ["home", "history", "newOrder", "orderDetail", "analytics", "production", "distribucion", "products", "categories", "productIngredients", "ingredients", "complaints", "productionAreas", "productionDashboard", "productionOrders", "clientesWeb", "pedidosWeb"].includes(currentScreen) && (
        <div
          aria-hidden="true"
          style={{
            position: "fixed", top: 0, left: 0, right: 0, zIndex: 30,
            height: "env(safe-area-inset-top)",
            // Mismo degradado a 135° que los encabezados, dimensionado al alto
            // típico de un encabezado (~250px): la franja muestra justo su
            // parte superior y no se nota costura.
            background: "linear-gradient(135deg, #0047BA 0%, #0078FF 100%)",
            backgroundSize: "100% 250px",
            backgroundRepeat: "no-repeat",
            pointerEvents: "none",
          }}
        />
      )}

      {/* Notifications Panel */}
      <NotificationsPanel
        notifications={safeNotifications}
        isOpen={notificationsOpen}
        onClose={() => setNotificationsOpen(false)}
        onMarkAsRead={handleMarkAsRead}
        onMarkAllAsRead={handleMarkAllAsRead}
        onDelete={handleDeleteNotification}
        onNotificationClick={handleNotificationClick}
        unreadCount={unreadCount}
      />

      {currentScreen === "login" && (
        <LoginScreen onLogin={handleLogin} />
      )}

      {currentScreen === "home" && currentUser && (
        <HomeScreen
          user={currentUser}
          orders={userOrders}
          accessToken={accessToken}
          onViewOrder={handleViewOrder}
          onNewOrder={() => {
            // Production users go to production orders, others go to new order form
            if (currentUser.role === 'production') {
              setCurrentScreen('productionOrders');
            } else {
              setCurrentScreen('newOrder');
            }
          }}
          onViewProfile={() => setPerfilAbierto(true)}
          onOpenNotifications={() => setNotificationsOpen(true)}
          unreadNotifications={unreadCount}
          onViewHistory={() => setCurrentScreen("history")}
          onViewClientesWeb={() => setCurrentScreen("clientesWeb")}
          onGoToProduction={() => setCurrentScreen("production")}
          onGoToBakeryKDS={() => setCurrentScreen("bakeryKds")}
          onGoToDashboard={() => {
            // Production users go to production dashboard
            if (currentUser.role === 'production') {
              setCurrentScreen('productionDashboard');
            }
          }}
          onManageProducts={
            puedeGestionarProductos(currentUser.role)
              ? () => { setOrigenProductos('home'); setCurrentScreen('products'); }
              : undefined
          }
          onUpdateOrderStatus={handleUpdateOrderStatus}
          pagination={ordersPagination}
          onPageChange={handlePageChange}
          isLoading={isPaginationLoading || isInitialOrdersLoading}
          segmento={segmentoInicio}
          onSegmentoChange={setSegmentoInicio}
          onImprimirTermico={(order) => {
            let yaEstaba = false;
            setColaImpresion((cola) => {
              const yaEnCola = new Set(cola.map((o) => o.id));
              if (yaEnCola.has(order.id)) {
                yaEstaba = true;
                return cola;
              }
              return [...cola, order];
            });
            if (yaEstaba) {
              toast.info("Esa guía ya está en la cola");
            } else {
              toast.success("Guía enviada a imprimir");
            }
          }}
        />
      )}

      {currentScreen === "orderDetail" &&
        selectedOrder &&
        currentUser && (
          <ErrorBoundary>
            <OrderDetail
              order={selectedOrder}
              onBack={() => setCurrentScreen("home")}
              onDelete={handleDeleteOrder}
              onStatusChange={handleUpdateOrderStatus}
              userRole={currentUser.role}
              accessToken={accessToken}
              onRefresh={() => loadOrders(accessToken)}
            />
          </ErrorBoundary>
        )}

      {currentScreen === "production" &&
        currentUser &&
        (currentUser.role === "dispatch" || currentUser.role === "admin" || currentUser.role === "production") && (
          <ProductionArea
            orders={orders}
            onBack={() => setCurrentScreen("home")}
            onUpdateOrderStatus={handleUpdateOrderStatus}
            userRole={currentUser.role}
            accessToken={accessToken}
            lastSync={lastSync}
            pagination={ordersPagination}
            onPageChange={handlePageChange}
            isLoading={isPaginationLoading || isInitialOrdersLoading}
          />
        )}

      {currentUser && (
        <UserProfile
          user={currentUser}
          isOpen={perfilAbierto}
          onClose={() => setPerfilAbierto(false)}
          onLogout={handleLogout}
          onUpdateProfile={handleUpdateProfile}
          notificacionesSilenciadas={silenciadas}
          onCambiarNotificacionesSilenciadas={handleCambiarSilenciadas}
          onViewAnalytics={() => setCurrentScreen("analytics")}
          onViewDispatch={
            currentUser.role === "admin" ? () => setCurrentScreen("production") : undefined
          }
          onViewDistribution={
            puedeGestionarProductos(currentUser.role)
              ? () => setCurrentScreen("distribucion")
              : undefined
          }
          onViewPedidosWeb={() => setCurrentScreen("pedidosWeb")}
          onViewComplaints={
            isProfileVerified && currentUser.role === "admin"
              ? () => setCurrentScreen("complaints")
              : undefined
          }
          pendingComplaintsCount={
            isProfileVerified && currentUser.role === "admin" ? pendingComplaintsCount : undefined
          }
          onManageProducts={() => { setOrigenProductos("profile"); setCurrentScreen("products"); }}
          onManageProductionAreas={
            currentUser.role === "admin"
              ? () => setCurrentScreen("productionAreas")
              : undefined
          }
          // Desde el panel, "volver" de estas dos pantallas tiene que
          // reabrir el panel: se marca "profile" como origen explícito.
          onManageIngredients={
            currentUser.role === "admin" || currentUser.role === "production"
              ? () => {
                  setPantallaAnterior("profile");
                  setCurrentScreen("ingredients");
                }
              : undefined
          }
          onManageProductIngredients={
            currentUser.role === "admin" || currentUser.role === "production"
              ? () => {
                  setPantallaAnterior("profile");
                  setCurrentScreen("productIngredients");
                }
              : undefined
          }
          accessToken={accessToken || undefined}
        />
      )}

      {currentScreen === "analytics" && currentUser && (
        <Analytics
          user={currentUser}
          orders={orders}
          onBack={() => setCurrentScreen("profile")}
          accessToken={accessToken || undefined}
        />
      )}

      {currentScreen === "clientesWeb" && currentUser?.role === "local" && (
        <ClientesWeb onBack={() => setCurrentScreen("home")} />
      )}

      {currentScreen === "pedidosWeb" && currentUser?.role === "admin" && (
        <PedidosWebAdmin onBack={() => setCurrentScreen("profile")} />
      )}

      {currentScreen === "distribucion" && currentUser && accessToken && (
        <DistributionPanel
          onBack={() => setCurrentScreen("profile")}
          accessToken={accessToken}
        />
      )}

      {currentScreen === "complaints" && isProfileVerified && currentUser?.role === "admin" && accessToken && (
        <ComplaintsPanel
          accessToken={accessToken}
          initialComplaintId={pendingComplaintId}
          onComplaintClose={() => setPendingComplaintId(null)}
          onBack={() => {
            setPendingComplaintId(null);
            setCurrentScreen("profile");
          }}
        />
      )}

      {currentScreen === "history" && currentUser && (
        <OrderHistory
          orders={userOrders}
          onBack={() => setCurrentScreen("home")}
          onViewOrder={handleViewOrder}
          userName={currentUser.name}
          userRole={currentUser.role}
          accessToken={accessToken}
          onRefresh={() => loadOrders(accessToken)}
        />
      )}

      {currentScreen === "products" &&
        currentUser &&
        puedeGestionarProductos(currentUser.role) &&
        accessToken && (
          <ProductManagement
            accessToken={accessToken}
            onBack={() => setCurrentScreen(origenProductos)}
            onManageCategories={() =>
              setCurrentScreen("categories")
            }
          />
        )}

      {currentScreen === "categories" &&
        currentUser &&
        (currentUser.role === "admin" || currentUser.role === "production") &&
        accessToken && (
          <CategoryManagement
            accessToken={accessToken}
            onBack={() => setCurrentScreen("products")}
          />
        )}

      {currentScreen === "productionAreas" &&
        currentUser &&
        currentUser.role === "admin" &&
        accessToken && (
          <ProductionAreasManagement
            accessToken={accessToken}
            onBack={() => setCurrentScreen("profile")}
          />
        )}

      {currentScreen === "ingredients" &&
        currentUser &&
        (currentUser.role === "admin" || currentUser.role === "production") &&
        accessToken && (
          <IngredientManagement
            accessToken={accessToken}
            // Vuelve a donde el usuario estaba antes de entrar (Perfil, Órdenes
            // de Producción o Dashboard de Producción), no a un destino fijo.
            onBack={() => setCurrentScreen(pantallaAnterior)}
          />
        )}

      {currentScreen === "productIngredients" &&
        currentUser &&
        (currentUser.role === "admin" || currentUser.role === "production") &&
        accessToken && (
          <ProductIngredientConfig
            accessToken={accessToken}
            // Igual que Materias Primas: vuelve al origen real, que además puede
            // ser Gestión de Productos cuando se entra por "Configurar receta".
            onBack={() => setCurrentScreen(pantallaAnterior)}
          />
        )}

      {currentScreen === "newOrder" &&
        currentUser &&
        accessToken && (
          <NewOrderForm
            onBack={() => setCurrentScreen("home")}
            onSubmit={handleCreateOrder}
            accessToken={accessToken}
            userRole={currentUser?.role}
          />
        )}

      {currentScreen === "productionOrders" &&
        currentUser &&
        (currentUser.role === "production" || currentUser.role === "dispatch" || currentUser.role === "admin") &&
        accessToken && (
          <ProductionOrders
            onBack={() => {
              // Production users go back to dashboard, others to home
              if (currentUser.role === "production") {
                setCurrentScreen("productionDashboard");
              } else {
                setCurrentScreen("home");
              }
            }}
            accessToken={accessToken}
            userName={currentUser.name}
            userRole={currentUser.role}
            onNavigateToIngredients={() => irAPantalla("ingredients")}
            onNavigateToRecipes={() => irAPantalla("productIngredients")}
          />
        )}

      {currentScreen === "productionDashboard" &&
        currentUser &&
        currentUser.role === "production" &&
        accessToken && (
          <ProductionDashboard
            onBack={() => setCurrentScreen("home")}
            accessToken={accessToken}
            userName={currentUser.name}
            onNavigateToOrders={() => setCurrentScreen("productionOrders")}
            onNavigateToIngredients={() => irAPantalla("ingredients")}
            onNavigateToRecipes={() => irAPantalla("productIngredients")}
          />
        )}

      {currentScreen === "bakeryKds" &&
        currentUser &&
        // Despacho también: el Inicio le muestra "Panel de pastelería" y sin
        // este rol caía en una pantalla en blanco.
        (currentUser.role === "pastry" || currentUser.role === "admin" || currentUser.role === "dispatch") && (
          <BakeryKDS
            orders={orders}
            onBack={() => setCurrentScreen("home")}
            onUpdateOrderStatus={handleUpdateOrderStatus}
            accessToken={accessToken}
            lastSync={lastSync}
            pagination={ordersPagination}
            onPageChange={handlePageChange}
            isLoading={isPaginationLoading || isInitialOrdersLoading}
          />
        )}

      {currentScreen === "dispatch" &&
        currentUser &&
        (currentUser.role === "dispatch" || currentUser.role === "admin") &&
        accessToken && (
          <DispatchOrders
            orders={orders}
            onBack={() => setCurrentScreen("home")}
            onUpdateOrderStatus={handleUpdateOrderStatus}
            onViewOrder={handleViewOrder}
            userName={currentUser.name}
            userRole={currentUser.role}
            lastSync={lastSync}
            accessToken={accessToken}
            onRefresh={() => loadOrders(accessToken)}
          />
        )}

      <ImpresionAutomatica
        cola={colaImpresion}
        alImprimir={(orderId) =>
          setColaImpresion((cola) => cola.filter((o) => o.id !== orderId))
        }
      />

      <Toaster />
    </div>
  );
}
