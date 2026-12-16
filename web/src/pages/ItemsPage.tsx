import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import {
  AlertTriangle,
  Check,
  Edit3,
  Eye,
  Grid3X3,
  Layers,
  Package,
  Plus,
  RefreshCw,
  Search,
  Shirt,
  Shuffle,
  Tags,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { api, ApiError, formatPKR, formatPKTDate, uploadMediaImage } from '@/lib/api';
import {
  hasValidationErrors,
  validateNonNegativeNumber,
  validateRequiredText,
} from '@/lib/validation';
import { useRealtimeRefresh } from '@/lib/useRealtimeRefresh';
import type { ModulePageProps } from '@/App';
import { canAccessRoute, isUserAdmin } from '@/components/CorbelShell';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { DataPagination } from '@/components/DataPagination';
import { PrerequisiteBanner } from '@/components/PrerequisiteBanner';
import { SafeImage } from '@/components/BrandPlaceholder';

interface CategoryOption {
  _id: string;
  name: string;
}

interface GarmentItem {
  _id: string;
  id?: string;
  name: string;
  itemid?: string;
  sku?: string;
  sku_id?: string;
  barcode_id?: string;
  category_id?: string;
  category_name?: string;
  selling_price?: number;
  company_price?: number;
  cost_price?: number;
  mrp_price?: number;
  available_quantity?: number;
  reorder_point?: number;
  track_inventory?: boolean | string;
  description?: string;
  image?: string;
  variant_axis?: string;
  variant_value?: string;
  variant_parent_name?: string;
  variant_group_id?: string;
  updated_date?: string;
  created_date?: string;
}

interface ItemsListResponse {
  total: number;
  current_page: number;
  total_pages: number;
  per_page: number;
  list: GarmentItem[];
  summary?: {
    total: number;
    inactive: number;
    out: number;
    low: number;
  };
}

interface MatrixCellDraft {
  key: string;
  color: string;
  size: string;
  sku: string;
  barcode_id: string;
  selling_price: string;
  company_price: string;
  available_quantity: string;
}

interface MatrixSuccessInfo {
  variant_group_id: string;
  variant_parent_name: string;
  count: number;
  colors: string[];
  sizes: string[];
}

type ItemSortOption = 'recent' | 'name' | 'price_desc' | 'price_asc' | 'stock_asc' | 'stock_desc';
type StockFilterOption = 'all' | 'low' | 'out' | 'in';

function escapeRegex(input: string): string {
  return input.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function suggestCodePrefix(name: string): string {
  const words = name
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return 'EDG';
  if (words.length === 1) return words[0].slice(0, 4);
  return words
    .slice(0, 3)
    .map((w) => w[0])
    .join('');
}

function computeEan13CheckDigit(first12: string): string {
  let sum = 0;
  for (let i = 0; i < 12; i += 1) {
    const digit = Number(first12[i]);
    sum += i % 2 === 0 ? digit : digit * 3;
  }
  return String((10 - (sum % 10)) % 10);
}

function generateSuggestedBarcode(existing?: Set<string>): string {
  for (let attempt = 0; attempt < 25; attempt += 1) {
    let body = '896'; // Pakistan GS1 prefix
    for (let i = 0; i < 9; i += 1) {
      body += String(Math.floor(Math.random() * 10));
    }
    const candidate = body + computeEan13CheckDigit(body);
    if (!existing || !existing.has(candidate)) {
      existing?.add(candidate);
      return candidate;
    }
  }
  const fallback = (`896${String(Date.now()).slice(-6)}${String(Math.floor(100 + Math.random() * 900))}`).slice(0, 12);
  const code = fallback + computeEan13CheckDigit(fallback);
  existing?.add(code);
  return code;
}

function parseAxisValues(raw: string): { values: string[]; duplicate?: string } {
  const parts = raw
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);
  const seen = new Set<string>();
  const unique: string[] = [];
  for (const part of parts) {
    const key = part.toLowerCase();
    if (seen.has(key)) {
      return { values: unique, duplicate: part };
    }
    seen.add(key);
    unique.push(part);
  }
  return { values: unique };
}

function isTracked(item: GarmentItem): boolean {
  return item.track_inventory === true || item.track_inventory === 'true';
}

function getStockBadge(item: GarmentItem): {
  label: string;
  bg: string;
  fg: string;
} {
  if (!isTracked(item)) {
    return {
      label: 'Untracked',
      bg: 'var(--corbel-muted)',
      fg: 'var(--corbel-muted-fg)',
    };
  }
  const qty = Number(item.available_quantity ?? 0);
  const reorder = Number(item.reorder_point ?? 5);
  if (qty <= 0) {
    return {
      label: 'Out of stock',
      bg: 'var(--corbel-danger-bg)',
      fg: 'var(--corbel-danger)',
    };
  }
  if (qty <= reorder) {
    return {
      label: `Low (${qty})`,
      bg: 'var(--corbel-warning-bg)',
      fg: 'var(--corbel-warning)',
    };
  }
  return {
    label: `${qty} in stock`,
    bg: 'var(--corbel-success-bg)',
    fg: 'var(--corbel-success)',
  };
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

  const dialogProps = {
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

  return dialogProps;
}

export function ItemsPage({ branchId, user, onNavigate, onToast }: ModulePageProps) {
  const [items, setItems] = useState<GarmentItem[]>([]);
  const [totalItems, setTotalItems] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(5);
  const [summary, setSummary] = useState<{ total: number; inactive: number; out: number; low: number } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [searchInput, setSearchInput] = useState('');
  const [appliedSearch, setAppliedSearch] = useState('');
  const [stockFilter, setStockFilter] = useState<StockFilterOption>('all');
  const [sortBy, setSortBy] = useState<ItemSortOption>('recent');
  const [categoryFilter, setCategoryFilter] = useState<string>('');
  const [familyFilterId, setFamilyFilterId] = useState<string | null>(null);
  const [familyFilterName, setFamilyFilterName] = useState<string | null>(null);

  const [categories, setCategories] = useState<CategoryOption[]>([]);
  const [categoriesLoaded, setCategoriesLoaded] = useState(false);

  // Create / Edit modal state (Simple Mode default, Matrix Mode tab/button)
  const [formModalOpen, setFormModalOpen] = useState(false);
  const [formMode, setFormMode] = useState<'simple' | 'matrix'>('simple');
  const [editingItem, setEditingItem] = useState<GarmentItem | null>(null);
  const [savingItem, setSavingItem] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Simple Item form state
  const [simpleName, setSimpleName] = useState('');
  const [simpleSellingPrice, setSimpleSellingPrice] = useState('');
  const [simpleCostPrice, setSimpleCostPrice] = useState('');
  const [simpleBarcode, setSimpleBarcode] = useState('');
  const [simpleOpeningStock, setSimpleOpeningStock] = useState('');
  const [simpleTrackInventory, setSimpleTrackInventory] = useState(true);
  const [simpleCategoryQuery, setSimpleCategoryQuery] = useState('');
  const [simpleCategoryId, setSimpleCategoryId] = useState('');
  const [simpleDescription, setSimpleDescription] = useState('');
  const [simpleImage, setSimpleImage] = useState('');
  const [uploadingImage, setUploadingImage] = useState(false);
  const [simpleTouched, setSimpleTouched] = useState<{
    name?: boolean;
    selling?: boolean;
    cost?: boolean;
    stock?: boolean;
  }>({});

  // Matrix Modal state
  const [matrixProductName, setMatrixProductName] = useState('');
  const [matrixColorsInput, setMatrixColorsInput] = useState('White, Black');
  const [matrixSizesInput, setMatrixSizesInput] = useState('S, M, L');
  const [matrixBaseSelling, setMatrixBaseSelling] = useState('');
  const [matrixBaseCost, setMatrixBaseCost] = useState('');
  const [matrixCategoryQuery, setMatrixCategoryQuery] = useState('');
  const [matrixCategoryId, setMatrixCategoryId] = useState('');
  const [matrixTrackInventory, setMatrixTrackInventory] = useState(true);
  const [matrixImage, setMatrixImage] = useState('');
  const [matrixTouched, setMatrixTouched] = useState<{
    name?: boolean;
    colors?: boolean;
    sizes?: boolean;
    selling?: boolean;
    cost?: boolean;
  }>({});
  const [matrixCells, setMatrixCells] = useState<MatrixCellDraft[]>([]);
  const [matrixStep, setMatrixStep] = useState<'setup' | 'review'>('setup');
  const [matrixError, setMatrixError] = useState<string | null>(null);
  const [matrixCreatedInfo, setMatrixCreatedInfo] = useState<MatrixSuccessInfo | null>(null);

  // View Details & Family modal
  const [viewingItem, setViewingItem] = useState<GarmentItem | null>(null);
  const [familyMembers, setFamilyMembers] = useState<GarmentItem[]>([]);
  const [loadingFamily, setLoadingFamily] = useState(false);

  // Delete confirmation
  const [deleteTarget, setDeleteTarget] = useState<GarmentItem | null>(null);
  const [deleting, setDeleting] = useState(false);

  const isAdmin = isUserAdmin(user);
  const canWrite = isAdmin || Boolean(user?.access?.item?.write ?? user?.access?.items?.write);
  const canDelete = isAdmin || Boolean(user?.access?.item?.delete ?? user?.access?.items?.delete);
  const canCategories = Boolean(onNavigate && canAccessRoute(user, 'categories'));
  const canReports = Boolean(onNavigate && canAccessRoute(user, 'reports'));

  const formTitleId = useId();
  const viewTitleId = useId();

  const loadCategories = useCallback(async () => {
    try {
      // Prefer /categories (uses active X-Branch-Id / resolveBranchContext) over /options
      const res = await api.get<unknown>('/categories', {
        page: 1,
        limit: 100,
        status: 'all',
      });
      const raw = res.data as { list?: (CategoryOption & { is_active?: boolean })[] } | (CategoryOption & { is_active?: boolean })[] | undefined;
      const allCats = Array.isArray((raw as { list?: (CategoryOption & { is_active?: boolean })[] })?.list)
        ? (raw as { list: (CategoryOption & { is_active?: boolean })[] }).list
        : Array.isArray(raw)
          ? (raw as (CategoryOption & { is_active?: boolean })[])
          : [];
      const list = allCats.filter((c) => c.is_active !== false);
      setCategories(list);
      if (list.length === 1) {
        setSimpleCategoryId(list[0]._id);
        setSimpleCategoryQuery(list[0].name);
        setMatrixCategoryId(list[0]._id);
        setMatrixCategoryQuery(list[0].name);
      }
    } catch {
      try {
        const fallback = await api.get<unknown>('/categories/options');
        const list = Array.isArray(fallback.data) ? (fallback.data as CategoryOption[]) : [];
        setCategories(list);
      } catch {
        setCategories([]);
      }
    } finally {
      setCategoriesLoaded(true);
    }
  }, [branchId]);

  useEffect(() => {
    void loadCategories();
  }, [loadCategories, branchId]);

  useEffect(() => {
    if (formModalOpen) {
      void loadCategories();
    }
  }, [formModalOpen, loadCategories]);

  const loadItems = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const filters: Record<string, unknown> = {};
      if (appliedSearch.trim()) {
        const safe = escapeRegex(appliedSearch.trim());
        filters.$or = [
          { name: { $regex: safe, $options: 'i' } },
          { barcode_id: { $regex: safe, $options: 'i' } },
          { sku: { $regex: safe, $options: 'i' } },
          { itemid: { $regex: safe, $options: 'i' } },
          { variant_parent_name: { $regex: safe, $options: 'i' } },
          { variant_value: { $regex: safe, $options: 'i' } },
        ];
      }
      if (stockFilter !== 'all') {
        filters.stockLevel = stockFilter;
      }
      if (categoryFilter) {
        filters.category_id = categoryFilter;
      }
      if (familyFilterId) {
        filters.variant_group_id = familyFilterId;
      }

      const res = await api.get<ItemsListResponse>('/items', {
        page,
        limit: pageSize,
        sort: sortBy,
        include_summary: 'true',
        filters: Object.keys(filters).length > 0 ? JSON.stringify(filters) : undefined,
      });
      const payload = res.data;
      setItems(Array.isArray(payload?.list) ? payload.list : []);
      setTotalItems(Number(payload?.total ?? 0));
      setTotalPages(Math.max(1, Number(payload?.total_pages ?? 1)));
      if (payload?.summary) {
        setSummary(payload.summary);
      }
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Could not load garments catalogue.';
      setError(msg);
      setItems([]);
    } finally {
      setLoading(false);
    }
  }, [page, pageSize, sortBy, appliedSearch, stockFilter, categoryFilter, familyFilterId, branchId]);

  useEffect(() => {
    void loadItems();
  }, [loadItems]);

  useRealtimeRefresh(() => {
    void loadItems();
    void loadCategories();
  });

  const handleSearchKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      setPage(1);
      setAppliedSearch(searchInput.trim());
    }
  };

  const handleApplySearch = () => {
    setPage(1);
    setAppliedSearch(searchInput.trim());
  };

  const handleClearFilters = () => {
    setSearchInput('');
    setAppliedSearch('');
    setStockFilter('all');
    setCategoryFilter('');
    setFamilyFilterId(null);
    setFamilyFilterName(null);
    setSortBy('recent');
    setPage(1);
  };

  const openSimpleAddModal = () => {
    setEditingItem(null);
    setFormMode('simple');
    setFormError(null);
    setMatrixError(null);
    setMatrixCreatedInfo(null);
    setSimpleName('');
    setSimpleSellingPrice('');
    setSimpleCostPrice('');
    const existingBarcodes = new Set<string>(
      items.map((it) => (it.barcode_id || '').trim()).filter(Boolean)
    );
    setSimpleBarcode(generateSuggestedBarcode(existingBarcodes));
    setSimpleOpeningStock('');
    setSimpleTrackInventory(true);
    setSimpleDescription('');
    setSimpleImage('');
    setSimpleTouched({});
    if (categories.length === 1) {
      setSimpleCategoryId(categories[0]._id);
      setSimpleCategoryQuery(categories[0].name);
    } else {
      setSimpleCategoryId('');
      setSimpleCategoryQuery('');
    }
    setFormModalOpen(true);
  };

  const openMatrixModal = () => {
    setEditingItem(null);
    setFormMode('matrix');
    setFormError(null);
    setMatrixError(null);
    setMatrixCreatedInfo(null);
    setMatrixProductName('');
    setMatrixColorsInput('White, Black');
    setMatrixSizesInput('S, M, L');
    setMatrixBaseSelling('');
    setMatrixBaseCost('');
    setMatrixTrackInventory(true);
    setMatrixImage('');
    setMatrixTouched({});
    setMatrixCells([]);
    setMatrixStep('setup');
    if (categories.length === 1) {
      setMatrixCategoryId(categories[0]._id);
      setMatrixCategoryQuery(categories[0].name);
    } else {
      setMatrixCategoryId('');
      setMatrixCategoryQuery('');
    }
    setFormModalOpen(true);
  };

  const openEditModal = (item: GarmentItem) => {
    setEditingItem(item);
    setFormMode('simple');
    setFormError(null);
    setSimpleName(item.name || '');
    setSimpleSellingPrice(
      item.selling_price !== undefined && item.selling_price !== null
        ? String(item.selling_price)
        : ''
    );
    const cost = item.company_price ?? item.cost_price;
    setSimpleCostPrice(cost !== undefined && cost !== null ? String(cost) : '');
    setSimpleBarcode(item.barcode_id || '');
    setSimpleOpeningStock(
      item.available_quantity !== undefined && item.available_quantity !== null
        ? String(item.available_quantity)
        : ''
    );
    setSimpleTrackInventory(isTracked(item));
    setSimpleCategoryId(item.category_id || '');
    setSimpleCategoryQuery(item.category_name || '');
    setSimpleDescription(item.description || '');
    setSimpleImage(item.image || '');
    setSimpleTouched({});
    setFormModalOpen(true);
  };

  const handleProductImageUpload = async (
    e: ChangeEvent<HTMLInputElement>,
    target: 'simple' | 'matrix'
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploadingImage(true);
    try {
      const uploaded = await uploadMediaImage(file, 'garments/products');
      if (target === 'simple') {
        setSimpleImage(uploaded.url);
      } else {
        setMatrixImage(uploaded.url);
      }
      onToast?.('Image uploaded', 'Product photo attached.', 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not upload image.';
      onToast?.('Upload failed', msg, 'danger');
    } finally {
      setUploadingImage(false);
    }
  };

  const simpleErrors = useMemo(
    () => ({
      name: validateRequiredText(simpleName, 'Garment name', 2),
      selling: validateNonNegativeNumber(simpleSellingPrice, 'Selling price', true),
      cost: validateNonNegativeNumber(simpleCostPrice, 'Cost price', false),
      stock: editingItem
        ? null
        : validateNonNegativeNumber(simpleOpeningStock, 'Opening stock', false),
    }),
    [simpleName, simpleSellingPrice, simpleCostPrice, simpleOpeningStock, editingItem]
  );

  const matrixErrors = useMemo(
    () => ({
      name: validateRequiredText(matrixProductName, 'Product family name', 2),
      colors: validateRequiredText(matrixColorsInput, 'Colors', 1),
      sizes: validateRequiredText(matrixSizesInput, 'Sizes', 1),
      selling: validateNonNegativeNumber(matrixBaseSelling, 'Base selling price', true),
      cost: validateNonNegativeNumber(matrixBaseCost, 'Base cost price', false),
    }),
    [matrixProductName, matrixColorsInput, matrixSizesInput, matrixBaseSelling, matrixBaseCost]
  );

  const handleSaveSimpleItem = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setFormError(null);
    setSimpleTouched({ name: true, selling: true, cost: true, stock: true });
    if (hasValidationErrors(simpleErrors)) {
      return;
    }

    const trimmedName = simpleName.trim();
    const sellingNum = Number(simpleSellingPrice);
    const costNum = simpleCostPrice.trim() ? Number(simpleCostPrice) : undefined;
    const stockNum = simpleOpeningStock.trim() ? Number(simpleOpeningStock) : 0;

    setSavingItem(true);
    try {
      const matchedCat = categories.find(
        (c) =>
          c._id === simpleCategoryId ||
          c.name.trim().toLowerCase() === simpleCategoryQuery.trim().toLowerCase()
      );

      const payload: Record<string, unknown> = {
        name: trimmedName,
        selling_price: sellingNum,
        ...(costNum !== undefined ? { company_price: costNum } : {}),
        ...(simpleBarcode.trim() ? { barcode_id: simpleBarcode.trim() } : {}),
        ...(matchedCat
          ? { category_id: matchedCat._id, category_name: matchedCat.name }
          : {}),
        ...(simpleDescription.trim() ? { description: simpleDescription.trim() } : {}),
        image: simpleImage.trim() || '',
        track_inventory: simpleTrackInventory,
        inventory: simpleTrackInventory,
      };

      if (editingItem) {
        await api.put(`/items/${editingItem._id}/details`, payload);
        onToast?.('Garment updated', `${trimmedName} saved.`, 'success');
      } else {
        payload.available_quantity = stockNum;
        payload.quantity = stockNum;
        await api.post('/items', payload);
        onToast?.('Garment added', `${trimmedName} is ready for billing.`, 'success');
      }

      setFormModalOpen(false);
      await loadItems();
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Could not save garment item.';
      setFormError(msg);
    } finally {
      setSavingItem(false);
    }
  };

  const handleGenerateMatrixGrid = () => {
    setMatrixError(null);
    setMatrixCreatedInfo(null);
    const parent = matrixProductName.trim();
    if (!parent) {
      setMatrixError('Enter a product name before generating the Color × Size grid.');
      return;
    }

    const parsedColors = parseAxisValues(matrixColorsInput);
    if (parsedColors.duplicate) {
      setMatrixError(`Color "${parsedColors.duplicate}" appears more than once.`);
      return;
    }
    if (parsedColors.values.length === 0) {
      setMatrixError('Enter at least one color (comma-separated, e.g. White, Black).');
      return;
    }

    const parsedSizes = parseAxisValues(matrixSizesInput);
    if (parsedSizes.duplicate) {
      setMatrixError(`Size "${parsedSizes.duplicate}" appears more than once.`);
      return;
    }
    if (parsedSizes.values.length === 0) {
      setMatrixError('Enter at least one size (comma-separated, e.g. S, M, L).');
      return;
    }

    const totalCount = parsedColors.values.length * parsedSizes.values.length;
    if (totalCount > 100) {
      setMatrixError(`Grid has ${totalCount} variants. Maximum allowed per matrix is 100.`);
      return;
    }

    const baseSelling = matrixBaseSelling.trim();
    if (!baseSelling || !Number.isFinite(Number(baseSelling)) || Number(baseSelling) < 0) {
      setMatrixError('Enter a valid non-negative Base Selling Price in PKR.');
      return;
    }
    const baseCost = matrixBaseCost.trim();
    if (baseCost && (!Number.isFinite(Number(baseCost)) || Number(baseCost) < 0)) {
      setMatrixError('Base Cost Price must be a non-negative number.');
      return;
    }

    const prefix = suggestCodePrefix(parent);
    const usedBarcodes = new Set<string>(
      items.map((it) => (it.barcode_id || '').trim()).filter(Boolean)
    );
    const nextCells: MatrixCellDraft[] = [];
    let idx = 1;
    for (const color of parsedColors.values) {
      for (const size of parsedSizes.values) {
        const colorCode = color.replace(/[^A-Za-z0-9]/g, '').slice(0, 3).toUpperCase() || 'CLR';
        const sizeCode = size.replace(/[^A-Za-z0-9]/g, '').slice(0, 3).toUpperCase() || 'SZ';
        const seq = String(idx).padStart(2, '0');
        nextCells.push({
          key: `${color}::${size}`,
          color,
          size,
          sku: `${prefix}-${colorCode}-${sizeCode}-${seq}`,
          barcode_id: generateSuggestedBarcode(usedBarcodes),
          selling_price: baseSelling,
          company_price: baseCost,
          available_quantity: matrixTrackInventory ? '0' : '',
        });
        idx += 1;
      }
    }

    setMatrixCells(nextCells);
    setMatrixStep('setup');
  };

  const updateMatrixCell = (index: number, field: keyof MatrixCellDraft, value: string) => {
    setMatrixCells((prev) =>
      prev.map((cell, idx) => (idx === index ? { ...cell, [field]: value } : cell))
    );
  };

  const handleRandomizeAllMatrixBarcodes = () => {
    const usedBarcodes = new Set<string>(
      items.map((it) => (it.barcode_id || '').trim()).filter(Boolean)
    );
    setMatrixCells((prev) =>
      prev.map((cell) => ({
        ...cell,
        barcode_id: generateSuggestedBarcode(usedBarcodes),
      }))
    );
  };

  const handleRandomizeCellBarcode = (index: number) => {
    const usedBarcodes = new Set<string>([
      ...items.map((it) => (it.barcode_id || '').trim()).filter(Boolean),
      ...matrixCells
        .filter((_, idx) => idx !== index)
        .map((c) => c.barcode_id.trim())
        .filter(Boolean),
    ]);
    updateMatrixCell(index, 'barcode_id', generateSuggestedBarcode(usedBarcodes));
  };

  const validateMatrixCells = (): string | null => {
    if (matrixCells.length === 0) {
      return 'Generate the Color × Size grid first.';
    }
    const seenSkus = new Map<string, string>();
    const seenBarcodes = new Map<string, string>();

    for (let i = 0; i < matrixCells.length; i += 1) {
      const cell = matrixCells[i];
      const label = `${cell.color} / ${cell.size}`;
      const sell = Number(cell.selling_price);
      if (!cell.selling_price.trim() || !Number.isFinite(sell) || sell < 0) {
        return `${label}: selling price must be 0 or greater.`;
      }
      if (cell.company_price.trim()) {
        const cost = Number(cell.company_price);
        if (!Number.isFinite(cost) || cost < 0) {
          return `${label}: cost price cannot be negative.`;
        }
      }
      if (matrixTrackInventory && cell.available_quantity.trim()) {
        const qty = Number(cell.available_quantity);
        if (!Number.isFinite(qty) || qty < 0) {
          return `${label}: opening stock cannot be negative.`;
        }
      }
      const sku = cell.sku.trim();
      if (sku) {
        const skuKey = sku.toLowerCase();
        if (seenSkus.has(skuKey)) {
          return `Duplicate SKU "${sku}" in ${label} and ${seenSkus.get(skuKey)}.`;
        }
        seenSkus.set(skuKey, label);
      }
      const barcode = cell.barcode_id.trim();
      if (barcode) {
        const bKey = barcode.toLowerCase();
        if (seenBarcodes.has(bKey)) {
          return `Duplicate Barcode "${barcode}" in ${label} and ${seenBarcodes.get(bKey)}.`;
        }
        seenBarcodes.set(bKey, label);
      }
    }
    return null;
  };

  const handleProceedMatrixReview = () => {
    const validationErr = validateMatrixCells();
    if (validationErr) {
      setMatrixError(validationErr);
      return;
    }
    setMatrixError(null);
    setMatrixStep('review');
  };

  const handleConfirmCreateMatrix = async () => {
    const validationErr = validateMatrixCells();
    if (validationErr) {
      setMatrixError(validationErr);
      setMatrixStep('setup');
      return;
    }

    setSavingItem(true);
    setMatrixError(null);
    try {
      const colors = parseAxisValues(matrixColorsInput).values;
      const sizes = parseAxisValues(matrixSizesInput).values;
      const matchedCat = categories.find(
        (c) =>
          c._id === matrixCategoryId ||
          c.name.trim().toLowerCase() === matrixCategoryQuery.trim().toLowerCase()
      );

      const payload = {
        variant_parent_name: matrixProductName.trim(),
        colors,
        sizes,
        base: {
          ...(matchedCat ? { category_id: matchedCat._id, category_name: matchedCat.name } : {}),
          selling_price: Number(matrixBaseSelling),
          ...(matrixBaseCost.trim() ? { company_price: Number(matrixBaseCost) } : {}),
          ...(matrixImage.trim() ? { image: matrixImage.trim() } : {}),
          track_inventory: matrixTrackInventory,
          inventory: matrixTrackInventory,
        },
        cells: matrixCells.map((cell) => ({
          color: cell.color,
          size: cell.size,
          ...(cell.sku.trim() ? { sku: cell.sku.trim() } : {}),
          ...(cell.barcode_id.trim() ? { barcode_id: cell.barcode_id.trim() } : {}),
          selling_price: Number(cell.selling_price),
          ...(cell.company_price.trim() ? { company_price: Number(cell.company_price) } : {}),
          available_quantity: matrixTrackInventory
            ? Number(cell.available_quantity || 0)
            : 0,
        })),
      };

      const res = await api.post<{
        variant_group_id: string;
        variant_parent_name: string;
        count: number;
        colors: string[];
        sizes: string[];
      }>('/items/createMatrix', payload);

      const created = res.data;
      setMatrixCreatedInfo(created);
      onToast?.(
        'Garment matrix created',
        `${created.count} Color × Size variants saved for ${created.variant_parent_name}.`,
        'success'
      );
      await loadItems();
    } catch (err) {
      if (err instanceof ApiError) {
        const extraData = err.data as { rollback_status?: string } | undefined;
        const rollbackSuffix = extraData?.rollback_status
          ? ` (Rollback: ${extraData.rollback_status})`
          : '';
        setMatrixError(`${err.message}${rollbackSuffix}`);
      } else {
        setMatrixError('Could not create Color × Size matrix.');
      }
      setMatrixStep('setup');
    } finally {
      setSavingItem(false);
    }
  };

  const openViewModal = async (item: GarmentItem) => {
    setViewingItem(item);
    setFamilyMembers([]);
    if (item.variant_group_id) {
      setLoadingFamily(true);
      try {
        const res = await api.get<unknown>('/items/family', { group_id: item.variant_group_id });
        const raw = res.data;
        const members = Array.isArray(raw)
          ? (raw as GarmentItem[])
          : Array.isArray((raw as { items?: GarmentItem[] })?.items)
            ? (raw as { items: GarmentItem[] }).items
            : Array.isArray((raw as { list?: GarmentItem[] })?.list)
              ? (raw as { list: GarmentItem[] }).list
              : [];
        setFamilyMembers(members);
      } catch {
        setFamilyMembers([]);
      } finally {
        setLoadingFamily(false);
      }
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await api.delete('/items/delete', { data: [deleteTarget._id] });
      onToast?.('Garment deleted', `${deleteTarget.name} removed from catalogue.`, 'success');
      setDeleteTarget(null);
      await loadItems();
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Could not delete garment item.';
      onToast?.('Delete failed', msg, 'danger');
    } finally {
      setDeleting(false);
    }
  };

  const formDialogProps = useModalDialog(
    formModalOpen,
    () => setFormModalOpen(false),
    savingItem
  );
  const viewDialogProps = useModalDialog(
    Boolean(viewingItem),
    () => setViewingItem(null),
    false
  );

  const matrixTotalOpeningUnits = useMemo(
    () =>
      matrixCells.reduce((sum, cell) => {
        const qty = Number(cell.available_quantity || 0);
        return sum + (Number.isFinite(qty) ? qty : 0);
      }, 0),
    [matrixCells]
  );

  const startIndex = totalItems === 0 ? 0 : (page - 1) * pageSize + 1;
  const endIndex = Math.min(page * pageSize, totalItems);

  return (
    <div className="flex flex-col gap-[var(--density-section-gap)]">
      {/* Header Row */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <h1 className="text-lg font-semibold tracking-tight sm:text-xl">Garments &amp; Stock</h1>
          <p className="mt-0.5 text-xs" style={{ color: 'var(--corbel-muted-fg)' }}>
            Manage products, prices, and stock.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void loadItems()}
            disabled={loading}
            aria-label="Refresh garments list"
            className="corbel-btn-secondary h-9 min-h-0 px-3 text-xs"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span className="hidden sm:inline">Refresh</span>
          </button>

          {canCategories && (
            <button
              type="button"
              onClick={() => onNavigate?.('categories')}
              className="corbel-btn-secondary h-9 min-h-0 px-3 text-xs"
            >
              <Tags className="h-3.5 w-3.5" aria-hidden="true" />
              Categories
            </button>
          )}

          {canWrite && (
            <>
              <button
                type="button"
                onClick={openMatrixModal}
                className="corbel-btn-secondary h-9 min-h-0 px-3 text-xs"
              >
                <Grid3X3 className="h-3.5 w-3.5" aria-hidden="true" />
                Color × Size Matrix
              </button>
              <button
                type="button"
                onClick={openSimpleAddModal}
                className="corbel-btn-primary h-9 min-h-0 px-3.5 text-xs"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                Add Garment
              </button>
            </>
          )}
        </div>
      </div>

      {categoriesLoaded && categories.length === 0 && canCategories && (
        <PrerequisiteBanner
          stepLabel="Step 1 · Categories"
          title="Create a category first before adding garments"
          description="Organise your catalogue by Lawn, Kurtas, Denim, or Kidswear so POS filtering and reports stay structured."
          actionLabel="Create Category"
          onAction={() => onNavigate?.('categories')}
        />
      )}

      {/* KPI Summary Strip */}
      {summary && (
        <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
          <button
            type="button"
            onClick={() => {
              setStockFilter('all');
              setPage(1);
            }}
            className="corbel-kpi cursor-pointer py-2.5 px-3.5 text-left transition-colors hover:border-[var(--corbel-primary)]"
            style={stockFilter === 'all' ? { borderColor: 'var(--corbel-primary)' } : undefined}
          >
            <span className="text-xs font-medium" style={{ color: 'var(--corbel-muted-fg)' }}>
              Matching SKUs
            </span>
            <span className="text-xl font-semibold tracking-tight tabular-nums">
              {summary.total}
            </span>
          </button>
          <button
            type="button"
            onClick={() => {
              setStockFilter((prev) => (prev === 'low' ? 'all' : 'low'));
              setPage(1);
            }}
            className="corbel-kpi cursor-pointer py-2.5 px-3.5 text-left transition-colors hover:border-[var(--corbel-primary)]"
            style={stockFilter === 'low' ? { borderColor: 'var(--corbel-warning)' } : undefined}
          >
            <span className="text-xs font-medium" style={{ color: 'var(--corbel-muted-fg)' }}>
              Low Stock
            </span>
            <span
              className="text-xl font-semibold tracking-tight tabular-nums"
              style={{ color: summary.low > 0 ? 'var(--corbel-warning)' : 'var(--corbel-fg)' }}
            >
              {summary.low}
            </span>
          </button>
          <button
            type="button"
            onClick={() => {
              setStockFilter((prev) => (prev === 'out' ? 'all' : 'out'));
              setPage(1);
            }}
            className="corbel-kpi cursor-pointer py-2.5 px-3.5 text-left transition-colors hover:border-[var(--corbel-primary)]"
            style={stockFilter === 'out' ? { borderColor: 'var(--corbel-danger)' } : undefined}
          >
            <span className="text-xs font-medium" style={{ color: 'var(--corbel-muted-fg)' }}>
              Out of Stock
            </span>
            <span
              className="text-xl font-semibold tracking-tight tabular-nums"
              style={{ color: summary.out > 0 ? 'var(--corbel-danger)' : 'var(--corbel-fg)' }}
            >
              {summary.out}
            </span>
          </button>
          {canReports ? (
            <button
              type="button"
              onClick={() => onNavigate?.('reports')}
              className="corbel-kpi cursor-pointer py-2.5 px-3.5 text-left transition-colors hover:border-[var(--corbel-primary)]"
            >
              <span className="text-xs font-medium" style={{ color: 'var(--corbel-muted-fg)' }}>
                Inactive
              </span>
              <span className="text-xl font-semibold tracking-tight tabular-nums">
                {summary.inactive}
              </span>
            </button>
          ) : (
            <div className="corbel-kpi py-2.5 px-3.5 text-left">
              <span className="text-xs font-medium" style={{ color: 'var(--corbel-muted-fg)' }}>
                Inactive
              </span>
              <span className="text-xl font-semibold tracking-tight tabular-nums">
                {summary.inactive}
              </span>
            </div>
          )}
        </div>
      )}

      {/* Filter Toolbar */}
      <div className="corbel-pane flex flex-col gap-3">
        <div className="flex flex-col gap-2.5 lg:flex-row lg:items-center lg:justify-between">
          <div className="relative flex flex-1 items-center gap-2">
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
                placeholder="Search garment name, barcode, SKU, or color/size..."
                aria-label="Search garments"
                className="corbel-input pl-9"
              />
            </div>
            <button
              type="button"
              onClick={handleApplySearch}
              className="corbel-btn-secondary shrink-0 px-3 text-xs"
            >
              Search
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div role="tablist" aria-label="Stock filter" className="corbel-pill-track">
              {(
                [
                  { id: 'all', label: 'All' },
                  { id: 'low', label: 'Low Stock' },
                  { id: 'out', label: 'Out' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  role="tab"
                  aria-selected={stockFilter === opt.id}
                  onClick={() => {
                    setStockFilter(opt.id);
                    setPage(1);
                  }}
                  className="corbel-pill-tab"
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <select
              aria-label="Category filter"
              value={categoryFilter}
              onChange={(e) => {
                setCategoryFilter(e.target.value);
                setPage(1);
              }}
              className="corbel-input w-auto min-w-[9rem]"
            >
              <option value="">All Categories</option>
              {categories.map((cat) => (
                <option key={cat._id} value={cat._id}>
                  {cat.name}
                </option>
              ))}
            </select>

            <select
              aria-label="Sort garments"
              value={sortBy}
              onChange={(e) => {
                setSortBy(e.target.value as ItemSortOption);
                setPage(1);
              }}
              className="corbel-input w-auto min-w-[9.5rem]"
            >
              <option value="recent">Recent first</option>
              <option value="name">Name (A–Z)</option>
              <option value="price_desc">Price: High to Low</option>
              <option value="price_asc">Price: Low to High</option>
              <option value="stock_asc">Stock: Low to High</option>
              <option value="stock_desc">Stock: High to Low</option>
            </select>
          </div>
        </div>

        {familyFilterId && (
          <div
            className="flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs"
            style={{
              backgroundColor: 'var(--corbel-accent-soft)',
              borderColor: 'var(--corbel-border)',
            }}
          >
            <span className="flex items-center gap-1.5 font-medium">
              <Layers className="h-3.5 w-3.5" aria-hidden="true" />
              Viewing variant family: {familyFilterName || familyFilterId}
            </span>
            <button
              type="button"
              onClick={() => {
                setFamilyFilterId(null);
                setFamilyFilterName(null);
                setPage(1);
              }}
              className="font-medium underline"
            >
              Show all items
            </button>
          </div>
        )}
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
            onClick={() => void loadItems()}
            className="corbel-btn-secondary h-8 min-h-0 px-3 text-xs"
          >
            Retry
          </button>
        </div>
      )}

      {/* Items List Pane */}
      <div className="corbel-pane">
        {loading && items.length === 0 ? (
          <div className="space-y-3 py-4">
            {[1, 2, 3, 4, 5].map((n) => (
              <div
                key={n}
                className="h-12 animate-pulse rounded-lg"
                style={{ backgroundColor: 'var(--corbel-muted)' }}
              />
            ))}
          </div>
        ) : items.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-3 py-10 text-center">
            <Package className="h-9 w-9" style={{ color: 'var(--corbel-muted-fg)' }} aria-hidden="true" />
            <div>
              <p className="text-sm font-medium">No garments match your current view</p>
              <p className="mt-0.5 text-xs" style={{ color: 'var(--corbel-muted-fg)' }}>
                Add a simple garment or generate a Color × Size matrix to start billing.
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2">
              {(appliedSearch || stockFilter !== 'all' || categoryFilter || familyFilterId) && (
                <button
                  type="button"
                  onClick={handleClearFilters}
                  className="corbel-btn-secondary h-9 min-h-0 px-3 text-xs"
                >
                  Clear filters
                </button>
              )}
              {canCategories && (
            <button
              type="button"
              onClick={() => onNavigate?.('categories')}
              className="corbel-btn-secondary h-9 min-h-0 px-3 text-xs"
            >
              <Tags className="h-3.5 w-3.5" aria-hidden="true" />
              Categories
            </button>
          )}

          {canWrite && (
                <button
                  type="button"
                  onClick={openSimpleAddModal}
                  className="corbel-btn-primary h-9 min-h-0 px-3.5 text-xs"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  Add Garment
                </button>
              )}
            </div>
          </div>
        ) : (
          <>
            {/* Desktop Table (<=5 columns + Actions) */}
            <div className="hidden overflow-x-auto md:block" tabIndex={0} role="region" aria-label="Garments inventory table">
              <table className="w-full border-collapse text-left text-sm">
                <thead>
                  <tr
                    className="border-b text-xs uppercase tracking-wider"
                    style={{
                      borderColor: 'var(--corbel-border)',
                      color: 'var(--corbel-muted-fg)',
                    }}
                  >
                    <th className="py-2.5 pr-3 font-medium">Garment</th>
                    <th className="px-3 py-2.5 font-medium">SKU / Barcode</th>
                    <th className="px-3 py-2.5 text-right font-medium">Selling (PKR)</th>
                    <th className="px-3 py-2.5 font-medium">Stock</th>
                    <th className="py-2.5 pl-3 text-right font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y" style={{ borderColor: 'var(--corbel-border)' }}>
                  {items.map((item) => {
                    const stock = getStockBadge(item);
                    const sku = item.sku || item.itemid || item.sku_id || '—';
                    return (
                      <tr
                        key={item._id}
                        className="hover:bg-[var(--corbel-muted)]/55"
                        style={{ borderColor: 'var(--corbel-border)' }}
                      >
                        <td className="py-[var(--density-row-py)] pr-3">
                          <div className="flex items-center gap-2.5">
                            <SafeImage
                              src={item.image}
                              alt={item.name}
                              fallbackVariant="product"
                              className="h-9 w-9 shrink-0 rounded-lg border"
                            />
                            <div className="flex min-w-0 flex-col gap-0.5">
                              <span className="font-medium">{item.name}</span>
                            <div className="flex flex-wrap items-center gap-1.5 text-xs" style={{ color: 'var(--corbel-muted-fg)' }}>
                              {item.variant_value && (
                                <span
                                  className="rounded px-1.5 py-0.5 text-[11px] font-medium"
                                  style={{
                                    backgroundColor: 'var(--corbel-accent-soft)',
                                    color: 'var(--corbel-fg)',
                                  }}
                                >
                                  {item.variant_value}
                                </span>
                              )}
                              {item.category_name && <span>{item.category_name}</span>}
                            </div>
                          </div>
                          </div>
                        </td>
                        <td className="px-3 py-[var(--density-row-py)]">
                          <div className="flex flex-col text-xs tabular-nums">
                            <span className="font-mono-num font-medium">{sku}</span>
                            {item.barcode_id && (
                              <span style={{ color: 'var(--corbel-muted-fg)' }}>
                                {item.barcode_id}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-3 py-[var(--density-row-py)] text-right font-medium tabular-nums">
                          {formatPKR(item.selling_price ?? 0)}
                        </td>
                        <td className="px-3 py-[var(--density-row-py)]">
                          <span
                            className="inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium tabular-nums"
                            style={{ backgroundColor: stock.bg, color: stock.fg }}
                          >
                            {stock.label}
                          </span>
                        </td>
                        <td className="py-[var(--density-row-py)] pl-3 text-right">
                          <div className="inline-flex items-center justify-end gap-1">
                            <button
                              type="button"
                              onClick={() => void openViewModal(item)}
                              aria-label={`View ${item.name}`}
                              className="flex h-8 w-8 items-center justify-center rounded-lg border hover:bg-[var(--corbel-muted)]"
                              style={{ borderColor: 'var(--corbel-border)' }}
                            >
                              <Eye className="h-3.5 w-3.5" />
                            </button>
                            {canCategories && (
            <button
              type="button"
              onClick={() => onNavigate?.('categories')}
              className="corbel-btn-secondary h-9 min-h-0 px-3 text-xs"
            >
              <Tags className="h-3.5 w-3.5" aria-hidden="true" />
              Categories
            </button>
          )}

          {canWrite && (
                              <button
                                type="button"
                                onClick={() => openEditModal(item)}
                                aria-label={`Edit ${item.name}`}
                                className="flex h-8 w-8 items-center justify-center rounded-lg border hover:bg-[var(--corbel-muted)]"
                                style={{ borderColor: 'var(--corbel-border)' }}
                              >
                                <Edit3 className="h-3.5 w-3.5" />
                              </button>
                            )}
                            {canDelete && (
                              <button
                                type="button"
                                onClick={() => setDeleteTarget(item)}
                                aria-label={`Delete ${item.name}`}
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
              {items.map((item) => {
                const stock = getStockBadge(item);
                const sku = item.sku || item.itemid || item.sku_id || '—';
                return (
                  <div
                    key={item._id}
                    data-list-item="true"
                    className="rounded-xl border p-3.5"
                    style={{
                      borderColor: 'var(--corbel-border)',
                      backgroundColor: 'var(--corbel-card-elevated)',
                    }}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex min-w-0 items-start gap-2.5">
                        <SafeImage
                          src={item.image}
                          alt={item.name}
                          fallbackVariant="product"
                          className="h-9 w-9 shrink-0 rounded-lg border"
                        />
                        <div className="min-w-0">
                          <p className="truncate text-sm font-semibold">{item.name}</p>
                          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs" style={{ color: 'var(--corbel-muted-fg)' }}>
                            {item.variant_value && (
                              <span
                                className="rounded px-1.5 py-0.5 text-[11px] font-medium"
                                style={{
                                  backgroundColor: 'var(--corbel-accent-soft)',
                                  color: 'var(--corbel-fg)',
                                }}
                              >
                                {item.variant_value}
                              </span>
                            )}
                            {item.category_name && <span>{item.category_name}</span>}
                          </div>
                        </div>
                      </div>
                      <span
                        className="shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium tabular-nums"
                        style={{ backgroundColor: stock.bg, color: stock.fg }}
                      >
                        {stock.label}
                      </span>
                    </div>

                    <div className="mt-3 flex items-center justify-between gap-2 border-t pt-2.5" style={{ borderColor: 'var(--corbel-border)' }}>
                      <div>
                        <p className="text-sm font-semibold tabular-nums">
                          {formatPKR(item.selling_price ?? 0)}
                        </p>
                        <p className="font-mono-num text-[11px]" style={{ color: 'var(--corbel-muted-fg)' }}>
                          {sku}{item.barcode_id ? ` · ${item.barcode_id}` : ''}
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => void openViewModal(item)}
                          aria-label={`View ${item.name}`}
                          className="corbel-btn-secondary h-9 min-h-0 px-2.5 text-xs"
                        >
                          <Eye className="h-3.5 w-3.5" />
                        </button>
                        {canCategories && (
            <button
              type="button"
              onClick={() => onNavigate?.('categories')}
              className="corbel-btn-secondary h-9 min-h-0 px-3 text-xs"
            >
              <Tags className="h-3.5 w-3.5" aria-hidden="true" />
              Categories
            </button>
          )}

          {canWrite && (
                          <button
                            type="button"
                            onClick={() => openEditModal(item)}
                            aria-label={`Edit ${item.name}`}
                            className="corbel-btn-secondary h-9 min-h-0 px-2.5 text-xs"
                          >
                            <Edit3 className="h-3.5 w-3.5" />
                          </button>
                        )}
                        {canDelete && (
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(item)}
                            aria-label={`Delete ${item.name}`}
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
      </div>

      {/* Add / Edit Modal (Simple Item Mode + Color x Size Matrix Mode) */}
      <dialog
        {...formDialogProps}
        aria-labelledby={formTitleId}
        className="m-auto"
        style={
          formMode === 'matrix'
            ? { maxWidth: 'min(56rem, calc(100vw - 1.5rem))' }
            : undefined
        }
      >
        <div className="flex max-h-[90svh] flex-col">
          <div
            className="flex items-center justify-between gap-3 border-b px-5 py-4"
            style={{ borderColor: 'var(--corbel-border)' }}
          >
            <div className="min-w-0">
              <h1 id={formTitleId} className="text-base font-semibold tracking-tight">
                {editingItem
                  ? `Edit ${editingItem.name}`
                  : formMode === 'matrix'
                    ? 'Color × Size Garment Matrix'
                    : 'Add Garment Item'}
              </h1>
              {!editingItem && (
                <div role="tablist" aria-label="Item creation mode" className="corbel-pill-track mt-2">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={formMode === 'simple'}
                    onClick={() => {
                      setFormMode('simple');
                      setFormError(null);
                    }}
                    className="corbel-pill-tab"
                  >
                    Simple Item
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={formMode === 'matrix'}
                    onClick={() => {
                      setFormMode('matrix');
                      setMatrixError(null);
                    }}
                    className="corbel-pill-tab"
                  >
                    Color × Size Matrix
                  </button>
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={() => setFormModalOpen(false)}
              disabled={savingItem}
              aria-label="Close modal"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg hover:bg-[var(--corbel-muted)]"
              style={{ color: 'var(--corbel-muted-fg)' }}
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="overflow-y-auto p-5">
            {categoriesLoaded && categories.length === 0 && canCategories && (
              <div className="mb-4">
                <PrerequisiteBanner
                  compact
                  title="No categories found yet"
                  description="Create a category first so your garments are easy to filter at POS."
                  actionLabel="Create Category"
                  onAction={() => {
                    setFormModalOpen(false);
                    onNavigate?.('categories');
                  }}
                />
              </div>
            )}
            {formMode === 'simple' ? (
              <form onSubmit={handleSaveSimpleItem} className="flex flex-col gap-4" noValidate>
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

                {/* 1. Essentials */}
                <div className="flex flex-col gap-3">
                  <p className="text-[11px] font-semibold uppercase tracking-wider" style={{ color: 'var(--corbel-muted-fg)' }}>
                    1. Essentials
                  </p>

                  <div className="corbel-field flex flex-col gap-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <label htmlFor="simple-category" className="text-xs font-medium">
                        Category (optional)
                      </label>
                      {canCategories && (
                        <button
                          type="button"
                          onClick={() => {
                            setFormModalOpen(false);
                            onNavigate?.('categories');
                          }}
                          className="text-[11px] font-medium underline"
                          style={{ color: 'var(--corbel-muted-fg)' }}
                        >
                          + Manage Categories
                        </button>
                      )}
                    </div>
                    <select
                      id="simple-category"
                      value={simpleCategoryId}
                      onChange={(e) => {
                        const selectedId = e.target.value;
                        setSimpleCategoryId(selectedId);
                        const match = categories.find((c) => c._id === selectedId);
                        setSimpleCategoryQuery(match ? match.name : '');
                      }}
                      className="corbel-input"
                    >
                      <option value="">Uncategorized</option>
                      {categories.map((cat) => (
                        <option key={cat._id} value={cat._id}>
                          {cat.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div className="corbel-field flex flex-col gap-1.5">
                      <label htmlFor="simple-item-name" className="text-xs font-medium">
                        Garment Name *
                      </label>
                      <input
                        id="simple-item-name"
                        type="text"
                        required
                        autoFocus
                        value={simpleName}
                        aria-invalid={Boolean(simpleTouched.name && simpleErrors.name)}
                        onChange={(e) => {
                          setSimpleName(e.target.value);
                          setSimpleTouched((prev) => ({ ...prev, name: true }));
                        }}
                        onBlur={() => setSimpleTouched((prev) => ({ ...prev, name: true }))}
                        placeholder="e.g. Men's Cotton Polo Shirt"
                        className="corbel-input"
                      />
                      {simpleTouched.name && simpleErrors.name && (
                        <p className="text-[11px]" style={{ color: 'var(--corbel-danger)' }}>
                          {simpleErrors.name}
                        </p>
                      )}
                    </div>

                    <div className="corbel-field flex flex-col gap-1.5">
                      <label htmlFor="simple-selling-price" className="text-xs font-medium">
                        Selling Price (PKR) *
                      </label>
                      <input
                        id="simple-selling-price"
                        type="number"
                        min={0}
                        step="1"
                        required
                        value={simpleSellingPrice}
                        aria-invalid={Boolean(simpleTouched.selling && simpleErrors.selling)}
                        onChange={(e) => {
                          setSimpleSellingPrice(e.target.value);
                          setSimpleTouched((prev) => ({ ...prev, selling: true }));
                        }}
                        onBlur={() => setSimpleTouched((prev) => ({ ...prev, selling: true }))}
                        placeholder="e.g. 2450"
                        className="corbel-input tabular-nums"
                      />
                      {simpleTouched.selling && simpleErrors.selling && (
                        <p className="text-[11px]" style={{ color: 'var(--corbel-danger)' }}>
                          {simpleErrors.selling}
                        </p>
                      )}
                    </div>
                  </div>
                </div>

                {/* 2. Inventory & Pricing */}
                <div className="flex flex-col gap-3 border-t pt-3" style={{ borderColor: 'var(--corbel-border)' }}>
                  <p className="text-[11px] font-semibold uppercase tracking-wider" style={{ color: 'var(--corbel-muted-fg)' }}>
                    2. Inventory &amp; Pricing
                  </p>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div className="corbel-field flex flex-col gap-1.5">
                      <label htmlFor="simple-cost-price" className="text-xs font-medium">
                        Cost Price (PKR, optional)
                      </label>
                      <input
                        id="simple-cost-price"
                        type="number"
                        min={0}
                        step="1"
                        value={simpleCostPrice}
                        aria-invalid={Boolean(simpleTouched.cost && simpleErrors.cost)}
                        onChange={(e) => {
                          setSimpleCostPrice(e.target.value);
                          setSimpleTouched((prev) => ({ ...prev, cost: true }));
                        }}
                        onBlur={() => setSimpleTouched((prev) => ({ ...prev, cost: true }))}
                        placeholder="e.g. 1600"
                        className="corbel-input tabular-nums"
                      />
                      {simpleTouched.cost && simpleErrors.cost && (
                        <p className="text-[11px]" style={{ color: 'var(--corbel-danger)' }}>
                          {simpleErrors.cost}
                        </p>
                      )}
                    </div>

                    {!editingItem ? (
                      <div className="corbel-field flex flex-col gap-1.5">
                        <label htmlFor="simple-opening-stock" className="text-xs font-medium">
                          Opening Stock (optional)
                        </label>
                        <input
                          id="simple-opening-stock"
                          type="number"
                          min={0}
                          step="1"
                          value={simpleOpeningStock}
                          aria-invalid={Boolean(simpleTouched.stock && simpleErrors.stock)}
                          onChange={(e) => {
                            setSimpleOpeningStock(e.target.value);
                            setSimpleTouched((prev) => ({ ...prev, stock: true }));
                          }}
                          onBlur={() => setSimpleTouched((prev) => ({ ...prev, stock: true }))}
                          placeholder="0"
                          className="corbel-input tabular-nums"
                        />
                        {simpleTouched.stock && simpleErrors.stock && (
                          <p className="text-[11px]" style={{ color: 'var(--corbel-danger)' }}>
                            {simpleErrors.stock}
                          </p>
                        )}
                      </div>
                    ) : (
                      <div className="corbel-field flex flex-col gap-1.5">
                        <span className="text-xs font-medium">Current Stock</span>
                        <div
                          className="corbel-input flex items-center tabular-nums"
                          style={{
                            backgroundColor: 'var(--corbel-muted)',
                            color: 'var(--corbel-muted-fg)',
                          }}
                        >
                          {editingItem.available_quantity ?? 0} pcs (use Stock Adjustment to modify)
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div className="corbel-field flex flex-col gap-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <label htmlFor="simple-barcode" className="text-xs font-medium">
                          Barcode (auto EAN-13)
                        </label>
                        <button
                          type="button"
                          onClick={() => {
                            const used = new Set<string>(
                              items.map((it) => (it.barcode_id || '').trim()).filter(Boolean)
                            );
                            setSimpleBarcode(generateSuggestedBarcode(used));
                          }}
                          className="inline-flex items-center gap-1 text-[11px] font-medium underline"
                          style={{ color: 'var(--corbel-muted-fg)' }}
                        >
                          <Shuffle className="h-3 w-3" aria-hidden="true" />
                          Randomize
                        </button>
                      </div>
                      <input
                        id="simple-barcode"
                        type="text"
                        value={simpleBarcode}
                        onChange={(e) => setSimpleBarcode(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                          if (e.key === 'Enter') e.preventDefault();
                        }}
                        placeholder="Scan or auto-generated"
                        className="corbel-input font-mono-num"
                      />
                    </div>

                    <div className="flex items-end pb-1">
                      <label className="flex cursor-pointer items-center gap-2 text-xs font-medium">
                        <input
                          type="checkbox"
                          checked={simpleTrackInventory}
                          onChange={(e) => setSimpleTrackInventory(e.target.checked)}
                          className="h-4 w-4 rounded"
                        />
                        Track inventory quantity
                      </label>
                    </div>
                  </div>
                </div>

                {/* 3. Optional Media & Notes */}
                <div className="flex flex-col gap-3 border-t pt-3" style={{ borderColor: 'var(--corbel-border)' }}>
                  <p className="text-[11px] font-semibold uppercase tracking-wider" style={{ color: 'var(--corbel-muted-fg)' }}>
                    3. Optional Media &amp; Notes
                  </p>

                <div className="corbel-field flex flex-col gap-1.5">
                  <span className="text-xs font-medium">Product Image (optional)</span>
                  <div className="flex flex-wrap items-center gap-3">
                    <SafeImage
                      src={simpleImage}
                      alt="Product preview"
                      fallbackVariant="product"
                      className="h-12 w-12 shrink-0 rounded-lg border"
                    />
                    <div className="flex flex-wrap items-center gap-2">
                      <label className="corbel-btn-secondary h-8 min-h-0 cursor-pointer px-3 text-xs">
                        <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{uploadingImage ? 'Uploading…' : simpleImage ? 'Change Photo' : 'Upload Photo'}</span>
                        <input
                          type="file"
                          accept="image/*"
                          disabled={uploadingImage || savingItem}
                          onChange={(e) => void handleProductImageUpload(e, 'simple')}
                          className="sr-only"
                        />
                      </label>
                      {simpleImage && (
                        <button
                          type="button"
                          onClick={() => setSimpleImage('')}
                          disabled={uploadingImage || savingItem}
                          className="corbel-btn-secondary h-8 min-h-0 px-2.5 text-xs"
                          style={{ color: 'var(--corbel-danger)' }}
                        >
                          Remove
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                <div className="corbel-field flex flex-col gap-1.5">
                  <label htmlFor="simple-description" className="text-xs font-medium">
                    Notes / Fabric Details (optional)
                  </label>
                  <textarea
                    id="simple-description"
                    value={simpleDescription}
                    onChange={(e) => setSimpleDescription(e.target.value)}
                    placeholder="e.g. 100% combed cotton, unstitched 3-piece..."
                    className="corbel-input"
                  />
                </div>
                </div>

                <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
                  <button
                    type="button"
                    onClick={() => setFormModalOpen(false)}
                    disabled={savingItem}
                    className="corbel-btn-secondary w-full sm:w-auto"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={savingItem}
                    className="corbel-btn-primary w-full sm:w-auto"
                  >
                    {savingItem
                      ? 'Saving...'
                      : editingItem
                        ? 'Save Changes'
                        : 'Create Garment'}
                  </button>
                </div>
              </form>
            ) : (
              /* Color x Size Matrix Mode */
              <div className="flex flex-col gap-4">
                {matrixError && (
                  <div
                    role="alert"
                    className="rounded-lg border px-3 py-2 text-xs font-medium"
                    style={{
                      borderColor: 'var(--corbel-danger)',
                      backgroundColor: 'var(--corbel-danger-bg)',
                      color: 'var(--corbel-danger)',
                    }}
                  >
                    {matrixError}
                  </div>
                )}

                {matrixCreatedInfo ? (
                  <div
                    className="flex flex-col gap-3 rounded-xl border p-4"
                    style={{
                      borderColor: 'var(--corbel-success)',
                      backgroundColor: 'var(--corbel-success-bg)',
                    }}
                  >
                    <div className="flex items-start gap-2.5">
                      <Check className="mt-0.5 h-4 w-4 shrink-0" style={{ color: 'var(--corbel-success)' }} />
                      <div>
                        <p className="text-sm font-semibold">
                          Created {matrixCreatedInfo.count} variants for {matrixCreatedInfo.variant_parent_name}
                        </p>
                        <p className="mt-0.5 text-xs" style={{ color: 'var(--corbel-muted-fg)' }}>
                          Colors: {matrixCreatedInfo.colors.join(', ')} · Sizes: {matrixCreatedInfo.sizes.join(', ')}
                        </p>
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setFamilyFilterId(matrixCreatedInfo.variant_group_id);
                          setFamilyFilterName(matrixCreatedInfo.variant_parent_name);
                          setPage(1);
                          setFormModalOpen(false);
                        }}
                        className="corbel-btn-primary h-9 min-h-0 px-3 text-xs"
                      >
                        <Layers className="h-3.5 w-3.5" aria-hidden="true" />
                        View Created Family
                      </button>
                      <button
                        type="button"
                        onClick={openMatrixModal}
                        className="corbel-btn-secondary h-9 min-h-0 px-3 text-xs"
                      >
                        Create Another Matrix
                      </button>
                    </div>
                  </div>
                ) : matrixStep === 'review' ? (
                  <div className="flex flex-col gap-4">
                    <div
                      className="rounded-xl border p-4"
                      style={{
                        borderColor: 'var(--corbel-border)',
                        backgroundColor: 'var(--corbel-muted)',
                      }}
                    >
                      <h2 className="text-sm font-semibold">
                        Confirm &amp; Create {matrixCells.length} Garment Variants
                      </h2>
                      <p className="mt-1 text-xs" style={{ color: 'var(--corbel-muted-fg)' }}>
                        Product family: <strong>{matrixProductName}</strong> ·{' '}
                        {matrixTrackInventory
                          ? `Total opening stock: ${matrixTotalOpeningUnits} pcs`
                          : 'Inventory tracking off'}
                      </p>
                    </div>

                    <div className="max-h-60 overflow-auto rounded-lg border" style={{ borderColor: 'var(--corbel-border)' }}>
                      <table className="w-full border-collapse text-left text-xs">
                        <thead>
                          <tr className="border-b" style={{ borderColor: 'var(--corbel-border)', color: 'var(--corbel-muted-fg)' }}>
                            <th className="px-3 py-2 font-medium">Variant</th>
                            <th className="px-3 py-2 font-medium">SKU</th>
                            <th className="px-3 py-2 font-medium">Barcode</th>
                            <th className="px-3 py-2 text-right font-medium">Price</th>
                            <th className="px-3 py-2 text-right font-medium">Qty</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y" style={{ borderColor: 'var(--corbel-border)' }}>
                          {matrixCells.map((cell) => (
                            <tr key={cell.key}>
                              <td className="px-3 py-1.5 font-medium">
                                {cell.color} / {cell.size}
                              </td>
                              <td className="font-mono-num px-3 py-1.5">{cell.sku || 'Auto'}</td>
                              <td className="font-mono-num px-3 py-1.5">{cell.barcode_id || '—'}</td>
                              <td className="px-3 py-1.5 text-right tabular-nums">
                                {formatPKR(Number(cell.selling_price))}
                              </td>
                              <td className="px-3 py-1.5 text-right tabular-nums">
                                {matrixTrackInventory ? Number(cell.available_quantity || 0) : '—'}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>

                    <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                      <button
                        type="button"
                        onClick={() => setMatrixStep('setup')}
                        disabled={savingItem}
                        className="corbel-btn-secondary w-full sm:w-auto"
                      >
                        Back to Edit Grid
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleConfirmCreateMatrix()}
                        disabled={savingItem}
                        className="corbel-btn-primary w-full sm:w-auto"
                      >
                        {savingItem
                          ? 'Creating Matrix...'
                          : `Confirm & Create ${matrixCells.length} Variants`}
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    {/* 1. Essentials */}
                    <div className="flex flex-col gap-3">
                      <p className="text-[11px] font-semibold uppercase tracking-wider" style={{ color: 'var(--corbel-muted-fg)' }}>
                        1. Essentials
                      </p>

                      <div className="corbel-field flex flex-col gap-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <label htmlFor="matrix-category" className="text-xs font-medium">
                            Category (optional)
                          </label>
                          {onNavigate && (
                            <button
                              type="button"
                              onClick={() => {
                                setFormModalOpen(false);
                                onNavigate('categories');
                              }}
                              className="text-[11px] font-medium underline"
                              style={{ color: 'var(--corbel-muted-fg)' }}
                            >
                              + Manage Categories
                            </button>
                          )}
                        </div>
                        <select
                          id="matrix-category"
                          value={matrixCategoryId}
                          onChange={(e) => {
                            const selectedId = e.target.value;
                            setMatrixCategoryId(selectedId);
                            const match = categories.find((c) => c._id === selectedId);
                            setMatrixCategoryQuery(match ? match.name : '');
                          }}
                          className="corbel-input"
                        >
                          <option value="">Uncategorized</option>
                          {categories.map((cat) => (
                            <option key={cat._id} value={cat._id}>
                              {cat.name}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <div className="corbel-field flex flex-col gap-1.5">
                          <label htmlFor="matrix-product-name" className="text-xs font-medium">
                            Product Family Name *
                          </label>
                          <input
                            id="matrix-product-name"
                            type="text"
                            autoFocus
                            required
                            value={matrixProductName}
                            aria-invalid={Boolean(matrixTouched.name && matrixErrors.name)}
                            onChange={(e) => {
                              setMatrixProductName(e.target.value);
                              setMatrixTouched((prev) => ({ ...prev, name: true }));
                            }}
                            onBlur={() => setMatrixTouched((prev) => ({ ...prev, name: true }))}
                            placeholder="e.g. Cotton Lawn Kurta"
                            className="corbel-input"
                          />
                          {matrixTouched.name && matrixErrors.name && (
                            <p className="text-[11px]" style={{ color: 'var(--corbel-danger)' }}>
                              {matrixErrors.name}
                            </p>
                          )}
                        </div>

                        <div className="corbel-field flex flex-col gap-1.5">
                          <label htmlFor="matrix-base-selling" className="text-xs font-medium">
                            Base Selling Price (PKR) *
                          </label>
                          <input
                            id="matrix-base-selling"
                            type="number"
                            min={0}
                            step="1"
                            required
                            value={matrixBaseSelling}
                            aria-invalid={Boolean(matrixTouched.selling && matrixErrors.selling)}
                            onChange={(e) => {
                              setMatrixBaseSelling(e.target.value);
                              setMatrixTouched((prev) => ({ ...prev, selling: true }));
                            }}
                            onBlur={() => setMatrixTouched((prev) => ({ ...prev, selling: true }))}
                            placeholder="2800"
                            className="corbel-input tabular-nums"
                          />
                          {matrixTouched.selling && matrixErrors.selling && (
                            <p className="text-[11px]" style={{ color: 'var(--corbel-danger)' }}>
                              {matrixErrors.selling}
                            </p>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* 2. Colors, Sizes & Inventory */}
                    <div className="flex flex-col gap-3 border-t pt-3" style={{ borderColor: 'var(--corbel-border)' }}>
                      <p className="text-[11px] font-semibold uppercase tracking-wider" style={{ color: 'var(--corbel-muted-fg)' }}>
                        2. Colors, Sizes &amp; Inventory
                      </p>

                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <div className="corbel-field flex flex-col gap-1.5">
                          <label htmlFor="matrix-colors" className="text-xs font-medium">
                            Colors (comma-separated) *
                          </label>
                          <input
                            id="matrix-colors"
                            type="text"
                            required
                            value={matrixColorsInput}
                            aria-invalid={Boolean(matrixTouched.colors && matrixErrors.colors)}
                            onChange={(e) => {
                              setMatrixColorsInput(e.target.value);
                              setMatrixTouched((prev) => ({ ...prev, colors: true }));
                            }}
                            onBlur={() => setMatrixTouched((prev) => ({ ...prev, colors: true }))}
                            placeholder="White, Black, Navy"
                            className="corbel-input"
                          />
                          {matrixTouched.colors && matrixErrors.colors && (
                            <p className="text-[11px]" style={{ color: 'var(--corbel-danger)' }}>
                              {matrixErrors.colors}
                            </p>
                          )}
                        </div>

                        <div className="corbel-field flex flex-col gap-1.5">
                          <label htmlFor="matrix-sizes" className="text-xs font-medium">
                            Sizes (comma-separated) *
                          </label>
                          <input
                            id="matrix-sizes"
                            type="text"
                            required
                            value={matrixSizesInput}
                            aria-invalid={Boolean(matrixTouched.sizes && matrixErrors.sizes)}
                            onChange={(e) => {
                              setMatrixSizesInput(e.target.value);
                              setMatrixTouched((prev) => ({ ...prev, sizes: true }));
                            }}
                            onBlur={() => setMatrixTouched((prev) => ({ ...prev, sizes: true }))}
                            placeholder="S, M, L, XL"
                            className="corbel-input"
                          />
                          {matrixTouched.sizes && matrixErrors.sizes && (
                            <p className="text-[11px]" style={{ color: 'var(--corbel-danger)' }}>
                              {matrixErrors.sizes}
                            </p>
                          )}
                        </div>
                      </div>

                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <div className="corbel-field flex flex-col gap-1.5">
                          <label htmlFor="matrix-base-cost" className="text-xs font-medium">
                            Base Cost Price (PKR, optional)
                          </label>
                          <input
                            id="matrix-base-cost"
                            type="number"
                            min={0}
                            step="1"
                            value={matrixBaseCost}
                            aria-invalid={Boolean(matrixTouched.cost && matrixErrors.cost)}
                            onChange={(e) => {
                              setMatrixBaseCost(e.target.value);
                              setMatrixTouched((prev) => ({ ...prev, cost: true }));
                            }}
                            onBlur={() => setMatrixTouched((prev) => ({ ...prev, cost: true }))}
                            placeholder="1800"
                            className="corbel-input tabular-nums"
                          />
                          {matrixTouched.cost && matrixErrors.cost && (
                            <p className="text-[11px]" style={{ color: 'var(--corbel-danger)' }}>
                              {matrixErrors.cost}
                            </p>
                          )}
                        </div>

                        <div className="flex items-end pb-1">
                          <label className="flex cursor-pointer items-center gap-2 text-xs font-medium">
                            <input
                              type="checkbox"
                              checked={matrixTrackInventory}
                              onChange={(e) => setMatrixTrackInventory(e.target.checked)}
                              className="h-4 w-4 rounded"
                            />
                            Track inventory
                          </label>
                        </div>
                      </div>
                    </div>

                    {/* 3. Optional Media */}
                    <div className="flex flex-col gap-2 border-t pt-3" style={{ borderColor: 'var(--corbel-border)' }}>
                      <span className="text-xs font-medium">Family Product Image (optional)</span>
                      <div className="flex flex-wrap items-center gap-3">
                        <SafeImage
                          src={matrixImage}
                          alt="Matrix product preview"
                          fallbackVariant="product"
                          className="h-12 w-12 shrink-0 rounded-lg border"
                        />
                        <div className="flex flex-wrap items-center gap-2">
                          <label className="corbel-btn-secondary h-8 min-h-0 cursor-pointer px-3 text-xs">
                            <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>{uploadingImage ? 'Uploading…' : matrixImage ? 'Change Photo' : 'Upload Photo'}</span>
                            <input
                              type="file"
                              accept="image/*"
                              disabled={uploadingImage || savingItem}
                              onChange={(e) => void handleProductImageUpload(e, 'matrix')}
                              className="sr-only"
                            />
                          </label>
                          {matrixImage && (
                            <button
                              type="button"
                              onClick={() => setMatrixImage('')}
                              disabled={uploadingImage || savingItem}
                              className="corbel-btn-secondary h-8 min-h-0 px-2.5 text-xs"
                              style={{ color: 'var(--corbel-danger)' }}
                            >
                              Remove
                            </button>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="flex justify-end pt-1">
                      <button
                        type="button"
                        onClick={() => {
                          setMatrixTouched({
                            name: true,
                            colors: true,
                            sizes: true,
                            selling: true,
                            cost: true,
                          });
                          if (hasValidationErrors(matrixErrors)) return;
                          handleGenerateMatrixGrid();
                        }}
                        className="corbel-btn-secondary w-full text-xs sm:w-auto"
                      >
                        <Grid3X3 className="h-3.5 w-3.5" aria-hidden="true" />
                        Generate Grid
                      </button>
                    </div>

                    {matrixCells.length > 0 && (
                      <div className="flex flex-col gap-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-xs font-medium" style={{ color: 'var(--corbel-muted-fg)' }}>
                            Generated {matrixCells.length} editable variant rows
                          </span>
                          <button
                            type="button"
                            onClick={handleRandomizeAllMatrixBarcodes}
                            className="corbel-btn-secondary h-8 min-h-0 px-2.5 text-[11px]"
                          >
                            <Shuffle className="h-3 w-3" aria-hidden="true" />
                            Randomize Barcodes
                          </button>
                        </div>
                        <div className="max-h-64 overflow-auto rounded-xl border" style={{ borderColor: 'var(--corbel-border)' }}>
                          <table className="w-full min-w-[38rem] border-collapse text-left text-xs">
                            <thead>
                              <tr
                                className="border-b"
                                style={{
                                  borderColor: 'var(--corbel-border)',
                                  color: 'var(--corbel-muted-fg)',
                                  backgroundColor: 'var(--corbel-muted)',
                                }}
                              >
                                <th className="px-2.5 py-2 font-medium">Color / Size</th>
                                <th className="px-2.5 py-2 font-medium">SKU</th>
                                <th className="px-2.5 py-2 font-medium">Barcode</th>
                                <th className="px-2.5 py-2 font-medium">Selling (PKR)</th>
                                <th className="px-2.5 py-2 font-medium">Cost (PKR)</th>
                                {matrixTrackInventory && (
                                  <th className="px-2.5 py-2 font-medium">Opening Qty</th>
                                )}
                              </tr>
                            </thead>
                            <tbody className="divide-y" style={{ borderColor: 'var(--corbel-border)' }}>
                              {matrixCells.map((cell, idx) => (
                                <tr key={cell.key}>
                                  <td className="px-2.5 py-1.5 font-medium whitespace-nowrap">
                                    {cell.color} / {cell.size}
                                  </td>
                                  <td className="px-2 py-1.5">
                                    <input
                                      type="text"
                                      aria-label={`SKU for ${cell.color} ${cell.size}`}
                                      value={cell.sku}
                                      onChange={(e) => updateMatrixCell(idx, 'sku', e.target.value)}
                                      className="corbel-input font-mono-num h-8 min-h-0 px-2 text-xs"
                                    />
                                  </td>
                                  <td className="px-2 py-1.5">
                                    <div className="flex items-center gap-1">
                                      <input
                                        type="text"
                                        aria-label={`Barcode for ${cell.color} ${cell.size}`}
                                        value={cell.barcode_id}
                                        onChange={(e) =>
                                          updateMatrixCell(idx, 'barcode_id', e.target.value)
                                        }
                                        className="corbel-input font-mono-num h-8 min-h-0 px-2 text-xs"
                                      />
                                      <button
                                        type="button"
                                        onClick={() => handleRandomizeCellBarcode(idx)}
                                        title={`Generate random barcode for ${cell.color} ${cell.size}`}
                                        aria-label={`Randomize barcode for ${cell.color} ${cell.size}`}
                                        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border hover:bg-[var(--corbel-muted)]"
                                        style={{ borderColor: 'var(--corbel-border)' }}
                                      >
                                        <Shuffle className="h-3 w-3" aria-hidden="true" />
                                      </button>
                                    </div>
                                  </td>
                                  <td className="px-2 py-1.5">
                                    <input
                                      type="number"
                                      min={0}
                                      aria-label={`Selling price for ${cell.color} ${cell.size}`}
                                      value={cell.selling_price}
                                      onChange={(e) =>
                                        updateMatrixCell(idx, 'selling_price', e.target.value)
                                      }
                                      className="corbel-input h-8 min-h-0 px-2 text-xs tabular-nums"
                                    />
                                  </td>
                                  <td className="px-2 py-1.5">
                                    <input
                                      type="number"
                                      min={0}
                                      aria-label={`Cost price for ${cell.color} ${cell.size}`}
                                      value={cell.company_price}
                                      onChange={(e) =>
                                        updateMatrixCell(idx, 'company_price', e.target.value)
                                      }
                                      className="corbel-input h-8 min-h-0 px-2 text-xs tabular-nums"
                                    />
                                  </td>
                                  {matrixTrackInventory && (
                                    <td className="px-2 py-1.5">
                                      <input
                                        type="number"
                                        min={0}
                                        aria-label={`Opening quantity for ${cell.color} ${cell.size}`}
                                        value={cell.available_quantity}
                                        onChange={(e) =>
                                          updateMatrixCell(
                                            idx,
                                            'available_quantity',
                                            e.target.value
                                          )
                                        }
                                        className="corbel-input h-8 min-h-0 px-2 text-xs tabular-nums"
                                      />
                                    </td>
                                  )}
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    )}

                    <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
                      <button
                        type="button"
                        onClick={() => setFormModalOpen(false)}
                        className="corbel-btn-secondary w-full sm:w-auto"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        disabled={matrixCells.length === 0}
                        onClick={handleProceedMatrixReview}
                        className="corbel-btn-primary w-full sm:w-auto"
                      >
                        Review {matrixCells.length > 0 ? `(${matrixCells.length})` : ''} &amp; Confirm
                      </button>
                    </div>
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      </dialog>

      {/* View Item & Variant Family Modal */}
      <dialog {...viewDialogProps} aria-labelledby={viewTitleId} className="m-auto">
        {viewingItem && (
          <div className="flex max-h-[88svh] flex-col">
            <div
              className="flex items-start justify-between gap-3 border-b px-5 py-4"
              style={{ borderColor: 'var(--corbel-border)' }}
            >
              <div className="min-w-0">
                <h1 id={viewTitleId} className="truncate text-base font-semibold tracking-tight">
                  {viewingItem.name}
                </h1>
                <p className="mt-0.5 text-xs" style={{ color: 'var(--corbel-muted-fg)' }}>
                  {viewingItem.category_name || 'Uncategorized'}
                  {viewingItem.variant_value ? ` · ${viewingItem.variant_value}` : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setViewingItem(null)}
                aria-label="Close details"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg hover:bg-[var(--corbel-muted)]"
                style={{ color: 'var(--corbel-muted-fg)' }}
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex flex-col gap-4 overflow-y-auto p-5 text-sm">
              <div className="grid grid-cols-2 gap-3">
                <div className="rounded-lg border p-3" style={{ borderColor: 'var(--corbel-border)' }}>
                  <p className="text-xs" style={{ color: 'var(--corbel-muted-fg)' }}>
                    Selling Price
                  </p>
                  <p className="mt-0.5 text-base font-semibold tabular-nums">
                    {formatPKR(viewingItem.selling_price ?? 0)}
                  </p>
                </div>
                <div className="rounded-lg border p-3" style={{ borderColor: 'var(--corbel-border)' }}>
                  <p className="text-xs" style={{ color: 'var(--corbel-muted-fg)' }}>
                    Cost Price
                  </p>
                  <p className="mt-0.5 text-base font-semibold tabular-nums">
                    {formatPKR(viewingItem.company_price ?? viewingItem.cost_price ?? 0)}
                  </p>
                </div>
                <div className="rounded-lg border p-3" style={{ borderColor: 'var(--corbel-border)' }}>
                  <p className="text-xs" style={{ color: 'var(--corbel-muted-fg)' }}>
                    SKU / Barcode
                  </p>
                  <p className="font-mono-num mt-0.5 text-xs font-medium">
                    {viewingItem.sku || viewingItem.itemid || '—'}
                    {viewingItem.barcode_id ? ` · ${viewingItem.barcode_id}` : ''}
                  </p>
                </div>
                <div className="rounded-lg border p-3" style={{ borderColor: 'var(--corbel-border)' }}>
                  <p className="text-xs" style={{ color: 'var(--corbel-muted-fg)' }}>
                    Last Updated
                  </p>
                  <p className="mt-0.5 text-xs font-medium tabular-nums">
                    {formatPKTDate(viewingItem.updated_date || viewingItem.created_date)}
                  </p>
                </div>
              </div>

              {viewingItem.description && (
                <div className="rounded-lg border p-3 text-xs" style={{ borderColor: 'var(--corbel-border)' }}>
                  <p className="font-medium" style={{ color: 'var(--corbel-muted-fg)' }}>
                    Notes
                  </p>
                  <p className="mt-1 leading-relaxed">{viewingItem.description}</p>
                </div>
              )}

              {viewingItem.variant_group_id && (
                <div className="flex flex-col gap-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold">
                      Variant Family ({viewingItem.variant_parent_name || 'Color × Size'})
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setFamilyFilterId(viewingItem.variant_group_id || null);
                        setFamilyFilterName(viewingItem.variant_parent_name || viewingItem.name);
                        setPage(1);
                        setViewingItem(null);
                      }}
                      className="text-xs font-medium underline"
                    >
                      Filter table by family
                    </button>
                  </div>

                  {loadingFamily ? (
                    <p className="text-xs" style={{ color: 'var(--corbel-muted-fg)' }}>
                      Loading family members...
                    </p>
                  ) : familyMembers.length > 0 ? (
                    <div className="max-h-44 overflow-auto rounded-lg border" style={{ borderColor: 'var(--corbel-border)' }}>
                      <table className="w-full border-collapse text-left text-xs">
                        <tbody className="divide-y" style={{ borderColor: 'var(--corbel-border)' }}>
                          {familyMembers.map((member) => (
                            <tr key={member._id}>
                              <td className="px-3 py-1.5 font-medium">
                                {member.variant_value || member.name}
                              </td>
                              <td className="font-mono-num px-3 py-1.5" style={{ color: 'var(--corbel-muted-fg)' }}>
                                {member.sku || member.itemid || '—'}
                              </td>
                              <td className="px-3 py-1.5 text-right tabular-nums">
                                {formatPKR(member.selling_price ?? 0)}
                              </td>
                              <td className="px-3 py-1.5 text-right tabular-nums">
                                {isTracked(member) ? `${member.available_quantity ?? 0} pcs` : 'Untracked'}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <p className="text-xs" style={{ color: 'var(--corbel-muted-fg)' }}>
                      No sibling variants loaded.
                    </p>
                  )}
                </div>
              )}
            </div>
          </div>
        )}
      </dialog>

      {/* Delete Confirmation */}
      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete garment item?"
        description={
          deleteTarget
            ? `Remove "${deleteTarget.name}" from the active outlet catalogue? Historical sales receipts remain intact.`
            : ''
        }
        confirmLabel="Delete Garment"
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

export default ItemsPage;
