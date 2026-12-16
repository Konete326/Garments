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
  ArrowDownLeft,
  ArrowUpRight,
  Edit3,
  Eye,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import type { ModulePageProps } from '@/App';
import {
  api,
  ApiError,
  formatPKR,
  formatPKTDate,
  PAKISTAN_PAYMENT_METHODS,
  type PakistanPaymentMethod,
} from '@/lib/api';
import { useRealtimeRefresh } from '@/lib/useRealtimeRefresh';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { DataPagination, usePagination } from '@/components/DataPagination';
import {
  hasValidationErrors,
  sanitizePakistanPhoneInput,
  validateEmail,
  validateNonNegativeNumber,
  validatePakistanPhone,
  validatePositiveNumber,
  validateRequiredText,
} from '@/lib/validation';

interface CustomerRecord {
  _id: string;
  name: string;
  phone?: string;
  alternatePhone?: string;
  email?: string;
  address?: string;
  city?: string;
  country?: string;
  company_name?: string;
  balance?: number;
  pending_amount?: number;
  wallet_balance?: number;
  notes?: string;
  partial_balance?: boolean;
  created_date?: string;
  updated_date?: string;
}

interface CustomerSummaryData {
  customer?: CustomerRecord;
  totalOrders?: number;
  total_orders?: number;
  totalSpent?: number;
  total_spent?: number;
  pendingAmount?: number;
  pending_amount?: number;
  walletBalance?: number;
  wallet_balance?: number;
  lastOrderDate?: string;
  last_order_date?: string;
}

interface CustomerTxn {
  _id?: string;
  amount: number;
  type: 'in' | 'out';
  description?: string;
  date?: string;
  updated_date?: string;
  pending?: number;
}

type DuesFilter = 'all' | 'dues' | 'credit' | 'settled';

function normalizePhoneForApi(raw: string): string {
  return raw.replace(/[\s()-]/g, '').trim();
}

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

function getCustomerDues(c: CustomerRecord): number {
  const pending = Number(c.pending_amount ?? 0);
  if (pending > 0) return pending;
  const bal = Number(c.balance ?? 0);
  return bal < 0 ? Math.abs(bal) : 0;
}

function getCustomerWallet(c: CustomerRecord): number {
  const wallet = Number(c.wallet_balance ?? 0);
  if (wallet > 0) return wallet;
  const bal = Number(c.balance ?? 0);
  return bal > 0 ? bal : 0;
}

