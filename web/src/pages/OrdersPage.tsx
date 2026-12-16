import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from 'react';
import {
  AlertTriangle,
  Banknote,
  CreditCard,
  Eye,
  Printer,
  Receipt,
  RefreshCw,
  RotateCcw,
  Search,
  Smartphone,
  Trash2,
  X,
} from 'lucide-react';
import {
  api,
  ApiError,
  formatPKR,
  formatPKTDate,
  normalizePaymentModeLabel,
  PAKISTAN_PAYMENT_METHODS,
} from '@/lib/api';
import { emitDataChanged, useRealtimeRefresh } from '@/lib/useRealtimeRefresh';
import type { ModulePageProps } from '@/App';
import { canAccessRoute, isUserAdmin } from '@/components/CorbelShell';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { PadlockPasswordModal } from '@/components/PadlockPasswordModal';
import { DataPagination } from '@/components/DataPagination';
import { PrerequisiteBanner } from '@/components/PrerequisiteBanner';
import { PrintJobModal } from '@/components/PrintJobModal';
import {
  getPrintPreferences,
  type PrintFormat,
  type ReceiptPrintData,
} from '@/lib/printReceipt';

interface SaleLineItem {
  item_id: string;
  line_id?: string;
  item_name: string;
  item_price: number;
  item_quantity: number;
  item_unit?: string;
  discount_amount?: number;
  discount_percentage?: number;
  total_amount?: number;
}

interface SaleOrder {
  _id: string;
  id?: string;
  sales_id: string;
  customer_id?: string | null;
  customer_name?: string;
  customer_phone?: string;
  sale_process?: string;
  payment_mode?: string;
  payment_status?: string;
  multi_payment?: Record<string, number> | Array<{ method: string; amount: number }>;
  sales_total: number;
  sales_sub_total?: number;
  items_total?: number;
  items_return_total?: number;
  discount?: number;
  extra_discount?: number;
  number_of_items?: number;
  string_date?: string;
  date?: string;
  created_date?: string;
  sold_by?: string;
  branch_name?: string;
  sales_description?: string;
  payment_description?: string;
  items?: SaleLineItem[];
  items_return?: Array<{
    items?: SaleLineItem[];
    return_amount?: number;
    return_date?: string;
    item_id?: string;
    item_name?: string;
    item_quantity?: number;
    item_price?: number;
  }>;
}

interface SalesSummary {
  count: number;
  cancelled: number;
  currencies: Array<{
    currencyCode?: string;
    total: number;
    payments: Array<{ method: string; amount: number }>;
  }>;
}

interface SalesListResponse {
  list: SaleOrder[];
  current_page: number;
  per_page: number;
  total_pages: number;
  total: number;
  summary?: SalesSummary | null;
}

type OrderStatusTab = 'all' | 'paid' | 'returned';

