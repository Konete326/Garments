import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentType,
} from 'react';
import { Loader2 } from 'lucide-react';
import { MotionConfig } from 'motion/react';
import {
  api,
  fetchAccessibleBranches,
  fetchCurrentUser,
  getActiveBranchId,
  getCsrfToken,
  logoutSession,
  setActiveBranchId,
  switchActiveBranch,
  type AuthUser,
  type BranchItem,
} from '@/lib/api';
import {
  getSyncStatus,
  startOfflineSyncLoop,
  subscribeSyncStatus,
  type SyncStatus,
} from '@/lib/offlineSync';
import { useRealtimeRefresh } from '@/lib/useRealtimeRefresh';
import {
  applyThemeToDocument,
  getStoredDensity,
  getStoredPalette,
  getStoredThemeMode,
  resolveEffectiveDark,
  saveDensity,
  savePalette,
  saveThemeMode,
  setActiveThemeUser,
  type CorbelPalette,
  type DensityMode,
  type ThemeMode,
} from '@/lib/theme';
import {
  buildRouteHash,
  canAccessRoute,
  CorbelShell,
  getRoleUrlPrefix,
  isPlatformSuperAdmin,
  isUserAdmin,
  parseRouteFromHash,
  type AppRoute,
  type NotificationItem,
  type ToastItem,
} from '@/components/CorbelShell';
import { getSetupDoneKey, SetupWizardModal } from '@/components/SetupWizardModal';
import { ConstellationPreloader } from '@/components/ui/constellation-preloader';
import { UpdateFreezeOverlay } from '@/components/UpdateFreezeOverlay';
import { PostUpdateModal } from '@/components/PostUpdateModal';
import { LoginPage } from '@/pages/LoginPage';
import { DashboardPage } from '@/pages/DashboardPage';
import { SettingsPage, type SettingsTab } from '@/pages/SettingsPage';
import { ChangelogPage } from '@/pages/ChangelogPage';
import { PlatformSuperAdminPage } from '@/pages/PlatformSuperAdminPage';

interface ElectronBridge {
  installUpdate?: () => void | Promise<void>;
  onUpdateAvailable?: (callback: () => void) => (() => void) | void;
}

declare global {
  interface Window {
    electronAPI?: ElectronBridge;
  }
}

export interface ModulePageProps {
  branchId?: string | null;
  user?: AuthUser;
  onNavigate?: (route: AppRoute) => void;
  onToast?: (title: string, description?: string, tone?: 'default' | 'success' | 'danger') => void;
}

const SLOT_FILES: Record<Exclude<AppRoute, 'dashboard' | 'settings' | 'changelog' | 'tenants'>, { file: string; exportName: string; title: string; subtitle: string }> = {
  pos: {
    file: './pages/PosPage.tsx',
    exportName: 'PosPage',
    title: 'POS Counter',
    subtitle: 'Garments barcode billing, size/color picker, and Pakistan payment splits.',
  },
  orders: {
    file: './pages/OrdersPage.tsx',
    exportName: 'OrdersPage',
    title: 'Orders & Bills',
    subtitle: 'Completed receipts, returns, exchanges, and invoice reprints.',
  },
  items: {
    file: './pages/ItemsPage.tsx',
    exportName: 'ItemsPage',
    title: 'Garments & Stock',
    subtitle: 'Color × Size inventory matrix, SKU pricing, and stock adjustments.',
  },
  categories: {
    file: './pages/CategoriesPage.tsx',
    exportName: 'CategoriesPage',
    title: 'Categories',
    subtitle: 'Organize garment groups so products stay structured at billing and inventory.',
  },
  customers: {
    file: './pages/CustomersPage.tsx',
    exportName: 'CustomersPage',
    title: 'Customers',
    subtitle: 'Customer directory, khata dues, and credit ledger.',
  },
  suppliers: {
    file: './pages/SuppliersPage.tsx',
    exportName: 'SuppliersPage',
    title: 'Suppliers',
    subtitle: 'Fabric mills, garment wholesalers, and supplier payables.',
  },
  purchases: {
    file: './pages/PurchasesPage.tsx',
    exportName: 'PurchasesPage',
    title: 'Purchases',
    subtitle: 'Stock receivings, purchase orders, and supplier returns.',
  },
  expenses: {
    file: './pages/ExpensesPage.tsx',
    exportName: 'ExpensesPage',
    title: 'Expenses',
    subtitle: 'Outlet cashbook, rent, utilities, and daily operating costs.',
  },
  reports: {
    file: './pages/ReportsPage.tsx',
    exportName: 'ReportsPage',
    title: 'Reports',
    subtitle: 'Daily PKR sales summaries, item velocity, and payment breakdowns.',
  },
  superadmin: {
    file: './pages/SuperAdminPage.tsx',
    exportName: 'SuperAdminPage',
    title: 'Outlets & Admin',
    subtitle: 'Multi-branch management, staff roles, and outlet controls.',
  },
};