export function CustomersPage({ branchId, onToast }: ModulePageProps) {
  const [customers, setCustomers] = useState<CustomerRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [searchInput, setSearchInput] = useState('');
  const [searchTerm, setSearchTerm] = useState('');
  const [duesFilter, setDuesFilter] = useState<DuesFilter>('all');

  // Create / Edit modal state
  const [formOpen, setFormOpen] = useState(false);
  const [editingCustomer, setEditingCustomer] = useState<CustomerRecord | null>(null);
  const [savingForm, setSavingForm] = useState(false);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [city, setCity] = useState('Lahore');
  const [address, setAddress] = useState('');
  const [companyName, setCompanyName] = useState('');
  const [openingBalance, setOpeningBalance] = useState('0');
  const [partialBalance, setPartialBalance] = useState(true);
  const [notes, setNotes] = useState('');

  // Dues / Wallet payment modal state
  const [txnOpen, setTxnOpen] = useState(false);
  const [txnCustomer, setTxnCustomer] = useState<CustomerRecord | null>(null);
  const [txnType, setTxnType] = useState<'in' | 'out'>('in');
  const [txnAmount, setTxnAmount] = useState('');
  const [txnMethod, setTxnMethod] = useState<PakistanPaymentMethod>('Cash');
  const [txnNote, setTxnNote] = useState('');
  const [savingTxn, setSavingTxn] = useState(false);

  // Summary drawer / modal state
  const [summaryOpen, setSummaryOpen] = useState(false);
  const [summaryCustomer, setSummaryCustomer] = useState<CustomerRecord | null>(null);
  const [summaryData, setSummaryData] = useState<CustomerSummaryData | null>(null);
  const [summaryTxns, setSummaryTxns] = useState<CustomerTxn[]>([]);
  const [summaryLoading, setSummaryLoading] = useState(false);

  // Delete confirm state
  const [deleteTarget, setDeleteTarget] = useState<CustomerRecord | null>(null);
  const [deleting, setDeleting] = useState(false);

  const formDialogRef = useRef<HTMLDialogElement | null>(null);
  const txnDialogRef = useRef<HTMLDialogElement | null>(null);
  const summaryDialogRef = useRef<HTMLDialogElement | null>(null);
  const formBackdropPress = useRef(false);
  const txnBackdropPress = useRef(false);
  const summaryBackdropPress = useRef(false);

  const formTitleId = useId();
  const txnTitleId = useId();
  const summaryTitleId = useId();

  const loadCustomers = useCallback(
    async (queryText = searchTerm) => {
      setLoading(true);
      setError(null);
      try {
        const res = await api.get<Record<string, unknown>>('/customers', {
          page: 1,
          limit: 100,
          search: queryText || undefined,
        });
        const data = res.data || {};
        const list = Array.isArray(data.list)
          ? (data.list as CustomerRecord[])
          : Array.isArray(data)
            ? (data as unknown as CustomerRecord[])
            : [];
        setCustomers(list);
      } catch (err) {
        setError(err instanceof ApiError ? err.message : 'Unable to load customers.');
      } finally {
        setLoading(false);
      }
    },
    [branchId, searchTerm]
  );

  useEffect(() => {
    void loadCustomers(searchTerm);
  }, [loadCustomers, searchTerm]);

  useRealtimeRefresh(() => loadCustomers(searchTerm));

  // Sync native <dialog> elements
  useEffect(() => {
    const dialog = formDialogRef.current;
    if (!dialog) return;
    if (formOpen && !dialog.open) dialog.showModal();
    else if (!formOpen && dialog.open) dialog.close();
  }, [formOpen]);

  useEffect(() => {
    const dialog = txnDialogRef.current;
    if (!dialog) return;
    if (txnOpen && !dialog.open) dialog.showModal();
    else if (!txnOpen && dialog.open) dialog.close();
  }, [txnOpen]);

  useEffect(() => {
    const dialog = summaryDialogRef.current;
    if (!dialog) return;
    if (summaryOpen && !dialog.open) dialog.showModal();
    else if (!summaryOpen && dialog.open) dialog.close();
  }, [summaryOpen]);

  const filteredCustomers = useMemo(() => {
    const q = searchInput.trim().toLowerCase();
    return customers.filter((c) => {
      const dues = getCustomerDues(c);
      const wallet = getCustomerWallet(c);
      if (duesFilter === 'dues' && dues <= 0) return false;
      if (duesFilter === 'credit' && wallet <= 0) return false;
      if (duesFilter === 'settled' && (dues > 0 || wallet > 0)) return false;

      if (!q) return true;
      const hay = [c.name, c.phone, c.email, c.city, c.company_name]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [customers, duesFilter, searchInput]);

  const pagination = usePagination(filteredCustomers, 5);

  const stats = useMemo(() => {
    let totalDues = 0;
    let totalWallet = 0;
    let duesAccounts = 0;
    for (const c of customers) {
      const d = getCustomerDues(c);
      const w = getCustomerWallet(c);
      totalDues += d;
      totalWallet += w;
      if (d > 0) duesAccounts += 1;
    }
    return {
      totalCount: customers.length,
      totalDues,
      totalWallet,
      duesAccounts,
    };
  }, [customers]);

  const handleSearchKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      setSearchTerm(searchInput.trim());
    }
  };

  const [custTouched, setCustTouched] = useState<Record<string, boolean>>({});
  const [custSubmitted, setCustSubmitted] = useState(false);
  const [txnTouched, setTxnTouched] = useState<Record<string, boolean>>({});
  const [txnSubmitted, setTxnSubmitted] = useState(false);

  const custErrors = useMemo(
    () => ({
      name: validateRequiredText(name, 'Full name', 2),
      phone: validatePakistanPhone(phone, false),
      email: validateEmail(email, false),
      openingBalance: !editingCustomer
        ? validateNonNegativeNumber(openingBalance, 'Opening wallet (PKR)', false)
        : null,
    }),
    [name, phone, email, openingBalance, editingCustomer]
  );

  const showCustErr = (field: keyof typeof custErrors) =>
    custSubmitted || custTouched[field] ? custErrors[field] : null;

  const txnErrors = useMemo(
    () => ({
      amount: validatePositiveNumber(txnAmount, 'Amount (PKR)', true),
    }),
    [txnAmount]
  );

  const showTxnErr = (field: keyof typeof txnErrors) =>
    txnSubmitted || txnTouched[field] ? txnErrors[field] : null;

  const openCreateModal = () => {
    setEditingCustomer(null);
    setName('');
    setPhone('');
    setEmail('');
    setCity('Lahore');
    setAddress('');
    setCompanyName('');
    setOpeningBalance('0');
    setPartialBalance(true);
    setNotes('');
    setCustTouched({});
    setCustSubmitted(false);
    setFormOpen(true);
  };

  const openEditModal = (c: CustomerRecord) => {
    setEditingCustomer(c);
    setName(c.name || '');
    setPhone(c.phone || '');
    setEmail(c.email || '');
    setCity(c.city || 'Lahore');
    setAddress(c.address || '');
    setCompanyName(c.company_name || '');
    setOpeningBalance(String(c.balance ?? 0));
    setPartialBalance(Boolean(c.partial_balance ?? true));
    setNotes(c.notes || '');
    setCustTouched({});
    setCustSubmitted(false);
    setFormOpen(true);
  };

  const handleSaveCustomer = async (e: FormEvent) => {
    e.preventDefault();
    setCustSubmitted(true);
    if (hasValidationErrors(custErrors)) return;
    const trimmedName = name.trim();

    const cleanedPhone = normalizePhoneForApi(phone);
    setSavingForm(true);
    try {
      const payload: Record<string, unknown> = {
        name: trimmedName,
        phone: cleanedPhone || undefined,
        email: email.trim() || undefined,
        city: city.trim() || 'Lahore',
        country: 'Pakistan',
        address: address.trim(),
        company_name: companyName.trim(),
        partial_balance: partialBalance,
        notes: notes.trim(),
      };

      if (!editingCustomer) {
        const bal = Number(openingBalance);
        payload.balance = Number.isFinite(bal) && bal >= 0 ? bal : 0;
        await api.post('/customers', payload);
        onToast?.('Customer added', `${trimmedName} saved to directory.`, 'success');
      } else {
        await api.put(`/customers/${editingCustomer._id}`, payload);
        onToast?.('Customer updated', `${trimmedName} changes saved.`, 'success');
      }

      setFormOpen(false);
      await loadCustomers();
    } catch (err) {
      onToast?.(
        editingCustomer ? 'Update failed' : 'Could not add customer',
        err instanceof ApiError ? err.message : 'Check customer details and try again.',
        'danger'
      );
    } finally {
      setSavingForm(false);
    }
  };

  const openTxnModal = (c: CustomerRecord) => {
    const dues = getCustomerDues(c);
    setTxnCustomer(c);
    setTxnType('in');
    setTxnAmount(dues > 0 ? String(Math.round(dues)) : '');
    setTxnMethod('Cash');
    setTxnNote('');
    setTxnTouched({});
    setTxnSubmitted(false);
    setTxnOpen(true);
  };

  const handleSaveTxn = async (e: FormEvent) => {
    e.preventDefault();
    if (!txnCustomer) return;
    setTxnSubmitted(true);
    if (hasValidationErrors(txnErrors)) return;
    const amt = Number(txnAmount);

    setSavingTxn(true);
    try {
      const descParts = [`[${txnMethod}]`, txnNote.trim() || (txnType === 'in' ? 'Dues / wallet payment received' : 'Wallet refund / adjustment')];
      await api.post('/customers/transaction', {
        id: txnCustomer._id,
        amount: amt,
        type: txnType,
        date: new Date().toISOString(),
        description: descParts.join(' '),
      });
      onToast?.(
        'Transaction recorded',
        `${formatPKR(amt)} (${txnMethod}) posted for ${txnCustomer.name}.`,
        'success'
      );
      setTxnOpen(false);
      await loadCustomers();
      if (summaryOpen && summaryCustomer?._id === txnCustomer._id) {
        void openSummaryDrawer(txnCustomer);
      }
    } catch (err) {
      onToast?.(
        'Transaction failed',
        err instanceof ApiError ? err.message : 'Could not post customer transaction.',
        'danger'
      );
    } finally {
      setSavingTxn(false);
    }
  };

  const openSummaryDrawer = async (c: CustomerRecord) => {
    setSummaryCustomer(c);
    setSummaryData(null);
    setSummaryTxns([]);
    setSummaryOpen(true);
    setSummaryLoading(true);
    try {
      const [sumRes, txnRes] = await Promise.allSettled([
        api.get<CustomerSummaryData>(`/customers/${c._id}/summary`),
        api.get<Record<string, unknown>>('/customers/transactionDetails', {
          customer_id: c._id,
          limit: 5,
          page: 1,
        }),
      ]);

      if (sumRes.status === 'fulfilled') {
        setSummaryData(sumRes.value.data || null);
      }
      if (txnRes.status === 'fulfilled') {
        const raw = txnRes.value.data as Record<string, unknown> | undefined;
        const table = raw?.table as { data?: { list?: CustomerTxn[] } } | undefined;
        const list = Array.isArray(table?.data?.list) ? table.data.list : [];
        setSummaryTxns(list);
      }
    } finally {
      setSummaryLoading(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await api.delete(`/customers/${deleteTarget._id}`);
      onToast?.('Customer deleted', `${deleteTarget.name} removed from directory.`, 'success');
      setDeleteTarget(null);
      await loadCustomers();
    } catch (err) {
      onToast?.(
        'Delete failed',
        err instanceof ApiError ? err.message : 'Unable to delete customer.',
        'danger'
      );
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="flex flex-col gap-[var(--density-section-gap)]">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <h1 className="text-lg font-semibold tracking-tight sm:text-xl">Customers</h1>
          <p className="text-xs sm:text-sm" style={{ color: 'var(--corbel-muted-fg)' }}>
            Manage customer accounts and dues.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void loadCustomers()}
            disabled={loading}
            className="corbel-btn-secondary h-9 min-h-0 px-3 text-xs"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span className="hidden sm:inline">Refresh</span>
          </button>
          <button
            type="button"
            onClick={openCreateModal}
            className="corbel-btn-primary h-9 min-h-0 px-3.5 text-xs"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            Add customer
          </button>
        </div>
      </div>

      {/* KPI Tiles */}
      <section aria-label="Customer summary" className="grid grid-cols-2 gap-2.5 xl:grid-cols-4">
        <button
          type="button"
          onClick={() => {
            setDuesFilter('all');
            pagination.setPage(1);
          }}
          className="corbel-kpi cursor-pointer py-2.5 px-3.5 text-left transition-colors hover:border-[var(--corbel-primary)]"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium" style={{ color: 'var(--corbel-muted-fg)' }}>
              Total customers
            </span>
            <Users className="h-3.5 w-3.5" style={{ color: 'var(--corbel-muted-fg)' }} />
          </div>
          <p className="text-xl font-semibold tracking-tight tabular-nums">{stats.totalCount}</p>
        </button>

        <button
          type="button"
          onClick={() => {
            setDuesFilter('dues');
            pagination.setPage(1);
          }}
          className="corbel-kpi cursor-pointer py-2.5 px-3.5 text-left transition-colors hover:border-[var(--corbel-primary)]"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium" style={{ color: 'var(--corbel-muted-fg)' }}>
              Customer dues
            </span>
            <ArrowDownLeft className="h-3.5 w-3.5" style={{ color: 'var(--corbel-warning)' }} />
          </div>
          <p
            className="text-xl font-semibold tracking-tight tabular-nums"
            style={{ color: stats.totalDues > 0 ? 'var(--corbel-warning)' : 'var(--corbel-fg)' }}
          >
            {formatPKR(stats.totalDues)}
          </p>
        </button>

        <button
          type="button"
          onClick={() => {
            setDuesFilter('credit');
            pagination.setPage(1);
          }}
          className="corbel-kpi cursor-pointer py-2.5 px-3.5 text-left transition-colors hover:border-[var(--corbel-primary)]"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium" style={{ color: 'var(--corbel-muted-fg)' }}>
              Store credit
            </span>
            <Wallet className="h-3.5 w-3.5" style={{ color: 'var(--corbel-success)' }} />
          </div>
          <p className="text-xl font-semibold tracking-tight tabular-nums">
            {formatPKR(stats.totalWallet)}
          </p>
        </button>

        <button
          type="button"
          onClick={() => {
            setDuesFilter('all');
            setSearchInput('');
            setSearchTerm('');
            pagination.setPage(1);
          }}
          className="corbel-kpi cursor-pointer py-2.5 px-3.5 text-left transition-colors hover:border-[var(--corbel-primary)]"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium" style={{ color: 'var(--corbel-muted-fg)' }}>
              Showing
            </span>
            <ArrowUpRight className="h-3.5 w-3.5" style={{ color: 'var(--corbel-muted-fg)' }} />
          </div>
          <p className="text-xl font-semibold tracking-tight tabular-nums">
            {filteredCustomers.length}
          </p>
        </button>
      </section>

      {/* Toolbar & Data Pane */}
      <section className="corbel-pane flex flex-col gap-3">
        {/* Single search + Filter pills */}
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
              onChange={(e) => setSearchInput(e.target.value)}
              onKeyDown={handleSearchKeyDown}
              placeholder="Search name, 03XX phone, or city..."
              aria-label="Search customers"
              className="corbel-input pl-9"
            />
          </div>

          <div className="overflow-x-auto pb-0.5">
            <div role="tablist" aria-label="Filter customers" className="corbel-pill-track">
              {(
                [
                  { id: 'all', label: 'All' },
                  { id: 'dues', label: 'Has dues' },
                  { id: 'credit', label: 'Wallet credit' },
                  { id: 'settled', label: 'Settled' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={duesFilter === tab.id}
                  onClick={() => {
                    setDuesFilter(tab.id);
                    pagination.setPage(1);
                  }}
                  className="corbel-pill-tab"
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Error banner */}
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
              onClick={() => void loadCustomers()}
              className="corbel-btn-secondary h-8 min-h-0 px-2.5 text-xs"
            >
              Retry
            </button>
          </div>
        )}

        {/* Loading / Empty */}
        {loading && customers.length === 0 ? (
          <div className="flex items-center justify-center gap-2 py-12 text-sm" style={{ color: 'var(--corbel-muted-fg)' }}>
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            Loading customers...
          </div>
        ) : filteredCustomers.length === 0 ? (
          <div
            className="flex flex-col items-center justify-center rounded-xl border border-dashed px-4 py-10 text-center"
            style={{ borderColor: 'var(--corbel-border)' }}
          >
            <p className="text-sm font-medium">
              {customers.length === 0 ? 'No customers yet' : 'No customers match this filter'}
            </p>
            <p className="mt-1 text-xs" style={{ color: 'var(--corbel-muted-fg)' }}>
              {searchInput
                ? 'Clear the search box or add a new customer.'
                : 'Add your first customer to track dues and store credit.'}
            </p>
            <button
              type="button"
              onClick={openCreateModal}
              className="corbel-btn-secondary mt-3 h-8 min-h-0 text-xs"
            >
              <Plus className="h-3.5 w-3.5" />
              Add customer
            </button>
          </div>
        ) : (
          <>
            {/* Desktop Table (max 5 columns) */}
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
                    <th className="py-2.5 pr-3 font-medium">Customer</th>
                    <th className="py-2.5 px-3 font-medium">Phone &amp; City</th>
                    <th className="py-2.5 px-3 text-right font-medium">Dues / Wallet</th>
                    <th className="py-2.5 px-3 font-medium">Updated</th>
                    <th className="py-2.5 pl-3 text-right font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {pagination.pageItems.map((c) => {
                    const dues = getCustomerDues(c);
                    const wallet = getCustomerWallet(c);
                    return (
                      <tr
                        key={c._id}
                        className="border-b last:border-b-0 hover:bg-[var(--corbel-muted)]/50"
                        style={{ borderColor: 'var(--corbel-border)' }}
                      >
                        <td className="py-[var(--density-row-py)] pr-3">
                          <p className="font-medium">{c.name}</p>
                          {c.company_name && (
                            <p className="text-xs" style={{ color: 'var(--corbel-muted-fg)' }}>
                              {c.company_name}
                            </p>
                          )}
                        </td>
                        <td className="py-[var(--density-row-py)] px-3">
                          <p className="tabular-nums">{c.phone || '—'}</p>
                          <p className="text-xs" style={{ color: 'var(--corbel-muted-fg)' }}>
                            {c.city || 'Pakistan'}
                          </p>
                        </td>
                        <td className="py-[var(--density-row-py)] px-3 text-right tabular-nums">
                          {dues > 0 ? (
                            <span className="font-semibold" style={{ color: 'var(--corbel-warning)' }}>
                              Due {formatPKR(dues)}
                            </span>
                          ) : wallet > 0 ? (
                            <span className="font-semibold" style={{ color: 'var(--corbel-success)' }}>
                              Credit {formatPKR(wallet)}
                            </span>
                          ) : (
                            <span style={{ color: 'var(--corbel-muted-fg)' }}>Settled</span>
                          )}
                        </td>
                        <td
                          className="py-[var(--density-row-py)] px-3 text-xs tabular-nums"
                          style={{ color: 'var(--corbel-muted-fg)' }}
                        >
                          {formatPKTDate(c.updated_date || c.created_date)}
                        </td>
                        <td className="py-[var(--density-row-py)] pl-3">
                          <div className="flex items-center justify-end gap-1">
                            <button
                              type="button"
                              onClick={() => void openSummaryDrawer(c)}
                              title="Customer summary"
                              aria-label={`View summary for ${c.name}`}
                              className="corbel-btn-secondary h-8 min-h-0 px-2 text-xs"
                            >
                              <Eye className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => openTxnModal(c)}
                              title="Record payment or wallet entry"
                              aria-label={`Payment for ${c.name}`}
                              className="corbel-btn-secondary h-8 min-h-0 px-2.5 text-xs"
                            >
                              <Wallet className="h-3.5 w-3.5" />
                              Pay
                            </button>
                            <button
                              type="button"
                              onClick={() => openEditModal(c)}
                              title="Edit customer"
                              aria-label={`Edit ${c.name}`}
                              className="corbel-btn-secondary h-8 min-h-0 px-2 text-xs"
                            >
                              <Edit3 className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setDeleteTarget(c)}
                              title="Delete customer"
                              aria-label={`Delete ${c.name}`}
                              className="corbel-btn-secondary h-8 min-h-0 px-2 text-xs"
                              style={{ color: 'var(--corbel-danger)' }}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile Stacked Cards (< 768px) */}
            <div className="flex flex-col gap-2.5 md:hidden">
              {pagination.pageItems.map((c) => {
                const dues = getCustomerDues(c);
                const wallet = getCustomerWallet(c);
                return (
                  <div
                    key={c._id}
                    data-list-item
                    className="flex flex-col gap-2.5 rounded-xl border p-3"
                    style={{
                      borderColor: 'var(--corbel-border)',
                      backgroundColor: 'var(--corbel-card-elevated)',
                    }}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold">{c.name}</p>
                        <p className="text-xs tabular-nums" style={{ color: 'var(--corbel-muted-fg)' }}>
                          {c.phone || 'No phone'} · {c.city || 'Pakistan'}
                        </p>
                      </div>
                      <span
                        className="shrink-0 text-xs font-semibold tabular-nums"
                        style={{
                          color:
                            dues > 0
                              ? 'var(--corbel-warning)'
                              : wallet > 0
                                ? 'var(--corbel-success)'
                                : 'var(--corbel-muted-fg)',
                        }}
                      >
                        {dues > 0 ? `Due ${formatPKR(dues)}` : wallet > 0 ? `Credit ${formatPKR(wallet)}` : 'Settled'}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 pt-1">
                      <button
                        type="button"
                        onClick={() => void openSummaryDrawer(c)}
                        className="corbel-btn-secondary h-8 min-h-0 flex-1 px-2 text-xs"
                      >
                        <Eye className="h-3.5 w-3.5" />
                        Summary
                      </button>
                      <button
                        type="button"
                        onClick={() => openTxnModal(c)}
                        className="corbel-btn-secondary h-8 min-h-0 flex-1 px-2 text-xs"
                      >
                        <Wallet className="h-3.5 w-3.5" />
                        Pay
                      </button>
                      <button
                        type="button"
                        onClick={() => openEditModal(c)}
                        aria-label={`Edit ${c.name}`}
                        className="corbel-btn-secondary h-8 min-h-0 px-2.5 text-xs"
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeleteTarget(c)}
                        aria-label={`Delete ${c.name}`}
                        className="corbel-btn-secondary h-8 min-h-0 px-2.5 text-xs"
                        style={{ color: 'var(--corbel-danger)' }}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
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

      {/* Create / Edit Customer Dialog */}
      <dialog
        ref={formDialogRef}
        aria-labelledby={formTitleId}
        {...({ closedby: savingForm ? 'none' : 'any' } as Record<string, string>)}
        onClose={() => {
          if (formOpen && !savingForm) setFormOpen(false);
        }}
        onPointerDown={(e) => {
          formBackdropPress.current = isDialogBackdropPress(formDialogRef.current, e);
        }}
        onPointerUp={(e) => {
          if (
            !savingForm &&
            formBackdropPress.current &&
            isDialogBackdropPress(formDialogRef.current, e)
          ) {
            setFormOpen(false);
          }
          formBackdropPress.current = false;
        }}
        className="m-auto"
      >
        <form onSubmit={handleSaveCustomer} noValidate className="flex flex-col gap-4 p-5 sm:p-6">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 id={formTitleId} className="text-base font-semibold tracking-tight">
                {editingCustomer ? 'Edit customer' : 'Add customer'}
              </h2>
              <p className="mt-0.5 text-xs" style={{ color: 'var(--corbel-muted-fg)' }}>
                Pakistan apparel buyer profile &amp; khata settings
              </p>
            </div>
            <button
              type="button"
              onClick={() => setFormOpen(false)}
              disabled={savingForm}
              aria-label="Close modal"
              className="flex h-8 w-8 items-center justify-center rounded-lg hover:bg-[var(--corbel-muted)]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="corbel-field flex flex-col gap-1 sm:col-span-2">
              <label htmlFor="cust-name" className="text-xs font-medium">
                Full name *
              </label>
              <input
                id="cust-name"
                type="text"
                required
                minLength={2}
                maxLength={100}
                value={name}
                aria-invalid={Boolean(showCustErr('name'))}
                onChange={(e) => {
                  setName(e.target.value);
                  setCustTouched((prev) => ({ ...prev, name: true }));
                }}
                onBlur={() => setCustTouched((prev) => ({ ...prev, name: true }))}
                placeholder="e.g. Hamza Tariq"
                className="corbel-input"
              />
              {showCustErr('name') && (
                <span className="text-[11px]" style={{ color: 'var(--corbel-danger)' }}>
                  {showCustErr('name')}
                </span>
              )}
            </div>

            <div className="corbel-field flex flex-col gap-1">
              <label htmlFor="cust-phone" className="text-xs font-medium">
                Mobile (+92 / 03XX) (optional)
              </label>
              <input
                id="cust-phone"
                type="tel"
                value={phone}
                aria-invalid={Boolean(showCustErr('phone'))}
                onChange={(e) => {
                  setPhone(sanitizePakistanPhoneInput(e.target.value));
                  setCustTouched((prev) => ({ ...prev, phone: true }));
                }}
                onBlur={() => setCustTouched((prev) => ({ ...prev, phone: true }))}
                placeholder="0300-1234567"
                className="corbel-input tabular-nums"
              />
              {showCustErr('phone') && (
                <span className="text-[11px]" style={{ color: 'var(--corbel-danger)' }}>
                  {showCustErr('phone')}
                </span>
              )}
            </div>

            <div className="corbel-field flex flex-col gap-1">
              <label htmlFor="cust-email" className="text-xs font-medium">
                Email (optional)
              </label>
              <input
                id="cust-email"
                type="email"
                value={email}
                aria-invalid={Boolean(showCustErr('email'))}
                onChange={(e) => {
                  setEmail(e.target.value);
                  setCustTouched((prev) => ({ ...prev, email: true }));
                }}
                onBlur={() => setCustTouched((prev) => ({ ...prev, email: true }))}
                placeholder="buyer@example.pk"
                className="corbel-input"
              />
              {showCustErr('email') && (
                <span className="text-[11px]" style={{ color: 'var(--corbel-danger)' }}>
                  {showCustErr('email')}
                </span>
              )}
            </div>

            <div className="flex items-center gap-2 pt-1 sm:col-span-2">
              <input
                id="cust-partial"
                type="checkbox"
                checked={partialBalance}
                onChange={(e) => setPartialBalance(e.target.checked)}
                className="h-4 w-4 rounded"
              />
              <label htmlFor="cust-partial" className="text-xs font-medium">
                Allow credit / partial khata payments
              </label>
            </div>

            <div
              className="grid grid-cols-1 gap-3 border-t pt-3 sm:col-span-2 sm:grid-cols-2"
              style={{ borderColor: 'var(--corbel-border)' }}
            >
              <p
                className="text-[11px] font-semibold uppercase tracking-wide sm:col-span-2"
                style={{ color: 'var(--corbel-muted-fg)' }}
              >
                Optional details
              </p>

              <div className="corbel-field flex flex-col gap-1">
                <label htmlFor="cust-city" className="text-xs font-medium">
                  City (optional)
                </label>
                <input
                  id="cust-city"
                  type="text"
                  value={city}
                  onChange={(e) => setCity(e.target.value)}
                  placeholder="Lahore / Karachi"
                  className="corbel-input"
                />
              </div>

              <div className="corbel-field flex flex-col gap-1">
                <label htmlFor="cust-company" className="text-xs font-medium">
                  Boutique / Shop name (optional)
                </label>
                <input
                  id="cust-company"
                  type="text"
                  value={companyName}
                  onChange={(e) => setCompanyName(e.target.value)}
                  placeholder="Wholesale buyer"
                  className="corbel-input"
                />
              </div>

              {!editingCustomer && (
                <div className="corbel-field flex flex-col gap-1">
                  <label htmlFor="cust-balance" className="text-xs font-medium">
                    Opening wallet (PKR) (optional)
                  </label>
                  <input
                    id="cust-balance"
                    type="number"
                    min={0}
                    step="1"
                    value={openingBalance}
                    aria-invalid={Boolean(showCustErr('openingBalance'))}
                    onChange={(e) => {
                      setOpeningBalance(e.target.value);
                      setCustTouched((prev) => ({ ...prev, openingBalance: true }));
                    }}
                    className="corbel-input tabular-nums"
                  />
                  {showCustErr('openingBalance') && (
                    <span className="text-[11px]" style={{ color: 'var(--corbel-danger)' }}>
                      {showCustErr('openingBalance')}
                    </span>
                  )}
                </div>
              )}

              <div className="corbel-field flex flex-col gap-1 sm:col-span-2">
                <label htmlFor="cust-address" className="text-xs font-medium">
                  Street address (optional)
                </label>
                <input
                  id="cust-address"
                  type="text"
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  placeholder="Gulberg III, Lahore"
                  className="corbel-input"
                />
              </div>

              <div className="corbel-field flex flex-col gap-1 sm:col-span-2">
                <label htmlFor="cust-notes" className="text-xs font-medium">
                  Notes / size preferences (optional)
                </label>
                <textarea
                  id="cust-notes"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Preferred sizes, tailoring notes..."
                  className="corbel-input"
                />
              </div>
            </div>
          </div>

          <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
            <button
              type="button"
              disabled={savingForm}
              onClick={() => setFormOpen(false)}
              className="corbel-btn-secondary w-full sm:w-auto"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={savingForm}
              className="corbel-btn-primary w-full sm:w-auto"
            >
              {savingForm ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Saving...
                </>
              ) : editingCustomer ? (
                'Save changes'
              ) : (
                'Add customer'
              )}
            </button>
          </div>
        </form>
      </dialog>

      {/* Dues / Wallet Payment Dialog */}
      <dialog
        ref={txnDialogRef}
        aria-labelledby={txnTitleId}
        {...({ closedby: savingTxn ? 'none' : 'any' } as Record<string, string>)}
        onClose={() => {
          if (txnOpen && !savingTxn) setTxnOpen(false);
        }}
        onPointerDown={(e) => {
          txnBackdropPress.current = isDialogBackdropPress(txnDialogRef.current, e);
        }}
        onPointerUp={(e) => {
          if (
            !savingTxn &&
            txnBackdropPress.current &&
            isDialogBackdropPress(txnDialogRef.current, e)
          ) {
            setTxnOpen(false);
          }
          txnBackdropPress.current = false;
        }}
        className="m-auto"
      >
        <form onSubmit={handleSaveTxn} noValidate className="flex flex-col gap-4 p-5 sm:p-6">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 id={txnTitleId} className="text-base font-semibold tracking-tight">
                Customer dues &amp; wallet
              </h2>
              <p className="mt-0.5 text-xs" style={{ color: 'var(--corbel-muted-fg)' }}>
                {txnCustomer?.name} · Current dues {formatPKR(txnCustomer ? getCustomerDues(txnCustomer) : 0)}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setTxnOpen(false)}
              disabled={savingTxn}
              aria-label="Close modal"
              className="flex h-8 w-8 items-center justify-center rounded-lg hover:bg-[var(--corbel-muted)]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="corbel-field flex flex-col gap-1">
              <label htmlFor="txn-type" className="text-xs font-medium">
                Entry type *
              </label>
              <select
                id="txn-type"
                value={txnType}
                onChange={(e) => setTxnType(e.target.value as 'in' | 'out')}
                className="corbel-input"
              >
                <option value="in">Receive payment / Deposit</option>
                <option value="out">Deduct / Refund out</option>
              </select>
            </div>

            <div className="corbel-field flex flex-col gap-1">
              <label htmlFor="txn-method" className="text-xs font-medium">
                Payment method *
              </label>
              <select
                id="txn-method"
                value={txnMethod}
                onChange={(e) => setTxnMethod(e.target.value as PakistanPaymentMethod)}
                className="corbel-input"
              >
                {PAKISTAN_PAYMENT_METHODS.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </div>

            <div className="corbel-field flex flex-col gap-1 sm:col-span-2">
              <label htmlFor="txn-amount" className="text-xs font-medium">
                Amount (PKR) *
              </label>
              <input
                id="txn-amount"
                type="number"
                required
                min={1}
                step="any"
                value={txnAmount}
                aria-invalid={Boolean(showTxnErr('amount'))}
                onChange={(e) => {
                  setTxnAmount(e.target.value);
                  setTxnTouched((prev) => ({ ...prev, amount: true }));
                }}
                onBlur={() => setTxnTouched((prev) => ({ ...prev, amount: true }))}
                placeholder="e.g. 2500"
                className="corbel-input tabular-nums"
              />
              {showTxnErr('amount') && (
                <span className="text-[11px]" style={{ color: 'var(--corbel-danger)' }}>
                  {showTxnErr('amount')}
                </span>
              )}
            </div>

            <div className="corbel-field flex flex-col gap-1 border-t pt-3 sm:col-span-2" style={{ borderColor: 'var(--corbel-border)' }}>
              <label htmlFor="txn-note" className="text-xs font-medium">
                Reference / note (optional)
              </label>
              <input
                id="txn-note"
                type="text"
                value={txnNote}
                onChange={(e) => setTxnNote(e.target.value)}
                placeholder="e.g. JazzCash TID or khata settlement"
                className="corbel-input"
              />
            </div>
          </div>

          <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
            <button
              type="button"
              disabled={savingTxn}
              onClick={() => setTxnOpen(false)}
              className="corbel-btn-secondary w-full sm:w-auto"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={savingTxn}
              className="corbel-btn-primary w-full sm:w-auto"
            >
              {savingTxn ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Posting...
                </>
              ) : (
                'Post transaction'
              )}
            </button>
          </div>
        </form>
      </dialog>

      {/* Customer Summary Drawer Dialog */}
      <dialog
        ref={summaryDialogRef}
        aria-labelledby={summaryTitleId}
        {...({ closedby: 'any' } as Record<string, string>)}
        onClose={() => {
          if (summaryOpen) setSummaryOpen(false);
        }}
        onPointerDown={(e) => {
          summaryBackdropPress.current = isDialogBackdropPress(summaryDialogRef.current, e);
        }}
        onPointerUp={(e) => {
          if (
            summaryBackdropPress.current &&
            isDialogBackdropPress(summaryDialogRef.current, e)
          ) {
            setSummaryOpen(false);
          }
          summaryBackdropPress.current = false;
        }}
        className="my-0 ml-auto mr-0 h-full max-h-svh w-full max-w-md rounded-none sm:rounded-l-2xl"
      >
        <div className="flex h-full flex-col gap-4 overflow-y-auto p-5 sm:p-6">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h2 id={summaryTitleId} className="truncate text-base font-semibold tracking-tight">
                {summaryCustomer?.name || 'Customer summary'}
              </h2>
              <p className="mt-0.5 text-xs tabular-nums" style={{ color: 'var(--corbel-muted-fg)' }}>
                {summaryCustomer?.phone || 'No phone'} · {summaryCustomer?.city || 'Pakistan'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setSummaryOpen(false)}
              aria-label="Close summary drawer"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg hover:bg-[var(--corbel-muted)]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {summaryLoading ? (
            <div className="flex items-center justify-center gap-2 py-12 text-xs" style={{ color: 'var(--corbel-muted-fg)' }}>
              <Loader2 className="h-4 w-4 animate-spin" />
              Loading customer ledger...
            </div>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-2.5">
                <div className="corbel-kpi p-3">
                  <span className="text-[11px]" style={{ color: 'var(--corbel-muted-fg)' }}>
                    Total orders
                  </span>
                  <span className="text-lg font-semibold tabular-nums">
                    {summaryData?.totalOrders ?? summaryData?.total_orders ?? 0}
                  </span>
                </div>
                <div className="corbel-kpi p-3">
                  <span className="text-[11px]" style={{ color: 'var(--corbel-muted-fg)' }}>
                    Total spent
                  </span>
                  <span className="text-lg font-semibold tabular-nums">
                    {formatPKR(summaryData?.totalSpent ?? summaryData?.total_spent ?? 0)}
                  </span>
                </div>
                <div className="corbel-kpi p-3">
                  <span className="text-[11px]" style={{ color: 'var(--corbel-muted-fg)' }}>
                    Pending dues
                  </span>
                  <span
                    className="text-lg font-semibold tabular-nums"
                    style={{ color: 'var(--corbel-warning)' }}
                  >
                    {formatPKR(
                      summaryData?.pendingAmount ??
                        summaryData?.pending_amount ??
                        (summaryCustomer ? getCustomerDues(summaryCustomer) : 0)
                    )}
                  </span>
                </div>
                <div className="corbel-kpi p-3">
                  <span className="text-[11px]" style={{ color: 'var(--corbel-muted-fg)' }}>
                    Wallet balance
                  </span>
                  <span
                    className="text-lg font-semibold tabular-nums"
                    style={{ color: 'var(--corbel-success)' }}
                  >
                    {formatPKR(
                      summaryData?.walletBalance ??
                        summaryData?.wallet_balance ??
                        (summaryCustomer ? getCustomerWallet(summaryCustomer) : 0)
                    )}
                  </span>
                </div>
              </div>

              {summaryCustomer?.address && (
                <div
                  className="rounded-xl border p-3 text-xs"
                  style={{
                    borderColor: 'var(--corbel-border)',
                    backgroundColor: 'var(--corbel-card-elevated)',
                  }}
                >
                  <p className="font-medium">Address</p>
                  <p className="mt-1" style={{ color: 'var(--corbel-muted-fg)' }}>
                    {summaryCustomer.address}
                  </p>
                </div>
              )}

              <div className="flex flex-col gap-2">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-semibold uppercase tracking-wider" style={{ color: 'var(--corbel-muted-fg)' }}>
                    Recent wallet / dues entries
                  </h3>
                  {summaryCustomer && (
                    <button
                      type="button"
                      onClick={() => openTxnModal(summaryCustomer)}
                      className="corbel-btn-secondary h-7 min-h-0 px-2.5 text-xs"
                    >
                      New entry
                    </button>
                  )}
                </div>

                {summaryTxns.length === 0 ? (
                  <p className="py-4 text-xs" style={{ color: 'var(--corbel-muted-fg)' }}>
                    No ledger transactions recorded yet.
                  </p>
                ) : (
                  <ul className="flex flex-col gap-1.5">
                    {summaryTxns.map((txn, idx) => (
                      <li
                        key={txn._id || idx}
                        data-list-item
                        className="flex items-center justify-between gap-2 rounded-xl border p-2.5 text-xs"
                        style={{
                          borderColor: 'var(--corbel-border)',
                          backgroundColor: 'var(--corbel-card-elevated)',
                        }}
                      >
                        <div className="min-w-0">
                          <p className="truncate font-medium">{txn.description || 'Ledger entry'}</p>
                          <p className="text-[11px] tabular-nums" style={{ color: 'var(--corbel-muted-fg)' }}>
                            {formatPKTDate(txn.date || txn.updated_date)}
                          </p>
                        </div>
                        <span
                          className="shrink-0 font-semibold tabular-nums"
                          style={{
                            color: txn.type === 'in' ? 'var(--corbel-success)' : 'var(--corbel-danger)',
                          }}
                        >
                          {txn.type === 'in' ? '+' : '-'}
                          {formatPKR(txn.amount)}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </>
          )}
        </div>
      </dialog>

      {/* Confirm Delete */}
      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete customer?"
        description={`Remove "${deleteTarget?.name || ''}" from your customer directory? Existing invoices remain in sales history.`}
        confirmLabel="Delete customer"
        variant="danger"
        busy={deleting}
        onConfirm={handleConfirmDelete}
        onCancel={() => {
          if (!deleting) setDeleteTarget(null);
        }}
      />
    </div>
  );
}

export default CustomersPage;
