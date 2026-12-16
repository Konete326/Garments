import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import {
  AlertCircle,
  Ban,
  CheckCircle2,
  Eye,
  Loader2,
  PackageCheck,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  ShoppingBag,
  Trash2,
  X,
} from 'lucide-react';
import type { ModulePageProps } from '@/App';
import { canAccessRoute, isUserAdmin } from '@/components/CorbelShell';
import {
  api,
  ApiError,
  formatPKR,
  formatPKTDate,
  normalizePaymentModeLabel,
  PAKISTAN_PAYMENT_METHODS,
  type PakistanPaymentMethod,
} from '@/lib/api';
import { validateNonNegativeNumber, validatePositiveNumber } from '@/lib/validation';
import { useRealtimeRefresh } from '@/lib/useRealtimeRefresh';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { DataPagination, usePagination } from '@/components/DataPagination';
import { PrerequisiteBanner } from '@/components/PrerequisiteBanner';

interface ReceivingLine {
  item_id: string;
  item_name: string;
  item_sku?: string;
  item_price: number;
  item_quantity: number;
  qty_received?: number;
  item_unit?: string;
  total_amount: number;
  tax?: number;
}

interface ReceivingRecord {
  _id: string;
  receiving_id?: string;
  receiving_number?: string;
  supplier_id?: string;
  supplier_name?: string;
  supplier_phone?: string;
  receiving_status?: string;
  status?: string;
  payment_mode?: string;
  payment_description?: string;
  items?: ReceivingLine[];
  total_items?: number;
  subtotal_amount?: number;
  total_amount?: number;
  grand_total?: number;
  date?: string;
  created_date?: string;
  updated_date?: string;
  expected_date?: string;
  void_reason?: string;
}

interface ReceivingSummary {
  count: number;
  total: number;
  byStatus?: Record<string, { count: number; total: number }>;
}

interface SupplierOption {
  _id: string;
  name: string;
  company_name?: string;
  phone?: string;
  address?: string;
  email?: string;
}

interface GarmentItemOption {
  _id: string;
  name: string;
  itemid?: string;
  barcode_id?: string;
  company_price?: number;
  cost_price?: number;
  selling_price?: number;
  available_quantity?: number;
  color?: string;
  size?: string;
}

interface DraftLine {
  item_id: string;
  item_name: string;
  unit_cost: number;
  qty: number;
}

type StatusFilter = 'all' | 'Open' | 'Partial' | 'Received' | 'Cancelled';

function isDialogBackdropPress(
  dialog: HTMLDialogElement | null,
  e: ReactPointerEvent<HTMLDialogElement>
): boolean {
  if (!dialog) return false;
  const rect = dialog.getBoundingClientRect();
  return (
    e.clientX < rect.left ||
    e.clientX > rect.right ||
    e.clientY < rect.top ||
    e.clientY > rect.bottom
  );
}

function getReceivingStatus(r: ReceivingRecord): string {
  return r.receiving_status || r.status || 'Open';
}

function getReceivingTotal(r: ReceivingRecord): number {
  return Number(r.total_amount ?? r.grand_total ?? r.subtotal_amount ?? 0);
}

function getStatusBadgeStyle(status: string): { bg: string; color: string } {
  const lower = status.toLowerCase();
  if (lower.includes('received') || lower.includes('complete')) {
    return { bg: 'var(--corbel-success-bg)', color: 'var(--corbel-success)' };
  }
  if (lower.includes('cancel') || lower.includes('void')) {
    return { bg: 'var(--corbel-danger-bg)', color: 'var(--corbel-danger)' };
  }
  if (lower.includes('partial') || lower.includes('return')) {
    return { bg: 'var(--corbel-warning-bg)', color: 'var(--corbel-warning)' };
  }
  return { bg: 'var(--corbel-muted)', color: 'var(--corbel-fg)' };
}

