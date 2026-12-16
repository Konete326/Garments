import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type KeyboardEvent,
} from 'react';
import {
  AlertCircle,
  BarChart3,
  Download,
  Loader2,
  Package,
  RefreshCw,
  Search,
  ShoppingBag,
  TrendingUp,
  Users,
  Wallet,
} from 'lucide-react';
import type { ModulePageProps } from '@/App';
import {
  api,
  ApiError,
  formatPKR,
  formatPKTDate,
  getActiveBranchId,
  normalizePaymentModeLabel,
} from '@/lib/api';
import { useRealtimeRefresh } from '@/lib/useRealtimeRefresh';
import { DataPagination, usePagination } from '@/components/DataPagination';
import { PrerequisiteBanner } from '@/components/PrerequisiteBanner';

type ReportTab =
  | 'sales'
  | 'item_sales'
  | 'low_stock'
  | 'customer_outstanding'
  | 'purchases'
  | 'expenses';

interface ReportRow {
  id: string;
  col1: string;
  col1Sub?: string;
  col2: string;
  col3: string;
  col4: string;
  numericPrimary: number;
  numericSecondary?: number;
  rawDate?: string;
}

function getPKTDateInput(offsetDays = 0): string {
  const target = new Date(Date.now() + offsetDays * 86_400_000);
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Karachi',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(target);
}