// Auto-discover module pages dropped into src/pages/ without breaking builds when absent
const dynamicPageModules = import.meta.glob<Record<string, unknown>>([
  './pages/*.tsx',
  '!./pages/LoginPage.tsx',
  '!./pages/DashboardPage.tsx',
  '!./pages/SettingsPage.tsx',
  '!./pages/ChangelogPage.tsx',
  '!./pages/PlatformSuperAdminPage.tsx',
]);

function ModuleSlotPlaceholder({ title, subtitle }: { title: string; subtitle: string }) {
  return (
    <div className="corbel-pane flex min-h-[16rem] flex-col items-start justify-center gap-2">
      <span
        className="rounded-md px-2 py-0.5 text-xs font-medium"
        style={{ backgroundColor: 'var(--corbel-muted)', color: 'var(--corbel-muted-fg)' }}
      >
        Module slot ready
      </span>
      <h1 className="text-xl font-semibold tracking-tight">{title}</h1>
      <p className="max-w-lg text-sm" style={{ color: 'var(--corbel-muted-fg)' }}>
        {subtitle}
      </p>
    </div>
  );
}

const lazySlotCache = new Map<
  Exclude<AppRoute, 'dashboard' | 'settings' | 'changelog' | 'tenants'>,
  ComponentType<ModulePageProps>
>();

function getSlotComponent(
  route: Exclude<AppRoute, 'dashboard' | 'settings' | 'changelog' | 'tenants'>
): ComponentType<ModulePageProps> {
  const cached = lazySlotCache.get(route);
  if (cached) return cached;

  const meta = SLOT_FILES[route];
  const loader = dynamicPageModules[meta.file];

  if (!loader) {
    const Fallback: ComponentType<ModulePageProps> = () => (
      <ModuleSlotPlaceholder title={meta.title} subtitle={meta.subtitle} />
    );
    lazySlotCache.set(route, Fallback);
    return Fallback;
  }

  const LazyPage = lazy<ComponentType<ModulePageProps>>(
    async (): Promise<{ default: ComponentType<ModulePageProps> }> => {
      const mod = await loader();
      const resolved =
        (mod.default as ComponentType<ModulePageProps> | undefined) ||
        (mod[meta.exportName] as ComponentType<ModulePageProps> | undefined);
      if (!resolved) {
        const EmptySlot: ComponentType<ModulePageProps> = () => (
          <ModuleSlotPlaceholder title={meta.title} subtitle={meta.subtitle} />
        );
        return { default: EmptySlot };
      }
      return { default: resolved };
    }
  );

  lazySlotCache.set(route, LazyPage);
  return LazyPage;
}

function readRouteFromHash(): AppRoute {
  const parsed = parseRouteFromHash();
  return parsed.route || 'dashboard';
}

