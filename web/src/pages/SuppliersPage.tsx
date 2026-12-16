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
  Building2,
  Edit3,
  Eye,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  Truck,
  Wallet,
  X,
} from 'lucide-react';
import type { ModulePageProps } from '@/App';
import { api, ApiError, formatPKR, formatPKTDate } from '@/lib/api';
import { useRealtimeRefresh } from '@/lib/useRealtimeRefresh';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { DataPagination, usePagination } from '@/components/DataPagination';
import {
  hasValidationErrors,
  sanitizePakistanPhoneInput,
  validateEmail,
  validateNonNegativeNumber,
  validatePakistanPhone,
  validateRequiredText,
} from '@/lib/validation';

interface SupplierRecord {
  _id: string;
  name: string;
  company_name?: string;
  phone?: string;
  alternatePhone?: string;
  email?: string;
  address?: string;
  city?: string;
  country?: string;
  balance?: number;
  credit_limit?: number;
  payment_terms?: string;
  notes?: string;
  created_date?: string;
  updated_date?: string;
}

const PAYMENT_TERM_OPTIONS = [
  { value: 'immediate', label: 'Cash on Delivery (Immediate)' },
  { value: 'net_7', label: 'Net 7 Days' },
  { value: 'net_15', label: 'Net 15 Days' },
  { value: 'net_30', label: 'Net 30 Days' },
  { value: 'net_45', label: 'Net 45 Days' },
  { value: 'net_60', label: 'Net 60 Days' },
];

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

function formatPaymentTerms(term?: string): string {
  const found = PAYMENT_TERM_OPTIONS.find((t) => t.value === term);
  return found ? found.label : term || 'Immediate';
}