function escapeRegex(input: string): string {
  return input.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function getStatusBadge(order: SaleOrder): { label: string; bg: string; fg: string } {
  const proc = String(order.sale_process || '').toLowerCase();
  const pay = String(order.payment_status || '').toLowerCase();

  if (proc === 'fullreturn' || pay === 'refunded') {
    return {
      label: 'Returned',
      bg: 'var(--corbel-danger-bg)',
      fg: 'var(--corbel-danger)',
    };
  }
  if (proc === 'partialreturn' || pay === 'partially refunded') {
    return {
      label: 'Partial Return',
      bg: 'var(--corbel-warning-bg)',
      fg: 'var(--corbel-warning)',
    };
  }
  if (pay === 'unpaid' || pay === 'partialy paid' || pay === 'partial') {
    return {
      label: pay === 'unpaid' ? 'Unpaid' : 'Partial Paid',
      bg: 'var(--corbel-warning-bg)',
      fg: 'var(--corbel-warning)',
    };
  }
  return {
    label: 'Paid',
    bg: 'var(--corbel-success-bg)',
    fg: 'var(--corbel-success)',
  };
}

function getPaymentSplits(order: SaleOrder): Array<{ method: string; amount: number }> {
  const mp = order.multi_payment;
  if (Array.isArray(mp) && mp.length > 0) {
    return mp
      .filter((entry) => Number(entry?.amount) > 0)
      .map((entry) => ({
        method: normalizePaymentModeLabel(entry.method),
        amount: Number(entry.amount),
      }));
  }
  if (mp && typeof mp === 'object' && !Array.isArray(mp)) {
    const entries = Object.entries(mp)
      .filter(([, amt]) => Number(amt) > 0)
      .map(([method, amt]) => ({
        method: normalizePaymentModeLabel(method),
        amount: Number(amt),
      }));
    if (entries.length > 0) return entries;
  }
  const single = normalizePaymentModeLabel(order.payment_mode || 'Cash');
  return [{ method: single, amount: Number(order.sales_total || 0) }];
}

function useModalDialog(open: boolean, onClose: () => void, busy = false) {
  const ref = useRef<HTMLDialogElement | null>(null);
  const pressedOutsideRef = useRef(false);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  const isOutside = (e: React.PointerEvent<HTMLDialogElement>) => {
    const dialog = ref.current;
    if (!dialog) return false;
    const rect = dialog.getBoundingClientRect();
    return (
      e.clientX < rect.left ||
      e.clientX > rect.right ||
      e.clientY < rect.top ||
      e.clientY > rect.bottom
    );
  };

  return {
    ref,
    ...({ closedby: busy ? 'none' : 'any' } as Record<string, string>),
    onCancel: (e: React.SyntheticEvent<HTMLDialogElement>) => {
      if (busy) {
        e.preventDefault();
        return;
      }
      onClose();
    },
    onClose: () => {
      if (open && !busy) onClose();
    },
    onPointerDown: (e: React.PointerEvent<HTMLDialogElement>) => {
      pressedOutsideRef.current = isOutside(e);
    },
    onPointerUp: (e: React.PointerEvent<HTMLDialogElement>) => {
      if (!busy && pressedOutsideRef.current && isOutside(e)) {
        onClose();
      }
      pressedOutsideRef.current = false;
    },
  };
}

export function OrdersPage({ branchId, user, onNavigate, onToast }: ModulePageProps) {
  const [orders, setOrders] = useState<SaleOrder[]>([]);
  const [totalOrders, setTotalOrders] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(5);
  const [summary, setSummary] = useState<SalesSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [statusTab, setStatusTab] = useState<OrderStatusTab>('all');
  const [paymentFilter, setPaymentFilter] = useState<string>('');
  const [searchInput, setSearchInput] = useState('');
  const [appliedSearch, setAppliedSearch] = useState('');

  // Slide-over Order Sheet
  const [selectedOrder, setSelectedOrder] = useState<SaleOrder | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);

  // Printable Receipt modal
  const [printOrder, setPrintOrder] = useState<SaleOrder | null>(null);
  const [printFormat, setPrintFormat] = useState<PrintFormat>(() => getPrintPreferences().format);
  const [printJobData, setPrintJobData] = useState<ReceiptPrintData | null>(null);

  // Sales Return modal + ConfirmDialog
  const [returnTarget, setReturnTarget] = useState<SaleOrder | null>(null);
  const [returnQuantities, setReturnQuantities] = useState<Record<string, number>>({});
  const [returnReason, setReturnReason] = useState('');
  const [returnError, setReturnError] = useState<string | null>(null);
  const [confirmReturnOpen, setConfirmReturnOpen] = useState(false);
  const [submittingReturn, setSubmittingReturn] = useState(false);

  const isAdmin = isUserAdmin(user);
  const canReturn = isAdmin || Boolean(user?.access?.sales?.write ?? user?.access?.orders?.write);
  const canPos = Boolean(onNavigate && canAccessRoute(user, 'pos'));
  const canReports = Boolean(onNavigate && canAccessRoute(user, 'reports'));

  const sheetTitleId = useId();
  const returnTitleId = useId();
  const receiptTitleId = useId();

  // Admin-only Two-Step Padlock Password + Confirm Sale Delete
  const [deleteStepTarget, setDeleteStepTarget] = useState<SaleOrder | null>(null);
  const [verifiedPassword, setVerifiedPassword] = useState('');
  const [confirmDeleteTarget, setConfirmDeleteTarget] = useState<SaleOrder | null>(null);
  const [deletingSale, setDeletingSale] = useState(false);

  const loadOrders = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const andClauses: Array<Record<string, unknown>> = [{ sale_process: { $ne: 'KOT' } }];

      if (statusTab === 'paid') {
        andClauses.push({
          payment_status: { $in: ['Paid', 'paid', 'Completed'] },
          sale_process: { $nin: ['PartialReturn', 'FullReturn'] },
        });
      } else if (statusTab === 'returned') {
        andClauses.push({
          $or: [
            { sale_process: { $in: ['PartialReturn', 'FullReturn'] } },
            { payment_status: { $in: ['Partialy Paid', 'Unpaid', 'Refunded', 'Partially Refunded'] } },
          ],
        });
      }

      if (paymentFilter) {
        const safeMode = escapeRegex(paymentFilter);
        andClauses.push({
          $or: [
            { payment_mode: { $regex: safeMode, $options: 'i' } },
            { [`multi_payment.${paymentFilter}`]: { $gt: 0 } },
          ],
        });
      }

      if (appliedSearch.trim()) {
        const safeQuery = escapeRegex(appliedSearch.trim());
        andClauses.push({
          $or: [
            { sales_id: { $regex: safeQuery, $options: 'i' } },
            { customer_name: { $regex: safeQuery, $options: 'i' } },
            { customer_phone: { $regex: safeQuery, $options: 'i' } },
          ],
        });
      }

      const filters = andClauses.length === 1 ? andClauses[0] : { $and: andClauses };

      const res = await api.get<SalesListResponse>('/sales', {
        page,
        limit: pageSize,
        sort: 'date_desc',
        include_summary: 'true',
        filters: JSON.stringify(filters),
      });

      const data = res.data;
      setOrders(Array.isArray(data?.list) ? data.list : []);
      setTotalOrders(Number(data?.total ?? 0));
      setTotalPages(Math.max(1, Number(data?.total_pages ?? 1)));
      setSummary(data?.summary ?? null);
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Unable to load orders list.';
      setError(msg);
      setOrders([]);
    } finally {
      setLoading(false);
    }
  }, [page, pageSize, statusTab, paymentFilter, appliedSearch, branchId]);

  useRealtimeRefresh(loadOrders);

  useEffect(() => {
    void loadOrders();
  }, [loadOrders]);

  const handleSearchKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      setPage(1);
      setAppliedSearch(searchInput.trim());
    }
  };

  const openOrderSheet = async (order: SaleOrder) => {
    setSelectedOrder(order);
    setLoadingDetail(true);
    try {
      const res = await api.get<SaleOrder>(`/sales/${order._id}`);
      if (res.data && typeof res.data === 'object') {
        setSelectedOrder({ ...order, ...res.data });
      }
    } catch {
      // Keep list entry data if detail endpoint unavailable
    } finally {
      setLoadingDetail(false);
    }
  };

  const openReturnModal = (order: SaleOrder) => {
    setReturnTarget(order);
    setReturnReason('');
    setReturnError(null);
    const initial: Record<string, number> = {};
    (order.items || []).forEach((line, idx) => {
      const key = line.line_id || `${line.item_id}-${idx}`;
      initial[key] = 0;
    });
    setReturnQuantities(initial);
  };

  const selectedReturnLines = useMemo(() => {
    if (!returnTarget?.items) return [];
    return returnTarget.items
      .map((line, idx) => {
        const key = line.line_id || `${line.item_id}-${idx}`;
        const qty = Number(returnQuantities[key] || 0);
        return { line, key, qty };
      })
      .filter((entry) => entry.qty > 0);
  }, [returnTarget, returnQuantities]);

  const estimatedRefundAmount = useMemo(
    () =>
      selectedReturnLines.reduce(
        (sum, entry) => sum + Number(entry.line.item_price || 0) * entry.qty,
        0
      ),
    [selectedReturnLines]
  );

  const handleRequestReturnConfirm = () => {
    setReturnError(null);
    if (!returnTarget) return;
    if (selectedReturnLines.length === 0) {
      setReturnError('Select at least 1 garment quantity to return.');
      return;
    }
    for (const entry of selectedReturnLines) {
      if (entry.qty > Number(entry.line.item_quantity || 0)) {
        setReturnError(
          `Return quantity for ${entry.line.item_name} cannot exceed ${entry.line.item_quantity}.`
        );
        return;
      }
    }
    setConfirmReturnOpen(true);
  };

  const handleConfirmReturnSubmit = async () => {
    if (!returnTarget) return;
    setSubmittingReturn(true);
    setReturnError(null);
    try {
      const itemsReturn = selectedReturnLines.map(({ line, qty }) => ({
        item_id: line.item_id,
        ...(line.line_id ? { line_id: line.line_id } : {}),
        item_name: line.item_name,
        item_price: Number(line.item_price || 0),
        item_quantity: qty,
        item_unit: line.item_unit || 'qty',
      }));

      const remainingItems = (returnTarget.items || [])
        .map((line, idx) => {
          const key = line.line_id || `${line.item_id}-${idx}`;
          const retQty = Number(returnQuantities[key] || 0);
          const remaining = Math.max(0, Number(line.item_quantity || 0) - retQty);
          return {
            item_id: line.item_id,
            ...(line.line_id ? { line_id: line.line_id } : {}),
            item_name: line.item_name,
            item_price: Number(line.item_price || 0),
            item_quantity: remaining,
            item_unit: line.item_unit || 'qty',
          };
        })
        .filter((line) => line.item_quantity > 0);

      await api.post('/sales/returnSales', {
        sales_id: returnTarget._id,
        items: remainingItems,
        items_return: itemsReturn,
        sales_description: returnReason.trim() || 'Garment return / exchange',
        payment_description: returnReason.trim() || 'Garment return / exchange',
      });

      onToast?.(
        'Return processed',
        `Refund of ${formatPKR(estimatedRefundAmount)} recorded for #${returnTarget.sales_id}.`,
        'success'
      );
      setConfirmReturnOpen(false);
      setReturnTarget(null);
      setSelectedOrder(null);
      await loadOrders();
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Could not process sales return.';
      setReturnError(msg);
      setConfirmReturnOpen(false);
    } finally {
      setSubmittingReturn(false);
    }
  };

  const openAdminDelete = (order: SaleOrder) => {
    if (!isAdmin) return;
    setVerifiedPassword('');
    setDeleteStepTarget(order);
  };

  const handleConfirmAdminDelete = async () => {
    if (!confirmDeleteTarget || !isAdmin) return;
    const target = confirmDeleteTarget;
    const pw = verifiedPassword;
    setDeletingSale(true);
    try {
      await api.post(`/sales/${target._id}/admin-delete`, { password: pw });
      setVerifiedPassword('');
      setConfirmDeleteTarget(null);
      if (selectedOrder?._id === target._id) setSelectedOrder(null);
      await loadOrders();
      emitDataChanged('sales');
      onToast?.(
        'Sale deleted',
        `Invoice #${target.sales_id || target._id.slice(-6)} has been removed.`,
        'success'
      );
    } catch (err) {
      setVerifiedPassword('');
      onToast?.(
        'Delete failed',
        err instanceof ApiError ? err.message : 'Could not delete sale.',
        'danger'
      );
    } finally {
      setDeletingSale(false);
    }
  };

  // Compute 4 Corbel KPI values from real /api/sales summary
  const kpiStats = useMemo(() => {
    const currencies = summary?.currencies || [];
    const netRevenue = currencies.reduce((sum, c) => sum + Number(c.total || 0), 0);
    let cashTotal = 0;
    let digitalCardTotal = 0;

    currencies.forEach((c) => {
      (c.payments || []).forEach((p) => {
        const label = normalizePaymentModeLabel(p.method);
        const amt = Number(p.amount || 0);
        if (label === 'Cash') {
          cashTotal += amt;
        } else {
          digitalCardTotal += amt;
        }
      });
    });

    return {
      totalCount: totalOrders,
      paidCount: summary?.count ?? orders.length,
      netRevenue,
      cashTotal,
      digitalCardTotal,
    };
  }, [summary, totalOrders, orders.length]);

  const sheetDialogProps = useModalDialog(
    Boolean(selectedOrder),
    () => setSelectedOrder(null),
    false
  );
  const returnDialogProps = useModalDialog(
    Boolean(returnTarget),
    () => setReturnTarget(null),
    submittingReturn
  );
  const receiptDialogProps = useModalDialog(
    Boolean(printOrder),
    () => setPrintOrder(null),
    false
  );

  const startIndex = totalOrders === 0 ? 0 : (page - 1) * pageSize + 1;
  const endIndex = Math.min(page * pageSize, totalOrders);

  return (
    <div className="flex flex-col gap-[var(--density-section-gap)]">
      {/* Header */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <h1 className="text-lg font-semibold tracking-tight sm:text-xl">Orders &amp; Bills</h1>
          <p className="mt-0.5 text-xs" style={{ color: 'var(--corbel-muted-fg)' }}>
            View bills and process returns.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void loadOrders()}
            disabled={loading}
            aria-label="Refresh orders"
            className="corbel-btn-secondary h-9 min-h-0 px-3 text-xs"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span className="hidden sm:inline">Refresh</span>
          </button>
          {canPos && (
            <button
              type="button"
              onClick={() => onNavigate?.('pos')}
              className="corbel-btn-primary h-9 min-h-0 px-3.5 text-xs"
            >
              New Sale
            </button>
          )}
        </div>
      </div>

      {/* 4 Corbel KPI Summary Tiles */}
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 xl:grid-cols-4">
        <button
          type="button"
          onClick={() => {
            setStatusTab('all');
            setPaymentFilter('');
            setPage(1);
          }}
          className="corbel-kpi cursor-pointer py-2.5 px-3.5 text-left transition-colors hover:border-[var(--corbel-primary)]"
          style={statusTab === 'all' && !paymentFilter ? { borderColor: 'var(--corbel-primary)' } : undefined}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium" style={{ color: 'var(--corbel-muted-fg)' }}>
              Matching Invoices
            </span>
            <Receipt className="h-4 w-4" style={{ color: 'var(--corbel-muted-fg)' }} aria-hidden="true" />
          </div>
          <span className="text-xl font-semibold tracking-tight tabular-nums">
            {kpiStats.totalCount}
          </span>
          <span className="text-xs tabular-nums" style={{ color: 'var(--corbel-muted-fg)' }}>
            {kpiStats.paidCount} paid bills in summary
          </span>
        </button>

        <button
          type="button"
          onClick={() => {
            if (statusTab === 'paid' && canReports) {
              onNavigate?.('reports');
            } else {
              setStatusTab('paid');
              setPage(1);
            }
          }}
          className="corbel-kpi cursor-pointer py-2.5 px-3.5 text-left transition-colors hover:border-[var(--corbel-primary)]"
          style={statusTab === 'paid' ? { borderColor: 'var(--corbel-primary)' } : undefined}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium" style={{ color: 'var(--corbel-muted-fg)' }}>
              Net Paid Revenue
            </span>
            <CreditCard className="h-4 w-4" style={{ color: 'var(--corbel-muted-fg)' }} aria-hidden="true" />
          </div>
          <span className="text-xl font-semibold tracking-tight tabular-nums">
            {formatPKR(kpiStats.netRevenue)}
          </span>
          <span className="text-xs" style={{ color: 'var(--corbel-muted-fg)' }}>
            After discounts &amp; returns
          </span>
        </button>

        <button
          type="button"
          onClick={() => {
            setPaymentFilter((prev) => (prev === 'Cash' ? '' : 'Cash'));
            setPage(1);
          }}
          className="corbel-kpi cursor-pointer py-2.5 px-3.5 text-left transition-colors hover:border-[var(--corbel-primary)]"
          style={paymentFilter === 'Cash' ? { borderColor: 'var(--corbel-primary)' } : undefined}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium" style={{ color: 'var(--corbel-muted-fg)' }}>
              Cash Collected
            </span>
            <Banknote className="h-4 w-4" style={{ color: 'var(--corbel-muted-fg)' }} aria-hidden="true" />
          </div>
          <span className="text-xl font-semibold tracking-tight tabular-nums">
            {formatPKR(kpiStats.cashTotal)}
          </span>
          <span className="text-xs" style={{ color: 'var(--corbel-muted-fg)' }}>
            Counter cash drawer
          </span>
        </button>

        {canReports ? (
          <button
            type="button"
            onClick={() => onNavigate?.('reports')}
            className="corbel-kpi cursor-pointer py-2.5 px-3.5 text-left transition-colors hover:border-[var(--corbel-primary)]"
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium" style={{ color: 'var(--corbel-muted-fg)' }}>
                Digital &amp; Card
              </span>
              <Smartphone className="h-4 w-4" style={{ color: 'var(--corbel-muted-fg)' }} aria-hidden="true" />
            </div>
            <span className="text-xl font-semibold tracking-tight tabular-nums">
              {formatPKR(kpiStats.digitalCardTotal)}
            </span>
            <span className="text-xs" style={{ color: 'var(--corbel-muted-fg)' }}>
              JazzCash · Easypaisa · Raast · Card
            </span>
          </button>
        ) : (
          <div className="corbel-kpi py-2.5 px-3.5 text-left">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium" style={{ color: 'var(--corbel-muted-fg)' }}>
                Digital &amp; Card
              </span>
              <Smartphone className="h-4 w-4" style={{ color: 'var(--corbel-muted-fg)' }} aria-hidden="true" />
            </div>
            <span className="text-xl font-semibold tracking-tight tabular-nums">
              {formatPKR(kpiStats.digitalCardTotal)}
            </span>
            <span className="text-xs" style={{ color: 'var(--corbel-muted-fg)' }}>
              JazzCash · Easypaisa · Raast · Card
            </span>
          </div>
        )}
      </div>

      {/* Filters Toolbar */}
      <div className="corbel-pane flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          <div role="tablist" aria-label="Order status filter" className="corbel-pill-track">
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'paid', label: 'Paid / Completed' },
                { id: 'returned', label: 'Returned / Partial' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={statusTab === tab.id}
                onClick={() => {
                  setStatusTab(tab.id);
                  setPage(1);
                }}
                className="corbel-pill-tab"
              >
                {tab.label}
              </button>
            ))}
          </div>

          <select
            aria-label="Filter by payment method"
            value={paymentFilter}
            onChange={(e) => {
              setPaymentFilter(e.target.value);
              setPage(1);
            }}
            className="corbel-input w-auto min-w-[9.5rem]"
          >
            <option value="">All Payment Modes</option>
            {PAKISTAN_PAYMENT_METHODS.map((method) => (
              <option key={method} value={method}>
                {method}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-1 items-center gap-2 lg:max-w-sm">
          <div className="relative flex-1">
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
                if (!e.target.value.trim() && appliedSearch) {
                  setAppliedSearch('');
                  setPage(1);
                }
              }}
              onKeyDown={handleSearchKeyDown}
              placeholder="Invoice #, customer, or 03XX..."
              aria-label="Search orders"
              className="corbel-input pl-9"
            />
          </div>
          <button
            type="button"
            onClick={() => {
              setPage(1);
              setAppliedSearch(searchInput.trim());
            }}
            className="corbel-btn-secondary shrink-0 px-3 text-xs"
          >
            Search
          </button>
        </div>
      </div>

      {/* Error State */}
      {error && (
        <div
          role="alert"
          className="corbel-pane flex flex-wrap items-center justify-between gap-3"
          style={{
            borderColor: 'var(--corbel-danger)',
            backgroundColor: 'var(--corbel-danger-bg)',
          }}
        >
          <div className="flex items-center gap-2 text-sm" style={{ color: 'var(--corbel-danger)' }}>
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{error}</span>
          </div>
          <button
            type="button"
            onClick={() => void loadOrders()}
            className="corbel-btn-secondary h-8 min-h-0 px-3 text-xs"
          >
            Retry
          </button>
        </div>
      )}

      {/* Orders List Pane */}
      <div className="corbel-pane">
        {loading && orders.length === 0 ? (
          <div className="space-y-3 py-4">
            {[1, 2, 3, 4, 5].map((n) => (
              <div
                key={n}
                className="h-12 animate-pulse rounded-lg"
                style={{ backgroundColor: 'var(--corbel-muted)' }}
              />
            ))}
          </div>
        ) : orders.length === 0 ? (
          !appliedSearch && !paymentFilter && statusTab === 'all' && canPos ? (
            <PrerequisiteBanner
              stepLabel="POS Counter"
              title="No orders yet — start billing at POS Counter"
              description="Completed bills, split payments, and returns from the POS counter will appear here."
              actionLabel="Open POS Counter"
              onAction={() => onNavigate?.('pos')}
            />
          ) : (
            <div className="flex flex-col items-center justify-center gap-3 py-10 text-center">
              <Receipt className="h-9 w-9" style={{ color: 'var(--corbel-muted-fg)' }} aria-hidden="true" />
              <div>
                <p className="text-sm font-medium">No invoices found</p>
                <p className="mt-0.5 text-xs" style={{ color: 'var(--corbel-muted-fg)' }}>
                  Completed POS bills and returns appear here automatically.
                </p>
              </div>
              {(appliedSearch || paymentFilter || statusTab !== 'all') && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchInput('');
                    setAppliedSearch('');
                    setPaymentFilter('');
                    setStatusTab('all');
                    setPage(1);
                  }}
                  className="corbel-btn-secondary h-9 min-h-0 px-3 text-xs"
                >
                  Clear filters
                </button>
              )}
            </div>
          )
        ) : (
          <>
            {/* Desktop Table (5 columns) */}
            <div className="hidden overflow-x-auto md:block" tabIndex={0} role="region" aria-label="Orders table">
              <table className="w-full border-collapse text-left text-sm">
                <thead>
                  <tr
                    className="border-b text-xs uppercase tracking-wider"
                    style={{
                      borderColor: 'var(--corbel-border)',
                      color: 'var(--corbel-muted-fg)',
                    }}
                  >
                    <th className="py-2.5 pr-3 font-medium">Invoice / Date</th>
                    <th className="px-3 py-2.5 font-medium">Customer</th>
                    <th className="px-3 py-2.5 font-medium">Payment</th>
                    <th className="px-3 py-2.5 text-right font-medium">Total (PKR)</th>
                    <th className="py-2.5 pl-3 text-right font-medium">Status &amp; Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y" style={{ borderColor: 'var(--corbel-border)' }}>
                  {orders.map((order) => {
                    const badge = getStatusBadge(order);
                    const splits = getPaymentSplits(order);
                    const paySummary =
                      splits.length > 1
                        ? splits.map((s) => s.method).join(' + ')
                        : splits[0]?.method || 'Cash';

                    return (
                      <tr
                        key={order._id}
                        className="hover:bg-[var(--corbel-muted)]/55"
                        style={{ borderColor: 'var(--corbel-border)' }}
                      >
                        <td className="py-[var(--density-row-py)] pr-3">
                          <p className="font-mono-num text-xs font-semibold">
                            #{order.sales_id || order._id.slice(-6)}
                          </p>
                          <p className="mt-0.5 text-xs tabular-nums" style={{ color: 'var(--corbel-muted-fg)' }}>
                            {formatPKTDate(order.date || order.created_date || order.string_date, {
                              day: '2-digit',
                              month: 'short',
                              hour: '2-digit',
                              minute: '2-digit',
                              hour12: true,
                            })}
                          </p>
                        </td>
                        <td className="px-3 py-[var(--density-row-py)]">
                          <p className="font-medium">{order.customer_name || 'Walk-in Customer'}</p>
                          <p className="text-xs tabular-nums" style={{ color: 'var(--corbel-muted-fg)' }}>
                            {order.number_of_items ?? order.items?.length ?? 0} pcs
                            {order.customer_phone ? ` · ${order.customer_phone}` : ''}
                          </p>
                        </td>
                        <td className="px-3 py-[var(--density-row-py)] text-xs font-medium">
                          {paySummary}
                        </td>
                        <td className="px-3 py-[var(--density-row-py)] text-right font-semibold tabular-nums">
                          {formatPKR(order.sales_total ?? 0)}
                          {Number(order.items_return_total || 0) > 0 && (
                            <p className="text-[11px] font-normal" style={{ color: 'var(--corbel-danger)' }}>
                              -{formatPKR(order.items_return_total)} ret
                            </p>
                          )}
                        </td>
                        <td className="py-[var(--density-row-py)] pl-3 text-right">
                          <div className="inline-flex items-center justify-end gap-2">
                            <span
                              className="rounded-full px-2.5 py-0.5 text-xs font-medium"
                              style={{ backgroundColor: badge.bg, color: badge.fg }}
                            >
                              {badge.label}
                            </span>
                            <button
                              type="button"
                              onClick={() => void openOrderSheet(order)}
                              aria-label={`View invoice ${order.sales_id}`}
                              className="flex h-8 w-8 items-center justify-center rounded-lg border hover:bg-[var(--corbel-muted)]"
                              style={{ borderColor: 'var(--corbel-border)' }}
                            >
                              <Eye className="h-3.5 w-3.5" />
                            </button>
                            {isAdmin && (
                              <button
                                type="button"
                                onClick={() => openAdminDelete(order)}
                                aria-label={`Delete invoice ${order.sales_id}`}
                                title="Delete sale (Admin only)"
                                className="flex h-8 w-8 items-center justify-center rounded-lg border hover:bg-[var(--corbel-danger-bg)]"
                                style={{
                                  borderColor: 'var(--corbel-border)',
                                  color: 'var(--corbel-danger)',
                                }}
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile Stacked Cards (<768px) */}
            <div className="flex flex-col gap-2.5 md:hidden">
              {orders.map((order) => {
                const badge = getStatusBadge(order);
                const splits = getPaymentSplits(order);
                const paySummary =
                  splits.length > 1
                    ? splits.map((s) => s.method).join(' + ')
                    : splits[0]?.method || 'Cash';

                return (
                  <div
                    key={order._id}
                    data-list-item="true"
                    className="rounded-xl border p-3.5"
                    style={{
                      borderColor: 'var(--corbel-border)',
                      backgroundColor: 'var(--corbel-card-elevated)',
                    }}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-mono-num text-xs font-semibold">
                          #{order.sales_id || order._id.slice(-6)}
                        </p>
                        <p className="mt-0.5 truncate text-sm font-medium">
                          {order.customer_name || 'Walk-in Customer'}
                        </p>
                      </div>
                      <span
                        className="shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium"
                        style={{ backgroundColor: badge.bg, color: badge.fg }}
                      >
                        {badge.label}
                      </span>
                    </div>

                    <div className="mt-2 flex items-center justify-between text-xs" style={{ color: 'var(--corbel-muted-fg)' }}>
                      <span>{paySummary}</span>
                      <span className="tabular-nums">
                        {formatPKTDate(order.date || order.created_date || order.string_date, {
                          day: '2-digit',
                          month: 'short',
                          hour: '2-digit',
                          minute: '2-digit',
                          hour12: true,
                        })}
                      </span>
                    </div>

                    <div className="mt-3 flex items-center justify-between gap-2 border-t pt-2.5" style={{ borderColor: 'var(--corbel-border)' }}>
                      <span className="text-sm font-semibold tabular-nums">
                        {formatPKR(order.sales_total ?? 0)}
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => void openOrderSheet(order)}
                          className="corbel-btn-secondary h-9 min-h-0 px-3 text-xs"
                        >
                          <Eye className="h-3.5 w-3.5" />
                          Order Sheet
                        </button>
                        {isAdmin && (
                          <button
                            type="button"
                            onClick={() => openAdminDelete(order)}
                            aria-label={`Delete invoice ${order.sales_id}`}
                            className="corbel-btn-secondary h-9 min-h-0 px-2.5 text-xs"
                            style={{ color: 'var(--corbel-danger)' }}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            <DataPagination
              page={page}
              totalPages={totalPages}
              totalItems={totalOrders}
              startIndex={startIndex}
              endIndex={endIndex}
              pageSize={pageSize}
              onPageSizeChange={(nextSize) => {
                setPageSize(nextSize);
                setPage(1);
              }}
              onPageChange={(nextPage) => setPage(nextPage)}
            />
          </>
        )}
      </div>

      {/* Slide-Over Order Sheet */}
      <dialog
        {...sheetDialogProps}
        aria-labelledby={sheetTitleId}
        className="ml-auto mr-0 my-0 h-svh max-h-svh w-full max-w-md rounded-none sm:rounded-l-2xl"
      >
        {selectedOrder && (
          <div className="flex h-full flex-col">
            <div
              className="flex items-start justify-between gap-3 border-b px-5 py-4"
              style={{ borderColor: 'var(--corbel-border)' }}
            >
              <div className="min-w-0">
                <h1 id={sheetTitleId} className="font-mono-num text-base font-semibold">
                  Invoice #{selectedOrder.sales_id}
                </h1>
                <p className="mt-0.5 text-xs tabular-nums" style={{ color: 'var(--corbel-muted-fg)' }}>
                  {formatPKTDate(
                    selectedOrder.date || selectedOrder.created_date || selectedOrder.string_date,
                    {
                      day: '2-digit',
                      month: 'short',
                      year: 'numeric',
                      hour: '2-digit',
                      minute: '2-digit',
                      hour12: true,
                    }
                  )}{' '}
                  PKT
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedOrder(null)}
                aria-label="Close order sheet"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg hover:bg-[var(--corbel-muted)]"
                style={{ color: 'var(--corbel-muted-fg)' }}
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex flex-1 flex-col gap-4 overflow-y-auto p-5 text-sm">
              {loadingDetail && (
                <p className="text-xs" style={{ color: 'var(--corbel-muted-fg)' }}>
                  Loading latest invoice details...
                </p>
              )}

              {/* Customer & Payment Summary */}
              <div className="grid grid-cols-2 gap-2.5 text-xs">
                <div className="rounded-lg border p-3" style={{ borderColor: 'var(--corbel-border)' }}>
                  <p style={{ color: 'var(--corbel-muted-fg)' }}>Customer</p>
                  <p className="mt-0.5 font-semibold">
                    {selectedOrder.customer_name || 'Walk-in Customer'}
                  </p>
                  {selectedOrder.customer_phone && (
                    <p className="tabular-nums" style={{ color: 'var(--corbel-muted-fg)' }}>
                      {selectedOrder.customer_phone}
                    </p>
                  )}
                </div>

                <div className="rounded-lg border p-3" style={{ borderColor: 'var(--corbel-border)' }}>
                  <p style={{ color: 'var(--corbel-muted-fg)' }}>Payment Breakdown</p>
                  <div className="mt-0.5 flex flex-col gap-0.5">
                    {getPaymentSplits(selectedOrder).map((sp) => (
                      <div key={sp.method} className="flex justify-between font-medium tabular-nums">
                        <span>{sp.method}</span>
                        <span>{formatPKR(sp.amount)}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              {/* Line Items */}
              <div className="flex flex-col gap-2">
                <h2 className="text-xs font-semibold uppercase tracking-wider" style={{ color: 'var(--corbel-muted-fg)' }}>
                  Line Items
                </h2>
                {Array.isArray(selectedOrder.items) && selectedOrder.items.length > 0 ? (
                  <div className="divide-y rounded-xl border" style={{ borderColor: 'var(--corbel-border)' }}>
                    {selectedOrder.items.map((line, idx) => (
                      <div
                        key={`${line.item_id}-${idx}`}
                        className="flex items-start justify-between gap-3 px-3.5 py-2.5 text-xs"
                        style={{ borderColor: 'var(--corbel-border)' }}
                      >
                        <div className="min-w-0">
                          <p className="font-medium">{line.item_name}</p>
                          <p className="tabular-nums" style={{ color: 'var(--corbel-muted-fg)' }}>
                            {line.item_quantity} × {formatPKR(line.item_price)}
                          </p>
                        </div>
                        <span className="shrink-0 font-semibold tabular-nums">
                          {formatPKR(line.total_amount ?? line.item_price * line.item_quantity)}
                        </span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs" style={{ color: 'var(--corbel-muted-fg)' }}>
                    All items on this bill were returned.
                  </p>
                )}
              </div>

              {/* Totals */}
              <div className="flex flex-col gap-1.5 rounded-xl border p-3.5 text-xs tabular-nums" style={{ borderColor: 'var(--corbel-border)' }}>
                <div className="flex justify-between">
                  <span style={{ color: 'var(--corbel-muted-fg)' }}>Subtotal</span>
                  <span>{formatPKR(selectedOrder.sales_sub_total ?? selectedOrder.sales_total)}</span>
                </div>
                {Number(selectedOrder.discount || selectedOrder.extra_discount || 0) > 0 && (
                  <div className="flex justify-between">
                    <span style={{ color: 'var(--corbel-muted-fg)' }}>Discount</span>
                    <span>
                      -{formatPKR(selectedOrder.discount || selectedOrder.extra_discount || 0)}
                    </span>
                  </div>
                )}
                {Number(selectedOrder.items_return_total || 0) > 0 && (
                  <div className="flex justify-between" style={{ color: 'var(--corbel-danger)' }}>
                    <span>Returned Amount</span>
                    <span>-{formatPKR(selectedOrder.items_return_total)}</span>
                  </div>
                )}
                <div className="mt-1 flex justify-between border-t pt-2 text-sm font-bold" style={{ borderColor: 'var(--corbel-border)' }}>
                  <span>Net Bill Total</span>
                  <span>{formatPKR(selectedOrder.sales_total)}</span>
                </div>
              </div>
            </div>

            <div
              className="flex flex-col gap-2 border-t px-5 py-4 sm:flex-row sm:justify-between"
              style={{ borderColor: 'var(--corbel-border)' }}
            >
              <button
                type="button"
                onClick={() => setPrintOrder(selectedOrder)}
                className="corbel-btn-secondary w-full sm:w-auto"
              >
                <Printer className="h-4 w-4" aria-hidden="true" />
                Print Receipt
              </button>

              {canReturn &&
                Array.isArray(selectedOrder.items) &&
                selectedOrder.items.some((line) => Number(line.item_quantity) > 0) && (
                  <button
                    type="button"
                    onClick={() => openReturnModal(selectedOrder)}
                    className="corbel-btn-primary w-full sm:w-auto"
                  >
                    <RotateCcw className="h-4 w-4" aria-hidden="true" />
                    Return Items
                  </button>
                )}
            </div>
          </div>
        )}
      </dialog>

      {/* Sales Return Modal */}
      <dialog {...returnDialogProps} aria-labelledby={returnTitleId} className="m-auto">
        {returnTarget && (
          <div className="flex max-h-[90svh] flex-col">
            <div
              className="flex items-center justify-between gap-3 border-b px-5 py-4"
              style={{ borderColor: 'var(--corbel-border)' }}
            >
              <div>
                <h1 id={returnTitleId} className="text-base font-semibold">
                  Return Items · #{returnTarget.sales_id}
                </h1>
                <p className="mt-0.5 text-xs" style={{ color: 'var(--corbel-muted-fg)' }}>
                  Select garment quantities to restock and refund.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setReturnTarget(null)}
                disabled={submittingReturn}
                aria-label="Close return modal"
                className="flex h-8 w-8 items-center justify-center rounded-lg hover:bg-[var(--corbel-muted)]"
                style={{ color: 'var(--corbel-muted-fg)' }}
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex flex-col gap-4 overflow-y-auto p-5 text-xs">
              {returnError && (
                <div
                  role="alert"
                  className="rounded-lg border px-3 py-2 font-medium"
                  style={{
                    borderColor: 'var(--corbel-danger)',
                    backgroundColor: 'var(--corbel-danger-bg)',
                    color: 'var(--corbel-danger)',
                  }}
                >
                  {returnError}
                </div>
              )}

              <div className="flex flex-col gap-2">
                {(returnTarget.items || []).map((line, idx) => {
                  const key = line.line_id || `${line.item_id}-${idx}`;
                  const maxQty = Number(line.item_quantity || 0);
                  const currentVal = Number(returnQuantities[key] || 0);
                  return (
                    <div
                      key={key}
                      className="flex items-center justify-between gap-3 rounded-lg border p-3"
                      style={{ borderColor: 'var(--corbel-border)' }}
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-medium">{line.item_name}</p>
                        <p className="mt-0.5 tabular-nums" style={{ color: 'var(--corbel-muted-fg)' }}>
                          Purchased: {maxQty} × {formatPKR(line.item_price)}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <label htmlFor={`ret-${key}`} className="sr-only">
                          Return quantity for {line.item_name}
                        </label>
                        <input
                          id={`ret-${key}`}
                          type="number"
                          min={0}
                          max={maxQty}
                          step={1}
                          value={currentVal}
                          aria-invalid={currentVal < 0 || currentVal > maxQty}
                          onChange={(e) => {
                            const raw = Number(e.target.value || 0);
                            if (raw < 0 || raw > maxQty) {
                              setReturnError(`Return quantity for ${line.item_name} must be between 0 and ${maxQty}.`);
                            } else {
                              setReturnError(null);
                            }
                            const val = Math.max(0, Math.min(maxQty, raw));
                            setReturnQuantities((prev) => ({ ...prev, [key]: val }));
                          }}
                          className="corbel-input h-8 min-h-0 w-20 px-2 text-right tabular-nums"
                        />
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="flex flex-col gap-1.5">
                <label htmlFor="return-reason" className="font-medium">
                  Return Reason (optional)
                </label>
                <input
                  id="return-reason"
                  type="text"
                  value={returnReason}
                  onChange={(e) => setReturnReason(e.target.value)}
                  placeholder="e.g. Size exchange, color mismatch..."
                  className="corbel-input"
                />
              </div>

              <div
                className="flex items-center justify-between rounded-xl border p-3 text-sm font-semibold tabular-nums"
                style={{
                  borderColor: 'var(--corbel-border)',
                  backgroundColor: 'var(--corbel-muted)',
                }}
              >
                <span>Estimated Refund</span>
                <span>{formatPKR(estimatedRefundAmount)}</span>
              </div>
            </div>

            <div
              className="flex flex-col-reverse gap-2 border-t px-5 py-4 sm:flex-row sm:justify-end"
              style={{ borderColor: 'var(--corbel-border)' }}
            >
              <button
                type="button"
                onClick={() => setReturnTarget(null)}
                disabled={submittingReturn}
                className="corbel-btn-secondary w-full sm:w-auto"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={submittingReturn || selectedReturnLines.length === 0}
                onClick={handleRequestReturnConfirm}
                className="corbel-btn-primary w-full sm:w-auto"
              >
                Continue to Confirm Refund
              </button>
            </div>
          </div>
        )}
      </dialog>

      {/* Printable Receipt Preview Dialog */}
      <dialog {...receiptDialogProps} aria-labelledby={receiptTitleId} className="m-auto">
        {printOrder && (
          <div className="flex max-h-[90svh] flex-col">
            <div
              className="flex items-center justify-between border-b px-5 py-3.5"
              style={{ borderColor: 'var(--corbel-border)' }}
            >
              <h1 id={receiptTitleId} className="text-sm font-semibold">
                Receipt Reprint · #{printOrder.sales_id}
              </h1>
              <button
                type="button"
                onClick={() => setPrintOrder(null)}
                aria-label="Close receipt preview"
                className="flex h-8 w-8 items-center justify-center rounded-lg hover:bg-[var(--corbel-muted)]"
                style={{ color: 'var(--corbel-muted-fg)' }}
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="overflow-y-auto p-5 text-xs">
              <div
                className="rounded-xl border p-4"
                style={{
                  borderColor: 'var(--corbel-border)',
                  backgroundColor: 'var(--corbel-card-elevated)',
                }}
              >
                <div className="border-b pb-3 text-center" style={{ borderColor: 'var(--corbel-border)' }}>
                  <p className="text-sm font-bold">ELiteDev Garments</p>
                  <p className="mt-0.5 tabular-nums" style={{ color: 'var(--corbel-muted-fg)' }}>
                    Invoice #{printOrder.sales_id} ·{' '}
                    {formatPKTDate(printOrder.date || printOrder.created_date || printOrder.string_date, {
                      day: '2-digit',
                      month: 'short',
                      year: 'numeric',
                      hour: '2-digit',
                      minute: '2-digit',
                      hour12: true,
                    })}{' '}
                    PKT
                  </p>
                  <p className="mt-0.5" style={{ color: 'var(--corbel-muted-fg)' }}>
                    Customer: {printOrder.customer_name || 'Walk-in Customer'}
                  </p>
                </div>

                <div className="my-3 flex flex-col gap-1.5 border-b pb-3" style={{ borderColor: 'var(--corbel-border)' }}>
                  {(printOrder.items || []).map((line, idx) => (
                    <div key={`${line.item_id}-${idx}`} className="flex justify-between gap-2">
                      <div>
                        <p className="font-medium">{line.item_name}</p>
                        <p className="tabular-nums" style={{ color: 'var(--corbel-muted-fg)' }}>
                          {line.item_quantity} × {formatPKR(line.item_price)}
                        </p>
                      </div>
                      <span className="font-semibold tabular-nums">
                        {formatPKR(line.total_amount ?? line.item_price * line.item_quantity)}
                      </span>
                    </div>
                  ))}
                </div>

                <div className="flex flex-col gap-1 tabular-nums">
                  <div className="flex justify-between font-bold text-sm">
                    <span>Net Total</span>
                    <span>{formatPKR(printOrder.sales_total)}</span>
                  </div>
                  {getPaymentSplits(printOrder).map((sp) => (
                    <div key={sp.method} className="flex justify-between" style={{ color: 'var(--corbel-muted-fg)' }}>
                      <span>{sp.method}</span>
                      <span>{formatPKR(sp.amount)}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            <div
              className="flex flex-col gap-3 border-t px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between"
              style={{ borderColor: 'var(--corbel-border)' }}
            >
              <div className="flex items-center gap-2">
                <label htmlFor="orders-print-format" className="text-xs font-medium" style={{ color: 'var(--corbel-muted-fg)' }}>
                  Format
                </label>
                <select
                  id="orders-print-format"
                  value={printFormat}
                  onChange={(e) => setPrintFormat(e.target.value as PrintFormat)}
                  className="corbel-input h-8 min-h-0 w-36 px-2 text-xs"
                >
                  <option value="thermal80">80mm Thermal</option>
                  <option value="thermal58">58mm Compact</option>
                  <option value="a4">A4 Invoice</option>
                </select>
              </div>
              <div className="flex flex-col-reverse gap-2 sm:flex-row">
                <button
                  type="button"
                  onClick={() => setPrintOrder(null)}
                  className="corbel-btn-secondary w-full sm:w-auto"
                >
                  Close
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (!printOrder) return;
                    const splits = getPaymentSplits(printOrder);
                    const job: ReceiptPrintData = {
                      salesId: String(printOrder.sales_id || printOrder._id.slice(-6)),
                      timestamp: formatPKTDate(
                        printOrder.date || printOrder.created_date || printOrder.string_date,
                        {
                          day: '2-digit',
                          month: 'short',
                          year: 'numeric',
                          hour: '2-digit',
                          minute: '2-digit',
                          hour12: true,
                        }
                      ),
                      operatorName: user?.name || user?.username,
                      customerName: printOrder.customer_name || 'Walk-in Customer',
                      customerPhone: printOrder.customer_phone,
                      items: (printOrder.items || []).map((line) => ({
                        name: line.item_name,
                        qty: line.item_quantity,
                        unitPrice: line.item_price,
                        discount: line.discount_amount,
                        lineTotal: line.total_amount ?? line.item_price * line.item_quantity,
                      })),
                      subtotal: Number(
                        printOrder.sales_sub_total ?? printOrder.sales_total ?? 0
                      ),
                      discount: Number(printOrder.extra_discount ?? 0),
                      total: Number(printOrder.sales_total ?? 0),
                      paymentMode:
                        splits.length > 1 ? 'Split Payment' : splits[0]?.method || 'Cash',
                      splitPayments: splits.length > 1 ? splits : undefined,
                      note: printOrder.sales_description,
                    };
                    setPrintOrder(null);
                    setPrintJobData(job);
                  }}
                  className="corbel-btn-primary w-full sm:w-auto"
                >
                  <Printer className="h-4 w-4" aria-hidden="true" />
                  Print Receipt
                </button>
              </div>
            </div>
          </div>
        )}
      </dialog>

      {/* Sales Return Confirmation */}
      <ConfirmDialog
        open={confirmReturnOpen}
        title="Confirm garment return & refund?"
        description={
          returnTarget
            ? `Process return of ${selectedReturnLines.reduce((s, l) => s + l.qty, 0)} garment(s) on invoice #${returnTarget.sales_id} for ${formatPKR(estimatedRefundAmount)}? Inventory will be restocked automatically.`
            : ''
        }
        confirmLabel="Confirm Return"
        variant="danger"
        busy={submittingReturn}
        onConfirm={handleConfirmReturnSubmit}
        onCancel={() => {
          if (!submittingReturn) setConfirmReturnOpen(false);
        }}
      />

      <PrintJobModal
        open={Boolean(printJobData)}
        data={printJobData}
        format={printFormat}
        onClose={() => setPrintJobData(null)}
      />

      {/* Step 1: Metallic Padlock Admin Password Verification */}
      <PadlockPasswordModal
        open={Boolean(deleteStepTarget)}
        title="Verify Admin Password"
        description={
          deleteStepTarget
            ? `Enter your sign-in password to delete Invoice #${deleteStepTarget.sales_id || deleteStepTarget._id.slice(-6)}.`
            : ''
        }
        onVerify={async (pw) => {
          try {
            const res = await api.post<{ verified?: boolean }>('/users/verify-password', {
              password: pw,
            });
            return res.data?.verified !== false;
          } catch {
            return false;
          }
        }}
        onVerified={(pw) => {
          const target = deleteStepTarget;
          setVerifiedPassword(pw);
          setDeleteStepTarget(null);
          if (target) setConfirmDeleteTarget(target);
        }}
        onCancel={() => {
          setDeleteStepTarget(null);
          setVerifiedPassword('');
        }}
      />

      {/* Step 2: Confirm Sale Delete */}
      <ConfirmDialog
        open={Boolean(confirmDeleteTarget)}
        title={`Delete Invoice #${confirmDeleteTarget?.sales_id || confirmDeleteTarget?._id.slice(-6) || ''}?`}
        description={
          confirmDeleteTarget
            ? `Customer: ${confirmDeleteTarget.customer_name || 'Walk-in Customer'} · Total: ${formatPKR(confirmDeleteTarget.sales_total ?? 0)}. This voids and removes the sale record from Orders & Dashboard.`
            : ''
        }
        confirmLabel="Delete Sale"
        variant="danger"
        busy={deletingSale}
        onConfirm={handleConfirmAdminDelete}
        onCancel={() => {
          if (!deletingSale) {
            setConfirmDeleteTarget(null);
            setVerifiedPassword('');
          }
        }}
      />
    </div>
  );
}

export default OrdersPage;
