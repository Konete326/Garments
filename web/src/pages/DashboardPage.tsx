import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowUpRight,
  Banknote,
  Package,
  RefreshCw,
  ShoppingCart,
  TrendingUp,
  Users,
  Wallet,
} from 'lucide-react';
import {
  api,
  ApiError,
  fetchCurrentUser,
  formatPKR,
  formatPKRCompact,
  normalizePaymentModeLabel,
  type AuthUser,
} from '@/lib/api';
import { useRealtimeRefresh } from '@/lib/useRealtimeRefresh';
import { DataPagination, usePagination } from '@/components/DataPagination';
import {
  canAccessRoute,
  isUserAdmin,
  type AppRoute,
  type NotificationItem,
} from '@/components/CorbelShell';

type PeriodFilter = 'day' | 'week' | 'month' | 'year';

interface OverviewResponse {
  filter: string;
  financials: boolean;
  totals: {
    sales_days: string[];
    sales_amounts: number[];
    sales_count: number;
    sales_amount: number;
  };
  kpis: {
    total_sales: number;
    total_purchase: number;
    total_expenses: number;
    total_tax: number;
    total_cash: number;
    total_card: number;
  } | null;
  paymentMix: Array<{
    mode: string;
    pct: number;
    amount?: number;
  }>;
  topItems: Array<{
    _id?: string;
    item_id?: string;
    item_name?: string;
    name?: string;
    total_quantity?: number;
    total_qty?: number;
    quantity?: number;
    total_amount?: number;
    amount?: number;
  }>;
  lowStock: {
    count: number;
    items: Array<{ name: string; qty: number; unit?: string }>;
  };
  profit: {
    revenue: number;
    cogs: number;
    gross_profit: number;
    returns: number;
    expenses: number;
    net_profit: number;
    purchases: number;
    cash_flow: number;
    margin_percent: number;
    sales_count: number;
    cost_reliable: boolean;
    cost_coverage: number;
  } | null;
}

interface PendingCustomerDue {
  customer_id?: string;
  customer_name?: string;
  name?: string;
  pending_amount?: number;
  pending?: number;
  amount?: number;
}

export interface DashboardPageProps {
  branchId: string | null;
  user?: AuthUser;
  onNavigate: (route: AppRoute) => void;
  onAlertsChange?: (alerts: NotificationItem[]) => void;
}

const STAFF_QUICK_ACTIONS: Array<{ route: AppRoute; label: string; subtitle: string }> = [
  { route: 'pos', label: 'POS Counter', subtitle: 'Create new bill' },
  { route: 'orders', label: 'Orders & Bills', subtitle: 'View sales and returns' },
  { route: 'items', label: 'Garments & Stock', subtitle: 'Check stock and prices' },
  { route: 'categories', label: 'Categories', subtitle: 'Browse categories' },
  { route: 'customers', label: 'Customers', subtitle: 'Customer accounts and dues' },
  { route: 'suppliers', label: 'Suppliers', subtitle: 'Supplier list' },
  { route: 'purchases', label: 'Purchases', subtitle: 'Record stock purchases' },
  { route: 'expenses', label: 'Expenses', subtitle: 'Track shop expenses' },
  { route: 'reports', label: 'Reports', subtitle: 'View permitted reports' },
];

function isDashboardAdmin(u: AuthUser | null | undefined): boolean {
  return isUserAdmin(u);
}

function canStaffAccessRoute(u: AuthUser | null | undefined, route: AppRoute): boolean {
  return canAccessRoute(u, route);
}

const PERIOD_OPTIONS: Array<{ id: PeriodFilter; label: string }> = [
  { id: 'day', label: 'Today' },
  { id: 'week', label: 'Week' },
  { id: 'month', label: 'Month' },
  { id: 'year', label: 'Year' },
];

