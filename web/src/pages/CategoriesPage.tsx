import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type PointerEvent,
} from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CornerDownRight,
  Edit3,
  FolderPlus,
  Plus,
  RefreshCw,
  Search,
  Tags,
  ToggleLeft,
  ToggleRight,
  Trash2,
  X,
} from 'lucide-react';
import { api, ApiError } from '@/lib/api';
import { useRealtimeRefresh } from '@/lib/useRealtimeRefresh';
import type { ModulePageProps } from '@/App';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { DataPagination } from '@/components/DataPagination';
import { PrerequisiteBanner } from '@/components/PrerequisiteBanner';
import {
  hasValidationErrors,
  validateNonNegativeNumber,
  validateRequiredText,
} from '@/lib/validation';

interface CategoryRecord {
  _id: string;
  name: string;
  parent_id?: string | null;
  parent_name?: string;
  sub_categories_count?: number;
  description?: string;
  discount_amount?: number;
  discount_percentage?: number;
  is_active?: boolean;
  items_count?: number | null;
  created_date?: string;
  updated_date?: string;
}

interface CategoriesListResponse {
  list: CategoryRecord[];
  total: number;
  current_page: number;
  per_page: number;
  total_pages: number;
}

type StatusFilter = 'all' | 'active' | 'inactive';
type TypeFilter = 'all' | 'main' | 'sub';
type CategoryKind = 'main' | 'sub';