export function PurchasesPage({ branchId, user, onNavigate, onToast }: ModulePageProps) {
  const isAdmin = isUserAdmin(user);
  const canWrite = isAdmin || Boolean(user?.access?.receiving?.write ?? user?.access?.purchases?.write);
  const canDelete = isAdmin || Boolean(user?.access?.receiving?.delete ?? user?.access?.purchases?.delete);
  const canSuppliers = Boolean(onNavigate && canAccessRoute(user, 'suppliers'));
  const canItems = Boolean(onNavigate && canAccessRoute(user, 'items'));
  const [receivings, setReceivings] = useState<ReceivingRecord[]>([]);
  const [summary, setSummary] = useState<ReceivingSummary | null>(null);
  const [suppliers, setSuppliers] = useState<SupplierOption[]>([]);
  const [itemsList, setItemsList] = useState<GarmentItemOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [searchInput, setSearchInput] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');

  // Create Purchase Order dialog
  const [createOpen, setCreateOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [selectedSupplierId, setSelectedSupplierId] = useState('');
  const [poStatus, setPoStatus] = useState<'Open' | 'Received'>('Open');
  const [paymentMode, setPaymentMode] = useState<PakistanPaymentMethod>('Cash');
  const [expectedDate, setExpectedDate] = useState('');
  const [paymentNote, setPaymentNote] = useState('');
  const [selectedItemId, setSelectedItemId] = useState('');
  const [itemSearchFilter, setItemSearchFilter] = useState('');
  const [draftLines, setDraftLines] = useState<DraftLine[]>([]);
  const [poTouched, setPoTouched] = useState<{ supplier?: boolean; lines?: boolean }>({});

  // View PO modal
  const [viewing, setViewing] = useState<ReceivingRecord | null>(null);
  const [viewingLoading, setViewingLoading] = useState(false);

  // Receive stock modal
  const [receiveTarget, setReceiveTarget] = useState<ReceivingRecord | null>(null);
  const [receiveQtys, setReceiveQtys] = useState<Record<string, number>>({});
  const [closeShort, setCloseShort] = useState(false);
  const [receivingBusy, setReceivingBusy] = useState(false);

  // Return modal
  const [returnTarget, setReturnTarget] = useState<ReceivingRecord | null>(null);
  const [returnQtys, setReturnQtys] = useState<Record<string, number>>({});
  const [returningBusy, setReturningBusy] = useState(false);

  // Void reason + confirm flow
  const [voidModalTarget, setVoidModalTarget] = useState<ReceivingRecord | null>(null);
  const [voidReason, setVoidReason] = useState('');
  const [voidConfirmOpen, setVoidConfirmOpen] = useState(false);
  const [voidingBusy, setVoidingBusy] = useState(false);

  const createDialogRef = useRef<HTMLDialogElement | null>(null);
  const viewDialogRef = useRef<HTMLDialogElement | null>(null);
  const receiveDialogRef = useRef<HTMLDialogElement | null>(null);
  const returnDialogRef = useRef<HTMLDialogElement | null>(null);
  const voidDialogRef = useRef<HTMLDialogElement | null>(null);

  const createBackdropPress = useRef(false);
  const viewBackdropPress = useRef(false);
  const receiveBackdropPress = useRef(false);
  const returnBackdropPress = useRef(false);
  const voidBackdropPress = useRef(false);

  const createTitleId = useId();
  const viewTitleId = useId();
  const receiveTitleId = useId();
  const returnTitleId = useId();
  const voidTitleId = useId();

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [recRes, sumRes, supRes, itemRes] = await Promise.allSettled([
        api.get<Record<string, unknown>>('/receivings', { page: 1, limit: 100 }),
        api.get<ReceivingSummary>('/receivings/summary'),
        api.get<Record<string, unknown>>('/suppliers', { page: 1, limit: 100 }),
        api.get<Record<string, unknown>>('/items', { page: 1, limit: 100 }),
      ]);

      if (recRes.status === 'rejected') {
        throw recRes.reason;
      }

      const rawRec = recRes.value.data || {};
      const recList = Array.isArray(rawRec.list)
        ? (rawRec.list as ReceivingRecord[])
        : Array.isArray(rawRec)
          ? (rawRec as unknown as ReceivingRecord[])
          : [];
      setReceivings(recList);

      if (sumRes.status === 'fulfilled') {
        setSummary(sumRes.value.data || null);
      }

      if (supRes.status === 'fulfilled') {
        const rawSup = supRes.value.data || {};
        const supList = Array.isArray(rawSup.list) ? (rawSup.list as SupplierOption[]) : [];
        setSuppliers(supList);
        if (supList.length === 1 && !selectedSupplierId) {
          setSelectedSupplierId(supList[0]._id);
        }
      }

      if (itemRes.status === 'fulfilled') {
        const rawItems = itemRes.value.data || {};
        const itList = Array.isArray(rawItems.list)
          ? (rawItems.list as GarmentItemOption[])
          : Array.isArray(rawItems.data)
            ? (rawItems.data as GarmentItemOption[])
            : Array.isArray(rawItems)
              ? (rawItems as unknown as GarmentItemOption[])
              : [];
        setItemsList(itList);
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load purchase orders.');
    } finally {
      setLoading(false);
    }
  }, [branchId, selectedSupplierId]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useRealtimeRefresh(loadAll);

  // Sync dialogs
  useEffect(() => {
    const d = createDialogRef.current;
    if (!d) return;
    if (createOpen && !d.open) d.showModal();
    else if (!createOpen && d.open) d.close();
  }, [createOpen]);

  useEffect(() => {
    const d = viewDialogRef.current;
    if (!d) return;
    if (viewing && !d.open) d.showModal();
    else if (!viewing && d.open) d.close();
  }, [viewing]);

  useEffect(() => {
    const d = receiveDialogRef.current;
    if (!d) return;
    if (receiveTarget && !d.open) d.showModal();
    else if (!receiveTarget && d.open) d.close();
  }, [receiveTarget]);

  useEffect(() => {
    const d = returnDialogRef.current;
    if (!d) return;
    if (returnTarget && !d.open) d.showModal();
    else if (!returnTarget && d.open) d.close();
  }, [returnTarget]);

  useEffect(() => {
    const d = voidDialogRef.current;
    if (!d) return;
    if (voidModalTarget && !voidConfirmOpen && !d.open) d.showModal();
    else if ((!voidModalTarget || voidConfirmOpen) && d.open) d.close();
  }, [voidModalTarget, voidConfirmOpen]);

  const filteredReceivings = useMemo(() => {
    const q = searchInput.trim().toLowerCase();
    return receivings.filter((r) => {
      const st = getReceivingStatus(r);
      if (statusFilter !== 'all') {
        if (!st.toLowerCase().includes(statusFilter.toLowerCase())) return false;
      }
      if (!q) return true;
      const hay = [r.receiving_id, r.receiving_number, r.supplier_name, st, r.payment_mode]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [receivings, searchInput, statusFilter]);

  const pagination = usePagination(filteredReceivings, 5);

  const computedSummary = useMemo(() => {
    let openCount = 0;
    let receivedTotal = 0;
    for (const r of receivings) {
      const st = getReceivingStatus(r).toLowerCase();
      if (st === 'open' || st.includes('partial')) openCount += 1;
      if (st !== 'cancelled' && st !== 'void') receivedTotal += getReceivingTotal(r);
    }
    return {
      totalCount: summary?.count ?? receivings.length,
      openCount,
      totalValue: summary?.total ?? receivedTotal,
    };
  }, [receivings, summary]);

  const filteredPickerItems = useMemo(() => {
    const q = itemSearchFilter.trim().toLowerCase();
    if (!q) return itemsList;
    return itemsList.filter((it) =>
      [it.name, it.itemid, it.barcode_id, it.color, it.size]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
        .includes(q)
    );
  }, [itemsList, itemSearchFilter]);

  const draftTotal = useMemo(
    () => draftLines.reduce((sum, l) => sum + l.unit_cost * l.qty, 0),
    [draftLines]
  );

  const handleSearchKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (e.key === 'Enter') e.preventDefault();
  };

  const openCreatePoModal = () => {
    setSelectedSupplierId(suppliers.length === 1 ? suppliers[0]._id : suppliers[0]?._id || '');
    setPoStatus('Open');
    setPaymentMode('Cash');
    setExpectedDate('');
    setPaymentNote('');
    setItemSearchFilter('');
    setSelectedItemId(itemsList[0]?._id || '');
    setDraftLines([]);
    setCreateOpen(true);
  };

  const addItemToDraft = (itemId: string) => {
    const item = itemsList.find((i) => i._id === itemId);
    if (!item) return;
    const cost = Number(item.company_price ?? item.cost_price ?? 0);
    setDraftLines((prev) => {
      const idx = prev.findIndex((l) => l.item_id === item._id);
      if (idx >= 0) {
        return prev.map((l, i) => (i === idx ? { ...l, qty: l.qty + 1 } : l));
      }
      return [
        ...prev,
        {
          item_id: item._id,
          item_name: item.name,
          unit_cost: cost,
          qty: 1,
        },
      ];
    });
  };

  const handleCreatePo = async (e: FormEvent) => {
    e.preventDefault();
    setPoTouched({ supplier: true, lines: true });
    const supplier = suppliers.find((s) => s._id === selectedSupplierId);
    if (!supplier) {
      onToast?.('Select a supplier', 'Choose a supplier before creating a purchase order.', 'danger');
      return;
    }
    if (draftLines.length === 0) {
      onToast?.('Add garment items', 'Add at least one SKU to restock.', 'danger');
      return;
    }
    const invalidLine = draftLines.find(
      (l) =>
        Boolean(validatePositiveNumber(String(l.qty), 'Quantity', true)) ||
        Boolean(validateNonNegativeNumber(String(l.unit_cost), 'Unit cost', true))
    );
    if (invalidLine) {
      onToast?.('Invalid line values', `Check quantity and cost for ${invalidLine.item_name}.`, 'danger');
      return;
    }

    setCreating(true);
    try {
      await api.post('/receivings', {
        supplier_id: supplier._id,
        supplier_name: supplier.name,
        supplier_phone: supplier.phone || '',
        supplier_email: supplier.email || '',
        supplier_address: supplier.address || '',
        status: poStatus,
        payment_mode: paymentMode,
        payment_description: paymentNote.trim(),
        expected_date: expectedDate || undefined,
        date: new Date().toISOString(),
        items: draftLines.map((l) => ({
          item_id: l.item_id,
          item_name: l.item_name,
          item_quantity: l.qty,
          item_tax: 0,
          item_unit: 'pcs',
        })),
      });
      onToast?.(
        'Purchase order created',
        `PO for ${supplier.name} (${formatPKR(draftTotal)}) saved.`,
        'success'
      );
      setCreateOpen(false);
      await loadAll();
    } catch (err) {
      onToast?.(
        'Could not create PO',
        err instanceof ApiError ? err.message : 'Check supplier and item lines.',
        'danger'
      );
    } finally {
      setCreating(false);
    }
  };

  const openViewModal = async (r: ReceivingRecord) => {
    setViewing(r);
    setViewingLoading(true);
    try {
      const res = await api.get<ReceivingRecord>(`/receivings/${r._id}`);
      if (res.data) setViewing(res.data);
    } catch {
      // Keep summary row data if detail lookup fails
    } finally {
      setViewingLoading(false);
    }
  };

  const openReceiveModal = (r: ReceivingRecord) => {
    setReceiveTarget(r);
    setCloseShort(false);
    const initial: Record<string, number> = {};
    for (const line of r.items || []) {
      const remaining = Math.max(
        0,
        (Number(line.item_quantity) || 0) - (Number(line.qty_received) || 0)
      );
      initial[line.item_id] = remaining;
    }
    setReceiveQtys(initial);
  };

  const handleReceiveAll = async () => {
    if (!receiveTarget) return;
    setReceivingBusy(true);
    try {
      await api.post(`/receivings/${receiveTarget._id}/receive`, { all: true });
      onToast?.('Stock received', 'All remaining garment quantities added to inventory.', 'success');
      setReceiveTarget(null);
      await loadAll();
    } catch (err) {
      onToast?.(
        'Receive failed',
        err instanceof ApiError ? err.message : 'Could not receive stock.',
        'danger'
      );
    } finally {
      setReceivingBusy(false);
    }
  };

  const handleReceivePartial = async (e: FormEvent) => {
    e.preventDefault();
    if (!receiveTarget) return;
    const lines = Object.entries(receiveQtys)
      .filter(([, qty]) => Number(qty) > 0)
      .map(([item_id, qty]) => ({ item_id, qty: Number(qty) }));

    if (lines.length === 0 && !closeShort) {
      onToast?.('Enter quantity', 'Enter at least one quantity to receive or choose Close Short.', 'danger');
      return;
    }

    setReceivingBusy(true);
    try {
      await api.post(`/receivings/${receiveTarget._id}/receive`, {
        lines,
        close_short: closeShort,
      });
      onToast?.('Receiving updated', 'Stock quantities updated in inventory.', 'success');
      setReceiveTarget(null);
      await loadAll();
    } catch (err) {
      onToast?.(
        'Receive failed',
        err instanceof ApiError ? err.message : 'Could not update receiving.',
        'danger'
      );
    } finally {
      setReceivingBusy(false);
    }
  };

  const openReturnModal = (r: ReceivingRecord) => {
    setReturnTarget(r);
    const initial: Record<string, number> = {};
    for (const line of r.items || []) {
      initial[line.item_id] = 0;
    }
    setReturnQtys(initial);
  };

  const handleReturnSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!returnTarget) return;

    const items_return = (returnTarget.items || [])
      .map((line) => {
        const retQty = Math.min(
          Number(line.item_quantity) || 0,
          Math.max(0, Number(returnQtys[line.item_id] || 0))
        );
        if (retQty <= 0) return null;
        const unitPrice = Number(line.item_price || 0);
        const remainingQty = Math.max(0, (Number(line.item_quantity) || 0) - retQty);
        return {
          item_id: line.item_id,
          item_name: line.item_name,
          item_unit: line.item_unit || 'pcs',
          item_tax: Number(line.tax || 0),
          item_quantity: remainingQty,
          return_quantity: retQty,
          total_amount: Math.round(remainingQty * unitPrice * 100) / 100,
          return_total_amount: Math.round(retQty * unitPrice * 100) / 100,
        };
      })
      .filter(Boolean);

    if (items_return.length === 0) {
      onToast?.('Nothing to return', 'Set a return quantity greater than 0.', 'danger');
      return;
    }

    setReturningBusy(true);
    try {
      await api.post('/receivings/returnReceiving', {
        id: returnTarget._id,
        supplier_state: '',
        items_return,
      });
      onToast?.('Supplier return posted', 'Returned garment stock deducted and ledger updated.', 'success');
      setReturnTarget(null);
      await loadAll();
    } catch (err) {
      onToast?.(
        'Return failed',
        err instanceof ApiError ? err.message : 'Unable to return items on this purchase.',
        'danger'
      );
    } finally {
      setReturningBusy(false);
    }
  };

  const handleOpenVoidPrompt = (r: ReceivingRecord) => {
    setVoidModalTarget(r);
    setVoidReason('');
    setVoidConfirmOpen(false);
  };

  const handleVoidFormSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!voidReason.trim()) {
      onToast?.('Reason required', 'Enter a reason before voiding this purchase order.', 'danger');
      return;
    }
    setVoidConfirmOpen(true);
  };

  const handleConfirmVoid = async () => {
    if (!voidModalTarget || !voidReason.trim()) return;
    setVoidingBusy(true);
    try {
      await api.post(`/receivings/${voidModalTarget._id}/void`, {
        reason: voidReason.trim(),
      });
      onToast?.(
        'Purchase order voided',
        `${voidModalTarget.receiving_id || 'PO'} marked Cancelled and stock reversed.`,
        'success'
      );
      setVoidConfirmOpen(false);
      setVoidModalTarget(null);
      await loadAll();
    } catch (err) {
      onToast?.(
        'Void failed',
        err instanceof ApiError ? err.message : 'Could not void purchase order.',
        'danger'
      );
    } finally {
      setVoidingBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-[var(--density-section-gap)]">
      {/* Header */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <h1 className="text-lg font-semibold tracking-tight sm:text-xl">Purchases &amp; GRN</h1>
          <p className="mt-0.5 text-xs" style={{ color: 'var(--corbel-muted-fg)' }}>
            Record supplier stock purchases and returns.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void loadAll()}
            disabled={loading}
            className="corbel-btn-secondary h-9 min-h-0 px-3 text-xs"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span className="hidden sm:inline">Refresh</span>
          </button>
          {canWrite && (
            <button
              type="button"
              onClick={openCreatePoModal}
              className="corbel-btn-primary h-9 min-h-0 px-3.5 text-xs"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              New purchase order
            </button>
          )}
        </div>
      </div>

      {!loading && canSuppliers && suppliers.length === 0 && (
        <PrerequisiteBanner
          stepLabel="Step 1 · Suppliers"
          title="Add a supplier first before creating a purchase order"
          description="Purchase orders and goods receiving notes (GRN) require a mill or wholesale supplier."
          actionLabel="Add Supplier"
          onAction={() => onNavigate?.('suppliers')}
        />
      )}

      {!loading && canItems && suppliers.length > 0 && itemsList.length === 0 && (
        <PrerequisiteBanner
          stepLabel="Step 2 · Garments"
          title="Add garments to your catalogue before creating a purchase order"
          description="You have suppliers ready. Add garment SKUs so you can select items on your purchase order."
          actionLabel="Add Garments"
          onAction={() => onNavigate?.('items')}
        />
      )}

      {/* KPI Tiles */}
      <section aria-label="Purchase summary" className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
        <button
          type="button"
          onClick={() => {
            setStatusFilter('all');
            pagination.setPage(1);
          }}
          className="corbel-kpi cursor-pointer py-2.5 px-3.5 text-left transition-colors hover:border-[var(--corbel-primary)]"
          style={statusFilter === 'all' ? { borderColor: 'var(--corbel-primary)' } : undefined}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium" style={{ color: 'var(--corbel-muted-fg)' }}>
              Total POs
            </span>
            <ShoppingBag className="h-4 w-4" style={{ color: 'var(--corbel-muted-fg)' }} />
          </div>
          <p className="text-xl font-semibold tracking-tight tabular-nums">
            {computedSummary.totalCount}
          </p>
          <p className="text-xs" style={{ color: 'var(--corbel-muted-fg)' }}>
            Recorded restocking orders
          </p>
        </button>

        <button
          type="button"
          onClick={() => {
            setStatusFilter((prev) => (prev === 'Open' ? 'all' : 'Open'));
            pagination.setPage(1);
          }}
          className="corbel-kpi cursor-pointer py-2.5 px-3.5 text-left transition-colors hover:border-[var(--corbel-primary)]"
          style={statusFilter === 'Open' ? { borderColor: 'var(--corbel-warning)' } : undefined}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium" style={{ color: 'var(--corbel-muted-fg)' }}>
              Awaiting delivery
            </span>
            <PackageCheck className="h-4 w-4" style={{ color: 'var(--corbel-warning)' }} />
          </div>
          <p className="text-xl font-semibold tracking-tight tabular-nums">
            {computedSummary.openCount}
          </p>
          <p className="text-xs" style={{ color: 'var(--corbel-muted-fg)' }}>
            Open or partial receivings
          </p>
        </button>

        <button
          type="button"
          onClick={() => {
            setStatusFilter((prev) => (prev === 'Received' ? 'all' : 'Received'));
            pagination.setPage(1);
          }}
          className="corbel-kpi cursor-pointer py-2.5 px-3.5 text-left transition-colors hover:border-[var(--corbel-primary)]"
          style={statusFilter === 'Received' ? { borderColor: 'var(--corbel-success)' } : undefined}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium" style={{ color: 'var(--corbel-muted-fg)' }}>
              Total procurement
            </span>
            <CheckCircle2 className="h-4 w-4" style={{ color: 'var(--corbel-success)' }} />
          </div>
          <p className="text-xl font-semibold tracking-tight tabular-nums">
            {formatPKR(computedSummary.totalValue)}
          </p>
          <p className="text-xs" style={{ color: 'var(--corbel-muted-fg)' }}>
            PKR stock intake value
          </p>
        </button>
      </section>

      {/* Main List Pane */}
      <section className="corbel-pane flex flex-col gap-3">
        <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
          <div className="relative w-full md:max-w-sm">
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
              placeholder="Search PO #, supplier, payment mode..."
              aria-label="Search purchase orders"
              className="corbel-input pl-9"
            />
          </div>

          <div className="overflow-x-auto pb-0.5">
            <div role="tablist" aria-label="Filter by status" className="corbel-pill-track">
              {(['all', 'Open', 'Partial', 'Received', 'Cancelled'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  role="tab"
                  aria-selected={statusFilter === st}
                  onClick={() => {
                    setStatusFilter(st);
                    pagination.setPage(1);
                  }}
                  className="corbel-pill-tab"
                >
                  {st === 'all' ? 'All' : st}
                </button>
              ))}
            </div>
          </div>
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
              onClick={() => void loadAll()}
              className="corbel-btn-secondary h-8 min-h-0 px-2.5 text-xs"
            >
              Retry
            </button>
          </div>
        )}

        {loading && receivings.length === 0 ? (
          <div className="flex items-center justify-center gap-2 py-12 text-sm" style={{ color: 'var(--corbel-muted-fg)' }}>
            <Loader2 className="h-4 w-4 animate-spin" />
            Loading purchase orders...
          </div>
        ) : filteredReceivings.length === 0 ? (
          <div
            className="flex flex-col items-center justify-center rounded-xl border border-dashed px-4 py-10 text-center"
            style={{ borderColor: 'var(--corbel-border)' }}
          >
            <p className="text-sm font-medium">No purchase orders match this view</p>
            <p className="mt-1 text-xs" style={{ color: 'var(--corbel-muted-fg)' }}>
              Create a new garment restocking PO to track mill deliveries and stock updates.
            </p>
            {canWrite && (
              <button
                type="button"
                onClick={openCreatePoModal}
                className="corbel-btn-secondary mt-3 h-8 min-h-0 text-xs"
              >
                <Plus className="h-3.5 w-3.5" />
                New purchase order
              </button>
            )}
          </div>
        ) : (
          <>
            {/* Desktop Table */}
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
                    <th className="py-2.5 pr-3 font-medium">PO / GRN #</th>
                    <th className="py-2.5 px-3 font-medium">Supplier</th>
                    <th className="py-2.5 px-3 font-medium">Status</th>
                    <th className="py-2.5 px-3 text-right font-medium">Total (PKR)</th>
                    <th className="py-2.5 pl-3 text-right font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {pagination.pageItems.map((r) => {
                    const st = getReceivingStatus(r);
                    const badge = getStatusBadgeStyle(st);
                    const isVoided = st.toLowerCase().includes('cancel');
                    const isReceived = st.toLowerCase() === 'received';
                    return (
                      <tr
                        key={r._id}
                        className="border-b last:border-b-0 hover:bg-[var(--corbel-muted)]/50"
                        style={{ borderColor: 'var(--corbel-border)' }}
                      >
                        <td className="py-[var(--density-row-py)] pr-3">
                          <p className="font-mono-num font-medium">
                            {r.receiving_id || r.receiving_number || r._id.slice(-6).toUpperCase()}
                          </p>
                          <p className="text-xs tabular-nums" style={{ color: 'var(--corbel-muted-fg)' }}>
                            {formatPKTDate(r.date || r.updated_date || r.created_date)} ·{' '}
                            {r.total_items ?? r.items?.length ?? 0} SKUs
                          </p>
                        </td>
                        <td className="py-[var(--density-row-py)] px-3">
                          <p className="font-medium">{r.supplier_name || 'Supplier'}</p>
                          <p className="text-xs" style={{ color: 'var(--corbel-muted-fg)' }}>
                            {normalizePaymentModeLabel(r.payment_mode)}
                          </p>
                        </td>
                        <td className="py-[var(--density-row-py)] px-3">
                          <span
                            className="inline-block rounded-md px-2 py-0.5 text-xs font-medium"
                            style={{ backgroundColor: badge.bg, color: badge.color }}
                          >
                            {st}
                          </span>
                        </td>
                        <td className="py-[var(--density-row-py)] px-3 text-right font-semibold tabular-nums">
                          {formatPKR(getReceivingTotal(r))}
                        </td>
                        <td className="py-[var(--density-row-py)] pl-3">
                          <div className="flex items-center justify-end gap-1">
                            <button
                              type="button"
                              onClick={() => void openViewModal(r)}
                              aria-label={`View ${r.receiving_id || 'PO'}`}
                              className="corbel-btn-secondary h-8 min-h-0 px-2 text-xs"
                            >
                              <Eye className="h-3.5 w-3.5" />
                            </button>
                            {canWrite && !isVoided && !isReceived && (
                              <button
                                type="button"
                                onClick={() => openReceiveModal(r)}
                                className="corbel-btn-secondary h-8 min-h-0 px-2.5 text-xs"
                              >
                                <PackageCheck className="h-3.5 w-3.5" />
                                Receive
                              </button>
                            )}
                            {canWrite && !isVoided && isReceived && (
                              <button
                                type="button"
                                onClick={() => openReturnModal(r)}
                                className="corbel-btn-secondary h-8 min-h-0 px-2.5 text-xs"
                              >
                                <RotateCcw className="h-3.5 w-3.5" />
                                Return
                              </button>
                            )}
                            {canDelete && !isVoided && (
                              <button
                                type="button"
                                onClick={() => handleOpenVoidPrompt(r)}
                                aria-label={`Void ${r.receiving_id || 'PO'}`}
                                className="corbel-btn-secondary h-8 min-h-0 px-2 text-xs"
                                style={{ color: 'var(--corbel-danger)' }}
                              >
                                <Ban className="h-3.5 w-3.5" />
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

            {/* Mobile Stacked Cards */}
            <div className="flex flex-col gap-2.5 md:hidden">
              {pagination.pageItems.map((r) => {
                const st = getReceivingStatus(r);
                const badge = getStatusBadgeStyle(st);
                const isVoided = st.toLowerCase().includes('cancel');
                const isReceived = st.toLowerCase() === 'received';
                return (
                  <div
                    key={r._id}
                    data-list-item
                    className="flex flex-col gap-2 rounded-xl border p-3"
                    style={{
                      borderColor: 'var(--corbel-border)',
                      backgroundColor: 'var(--corbel-card-elevated)',
                    }}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-mono-num text-sm font-semibold">
                          {r.receiving_id || r.receiving_number || r._id.slice(-6).toUpperCase()}
                        </p>
                        <p className="truncate text-xs" style={{ color: 'var(--corbel-muted-fg)' }}>
                          {r.supplier_name || 'Supplier'} ·{' '}
                          {formatPKTDate(r.date || r.updated_date || r.created_date)}
                        </p>
                      </div>
                      <span
                        className="shrink-0 rounded-md px-2 py-0.5 text-[11px] font-medium"
                        style={{ backgroundColor: badge.bg, color: badge.color }}
                      >
                        {st}
                      </span>
                    </div>

                    <div className="flex items-center justify-between text-xs">
                      <span style={{ color: 'var(--corbel-muted-fg)' }}>
                        {r.total_items ?? r.items?.length ?? 0} SKUs ·{' '}
                        {normalizePaymentModeLabel(r.payment_mode)}
                      </span>
                      <span className="font-semibold tabular-nums">
                        {formatPKR(getReceivingTotal(r))}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 pt-1">
                      <button
                        type="button"
                        onClick={() => void openViewModal(r)}
                        className="corbel-btn-secondary h-8 min-h-0 flex-1 px-2 text-xs"
                      >
                        <Eye className="h-3.5 w-3.5" />
                        View
                      </button>
                      {canWrite && !isVoided && !isReceived && (
                        <button
                          type="button"
                          onClick={() => openReceiveModal(r)}
                          className="corbel-btn-secondary h-8 min-h-0 flex-1 px-2 text-xs"
                        >
                          <PackageCheck className="h-3.5 w-3.5" />
                          Receive
                        </button>
                      )}
                      {canWrite && !isVoided && isReceived && (
                        <button
                          type="button"
                          onClick={() => openReturnModal(r)}
                          className="corbel-btn-secondary h-8 min-h-0 flex-1 px-2 text-xs"
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                          Return
                        </button>
                      )}
                      {canDelete && !isVoided && (
                        <button
                          type="button"
                          onClick={() => handleOpenVoidPrompt(r)}
                          aria-label={`Void ${r.receiving_id || 'PO'}`}
                          className="corbel-btn-secondary h-8 min-h-0 px-2.5 text-xs"
                          style={{ color: 'var(--corbel-danger)' }}
                        >
                          <Ban className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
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

      {/* New Purchase Order Dialog */}
      <dialog
        ref={createDialogRef}
        aria-labelledby={createTitleId}
        {...({ closedby: creating ? 'none' : 'any' } as Record<string, string>)}
        onClose={() => {
          if (createOpen && !creating) setCreateOpen(false);
        }}
        onPointerDown={(e) => {
          createBackdropPress.current = isDialogBackdropPress(createDialogRef.current, e);
        }}
        onPointerUp={(e) => {
          if (
            !creating &&
            createBackdropPress.current &&
            isDialogBackdropPress(createDialogRef.current, e)
          ) {
            setCreateOpen(false);
          }
          createBackdropPress.current = false;
        }}
        className="m-auto max-w-2xl"
      >
        <form onSubmit={handleCreatePo} className="flex flex-col gap-4 p-5 sm:p-6">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 id={createTitleId} className="text-base font-semibold tracking-tight">
                New garment purchase order
              </h2>
              <p className="mt-0.5 text-xs" style={{ color: 'var(--corbel-muted-fg)' }}>
                Order restocking lots from suppliers or mills in PKR
              </p>
            </div>
            <button
              type="button"
              onClick={() => setCreateOpen(false)}
              disabled={creating}
              aria-label="Close modal"
              className="flex h-8 w-8 items-center justify-center rounded-lg hover:bg-[var(--corbel-muted)]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="corbel-field flex flex-col gap-1 sm:col-span-2">
              <label htmlFor="po-supplier" className="text-xs font-medium">
                Supplier *
              </label>
              <select
                id="po-supplier"
                required
                value={selectedSupplierId}
                aria-invalid={Boolean(poTouched.supplier && !selectedSupplierId)}
                onChange={(e) => {
                  setSelectedSupplierId(e.target.value);
                  setPoTouched((prev) => ({ ...prev, supplier: true }));
                }}
                onBlur={() => setPoTouched((prev) => ({ ...prev, supplier: true }))}
                className="corbel-input"
              >
                <option value="">Select supplier...</option>
                {suppliers.map((s) => (
                  <option key={s._id} value={s._id}>
                    {s.name}
                    {s.company_name ? ` (${s.company_name})` : ''}
                  </option>
                ))}
              </select>
              {poTouched.supplier && !selectedSupplierId && (
                <p className="text-[11px]" style={{ color: 'var(--corbel-danger)' }}>
                  Select a supplier before creating a purchase order.
                </p>
              )}
            </div>

            <div className="corbel-field flex flex-col gap-1">
              <label htmlFor="po-status" className="text-xs font-medium">
                Initial status
              </label>
              <select
                id="po-status"
                value={poStatus}
                onChange={(e) => setPoStatus(e.target.value as 'Open' | 'Received')}
                className="corbel-input"
              >
                <option value="Open">Open (awaiting stock)</option>
                <option value="Received">Received immediately</option>
              </select>
            </div>

            <div className="corbel-field flex flex-col gap-1">
              <label htmlFor="po-payment" className="text-xs font-medium">
                Payment mode
              </label>
              <select
                id="po-payment"
                value={paymentMode}
                onChange={(e) => setPaymentMode(e.target.value as PakistanPaymentMethod)}
                className="corbel-input"
              >
                {PAKISTAN_PAYMENT_METHODS.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Item Picker */}
          <div
            className="flex flex-col gap-2.5 rounded-xl border p-3"
            style={{
              borderColor: 'var(--corbel-border)',
              backgroundColor: 'var(--corbel-card-elevated)',
            }}
          >
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <input
                type="search"
                value={itemSearchFilter}
                onChange={(e) => setItemSearchFilter(e.target.value)}
                onKeyDown={handleSearchKeyDown}
                placeholder="Filter garments by name, SKU, size..."
                aria-label="Filter garment SKUs"
                className="corbel-input sm:max-w-[13rem]"
              />
              <select
                aria-label="Choose garment SKU"
                value={selectedItemId}
                onChange={(e) => setSelectedItemId(e.target.value)}
                className="corbel-input flex-1"
              >
                <option value="">Choose garment SKU...</option>
                {filteredPickerItems.map((it) => (
                  <option key={it._id} value={it._id}>
                    {it.name} — Cost {formatPKR(it.company_price ?? it.cost_price ?? 0)} (Stock:{' '}
                    {it.available_quantity ?? 0})
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={!selectedItemId}
                onClick={() => addItemToDraft(selectedItemId)}
                className="corbel-btn-secondary shrink-0 px-3 text-xs"
              >
                <Plus className="h-3.5 w-3.5" />
                Add line
              </button>
            </div>

            {draftLines.length === 0 ? (
              <p
                className="py-3 text-center text-xs"
                style={{ color: poTouched.lines ? 'var(--corbel-danger)' : 'var(--corbel-muted-fg)' }}
              >
                {poTouched.lines ? 'Add at least one garment SKU to create a PO.' : 'No garment lines added yet.'}
              </p>
            ) : (
              <div className="flex flex-col gap-1.5">
                {draftLines.map((line) => (
                  <div
                    key={line.item_id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-xs"
                    style={{ borderColor: 'var(--corbel-border)' }}
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium">{line.item_name}</p>
                      <p className="tabular-nums" style={{ color: 'var(--corbel-muted-fg)' }}>
                        Unit cost: {formatPKR(line.unit_cost)}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <input
                        type="number"
                        min={1}
                        step={1}
                        aria-label={`Quantity for ${line.item_name}`}
                        value={line.qty}
                        onChange={(e) => {
                          const next = Math.max(1, Number(e.target.value) || 1);
                          setDraftLines((prev) =>
                            prev.map((l) => (l.item_id === line.item_id ? { ...l, qty: next } : l))
                          );
                        }}
                        className="corbel-input h-8 min-h-0 w-20 text-center tabular-nums"
                      />
                      <span className="w-24 text-right font-semibold tabular-nums">
                        {formatPKR(line.unit_cost * line.qty)}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          setDraftLines((prev) => prev.filter((l) => l.item_id !== line.item_id))
                        }
                        aria-label={`Remove ${line.item_name}`}
                        className="flex h-8 w-8 items-center justify-center rounded-lg hover:bg-[var(--corbel-muted)]"
                        style={{ color: 'var(--corbel-danger)' }}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
                <div className="flex items-center justify-between pt-2 text-sm font-semibold">
                  <span>Estimated order total</span>
                  <span className="tabular-nums">{formatPKR(draftTotal)}</span>
                </div>
              </div>
            )}
          </div>

          {/* Optional details */}
          <div className="grid grid-cols-1 gap-3 border-t pt-3 sm:grid-cols-2" style={{ borderColor: 'var(--corbel-border)' }}>
            <div className="corbel-field flex flex-col gap-1">
              <label htmlFor="po-expected" className="text-xs font-medium">
                Expected delivery date (optional)
              </label>
              <input
                id="po-expected"
                type="date"
                value={expectedDate}
                onChange={(e) => setExpectedDate(e.target.value)}
                className="corbel-input"
              />
            </div>

            <div className="corbel-field flex flex-col gap-1">
              <label htmlFor="po-note" className="text-xs font-medium">
                Reference / bilty note (optional)
              </label>
              <input
                id="po-note"
                type="text"
                value={paymentNote}
                onChange={(e) => setPaymentNote(e.target.value)}
                placeholder="Bilty #, lot code, or invoice ref"
                className="corbel-input"
              />
            </div>
          </div>

          <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
            <button
              type="button"
              disabled={creating}
              onClick={() => setCreateOpen(false)}
              className="corbel-btn-secondary w-full sm:w-auto"
            >
              Cancel
            </button>
            <button type="submit" disabled={creating} className="corbel-btn-primary w-full sm:w-auto">
              {creating ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Creating PO...
                </>
              ) : (
                'Create purchase order'
              )}
            </button>
          </div>
        </form>
      </dialog>

      {/* View PO Modal */}
      <dialog
        ref={viewDialogRef}
        aria-labelledby={viewTitleId}
        {...({ closedby: 'any' } as Record<string, string>)}
        onClose={() => {
          if (viewing) setViewing(null);
        }}
        onPointerDown={(e) => {
          viewBackdropPress.current = isDialogBackdropPress(viewDialogRef.current, e);
        }}
        onPointerUp={(e) => {
          if (viewBackdropPress.current && isDialogBackdropPress(viewDialogRef.current, e)) {
            setViewing(null);
          }
          viewBackdropPress.current = false;
        }}
        className="m-auto"
      >
        {viewing && (
          <div className="flex flex-col gap-4 p-5 sm:p-6">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 id={viewTitleId} className="font-mono-num text-base font-semibold">
                  {viewing.receiving_id || viewing.receiving_number || 'Purchase order'}
                </h2>
                <p className="mt-0.5 text-xs" style={{ color: 'var(--corbel-muted-fg)' }}>
                  {viewing.supplier_name || 'Supplier'} · {getReceivingStatus(viewing)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setViewing(null)}
                aria-label="Close modal"
                className="flex h-8 w-8 items-center justify-center rounded-lg hover:bg-[var(--corbel-muted)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {viewingLoading && (
              <div className="flex items-center gap-2 text-xs" style={{ color: 'var(--corbel-muted-fg)' }}>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                Refreshing line details...
              </div>
            )}

            <div className="flex flex-col gap-1.5">
              {(viewing.items || []).map((line, idx) => (
                <div
                  key={`${line.item_id}-${idx}`}
                  className="flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs"
                  style={{
                    borderColor: 'var(--corbel-border)',
                    backgroundColor: 'var(--corbel-card-elevated)',
                  }}
                >
                  <div className="min-w-0">
                    <p className="truncate font-medium">{line.item_name}</p>
                    <p className="tabular-nums" style={{ color: 'var(--corbel-muted-fg)' }}>
                      Ordered: {line.item_quantity} · Received: {line.qty_received ?? (getReceivingStatus(viewing) === 'Received' ? line.item_quantity : 0)}
                    </p>
                  </div>
                  <span className="shrink-0 font-semibold tabular-nums">
                    {formatPKR(line.total_amount ?? line.item_price * line.item_quantity)}
                  </span>
                </div>
              ))}
            </div>

            {viewing.void_reason && (
              <div
                className="rounded-xl border p-3 text-xs"
                style={{
                  borderColor: 'var(--corbel-danger)',
                  backgroundColor: 'var(--corbel-danger-bg)',
                }}
              >
                <strong>Void reason:</strong> {viewing.void_reason}
              </div>
            )}

            <div className="flex items-center justify-between border-t pt-3 text-sm font-semibold" style={{ borderColor: 'var(--corbel-border)' }}>
              <span>Total</span>
              <span className="tabular-nums">{formatPKR(getReceivingTotal(viewing))}</span>
            </div>
          </div>
        )}
      </dialog>

      {/* Receive Stock Modal */}
      <dialog
        ref={receiveDialogRef}
        aria-labelledby={receiveTitleId}
        {...({ closedby: receivingBusy ? 'none' : 'any' } as Record<string, string>)}
        onClose={() => {
          if (receiveTarget && !receivingBusy) setReceiveTarget(null);
        }}
        onPointerDown={(e) => {
          receiveBackdropPress.current = isDialogBackdropPress(receiveDialogRef.current, e);
        }}
        onPointerUp={(e) => {
          if (
            !receivingBusy &&
            receiveBackdropPress.current &&
            isDialogBackdropPress(receiveDialogRef.current, e)
          ) {
            setReceiveTarget(null);
          }
          receiveBackdropPress.current = false;
        }}
        className="m-auto"
      >
        {receiveTarget && (
          <form onSubmit={handleReceivePartial} className="flex flex-col gap-4 p-5 sm:p-6">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 id={receiveTitleId} className="text-base font-semibold">
                  Receive stock — {receiveTarget.receiving_id || 'PO'}
                </h2>
                <p className="mt-0.5 text-xs" style={{ color: 'var(--corbel-muted-fg)' }}>
                  {receiveTarget.supplier_name}
                </p>
              </div>
              <button
                type="button"
                disabled={receivingBusy}
                onClick={() => setReceiveTarget(null)}
                aria-label="Close modal"
                className="flex h-8 w-8 items-center justify-center rounded-lg hover:bg-[var(--corbel-muted)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex flex-col gap-2">
              {(receiveTarget.items || []).map((line) => {
                const ordered = Number(line.item_quantity) || 0;
                const already = Number(line.qty_received) || 0;
                const remaining = Math.max(0, ordered - already);
                return (
                  <div
                    key={line.item_id}
                    className="flex items-center justify-between gap-2 rounded-xl border p-2.5 text-xs"
                    style={{
                      borderColor: 'var(--corbel-border)',
                      backgroundColor: 'var(--corbel-card-elevated)',
                    }}
                  >
                    <div className="min-w-0">
                      <p className="truncate font-medium">{line.item_name}</p>
                      <p className="tabular-nums" style={{ color: 'var(--corbel-muted-fg)' }}>
                        Remaining: {remaining} of {ordered}
                      </p>
                    </div>
                    <input
                      type="number"
                      min={0}
                      max={remaining}
                      step={1}
                      value={receiveQtys[line.item_id] ?? 0}
                      onChange={(e) =>
                        setReceiveQtys((prev) => ({
                          ...prev,
                          [line.item_id]: Math.min(remaining, Math.max(0, Number(e.target.value) || 0)),
                        }))
                      }
                      className="corbel-input h-8 min-h-0 w-20 text-center tabular-nums"
                    />
                  </div>
                );
              })}
            </div>

            <label className="flex items-center gap-2 text-xs">
              <input
                type="checkbox"
                checked={closeShort}
                onChange={(e) => setCloseShort(e.target.checked)}
                className="h-4 w-4 rounded"
              />
              Close short (cancel remaining unreceived quantity)
            </label>

            <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
              <button
                type="button"
                disabled={receivingBusy}
                onClick={() => void handleReceiveAll()}
                className="corbel-btn-secondary w-full sm:w-auto"
              >
                Receive all remaining
              </button>
              <button type="submit" disabled={receivingBusy} className="corbel-btn-primary w-full sm:w-auto">
                {receivingBusy ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Updating...
                  </>
                ) : (
                  'Post partial receive'
                )}
              </button>
            </div>
          </form>
        )}
      </dialog>

      {/* Return to Supplier Modal */}
      <dialog
        ref={returnDialogRef}
        aria-labelledby={returnTitleId}
        {...({ closedby: returningBusy ? 'none' : 'any' } as Record<string, string>)}
        onClose={() => {
          if (returnTarget && !returningBusy) setReturnTarget(null);
        }}
        onPointerDown={(e) => {
          returnBackdropPress.current = isDialogBackdropPress(returnDialogRef.current, e);
        }}
        onPointerUp={(e) => {
          if (
            !returningBusy &&
            returnBackdropPress.current &&
            isDialogBackdropPress(returnDialogRef.current, e)
          ) {
            setReturnTarget(null);
          }
          returnBackdropPress.current = false;
        }}
        className="m-auto"
      >
        {returnTarget && (
          <form onSubmit={handleReturnSubmit} className="flex flex-col gap-4 p-5 sm:p-6">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 id={returnTitleId} className="text-base font-semibold">
                  Return to supplier — {returnTarget.receiving_id || 'PO'}
                </h2>
                <p className="mt-0.5 text-xs" style={{ color: 'var(--corbel-muted-fg)' }}>
                  Specify garment quantities to return from stock
                </p>
              </div>
              <button
                type="button"
                disabled={returningBusy}
                onClick={() => setReturnTarget(null)}
                aria-label="Close modal"
                className="flex h-8 w-8 items-center justify-center rounded-lg hover:bg-[var(--corbel-muted)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex flex-col gap-2">
              {(returnTarget.items || []).map((line) => {
                const maxQty = Number(line.item_quantity) || 0;
                return (
                  <div
                    key={line.item_id}
                    className="flex items-center justify-between gap-2 rounded-xl border p-2.5 text-xs"
                    style={{
                      borderColor: 'var(--corbel-border)',
                      backgroundColor: 'var(--corbel-card-elevated)',
                    }}
                  >
                    <div className="min-w-0">
                      <p className="truncate font-medium">{line.item_name}</p>
                      <p className="tabular-nums" style={{ color: 'var(--corbel-muted-fg)' }}>
                        Available to return: {maxQty} · Unit {formatPKR(line.item_price)}
                      </p>
                    </div>
                    <input
                      type="number"
                      min={0}
                      max={maxQty}
                      step={1}
                      value={returnQtys[line.item_id] ?? 0}
                      onChange={(e) =>
                        setReturnQtys((prev) => ({
                          ...prev,
                          [line.item_id]: Math.min(maxQty, Math.max(0, Number(e.target.value) || 0)),
                        }))
                      }
                      className="corbel-input h-8 min-h-0 w-20 text-center tabular-nums"
                    />
                  </div>
                );
              })}
            </div>

            <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
              <button
                type="button"
                disabled={returningBusy}
                onClick={() => setReturnTarget(null)}
                className="corbel-btn-secondary w-full sm:w-auto"
              >
                Cancel
              </button>
              <button type="submit" disabled={returningBusy} className="corbel-btn-primary w-full sm:w-auto">
                {returningBusy ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Processing...
                  </>
                ) : (
                  'Confirm return'
                )}
              </button>
            </div>
          </form>
        )}
      </dialog>

      {/* Void Reason Dialog */}
      <dialog
        ref={voidDialogRef}
        aria-labelledby={voidTitleId}
        {...({ closedby: voidingBusy ? 'none' : 'any' } as Record<string, string>)}
        onClose={() => {
          if (voidModalTarget && !voidConfirmOpen && !voidingBusy) setVoidModalTarget(null);
        }}
        onPointerDown={(e) => {
          voidBackdropPress.current = isDialogBackdropPress(voidDialogRef.current, e);
        }}
        onPointerUp={(e) => {
          if (
            !voidingBusy &&
            voidBackdropPress.current &&
            isDialogBackdropPress(voidDialogRef.current, e)
          ) {
            setVoidModalTarget(null);
          }
          voidBackdropPress.current = false;
        }}
        className="m-auto"
      >
        {voidModalTarget && (
          <form onSubmit={handleVoidFormSubmit} className="flex flex-col gap-4 p-5 sm:p-6">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 id={voidTitleId} className="text-base font-semibold">
                  Void purchase order
                </h2>
                <p className="mt-0.5 text-xs" style={{ color: 'var(--corbel-muted-fg)' }}>
                  {voidModalTarget.receiving_id || 'PO'} · {voidModalTarget.supplier_name}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setVoidModalTarget(null)}
                aria-label="Close modal"
                className="flex h-8 w-8 items-center justify-center rounded-lg hover:bg-[var(--corbel-muted)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="corbel-field flex flex-col gap-1">
              <label htmlFor="void-reason" className="text-xs font-medium">
                Mandatory void reason *
              </label>
              <textarea
                id="void-reason"
                required
                value={voidReason}
                onChange={(e) => setVoidReason(e.target.value)}
                placeholder="e.g. Wrong lot received, cancelled with mill"
                className="corbel-input"
              />
            </div>

            <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
              <button
                type="button"
                onClick={() => setVoidModalTarget(null)}
                className="corbel-btn-secondary w-full sm:w-auto"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="corbel-btn-primary w-full sm:w-auto"
                style={{ backgroundColor: 'var(--corbel-danger)', color: '#ffffff' }}
              >
                Continue to void
              </button>
            </div>
          </form>
        )}
      </dialog>

      <ConfirmDialog
        open={voidConfirmOpen}
        title="Confirm void purchase order?"
        description={`Void "${voidModalTarget?.receiving_id || 'this PO'}"? Received stock will be reversed and the PO marked Cancelled.`}
        confirmLabel="Void purchase"
        variant="danger"
        busy={voidingBusy}
        onConfirm={handleConfirmVoid}
        onCancel={() => {
          if (!voidingBusy) {
            setVoidConfirmOpen(false);
            setVoidModalTarget(null);
          }
        }}
      />
    </div>
  );
}

export default PurchasesPage;
