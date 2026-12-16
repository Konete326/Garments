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
  Calendar,
  Edit3,
  Loader2,
  Plus,
  Receipt,
  RefreshCw,
  Search,
  Trash2,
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
  validatePositiveNumber,
  validateRequiredText,
} from '@/lib/validation';

interface ExpenseRecord {
  _id: string;
  description: string;
  amount: number;
  category?: string;
  payment_mode?: string;
  date?: string;
  created_date?: string;
  updated_date?: string;
  notes?: string;
}

interface ExpenseSummaryBucket {
  _id?: string;
  category?: string;
  total?: number;
  totalAmount?: number;
  count?: number;
}

const EXPENSE_CATEGORIES = [
  'Shop Rent',
  'Electricity & WAPDA',
  'Staff Salaries',
  'Packaging & Bags',
  'Tailoring & Alterations',
  'Transport & Freight',
  'Shop Maintenance',
  'Marketing & Signboards',
  'Tea & Hospitality',
  'Miscellaneous',
] as const;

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

function todayPKTInputValue(): string {
  const now = new Date();
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Karachi',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
  return parts;
}

export function ExpensesPage({ branchId, onNavigate, onToast }: ModulePageProps) {
  const [expenses, setExpenses] = useState<ExpenseRecord[]>([]);
  const [summaryBuckets, setSummaryBuckets] = useState<ExpenseSummaryBucket[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [searchInput, setSearchInput] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');

  // Create / Edit modal
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<ExpenseRecord | null>(null);
  const [saving, setSaving] = useState(false);

  const [description, setDescription] = useState('');
  const [amount, setAmount] = useState('');
  const [category, setCategory] = useState<string>(EXPENSE_CATEGORIES[0]);
  const [paymentMode, setPaymentMode] = useState<PakistanPaymentMethod>('Cash');
  const [date, setDate] = useState(todayPKTInputValue);
  const [notes, setNotes] = useState('');

  // Delete confirm
  const [deleteTarget, setDeleteTarget] = useState<ExpenseRecord | null>(null);
  const [deleting, setDeleting] = useState(false);

  const formDialogRef = useRef<HTMLDialogElement | null>(null);
  const formBackdropPress = useRef(false);
  const formTitleId = useId();

  const loadExpenses = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [listRes, sumRes] = await Promise.allSettled([
        api.get<Record<string, unknown>>('/expenses', { page: 1, limit: 100 }),
        api.get<unknown>('/expenses/summary'),
      ]);

      if (listRes.status === 'rejected') {
        throw listRes.reason;
      }

      const rawList = listRes.value.data || {};
      const rows = Array.isArray(rawList.list)
        ? (rawList.list as ExpenseRecord[])
        : Array.isArray(rawList.data)
          ? (rawList.data as ExpenseRecord[])
          : Array.isArray(rawList)
            ? (rawList as unknown as ExpenseRecord[])
            : [];
      setExpenses(rows);

      if (sumRes.status === 'fulfilled') {
        const sData = sumRes.value.data;
        if (Array.isArray(sData)) {
          setSummaryBuckets(sData as ExpenseSummaryBucket[]);
        } else if (sData && typeof sData === 'object') {
          const obj = sData as Record<string, unknown>;
          const arr = obj.summary || obj.categories || obj.byCategory;
          setSummaryBuckets(Array.isArray(arr) ? (arr as ExpenseSummaryBucket[]) : []);
        }
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load expenses.');
    } finally {
      setLoading(false);
    }
  }, [branchId]);

  useEffect(() => {
    void loadExpenses();
  }, [loadExpenses]);

  useRealtimeRefresh(loadExpenses);

  useEffect(() => {
    const dialog = formDialogRef.current;
    if (!dialog) return;
    if (formOpen && !dialog.open) dialog.showModal();
    else if (!formOpen && dialog.open) dialog.close();
  }, [formOpen]);

  const categoriesPresent = useMemo(() => {
    const set = new Set<string>(EXPENSE_CATEGORIES);
    for (const e of expenses) {
      if (e.category) set.add(e.category);
    }
    return Array.from(set);
  }, [expenses]);

  const filteredExpenses = useMemo(() => {
    const q = searchInput.trim().toLowerCase();
    return expenses.filter((e) => {
      if (categoryFilter !== 'all' && (e.category || 'Miscellaneous') !== categoryFilter) {
        return false;
      }
      if (!q) return true;
      const hay = [e.description, e.category, e.payment_mode, e.notes]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [expenses, searchInput, categoryFilter]);

  const pagination = usePagination(filteredExpenses, 5);

  const stats = useMemo(() => {
    const totalOutflow = expenses.reduce((sum, e) => sum + (Number(e.amount) || 0), 0);
    const filteredOutflow = filteredExpenses.reduce((sum, e) => sum + (Number(e.amount) || 0), 0);

    // Determine top category from summaryBuckets or expenses
    let topCategory = '—';
    let topCategoryAmount = 0;
    if (summaryBuckets.length > 0) {
      for (const b of summaryBuckets) {
        const amt = Number(b.totalAmount ?? b.total ?? 0);
        if (amt >= topCategoryAmount) {
          topCategoryAmount = amt;
          topCategory = b._id || b.category || 'Miscellaneous';
        }
      }
    } else {
      const map = new Map<string, number>();
      for (const e of expenses) {
        const cat = e.category || 'Miscellaneous';
        map.set(cat, (map.get(cat) || 0) + (Number(e.amount) || 0));
      }
      for (const [cat, amt] of map.entries()) {
        if (amt >= topCategoryAmount) {
          topCategoryAmount = amt;
          topCategory = cat;
        }
      }
    }

    return {
      totalOutflow,
      filteredOutflow,
      count: expenses.length,
      topCategory,
      topCategoryAmount,
    };
  }, [expenses, filteredExpenses, summaryBuckets]);

  const handleSearchKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (e.key === 'Enter') e.preventDefault();
  };

  const openCreateModal = () => {
    setEditing(null);
    setDescription('');
    setAmount('');
    setCategory(EXPENSE_CATEGORIES[0]);
    setPaymentMode('Cash');
    setDate(todayPKTInputValue());
    setNotes('');
    setTouched({});
    setFormSubmitted(false);
    setFormOpen(true);
  };

  const openEditModal = (exp: ExpenseRecord) => {
    setEditing(exp);
    setDescription(exp.description || '');
    setAmount(String(exp.amount ?? ''));
    setCategory(exp.category || EXPENSE_CATEGORIES[0]);
    setPaymentMode((exp.payment_mode as PakistanPaymentMethod) || 'Cash');
    const rawDate = exp.date || exp.created_date;
    if (rawDate) {
      const parsed = new Date(rawDate);
      setDate(
        Number.isNaN(parsed.getTime())
          ? todayPKTInputValue()
          : new Intl.DateTimeFormat('en-CA', {
              timeZone: 'Asia/Karachi',
              year: 'numeric',
              month: '2-digit',
              day: '2-digit',
            }).format(parsed)
      );
    } else {
      setDate(todayPKTInputValue());
    }
    setNotes(exp.notes || '');
    setTouched({});
    setFormSubmitted(false);
    setFormOpen(true);
  };

  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [formSubmitted, setFormSubmitted] = useState(false);

  const expenseErrors = useMemo(
    () => ({
      description: validateRequiredText(description, 'Description', 2),
      amount: validatePositiveNumber(amount, 'Amount (PKR)', true),
      date: !date ? 'Date is required' : null,
      category: validateRequiredText(category, 'Category', 1),
    }),
    [description, amount, date, category]
  );

  const showErr = (field: keyof typeof expenseErrors) =>
    formSubmitted || touched[field] ? expenseErrors[field] : null;

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    setFormSubmitted(true);
    if (hasValidationErrors(expenseErrors)) return;
    const numericAmount = Number(amount);

    setSaving(true);
    try {
      const payload = {
        description: description.trim(),
        amount: numericAmount,
        category: category.trim() || 'Miscellaneous',
        payment_mode: paymentMode,
        date: date || todayPKTInputValue(),
        notes: notes.trim(),
      };

      if (!editing) {
        await api.post('/expenses', payload);
        onToast?.('Expense recorded', `${formatPKR(numericAmount)} saved to cashbook.`, 'success');
      } else {
        await api.put(`/expenses/${editing._id}`, payload);
        onToast?.('Expense updated', `${description.trim()} updated.`, 'success');
      }

      setFormOpen(false);
      await loadExpenses();
    } catch (err) {
      onToast?.(
        editing ? 'Update failed' : 'Could not save expense',
        err instanceof ApiError ? err.message : 'Check expense fields and try again.',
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
      await api.delete('/expenses/delete', {
        data: [deleteTarget._id],
        ids: [deleteTarget._id],
      });
      onToast?.('Expense deleted', `"${deleteTarget.description}" removed.`, 'success');
      setDeleteTarget(null);
      await loadExpenses();
    } catch (err) {
      onToast?.(
        'Delete failed',
        err instanceof ApiError ? err.message : 'Unable to delete expense.',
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
          <h1 className="text-lg font-semibold tracking-tight sm:text-xl">Expenses</h1>
          <p className="text-xs sm:text-sm" style={{ color: 'var(--corbel-muted-fg)' }}>
            Track daily shop expenses.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void loadExpenses()}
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
            Add expense
          </button>
        </div>
      </div>

      {/* Summary Tiles */}
      <section aria-label="Expense summary" className="grid grid-cols-2 gap-2.5 xl:grid-cols-4">
        <button
          type="button"
          onClick={() => {
            setCategoryFilter('all');
            setSearchInput('');
            pagination.setPage(1);
          }}
          className="corbel-kpi cursor-pointer py-2.5 px-3.5 text-left transition-colors hover:border-[var(--corbel-primary)]"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium" style={{ color: 'var(--corbel-muted-fg)' }}>
              Total expenses
            </span>
            <Wallet className="h-3.5 w-3.5" style={{ color: 'var(--corbel-danger)' }} />
          </div>
          <p className="text-xl font-semibold tracking-tight tabular-nums">
            {formatPKR(stats.totalOutflow)}
          </p>
        </button>

        <button
          type="button"
          onClick={() => onNavigate?.('reports')}
          className="corbel-kpi cursor-pointer py-2.5 px-3.5 text-left transition-colors hover:border-[var(--corbel-primary)]"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium" style={{ color: 'var(--corbel-muted-fg)' }}>
              Filtered total
            </span>
            <Receipt className="h-3.5 w-3.5" style={{ color: 'var(--corbel-muted-fg)' }} />
          </div>
          <p className="text-xl font-semibold tracking-tight tabular-nums">
            {formatPKR(stats.filteredOutflow)}
          </p>
        </button>

        <button
          type="button"
          onClick={() => {
            if (stats.topCategory && stats.topCategory !== '—') {
              setCategoryFilter(stats.topCategory);
              pagination.setPage(1);
            }
          }}
          className="corbel-kpi cursor-pointer py-2.5 px-3.5 text-left transition-colors hover:border-[var(--corbel-primary)]"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium" style={{ color: 'var(--corbel-muted-fg)' }}>
              Top category
            </span>
            <Calendar className="h-3.5 w-3.5" style={{ color: 'var(--corbel-muted-fg)' }} />
          </div>
          <p className="truncate text-base font-semibold tracking-tight">{stats.topCategory}</p>
        </button>

        <button
          type="button"
          onClick={() => onNavigate?.('reports')}
          className="corbel-kpi cursor-pointer py-2.5 px-3.5 text-left transition-colors hover:border-[var(--corbel-primary)]"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium" style={{ color: 'var(--corbel-muted-fg)' }}>
              Average
            </span>
            <Wallet className="h-3.5 w-3.5" style={{ color: 'var(--corbel-muted-fg)' }} />
          </div>
          <p className="text-xl font-semibold tracking-tight tabular-nums">
            {formatPKR(stats.count > 0 ? stats.totalOutflow / stats.count : 0)}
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
              onChange={(e) => {
                setSearchInput(e.target.value);
                pagination.setPage(1);
              }}
              onKeyDown={handleSearchKeyDown}
              placeholder="Search description, category, or method..."
              aria-label="Search expenses"
              className="corbel-input pl-9"
            />
          </div>

          <select
            aria-label="Filter by expense category"
            value={categoryFilter}
            onChange={(e) => {
              setCategoryFilter(e.target.value);
              pagination.setPage(1);
            }}
            className="corbel-input sm:w-56"
          >
            <option value="all">All categories</option>
            {categoriesPresent.map((cat) => (
              <option key={cat} value={cat}>
                {cat}
              </option>
            ))}
          </select>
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
              onClick={() => void loadExpenses()}
              className="corbel-btn-secondary h-8 min-h-0 px-2.5 text-xs"
            >
              Retry
            </button>
          </div>
        )}

        {loading && expenses.length === 0 ? (
          <div className="flex items-center justify-center gap-2 py-12 text-sm" style={{ color: 'var(--corbel-muted-fg)' }}>
            <Loader2 className="h-4 w-4 animate-spin" />
            Loading expenses...
          </div>
        ) : filteredExpenses.length === 0 ? (
          <div
            className="flex flex-col items-center justify-center rounded-xl border border-dashed px-4 py-10 text-center"
            style={{ borderColor: 'var(--corbel-border)' }}
          >
            <p className="text-sm font-medium">No expenses recorded</p>
            <p className="mt-1 text-xs" style={{ color: 'var(--corbel-muted-fg)' }}>
              Log outlet expenses to keep daily PKR profit and cash flow accurate.
            </p>
            <button
              type="button"
              onClick={openCreateModal}
              className="corbel-btn-secondary mt-3 h-8 min-h-0 text-xs"
            >
              <Plus className="h-3.5 w-3.5" />
              Add expense
            </button>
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
                    <th className="py-2.5 pr-3 font-medium">Date</th>
                    <th className="py-2.5 px-3 font-medium">Category</th>
                    <th className="py-2.5 px-3 font-medium">Description</th>
                    <th className="py-2.5 px-3 text-right font-medium">Amount (PKR)</th>
                    <th className="py-2.5 pl-3 text-right font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {pagination.pageItems.map((exp) => (
                    <tr
                      key={exp._id}
                      className="border-b last:border-b-0 hover:bg-[var(--corbel-muted)]/50"
                      style={{ borderColor: 'var(--corbel-border)' }}
                    >
                      <td
                        className="py-[var(--density-row-py)] pr-3 text-xs tabular-nums"
                        style={{ color: 'var(--corbel-muted-fg)' }}
                      >
                        {formatPKTDate(exp.date || exp.created_date)}
                      </td>
                      <td className="py-[var(--density-row-py)] px-3">
                        <span
                          className="inline-block rounded-md px-2 py-0.5 text-xs font-medium"
                          style={{ backgroundColor: 'var(--corbel-muted)' }}
                        >
                          {exp.category || 'Miscellaneous'}
                        </span>
                      </td>
                      <td className="py-[var(--density-row-py)] px-3">
                        <p className="font-medium">{exp.description}</p>
                        {exp.payment_mode && (
                          <p className="text-xs" style={{ color: 'var(--corbel-muted-fg)' }}>
                            Paid via {exp.payment_mode}
                          </p>
                        )}
                      </td>
                      <td className="py-[var(--density-row-py)] px-3 text-right font-semibold tabular-nums">
                        {formatPKR(exp.amount)}
                      </td>
                      <td className="py-[var(--density-row-py)] pl-3">
                        <div className="flex items-center justify-end gap-1">
                          <button
                            type="button"
                            onClick={() => openEditModal(exp)}
                            aria-label={`Edit ${exp.description}`}
                            className="corbel-btn-secondary h-8 min-h-0 px-2 text-xs"
                          >
                            <Edit3 className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(exp)}
                            aria-label={`Delete ${exp.description}`}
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
              {pagination.pageItems.map((exp) => (
                <div
                  key={exp._id}
                  data-list-item
                  className="flex flex-col gap-2 rounded-xl border p-3"
                  style={{
                    borderColor: 'var(--corbel-border)',
                    backgroundColor: 'var(--corbel-card-elevated)',
                  }}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold">{exp.description}</p>
                      <p className="text-xs" style={{ color: 'var(--corbel-muted-fg)' }}>
                        {exp.category || 'Miscellaneous'} ·{' '}
                        {formatPKTDate(exp.date || exp.created_date)}
                      </p>
                    </div>
                    <span className="shrink-0 text-sm font-semibold tabular-nums">
                      {formatPKR(exp.amount)}
                    </span>
                  </div>

                  <div className="flex items-center gap-1.5 pt-1">
                    <button
                      type="button"
                      onClick={() => openEditModal(exp)}
                      className="corbel-btn-secondary h-8 min-h-0 flex-1 px-2 text-xs"
                    >
                      <Edit3 className="h-3.5 w-3.5" />
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeleteTarget(exp)}
                      className="corbel-btn-secondary h-8 min-h-0 px-3 text-xs"
                      style={{ color: 'var(--corbel-danger)' }}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Delete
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

      {/* Create / Edit Expense Dialog */}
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
                {editing ? 'Edit expense' : 'Add expense'}
              </h2>
              <p className="mt-0.5 text-xs" style={{ color: 'var(--corbel-muted-fg)' }}>
                Record an outlet cost voucher in PKR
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
              <label htmlFor="exp-desc" className="text-xs font-medium">
                Description *
              </label>
              <input
                id="exp-desc"
                type="text"
                required
                maxLength={255}
                value={description}
                aria-invalid={Boolean(showErr('description'))}
                onChange={(e) => {
                  setDescription(e.target.value);
                  setTouched((prev) => ({ ...prev, description: true }));
                }}
                onBlur={() => setTouched((prev) => ({ ...prev, description: true }))}
                placeholder="e.g. Monthly shop rent or garment bags"
                className="corbel-input"
              />
              {showErr('description') && (
                <span className="text-[11px]" style={{ color: 'var(--corbel-danger)' }}>
                  {showErr('description')}
                </span>
              )}
            </div>

            <div className="corbel-field flex flex-col gap-1">
              <label htmlFor="exp-amount" className="text-xs font-medium">
                Amount (PKR) *
              </label>
              <input
                id="exp-amount"
                type="number"
                required
                min={1}
                step="any"
                value={amount}
                aria-invalid={Boolean(showErr('amount'))}
                onChange={(e) => {
                  setAmount(e.target.value);
                  setTouched((prev) => ({ ...prev, amount: true }));
                }}
                onBlur={() => setTouched((prev) => ({ ...prev, amount: true }))}
                placeholder="e.g. 15000"
                className="corbel-input tabular-nums"
              />
              {showErr('amount') && (
                <span className="text-[11px]" style={{ color: 'var(--corbel-danger)' }}>
                  {showErr('amount')}
                </span>
              )}
            </div>

            <div className="corbel-field flex flex-col gap-1">
              <label htmlFor="exp-date" className="text-xs font-medium">
                Date (PKT) *
              </label>
              <input
                id="exp-date"
                type="date"
                required
                value={date}
                aria-invalid={Boolean(showErr('date'))}
                onChange={(e) => {
                  setDate(e.target.value);
                  setTouched((prev) => ({ ...prev, date: true }));
                }}
                className="corbel-input tabular-nums"
              />
              {showErr('date') && (
                <span className="text-[11px]" style={{ color: 'var(--corbel-danger)' }}>
                  {showErr('date')}
                </span>
              )}
            </div>

            <div className="corbel-field flex flex-col gap-1">
              <label htmlFor="exp-category" className="text-xs font-medium">
                Category *
              </label>
              <select
                id="exp-category"
                value={category}
                aria-invalid={Boolean(showErr('category'))}
                onChange={(e) => {
                  setCategory(e.target.value);
                  setTouched((prev) => ({ ...prev, category: true }));
                }}
                className="corbel-input"
              >
                {EXPENSE_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>

            <div className="corbel-field flex flex-col gap-1">
              <label htmlFor="exp-mode" className="text-xs font-medium">
                Payment method *
              </label>
              <select
                id="exp-mode"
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

            <div className="border-t pt-3 sm:col-span-2" style={{ borderColor: 'var(--corbel-border)' }}>
              <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide" style={{ color: 'var(--corbel-muted-fg)' }}>
                Optional details
              </p>
              <div className="corbel-field flex flex-col gap-1">
                <label htmlFor="exp-notes" className="text-xs font-medium">
                  Notes (optional)
                </label>
                <textarea
                  id="exp-notes"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Voucher #, payee, or remarks..."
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
                'Save expense'
              )}
            </button>
          </div>
        </form>
      </dialog>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete expense?"
        description={`Remove "${deleteTarget?.description || ''}" (${formatPKR(deleteTarget?.amount ?? 0)}) from the cashbook?`}
        confirmLabel="Delete expense"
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

export default ExpensesPage;