export function CategoriesPage({ branchId, user, onNavigate, onToast }: ModulePageProps) {
  const [categories, setCategories] = useState<CategoryRecord[]>([]);
  const [mainCategories, setMainCategories] = useState<CategoryRecord[]>([]);
  const [totalItems, setTotalItems] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(5);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [searchInput, setSearchInput] = useState('');
  const [appliedSearch, setAppliedSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<TypeFilter>('all');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');

  // Lightweight modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [editingCategory, setEditingCategory] = useState<CategoryRecord | null>(null);
  const [kind, setKind] = useState<CategoryKind>('main');
  const [parentId, setParentId] = useState('');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [discountPercent, setDiscountPercent] = useState('');
  const [isActive, setIsActive] = useState(true);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Delete & toggle state
  const [deleteTarget, setDeleteTarget] = useState<CategoryRecord | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [togglingId, setTogglingId] = useState<string | null>(null);

  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const pressedOutsideRef = useRef(false);
  const nameInputRef = useRef<HTMLInputElement | null>(null);
  const dialogTitleId = useId();

  const canWrite = user?.access?.category?.write !== false;
  const canDelete = user?.access?.category?.delete !== false;

  const loadMainCategories = useCallback(async () => {
    try {
      const res = await api.get<CategoriesListResponse>('/categories', {
        page: 1,
        limit: 100,
        type: 'main',
        status: 'all',
      });
      const list = Array.isArray(res.data?.list) ? res.data.list : [];
      setMainCategories(list.filter((c) => !c.parent_id));
    } catch {
      // Non-blocking: parent dropdown still works with empty fallback message
    }
  }, [branchId]);

  const loadCategories = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.get<CategoriesListResponse>('/categories', {
        page,
        limit: pageSize,
        search: appliedSearch.trim() || undefined,
        type: typeFilter === 'all' ? undefined : typeFilter,
        status: statusFilter,
      });
      const payload = res.data;
      setCategories(Array.isArray(payload?.list) ? payload.list : []);
      setTotalItems(Number(payload?.total ?? 0));
      setTotalPages(Math.max(1, Number(payload?.total_pages ?? 1)));
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Could not load categories.';
      setError(msg);
      setCategories([]);
      setTotalItems(0);
      setTotalPages(1);
    } finally {
      setLoading(false);
    }
  }, [page, pageSize, appliedSearch, typeFilter, statusFilter, branchId]);

  useEffect(() => {
    void loadCategories();
  }, [loadCategories]);

  useEffect(() => {
    void loadMainCategories();
  }, [loadMainCategories]);

  useRealtimeRefresh(() => {
    void loadCategories();
    void loadMainCategories();
  });

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (modalOpen && !dialog.open) {
      dialog.showModal();
      requestAnimationFrame(() => nameInputRef.current?.focus());
    } else if (!modalOpen && dialog.open) {
      dialog.close();
    }
  }, [modalOpen]);

  const parentOptions = useMemo(
    () =>
      mainCategories.filter(
        (cat) => !editingCategory || String(cat._id) !== String(editingCategory._id)
      ),
    [mainCategories, editingCategory]
  );

  const closeModal = () => {
    if (saving) return;
    setModalOpen(false);
    setEditingCategory(null);
    setFormError(null);
  };

  const openCreateModal = (initialKind: CategoryKind = 'main', presetParentId = '') => {
    setEditingCategory(null);
    setKind(initialKind);
    if (initialKind === 'sub') {
      if (presetParentId) {
        setParentId(presetParentId);
      } else if (mainCategories.length === 1) {
        setParentId(mainCategories[0]._id);
      } else {
        setParentId('');
      }
    } else {
      setParentId('');
    }
    setName('');
    setDescription('');
    setDiscountPercent('');
    setIsActive(true);
    setFormError(null);
    setModalOpen(true);
  };

  const openEditModal = (cat: CategoryRecord) => {
    const isSub = Boolean(cat.parent_id);
    setEditingCategory(cat);
    setKind(isSub ? 'sub' : 'main');
    setParentId(cat.parent_id ? String(cat.parent_id) : '');
    setName(cat.name || '');
    setDescription(cat.description || '');
    setDiscountPercent(
      cat.discount_percentage && Number(cat.discount_percentage) > 0
        ? String(cat.discount_percentage)
        : ''
    );
    setIsActive(cat.is_active !== false);
    setFormError(null);
    setCatTouched({});
    setCatSubmitted(false);
    setModalOpen(true);
  };

  const [catTouched, setCatTouched] = useState<Record<string, boolean>>({});
  const [catSubmitted, setCatSubmitted] = useState(false);

  const catErrors = useMemo(() => {
    const discErr = discountPercent.trim()
      ? validateNonNegativeNumber(discountPercent, 'Discount %', false) ||
        (Number(discountPercent) > 100 ? 'Discount % must be 0–100' : null)
      : null;
    return {
      name: validateRequiredText(name, kind === 'sub' ? 'Sub-Category Name' : 'Category Name', 2),
      parentId: kind === 'sub' && !parentId ? 'Please select a parent category' : null,
      discountPercent: discErr,
    };
  }, [name, kind, parentId, discountPercent]);

  const showCatErr = (field: keyof typeof catErrors) =>
    catSubmitted || catTouched[field] ? catErrors[field] : null;

  const handleKindChange = (nextKind: CategoryKind) => {
    setKind(nextKind);
    setFormError(null);
    setCatTouched((prev) => ({ ...prev, parentId: false }));
    if (nextKind === 'main') {
      setParentId('');
    } else if (!parentId && parentOptions.length === 1) {
      setParentId(parentOptions[0]._id);
    }
  };

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setFormError(null);
    setCatSubmitted(true);
    if (hasValidationErrors(catErrors)) return;

    const trimmedName = name.trim();
    const discNum = discountPercent.trim() ? Number(discountPercent) : 0;

    setSaving(true);
    try {
      const payload: Record<string, unknown> = {
        name: trimmedName,
        parent_id: kind === 'sub' ? parentId : null,
        is_active: isActive,
        description: description.trim(),
        discount_percentage: discNum > 0 ? discNum : 0,
      };

      if (editingCategory) {
        await api.put(`/categories/${editingCategory._id}`, payload);
        onToast?.(
          kind === 'sub' ? 'Sub-category updated' : 'Category updated',
          `${trimmedName} saved.`,
          'success'
        );
      } else {
        await api.post('/categories', payload);
        onToast?.(
          kind === 'sub' ? 'Sub-category created' : 'Category created',
          `${trimmedName} added.`,
          'success'
        );
      }

      setModalOpen(false);
      setEditingCategory(null);
      await Promise.all([loadCategories(), loadMainCategories()]);
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Could not save category.';
      setFormError(msg);
    } finally {
      setSaving(false);
    }
  };

  const handleToggleStatus = async (cat: CategoryRecord) => {
    setTogglingId(cat._id);
    try {
      await api.patch(`/categories/${cat._id}/toggle-status`);
      onToast?.(
        cat.is_active === false ? 'Activated' : 'Deactivated',
        `${cat.name} status updated.`,
        'success'
      );
      await Promise.all([loadCategories(), loadMainCategories()]);
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Could not update status.';
      onToast?.('Update failed', msg, 'danger');
    } finally {
      setTogglingId(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await api.delete(`/categories/${deleteTarget._id}`);
      onToast?.('Removed', `${deleteTarget.name} deactivated.`, 'success');
      setDeleteTarget(null);
      await Promise.all([loadCategories(), loadMainCategories()]);
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Could not delete category.';
      onToast?.('Delete failed', msg, 'danger');
    } finally {
      setDeleting(false);
    }
  };

  const handleSearchKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      setPage(1);
      setAppliedSearch(searchInput.trim());
    }
  };

  const handleModalKeyDown = (e: KeyboardEvent<HTMLFormElement>) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (e.key === 'Enter' && (e.target as HTMLElement)?.tagName === 'TEXTAREA') {
      return;
    }
  };

  const isOutsideDialog = (e: PointerEvent<HTMLDialogElement>) => {
    const dialog = dialogRef.current;
    if (!dialog) return false;
    const rect = dialog.getBoundingClientRect();
    return (
      e.clientX < rect.left ||
      e.clientX > rect.right ||
      e.clientY < rect.top ||
      e.clientY > rect.bottom
    );
  };

  const startIndex = totalItems === 0 ? 0 : (page - 1) * pageSize + 1;
  const endIndex = Math.min(page * pageSize, totalItems);
  const editingHasChildren = Boolean(
    editingCategory && (editingCategory.sub_categories_count || 0) > 0
  );

  const deleteSubCount = deleteTarget?.sub_categories_count || 0;
  const deleteDescription = deleteTarget
    ? deleteSubCount > 0
      ? `"${deleteTarget.name}" has ${deleteSubCount} sub-categor${deleteSubCount === 1 ? 'y' : 'ies'}. Removing it will deactivate this main category and hide it from new products.`
      : 'This category will be deactivated and hidden from new products. Existing products keep their records.'
    : '';

  return (
    <div className="flex flex-col gap-[var(--density-section-gap)]">
      {/* Compact Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <h1 className="text-lg font-semibold tracking-tight sm:text-xl">Categories</h1>
          <p className="text-xs sm:text-sm" style={{ color: 'var(--corbel-muted-fg)' }}>
            Organize products into categories and sub-categories.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              void loadCategories();
              void loadMainCategories();
            }}
            disabled={loading}
            aria-label="Refresh categories"
            className="corbel-btn-secondary h-9 min-h-0 px-3 text-xs"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span className="hidden sm:inline">Refresh</span>
          </button>

          {onNavigate && (
            <button
              type="button"
              onClick={() => onNavigate('items')}
              className="corbel-btn-secondary h-9 min-h-0 px-3 text-xs"
            >
              Go to Products
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          )}

          {canWrite && (
            <button
              type="button"
              onClick={() => openCreateModal('main')}
              className="corbel-btn-primary h-9 min-h-0 px-3.5 text-xs"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              Add Category
            </button>
          )}
        </div>
      </div>

      {/* Single Clean Card */}
      <section aria-label="Categories list" className="corbel-pane flex flex-col gap-3">
        {/* Compact Toolbar */}
        <div className="flex flex-col gap-2.5 lg:flex-row lg:items-center lg:justify-between">
          <div className="relative flex flex-1 items-center gap-2">
            <div className="relative flex-1 sm:max-w-sm">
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
                placeholder="Search categories..."
                aria-label="Search categories"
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

          <div className="flex flex-wrap items-center gap-2">
            {/* Type filter */}
            <div role="tablist" aria-label="Category type filter" className="corbel-pill-track shrink-0">
              {(
                [
                  { id: 'all', label: 'All' },
                  { id: 'main', label: 'Main' },
                  { id: 'sub', label: 'Sub-Categories' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  role="tab"
                  aria-selected={typeFilter === opt.id}
                  onClick={() => {
                    setTypeFilter(opt.id);
                    setPage(1);
                  }}
                  className="corbel-pill-tab"
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {/* Status filter */}
            <select
              aria-label="Status filter"
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value as StatusFilter);
                setPage(1);
              }}
              className="corbel-input h-9 min-h-0 w-auto px-3 py-1 text-xs"
            >
              <option value="all">All Status</option>
              <option value="active">Active</option>
              <option value="inactive">Inactive</option>
            </select>
          </div>
        </div>

        {/* Error banner */}
        {error && (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-3 rounded-lg border px-3 py-2.5"
            style={{
              borderColor: 'var(--corbel-danger)',
              backgroundColor: 'var(--corbel-danger-bg)',
            }}
          >
            <div
              className="flex items-center gap-2 text-xs font-medium"
              style={{ color: 'var(--corbel-danger)' }}
            >
              <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{error}</span>
            </div>
            <button
              type="button"
              onClick={() => void loadCategories()}
              className="corbel-btn-secondary h-8 min-h-0 px-3 text-xs"
            >
              Retry
            </button>
          </div>
        )}

        {/* Loading / Empty / List */}
        {loading && categories.length === 0 ? (
          <div className="space-y-2.5 py-2">
            {[1, 2, 3, 4, 5].map((n) => (
              <div
                key={n}
                className="h-11 animate-pulse rounded-lg"
                style={{ backgroundColor: 'var(--corbel-muted)' }}
              />
            ))}
          </div>
        ) : categories.length === 0 ? (
          !appliedSearch && typeFilter === 'all' && statusFilter === 'all' && canWrite ? (
            <PrerequisiteBanner
              stepLabel="Step 1"
              title="Step 1: Add your first garment category"
              description="Create a main category first (for example: Unstitched, Kurtis, or Jeans), then add sub-categories or garments."
              actionLabel="Add Category"
              onAction={() => openCreateModal('main')}
            />
          ) : (
            <div className="flex flex-col items-center justify-center gap-2.5 py-10 text-center">
              <Tags className="h-8 w-8" style={{ color: 'var(--corbel-muted-fg)' }} aria-hidden="true" />
              <p className="text-sm font-medium">No categories found</p>
              <p className="max-w-sm text-xs" style={{ color: 'var(--corbel-muted-fg)' }}>
                {appliedSearch || typeFilter !== 'all' || statusFilter !== 'all'
                  ? 'Try clearing your search or filters.'
                  : 'Add a main category first, then add sub-categories under it.'}
              </p>
              {canWrite && (
                <button
                  type="button"
                  onClick={() => openCreateModal(typeFilter === 'sub' ? 'sub' : 'main')}
                  className="corbel-btn-primary mt-1 h-9 min-h-0 px-3.5 text-xs"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  {typeFilter === 'sub' ? 'Add Sub-Category' : 'Add Category'}
                </button>
              )}
            </div>
          )
        ) : (
          <>
            {/* Desktop Table */}
            <div className="hidden overflow-x-auto md:block" tabIndex={0} role="region" aria-label="Categories table">
              <table className="w-full border-collapse text-left text-sm">
                <thead>
                  <tr
                    className="border-b text-xs uppercase tracking-wider"
                    style={{
                      borderColor: 'var(--corbel-border)',
                      color: 'var(--corbel-muted-fg)',
                    }}
                  >
                    <th className="py-2.5 pr-3 font-medium">Name</th>
                    <th className="px-3 py-2.5 font-medium">Type</th>
                    <th className="px-3 py-2.5 text-right font-medium">Products</th>
                    <th className="px-3 py-2.5 font-medium">Status</th>
                    <th className="py-2.5 pl-3 text-right font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y" style={{ borderColor: 'var(--corbel-border)' }}>
                  {categories.map((cat) => {
                    const active = cat.is_active !== false;
                    const isSub = Boolean(cat.parent_id);
                    const subCount = Number(cat.sub_categories_count || 0);
                    return (
                      <tr
                        key={cat._id}
                        className="transition-none hover:bg-[var(--corbel-muted)]/55"
                        style={{ borderColor: 'var(--corbel-border)' }}
                      >
                        <td className="py-[var(--density-row-py)] pr-3">
                          <div className="flex flex-col gap-0.5">
                            <div className="flex flex-wrap items-center gap-2">
                              {isSub ? (
                                <span
                                  className="inline-flex items-center gap-1 text-xs"
                                  style={{ color: 'var(--corbel-muted-fg)' }}
                                >
                                  <CornerDownRight className="h-3.5 w-3.5" aria-hidden="true" />
                                  {cat.parent_name || 'Parent'}
                                </span>
                              ) : null}
                              <span className="font-medium">{cat.name}</span>
                              {!isSub && subCount > 0 && (
                                <span
                                  className="rounded-full px-2 py-0.5 text-[11px] font-medium tabular-nums"
                                  style={{
                                    backgroundColor: 'var(--corbel-muted)',
                                    color: 'var(--corbel-muted-fg)',
                                  }}
                                >
                                  {subCount} sub
                                </span>
                              )}
                              {cat.discount_percentage && Number(cat.discount_percentage) > 0 ? (
                                <span
                                  className="rounded-full px-2 py-0.5 text-[11px] font-medium tabular-nums"
                                  style={{
                                    backgroundColor: 'var(--corbel-muted)',
                                    color: 'var(--corbel-fg)',
                                  }}
                                >
                                  {cat.discount_percentage}% off
                                </span>
                              ) : null}
                            </div>
                            {cat.description && (
                              <span
                                className="line-clamp-1 text-xs"
                                style={{ color: 'var(--corbel-muted-fg)' }}
                              >
                                {cat.description}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-3 py-[var(--density-row-py)]">
                          <span
                            className="inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium"
                            style={{
                              backgroundColor: isSub
                                ? 'var(--corbel-muted)'
                                : 'color-mix(in srgb, var(--corbel-primary) 12%, transparent)',
                              color: isSub ? 'var(--corbel-muted-fg)' : 'var(--corbel-fg)',
                            }}
                          >
                            {isSub ? 'Sub-Category' : 'Category'}
                          </span>
                        </td>
                        <td className="px-3 py-[var(--density-row-py)] text-right text-xs font-medium tabular-nums">
                          {cat.items_count ?? '—'}
                        </td>
                        <td className="px-3 py-[var(--density-row-py)]">
                          <span
                            className="inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium"
                            style={{
                              backgroundColor: active
                                ? 'var(--corbel-success-bg)'
                                : 'var(--corbel-muted)',
                              color: active
                                ? 'var(--corbel-success)'
                                : 'var(--corbel-muted-fg)',
                            }}
                          >
                            {active ? 'Active' : 'Inactive'}
                          </span>
                        </td>
                        <td className="py-[var(--density-row-py)] pl-3 text-right">
                          <div className="inline-flex items-center justify-end gap-1">
                            {canWrite && !isSub && (
                              <button
                                type="button"
                                onClick={() => openCreateModal('sub', cat._id)}
                                title={`Add sub-category under ${cat.name}`}
                                aria-label={`Add sub-category under ${cat.name}`}
                                className="flex h-8 items-center gap-1 rounded-lg border px-2 text-xs font-medium hover:bg-[var(--corbel-muted)]"
                                style={{ borderColor: 'var(--corbel-border)' }}
                              >
                                <FolderPlus className="h-3.5 w-3.5" />
                                <span>Sub</span>
                              </button>
                            )}
                            {canWrite && (
                              <>
                                <button
                                  type="button"
                                  disabled={togglingId === cat._id}
                                  onClick={() => void handleToggleStatus(cat)}
                                  title={active ? 'Deactivate' : 'Activate'}
                                  aria-label={
                                    active ? `Deactivate ${cat.name}` : `Activate ${cat.name}`
                                  }
                                  className="flex h-8 w-8 items-center justify-center rounded-lg border hover:bg-[var(--corbel-muted)]"
                                  style={{ borderColor: 'var(--corbel-border)' }}
                                >
                                  {active ? (
                                    <ToggleRight className="h-4 w-4" style={{ color: 'var(--corbel-success)' }} />
                                  ) : (
                                    <ToggleLeft className="h-4 w-4" style={{ color: 'var(--corbel-muted-fg)' }} />
                                  )}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => openEditModal(cat)}
                                  aria-label={`Edit ${cat.name}`}
                                  className="flex h-8 w-8 items-center justify-center rounded-lg border hover:bg-[var(--corbel-muted)]"
                                  style={{ borderColor: 'var(--corbel-border)' }}
                                >
                                  <Edit3 className="h-3.5 w-3.5" />
                                </button>
                              </>
                            )}
                            {canDelete && (
                              <button
                                type="button"
                                onClick={() => setDeleteTarget(cat)}
                                aria-label={`Delete ${cat.name}`}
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
              {categories.map((cat) => {
                const active = cat.is_active !== false;
                const isSub = Boolean(cat.parent_id);
                const subCount = Number(cat.sub_categories_count || 0);
                return (
                  <div
                    key={cat._id}
                    data-list-item="true"
                    className="rounded-xl border p-3.5 transition-none"
                    style={{
                      borderColor: 'var(--corbel-border)',
                      backgroundColor: 'var(--corbel-card-elevated)',
                    }}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {isSub && (
                            <span
                              className="inline-flex items-center gap-0.5 text-[11px]"
                              style={{ color: 'var(--corbel-muted-fg)' }}
                            >
                              <CornerDownRight className="h-3 w-3" aria-hidden="true" />
                              {cat.parent_name || 'Parent'}
                            </span>
                          )}
                          <p className="truncate text-sm font-semibold">{cat.name}</p>
                        </div>
                        <p className="mt-0.5 text-[11px]" style={{ color: 'var(--corbel-muted-fg)' }}>
                          {isSub ? 'Sub-Category' : subCount > 0 ? `Category • ${subCount} sub` : 'Category'}
                          {cat.discount_percentage && Number(cat.discount_percentage) > 0
                            ? ` • ${cat.discount_percentage}% off`
                            : ''}
                        </p>
                      </div>
                      <span
                        className="shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium"
                        style={{
                          backgroundColor: active
                            ? 'var(--corbel-success-bg)'
                            : 'var(--corbel-muted)',
                          color: active ? 'var(--corbel-success)' : 'var(--corbel-muted-fg)',
                        }}
                      >
                        {active ? 'Active' : 'Inactive'}
                      </span>
                    </div>

                    <div
                      className="mt-3 flex items-center justify-between gap-2 border-t pt-2.5"
                      style={{ borderColor: 'var(--corbel-border)' }}
                    >
                      <span className="text-xs tabular-nums" style={{ color: 'var(--corbel-muted-fg)' }}>
                        {cat.items_count ?? 0} products
                      </span>

                      <div className="flex items-center gap-1.5">
                        {canWrite && !isSub && (
                          <button
                            type="button"
                            onClick={() => openCreateModal('sub', cat._id)}
                            aria-label={`Add sub-category under ${cat.name}`}
                            className="corbel-btn-secondary h-8 min-h-0 px-2.5 text-xs"
                          >
                            <FolderPlus className="h-3.5 w-3.5" />
                            Sub
                          </button>
                        )}
                        {canWrite && (
                          <button
                            type="button"
                            onClick={() => openEditModal(cat)}
                            aria-label={`Edit ${cat.name}`}
                            className="corbel-btn-secondary h-8 min-h-0 px-2.5 text-xs"
                          >
                            <Edit3 className="h-3.5 w-3.5" />
                          </button>
                        )}
                        {canDelete && (
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(cat)}
                            aria-label={`Delete ${cat.name}`}
                            className="corbel-btn-secondary h-8 min-h-0 px-2.5 text-xs"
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
              totalItems={totalItems}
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
      </section>

      {/* Lightweight Add / Edit Category & Sub-Category Modal */}
      <dialog
        ref={dialogRef}
        aria-labelledby={dialogTitleId}
        {...({ closedby: saving ? 'none' : 'any' } as Record<string, string>)}
        onCancel={(e) => {
          if (saving) {
            e.preventDefault();
            return;
          }
          closeModal();
        }}
        onClose={() => {
          if (modalOpen && !saving) closeModal();
        }}
        onPointerDown={(e) => {
          pressedOutsideRef.current = isOutsideDialog(e);
        }}
        onPointerUp={(e) => {
          if (!saving && pressedOutsideRef.current && isOutsideDialog(e)) {
            closeModal();
          }
          pressedOutsideRef.current = false;
        }}
        className="m-auto w-[min(92vw,28rem)]"
      >
        <form onSubmit={handleSubmit} onKeyDown={handleModalKeyDown} className="flex flex-col gap-4 p-5" noValidate>
          <div className="flex items-start justify-between gap-2">
            <div>
              <h2 id={dialogTitleId} className="text-base font-semibold tracking-tight">
                {editingCategory
                  ? kind === 'sub'
                    ? 'Edit Sub-Category'
                    : 'Edit Category'
                  : kind === 'sub'
                    ? 'Add Sub-Category'
                    : 'Add Category'}
              </h2>
              <p className="mt-0.5 text-xs" style={{ color: 'var(--corbel-muted-fg)' }}>
                {kind === 'sub'
                  ? 'Link this sub-category under a main category.'
                  : 'Create a top-level category for products.'}
              </p>
            </div>
            <button
              type="button"
              onClick={closeModal}
              disabled={saving}
              aria-label="Close modal"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg hover:bg-[var(--corbel-muted)]"
              style={{ color: 'var(--corbel-muted-fg)' }}
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {formError && (
            <div
              role="alert"
              className="rounded-lg border px-3 py-2 text-xs font-medium"
              style={{
                borderColor: 'var(--corbel-danger)',
                backgroundColor: 'var(--corbel-danger-bg)',
                color: 'var(--corbel-danger)',
              }}
            >
              {formError}
            </div>
          )}

          {/* Type Toggle */}
          <div className="flex flex-col gap-1.5">
            <span className="text-xs font-medium">Type</span>
            <div role="tablist" aria-label="Category kind" className="corbel-pill-track grid grid-cols-2">
              <button
                type="button"
                role="tab"
                aria-selected={kind === 'main'}
                onClick={() => handleKindChange('main')}
                className="corbel-pill-tab justify-center"
              >
                Category
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={kind === 'sub'}
                disabled={editingHasChildren}
                onClick={() => handleKindChange('sub')}
                className="corbel-pill-tab justify-center disabled:opacity-45"
              >
                Sub-Category
              </button>
            </div>
            {editingHasChildren && (
              <span className="text-[11px]" style={{ color: 'var(--corbel-muted-fg)' }}>
                Has sub-categories, so it must stay a main category.
              </span>
            )}
          </div>

          {/* Parent Category Select */}
          {kind === 'sub' && (
            <div className="corbel-field flex flex-col gap-1.5">
              <label htmlFor="cat-parent" className="text-xs font-medium">
                Parent Category *
              </label>
              <select
                id="cat-parent"
                required
                value={parentId}
                aria-invalid={Boolean(showCatErr('parentId'))}
                onChange={(e) => {
                  setParentId(e.target.value);
                  setCatTouched((prev) => ({ ...prev, parentId: true }));
                }}
                onBlur={() => setCatTouched((prev) => ({ ...prev, parentId: true }))}
                className="corbel-input"
              >
                <option value="">Select main category...</option>
                {parentOptions.map((p) => (
                  <option key={p._id} value={p._id}>
                    {p.name}
                  </option>
                ))}
              </select>
              {showCatErr('parentId') && (
                <span className="text-[11px]" style={{ color: 'var(--corbel-danger)' }}>
                  {showCatErr('parentId')}
                </span>
              )}
              {parentOptions.length === 0 && (
                <span className="text-[11px]" style={{ color: 'var(--corbel-danger)' }}>
                  Create a main category first.
                </span>
              )}
            </div>
          )}

          {/* Name */}
          <div className="corbel-field flex flex-col gap-1.5">
            <label htmlFor="cat-name" className="text-xs font-medium">
              {kind === 'sub' ? 'Sub-Category Name *' : 'Category Name *'}
            </label>
            <input
              ref={nameInputRef}
              id="cat-name"
              type="text"
              required
              minLength={2}
              value={name}
              aria-invalid={Boolean(showCatErr('name'))}
              onChange={(e) => {
                setName(e.target.value);
                setCatTouched((prev) => ({ ...prev, name: true }));
              }}
              onBlur={() => setCatTouched((prev) => ({ ...prev, name: true }))}
              placeholder={kind === 'sub' ? 'e.g. Printed Lawn' : 'e.g. Unstitched'}
              className="corbel-input"
            />
            {showCatErr('name') && (
              <span className="text-[11px]" style={{ color: 'var(--corbel-danger)' }}>
                {showCatErr('name')}
              </span>
            )}
          </div>

          <div className="flex flex-col gap-3 border-t pt-3" style={{ borderColor: 'var(--corbel-border)' }}>
            <p className="text-[11px] font-semibold uppercase tracking-wide" style={{ color: 'var(--corbel-muted-fg)' }}>
              Optional details
            </p>

            {/* Description */}
            <div className="corbel-field flex flex-col gap-1.5">
              <label htmlFor="cat-description" className="text-xs font-medium">
                Description (optional)
              </label>
              <textarea
                id="cat-description"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Short note (optional)"
                rows={2}
                className="corbel-input"
              />
            </div>

            {/* Discount & Active */}
            <div className="grid grid-cols-2 gap-3">
              <div className="corbel-field flex flex-col gap-1.5">
                <label htmlFor="cat-discount" className="text-xs font-medium">
                  Discount % (optional)
                </label>
                <input
                  id="cat-discount"
                  type="number"
                  min={0}
                  max={100}
                  step="0.5"
                  value={discountPercent}
                  aria-invalid={Boolean(showCatErr('discountPercent'))}
                  onChange={(e) => {
                    setDiscountPercent(e.target.value);
                    setCatTouched((prev) => ({ ...prev, discountPercent: true }));
                  }}
                  onBlur={() => setCatTouched((prev) => ({ ...prev, discountPercent: true }))}
                  placeholder="0"
                  className="corbel-input tabular-nums"
                />
                {showCatErr('discountPercent') && (
                  <span className="text-[11px]" style={{ color: 'var(--corbel-danger)' }}>
                    {showCatErr('discountPercent')}
                  </span>
                )}
              </div>

              <div className="flex flex-col justify-end pb-1">
                <label className="flex cursor-pointer items-center gap-2 text-xs font-medium">
                  <input
                    type="checkbox"
                    checked={isActive}
                    onChange={(e) => setIsActive(e.target.checked)}
                    className="h-4 w-4 rounded"
                  />
                  Active
                </label>
              </div>
            </div>
          </div>

          <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
            <button
              type="button"
              onClick={closeModal}
              disabled={saving}
              className="corbel-btn-secondary w-full sm:w-auto"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving || (kind === 'sub' && parentOptions.length === 0)}
              className="corbel-btn-primary w-full sm:w-auto"
            >
              {saving ? 'Saving...' : editingCategory ? 'Save Changes' : 'Save'}
            </button>
          </div>
        </form>
      </dialog>

      {/* Delete Confirmation */}
      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title={`Remove "${deleteTarget?.name || 'category'}"?`}
        description={deleteDescription}
        confirmLabel="Remove"
        cancelLabel="Cancel"
        variant="danger"
        busy={deleting}
        onConfirm={handleConfirmDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}

export default CategoriesPage;