export function App() {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [authChecking, setAuthChecking] = useState(true);
  const [branches, setBranches] = useState<BranchItem[]>([]);
  const [activeBranchId, setActiveBranchIdState] = useState<string | null>(getActiveBranchId());
  const [activeRoute, setActiveRoute] = useState<AppRoute>(readRouteFromHash);
  const [settingsTabRequest, setSettingsTabRequest] = useState<{ tab: SettingsTab; seq: number }>({
    tab: 'appearance',
    seq: 0,
  });
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [dismissedAlertIds, setDismissedAlertIds] = useState<string[]>([]);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [updateAvailable, setUpdateAvailable] = useState(false);
  const [updateOverlayOpen, setUpdateOverlayOpen] = useState(false);
  const [postUpdateModalOpen, setPostUpdateModalOpen] = useState(false);
  const [showLoginPreloader, setShowLoginPreloader] = useState(false);
  const [syncStatus, setSyncStatus] = useState<SyncStatus>(() => getSyncStatus());
  const [setupWizardOpen, setSetupWizardOpen] = useState(false);
  const waitingWorkerRef = useRef<ServiceWorker | null>(null);

  // Appearance state
  const [themeMode, setThemeMode] = useState<ThemeMode>(getStoredThemeMode);
  const [palette, setPalette] = useState<CorbelPalette>(getStoredPalette);
  const [density, setDensity] = useState<DensityMode>(getStoredDensity);
  const [effectiveDark, setEffectiveDark] = useState<boolean>(() =>
    resolveEffectiveDark(getStoredThemeMode())
  );

  // Apply initial theme once on mount
  useEffect(() => {
    applyThemeToDocument(themeMode, palette, density, false);
    setEffectiveDark(resolveEffectiveDark(themeMode));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Sync OS preference changes + cross-tab storage events without interrupting active View Transitions
  useEffect(() => {
    const mql = window.matchMedia?.('(prefers-color-scheme: dark)');
    const onOsChange = () => {
      if (themeMode === 'system') {
        applyThemeToDocument('system', palette, density, true);
        setEffectiveDark(resolveEffectiveDark('system'));
      }
    };
    mql?.addEventListener('change', onOsChange);

    const onStorage = (e: StorageEvent) => {
      if (e.key === 'edg_color_scheme' || e.key === 'edg_palette' || e.key === 'edg_density') {
        const nextMode = getStoredThemeMode();
        const nextPalette = getStoredPalette();
        const nextDensity = getStoredDensity();
        setThemeMode(nextMode);
        setPalette(nextPalette);
        setDensity(nextDensity);
        applyThemeToDocument(nextMode, nextPalette, nextDensity, false);
        setEffectiveDark(resolveEffectiveDark(nextMode));
      }
    };
    window.addEventListener('storage', onStorage);
    return () => {
      mql?.removeEventListener('change', onOsChange);
      window.removeEventListener('storage', onStorage);
    };
  }, [themeMode, palette, density]);

  const pushToast = useCallback(
    (title: string, description?: string, tone: ToastItem['tone'] = 'default') => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      setToasts((prev) => [...prev.slice(-3), { id, title, description, tone }]);
      window.setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 4200);
    },
    []
  );

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const getSafeHomeRoute = useCallback(
    (authUser: AuthUser | null | undefined): AppRoute =>
      isPlatformSuperAdmin(authUser) ? 'tenants' : 'dashboard',
    []
  );

  const syncRoleUrl = useCallback(
    (authUser: AuthUser, route: AppRoute) => {
      const targetHash = buildRouteHash(authUser, route);
      if (window.location.hash !== targetHash) {
        window.history.replaceState(null, '', targetHash);
      }
    },
    []
  );

  // Sync hash navigation + enforce strict role-prefix & route-level permission guard
  useEffect(() => {
    const applyHashGuard = (notifyOnDeny: boolean) => {
      const parsed = parseRouteFromHash();
      if (!user) {
        setActiveRoute(parsed.route || 'dashboard');
        return;
      }

      const expectedPrefix = getRoleUrlPrefix(user);
      const fallback = getSafeHomeRoute(user);

      // Unknown or missing route -> silently normalize to role home
      if (!parsed.route) {
        setActiveRoute(fallback);
        syncRoleUrl(user, fallback);
        return;
      }

      const wrongPrefix = parsed.prefix !== null && parsed.prefix !== expectedPrefix;
      const unauthorizedRoute = !canAccessRoute(user, parsed.route);

      if (wrongPrefix || unauthorizedRoute) {
        setActiveRoute(fallback);
        syncRoleUrl(user, fallback);
        if (notifyOnDeny) {
          pushToast('Access denied', 'You do not have permission to open that page.', 'danger');
        }
        return;
      }

      setActiveRoute(parsed.route);
      syncRoleUrl(user, parsed.route);
    };

    applyHashGuard(Boolean(user));
    const onHashChange = () => applyHashGuard(true);
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, [user, getSafeHomeRoute, syncRoleUrl, pushToast]);

  const navigate = useCallback(
    (route: AppRoute) => {
      if (!user) {
        setActiveRoute(route);
        return;
      }
      const fallback = getSafeHomeRoute(user);
      if (!canAccessRoute(user, route)) {
        setActiveRoute(fallback);
        syncRoleUrl(user, fallback);
        pushToast('Access denied', 'You do not have permission to open that page.', 'danger');
        return;
      }
      setActiveRoute(route);
      const targetHash = buildRouteHash(user, route);
      if (window.location.hash !== targetHash) {
        window.location.hash = targetHash;
      }
    },
    [user, getSafeHomeRoute, syncRoleUrl, pushToast]
  );

  // Detect PWA Service Worker updates and Electron desktop updates
  useEffect(() => {
    let cleanupElectron: (() => void) | undefined;
    if (typeof window.electronAPI?.onUpdateAvailable === 'function') {
      const maybeUnsub = window.electronAPI.onUpdateAvailable(() => {
        setUpdateAvailable(true);
      });
      if (typeof maybeUnsub === 'function') {
        cleanupElectron = maybeUnsub;
      }
    }

    if (!('serviceWorker' in navigator)) {
      return () => {
        cleanupElectron?.();
      };
    }

    let reloading = false;
    const onControllerChange = () => {
      if (reloading) return;
      reloading = true;
      window.location.reload();
    };
    navigator.serviceWorker.addEventListener('controllerchange', onControllerChange);

    let activeReg: ServiceWorkerRegistration | null = null;
    const onUpdateFound = () => {
      const installing = activeReg?.installing;
      if (!installing) return;
      installing.addEventListener('statechange', () => {
        if (installing.state === 'installed' && navigator.serviceWorker.controller) {
          waitingWorkerRef.current = installing;
          setUpdateAvailable(true);
        }
      });
    };

    navigator.serviceWorker
      .getRegistration()
      .then((reg) => {
        if (!reg) return;
        activeReg = reg;
        if (reg.waiting) {
          waitingWorkerRef.current = reg.waiting;
          setUpdateAvailable(true);
        }
        reg.addEventListener('updatefound', onUpdateFound);
      })
      .catch(() => {
        // Ignore service worker lookup errors in unsupported contexts
      });

    return () => {
      cleanupElectron?.();
      navigator.serviceWorker.removeEventListener('controllerchange', onControllerChange);
      activeReg?.removeEventListener('updatefound', onUpdateFound);
    };
  }, []);

  const lastVersionCheckRef = useRef<number>(0);

  const checkServerVersion = useCallback(async (): Promise<boolean> => {
    try {
      lastVersionCheckRef.current = Date.now();
      const res = await fetch(`/version.json?t=${Date.now()}`, { cache: 'no-store' });
      if (!res.ok) return false;
      const data = (await res.json()) as { version?: string; mandatory?: boolean };
      const currentVersion =
        typeof __APP_BUILD_VERSION__ !== 'undefined' ? String(__APP_BUILD_VERSION__) : '';
      if (data?.version && currentVersion && data.version !== currentVersion) {
        setUpdateAvailable(true);
        if (data.mandatory === true) {
          setUpdateOverlayOpen(true);
        }
        return true;
      }
    } catch {
      // Ignore network/offline errors during version check
    }
    return false;
  }, []);

  // Listen for Vite lazy-chunk preload failures on stale tabs -> auto-open UpdateFreezeOverlay
  useEffect(() => {
    const onPreloadError = (e: Event) => {
      e.preventDefault();
      setUpdateAvailable(true);
      setUpdateOverlayOpen(true);
    };
    window.addEventListener('vite:preloadError', onPreloadError);
    return () => window.removeEventListener('vite:preloadError', onPreloadError);
  }, []);

  // Lightweight open-tab version detection (stops completely once updateAvailable is true)
  useEffect(() => {
    if (updateAvailable) return;

    const bootTimer = window.setTimeout(() => {
      void checkServerVersion();
    }, 3000);

    const onFocusOrVisible = () => {
      if (document.visibilityState !== 'visible') return;
      if (Date.now() - lastVersionCheckRef.current < 30_000) return;
      void checkServerVersion();
    };

    window.addEventListener('focus', onFocusOrVisible);
    document.addEventListener('visibilitychange', onFocusOrVisible);

    const interval = window.setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      void checkServerVersion();
    }, 45_000);

    return () => {
      window.clearTimeout(bootTimer);
      window.clearInterval(interval);
      window.removeEventListener('focus', onFocusOrVisible);
      document.removeEventListener('visibilitychange', onFocusOrVisible);
    };
  }, [updateAvailable, checkServerVersion]);

  const handlePrepareUpdate = useCallback(async () => {
    await checkServerVersion();
    if ('serviceWorker' in navigator) {
      try {
        const reg = await navigator.serviceWorker.getRegistration();
        await reg?.update();
        if (reg?.waiting) {
          waitingWorkerRef.current = reg.waiting;
        }
      } catch {
        // Ignore SW check errors
      }
    }
  }, [checkServerVersion]);

  const handleApplyUpdate = useCallback(async () => {
    try {
      window.localStorage.setItem('edg_show_post_update', '1');
      window.localStorage.setItem('edg_just_updated', '1');
    } catch {
      // Ignore storage errors
    }
    if (typeof window.electronAPI?.installUpdate === 'function') {
      void window.electronAPI.installUpdate();
      return;
    }
    if (typeof caches !== 'undefined') {
      try {
        const keys = await caches.keys();
        await Promise.all(keys.map((k) => caches.delete(k)));
      } catch {
        // Ignore cache cleanup errors
      }
    }
    if (waitingWorkerRef.current) {
      waitingWorkerRef.current.postMessage({ type: 'SKIP_WAITING' });
      window.setTimeout(() => window.location.reload(), 600);
      return;
    }
    window.location.reload();
  }, []);

  const handleCheckOrInstallUpdate = useCallback(async () => {
    if (updateAvailable) {
      setUpdateOverlayOpen(true);
      return;
    }
    const foundViaVersion = await checkServerVersion();
    if (foundViaVersion) {
      setUpdateOverlayOpen(true);
      return;
    }
    if ('serviceWorker' in navigator) {
      try {
        const reg = await navigator.serviceWorker.getRegistration();
        await reg?.update();
        if (reg?.waiting) {
          waitingWorkerRef.current = reg.waiting;
          setUpdateAvailable(true);
          setUpdateOverlayOpen(true);
          return;
        }
      } catch {
        // Ignore SW errors
      }
    }
    pushToast('Up to date', 'You are running the latest version of ELiteDev Garments.');
  }, [updateAvailable, checkServerVersion, pushToast]);

  // Subscribe to offline sync queue & server mirror status
  useEffect(() => {
    const unsub = subscribeSyncStatus(setSyncStatus);
    const stopLoop = startOfflineSyncLoop(Boolean(user) && !isPlatformSuperAdmin(user), getCsrfToken);
    return () => {
      unsub();
      stopLoop();
    };
  }, [user]);

  const handleOpenProfile = useCallback(() => {
    setSettingsTabRequest((prev) => ({ tab: 'profile', seq: prev.seq + 1 }));
    navigate('settings');
  }, [navigate]);

  const loadGlobalNotifications = useCallback(async () => {
    if (!user) return;
    try {
      const [overviewRes, outRes] = await Promise.allSettled([
        api.get<{ lowStock?: { count?: number; items?: Array<{ name?: string; qty?: number }> } }>(
          '/dashboard/getOverview',
          { filter: 'month' }
        ),
        api.get<unknown>('/items', {
          limit: 5,
          page: 1,
          filters: JSON.stringify({ stockLevel: 'out' }),
        }),
      ]);

      const nextAlerts: NotificationItem[] = [];

      if (outRes.status === 'fulfilled') {
        const raw = outRes.value.data;
        const docs = Array.isArray(raw)
          ? raw
          : raw && typeof raw === 'object'
            ? ((raw as Record<string, unknown>).docs ||
                (raw as Record<string, unknown>).items ||
                (raw as Record<string, unknown>).data ||
                [])
            : [];
        const list = Array.isArray(docs) ? (docs as Array<{ _id?: string; name?: string; title?: string }>) : [];
        if (list.length > 0) {
          const names = list
            .slice(0, 2)
            .map((i) => i.name || i.title || 'Item')
            .join(', ');
          nextAlerts.push({
            id: `out-of-stock-${list.length}`,
            title: `${list.length}${list.length >= 5 ? '+' : ''} items out of stock`,
            detail: names,
            route: 'items',
          });
        }
      }

      if (overviewRes.status === 'fulfilled') {
        const low = overviewRes.value.data?.lowStock;
        if (low && (low.count ?? 0) > 0) {
          const lowNames = (low.items || [])
            .filter((i) => Number(i.qty ?? 0) > 0)
            .slice(0, 2)
            .map((i) => `${i.name || 'Item'} (${i.qty ?? 0} left)`)
            .join(', ');
          nextAlerts.push({
            id: `low-stock-${low.count}`,
            title: `${low.count} items low on stock`,
            detail: lowNames || 'Check stock levels in Garments & Stock.',
            route: 'items',
          });
        }
      }

      setNotifications(nextAlerts);
    } catch {
      // Keep previous alerts on transient network error
    }
  }, [user]);

  useEffect(() => {
    if (!user) return;
    setDismissedAlertIds([]);
    void loadGlobalNotifications();
  }, [user, activeBranchId, loadGlobalNotifications]);

  useRealtimeRefresh(loadGlobalNotifications, {
    enabled: Boolean(user) && !isPlatformSuperAdmin(user),
    intervalMs: 30000,
  });

  const handleDismissNotification = useCallback((id: string) => {
    setDismissedAlertIds((prev) => (prev.includes(id) ? prev : [...prev, id]));
  }, []);

  const handleClearNotifications = useCallback(() => {
    setDismissedAlertIds((prev) => {
      const merged = new Set(prev);
      notifications.forEach((n) => merged.add(n.id));
      return Array.from(merged);
    });
  }, [notifications]);

  const visibleNotifications = useMemo(
    () => notifications.filter((n) => !dismissedAlertIds.includes(n.id)),
    [notifications, dismissedAlertIds]
  );

  const syncTenantProfileDefaults = useCallback((authUser: AuthUser | null) => {
    const defaults = authUser?.profile_defaults;
    if (!defaults || typeof defaults !== 'object') return;
    try {
      const existingRaw = window.localStorage.getItem('edg_brand_profile');
      const existing = existingRaw ? (JSON.parse(existingRaw) as Record<string, string>) : {};
      const next: Record<string, string> = {
        brandName: existing.brandName || authUser.branch_access?.[0]?.branch?.store_name || '',
        brandLogo: existing.brandLogo || defaults.logo_url || '',
        website: existing.website || defaults.website || '',
        storeAddress: existing.storeAddress || defaults.address || '',
        receiptFooter: existing.receiptFooter || defaults.receipt_footer || '',
        storePhone: existing.storePhone || defaults.phone || '',
        storeEmail: existing.storeEmail || authUser.email || '',
      };
      if (!existingRaw) {
        window.localStorage.setItem('edg_brand_profile', JSON.stringify(next));
        window.dispatchEvent(new CustomEvent('edg:brand-updated', { detail: next }));
      }
    } catch {
      // Ignore storage errors
    }
  }, []);

  const syncBranchesAndWizard = useCallback(
    async (authUser: AuthUser, checkActive?: () => boolean) => {
      const list = await fetchAccessibleBranches();
      if (checkActive && !checkActive()) return;
      setBranches(list);
      if (list.length > 0) {
        const currentStored = getActiveBranchId();
        const isStillValid = currentStored && list.some((b) => b._id === currentStored);
        const resolvedBranchId = isStillValid ? currentStored : list[0]._id;
        if (!isStillValid) {
          setActiveBranchId(resolvedBranchId);
        }
        setActiveBranchIdState(resolvedBranchId);

        if (isUserAdmin(authUser) && !isPlatformSuperAdmin(authUser)) {
          let setupDone = false;
          try {
            setupDone = Boolean(window.localStorage.getItem(getSetupDoneKey(authUser)));
          } catch {
            setupDone = false;
          }
          const primary = list[0];
          const needsSetup =
            !setupDone && !primary?.store_telephone?.trim() && !primary?.store_address?.trim();
          if (needsSetup) {
            setSetupWizardOpen(true);
          }
        }
      } else {
        setActiveBranchId(null);
        setActiveBranchIdState(null);
      }
    },
    []
  );

  const applyPerUserTheme = useCallback((authUser: AuthUser) => {
    const userTheme = setActiveThemeUser(authUser.email || authUser.username || authUser._id);
    setThemeMode(userTheme.mode);
    setPalette(userTheme.palette);
    setDensity(userTheme.density);
    setEffectiveDark(resolveEffectiveDark(userTheme.mode));
  }, []);

  // Restore session on boot
  useEffect(() => {
    let active = true;
    fetchCurrentUser()
      .then(async (currentUser) => {
        if (!active) return;
        setUser(currentUser);
        if (currentUser) {
          applyPerUserTheme(currentUser);
          syncTenantProfileDefaults(currentUser);
          const parsed = parseRouteFromHash();
          const fallback = isPlatformSuperAdmin(currentUser) ? 'tenants' : 'dashboard';
          const initialRoute =
            parsed.route && canAccessRoute(currentUser, parsed.route) ? parsed.route : fallback;
          setActiveRoute(initialRoute);
          window.history.replaceState(null, '', buildRouteHash(currentUser, initialRoute));

          if (!isPlatformSuperAdmin(currentUser)) {
            await syncBranchesAndWizard(currentUser, () => active);
          }

          try {
            if (window.localStorage.getItem('edg_show_post_update') === '1') {
              window.localStorage.removeItem('edg_show_post_update');
              if (active) setPostUpdateModalOpen(true);
            }
          } catch {
            // Ignore storage errors
          }
        }
      })
      .finally(() => {
        if (active) setAuthChecking(false);
      });
    return () => {
      active = false;
    };
  }, [applyPerUserTheme, syncTenantProfileDefaults, syncBranchesAndWizard]);

  const handleLoginSuccess = useCallback(async (loggedInUser: AuthUser) => {
    setShowLoginPreloader(true);
    setUser(loggedInUser);
    applyPerUserTheme(loggedInUser);
    syncTenantProfileDefaults(loggedInUser);
    const homeRoute: AppRoute = isPlatformSuperAdmin(loggedInUser) ? 'tenants' : 'dashboard';
    setActiveRoute(homeRoute);
    window.history.replaceState(null, '', buildRouteHash(loggedInUser, homeRoute));
    if (isPlatformSuperAdmin(loggedInUser)) {
      setBranches([]);
      pushToast('Signed in', 'Welcome to the Platform Super Admin portal.', 'success');
      return;
    }
    await syncBranchesAndWizard(loggedInUser);
    pushToast('Signed in', 'Welcome back to ELiteDev Garments.', 'success');
  }, [applyPerUserTheme, pushToast, syncTenantProfileDefaults, syncBranchesAndWizard]);

  const handleLogout = useCallback(async () => {
    await logoutSession();
    setActiveThemeUser(null);
    setUser(null);
    setBranches([]);
    setActiveBranchIdState(null);
    setSetupWizardOpen(false);
    setNotifications([]);
    setDismissedAlertIds([]);
  }, []);

  const handleSelectBranch = useCallback(
    async (branchId: string) => {
      await switchActiveBranch(branchId);
      setActiveBranchIdState(branchId);
      const found = branches.find((b) => b._id === branchId);
      pushToast(
        'Outlet switched',
        found?.store_name || found?.branch_name || found?.name || 'Active outlet updated.'
      );
    },
    [branches, pushToast]
  );

  const handleChangeThemeMode = useCallback(
    (nextMode: ThemeMode) => {
      setThemeMode(nextMode);
      saveThemeMode(nextMode);
      applyThemeToDocument(nextMode, palette, density, true);
      setEffectiveDark(resolveEffectiveDark(nextMode));
    },
    [palette, density]
  );

  const handleToggleDark = useCallback(() => {
    // 2-state toggle: target opposite of currently rendered scheme; revert to 'system' if target matches OS
    const targetDark = !effectiveDark;
    const osDark = window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false;
    const nextMode: ThemeMode = targetDark === osDark ? 'system' : targetDark ? 'dark' : 'light';
    handleChangeThemeMode(nextMode);
  }, [effectiveDark, handleChangeThemeMode]);

  const handleChangePalette = useCallback(
    (nextPalette: CorbelPalette) => {
      setPalette(nextPalette);
      savePalette(nextPalette);
      applyThemeToDocument(themeMode, nextPalette, density, 'palette');
    },
    [themeMode, density]
  );

  const handleChangeDensity = useCallback(
    (nextDensity: DensityMode) => {
      setDensity(nextDensity);
      saveDensity(nextDensity);
      applyThemeToDocument(themeMode, palette, nextDensity, false);
    },
    [themeMode, palette]
  );

  const handleResetAppearance = useCallback(() => {
    setThemeMode('system');
    setPalette('ocean');
    setDensity('normal');
    saveThemeMode('system');
    savePalette('ocean');
    saveDensity('normal');
    applyThemeToDocument('system', 'ocean', 'normal', true);
    setEffectiveDark(resolveEffectiveDark('system'));
    pushToast('Appearance reset', 'Restored default Ocean Blue theme.');
  }, [pushToast]);

  const activeSlotComponent = useMemo(() => {
    if (
      activeRoute === 'dashboard' ||
      activeRoute === 'settings' ||
      activeRoute === 'changelog' ||
      activeRoute === 'tenants'
    ) {
      return null;
    }
    if (user && !canAccessRoute(user, activeRoute)) return null;
    return getSlotComponent(activeRoute);
  }, [activeRoute, user]);

  if (authChecking) {
    return (
      <div
        className="flex min-h-svh items-center justify-center gap-2.5"
        style={{ backgroundColor: 'var(--corbel-bg)', color: 'var(--corbel-muted-fg)' }}
      >
        <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
        <span className="text-sm font-medium">Loading ELiteDev Garments...</span>
      </div>
    );
  }

  return (
    <MotionConfig reducedMotion="user">
      {!user ? (
        <LoginPage
          effectiveDark={effectiveDark}
          onToggleDark={handleToggleDark}
          onLoginSuccess={handleLoginSuccess}
        />
      ) : (
        <CorbelShell
          activeRoute={activeRoute}
          onNavigate={navigate}
          onOpenProfile={handleOpenProfile}
          user={user}
          branches={branches}
          activeBranchId={activeBranchId}
          onSelectBranch={handleSelectBranch}
          themeMode={themeMode}
          effectiveDark={effectiveDark}
          palette={palette}
          density={density}
          onToggleDark={handleToggleDark}
          onSelectPalette={handleChangePalette}
          onLogout={handleLogout}
          notifications={visibleNotifications}
          onDismissNotification={handleDismissNotification}
          onClearNotifications={handleClearNotifications}
          syncStatus={syncStatus}
          updateAvailable={updateAvailable}
          onApplyUpdate={() => setUpdateOverlayOpen(true)}
          toasts={toasts}
          onDismissToast={dismissToast}
        >
          {activeRoute === 'dashboard' && (
            <DashboardPage
              branchId={activeBranchId}
              user={user}
              onNavigate={navigate}
            />
          )}

          {activeRoute === 'settings' && (
            <SettingsPage
              user={user}
              onUserUpdated={setUser}
              initialTab={settingsTabRequest.tab}
              initialTabSeq={settingsTabRequest.seq}
              themeMode={themeMode}
              effectiveDark={effectiveDark}
              palette={palette}
              density={density}
              onChangeThemeMode={handleChangeThemeMode}
              onChangePalette={handleChangePalette}
              onChangeDensity={handleChangeDensity}
              onResetAppearance={handleResetAppearance}
              onOpenSetupWizard={() => setSetupWizardOpen(true)}
              onToast={pushToast}
            />
          )}

          {activeRoute === 'tenants' && <PlatformSuperAdminPage onToast={pushToast} />}

          {activeRoute === 'changelog' && (
            <ChangelogPage
              onNavigate={navigate}
              updateAvailable={updateAvailable}
              onCheckOrInstallUpdate={handleCheckOrInstallUpdate}
            />
          )}

          {activeSlotComponent && (
            <Suspense
              fallback={
                <div
                  className="corbel-pane flex min-h-[12rem] items-center justify-center gap-2 text-sm"
                  style={{ color: 'var(--corbel-muted-fg)' }}
                >
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  Loading module...
                </div>
              }
            >
              {(() => {
                const ActiveSlot = activeSlotComponent;
                return (
                  <ActiveSlot
                    branchId={activeBranchId}
                    user={user}
                    onNavigate={navigate}
                    onToast={pushToast}
                  />
                );
              })()}
            </Suspense>
          )}

          <SetupWizardModal
            open={setupWizardOpen}
            user={user}
            mainBranch={branches[0] || null}
            onClose={() => setSetupWizardOpen(false)}
            onBranchUpdated={() => {
              if (user) void syncBranchesAndWizard(user);
            }}
            onToast={pushToast}
          />

          <PostUpdateModal
            open={postUpdateModalOpen}
            user={user}
            onClose={() => setPostUpdateModalOpen(false)}
            onNavigate={navigate}
          />
        </CorbelShell>
      )}

      {showLoginPreloader && (
        <ConstellationPreloader
          stepDuration={0.95}
          exitDuration={0.8}
          exitStyle="expand"
          backgroundColor="var(--corbel-bg)"
          color="var(--corbel-primary)"
          showOncePerSession={false}
          onComplete={() => setShowLoginPreloader(false)}
        />
      )}

      <UpdateFreezeOverlay
        open={updateOverlayOpen}
        durationSeconds={5}
        onPrepareUpdate={handlePrepareUpdate}
        onRestartNow={handleApplyUpdate}
        onClose={() => setUpdateOverlayOpen(false)}
      />
    </MotionConfig>
  );
}

export default App;
