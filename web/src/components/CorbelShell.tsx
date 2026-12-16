import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ComponentType,
  type ReactNode,
} from 'react';
import {
  BarChart3,
  Bell,
  Building2,
  Command,
  Download,
  LayoutDashboard,
  LogOut,
  MoreHorizontal,
  Moon,
  Package,
  PanelLeftClose,
  PanelLeftOpen,
  Receipt,
  RefreshCw,
  Search,
  Settings,
  ShieldCheck,
  ShoppingBag,
  ShoppingCart,
  History,
  Sun,
  Tags,
  Truck,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import {
  getUserDisplayName,
  getUserInitials,
  type AuthUser,
  type BranchItem,
} from '@/lib/api';
import {
  type CorbelPalette,
  type DensityMode,
  type ThemeMode,
} from '@/lib/theme';
import type { SyncStatus } from '@/lib/offlineSync';
import { BrandLogoMark, SafeImage } from '@/components/BrandPlaceholder';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { usePwaInstall } from '@/lib/usePwaInstall';

export type AppRoute =
  | 'dashboard'
  | 'pos'
  | 'orders'
  | 'items'
  | 'categories'
  | 'customers'
  | 'suppliers'
  | 'purchases'
  | 'expenses'
  | 'reports'
  | 'superadmin'
  | 'tenants'
  | 'settings'
  | 'changelog';

export interface NavItem {
  id: AppRoute;
  label: string;
  shortLabel: string;
  group: 'core' | 'operations' | 'admin';
  keywords: string[];
  icon: ComponentType<{ className?: string; 'aria-hidden'?: boolean }>;
  adminOnly?: boolean;
}

export const NAV_ITEMS: readonly NavItem[] = [
  {
    id: 'dashboard',
    label: 'Dashboard',
    shortLabel: 'Home',
    group: 'core',
    keywords: ['overview', 'analytics', 'kpi', 'revenue', 'sales', 'summary'],
    icon: LayoutDashboard,
  },
  {
    id: 'categories',
    label: 'Categories',
    shortLabel: 'Categories',
    group: 'core',
    keywords: ['category', 'categories', 'groups', 'departments', 'unstitched', 'pret', 'kurtas', 'add category'],
    icon: Tags,
  },
  {
    id: 'items',
    label: 'Garments & Stock',
    shortLabel: 'Items',
    group: 'core',
    keywords: ['products', 'inventory', 'matrix', 'sizes', 'colors', 'sku', 'add garment'],
    icon: Package,
  },
  {
    id: 'pos',
    label: 'POS Counter',
    shortLabel: 'POS',
    group: 'core',
    keywords: ['billing', 'checkout', 'new sale', 'cashier', 'cart', 'register'],
    icon: ShoppingCart,
  },
  {
    id: 'orders',
    label: 'Orders & Bills',
    shortLabel: 'Orders',
    group: 'core',
    keywords: ['invoices', 'sales history', 'receipts', 'returns', 'refunds'],
    icon: Receipt,
  },
  {
    id: 'customers',
    label: 'Customers',
    shortLabel: 'Customers',
    group: 'operations',
    keywords: ['clients', 'dues', 'khata', 'receivables', 'add customer'],
    icon: Users,
  },
  {
    id: 'suppliers',
    label: 'Suppliers',
    shortLabel: 'Suppliers',
    group: 'operations',
    keywords: ['vendors', 'wholesalers', 'mills', 'factories', 'add supplier'],
    icon: Truck,
  },
  {
    id: 'purchases',
    label: 'Purchases',
    shortLabel: 'Purchases',
    group: 'operations',
    keywords: ['receivings', 'stock in', 'purchase orders', 'grn', 'new purchase'],
    icon: ShoppingBag,
  },
  {
    id: 'expenses',
    label: 'Expenses',
    shortLabel: 'Expenses',
    group: 'operations',
    keywords: ['cashbook', 'rent', 'utilities', 'bills', 'outflow'],
    icon: Wallet,
  },
  {
    id: 'reports',
    label: 'Reports',
    shortLabel: 'Reports',
    group: 'operations',
    keywords: ['daily sales', 'profit', 'statement', 'export', 'analytics'],
    icon: BarChart3,
  },
  {
    id: 'superadmin',
    label: 'Outlets & Admin',
    shortLabel: 'Admin',
    group: 'admin',
    keywords: ['superadmin', 'branches', 'outlets', 'roles', 'team'],
    icon: ShieldCheck,
    adminOnly: true,
  },
  {
    id: 'tenants',
    label: 'Tenants & Admins',
    shortLabel: 'Tenants',
    group: 'admin',
    keywords: ['tenants', 'store admins', 'mongodb', 'platform', 'super admin'],
    icon: ShieldCheck,
    adminOnly: true,
  },
  {
    id: 'settings',
    label: 'Settings',
    shortLabel: 'Settings',
    group: 'admin',
    keywords: ['profile', 'appearance', 'theme', 'palette', 'printer', 'store'],
    icon: Settings,
  },
  {
    id: 'changelog',
    label: "What's New",
    shortLabel: 'Updates',
    group: 'admin',
    keywords: ['whats new', 'updates', 'changelog', 'release notes', 'features'],
    icon: History,
  },
];

export function isPlatformSuperAdmin(user: AuthUser | null | undefined): boolean {
  if (!user) return false;
  return Boolean(
    user.is_platform_super_admin || user.email?.trim().toLowerCase() === 'admin@gmail.com'
  );
}

export type RoleUrlPrefix = 'superadmin' | 'admin' | 'staff';

const ROUTE_TO_URL_SLUG: Record<AppRoute, string> = {
  dashboard: 'dashboard',
  categories: 'categories',
  items: 'items',
  pos: 'pos',
  orders: 'orders',
  customers: 'customers',
  suppliers: 'suppliers',
  purchases: 'purchases',
  expenses: 'expenses',
  reports: 'reports',
  superadmin: 'outlets',
  tenants: 'tenants',
  settings: 'settings',
  changelog: 'changelog',
};

const URL_SLUG_TO_ROUTE = new Map<string, AppRoute>([
  ...Object.entries(ROUTE_TO_URL_SLUG).map(([route, slug]) => [slug, route as AppRoute] as const),
  ['superadmin', 'superadmin'],
]);

export function getRoleUrlPrefix(user: AuthUser | null | undefined): RoleUrlPrefix {
  if (isPlatformSuperAdmin(user)) return 'superadmin';
  if (isUserAdmin(user)) return 'admin';
  return 'staff';
}

export function buildRouteHash(user: AuthUser | null | undefined, route: AppRoute): string {
  const prefix = getRoleUrlPrefix(user);
  const slug = ROUTE_TO_URL_SLUG[route] || route;
  return `#/${prefix}/${slug}`;
}

export function parseRouteFromHash(hash?: string): {
  route: AppRoute | null;
  prefix: RoleUrlPrefix | null;
} {
  const raw = (hash !== undefined ? hash : typeof window !== 'undefined' ? window.location.hash : '')
    .replace(/^#\/?/, '')
    .trim()
    .toLowerCase();
  if (!raw) return { route: null, prefix: null };

  const parts = raw.split('/').filter(Boolean);
  if (parts.length >= 2 && (parts[0] === 'superadmin' || parts[0] === 'admin' || parts[0] === 'staff')) {
    const prefix = parts[0] as RoleUrlPrefix;
    const route = URL_SLUG_TO_ROUTE.get(parts[1]) ?? null;
    return { route, prefix };
  }

  const route = URL_SLUG_TO_ROUTE.get(parts[0]) ?? null;
  return { route, prefix: null };
}

const ROUTE_ACCESS_KEYS: Partial<Record<AppRoute, readonly string[]>> = {
  pos: ['pos', 'sales', 'billing'],
  orders: ['orders', 'sales', 'bills'],
  items: ['items', 'item', 'products', 'inventory'],
  categories: ['categories', 'category'],
  customers: ['customers', 'customer'],
  suppliers: ['suppliers', 'supplier'],
  purchases: ['purchases', 'purchase', 'receiving'],
  expenses: ['expenses', 'expense'],
  reports: ['reports', 'report'],
};

export function isUserAdmin(user: AuthUser | null | undefined): boolean {
  if (!user || isPlatformSuperAdmin(user)) return false;
  const role = String(user.role || user.usertype || '').trim().toLowerCase();
  return role === 'admin' || role === 'super_admin' || role === 'owner';
}

function hasAccessEntry(entry: unknown): boolean {
  if (typeof entry === 'boolean') return entry;
  if (entry && typeof entry === 'object') {
    return Object.values(entry as Record<string, unknown>).some((v) => v === true || v === 'true' || v === 1);
  }
  return false;
}

export function canAccessRoute(user: AuthUser | null | undefined, route: AppRoute): boolean {
  if (!user) return false;
  if (isPlatformSuperAdmin(user)) {
    return route === 'tenants' || route === 'settings' || route === 'changelog';
  }
  if (route === 'tenants') return false;
  if (route === 'dashboard' || route === 'settings' || route === 'changelog') return true;
  if (isUserAdmin(user)) return true;
  if (route === 'superadmin') return false;

  const access = user.access;
  if (!access || typeof access !== 'object' || Object.keys(access).length === 0) {
    return false;
  }

  const keys = ROUTE_ACCESS_KEYS[route];
  if (!keys) return false;

  const directMatch = keys.some((key) => hasAccessEntry(access[key]));
  if (directMatch) return true;

  // Smart dependency fallback: items/pos grant categories read, purchases grants suppliers read
  if (
    route === 'categories' &&
    (hasAccessEntry(access.items) || hasAccessEntry(access.item) || hasAccessEntry(access.pos))
  ) {
    return true;
  }
  if (route === 'suppliers' && (hasAccessEntry(access.purchases) || hasAccessEntry(access.receiving))) {
    return true;
  }
  if (route === 'orders' && hasAccessEntry(access.pos)) {
    return true;
  }
  return false;
}

export interface ToastItem {
  id: string;
  title: string;
  description?: string;
  tone?: 'default' | 'success' | 'danger';
}

export interface NotificationItem {
  id: string;
  title: string;
  detail: string;
  route?: AppRoute;
}

export interface CorbelShellProps {
  activeRoute: AppRoute;
  onNavigate: (route: AppRoute) => void;
  onOpenProfile?: () => void;
  user: AuthUser;
  branches: BranchItem[];
  activeBranchId: string | null;
  onSelectBranch: (branchId: string) => void;
  themeMode: ThemeMode;
  effectiveDark: boolean;
  palette: CorbelPalette;
  density: DensityMode;
  onToggleDark: () => void;
  onSelectPalette: (palette: CorbelPalette) => void;
  onLogout: () => Promise<void>;
  notifications?: NotificationItem[];
  onDismissNotification?: (id: string) => void;
  onClearNotifications?: () => void;
  syncStatus?: SyncStatus;
  updateAvailable?: boolean;
  onApplyUpdate?: () => void;
  toasts: ToastItem[];
  onDismissToast: (id: string) => void;
  children: ReactNode;
}

interface StoredBrandProfile {
  brandName?: string;
  brandLogo?: string;
}

function readStoredBrandProfile(): StoredBrandProfile {
  try {
    const raw = window.localStorage.getItem('edg_brand_profile');
    if (!raw) return {};
    const parsed = JSON.parse(raw) as StoredBrandProfile;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

const MOBILE_PRIMARY_IDS: readonly AppRoute[] = ['dashboard', 'pos', 'orders', 'items'];

export function CorbelShell({
  activeRoute,
  onNavigate,
  onOpenProfile,
  user,
  branches,
  activeBranchId,
  onSelectBranch,
  effectiveDark,
  onToggleDark,
  onLogout,
  notifications = [],
  onDismissNotification,
  onClearNotifications,
  syncStatus,
  updateAvailable = false,
  onApplyUpdate,
  toasts,
  onDismissToast,
  children,
}: CorbelShellProps) {
  const [commandOpen, setCommandOpen] = useState(false);
  const [commandQuery, setCommandQuery] = useState('');
  const [commandIndex, setCommandIndex] = useState(0);
  const [moreOpen, setMoreOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [logoutConfirmOpen, setLogoutConfirmOpen] = useState(false);
  const [updateConfirmOpen, setUpdateConfirmOpen] = useState(false);
  const [installHintOpen, setInstallHintOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const { isInstalled, promptInstall } = usePwaInstall();
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('edg_sidebar_collapsed') === '1';
    } catch {
      return false;
    }
  });
  const [brandProfile, setBrandProfile] = useState<StoredBrandProfile>(() => readStoredBrandProfile());

  useEffect(() => {
    const syncBrand = () => setBrandProfile(readStoredBrandProfile());
    window.addEventListener('edg:brand-updated', syncBrand);
    window.addEventListener('edg:profile-updated', syncBrand);
    window.addEventListener('storage', syncBrand);
    let channel: BroadcastChannel | null = null;
    if (typeof BroadcastChannel !== 'undefined') {
      try {
        channel = new BroadcastChannel('edg_brand_sync');
        channel.addEventListener('message', syncBrand);
      } catch {
        // Ignore unsupported BroadcastChannel
      }
    }
    return () => {
      window.removeEventListener('edg:brand-updated', syncBrand);
      window.removeEventListener('edg:profile-updated', syncBrand);
      window.removeEventListener('storage', syncBrand);
      channel?.removeEventListener('message', syncBrand);
      channel?.close();
    };
  }, []);

  const accountAvatarUrl = (user.image || brandProfile.brandLogo || '').trim();

  const toggleSidebar = () => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem('edg_sidebar_collapsed', next ? '1' : '0');
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  };

  const commandDialogRef = useRef<HTMLDialogElement | null>(null);
  const commandInputRef = useRef<HTMLInputElement | null>(null);
  const moreDialogRef = useRef<HTMLDialogElement | null>(null);
  const notifPopoverRef = useRef<HTMLDivElement | null>(null);

  const commandTitleId = useId();
  const moreTitleId = useId();

  const visibleNavItems = useMemo(
    () => NAV_ITEMS.filter((item) => canAccessRoute(user, item.id)),
    [user]
  );

  const activeNavItem = useMemo(
    () => visibleNavItems.find((item) => item.id === activeRoute) || visibleNavItems[0],
    [visibleNavItems, activeRoute]
  );

  const sidebarGroups = useMemo(() => {
    const groups: Array<{ key: NavItem['group']; label: string; items: NavItem[] }> = [
      { key: 'core', label: 'Core', items: visibleNavItems.filter((i) => i.group === 'core') },
      {
        key: 'operations',
        label: 'Operations',
        items: visibleNavItems.filter((i) => i.group === 'operations'),
      },
      { key: 'admin', label: 'Admin', items: visibleNavItems.filter((i) => i.group === 'admin') },
    ];
    return groups.filter((g) => g.items.length > 0);
  }, [visibleNavItems]);

  const mobileMoreItems = useMemo(
    () => visibleNavItems.filter((item) => !MOBILE_PRIMARY_IDS.includes(item.id)),
    [visibleNavItems]
  );

  // Keyboard shortcut: Ctrl+K / Cmd+K
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCommandOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Sync Command Palette <dialog>
  useEffect(() => {
    const dialog = commandDialogRef.current;
    if (!dialog) return;
    if (commandOpen && !dialog.open) {
      setCommandQuery('');
      setCommandIndex(0);
      dialog.showModal();
      requestAnimationFrame(() => commandInputRef.current?.focus());
    } else if (!commandOpen && dialog.open) {
      dialog.close();
    }
  }, [commandOpen]);

  // Sync Mobile More <dialog>
  useEffect(() => {
    const dialog = moreDialogRef.current;
    if (!dialog) return;
    if (moreOpen && !dialog.open) {
      dialog.showModal();
    } else if (!moreOpen && dialog.open) {
      dialog.close();
    }
  }, [moreOpen]);

  // Close notifications popover on outside click
  useEffect(() => {
    if (!notifOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (notifPopoverRef.current && !notifPopoverRef.current.contains(target)) {
        setNotifOpen(false);
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [notifOpen]);

  const commandResults = useMemo(() => {
    const q = commandQuery.trim().toLowerCase();
    const routeCommands = visibleNavItems.map((item) => ({
      id: `nav-${item.id}`,
      label: item.label,
      hint: item.group === 'core' ? 'Workspace' : item.group === 'operations' ? 'Operations' : 'Admin',
      keywords: [item.label, item.shortLabel, ...item.keywords].join(' ').toLowerCase(),
      icon: item.icon,
      run: () => {
        onNavigate(item.id);
        setCommandOpen(false);
      },
    }));

    const quickCommands = [
      {
        id: 'action-toggle-theme',
        label: effectiveDark ? 'Switch to Warm Light mode' : 'Switch to Deep Dark mode',
        hint: 'Appearance',
        keywords: 'theme dark light mode appearance switch',
        icon: effectiveDark ? Sun : Moon,
        run: () => {
          onToggleDark();
          setCommandOpen(false);
        },
      },
    ];

    const all = [...routeCommands, ...quickCommands];
    if (!q) return all;
    return all.filter((entry) => entry.keywords.includes(q) || entry.label.toLowerCase().includes(q));
  }, [commandQuery, visibleNavItems, effectiveDark, onNavigate, onToggleDark]);

  const handleConfirmLogout = async () => {
    setLoggingOut(true);
    try {
      await onLogout();
      setLogoutConfirmOpen(false);
    } finally {
      setLoggingOut(false);
    }
  };

  return (
    <div
      className="flex h-svh w-full overflow-hidden"
      style={{ backgroundColor: 'var(--corbel-bg)', color: 'var(--corbel-fg)' }}
    >
      {/* Desktop Clear Labeled Sidebar (>= 1024px, collapsible) */}
      <aside
        aria-label="Primary navigation"
        className="hidden lg:flex lg:shrink-0 lg:flex-col lg:py-3 lg:pl-3 lg:pr-1"
      >
        <div
          className={`corbel-dock flex h-full flex-col justify-between overflow-hidden py-3 transition-[width] duration-200 ease-out ${
            sidebarCollapsed ? 'w-[4.25rem] items-center px-2' : 'w-[13.75rem] px-3'
          }`}
        >
          {/* Brand (always ELiteDev Garments) + Collapse toggle */}
          <div
            className={`flex items-center pb-3 ${
              sidebarCollapsed ? 'w-full flex-col gap-2' : 'justify-between gap-2'
            }`}
            style={{ borderBottom: '1px solid var(--corbel-border)' }}
          >
            <button
              type="button"
              onClick={() => onNavigate('dashboard')}
              title="ELiteDev Garments — Dashboard"
              aria-label="ELiteDev Garments Home"
              className={`flex min-w-0 items-center text-left transition-colors duration-150 ${
                sidebarCollapsed ? 'justify-center' : 'gap-2.5'
              }`}
            >
              <span
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border p-1"
                style={{
                  borderColor: 'var(--corbel-border)',
                  backgroundColor: 'var(--corbel-card-elevated)',
                }}
              >
                <BrandLogoMark className="h-5 w-5" />
              </span>
              {!sidebarCollapsed && (
                <span className="min-w-0 overflow-hidden whitespace-nowrap">
                  <span className="block truncate text-[13px] font-semibold leading-tight tracking-tight">
                    ELiteDev Garments
                  </span>
                  <span
                    className="block truncate text-[11px]"
                    style={{ color: 'var(--corbel-muted-fg)' }}
                  >
                    Garments POS
                  </span>
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={toggleSidebar}
              title={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg transition-colors duration-150 hover:bg-[var(--corbel-muted)]"
              style={{ color: 'var(--corbel-muted-fg)' }}
            >
              {sidebarCollapsed ? (
                <PanelLeftOpen className="h-4 w-4" aria-hidden="true" />
              ) : (
                <PanelLeftClose className="h-4 w-4" aria-hidden="true" />
              )}
            </button>
          </div>

          {/* Grouped Navigation */}
          <nav className="corbel-scroll flex flex-1 flex-col gap-3 overflow-y-auto overflow-x-hidden py-3">
            {sidebarGroups.map((group) => (
              <div key={group.key} className="flex flex-col gap-0.5">
                <p
                  aria-hidden={sidebarCollapsed}
                  className={`overflow-hidden whitespace-nowrap px-2.5 text-[10px] font-semibold uppercase tracking-wider transition-[opacity,max-height,padding] duration-150 ease-out ${
                    sidebarCollapsed ? 'max-h-0 pb-0 opacity-0' : 'max-h-6 pb-1 opacity-100'
                  }`}
                  style={{ color: 'var(--corbel-muted-fg)' }}
                >
                  {group.label}
                </p>
                {group.items.map((item) => {
                  const Icon = item.icon;
                  const isActive = activeRoute === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => onNavigate(item.id)}
                      title={item.label}
                      aria-label={item.label}
                      aria-current={isActive ? 'page' : undefined}
                      className={`flex items-center rounded-xl text-[13px] font-medium transition-colors duration-150 ${
                        sidebarCollapsed
                          ? 'h-10 w-10 justify-center self-center'
                          : 'h-9 w-full gap-2.5 px-2.5 text-left'
                      } ${isActive ? '' : 'hover:bg-[var(--corbel-muted)]'}`}
                      style={
                        isActive
                          ? {
                              backgroundColor: 'var(--corbel-primary)',
                              color: 'var(--corbel-primary-fg)',
                            }
                          : {
                              color: 'var(--corbel-fg)',
                            }
                      }
                    >
                      <Icon className="h-[1.05rem] w-[1.05rem] shrink-0" aria-hidden />
                      <span
                        aria-hidden={sidebarCollapsed}
                        className={`overflow-hidden truncate whitespace-nowrap transition-[opacity,max-width] duration-150 ease-out ${
                          sidebarCollapsed ? 'pointer-events-none max-w-0 opacity-0' : 'max-w-[9.5rem] opacity-100'
                        }`}
                      >
                        {item.label}
                      </span>
                    </button>
                  );
                })}
              </div>
            ))}
          </nav>

          {/* Bottom Footer: Theme toggle + Sign out */}
          <div
            className={`flex flex-col gap-1 pt-2 ${sidebarCollapsed ? 'items-center' : ''}`}
            style={{ borderTop: '1px solid var(--corbel-border)' }}
          >
            <button
              type="button"
              onClick={onToggleDark}
              title={effectiveDark ? 'Switch to light mode' : 'Switch to dark mode'}
              aria-label={effectiveDark ? 'Switch to light mode' : 'Switch to dark mode'}
              className={`flex items-center rounded-xl text-[13px] font-medium transition-colors duration-150 hover:bg-[var(--corbel-muted)] ${
                sidebarCollapsed ? 'h-9 w-9 justify-center' : 'h-9 w-full gap-2.5 px-2.5 text-left'
              }`}
              style={{ color: 'var(--corbel-muted-fg)' }}
            >
              {effectiveDark ? (
                <Sun className="h-[1.05rem] w-[1.05rem] shrink-0" aria-hidden="true" />
              ) : (
                <Moon className="h-[1.05rem] w-[1.05rem] shrink-0" aria-hidden="true" />
              )}
              <span
                aria-hidden={sidebarCollapsed}
                className={`overflow-hidden whitespace-nowrap transition-[opacity,max-width] duration-150 ease-out ${
                  sidebarCollapsed ? 'pointer-events-none max-w-0 opacity-0' : 'max-w-[9rem] opacity-100'
                }`}
              >
                {effectiveDark ? 'Light mode' : 'Dark mode'}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setLogoutConfirmOpen(true)}
              title="Sign out"
              aria-label="Sign out"
              className={`flex items-center rounded-xl text-[13px] font-medium transition-colors duration-150 hover:bg-[var(--corbel-muted)] ${
                sidebarCollapsed ? 'h-9 w-9 justify-center' : 'h-9 w-full gap-2.5 px-2.5 text-left'
              }`}
              style={{ color: 'var(--corbel-muted-fg)' }}
            >
              <LogOut className="h-[1.05rem] w-[1.05rem] shrink-0" aria-hidden />
              <span
                aria-hidden={sidebarCollapsed}
                className={`overflow-hidden whitespace-nowrap transition-[opacity,max-width] duration-150 ease-out ${
                  sidebarCollapsed ? 'pointer-events-none max-w-0 opacity-0' : 'max-w-[9rem] opacity-100'
                }`}
              >
                Sign out
              </span>
            </button>
          </div>
        </div>
      </aside>

      {/* Main Column: Single Scroll Area */}
      <div className="flex h-svh min-w-0 flex-1 flex-col overflow-hidden">
        {/* Simple, Focused Top Navbar */}
        <header
          className="flex shrink-0 items-center justify-between gap-2 px-3 py-2.5 sm:px-5 lg:px-6"
          style={{ borderBottom: '1px solid var(--corbel-border)' }}
        >
          {/* Left: Mobile Brand OR Desktop Active Page Title + Live badge */}
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => onNavigate('dashboard')}
              className="flex min-w-0 items-center gap-2 text-left lg:hidden"
            >
              <span
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border p-1"
                style={{
                  borderColor: 'var(--corbel-border)',
                  backgroundColor: 'var(--corbel-card-elevated)',
                }}
              >
                <BrandLogoMark className="h-5 w-5" />
              </span>
              <span className="truncate text-[13px] font-semibold tracking-tight sm:text-sm">
                {activeNavItem?.label || 'ELiteDev Garments'}
              </span>
            </button>

            <div className="hidden min-w-0 items-center lg:flex">
              <p className="truncate text-[15px] font-semibold tracking-tight">
                {activeNavItem?.label || 'Dashboard'}
              </p>
            </div>
          </div>

          {/* Right Essential Utilities: Outlet (multi only), Search, Alerts, Account */}
          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            {/* Branch Selector — shown ONLY when multiple outlets are accessible */}
            {branches.length > 1 && (
              <div className="relative hidden sm:flex sm:items-center">
                <Building2
                  className="pointer-events-none absolute left-2.5 h-3.5 w-3.5"
                  style={{ color: 'var(--corbel-muted-fg)' }}
                  aria-hidden="true"
                />
                <select
                  aria-label="Active outlet"
                  value={activeBranchId || branches[0]._id}
                  onChange={(e) => onSelectBranch(e.target.value)}
                  className="corbel-input h-9 min-h-0 max-w-[11rem] truncate py-1 pl-8 pr-6 text-xs font-medium"
                >
                  {branches.map((branch) => (
                    <option key={branch._id} value={branch._id}>
                      {branch.store_name || branch.branch_name || branch.name || 'Outlet'}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {/* Ctrl+K Command Palette Trigger */}
            <button
              type="button"
              onClick={() => setCommandOpen(true)}
              aria-label="Open command search (Ctrl+K)"
              className="corbel-btn-secondary h-9 min-h-0 gap-2 px-2.5 text-xs transition-colors duration-150 md:w-64 md:justify-between md:px-3.5 lg:w-80"
            >
              <span className="flex min-w-0 items-center gap-2">
                <Search className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span className="hidden truncate md:inline" style={{ color: 'var(--corbel-muted-fg)' }}>
                  {isPlatformSuperAdmin(user)
                    ? 'Search tenants, settings...'
                    : 'Search garments, bills, customers...'}
                </span>
              </span>
              <kbd
                className="hidden shrink-0 items-center gap-0.5 rounded border px-1.5 py-0.5 text-[10px] font-medium md:inline-flex"
                style={{
                  borderColor: 'var(--corbel-border)',
                  backgroundColor: 'var(--corbel-muted)',
                  color: 'var(--corbel-muted-fg)',
                }}
              >
                <Command className="h-2.5 w-2.5" aria-hidden="true" />K
              </kbd>
            </button>

            {/* Single Unified Icon Slot (Update App OR PWA Install App) — immediately left of Notifications */}
            {updateAvailable && onApplyUpdate ? (
              <button
                type="button"
                onClick={onApplyUpdate}
                title="Update App"
                aria-label="Update App"
                className="corbel-btn-secondary relative h-9 min-h-0 w-9 rounded-full px-0 transition-colors duration-150"
                style={{
                  borderColor: 'var(--corbel-primary)',
                  backgroundColor: 'var(--corbel-accent-soft)',
                  color: 'var(--corbel-fg)',
                }}
              >
                <RefreshCw className="h-4 w-4" aria-hidden="true" />
                <span
                  aria-hidden="true"
                  className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full"
                  style={{ backgroundColor: 'var(--corbel-primary)' }}
                />
              </button>
            ) : !isInstalled ? (
              <div className="relative">
                <button
                  type="button"
                  onClick={async () => {
                    const outcome = await promptInstall();
                    if (outcome === 'unavailable') {
                      setInstallHintOpen((v) => !v);
                    } else {
                      setInstallHintOpen(false);
                    }
                  }}
                  title="Install App"
                  aria-label="Install App"
                  className="corbel-btn-secondary h-9 min-h-0 w-9 rounded-full px-0 transition-colors duration-150"
                >
                  <Download className="h-4 w-4" aria-hidden="true" />
                </button>
                {installHintOpen && (
                  <div
                    role="status"
                    className="corbel-pane absolute right-0 top-11 z-40 w-60 p-2.5 text-xs shadow-lg"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <p style={{ color: 'var(--corbel-fg)' }}>
                        Use browser menu &rarr; <strong>Install App</strong> to add to your device.
                      </p>
                      <button
                        type="button"
                        onClick={() => setInstallHintOpen(false)}
                        aria-label="Dismiss install hint"
                        className="rounded p-0.5 hover:bg-[var(--corbel-muted)]"
                      >
                        <X className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                )}
              </div>
            ) : null}

            {/* Notifications Popover */}
            <div ref={notifPopoverRef} className="relative">
              <button
                type="button"
                onClick={() => setNotifOpen((v) => !v)}
                aria-label="Notifications"
                aria-expanded={notifOpen}
                className="corbel-btn-secondary relative h-9 min-h-0 w-9 px-0"
              >
                <Bell className="h-4 w-4" aria-hidden="true" />
                {notifications.length > 0 && (
                  <span
                    className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full"
                    style={{ backgroundColor: 'var(--corbel-warning)' }}
                  />
                )}
              </button>

              {notifOpen && (
                <div className="corbel-pane absolute right-0 top-11 z-40 w-80 p-3 shadow-lg">
                  <div
                    className="flex items-center justify-between gap-2 border-b pb-2"
                    style={{ borderColor: 'var(--corbel-border)' }}
                  >
                    <div className="flex items-center gap-2">
                      <p className="text-xs font-semibold">Alerts</p>
                      <span
                        className="rounded-full px-1.5 py-0.5 text-[10px] font-medium tabular-nums"
                        style={{
                          backgroundColor: 'var(--corbel-muted)',
                          color: 'var(--corbel-muted-fg)',
                        }}
                      >
                        {notifications.length}
                      </span>
                    </div>
                    {notifications.length > 0 && onClearNotifications && (
                      <button
                        type="button"
                        onClick={onClearNotifications}
                        className="text-[11px] font-medium transition-colors duration-150 hover:underline"
                        style={{ color: 'var(--corbel-muted-fg)' }}
                      >
                        Clear all
                      </button>
                    )}
                  </div>
                  {notifications.length === 0 ? (
                    <p
                      className="py-5 text-center text-xs"
                      style={{ color: 'var(--corbel-muted-fg)' }}
                    >
                      No alerts right now.
                    </p>
                  ) : (
                    <ul className="mt-2 flex max-h-72 flex-col gap-1 overflow-y-auto">
                      {notifications.slice(0, 8).map((item) => (
                        <li
                          key={item.id}
                          data-list-item
                          className="flex items-start gap-1.5 rounded-lg p-1.5 hover:bg-[var(--corbel-muted)]"
                        >
                          <button
                            type="button"
                            onClick={() => {
                              if (item.route) onNavigate(item.route);
                              setNotifOpen(false);
                            }}
                            className="min-w-0 flex-1 text-left"
                          >
                            <p className="truncate text-xs font-medium">{item.title}</p>
                            <p
                              className="mt-0.5 line-clamp-2 text-[11px]"
                              style={{ color: 'var(--corbel-muted-fg)' }}
                            >
                              {item.detail}
                            </p>
                          </button>
                          {onDismissNotification && (
                            <button
                              type="button"
                              onClick={() => onDismissNotification(item.id)}
                              aria-label={`Dismiss ${item.title}`}
                              title="Dismiss"
                              className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md transition-colors duration-150 hover:bg-[var(--corbel-card-elevated)]"
                              style={{ color: 'var(--corbel-muted-fg)' }}
                            >
                              <X className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </div>

            {/* Account Pill -> Settings (Profile tab) + Live Cloud Sync Indicator */}
            {(() => {
              const syncTitle =
                syncStatus?.state === 'syncing'
                  ? 'Syncing data to cloud...'
                  : syncStatus?.state === 'offline' || syncStatus?.state === 'pending'
                    ? `Offline mode — changes saved locally (${syncStatus.pendingCount} pending). Will auto-sync when Wi-Fi returns.`
                    : 'Cloud synced · All data up to date';
              const syncDotColor =
                syncStatus?.state === 'syncing'
                  ? 'var(--corbel-primary)'
                  : syncStatus?.state === 'offline' || syncStatus?.state === 'pending'
                    ? 'var(--corbel-warning)'
                    : 'var(--corbel-success)';

              return (
                <button
                  type="button"
                  onClick={() => (onOpenProfile ? onOpenProfile() : onNavigate('settings'))}
                  title={syncTitle}
                  className={`relative flex h-9 items-center gap-2 rounded-full border px-1.5 pr-2.5 text-xs font-medium transition-colors duration-150 hover:bg-[var(--corbel-muted)] ${
                    syncStatus?.state === 'syncing' ? 'corbel-sync-ring' : ''
                  }`}
                  style={{
                    borderColor: 'var(--corbel-border)',
                    backgroundColor: 'var(--corbel-card)',
                  }}
                >
                  {accountAvatarUrl ? (
                    <span
                      className="flex h-6 w-6 shrink-0 items-center justify-center overflow-hidden rounded-full border"
                      style={{
                        borderColor: 'var(--corbel-border)',
                        backgroundColor: 'var(--corbel-card-elevated)',
                      }}
                    >
                      <SafeImage
                        src={accountAvatarUrl}
                        alt={getUserDisplayName(user)}
                        fallbackVariant="logo"
                        className="h-4 w-4"
                        imgClassName="h-4 w-4 object-contain"
                      />
                    </span>
                  ) : (
                    <span
                      className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold"
                      style={{
                        backgroundColor: 'var(--corbel-accent-soft)',
                        color: 'var(--corbel-fg)',
                      }}
                    >
                      {getUserInitials(user)}
                    </span>
                  )}
                  <span className="hidden max-w-[8rem] truncate sm:inline">
                    {getUserDisplayName(user)}
                  </span>
                  <span
                    aria-hidden="true"
                    className="h-1.5 w-1.5 shrink-0 rounded-full"
                    style={{ backgroundColor: syncDotColor }}
                  />
                </button>
              );
            })()}
          </div>
        </header>

        {/* Scrollable Workspace Content (POS uses internal scroll only) */}
        <main
          className={`flex min-h-0 flex-1 flex-col overflow-x-clip px-3 py-2.5 pb-[calc(5.25rem+env(safe-area-inset-bottom))] sm:px-5 lg:px-5 lg:py-3 lg:pb-3 ${
            activeRoute === 'pos' ? 'lg:overflow-hidden' : 'corbel-scroll overflow-y-auto'
          }`}
        >
          {children}
        </main>
      </div>

      {/* Mobile Fixed Bottom Dock (< 1024px) */}
      <nav
        aria-label="Mobile navigation"
        className="corbel-glass fixed inset-x-0 bottom-0 z-30 flex items-center justify-around border-t px-1 pb-[env(safe-area-inset-bottom)] pt-1 lg:hidden"
        style={{ borderColor: 'var(--corbel-border)' }}
      >
        {MOBILE_PRIMARY_IDS.map((id) => {
          const item = visibleNavItems.find((n) => n.id === id);
          if (!item) return null;
          const Icon = item.icon;
          const active = activeRoute === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onNavigate(item.id)}
              aria-current={active ? 'page' : undefined}
              className="flex min-h-[44px] min-w-[54px] flex-col items-center justify-center gap-0.5 rounded-xl px-2 py-1 text-[11px] font-medium"
              style={{
                color: active ? 'var(--corbel-primary)' : 'var(--corbel-muted-fg)',
              }}
            >
              <Icon className="h-5 w-5" aria-hidden />
              <span>{item.shortLabel}</span>
            </button>
          );
        })}

        <button
          type="button"
          onClick={() => setMoreOpen(true)}
          aria-expanded={moreOpen}
          className="flex min-h-[44px] min-w-[54px] flex-col items-center justify-center gap-0.5 rounded-xl px-2 py-1 text-[11px] font-medium"
          style={{
            color: !MOBILE_PRIMARY_IDS.includes(activeRoute)
              ? 'var(--corbel-primary)'
              : 'var(--corbel-muted-fg)',
          }}
        >
          <MoreHorizontal className="h-5 w-5" aria-hidden />
          <span>More</span>
        </button>
      </nav>

      {/* Mobile More Sheet (<dialog>) */}
      <dialog
        ref={moreDialogRef}
        aria-labelledby={moreTitleId}
        {...({ closedby: 'any' } as Record<string, string>)}
        onClose={() => setMoreOpen(false)}
        className="mb-0 mt-auto w-full max-w-full rounded-b-none rounded-t-2xl sm:m-auto sm:max-w-md sm:rounded-2xl"
      >
        <div className="flex flex-col gap-4 p-4 pb-[calc(1.25rem+env(safe-area-inset-bottom))]">
          <div className="flex items-center justify-between">
            <h1 id={moreTitleId} className="text-base font-semibold">
              More modules
            </h1>
            <button
              type="button"
              onClick={() => setMoreOpen(false)}
              aria-label="Close menu"
              className="flex h-9 w-9 items-center justify-center rounded-lg hover:bg-[var(--corbel-muted)]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {branches.length > 1 && (
            <div className="flex flex-col gap-1">
              <label
                htmlFor="mobile-branch-select"
                className="text-xs font-medium"
                style={{ color: 'var(--corbel-muted-fg)' }}
              >
                Active outlet
              </label>
              <select
                id="mobile-branch-select"
                value={activeBranchId || branches[0]._id}
                onChange={(e) => {
                  onSelectBranch(e.target.value);
                  setMoreOpen(false);
                }}
                className="corbel-input"
              >
                {branches.map((branch) => (
                  <option key={branch._id} value={branch._id}>
                    {branch.store_name || branch.branch_name || branch.name || 'Outlet'}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="grid grid-cols-2 gap-2">
            {mobileMoreItems.map((item) => {
              const Icon = item.icon;
              const active = activeRoute === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    onNavigate(item.id);
                    setMoreOpen(false);
                  }}
                  className="flex min-h-[48px] items-center gap-2.5 rounded-xl border px-3 py-2.5 text-left text-sm font-medium"
                  style={
                    active
                      ? {
                          backgroundColor: 'var(--corbel-primary)',
                          color: 'var(--corbel-primary-fg)',
                          borderColor: 'transparent',
                        }
                      : {
                          backgroundColor: 'var(--corbel-card-elevated)',
                          borderColor: 'var(--corbel-border)',
                        }
                  }
                >
                  <Icon className="h-4 w-4 shrink-0" aria-hidden />
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={() => {
              setMoreOpen(false);
              setLogoutConfirmOpen(true);
            }}
            className="corbel-btn-secondary w-full justify-center"
            style={{ color: 'var(--corbel-danger)' }}
          >
            <LogOut className="h-4 w-4" aria-hidden="true" />
            Sign out
          </button>
        </div>
      </dialog>

      {/* Ctrl+K Command Palette (<dialog>) */}
      <dialog
        ref={commandDialogRef}
        aria-labelledby={commandTitleId}
        {...({ closedby: 'any' } as Record<string, string>)}
        onClose={() => setCommandOpen(false)}
        className="mx-auto mt-16 sm:mt-24"
      >
        <div className="flex flex-col">
          <h1 id={commandTitleId} className="sr-only">
            Command palette
          </h1>
          <div
            className="flex items-center gap-2.5 border-b px-4 py-3"
            style={{ borderColor: 'var(--corbel-border)' }}
          >
            <Search
              className="h-4 w-4 shrink-0"
              style={{ color: 'var(--corbel-muted-fg)' }}
              aria-hidden="true"
            />
            <input
              ref={commandInputRef}
              type="search"
              value={commandQuery}
              onChange={(e) => {
                setCommandQuery(e.target.value);
                setCommandIndex(0);
              }}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  setCommandIndex((i) => Math.min(commandResults.length - 1, i + 1));
                } else if (e.key === 'ArrowUp') {
                  e.preventDefault();
                  setCommandIndex((i) => Math.max(0, i - 1));
                } else if (e.key === 'Enter' && commandResults[commandIndex]) {
                  e.preventDefault();
                  commandResults[commandIndex].run();
                }
              }}
              placeholder={
                isPlatformSuperAdmin(user)
                  ? 'Jump to Tenants & Admins or Settings...'
                  : 'Jump to page or action (e.g. POS, Garments, Customers)...'
              }
              className="corbel-cmd-input w-full bg-transparent text-sm"
            />
            <button
              type="button"
              onClick={() => setCommandOpen(false)}
              aria-label="Close command palette"
              className="flex h-7 w-7 items-center justify-center rounded-md hover:bg-[var(--corbel-muted)]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="corbel-scroll max-h-80 overflow-y-auto p-2">
            {commandResults.length === 0 ? (
              <p
                className="py-8 text-center text-sm"
                style={{ color: 'var(--corbel-muted-fg)' }}
              >
                No matching destinations for &ldquo;{commandQuery}&rdquo;.
              </p>
            ) : (
              <ul role="listbox" className="flex flex-col gap-0.5">
                {commandResults.map((entry, idx) => {
                  const Icon = entry.icon;
                  const selected = idx === commandIndex;
                  return (
                    <li key={entry.id} data-list-item>
                      <button
                        type="button"
                        onClick={entry.run}
                        onMouseEnter={() => setCommandIndex(idx)}
                        className="flex w-full items-center justify-between rounded-lg px-3 py-2.5 text-left text-sm"
                        style={
                          selected
                            ? {
                                backgroundColor: 'var(--corbel-muted)',
                                color: 'var(--corbel-fg)',
                              }
                            : undefined
                        }
                      >
                        <span className="flex items-center gap-2.5">
                          <Icon className="h-4 w-4 shrink-0" aria-hidden />
                          <span className="font-medium">{entry.label}</span>
                        </span>
                        <span
                          className="text-xs"
                          style={{ color: 'var(--corbel-muted-fg)' }}
                        >
                          {entry.hint}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>
      </dialog>

      {/* Update & Restart Confirmation Dialog */}
      <ConfirmDialog
        open={updateConfirmOpen}
        title="Update and restart now?"
        description="A newer version of ELiteDev Garments is ready. Save any open bill before restarting."
        confirmLabel="Update & restart"
        cancelLabel="Later"
        onConfirm={() => {
          setUpdateConfirmOpen(false);
          onApplyUpdate?.();
        }}
        onCancel={() => setUpdateConfirmOpen(false)}
      />

      {/* Logout Confirmation Dialog */}
      <ConfirmDialog
        open={logoutConfirmOpen}
        title="Sign out?"
        description="You will need to sign in again to use the POS."
        confirmLabel="Sign out"
        cancelLabel="Cancel"
        variant="danger"
        busy={loggingOut}
        onConfirm={handleConfirmLogout}
        onCancel={() => setLogoutConfirmOpen(false)}
      />

      {/* Global Toast Host */}
      <div
        aria-live="polite"
        aria-atomic="false"
        className="pointer-events-none fixed bottom-20 right-3 z-50 flex w-[min(22rem,calc(100vw-1.5rem))] flex-col gap-2 lg:bottom-5 lg:right-5"
      >
        {toasts.map((toast) => (
          <div
            key={toast.id}
            className="corbel-pane pointer-events-auto flex items-start justify-between gap-3 p-3.5 shadow-lg"
            style={{
              borderColor:
                toast.tone === 'danger'
                  ? 'var(--corbel-danger)'
                  : toast.tone === 'success'
                    ? 'var(--corbel-success)'
                    : 'var(--corbel-border)',
            }}
          >
            <div className="min-w-0">
              <p className="text-sm font-medium">{toast.title}</p>
              {toast.description && (
                <p
                  className="mt-0.5 text-xs"
                  style={{ color: 'var(--corbel-muted-fg)' }}
                >
                  {toast.description}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={() => onDismissToast(toast.id)}
              aria-label="Dismiss notification"
              className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md hover:bg-[var(--corbel-muted)]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