function escapeCsvCell(value: string | number): string {
  const str = String(value ?? '');
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

const REPORT_TABS: Array<{
  id: ReportTab;
  label: string;
  icon: typeof BarChart3;
  headers: [string, string, string, string];
}> = [
  {
    id: 'sales',
    label: 'Sales',
    icon: TrendingUp,
    headers: ['Invoice / Date', 'Customer', 'Payment', 'Total (PKR)'],
  },
  {
    id: 'item_sales',
    label: 'Item Sales',
    icon: BarChart3,
    headers: ['Garment / SKU', 'Qty Sold', 'Avg Price (PKR)', 'Revenue (PKR)'],
  },
  {
    id: 'low_stock',
    label: 'Low Stock',
    icon: Package,
    headers: ['Garment / SKU', 'Category', 'Available Qty', 'Reorder / Price'],
  },
  {
    id: 'customer_outstanding',
    label: 'Customer Outstanding',
    icon: Users,
    headers: ['Customer', 'Phone', 'Orders / Ref', 'Pending Due (PKR)'],
  },
  {
    id: 'purchases',
    label: 'Purchases',
    icon: ShoppingBag,
    headers: ['PO / Date', 'Supplier', 'Status', 'Total (PKR)'],
  },
  {
    id: 'expenses',
    label: 'Expenses',
    icon: Wallet,
    headers: ['Date', 'Category', 'Description', 'Amount (PKR)'],
  },
];

function extractList(data: unknown): Array<Record<string, unknown>> {
  if (Array.isArray(data)) return data as Array<Record<string, unknown>>;
  if (data && typeof data === 'object') {
    const obj = data as Record<string, unknown>;
    const candidate =
      obj.list || obj.data || obj.rows || obj.items || obj.records || obj.sales || obj.docs;
    if (Array.isArray(candidate)) return candidate as Array<Record<string, unknown>>;
  }
  return [];
}

export function ReportsPage({ branchId, user, onNavigate, onToast }: ModulePageProps) {
  const [activeTab, setActiveTab] = useState<ReportTab>('sales');
  const [startDate, setStartDate] = useState(() => getPKTDateInput(-30));
  const [endDate, setEndDate] = useState(() => getPKTDateInput(0));
  const [searchInput, setSearchInput] = useState('');
  const [rows, setRows] = useState<ReportRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const effectiveBranchId = useMemo(
    () =>
      branchId ||
      getActiveBranchId() ||
      user?.branch_id ||
      user?.branch_access?.[0]?.branch_id ||
      '',
    [branchId, user]
  );

  const activeTabMeta = useMemo(
    () => REPORT_TABS.find((t) => t.id === activeTab) || REPORT_TABS[0],
    [activeTab]
  );

  const loadReport = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const baseQuery: Record<string, string | number | undefined> = {
        page: 1,
        limit: 100,
        starting_date: startDate || undefined,
        ending_date: endDate || undefined,
        branch: effectiveBranchId || undefined,
      };

      let list: Array<Record<string, unknown>> = [];

      if (activeTab === 'sales') {
        if (!effectiveBranchId) {
          throw new ApiError('Select an outlet to generate the sales report.', 400);
        }
        const res = await api.get<unknown>('/sales/salesReports', baseQuery);
        list = extractList(res.data);
        let savedAccounts: Record<string, Record<string, string>> = {};
        try {
          const rawAcc = localStorage.getItem('edg_payment_accounts');
          if (rawAcc) savedAccounts = JSON.parse(rawAcc) as Record<string, Record<string, string>>;
        } catch {
          savedAccounts = {};
        }
        setRows(
          list.map((r, idx) => {
            const total = Number(r.grand_total ?? r.sales_total ?? r.total_amount ?? r.total ?? 0);
            const dt = String(r.date || r.created_date || r.updated_date || '');
            const rawMode = String(r.payment_mode || r.payment_type || 'Cash');
            const cleanMode = rawMode.trim().toLowerCase() === 'upi' ? 'Bank Transfer' : normalizePaymentModeLabel(rawMode);
            const lowerMode = cleanMode.toLowerCase();
            let accountRef = '';
            if (lowerMode.includes('jazzcash') && savedAccounts.jazzcash?.mobile) {
              accountRef = savedAccounts.jazzcash.mobile;
            } else if (lowerMode.includes('easypaisa') && savedAccounts.easypaisa?.mobile) {
              accountRef = savedAccounts.easypaisa.mobile;
            } else if (lowerMode.includes('bank') && (savedAccounts.bank?.bankName || savedAccounts.bank?.accountNumber)) {
              accountRef = [savedAccounts.bank.bankName, savedAccounts.bank.accountNumber].filter(Boolean).join(' · ');
            }
            const operatorName = String(r.cashier_name || r.created_by_name || r.operator_name || r.user_name || '').trim();
            const subParts = [formatPKTDate(dt), operatorName ? `By ${operatorName}` : ''].filter(Boolean);
            return {
              id: String(r._id || r.sales_id || idx),
              col1: String(r.invoice_number || r.sales_id || `Sale #${idx + 1}`),
              col1Sub: subParts.join(' · '),
              col2: String(r.customer_name || r.customer || 'Walk-in Customer'),
              col3: accountRef ? `${cleanMode} (${accountRef})` : cleanMode,
              col4: formatPKR(total),
              numericPrimary: total,
              rawDate: dt,
            };
          })
        );
      } else if (activeTab === 'item_sales') {
        const res = await api.get<unknown>('/sales/itemSalesReportTable', baseQuery);
        list = extractList(res.data);
        setRows(
          list.map((r, idx) => {
            const qty = Number(r.item_quantity ?? r.quantity ?? r.total_quantity ?? 0);
            const avg = Number(r.sales_avg ?? r.avg_price ?? 0);
            const amt = Number(r.total_amount ?? r.amount ?? 0);
            return {
              id: String(r._id || r.item_id || idx),
              col1: String(r.name || r.item_name || 'Garment SKU'),
              col1Sub: `${Number(r.sales_count || 0)} bills`,
              col2: `${qty} pcs`,
              col3: formatPKR(avg),
              col4: formatPKR(amt),
              numericPrimary: amt,
              numericSecondary: qty,
            };
          })
        );
      } else if (activeTab === 'low_stock') {
        const res = await api.get<unknown>('/items/itemLowStockTable', {
          page: 1,
          limit: 100,
          branch: effectiveBranchId || undefined,
        });
        list = extractList(res.data);
        setRows(
          list.map((r, idx) => {
            const qty = Number(r.available_quantity ?? r.quantity ?? r.stock ?? 0);
            const price = Number(r.selling_price ?? r.price ?? 0);
            const reorder = Number(r.alert_quantity ?? r.reorder_level ?? r.min_stock ?? 5);
            return {
              id: String(r._id || idx),
              col1: String(r.name || r.item_name || 'Garment SKU'),
              col1Sub: String(r.itemid || r.sku || r.barcode_id || ''),
              col2: String(r.category_name || r.category || 'Apparel'),
              col3: `${qty} pcs`,
              col4: `Min ${reorder} · ${formatPKR(price)}`,
              numericPrimary: qty,
              numericSecondary: price,
            };
          })
        );
      } else if (activeTab === 'customer_outstanding') {
        const res = await api.get<unknown>('/customers/customerOutstandingReportTable', baseQuery);
        list = extractList(res.data);
        setRows(
          list.map((r, idx) => {
            const pending = Number(
              r.pending_amount ?? r.outstanding ?? r.due_amount ?? r.balance ?? 0
            );
            const orders = Number(r.total_orders ?? r.sales_count ?? r.orders_count ?? 0);
            return {
              id: String(r._id || r.customer_id || idx),
              col1: String(r.customer_name || r.name || 'Customer'),
              col1Sub: String(r.city || ''),
              col2: String(r.customer_phone || r.phone || '—'),
              col3: orders > 0 ? `${orders} orders` : formatPKTDate(String(r.updated_date || '')),
              col4: formatPKR(pending),
              numericPrimary: pending,
            };
          })
        );
      } else if (activeTab === 'purchases') {
        const res = await api.get<unknown>('/receivings/receivingReportTable', baseQuery);
        list = extractList(res.data);
        setRows(
          list.map((r, idx) => {
            const total = Number(r.total_amount ?? r.grand_total ?? r.items_total ?? 0);
            const dt = String(r.date || r.updated_date || r.created_date || '');
            return {
              id: String(r._id || r.receiving_id || idx),
              col1: String(r.receiving_id || r.receiving_number || `PO #${idx + 1}`),
              col1Sub: formatPKTDate(dt),
              col2: String(r.supplier_name || 'Supplier'),
              col3: String(r.receiving_status || r.status || 'Open'),
              col4: formatPKR(total),
              numericPrimary: total,
              rawDate: dt,
            };
          })
        );
      } else if (activeTab === 'expenses') {
        const res = await api.get<unknown>('/expenses/expensesReportTable', baseQuery);
        list = extractList(res.data);
        setRows(
          list.map((r, idx) => {
            const amt = Number(r.amount ?? 0);
            const dt = String(r.date || r.created_date || r.updated_date || '');
            return {
              id: String(r._id || idx),
              col1: formatPKTDate(dt),
              col1Sub: normalizePaymentModeLabel(String(r.payment_mode || 'Cash')),
              col2: String(r.category || 'Miscellaneous'),
              col3: String(r.description || 'Expense voucher'),
              col4: formatPKR(amt),
              numericPrimary: amt,
              rawDate: dt,
            };
          })
        );
      }
    } catch (err) {
      setRows([]);
      setError(err instanceof ApiError ? err.message : 'Unable to load report data.');
    } finally {
      setLoading(false);
    }
  }, [activeTab, startDate, endDate, effectiveBranchId]);

  useEffect(() => {
    void loadReport();
  }, [loadReport]);

  useRealtimeRefresh(loadReport);

  const filteredRows = useMemo(() => {
    const q = searchInput.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((r) =>
      [r.col1, r.col1Sub, r.col2, r.col3, r.col4]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
        .includes(q)
    );
  }, [rows, searchInput]);

  const pagination = usePagination(filteredRows, 5);

  const reportSummary = useMemo(() => {
    const totalPrimary = filteredRows.reduce((sum, r) => sum + (r.numericPrimary || 0), 0);
    const totalSecondary = filteredRows.reduce((sum, r) => sum + (r.numericSecondary || 0), 0);
    return {
      count: filteredRows.length,
      totalPrimary,
      totalSecondary,
    };
  }, [filteredRows]);

  const handleSearchKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (e.key === 'Enter') e.preventDefault();
  };

  const handleExportCsv = () => {
    if (filteredRows.length === 0) {
      onToast?.('Nothing to export', 'Load report records before exporting CSV.', 'danger');
      return;
    }

    const headers = [...activeTabMeta.headers, 'Raw PKR Value'];
    const lines = [
      headers.map(escapeCsvCell).join(','),
      ...filteredRows.map((r) =>
        [
          r.col1Sub ? `${r.col1} (${r.col1Sub})` : r.col1,
          r.col2,
          r.col3,
          r.col4,
          r.numericPrimary,
        ]
          .map(escapeCsvCell)
          .join(',')
      ),
    ];

    const csv = '\uFEFF' + lines.join('\r\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `elite-dev-garments-${activeTab}-${startDate}-to-${endDate}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    onToast?.('CSV exported', `Downloaded ${filteredRows.length} rows in PKR.`, 'success');
  };

  const primaryMetricLabel =
    activeTab === 'low_stock'
      ? 'Total units left'
      : activeTab === 'customer_outstanding'
        ? 'Total pending dues (PKR)'
        : activeTab === 'expenses'
          ? 'Total expenses (PKR)'
          : activeTab === 'purchases'
            ? 'Total purchases (PKR)'
            : 'Total revenue (PKR)';

  const primaryMetricDisplay =
    activeTab === 'low_stock'
      ? `${reportSummary.totalPrimary} pcs`
      : formatPKR(reportSummary.totalPrimary);

  return (
    <div className="flex flex-col gap-[var(--density-section-gap)]">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <h1 className="text-lg font-semibold tracking-tight sm:text-xl">Reports</h1>
          <p className="text-xs sm:text-sm" style={{ color: 'var(--corbel-muted-fg)' }}>
            View sales, stock, and expense reports.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void loadReport()}
            disabled={loading}
            className="corbel-btn-secondary h-9 min-h-0 px-3 text-xs"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          <button
            type="button"
            onClick={handleExportCsv}
            disabled={loading || filteredRows.length === 0}
            className="corbel-btn-primary h-9 min-h-0 px-3.5 text-xs"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            Export CSV (PKR)
          </button>
        </div>
      </div>

      {/* Report Switcher Tabs */}
      <div className="overflow-x-auto pb-1">
        <div role="tablist" aria-label="Report types" className="corbel-pill-track">
          {REPORT_TABS.map((tab) => {
            const Icon = tab.icon;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={activeTab === tab.id}
                onClick={() => {
                  setActiveTab(tab.id);
                  pagination.setPage(1);
                }}
                className="corbel-pill-tab inline-flex items-center gap-1.5"
              >
                <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Summary KPI Tiles */}
      <section aria-label="Report summary" className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
        <button
          type="button"
          onClick={() =>
            onNavigate?.(
              activeTab === 'low_stock'
                ? 'items'
                : activeTab === 'customer_outstanding'
                  ? 'customers'
                  : activeTab === 'purchases'
                    ? 'purchases'
                    : activeTab === 'expenses'
                      ? 'expenses'
                      : 'orders'
            )
          }
          className="corbel-kpi cursor-pointer py-2.5 px-3.5 text-left transition-colors hover:border-[var(--corbel-primary)]"
        >
          <span className="text-xs font-medium" style={{ color: 'var(--corbel-muted-fg)' }}>
            {primaryMetricLabel}
          </span>
          <p className="text-xl font-semibold tracking-tight tabular-nums">
            {primaryMetricDisplay}
          </p>
        </button>

        <button
          type="button"
          onClick={() => {
            setSearchInput('');
            pagination.setPage(1);
          }}
          className="corbel-kpi cursor-pointer py-2.5 px-3.5 text-left transition-colors hover:border-[var(--corbel-primary)]"
        >
          <span className="text-xs font-medium" style={{ color: 'var(--corbel-muted-fg)' }}>
            Matching records
          </span>
          <p className="text-xl font-semibold tracking-tight tabular-nums">
            {reportSummary.count}
          </p>
        </button>

        <button
          type="button"
          onClick={() => void loadReport()}
          className="corbel-kpi cursor-pointer py-2.5 px-3.5 text-left transition-colors hover:border-[var(--corbel-primary)]"
        >
          <span className="text-xs font-medium" style={{ color: 'var(--corbel-muted-fg)' }}>
            {activeTab === 'item_sales' ? 'Units sold' : 'Average per row'}
          </span>
          <p className="text-xl font-semibold tracking-tight tabular-nums">
            {activeTab === 'item_sales'
              ? `${reportSummary.totalSecondary} pcs`
              : activeTab === 'low_stock'
                ? `${reportSummary.count > 0 ? Math.round(reportSummary.totalPrimary / reportSummary.count) : 0} pcs`
                : formatPKR(reportSummary.count > 0 ? reportSummary.totalPrimary / reportSummary.count : 0)}
          </p>
        </button>
      </section>

      {/* Filters & Report Table */}
      <section className="corbel-pane flex flex-col gap-3">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
          <div className="relative w-full lg:max-w-sm">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2"
              style={{ color: 'var(--corbel-muted-fg)' }}
              aria-hidden="true"
            />
            <input
              type="search"
              value={searchInput}
              onChange={(e) => {
                setSearchInput(e.target.value);
                pagination.setPage(1);
              }}
              onKeyDown={handleSearchKeyDown}
              placeholder={`Search ${activeTabMeta.label.toLowerCase()}...`}
              aria-label="Search report rows"
              className="corbel-input pl-9"
            />
          </div>

          {activeTab !== 'low_stock' && (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <div className="flex flex-col gap-1">
                <label
                  htmlFor="rep-start"
                  className="text-[11px] font-medium"
                  style={{ color: 'var(--corbel-muted-fg)' }}
                >
                  From date (PKT)
                </label>
                <input
                  id="rep-start"
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  className="corbel-input h-9 min-h-0 tabular-nums"
                />
              </div>
              <div className="flex flex-col gap-1">
                <label
                  htmlFor="rep-end"
                  className="text-[11px] font-medium"
                  style={{ color: 'var(--corbel-muted-fg)' }}
                >
                  To date (PKT)
                </label>
                <input
                  id="rep-end"
                  type="date"
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  className="corbel-input h-9 min-h-0 tabular-nums"
                />
              </div>
            </div>
          )}
        </div>

        {error && (
          <div
            role="alert"
            className="flex flex-col items-start justify-between gap-2 rounded-xl border p-3 sm:flex-row sm:items-center"
            style={{
              borderColor: 'var(--corbel-danger)',
              backgroundColor: 'var(--corbel-danger-bg)',
            }}
          >
            <div className="flex items-center gap-2 text-xs">
              <AlertCircle className="h-4 w-4 shrink-0" style={{ color: 'var(--corbel-danger)' }} />
              <span>{error}</span>
            </div>
            <button
              type="button"
              onClick={() => void loadReport()}
              className="corbel-btn-secondary h-8 min-h-0 px-2.5 text-xs"
            >
              Retry
            </button>
          </div>
        )}

        {loading ? (
          <div className="flex items-center justify-center gap-2 py-12 text-sm" style={{ color: 'var(--corbel-muted-fg)' }}>
            <Loader2 className="h-4 w-4 animate-spin" />
            Generating {activeTabMeta.label.toLowerCase()} report...
          </div>
        ) : filteredRows.length === 0 ? (
          searchInput.trim() || !onNavigate ? (
            <div
              className="flex flex-col items-center justify-center rounded-xl border border-dashed px-4 py-10 text-center"
              style={{ borderColor: 'var(--corbel-border)' }}
            >
              <p className="text-sm font-medium">No records found for this range</p>
              <p className="mt-1 text-xs" style={{ color: 'var(--corbel-muted-fg)' }}>
                Adjust the PKT date range, clear your search, or switch report tabs above.
              </p>
            </div>
          ) : (
            <PrerequisiteBanner
              title={`No ${activeTabMeta.label.toLowerCase()} records for this range`}
              description={
                activeTab === 'low_stock'
                  ? 'Add garments to stock first so low-stock alerts and inventory reports populate.'
                  : activeTab === 'purchases'
                    ? 'Record a supplier purchase order to see purchase reports here.'
                    : activeTab === 'expenses'
                      ? 'Log shop expenses to track outlet overheads here.'
                      : 'Complete a sale at the POS Counter to populate sales and revenue reports.'
              }
              actionLabel={
                activeTab === 'low_stock'
                  ? 'Go to Garments'
                  : activeTab === 'purchases'
                    ? 'Go to Purchases'
                    : activeTab === 'expenses'
                      ? 'Go to Expenses'
                      : 'Open POS Counter'
              }
              onAction={() =>
                onNavigate(
                  activeTab === 'low_stock'
                    ? 'items'
                    : activeTab === 'purchases'
                      ? 'purchases'
                      : activeTab === 'expenses'
                        ? 'expenses'
                        : 'pos'
                )
              }
            />
          )
        ) : (
          <>
            {/* Desktop Table (4 columns) */}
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
                    <th className="py-2.5 pr-3 font-medium">{activeTabMeta.headers[0]}</th>
                    <th className="py-2.5 px-3 font-medium">{activeTabMeta.headers[1]}</th>
                    <th className="py-2.5 px-3 font-medium">{activeTabMeta.headers[2]}</th>
                    <th className="py-2.5 pl-3 text-right font-medium">{activeTabMeta.headers[3]}</th>
                  </tr>
                </thead>
                <tbody>
                  {pagination.pageItems.map((r) => (
                    <tr
                      key={r.id}
                      className="border-b last:border-b-0 hover:bg-[var(--corbel-muted)]/50"
                      style={{ borderColor: 'var(--corbel-border)' }}
                    >
                      <td className="py-[var(--density-row-py)] pr-3">
                        <p className="font-medium">{r.col1}</p>
                        {r.col1Sub && (
                          <p className="text-xs tabular-nums" style={{ color: 'var(--corbel-muted-fg)' }}>
                            {r.col1Sub}
                          </p>
                        )}
                      </td>
                      <td className="py-[var(--density-row-py)] px-3 text-sm">{r.col2}</td>
                      <td className="py-[var(--density-row-py)] px-3 text-sm tabular-nums">{r.col3}</td>
                      <td className="py-[var(--density-row-py)] pl-3 text-right font-semibold tabular-nums">
                        {r.col4}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Mobile Stacked Cards */}
            <div className="flex flex-col gap-2.5 md:hidden">
              {pagination.pageItems.map((r) => (
                <div
                  key={r.id}
                  data-list-item
                  className="flex flex-col gap-1.5 rounded-xl border p-3"
                  style={{
                    borderColor: 'var(--corbel-border)',
                    backgroundColor: 'var(--corbel-card-elevated)',
                  }}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold">{r.col1}</p>
                      {r.col1Sub && (
                        <p className="text-xs tabular-nums" style={{ color: 'var(--corbel-muted-fg)' }}>
                          {r.col1Sub}
                        </p>
                      )}
                    </div>
                    <span className="shrink-0 text-sm font-semibold tabular-nums">{r.col4}</span>
                  </div>
                  <div className="flex items-center justify-between text-xs" style={{ color: 'var(--corbel-muted-fg)' }}>
                    <span className="truncate">{r.col2}</span>
                    <span className="shrink-0 tabular-nums">{r.col3}</span>
                  </div>
                </div>
              ))}
            </div>

            <DataPagination
              page={pagination.page}
              totalPages={pagination.totalPages}
              totalItems={pagination.totalItems}
              startIndex={pagination.startIndex}
              endIndex={pagination.endIndex}
              pageSize={pagination.pageSize}
              onPageSizeChange={pagination.setPageSize}
              onPageChange={pagination.setPage}
            />
          </>
        )}
      </section>
    </div>
  );
}

export default ReportsPage;