export function SuppliersPage({ branchId, onNavigate, onToast }: ModulePageProps) {
  const [suppliers, setSuppliers] = useState<SupplierRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [searchInput, setSearchInput] = useState('');
  const [searchTerm, setSearchTerm] = useState('');

  // Create / Edit modal state
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<SupplierRecord | null>(null);
  const [saving, setSaving] = useState(false);

  const [name, setName] = useState('');
  const [companyName, setCompanyName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [city, setCity] = useState('Faisalabad');
  const [address, setAddress] = useState('');
  const [paymentTerms, setPaymentTerms] = useState('net_15');
  const [creditLimit, setCreditLimit] = useState('0');
  const [balance, setBalance] = useState('0');
  const [notes, setNotes] = useState('');

  // View modal
  const [viewing, setViewing] = useState<SupplierRecord | null>(null);

  // Delete Confirm
  const [deleteTarget, setDeleteTarget] = useState<SupplierRecord | null>(null);
  const [deleting, setDeleting] = useState(false);

  const formDialogRef = useRef<HTMLDialogElement | null>(null);
  const viewDialogRef = useRef<HTMLDialogElement | null>(null);
  const formBackdropPress = useRef(false);
  const viewBackdropPress = useRef(false);
  const formTitleId = useId();
  const viewTitleId = useId();

  const loadSuppliers = useCallback(
    async (queryText = searchTerm) => {
      setLoading(true);
      setError(null);
      try {
        const res = await api.get<Record<string, unknown>>('/suppliers', {
          page: 1,
          limit: 100,
          search: queryText || undefined,
        });
        const data = res.data || {};
        const list = Array.isArray(data.list)
          ? (data.list as SupplierRecord[])
          : Array.isArray(data)
            ? (data as unknown as SupplierRecord[])
            : [];
        setSuppliers(list);
      } catch (err) {
        setError(err instanceof ApiError ? err.message : 'Unable to load suppliers.');
      } finally {
        setLoading(false);
      }
    },
    [branchId, searchTerm]
  );

  useEffect(() => {
    void loadSuppliers(searchTerm);
  }, [loadSuppliers, searchTerm]);

  useRealtimeRefresh(() => loadSuppliers(searchTerm));

  useEffect(() => {
    const dialog = formDialogRef.current;
    if (!dialog) return;
    if (formOpen && !dialog.open) dialog.showModal();
    else if (!formOpen && dialog.open) dialog.close();
  }, [formOpen]);

  useEffect(() => {
    const dialog = viewDialogRef.current;
    if (!dialog) return;
    if (viewing && !dialog.open) dialog.showModal();
    else if (!viewing && dialog.open) dialog.close();
  }, [viewing]);

  const filteredSuppliers = useMemo(() => {
    const q = searchInput.trim().toLowerCase();
    if (!q) return suppliers;
    return suppliers.filter((s) =>
      [s.name, s.company_name, s.phone, s.email, s.city]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
        .includes(q)
    );
  }, [suppliers, searchInput]);

  const pagination = usePagination(filteredSuppliers, 5);

  const stats = useMemo(() => {
    const totalPayable = suppliers.reduce((sum, s) => sum + (Number(s.balance) || 0), 0);
    const totalCreditLimit = suppliers.reduce((sum, s) => sum + (Number(s.credit_limit) || 0), 0);
    const creditTermsCount = suppliers.filter(
      (s) => s.payment_terms && s.payment_terms !== 'immediate'
    ).length;
    return {
      count: suppliers.length,
      totalPayable,
      totalCreditLimit,
      creditTermsCount,
    };
  }, [suppliers]);

  const handleSearchKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      setSearchTerm(searchInput.trim());
    }
  };

  const [supTouched, setSupTouched] = useState<Record<string, boolean>>({});
  const [supSubmitted, setSupSubmitted] = useState(false);

  const supErrors = useMemo(
    () => ({
      name: validateRequiredText(name, 'Supplier name', 2),
      phone: validatePakistanPhone(phone, false),
      email: validateEmail(email, false),
      creditLimit: validateNonNegativeNumber(creditLimit, 'Credit limit (PKR)', false),
    }),
    [name, phone, email, creditLimit]
  );

  const showSupErr = (field: keyof typeof supErrors) =>
    supSubmitted || supTouched[field] ? supErrors[field] : null;

  const openCreateModal = () => {
    setEditing(null);
    setName('');
    setCompanyName('');
    setPhone('');
    setEmail('');
    setCity('Faisalabad');
    setAddress('');
    setPaymentTerms('net_15');
    setCreditLimit('0');
    setBalance('0');
    setNotes('');
    setSupTouched({});
    setSupSubmitted(false);
    setFormOpen(true);
  };

  const openEditModal = (s: SupplierRecord) => {
    setEditing(s);
    setName(s.name || '');
    setCompanyName(s.company_name || '');
    setPhone(s.phone || '');
    setEmail(s.email || '');
    setCity(s.city || 'Faisalabad');
    setAddress(s.address || '');
    setPaymentTerms(s.payment_terms || 'immediate');
    setCreditLimit(String(s.credit_limit ?? 0));
    setBalance(String(s.balance ?? 0));
    setNotes(s.notes || '');
    setSupTouched({});
    setSupSubmitted(false);
    setFormOpen(true);
  };

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    setSupSubmitted(true);
    if (hasValidationErrors(supErrors)) return;
    const trimmedName = name.trim();

    setSaving(true);
    try {
      const payload = {
        name: trimmedName,
        company_name: companyName.trim(),
        phone: normalizePhoneForApi(phone) || undefined,
        email: email.trim() || undefined,
        city: city.trim() || 'Faisalabad',
        country: 'Pakistan',
        address: address.trim(),
        payment_terms: paymentTerms,
        credit_limit: Math.max(0, Number(creditLimit) || 0),
        balance: Number(balance) || 0,
        notes: notes.trim(),
      };

      if (!editing) {
        await api.post('/suppliers', payload);
        onToast?.('Supplier added', `${trimmedName} added to supplier list.`, 'success');
      } else {
        await api.put(`/suppliers/${editing._id}`, payload);
        onToast?.('Supplier updated', `${trimmedName} details saved.`, 'success');
      }

      setFormOpen(false);
      await loadSuppliers();
    } catch (err) {
      onToast?.(
        editing ? 'Update failed' : 'Could not add supplier',
        err instanceof ApiError ? err.message : 'Check supplier details and try again.',
        'danger'
      );
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await api.delete('/suppliers/delete', {
        ids: [deleteTarget._id],
        data: [deleteTarget._id],
      });
      onToast?.('Supplier deleted', `${deleteTarget.name} removed.`, 'success');
      setDeleteTarget(null);
      await loadSuppliers();
    } catch (err) {
      onToast?.(
        'Delete failed',
        err instanceof ApiError ? err.message : 'Unable to delete supplier.',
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
          <h1 className="text-lg font-semibold tracking-tight sm:text-xl">Suppliers</h1>
          <p className="text-xs sm:text-sm" style={{ color: 'var(--corbel-muted-fg)' }}>
            Manage fabric suppliers and balances.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void loadSuppliers()}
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
            Add supplier
          </button>
        </div>
      </div>

      {/* KPI Tiles */}
      <section aria-label="Supplier summary" className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
        <button
          type="button"
          onClick={() => {
            setSearchInput('');
            setSearchTerm('');
            pagination.setPage(1);
          }}
          className="corbel-kpi cursor-pointer py-2.5 px-3.5 text-left transition-colors hover:border-[var(--corbel-primary)]"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium" style={{ color: 'var(--corbel-muted-fg)' }}>
              Active suppliers
            </span>
            <Truck className="h-3.5 w-3.5" style={{ color: 'var(--corbel-muted-fg)' }} />
          </div>
          <p className="text-xl font-semibold tracking-tight tabular-nums">{stats.count}</p>
        </button>

        <button
          type="button"
          onClick={() => onNavigate?.('purchases')}
          className="corbel-kpi cursor-pointer py-2.5 px-3.5 text-left transition-colors hover:border-[var(--corbel-primary)]"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium" style={{ color: 'var(--corbel-muted-fg)' }}>
              Payable balance
            </span>
            <Wallet className="h-3.5 w-3.5" style={{ color: 'var(--corbel-warning)' }} />
          </div>
          <p className="text-xl font-semibold tracking-tight tabular-nums">
            {formatPKR(stats.totalPayable)}
          </p>
        </button>

        <button
          type="button"
          onClick={() => onNavigate?.('purchases')}
          className="corbel-kpi cursor-pointer py-2.5 px-3.5 text-left transition-colors hover:border-[var(--corbel-primary)]"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium" style={{ color: 'var(--corbel-muted-fg)' }}>
              Credit limit
            </span>
            <Building2 className="h-3.5 w-3.5" style={{ color: 'var(--corbel-muted-fg)' }} />
          </div>
          <p className="text-xl font-semibold tracking-tight tabular-nums">
            {formatPKR(stats.totalCreditLimit)}
          </p>
        </button>
      </section>

      {/* Main List Pane */}
      <section className="corbel-pane flex flex-col gap-3">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative w-full sm:max-w-sm">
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
              placeholder="Search supplier, mill, 03XX phone, city..."
              aria-label="Search suppliers"
              className="corbel-input pl-9"
            />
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
              onClick={() => void loadSuppliers()}
              className="corbel-btn-secondary h-8 min-h-0 px-2.5 text-xs"
            >
              Retry
            </button>
          </div>
        )}

        {loading && suppliers.length === 0 ? (
          <div className="flex items-center justify-center gap-2 py-12 text-sm" style={{ color: 'var(--corbel-muted-fg)' }}>
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            Loading suppliers...
          </div>
        ) : filteredSuppliers.length === 0 ? (
          <div
            className="flex flex-col items-center justify-center rounded-xl border border-dashed px-4 py-10 text-center"
            style={{ borderColor: 'var(--corbel-border)' }}
          >
            <p className="text-sm font-medium">No suppliers found</p>
            <p className="mt-1 text-xs" style={{ color: 'var(--corbel-muted-fg)' }}>
              Add your Faisalabad, Lahore, or Karachi textile mills and garment vendors.
            </p>
            <button
              type="button"
              onClick={openCreateModal}
              className="corbel-btn-secondary mt-3 h-8 min-h-0 text-xs"
            >
              <Plus className="h-3.5 w-3.5" />
              Add supplier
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
                    <th className="py-2.5 pr-3 font-medium">Supplier / Mill</th>
                    <th className="py-2.5 px-3 font-medium">Phone &amp; City</th>
                    <th className="py-2.5 px-3 font-medium">Terms</th>
                    <th className="py-2.5 px-3 text-right font-medium">Balance</th>
                    <th className="py-2.5 pl-3 text-right font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {pagination.pageItems.map((s) => (
                    <tr
                      key={s._id}
                      className="border-b last:border-b-0 hover:bg-[var(--corbel-muted)]/50"
                      style={{ borderColor: 'var(--corbel-border)' }}
                    >
                      <td className="py-[var(--density-row-py)] pr-3">
                        <p className="font-medium">{s.name}</p>
                        {s.company_name && (
                          <p className="text-xs" style={{ color: 'var(--corbel-muted-fg)' }}>
                            {s.company_name}
                          </p>
                        )}
                      </td>
                      <td className="py-[var(--density-row-py)] px-3">
                        <p className="tabular-nums">{s.phone || '—'}</p>
                        <p className="text-xs" style={{ color: 'var(--corbel-muted-fg)' }}>
                          {s.city || 'Pakistan'}
                        </p>
                      </td>
                      <td className="py-[var(--density-row-py)] px-3 text-xs">
                        {formatPaymentTerms(s.payment_terms)}
                      </td>
                      <td className="py-[var(--density-row-py)] px-3 text-right font-medium tabular-nums">
                        {formatPKR(s.balance ?? 0)}
                      </td>
                      <td className="py-[var(--density-row-py)] pl-3">
                        <div className="flex items-center justify-end gap-1">
                          <button
                            type="button"
                            onClick={() => setViewing(s)}
                            aria-label={`View ${s.name}`}
                            className="corbel-btn-secondary h-8 min-h-0 px-2 text-xs"
                          >
                            <Eye className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => openEditModal(s)}
                            aria-label={`Edit ${s.name}`}
                            className="corbel-btn-secondary h-8 min-h-0 px-2 text-xs"
                          >
                            <Edit3 className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(s)}
                            aria-label={`Delete ${s.name}`}
                            className="corbel-btn-secondary h-8 min-h-0 px-2 text-xs"
                            style={{ color: 'var(--corbel-danger)' }}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Mobile Stacked Cards */}
            <div className="flex flex-col gap-2.5 md:hidden">
              {pagination.pageItems.map((s) => (
                <div
                  key={s._id}
                  data-list-item
                  className="flex flex-col gap-2 rounded-xl border p-3"
                  style={{
                    borderColor: 'var(--corbel-border)',
                    backgroundColor: 'var(--corbel-card-elevated)',
                  }}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold">{s.name}</p>
                      <p className="truncate text-xs" style={{ color: 'var(--corbel-muted-fg)' }}>
                        {s.company_name ? `${s.company_name} · ` : ''}
                        {s.city || 'Pakistan'}
                      </p>
                    </div>
                    <span className="shrink-0 text-xs font-semibold tabular-nums">
                      {formatPKR(s.balance ?? 0)}
                    </span>
                  </div>
                  <p className="text-xs tabular-nums" style={{ color: 'var(--corbel-muted-fg)' }}>
                    {s.phone || 'No phone'} · {formatPaymentTerms(s.payment_terms)}
                  </p>
                  <div className="flex items-center gap-1.5 pt-1">
                    <button
                      type="button"
                      onClick={() => setViewing(s)}
                      className="corbel-btn-secondary h-8 min-h-0 flex-1 px-2 text-xs"
                    >
                      <Eye className="h-3.5 w-3.5" />
                      View
                    </button>
                    <button
                      type="button"
                      onClick={() => openEditModal(s)}
                      className="corbel-btn-secondary h-8 min-h-0 flex-1 px-2 text-xs"
                    >
                      <Edit3 className="h-3.5 w-3.5" />
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeleteTarget(s)}
                      aria-label={`Delete ${s.name}`}
                      className="corbel-btn-secondary h-8 min-h-0 px-2.5 text-xs"
                      style={{ color: 'var(--corbel-danger)' }}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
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

      {/* Create / Edit Supplier Dialog */}
      <dialog
        ref={formDialogRef}
        aria-labelledby={formTitleId}
        {...({ closedby: saving ? 'none' : 'any' } as Record<string, string>)}
        onClose={() => {
          if (formOpen && !saving) setFormOpen(false);
        }}
        onPointerDown={(e) => {
          formBackdropPress.current = isDialogBackdropPress(formDialogRef.current, e);
        }}
        onPointerUp={(e) => {
          if (
            !saving &&
            formBackdropPress.current &&
            isDialogBackdropPress(formDialogRef.current, e)
          ) {
            setFormOpen(false);
          }
          formBackdropPress.current = false;
        }}
        className="m-auto"
      >
        <form onSubmit={handleSave} noValidate className="flex flex-col gap-4 p-5 sm:p-6">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 id={formTitleId} className="text-base font-semibold tracking-tight">
                {editing ? 'Edit supplier' : 'Add supplier'}
              </h2>
              <p className="mt-0.5 text-xs" style={{ color: 'var(--corbel-muted-fg)' }}>
                Apparel vendor / textile mill details in PKR
              </p>
            </div>
            <button
              type="button"
              onClick={() => setFormOpen(false)}
              disabled={saving}
              aria-label="Close modal"
              className="flex h-8 w-8 items-center justify-center rounded-lg hover:bg-[var(--corbel-muted)]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="corbel-field flex flex-col gap-1 sm:col-span-2">
              <label htmlFor="sup-name" className="text-xs font-medium">
                Contact / Supplier name *
              </label>
              <input
                id="sup-name"
                type="text"
                required
                value={name}
                aria-invalid={Boolean(showSupErr('name'))}
                onChange={(e) => {
                  setName(e.target.value);
                  setSupTouched((prev) => ({ ...prev, name: true }));
                }}
                onBlur={() => setSupTouched((prev) => ({ ...prev, name: true }))}
                placeholder="e.g. Bilal Fabrics"
                className="corbel-input"
              />
              {showSupErr('name') && (
                <span className="text-[11px]" style={{ color: 'var(--corbel-danger)' }}>
                  {showSupErr('name')}
                </span>
              )}
            </div>

            <div className="corbel-field flex flex-col gap-1">
              <label htmlFor="sup-phone" className="text-xs font-medium">
                Mobile (+92 / 03XX) (optional)
              </label>
              <input
                id="sup-phone"
                type="tel"
                value={phone}
                aria-invalid={Boolean(showSupErr('phone'))}
                onChange={(e) => {
                  setPhone(sanitizePakistanPhoneInput(e.target.value));
                  setSupTouched((prev) => ({ ...prev, phone: true }));
                }}
                onBlur={() => setSupTouched((prev) => ({ ...prev, phone: true }))}
                placeholder="0300-9876543"
                className="corbel-input tabular-nums"
              />
              {showSupErr('phone') && (
                <span className="text-[11px]" style={{ color: 'var(--corbel-danger)' }}>
                  {showSupErr('phone')}
                </span>
              )}
            </div>

            <div className="corbel-field flex flex-col gap-1">
              <label htmlFor="sup-email" className="text-xs font-medium">
                Email (optional)
              </label>
              <input
                id="sup-email"
                type="email"
                value={email}
                aria-invalid={Boolean(showSupErr('email'))}
                onChange={(e) => {
                  setEmail(e.target.value);
                  setSupTouched((prev) => ({ ...prev, email: true }));
                }}
                onBlur={() => setSupTouched((prev) => ({ ...prev, email: true }))}
                placeholder="orders@mill.pk"
                className="corbel-input"
              />
              {showSupErr('email') && (
                <span className="text-[11px]" style={{ color: 'var(--corbel-danger)' }}>
                  {showSupErr('email')}
                </span>
              )}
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
                <label htmlFor="sup-company" className="text-xs font-medium">
                  Mill / Company name (optional)
                </label>
                <input
                  id="sup-company"
                  type="text"
                  value={companyName}
                  onChange={(e) => setCompanyName(e.target.value)}
                  placeholder="e.g. Faisalabad Textile Mills"
                  className="corbel-input"
                />
              </div>

              <div className="corbel-field flex flex-col gap-1">
                <label htmlFor="sup-city" className="text-xs font-medium">
                  City (optional)
                </label>
                <input
                  id="sup-city"
                  type="text"
                  value={city}
                  onChange={(e) => setCity(e.target.value)}
                  placeholder="Faisalabad / Karachi / Lahore"
                  className="corbel-input"
                />
              </div>

              <div className="corbel-field flex flex-col gap-1">
                <label htmlFor="sup-terms" className="text-xs font-medium">
                  Payment terms (optional)
                </label>
                <select
                  id="sup-terms"
                  value={paymentTerms}
                  onChange={(e) => setPaymentTerms(e.target.value)}
                  className="corbel-input"
                >
                  {PAYMENT_TERM_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="corbel-field flex flex-col gap-1">
                <label htmlFor="sup-credit" className="text-xs font-medium">
                  Credit limit (PKR) (optional)
                </label>
                <input
                  id="sup-credit"
                  type="number"
                  min={0}
                  step="1"
                  value={creditLimit}
                  aria-invalid={Boolean(showSupErr('creditLimit'))}
                  onChange={(e) => {
                    setCreditLimit(e.target.value);
                    setSupTouched((prev) => ({ ...prev, creditLimit: true }));
                  }}
                  className="corbel-input tabular-nums"
                />
                {showSupErr('creditLimit') && (
                  <span className="text-[11px]" style={{ color: 'var(--corbel-danger)' }}>
                    {showSupErr('creditLimit')}
                  </span>
                )}
              </div>

              <div className="corbel-field flex flex-col gap-1">
                <label htmlFor="sup-balance" className="text-xs font-medium">
                  Opening balance (PKR) (optional)
                </label>
                <input
                  id="sup-balance"
                  type="number"
                  step="1"
                  value={balance}
                  onChange={(e) => setBalance(e.target.value)}
                  className="corbel-input tabular-nums"
                />
              </div>

              <div className="corbel-field flex flex-col gap-1 sm:col-span-2">
                <label htmlFor="sup-address" className="text-xs font-medium">
                  Address / Market (optional)
                </label>
                <input
                  id="sup-address"
                  type="text"
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  placeholder="Azam Cloth Market, Lahore"
                  className="corbel-input"
                />
              </div>

              <div className="corbel-field flex flex-col gap-1 sm:col-span-2">
                <label htmlFor="sup-notes" className="text-xs font-medium">
                  Notes (optional)
                </label>
                <textarea
                  id="sup-notes"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Fabric grades, minimum lot size, delivery schedule..."
                  className="corbel-input"
                />
              </div>
            </div>
          </div>

          <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
            <button
              type="button"
              disabled={saving}
              onClick={() => setFormOpen(false)}
              className="corbel-btn-secondary w-full sm:w-auto"
            >
              Cancel
            </button>
            <button type="submit" disabled={saving} className="corbel-btn-primary w-full sm:w-auto">
              {saving ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Saving...
                </>
              ) : editing ? (
                'Save changes'
              ) : (
                'Add supplier'
              )}
            </button>
          </div>
        </form>
      </dialog>

      {/* View Supplier Modal */}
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
                <h2 id={viewTitleId} className="text-base font-semibold">
                  {viewing.name}
                </h2>
                <p className="mt-0.5 text-xs" style={{ color: 'var(--corbel-muted-fg)' }}>
                  {viewing.company_name || 'Garments supplier'} · {viewing.city || 'Pakistan'}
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

            <dl className="grid grid-cols-2 gap-3 text-xs">
              <div>
                <dt style={{ color: 'var(--corbel-muted-fg)' }}>Phone</dt>
                <dd className="mt-0.5 font-medium tabular-nums">{viewing.phone || '—'}</dd>
              </div>
              <div>
                <dt style={{ color: 'var(--corbel-muted-fg)' }}>Email</dt>
                <dd className="mt-0.5 font-medium break-all">{viewing.email || '—'}</dd>
              </div>
              <div>
                <dt style={{ color: 'var(--corbel-muted-fg)' }}>Payable balance</dt>
                <dd className="mt-0.5 font-semibold tabular-nums">{formatPKR(viewing.balance ?? 0)}</dd>
              </div>
              <div>
                <dt style={{ color: 'var(--corbel-muted-fg)' }}>Credit limit</dt>
                <dd className="mt-0.5 font-medium tabular-nums">{formatPKR(viewing.credit_limit ?? 0)}</dd>
              </div>
              <div>
                <dt style={{ color: 'var(--corbel-muted-fg)' }}>Payment terms</dt>
                <dd className="mt-0.5 font-medium">{formatPaymentTerms(viewing.payment_terms)}</dd>
              </div>
              <div>
                <dt style={{ color: 'var(--corbel-muted-fg)' }}>Updated</dt>
                <dd className="mt-0.5 font-medium tabular-nums">
                  {formatPKTDate(viewing.updated_date || viewing.created_date)}
                </dd>
              </div>
              {viewing.address && (
                <div className="col-span-2">
                  <dt style={{ color: 'var(--corbel-muted-fg)' }}>Address</dt>
                  <dd className="mt-0.5 font-medium">{viewing.address}</dd>
                </div>
              )}
              {viewing.notes && (
                <div className="col-span-2">
                  <dt style={{ color: 'var(--corbel-muted-fg)' }}>Notes</dt>
                  <dd className="mt-0.5">{viewing.notes}</dd>
                </div>
              )}
            </dl>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  const s = viewing;
                  setViewing(null);
                  openEditModal(s);
                }}
                className="corbel-btn-secondary h-9 min-h-0 text-xs"
              >
                <Edit3 className="h-3.5 w-3.5" />
                Edit supplier
              </button>
              <button
                type="button"
                onClick={() => setViewing(null)}
                className="corbel-btn-primary h-9 min-h-0 text-xs"
              >
                Close
              </button>
            </div>
          </div>
        )}
      </dialog>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete supplier?"
        description={`Remove "${deleteTarget?.name || ''}" from your supplier list? Past purchase orders will stay intact.`}
        confirmLabel="Delete supplier"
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

export default SuppliersPage;