export function DashboardPage({ branchId, user, onNavigate, onAlertsChange }: DashboardPageProps) {
  const [period, setPeriod] = useState<PeriodFilter>('month');
  const [overview, setOverview] = useState<OverviewResponse | null>(null);
  const [dues, setDues] = useState<PendingCustomerDue[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [hoveredBar, setHoveredBar] = useState<number | null>(null);
  const [fetchedUser, setFetchedUser] = useState<AuthUser | null>(null);

  useEffect(() => {
    if (user) return;
    let active = true;
    void fetchCurrentUser().then((u) => {
      if (active && u) setFetchedUser(u);
    });
    return () => {
      active = false;
    };
  }, [user]);

  const resolvedUser = user ?? fetchedUser;
  const isAdmin = isDashboardAdmin(resolvedUser);

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [overviewRes, duesRes] = await Promise.allSettled([
        api.get<OverviewResponse>('/dashboard/getOverview', { filter: period }),
        api.get<unknown>('/dashboard/getPendingActivities', { filter: period }),
      ]);

      if (overviewRes.status === 'rejected') {
        const reason = overviewRes.reason;
        if (reason instanceof ApiError && (reason.status === 404 || reason.status === 400)) {
          const emptyOv: OverviewResponse = {
            filter: period,
            financials: true,
            totals: { sales_days: [], sales_amounts: [], sales_count: 0, sales_amount: 0 },
            kpis: {
              total_sales: 0,
              total_purchase: 0,
              total_expenses: 0,
              total_tax: 0,
              total_cash: 0,
              total_card: 0,
            },
            paymentMix: [],
            topItems: [],
            lowStock: { count: 0, items: [] },
            profit: null,
          };
          setOverview(emptyOv);
        } else {
          throw reason;
        }
      } else {
        const rawOv = (overviewRes.value.data || {}) as Partial<OverviewResponse>;
        const ov: OverviewResponse = {
          filter: rawOv.filter || period,
          financials: rawOv.financials ?? true,
          totals: {
            sales_days: rawOv.totals?.sales_days || [],
            sales_amounts: rawOv.totals?.sales_amounts || [],
            sales_count: Number(rawOv.totals?.sales_count ?? 0),
            sales_amount: Number(rawOv.totals?.sales_amount ?? 0),
          },
          kpis: rawOv.kpis
            ? {
                total_sales: Number(rawOv.kpis.total_sales ?? 0),
                total_purchase: Number(rawOv.kpis.total_purchase ?? 0),
                total_expenses: Number(rawOv.kpis.total_expenses ?? 0),
                total_tax: Number(rawOv.kpis.total_tax ?? 0),
                total_cash: Number(rawOv.kpis.total_cash ?? 0),
                total_card: Number(rawOv.kpis.total_card ?? 0),
              }
            : {
                total_sales: 0,
                total_purchase: 0,
                total_expenses: 0,
                total_tax: 0,
                total_cash: 0,
                total_card: 0,
              },
          paymentMix: Array.isArray(rawOv.paymentMix) ? rawOv.paymentMix : [],
          topItems: Array.isArray(rawOv.topItems) ? rawOv.topItems : [],
          lowStock: rawOv.lowStock || { count: 0, items: [] },
          profit: rawOv.profit ?? null,
        };
        setOverview(ov);

        if (onAlertsChange) {
          const alerts: NotificationItem[] = [];
          if (ov.lowStock?.count > 0) {
            alerts.push({
              id: 'low-stock',
              title: `${ov.lowStock.count} garment SKUs running low`,
              detail: ov.lowStock.items
                .slice(0, 2)
                .map((i) => `${i.name} (${i.qty})`)
                .join(', '),
              route: 'items',
            });
          }
          onAlertsChange(alerts);
        }
      }

      if (duesRes.status === 'fulfilled') {
        const rawDues = duesRes.value.data;
        let list: PendingCustomerDue[] = [];
        if (Array.isArray(rawDues)) {
          list = rawDues as PendingCustomerDue[];
        } else if (rawDues && typeof rawDues === 'object') {
          const obj = rawDues as Record<string, unknown>;
          const candidate =
            obj.pending_activities || obj.customers || obj.list || obj.data || obj.records;
          if (Array.isArray(candidate)) list = candidate as PendingCustomerDue[];
        }
        setDues(list.filter((d) => Number(d.pending_amount ?? d.pending ?? d.amount ?? 0) > 0));
      } else {
        setDues([]);
      }
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError('Unable to load dashboard analytics from the server.');
      }
    } finally {
      setLoading(false);
    }
  }, [period, branchId, onAlertsChange]);

  useEffect(() => {
    void loadDashboard();
  }, [loadDashboard]);

  useRealtimeRefresh(loadDashboard);

  const topItems = useMemo(() => overview?.topItems || [], [overview]);
  const topPagination = usePagination(topItems, 5);

  const normalizedPaymentMix = useMemo(() => {
    const raw = overview?.paymentMix || [];
    const grouped = new Map<string, { mode: string; pct: number; amount: number }>();
    raw.forEach((entry) => {
      const label = normalizePaymentModeLabel(entry.mode);
      const prev = grouped.get(label) || { mode: label, pct: 0, amount: 0 };
      prev.pct += Number(entry.pct) || 0;
      prev.amount += Number(entry.amount) || 0;
      grouped.set(label, prev);
    });
    return Array.from(grouped.values()).sort((a, b) => b.pct - a.pct);
  }, [overview]);

  const chartSeries = useMemo(() => {
    const days = overview?.totals?.sales_days || [];
    const amounts = overview?.totals?.sales_amounts || [];
    const points = days.map((label, idx) => ({
      label,
      amount: Number(amounts[idx]) || 0,
    }));
    // Keep up to 14 recent buckets readable on narrow screens
    return points.slice(-14);
  }, [overview]);

  const maxChartVal = useMemo(
    () => Math.max(1, ...chartSeries.map((p) => p.amount)),
    [chartSeries]
  );

  const totalDuesAmount = useMemo(
    () =>
      dues.reduce(
        (sum, d) => sum + (Number(d.pending_amount ?? d.pending ?? d.amount) || 0),
        0
      ),
    [dues]
  );

  if (resolvedUser && !isAdmin) {
    const permittedActions = STAFF_QUICK_ACTIONS.filter((a) => canStaffAccessRoute(resolvedUser, a.route));
    const canSeeSales =
      canStaffAccessRoute(resolvedUser, 'pos') ||
      canStaffAccessRoute(resolvedUser, 'orders') ||
      canStaffAccessRoute(resolvedUser, 'reports');
    const canSeeItems = canStaffAccessRoute(resolvedUser, 'items');
    const staffName = resolvedUser.firstname || resolvedUser.name || 'Staff';

    return (
      <div className="flex flex-col gap-[var(--density-section-gap)]">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <h1 className="text-lg font-semibold tracking-tight sm:text-xl">Staff Workspace</h1>
            <p className="text-xs sm:text-sm" style={{ color: 'var(--corbel-muted-fg)' }}>
              Signed in as {staffName}. Showing only your permitted pages and tools.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void loadDashboard()}
              disabled={loading}
              className="corbel-btn-secondary h-9 min-h-0 px-3 text-xs"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
            {canStaffAccessRoute(resolvedUser, 'pos') && (
              <button
                type="button"
                onClick={() => onNavigate('pos')}
                className="corbel-btn-primary h-9 min-h-0 px-3.5 text-xs"
              >
                <ShoppingCart className="h-3.5 w-3.5" aria-hidden="true" />
                Open POS Counter
              </button>
            )}
          </div>
        </div>

        {(canSeeSales || canSeeItems) && (
          <section aria-label="Staff summary" className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
            {canSeeSales && (
              <>
                <button
                  type="button"
                  onClick={() => onNavigate(canStaffAccessRoute(resolvedUser, 'orders') ? 'orders' : 'pos')}
                  className="corbel-kpi cursor-pointer py-2.5 px-3.5 text-left transition-colors hover:border-[var(--corbel-primary)]"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium" style={{ color: 'var(--corbel-muted-fg)' }}>
                      Period sales
                    </span>
                    <ArrowUpRight className="h-3.5 w-3.5" style={{ color: 'var(--corbel-muted-fg)' }} />
                  </div>
                  <p className="text-xl font-semibold tracking-tight tabular-nums">
                    {formatPKR(overview?.kpis?.total_sales ?? overview?.totals?.sales_amount ?? 0)}
                  </p>
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate(canStaffAccessRoute(resolvedUser, 'orders') ? 'orders' : 'pos')}
                  className="corbel-kpi cursor-pointer py-2.5 px-3.5 text-left transition-colors hover:border-[var(--corbel-primary)]"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium" style={{ color: 'var(--corbel-muted-fg)' }}>
                      Bills count
                    </span>
                    <ArrowUpRight className="h-3.5 w-3.5" style={{ color: 'var(--corbel-muted-fg)' }} />
                  </div>
                  <p className="text-xl font-semibold tracking-tight tabular-nums">
                    {overview?.totals?.sales_count ?? 0}
                  </p>
                </button>
              </>
            )}
            {canSeeItems && (
              <button
                type="button"
                onClick={() => onNavigate('items')}
                className="corbel-kpi cursor-pointer py-2.5 px-3.5 text-left transition-colors hover:border-[var(--corbel-primary)]"
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium" style={{ color: 'var(--corbel-muted-fg)' }}>
                    Low stock items
                  </span>
                  <ArrowUpRight className="h-3.5 w-3.5" style={{ color: 'var(--corbel-muted-fg)' }} />
                </div>
                <p className="text-xl font-semibold tracking-tight tabular-nums">
                  {overview?.lowStock?.count ?? 0}
                </p>
              </button>
            )}
          </section>
        )}

        <section aria-label="Permitted tools" className="corbel-pane flex flex-col gap-3">
          <h2 className="text-sm font-semibold">Permitted Modules</h2>
          {permittedActions.length === 0 ? (
            <p className="text-xs" style={{ color: 'var(--corbel-muted-fg)' }}>
              No modules are assigned to your account yet. Contact your shop administrator.
            </p>
          ) : (
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
              {permittedActions.map((act) => (
                <button
                  key={act.route}
                  type="button"
                  onClick={() => onNavigate(act.route)}
                  className="flex items-center justify-between gap-3 rounded-xl border p-3 text-left transition-colors hover:bg-[var(--corbel-muted)]"
                  style={{
                    borderColor: 'var(--corbel-border)',
                    backgroundColor: 'var(--corbel-card-elevated)',
                  }}
                >
                  <div className="min-w-0">
                    <p className="text-sm font-semibold">{act.label}</p>
                    <p className="text-xs" style={{ color: 'var(--corbel-muted-fg)' }}>
                      {act.subtitle}
                    </p>
                  </div>
                  <ArrowUpRight className="h-4 w-4 shrink-0" style={{ color: 'var(--corbel-muted-fg)' }} />
                </button>
              ))}
            </div>
          )}
        </section>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-[var(--density-section-gap)]">
      {/* Header Row */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <h1 className="text-lg font-semibold tracking-tight sm:text-xl">Sales summary</h1>
          <p className="text-xs sm:text-sm" style={{ color: 'var(--corbel-muted-fg)' }}>
            Daily sales and stock summary.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div role="tablist" aria-label="Reporting period" className="corbel-pill-track">
            {PERIOD_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                role="tab"
                aria-selected={period === opt.id}
                onClick={() => setPeriod(opt.id)}
                className="corbel-pill-tab"
              >
                {opt.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => void loadDashboard()}
            disabled={loading}
            aria-label="Refresh analytics"
            className="corbel-btn-secondary h-9 min-h-0 px-3 text-xs"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span className="hidden sm:inline">Refresh</span>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('pos')}
            className="corbel-btn-primary h-9 min-h-0 px-3.5 text-xs"
          >
            <ShoppingCart className="h-3.5 w-3.5" aria-hidden="true" />
            New sale
          </button>
        </div>
      </div>

      {/* Error State */}
      {error && (
        <div
          role="alert"
          className="corbel-pane flex flex-col items-start justify-between gap-3 sm:flex-row sm:items-center"
          style={{
            borderColor: 'var(--corbel-danger)',
            backgroundColor: 'var(--corbel-danger-bg)',
          }}
        >
          <div className="flex items-start gap-2.5">
            <AlertCircle
              className="mt-0.5 h-4 w-4 shrink-0"
              style={{ color: 'var(--corbel-danger)' }}
            />
            <div>
              <p className="text-sm font-medium" style={{ color: 'var(--corbel-danger)' }}>
                Could not load live dashboard data
              </p>
              <p className="text-xs" style={{ color: 'var(--corbel-fg)' }}>
                {error}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void loadDashboard()}
            className="corbel-btn-secondary h-8 min-h-0 text-xs"
          >
            Try again
          </button>
        </div>
      )}

      {/* Quick-Start Strip when store has no sales/items yet */}
      {!loading &&
        !error &&
        Number(overview?.kpis?.total_sales ?? overview?.totals?.sales_amount ?? 0) === 0 &&
        topItems.length === 0 && (
          <section
            aria-label="Store quick start"
            className="corbel-pane flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"
          >
            <div className="min-w-0">
              <p className="text-xs font-semibold uppercase tracking-wide" style={{ color: 'var(--corbel-primary)' }}>
                Quick start
              </p>
              <p className="mt-0.5 text-sm font-semibold">
                No sales yet — open POS Counter or add garments to get started
              </p>
              <p className="mt-0.5 text-xs" style={{ color: 'var(--corbel-muted-fg)' }}>
                Create Categories → Add Garments → Start billing at the POS Counter.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => onNavigate('categories')}
                className="corbel-btn-secondary h-8 min-h-0 px-3 text-xs"
              >
                1. Categories
              </button>
              <button
                type="button"
                onClick={() => onNavigate('items')}
                className="corbel-btn-secondary h-8 min-h-0 px-3 text-xs"
              >
                2. Garments
              </button>
              <button
                type="button"
                onClick={() => onNavigate('pos')}
                className="corbel-btn-primary h-8 min-h-0 px-3 text-xs"
              >
                3. POS Counter
              </button>
            </div>
          </section>
        )}

      {/* 4 Corbel KPI Tiles */}
      <section aria-label="Key metrics" className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {/* Tile 1: Total Sales */}
        <button
          type="button"
          disabled={!canAccessRoute(resolvedUser, 'orders')}
          onClick={() => {
            if (canAccessRoute(resolvedUser, 'orders')) onNavigate('orders');
          }}
          className={`corbel-kpi text-left transition-colors ${
            canAccessRoute(resolvedUser, 'orders')
              ? 'cursor-pointer hover:border-[var(--corbel-primary)]'
              : 'cursor-default'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium" style={{ color: 'var(--corbel-muted-fg)' }}>
              Total sales
            </span>
            <TrendingUp className="h-4 w-4" style={{ color: 'var(--corbel-muted-fg)' }} />
          </div>
          {loading && !overview ? (
            <div className="h-8 w-32 rounded-md bg-[var(--corbel-muted)]" />
          ) : (
            <p className="text-2xl font-semibold tracking-tight tabular-nums">
              {formatPKR(overview?.kpis?.total_sales ?? overview?.totals?.sales_amount ?? 0)}
            </p>
          )}
          <p className="flex items-center justify-between text-xs tabular-nums" style={{ color: 'var(--corbel-muted-fg)' }}>
            <span>{overview?.totals?.sales_count ?? 0} completed bills</span>
            {canAccessRoute(resolvedUser, 'orders') && <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />}
          </p>
        </button>

        {/* Tile 2: Net Profit (or Average Bill if non-financial role) */}
        {(() => {
          const target: AppRoute = overview?.financials === false ? 'orders' : 'reports';
          const allowed = canAccessRoute(resolvedUser, target);
          return (
            <button
              type="button"
              disabled={!allowed}
              onClick={() => {
                if (allowed) onNavigate(target);
              }}
              className={`corbel-kpi text-left transition-colors ${
                allowed ? 'cursor-pointer hover:border-[var(--corbel-primary)]' : 'cursor-default'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium" style={{ color: 'var(--corbel-muted-fg)' }}>
                  {overview?.financials === false ? 'Average bill' : 'Net profit'}
                </span>
                <Wallet className="h-4 w-4" style={{ color: 'var(--corbel-muted-fg)' }} />
              </div>
              {loading && !overview ? (
                <div className="h-8 w-28 rounded-md bg-[var(--corbel-muted)]" />
              ) : overview?.financials === false ? (
                <p className="text-2xl font-semibold tracking-tight tabular-nums">
                  {formatPKR(
                    overview.totals.sales_count > 0
                      ? overview.totals.sales_amount / overview.totals.sales_count
                      : 0
                  )}
                </p>
              ) : (
                <p className="text-2xl font-semibold tracking-tight tabular-nums">
                  {formatPKR(overview?.profit?.net_profit ?? 0)}
                </p>
              )}
              <p className="flex items-center justify-between text-xs tabular-nums" style={{ color: 'var(--corbel-muted-fg)' }}>
                <span>
                  {overview?.financials === false
                    ? 'Based on active period bills'
                    : overview?.profit
                      ? `${overview.profit.margin_percent}% margin${overview.profit.cost_reliable ? '' : ' (est.)'}`
                      : 'Cost & expense adjusted'}
                </span>
                {allowed && <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />}
              </p>
            </button>
          );
        })()}

        {/* Tile 3: Cash & Card Collected */}
        <button
          type="button"
          disabled={!canAccessRoute(resolvedUser, 'orders')}
          onClick={() => {
            if (canAccessRoute(resolvedUser, 'orders')) onNavigate('orders');
          }}
          className={`corbel-kpi text-left transition-colors ${
            canAccessRoute(resolvedUser, 'orders')
              ? 'cursor-pointer hover:border-[var(--corbel-primary)]'
              : 'cursor-default'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium" style={{ color: 'var(--corbel-muted-fg)' }}>
              Cash collected
            </span>
            <Banknote className="h-4 w-4" style={{ color: 'var(--corbel-muted-fg)' }} />
          </div>
          {loading && !overview ? (
            <div className="h-8 w-28 rounded-md bg-[var(--corbel-muted)]" />
          ) : (
            <p className="text-2xl font-semibold tracking-tight tabular-nums">
              {formatPKR(overview?.kpis?.total_cash ?? 0)}
            </p>
          )}
          <p className="flex items-center justify-between text-xs tabular-nums" style={{ color: 'var(--corbel-muted-fg)' }}>
            <span>Card: {formatPKR(overview?.kpis?.total_card ?? 0)}</span>
            {canAccessRoute(resolvedUser, 'orders') && <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />}
          </p>
        </button>

        {/* Tile 4: Purchases & Expenses / Low Stock */}
        {(() => {
          const target: AppRoute = overview?.financials === false ? 'items' : 'expenses';
          const allowed = canAccessRoute(resolvedUser, target);
          return (
            <button
              type="button"
              disabled={!allowed}
              onClick={() => {
                if (allowed) onNavigate(target);
              }}
              className={`corbel-kpi text-left transition-colors ${
                allowed ? 'cursor-pointer hover:border-[var(--corbel-primary)]' : 'cursor-default'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium" style={{ color: 'var(--corbel-muted-fg)' }}>
                  {overview?.financials === false ? 'Low stock SKUs' : 'Purchases & expenses'}
                </span>
                <Package className="h-4 w-4" style={{ color: 'var(--corbel-muted-fg)' }} />
              </div>
              {loading && !overview ? (
                <div className="h-8 w-28 rounded-md bg-[var(--corbel-muted)]" />
              ) : overview?.financials === false ? (
                <p className="text-2xl font-semibold tracking-tight tabular-nums">
                  {overview.lowStock?.count ?? 0}
                </p>
              ) : (
                <p className="text-2xl font-semibold tracking-tight tabular-nums">
                  {formatPKR(
                    (overview?.kpis?.total_purchase ?? 0) + (overview?.kpis?.total_expenses ?? 0)
                  )}
                </p>
              )}
              <p className="flex items-center justify-between text-xs tabular-nums" style={{ color: 'var(--corbel-muted-fg)' }}>
                <span>
                  {overview?.financials === false
                    ? 'Items at or below reorder level'
                    : `Expenses: ${formatPKR(overview?.kpis?.total_expenses ?? 0)}`}
                </span>
                {allowed && <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />}
              </p>
            </button>
          );
        })()}
      </section>

      {/* Main Analytics Grid: Revenue Visual + Payment Mix */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        {/* Revenue Bar Visual */}
        <section className="corbel-pane flex flex-col gap-4 xl:col-span-8">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold">Revenue trend</h2>
              <p className="text-xs" style={{ color: 'var(--corbel-muted-fg)' }}>
                {hoveredBar !== null && chartSeries[hoveredBar]
                  ? `${chartSeries[hoveredBar].label}: ${formatPKR(chartSeries[hoveredBar].amount)}`
                  : 'Hover or focus a bar to inspect period totals.'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('reports')}
              className="inline-flex items-center gap-1 text-xs font-medium hover:underline"
              style={{ color: 'var(--corbel-muted-fg)' }}
            >
              Full reports
              <ArrowUpRight className="h-3.5 w-3.5" />
            </button>
          </div>

          {chartSeries.length === 0 ? (
            <div
              className="flex h-52 flex-col items-center justify-center rounded-xl border border-dashed p-6 text-center"
              style={{ borderColor: 'var(--corbel-border)' }}
            >
              <p className="text-sm font-medium">No sales recorded in this period</p>
              <p className="mt-1 text-xs" style={{ color: 'var(--corbel-muted-fg)' }}>
                Complete a bill in the POS counter to populate daily PKR revenue.
              </p>
              <button
                type="button"
                onClick={() => onNavigate('pos')}
                className="corbel-btn-secondary mt-3 h-8 min-h-0 text-xs"
              >
                Open POS counter
              </button>
            </div>
          ) : (
            <div className="flex h-56 items-end gap-1.5 pt-4 sm:gap-2.5">
              {chartSeries.map((point, idx) => {
                const pct = Math.max(6, Math.round((point.amount / maxChartVal) * 100));
                const active = hoveredBar === idx;
                if (resolvedUser && !isAdmin) {
    const permittedActions = STAFF_QUICK_ACTIONS.filter((a) => canStaffAccessRoute(resolvedUser, a.route));
    const canSeeSales =
      canStaffAccessRoute(resolvedUser, 'pos') ||
      canStaffAccessRoute(resolvedUser, 'orders') ||
      canStaffAccessRoute(resolvedUser, 'reports');
    const canSeeItems = canStaffAccessRoute(resolvedUser, 'items');
    const staffName = resolvedUser.firstname || resolvedUser.name || 'Staff';

    return (
      <div className="flex flex-col gap-[var(--density-section-gap)]">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <h1 className="text-lg font-semibold tracking-tight sm:text-xl">Staff Workspace</h1>
            <p className="text-xs sm:text-sm" style={{ color: 'var(--corbel-muted-fg)' }}>
              Signed in as {staffName}. Showing only your permitted pages and tools.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void loadDashboard()}
              disabled={loading}
              className="corbel-btn-secondary h-9 min-h-0 px-3 text-xs"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
            {canStaffAccessRoute(resolvedUser, 'pos') && (
              <button
                type="button"
                onClick={() => onNavigate('pos')}
                className="corbel-btn-primary h-9 min-h-0 px-3.5 text-xs"
              >
                <ShoppingCart className="h-3.5 w-3.5" aria-hidden="true" />
                Open POS Counter
              </button>
            )}
          </div>
        </div>

        {(canSeeSales || canSeeItems) && (
          <section aria-label="Staff summary" className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
            {canSeeSales && (
              <>
                <button
                  type="button"
                  onClick={() => onNavigate(canStaffAccessRoute(resolvedUser, 'orders') ? 'orders' : 'pos')}
                  className="corbel-kpi cursor-pointer py-2.5 px-3.5 text-left transition-colors hover:border-[var(--corbel-primary)]"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium" style={{ color: 'var(--corbel-muted-fg)' }}>
                      Period sales
                    </span>
                    <ArrowUpRight className="h-3.5 w-3.5" style={{ color: 'var(--corbel-muted-fg)' }} />
                  </div>
                  <p className="text-xl font-semibold tracking-tight tabular-nums">
                    {formatPKR(overview?.kpis?.total_sales ?? overview?.totals?.sales_amount ?? 0)}
                  </p>
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate(canStaffAccessRoute(resolvedUser, 'orders') ? 'orders' : 'pos')}
                  className="corbel-kpi cursor-pointer py-2.5 px-3.5 text-left transition-colors hover:border-[var(--corbel-primary)]"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium" style={{ color: 'var(--corbel-muted-fg)' }}>
                      Bills count
                    </span>
                    <ArrowUpRight className="h-3.5 w-3.5" style={{ color: 'var(--corbel-muted-fg)' }} />
                  </div>
                  <p className="text-xl font-semibold tracking-tight tabular-nums">
                    {overview?.totals?.sales_count ?? 0}
                  </p>
                </button>
              </>
            )}
            {canSeeItems && (
              <button
                type="button"
                onClick={() => onNavigate('items')}
                className="corbel-kpi cursor-pointer py-2.5 px-3.5 text-left transition-colors hover:border-[var(--corbel-primary)]"
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium" style={{ color: 'var(--corbel-muted-fg)' }}>
                    Low stock items
                  </span>
                  <ArrowUpRight className="h-3.5 w-3.5" style={{ color: 'var(--corbel-muted-fg)' }} />
                </div>
                <p className="text-xl font-semibold tracking-tight tabular-nums">
                  {overview?.lowStock?.count ?? 0}
                </p>
              </button>
            )}
          </section>
        )}

        <section aria-label="Permitted tools" className="corbel-pane flex flex-col gap-3">
          <h2 className="text-sm font-semibold">Permitted Modules</h2>
          {permittedActions.length === 0 ? (
            <p className="text-xs" style={{ color: 'var(--corbel-muted-fg)' }}>
              No modules are assigned to your account yet. Contact your shop administrator.
            </p>
          ) : (
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
              {permittedActions.map((act) => (
                <button
                  key={act.route}
                  type="button"
                  onClick={() => onNavigate(act.route)}
                  className="flex items-center justify-between gap-3 rounded-xl border p-3 text-left transition-colors hover:bg-[var(--corbel-muted)]"
                  style={{
                    borderColor: 'var(--corbel-border)',
                    backgroundColor: 'var(--corbel-card-elevated)',
                  }}
                >
                  <div className="min-w-0">
                    <p className="text-sm font-semibold">{act.label}</p>
                    <p className="text-xs" style={{ color: 'var(--corbel-muted-fg)' }}>
                      {act.subtitle}
                    </p>
                  </div>
                  <ArrowUpRight className="h-4 w-4 shrink-0" style={{ color: 'var(--corbel-muted-fg)' }} />
                </button>
              ))}
            </div>
          )}
        </section>
      </div>
    );
  }

  return (
                  <button
                    key={`${point.label}-${idx}`}
                    type="button"
                    onMouseEnter={() => setHoveredBar(idx)}
                    onMouseLeave={() => setHoveredBar(null)}
                    onFocus={() => setHoveredBar(idx)}
                    onBlur={() => setHoveredBar(null)}
                    aria-label={`${point.label}: ${formatPKR(point.amount)}`}
                    className="group flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-2 bg-transparent p-0"
                  >
                    <span
                      className="hidden text-[10px] font-medium tabular-nums sm:block"
                      style={{
                        color: active ? 'var(--corbel-fg)' : 'var(--corbel-muted-fg)',
                        opacity: active ? 1 : 0.75,
                      }}
                    >
                      {formatPKRCompact(point.amount)}
                    </span>
                    <div
                      className="w-full max-w-[2.5rem] rounded-t-lg"
                      style={{
                        height: `${pct}%`,
                        backgroundColor: active ? 'var(--corbel-primary)' : 'var(--corbel-chart-2)',
                      }}
                    />
                    <span
                      className="w-full truncate text-center text-[10px] tabular-nums"
                      style={{ color: 'var(--corbel-muted-fg)' }}
                    >
                      {point.label.split(' ')[0]}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </section>

        {/* Payment Mix Breakdown */}
        <section className="corbel-pane flex flex-col gap-4 xl:col-span-4">
          <div>
            <h2 className="text-sm font-semibold">Payment mix</h2>
            <p className="text-xs" style={{ color: 'var(--corbel-muted-fg)' }}>
              Cash, Card, JazzCash, Easypaisa, Raast &amp; Bank
            </p>
          </div>

          {normalizedPaymentMix.length === 0 ? (
            <div
              className="flex flex-1 flex-col items-center justify-center rounded-xl border border-dashed p-6 text-center"
              style={{ borderColor: 'var(--corbel-border)' }}
            >
              <p className="text-xs" style={{ color: 'var(--corbel-muted-fg)' }}>
                No payment splits recorded yet for this period.
              </p>
            </div>
          ) : (
            <ul className="flex flex-col gap-3">
              {normalizedPaymentMix.map((entry, idx) => (
                <li key={entry.mode} className="flex flex-col gap-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium">{entry.mode}</span>
                    <span className="tabular-nums" style={{ color: 'var(--corbel-muted-fg)' }}>
                      {overview?.financials !== false && entry.amount > 0
                        ? `${formatPKR(entry.amount)} · `
                        : ''}
                      {Math.round(entry.pct)}%
                    </span>
                  </div>
                  <div
                    className="h-2 w-full overflow-hidden rounded-full"
                    style={{ backgroundColor: 'var(--corbel-muted)' }}
                  >
                    <div
                      className="h-full rounded-full"
                      style={{
                        width: `${Math.min(100, Math.max(2, entry.pct))}%`,
                        backgroundColor:
                          idx === 0
                            ? 'var(--corbel-chart-1)'
                            : idx === 1
                              ? 'var(--corbel-chart-2)'
                              : 'var(--corbel-chart-3)',
                      }}
                    />
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {/* Bottom Grid: Best Sellers + Customer Dues & Low Stock */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        {/* Best Selling Garments */}
        <section className="corbel-pane flex flex-col gap-3 xl:col-span-7">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold">Best selling garments</h2>
              <p className="text-xs" style={{ color: 'var(--corbel-muted-fg)' }}>
                Top moving styles and SKUs for the selected period
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('items')}
              className="inline-flex items-center gap-1 text-xs font-medium hover:underline"
              style={{ color: 'var(--corbel-muted-fg)' }}
            >
              Inventory
              <ArrowUpRight className="h-3.5 w-3.5" />
            </button>
          </div>

          {topItems.length === 0 ? (
            <p className="py-8 text-center text-sm" style={{ color: 'var(--corbel-muted-fg)' }}>
              No garment sales yet in this period.
            </p>
          ) : (
            <>
              {/* Desktop Table (>= md) */}
              <div className="hidden overflow-x-auto md:block">
                <table className="w-full border-collapse text-left text-sm">
                  <thead>
                    <tr
                      className="border-b text-xs"
                      style={{
                        borderColor: 'var(--corbel-border)',
                        color: 'var(--corbel-muted-fg)',
                      }}
                    >
                      <th className="py-2 font-medium">Garment / SKU</th>
                      <th className="py-2 text-right font-medium">Qty sold</th>
                      <th className="py-2 text-right font-medium">Revenue</th>
                    </tr>
                  </thead>
                  <tbody>
                    {topPagination.pageItems.map((item, idx) => {
                      const label = item.item_name || item.name || 'Unnamed garment';
                      const qty = Number(item.total_quantity ?? item.total_qty ?? item.quantity ?? 0);
                      const amt = Number(item.total_amount ?? item.amount ?? 0);
                      if (resolvedUser && !isAdmin) {
    const permittedActions = STAFF_QUICK_ACTIONS.filter((a) => canStaffAccessRoute(resolvedUser, a.route));
    const canSeeSales =
      canStaffAccessRoute(resolvedUser, 'pos') ||
      canStaffAccessRoute(resolvedUser, 'orders') ||
      canStaffAccessRoute(resolvedUser, 'reports');
    const canSeeItems = canStaffAccessRoute(resolvedUser, 'items');
    const staffName = resolvedUser.firstname || resolvedUser.name || 'Staff';

    return (
      <div className="flex flex-col gap-[var(--density-section-gap)]">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <h1 className="text-lg font-semibold tracking-tight sm:text-xl">Staff Workspace</h1>
            <p className="text-xs sm:text-sm" style={{ color: 'var(--corbel-muted-fg)' }}>
              Signed in as {staffName}. Showing only your permitted pages and tools.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void loadDashboard()}
              disabled={loading}
              className="corbel-btn-secondary h-9 min-h-0 px-3 text-xs"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
            {canStaffAccessRoute(resolvedUser, 'pos') && (
              <button
                type="button"
                onClick={() => onNavigate('pos')}
                className="corbel-btn-primary h-9 min-h-0 px-3.5 text-xs"
              >
                <ShoppingCart className="h-3.5 w-3.5" aria-hidden="true" />
                Open POS Counter
              </button>
            )}
          </div>
        </div>

        {(canSeeSales || canSeeItems) && (
          <section aria-label="Staff summary" className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
            {canSeeSales && (
              <>
                <button
                  type="button"
                  onClick={() => onNavigate(canStaffAccessRoute(resolvedUser, 'orders') ? 'orders' : 'pos')}
                  className="corbel-kpi cursor-pointer py-2.5 px-3.5 text-left transition-colors hover:border-[var(--corbel-primary)]"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium" style={{ color: 'var(--corbel-muted-fg)' }}>
                      Period sales
                    </span>
                    <ArrowUpRight className="h-3.5 w-3.5" style={{ color: 'var(--corbel-muted-fg)' }} />
                  </div>
                  <p className="text-xl font-semibold tracking-tight tabular-nums">
                    {formatPKR(overview?.kpis?.total_sales ?? overview?.totals?.sales_amount ?? 0)}
                  </p>
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate(canStaffAccessRoute(resolvedUser, 'orders') ? 'orders' : 'pos')}
                  className="corbel-kpi cursor-pointer py-2.5 px-3.5 text-left transition-colors hover:border-[var(--corbel-primary)]"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium" style={{ color: 'var(--corbel-muted-fg)' }}>
                      Bills count
                    </span>
                    <ArrowUpRight className="h-3.5 w-3.5" style={{ color: 'var(--corbel-muted-fg)' }} />
                  </div>
                  <p className="text-xl font-semibold tracking-tight tabular-nums">
                    {overview?.totals?.sales_count ?? 0}
                  </p>
                </button>
              </>
            )}
            {canSeeItems && (
              <button
                type="button"
                onClick={() => onNavigate('items')}
                className="corbel-kpi cursor-pointer py-2.5 px-3.5 text-left transition-colors hover:border-[var(--corbel-primary)]"
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium" style={{ color: 'var(--corbel-muted-fg)' }}>
                    Low stock items
                  </span>
                  <ArrowUpRight className="h-3.5 w-3.5" style={{ color: 'var(--corbel-muted-fg)' }} />
                </div>
                <p className="text-xl font-semibold tracking-tight tabular-nums">
                  {overview?.lowStock?.count ?? 0}
                </p>
              </button>
            )}
          </section>
        )}

        <section aria-label="Permitted tools" className="corbel-pane flex flex-col gap-3">
          <h2 className="text-sm font-semibold">Permitted Modules</h2>
          {permittedActions.length === 0 ? (
            <p className="text-xs" style={{ color: 'var(--corbel-muted-fg)' }}>
              No modules are assigned to your account yet. Contact your shop administrator.
            </p>
          ) : (
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
              {permittedActions.map((act) => (
                <button
                  key={act.route}
                  type="button"
                  onClick={() => onNavigate(act.route)}
                  className="flex items-center justify-between gap-3 rounded-xl border p-3 text-left transition-colors hover:bg-[var(--corbel-muted)]"
                  style={{
                    borderColor: 'var(--corbel-border)',
                    backgroundColor: 'var(--corbel-card-elevated)',
                  }}
                >
                  <div className="min-w-0">
                    <p className="text-sm font-semibold">{act.label}</p>
                    <p className="text-xs" style={{ color: 'var(--corbel-muted-fg)' }}>
                      {act.subtitle}
                    </p>
                  </div>
                  <ArrowUpRight className="h-4 w-4 shrink-0" style={{ color: 'var(--corbel-muted-fg)' }} />
                </button>
              ))}
            </div>
          )}
        </section>
      </div>
    );
  }

  return (
                        <tr
                          key={`${item._id || item.item_id || label}-${idx}`}
                          onClick={() => onNavigate('items')}
                          className="cursor-pointer border-b last:border-b-0 hover:bg-[var(--corbel-muted)]/50"
                          style={{ borderColor: 'var(--corbel-border)' }}
                        >
                          <td className="py-[var(--density-row-py)] font-medium">{label}</td>
                          <td className="py-[var(--density-row-py)] text-right tabular-nums">
                            {qty}
                          </td>
                          <td className="py-[var(--density-row-py)] text-right font-medium tabular-nums">
                            {formatPKR(amt)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Mobile Stacked Cards (< md) */}
              <div className="flex flex-col gap-2 md:hidden">
                {topPagination.pageItems.map((item, idx) => {
                  const label = item.item_name || item.name || 'Unnamed garment';
                  const qty = Number(item.total_quantity ?? item.total_qty ?? item.quantity ?? 0);
                  const amt = Number(item.total_amount ?? item.amount ?? 0);
                  if (resolvedUser && !isAdmin) {
    const permittedActions = STAFF_QUICK_ACTIONS.filter((a) => canStaffAccessRoute(resolvedUser, a.route));
    const canSeeSales =
      canStaffAccessRoute(resolvedUser, 'pos') ||
      canStaffAccessRoute(resolvedUser, 'orders') ||
      canStaffAccessRoute(resolvedUser, 'reports');
    const canSeeItems = canStaffAccessRoute(resolvedUser, 'items');
    const staffName = resolvedUser.firstname || resolvedUser.name || 'Staff';

    return (
      <div className="flex flex-col gap-[var(--density-section-gap)]">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <h1 className="text-lg font-semibold tracking-tight sm:text-xl">Staff Workspace</h1>
            <p className="text-xs sm:text-sm" style={{ color: 'var(--corbel-muted-fg)' }}>
              Signed in as {staffName}. Showing only your permitted pages and tools.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void loadDashboard()}
              disabled={loading}
              className="corbel-btn-secondary h-9 min-h-0 px-3 text-xs"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
            {canStaffAccessRoute(resolvedUser, 'pos') && (
              <button
                type="button"
                onClick={() => onNavigate('pos')}
                className="corbel-btn-primary h-9 min-h-0 px-3.5 text-xs"
              >
                <ShoppingCart className="h-3.5 w-3.5" aria-hidden="true" />
                Open POS Counter
              </button>
            )}
          </div>
        </div>

        {(canSeeSales || canSeeItems) && (
          <section aria-label="Staff summary" className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
            {canSeeSales && (
              <>
                <button
                  type="button"
                  onClick={() => onNavigate(canStaffAccessRoute(resolvedUser, 'orders') ? 'orders' : 'pos')}
                  className="corbel-kpi cursor-pointer py-2.5 px-3.5 text-left transition-colors hover:border-[var(--corbel-primary)]"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium" style={{ color: 'var(--corbel-muted-fg)' }}>
                      Period sales
                    </span>
                    <ArrowUpRight className="h-3.5 w-3.5" style={{ color: 'var(--corbel-muted-fg)' }} />
                  </div>
                  <p className="text-xl font-semibold tracking-tight tabular-nums">
                    {formatPKR(overview?.kpis?.total_sales ?? overview?.totals?.sales_amount ?? 0)}
                  </p>
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate(canStaffAccessRoute(resolvedUser, 'orders') ? 'orders' : 'pos')}
                  className="corbel-kpi cursor-pointer py-2.5 px-3.5 text-left transition-colors hover:border-[var(--corbel-primary)]"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium" style={{ color: 'var(--corbel-muted-fg)' }}>
                      Bills count
                    </span>
                    <ArrowUpRight className="h-3.5 w-3.5" style={{ color: 'var(--corbel-muted-fg)' }} />
                  </div>
                  <p className="text-xl font-semibold tracking-tight tabular-nums">
                    {overview?.totals?.sales_count ?? 0}
                  </p>
                </button>
              </>
            )}
            {canSeeItems && (
              <button
                type="button"
                onClick={() => onNavigate('items')}
                className="corbel-kpi cursor-pointer py-2.5 px-3.5 text-left transition-colors hover:border-[var(--corbel-primary)]"
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium" style={{ color: 'var(--corbel-muted-fg)' }}>
                    Low stock items
                  </span>
                  <ArrowUpRight className="h-3.5 w-3.5" style={{ color: 'var(--corbel-muted-fg)' }} />
                </div>
                <p className="text-xl font-semibold tracking-tight tabular-nums">
                  {overview?.lowStock?.count ?? 0}
                </p>
              </button>
            )}
          </section>
        )}

        <section aria-label="Permitted tools" className="corbel-pane flex flex-col gap-3">
          <h2 className="text-sm font-semibold">Permitted Modules</h2>
          {permittedActions.length === 0 ? (
            <p className="text-xs" style={{ color: 'var(--corbel-muted-fg)' }}>
              No modules are assigned to your account yet. Contact your shop administrator.
            </p>
          ) : (
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
              {permittedActions.map((act) => (
                <button
                  key={act.route}
                  type="button"
                  onClick={() => onNavigate(act.route)}
                  className="flex items-center justify-between gap-3 rounded-xl border p-3 text-left transition-colors hover:bg-[var(--corbel-muted)]"
                  style={{
                    borderColor: 'var(--corbel-border)',
                    backgroundColor: 'var(--corbel-card-elevated)',
                  }}
                >
                  <div className="min-w-0">
                    <p className="text-sm font-semibold">{act.label}</p>
                    <p className="text-xs" style={{ color: 'var(--corbel-muted-fg)' }}>
                      {act.subtitle}
                    </p>
                  </div>
                  <ArrowUpRight className="h-4 w-4 shrink-0" style={{ color: 'var(--corbel-muted-fg)' }} />
                </button>
              ))}
            </div>
          )}
        </section>
      </div>
    );
  }

  return (
                    <button
                      key={`${item._id || item.item_id || label}-m-${idx}`}
                      type="button"
                      onClick={() => onNavigate('items')}
                      data-list-item
                      className="flex items-center justify-between gap-3 rounded-xl border p-3 text-left"
                      style={{
                        borderColor: 'var(--corbel-border)',
                        backgroundColor: 'var(--corbel-card-elevated)',
                      }}
                    >
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium">{label}</p>
                        <p className="text-xs tabular-nums" style={{ color: 'var(--corbel-muted-fg)' }}>
                          {qty} pcs sold
                        </p>
                      </div>
                      <span className="shrink-0 text-sm font-semibold tabular-nums">
                        {formatPKR(amt)}
                      </span>
                    </button>
                  );
                })}
              </div>

              <DataPagination
                page={topPagination.page}
                totalPages={topPagination.totalPages}
                totalItems={topPagination.totalItems}
                startIndex={topPagination.startIndex}
                endIndex={topPagination.endIndex}
                pageSize={topPagination.pageSize}
                onPageSizeChange={topPagination.setPageSize}
                onPageChange={topPagination.setPage}
              />
            </>
          )}
        </section>

        {/* Right Column: Customer Dues + Low Stock */}
        <div className="flex flex-col gap-4 xl:col-span-5">
          {/* Customer Dues */}
          <section className="corbel-pane flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Users className="h-4 w-4" style={{ color: 'var(--corbel-muted-fg)' }} />
                <h2 className="text-sm font-semibold">Customer dues</h2>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('customers')}
                className="inline-flex items-center gap-1 text-xs font-medium hover:underline"
                style={{ color: 'var(--corbel-muted-fg)' }}
              >
                View all
                <ArrowUpRight className="h-3.5 w-3.5" />
              </button>
            </div>

            {dues.length === 0 ? (
              <p className="py-4 text-xs" style={{ color: 'var(--corbel-muted-fg)' }}>
                No pending customer balances right now.
              </p>
            ) : (
              <>
                <div className="flex items-baseline justify-between">
                  <span className="text-xs" style={{ color: 'var(--corbel-muted-fg)' }}>
                    Total receivable ({dues.length} accounts)
                  </span>
                  <span
                    className="text-base font-semibold tabular-nums"
                    style={{ color: 'var(--corbel-warning)' }}
                  >
                    {formatPKR(totalDuesAmount)}
                  </span>
                </div>
                <ul className="flex flex-col gap-1.5">
                  {dues.slice(0, 4).map((d, idx) => (
                    <li
                      key={`${d.customer_id || d.customer_name || idx}`}
                      data-list-item
                      className="flex items-center justify-between rounded-lg px-2.5 py-2 text-xs hover:bg-[var(--corbel-muted)]/60"
                    >
                      <span className="truncate font-medium">
                        {d.customer_name || d.name || 'Customer'}
                      </span>
                      <span className="shrink-0 font-semibold tabular-nums">
                        {formatPKR(d.pending_amount ?? d.pending ?? d.amount ?? 0)}
                      </span>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </section>

          {/* Low Stock Garments */}
          <section className="corbel-pane flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Package className="h-4 w-4" style={{ color: 'var(--corbel-muted-fg)' }} />
                <h2 className="text-sm font-semibold">Low stock alerts</h2>
              </div>
              <span
                className="rounded-md px-2 py-0.5 text-xs font-medium tabular-nums"
                style={{
                  backgroundColor:
                    (overview?.lowStock?.count ?? 0) > 0
                      ? 'var(--corbel-warning-bg)'
                      : 'var(--corbel-success-bg)',
                  color:
                    (overview?.lowStock?.count ?? 0) > 0
                      ? 'var(--corbel-warning)'
                      : 'var(--corbel-success)',
                }}
              >
                {overview?.lowStock?.count ?? 0} SKUs
              </span>
            </div>

            {!overview?.lowStock?.items?.length ? (
              <p className="py-3 text-xs" style={{ color: 'var(--corbel-muted-fg)' }}>
                All tracked garment SKUs are above reorder thresholds.
              </p>
            ) : (
              <ul className="flex flex-col gap-1.5">
                {overview.lowStock.items.slice(0, 5).map((item, idx) => (
                  <li
                    key={`${item.name}-${idx}`}
                    data-list-item
                    className="flex items-center justify-between rounded-lg px-2.5 py-2 text-xs hover:bg-[var(--corbel-muted)]/60"
                  >
                    <span className="truncate font-medium">{item.name}</span>
                    <span
                      className="shrink-0 font-semibold tabular-nums"
                      style={{ color: 'var(--corbel-danger)' }}
                    >
                      {item.qty} {item.unit || 'pcs'}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
