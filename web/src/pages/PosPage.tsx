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
  Barcode,
  CheckCircle2,
  Minus,
  Package,
  Plus,
  Printer,
  RefreshCw,
  Search,
  ShoppingBag,
  ShoppingCart,
  Split,
  Trash2,
  UserCheck,
  X,
} from 'lucide-react';
import {
  api,
  ApiError,
  formatPKR,
  formatPKTDate,
  PAKISTAN_PAYMENT_METHODS,
} from '@/lib/api';
import { useRealtimeRefresh } from '@/lib/useRealtimeRefresh';
import type { ModulePageProps } from '@/App';
import { canAccessRoute } from '@/components/CorbelShell';
import { PrerequisiteBanner } from '@/components/PrerequisiteBanner';
import { SafeImage } from '@/components/BrandPlaceholder';
import { PrintJobModal } from '@/components/PrintJobModal';
import {
  getPrintPreferences,
  type PrintFormat,
  type ReceiptPrintData,
} from '@/lib/printReceipt';

interface PosItem {
  _id: string;
  id?: string;
  name: string;
  itemid?: string;
  sku?: string;
  barcode_id?: string;
  category_id?: string;
  category_name?: string;
  selling_price?: number;
  available_quantity?: number;
  track_inventory?: boolean | string;
  variant_value?: string;
  variant_parent_name?: string;
  unit?: string;
  image?: string;
}

interface CartLine {
  item: PosItem;
  quantity: number;
  discountValue?: string;
  discountType?: 'amount' | 'percent';
}

function computeLinePricing(line: CartLine) {
  const unitPrice = Number(line.item.selling_price ?? 0);
  const gross = unitPrice * line.quantity;
  const rawVal = Number(line.discountValue || 0);
  const validVal = Number.isFinite(rawVal) && rawVal > 0 ? rawVal : 0;
  const discount =
    line.discountType === 'percent'
      ? Math.min(gross, Math.round(((gross * Math.min(100, validVal)) / 100) * 100) / 100)
      : Math.min(gross, validVal);
  const net = Math.max(0, gross - discount);
  return { unitPrice, gross, discount, net };
}

interface CustomerHit {
  _id: string;
  name: string;
  phone?: string;
  email?: string;
  balance?: number;
}

interface PaymentAccountEntry {
  id: string;
  method: string;
  label: string;
  bankName?: string;
  accountTitle?: string;
  accountNumber?: string;
  isActive: boolean;
  backendId?: string;
}

interface ActivePaymentOption {
  id: string;
  method: string;
  label: string;
  accountDetails: string;
}

const PAYMENT_ACCOUNTS_KEY = 'edg_payment_accounts';

function buildActivePaymentOptions(
  backendTenders?: Array<{
    _id?: string;
    name?: string;
    is_active?: boolean;
    method_type?: string;
    bank_name?: string;
    account_title?: string;
    account_number?: string;
    iban?: string;
  }>
): ActivePaymentOption[] {
  try {
    const raw = window.localStorage.getItem(PAYMENT_ACCOUNTS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed)) {
        const active = (parsed as PaymentAccountEntry[])
          .filter((entry) => entry && entry.isActive === true)
          .map((entry) => ({
            id: entry.id || entry.label || entry.method,
            method: entry.method || entry.label || 'Cash',
            label: entry.label || entry.method || 'Cash',
            accountDetails: [entry.bankName, entry.accountTitle, entry.accountNumber]
              .filter(Boolean)
              .join(' · '),
          }));
        if (active.length > 0) return active;
        return [{ id: 'cash-fallback', method: 'Cash', label: 'Cash', accountDetails: '' }];
      }
    }
  } catch {
    // Fallback below
  }

  if (Array.isArray(backendTenders) && backendTenders.length > 0) {
    const active = backendTenders
      .filter((t) => t.is_active !== false && t.name && !/upi/i.test(t.name))
      .map((t) => ({
        id: String(t._id || t.name),
        method: String(t.method_type || t.name),
        label: String(t.name),
        accountDetails: [t.bank_name, t.account_title, t.account_number || t.iban]
          .filter(Boolean)
          .join(' · '),
      }));
    if (active.length > 0) return active;
  }

  return PAKISTAN_PAYMENT_METHODS.map((m) => ({
    id: m,
    method: m,
    label: m,
    accountDetails: '',
  }));
}

interface CompletedReceipt {
  sales_id: string;
  sale_doc_id: string;
  timestamp: string;
  customer_name: string;
  customer_phone?: string;
  paymentAccountDetails?: string;
  items: Array<{
    name: string;
    variant?: string;
    qty: number;
    unitPrice: number;
    lineTotal: number;
  }>;
  subtotal: number;
  discount: number;
  total: number;
  payment_mode: string;
  split_payments?: Array<{ method: string; amount: number }>;
  tendered?: number;
  change?: number;
  note?: string;
}

function createTransactionId(): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().slice(0, 12)
      : Math.random().toString(36).slice(2, 10);
  return `edg-${Date.now()}-${rand}`;
}

function isTrackedStock(item: PosItem): boolean {
  return item.track_inventory === true || item.track_inventory === 'true';
}

function getAvailableStock(item: PosItem): number {
  return Math.max(0, Number(item.available_quantity ?? 0));
}

function escapeRegex(input: string): string {
  return input.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function PosPage({ branchId, user, onNavigate, onToast }: ModulePageProps) {
  const canItems = Boolean(onNavigate && canAccessRoute(user, 'items'));
  const canOrders = Boolean(onNavigate && canAccessRoute(user, 'orders'));
  const [catalogue, setCatalogue] = useState<PosItem[]>([]);
  const [loadingItems, setLoadingItems] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [searchTerm, setSearchTerm] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [mobileView, setMobileView] = useState<'products' | 'cart'>('products');

  const [cart, setCart] = useState<CartLine[]>(() => {
    try {
      const raw = window.sessionStorage.getItem('edg_pos_cart_draft');
      if (!raw) return [];
      const parsed = JSON.parse(raw) as { cart?: CartLine[] };
      return Array.isArray(parsed?.cart) ? parsed.cart : [];
    } catch {
      return [];
    }
  });
  const [discountInput, setDiscountInput] = useState(() => {
    try {
      const raw = window.sessionStorage.getItem('edg_pos_cart_draft');
      if (!raw) return '';
      const parsed = JSON.parse(raw) as { discountInput?: string };
      return typeof parsed?.discountInput === 'string' ? parsed.discountInput : '';
    } catch {
      return '';
    }
  });
  const [billDiscountType, setBillDiscountType] = useState<'amount' | 'percent'>(() => {
    try {
      const raw = window.sessionStorage.getItem('edg_pos_cart_draft');
      if (!raw) return 'amount';
      const parsed = JSON.parse(raw) as { billDiscountType?: string };
      return parsed?.billDiscountType === 'percent' ? 'percent' : 'amount';
    } catch {
      return 'amount';
    }
  });

  useEffect(() => {
    try {
      if (cart.length === 0 && !discountInput) {
        window.sessionStorage.removeItem('edg_pos_cart_draft');
      } else {
        window.sessionStorage.setItem(
          'edg_pos_cart_draft',
          JSON.stringify({ cart, discountInput, billDiscountType })
        );
      }
    } catch {
      // Ignore storage errors
    }
  }, [cart, discountInput, billDiscountType]);

  // Customer picker state
  const [customerQuery, setCustomerQuery] = useState('');
  const [customerResults, setCustomerResults] = useState<CustomerHit[]>([]);
  const [searchingCustomers, setSearchingCustomers] = useState(false);
  const [selectedCustomer, setSelectedCustomer] = useState<CustomerHit | null>(null);

  // Payment state (active Pakistan-only methods/accounts)
  const [paymentOptions, setPaymentOptions] = useState<ActivePaymentOption[]>(() =>
    buildActivePaymentOptions()
  );
  const [splitMode, setSplitMode] = useState(false);
  const [selectedPaymentId, setSelectedPaymentId] = useState<string>(
    () => buildActivePaymentOptions()[0]?.id || 'Cash'
  );
  const [tenderedInput, setTenderedInput] = useState('');
  const [splitAmounts, setSplitAmounts] = useState<Record<string, string>>({});
  const [saleNote, setSaleNote] = useState('');

  const selectedPaymentOption = useMemo(
    () => paymentOptions.find((opt) => opt.id === selectedPaymentId) ?? paymentOptions[0],
    [paymentOptions, selectedPaymentId]
  );
  const isCashPayment =
    !splitMode && (selectedPaymentOption?.method || 'Cash').toLowerCase() === 'cash';

  useEffect(() => {
    let active = true;
    const syncOptions = (
      tenders?: Parameters<typeof buildActivePaymentOptions>[0]
    ) => {
      const next = buildActivePaymentOptions(tenders);
      if (!active) return;
      setPaymentOptions(next);
      setSelectedPaymentId((prev) =>
        next.some((o) => o.id === prev) ? prev : next[0]?.id || 'Cash'
      );
    };

    syncOptions();

    const handleAccountsUpdated = () => syncOptions();
    const handleStorage = (e: StorageEvent) => {
      if (e.key === PAYMENT_ACCOUNTS_KEY) syncOptions();
    };
    window.addEventListener('edg:payment-accounts-updated', handleAccountsUpdated);
    window.addEventListener('storage', handleStorage);
    return () => {
      active = false;
      window.removeEventListener('edg:payment-accounts-updated', handleAccountsUpdated);
      window.removeEventListener('storage', handleStorage);
    };
  }, [branchId]);

  // Idempotency key & submit state
  const [transactionId, setTransactionId] = useState<string>(() => createTransactionId());
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);
  const checkoutDialogRef = useRef<HTMLDialogElement | null>(null);
  const checkoutBackdropPress = useRef(false);
  const checkoutTitleId = useId();

  // Receipt modal
  const [receipt, setReceipt] = useState<CompletedReceipt | null>(null);
  const [printFormat, setPrintFormat] = useState<PrintFormat>(() => getPrintPreferences().format);
  const [autoPrint, setAutoPrint] = useState<boolean>(() => getPrintPreferences().silentPrint);
  const [printJobData, setPrintJobData] = useState<ReceiptPrintData | null>(null);
  const receiptDialogRef = useRef<HTMLDialogElement | null>(null);
  const pressedOutsideRef = useRef(false);
  const receiptTitleId = useId();
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const scannerBufferRef = useRef('');
  const scannerLastTimeRef = useRef(0);

  useEffect(() => {
    const dialog = checkoutDialogRef.current;
    if (!dialog) return;
    if (checkoutOpen && !dialog.open) {
      dialog.showModal();
    } else if (!checkoutOpen && dialog.open) {
      dialog.close();
    }
  }, [checkoutOpen]);

  useEffect(() => {
    const dialog = receiptDialogRef.current;
    if (!dialog) return;
    if (receipt && !dialog.open) {
      dialog.showModal();
    } else if (!receipt && dialog.open) {
      dialog.close();
    }
  }, [receipt]);

  const loadCatalogue = useCallback(async () => {
    setLoadingItems(true);
    setLoadError(null);
    try {
      const filters: Record<string, unknown> = {};
      if (searchTerm.trim()) {
        const safe = escapeRegex(searchTerm.trim());
        filters.$or = [
          { name: { $regex: safe, $options: 'i' } },
          { barcode_id: { $regex: safe, $options: 'i' } },
          { sku: { $regex: safe, $options: 'i' } },
          { itemid: { $regex: safe, $options: 'i' } },
          { variant_value: { $regex: safe, $options: 'i' } },
        ];
      }
      if (categoryFilter) {
        filters.category_name = categoryFilter;
      }

      const res = await api.get<{ list?: PosItem[] }>('/items', {
        page: 1,
        limit: 40,
        sort: 'recent',
        filters: Object.keys(filters).length > 0 ? JSON.stringify(filters) : undefined,
      });
      setCatalogue(Array.isArray(res.data?.list) ? res.data.list : []);
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Unable to load garments for POS.';
      setLoadError(msg);
      setCatalogue([]);
    } finally {
      setLoadingItems(false);
    }
  }, [searchTerm, categoryFilter, branchId]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadCatalogue();
    }, 180);
    return () => window.clearTimeout(timer);
  }, [loadCatalogue]);

  useRealtimeRefresh(loadCatalogue);

  // Customer search
  useEffect(() => {
    const q = customerQuery.trim();
    if (!q) {
      setCustomerResults([]);
      return;
    }
    const timer = window.setTimeout(async () => {
      setSearchingCustomers(true);
      try {
        const res = await api.get<{ list?: CustomerHit[] }>('/customers/search', {
          q,
          limit: 8,
          branch_id: branchId || undefined,
        });
        setCustomerResults(Array.isArray(res.data?.list) ? res.data.list : []);
      } catch {
        setCustomerResults([]);
      } finally {
        setSearchingCustomers(false);
      }
    }, 220);
    return () => window.clearTimeout(timer);
  }, [customerQuery, branchId]);

  const categories = useMemo(() => {
    const set = new Set<string>();
    catalogue.forEach((item) => {
      if (item.category_name) set.add(item.category_name);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [catalogue]);

  const addToCart = useCallback(
    (item: PosItem) => {
      setCheckoutError(null);
      const tracked = isTrackedStock(item);
      const maxStock = getAvailableStock(item);

      setCart((prev) => {
        const existingIdx = prev.findIndex((line) => line.item._id === item._id);
        if (existingIdx >= 0) {
          const currentQty = prev[existingIdx].quantity;
          if (tracked && currentQty + 1 > maxStock) {
            onToast?.(
              'Stock limit reached',
              `Only ${maxStock} pcs available for ${item.name}.`,
              'danger'
            );
            return prev;
          }
          setTransactionId(createTransactionId());
          return prev.map((line, idx) =>
            idx === existingIdx ? { ...line, quantity: line.quantity + 1 } : line
          );
        }

        if (tracked && maxStock <= 0) {
          onToast?.('Out of stock', `${item.name} has 0 pcs remaining.`, 'danger');
          return prev;
        }
        setTransactionId(createTransactionId());
        return [...prev, { item, quantity: 1 }];
      });
    },
    [onToast]
  );

  const updateCartQty = (itemId: string, delta: number) => {
    setCheckoutError(null);
    setTransactionId(createTransactionId());
    setCart((prev) =>
      prev
        .map((line) => {
          if (line.item._id !== itemId) return line;
          const nextQty = line.quantity + delta;
          if (nextQty <= 0) return null;
          if (delta > 0 && isTrackedStock(line.item) && nextQty > getAvailableStock(line.item)) {
            onToast?.(
              'Stock limit reached',
              `Only ${getAvailableStock(line.item)} pcs available.`,
              'danger'
            );
            return line;
          }
          return { ...line, quantity: nextQty };
        })
        .filter((line): line is CartLine => line !== null)
    );
  };

  const updateLineDiscount = (
    itemId: string,
    patch: { discountValue?: string; discountType?: 'amount' | 'percent' }
  ) => {
    setCheckoutError(null);
    setTransactionId(createTransactionId());
    setCart((prev) =>
      prev.map((line) => (line.item._id === itemId ? { ...line, ...patch } : line))
    );
  };

  const removeFromCart = (itemId: string) => {
    setCheckoutError(null);
    setTransactionId(createTransactionId());
    setCart((prev) => prev.filter((line) => line.item._id !== itemId));
  };

  const handleClearCart = () => {
    setCart([]);
    setDiscountInput('');
    setBillDiscountType('amount');
    setTenderedInput('');
    setSaleNote('');
    setCheckoutError(null);
    setCheckoutOpen(false);
    setSplitAmounts({});
    setTransactionId(createTransactionId());
  };

  // IME-safe barcode / search Enter handler: adds exact barcode/SKU match or single search result
  const processBarcodeScan = useCallback(
    async (rawCode: string): Promise<boolean> => {
      const raw = rawCode.trim();
      if (!raw) return false;
      const lower = raw.toLowerCase();

      const exactMatch = catalogue.find(
        (item) =>
          item.barcode_id?.toLowerCase() === lower ||
          item.sku?.toLowerCase() === lower ||
          item.itemid?.toLowerCase() === lower
      );
      if (exactMatch) {
        addToCart(exactMatch);
        onToast?.('Added to bill', `${exactMatch.name} scanned.`, 'success');
        return true;
      }

      if (catalogue.length === 1 && searchTerm.trim() === raw) {
        addToCart(catalogue[0]);
        return true;
      }

      try {
        const res = await api.get<{ list?: PosItem[] }>('/items/search', { q: raw, limit: 5 });
        const hits = Array.isArray(res.data?.list) ? res.data.list : [];
        const remoteExact = hits.find(
          (item) =>
            item.barcode_id?.toLowerCase() === lower ||
            item.sku?.toLowerCase() === lower ||
            item.itemid?.toLowerCase() === lower
        );
        if (remoteExact) {
          addToCart(remoteExact);
          onToast?.('Added to bill', `${remoteExact.name} scanned.`, 'success');
          return true;
        }
        if (hits.length === 1) {
          addToCart(hits[0]);
          onToast?.('Added to bill', `${hits[0].name} scanned.`, 'success');
          return true;
        }
        if (hits.length === 0) {
          onToast?.('No match found', `No garment matched "${raw}".`, 'danger');
        }
      } catch {
        // Leave search results visible
      }
      return false;
    },
    [catalogue, searchTerm, addToCart, onToast]
  );

  // Global keyboard-wedge barcode scanner listener when focus is outside inputs/dialogs
  useEffect(() => {
    const handleGlobalKeyDown = (e: globalThis.KeyboardEvent) => {
      if (checkoutOpen || receipt) return;
      if (e.isComposing || e.keyCode === 229) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;

      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (
        tag === 'INPUT' ||
        tag === 'TEXTAREA' ||
        tag === 'SELECT' ||
        target?.isContentEditable ||
        target?.closest('dialog[open]')
      ) {
        return;
      }

      const now = Date.now();
      if (e.key === 'Enter') {
        const code = scannerBufferRef.current.trim();
        scannerBufferRef.current = '';
        if (code.length >= 3 && now - scannerLastTimeRef.current <= 120) {
          e.preventDefault();
          void processBarcodeScan(code);
        }
        return;
      }

      if (e.key.length === 1) {
        if (now - scannerLastTimeRef.current > 80) {
          scannerBufferRef.current = e.key;
        } else {
          scannerBufferRef.current += e.key;
        }
        scannerLastTimeRef.current = now;
      }
    };

    window.addEventListener('keydown', handleGlobalKeyDown);
    return () => window.removeEventListener('keydown', handleGlobalKeyDown);
  }, [checkoutOpen, receipt, processBarcodeScan]);

  const handleSearchKeyDown = async (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (e.key !== 'Enter') return;
    e.preventDefault();

    const raw = searchTerm.trim();
    if (!raw) return;

    const matched = await processBarcodeScan(raw);
    if (matched) {
      setSearchTerm('');
    }
  };

  const cartCount = useMemo(
    () => cart.reduce((sum, line) => sum + line.quantity, 0),
    [cart]
  );

  const subtotal = useMemo(
    () => cart.reduce((sum, line) => sum + computeLinePricing(line).gross, 0),
    [cart]
  );

  const itemDiscountTotal = useMemo(
    () => cart.reduce((sum, line) => sum + computeLinePricing(line).discount, 0),
    [cart]
  );

  const afterItemDiscounts = useMemo(
    () => Math.max(0, subtotal - itemDiscountTotal),
    [subtotal, itemDiscountTotal]
  );

  const billDiscountAmount = useMemo(() => {
    const parsed = Number(discountInput || 0);
    if (!Number.isFinite(parsed) || parsed <= 0) return 0;
    if (billDiscountType === 'percent') {
      return Math.min(
        afterItemDiscounts,
        Math.round(((afterItemDiscounts * Math.min(100, parsed)) / 100) * 100) / 100
      );
    }
    return Math.min(parsed, afterItemDiscounts);
  }, [discountInput, billDiscountType, afterItemDiscounts]);

  const discountAmount = useMemo(
    () => itemDiscountTotal + billDiscountAmount,
    [itemDiscountTotal, billDiscountAmount]
  );

  const netTotal = useMemo(
    () => Math.max(0, afterItemDiscounts - billDiscountAmount),
    [afterItemDiscounts, billDiscountAmount]
  );

  const splitEntries = useMemo(
    () =>
      paymentOptions
        .map((opt) => ({
          id: opt.id,
          method: opt.label,
          amount: Number(splitAmounts[opt.id] || 0),
        }))
        .filter((entry) => Number.isFinite(entry.amount) && entry.amount > 0),
    [paymentOptions, splitAmounts]
  );

  const splitTotalPaid = useMemo(
    () => splitEntries.reduce((sum, entry) => sum + entry.amount, 0),
    [splitEntries]
  );

  const splitRemaining = useMemo(
    () => Math.round((netTotal - splitTotalPaid) * 100) / 100,
    [netTotal, splitTotalPaid]
  );

  const cashTendered = useMemo(() => {
    if (!tenderedInput.trim()) return netTotal;
    const parsed = Number(tenderedInput);
    return Number.isFinite(parsed) ? parsed : 0;
  }, [tenderedInput, netTotal]);

  const cashChange = useMemo(() => {
    if (!isCashPayment) return 0;
    return Math.max(0, cashTendered - netTotal);
  }, [isCashPayment, cashTendered, netTotal]);

  const handleFillRemainingSplit = (optionId: string) => {
    const current = Number(splitAmounts[optionId] || 0);
    const next = Math.max(0, Math.round((current + splitRemaining) * 100) / 100);
    setSplitAmounts((prev) => ({
      ...prev,
      [optionId]: next > 0 ? String(next) : '',
    }));
  };

  const handleCompleteSale = async () => {
    setCheckoutError(null);

    if (cart.length === 0) {
      setCheckoutError('Add at least one garment before completing the sale.');
      return;
    }

    if (netTotal <= 0) {
      setCheckoutError('Payable total must be greater than Rs 0.');
      return;
    }

    if (isCashPayment && tenderedInput.trim() && cashTendered < netTotal) {
      setCheckoutError(`Tendered cash (${formatPKR(cashTendered)}) is less than ${formatPKR(netTotal)}.`);
      return;
    }

    if (splitMode) {
      if (splitEntries.length === 0) {
        setCheckoutError('Enter split payment amounts across one or more Pakistan payment methods.');
        return;
      }
      if (Math.abs(splitRemaining) > 0.01) {
        setCheckoutError(
          splitRemaining > 0
            ? `Split payments are short by ${formatPKR(splitRemaining)}.`
            : `Split payments exceed bill total by ${formatPKR(Math.abs(splitRemaining))}.`
        );
        return;
      }
    }

    setSubmitting(true);
    try {
      const multiPaymentMap: Record<string, number> = {};
      if (splitMode) {
        splitEntries.forEach((entry) => {
          multiPaymentMap[entry.method] = Math.round(entry.amount * 100) / 100;
        });
      }

      const activeLabel = selectedPaymentOption?.label || selectedPaymentOption?.method || 'Cash';
      const activeAccountDetails = !splitMode ? selectedPaymentOption?.accountDetails || '' : '';
      const combinedNote = [
        saleNote.trim(),
        activeAccountDetails ? `${activeLabel} (${activeAccountDetails})` : '',
      ]
        .filter(Boolean)
        .join(' · ');

      const payload: Record<string, unknown> = {
        items: cart.map((line) => {
          const pricing = computeLinePricing(line);
          return {
            item_id: line.item._id,
            item_name: line.item.name,
            item_price: pricing.unitPrice,
            item_quantity: line.quantity,
            item_unit: line.item.unit || 'qty',
            ...(pricing.discount > 0
              ? {
                  discount_amount: pricing.discount,
                  discount_percentage:
                    line.discountType === 'percent' ? Number(line.discountValue || 0) : 0,
                }
              : {}),
            total_amount: pricing.net,
          };
        }),
        extra_discount: billDiscountAmount,
        extra_discount_type: billDiscountType === 'percent' ? 'percentage' : 'amount',
        sales_total: netTotal,
        payment_mode: splitMode ? 'Multiple' : selectedPaymentOption?.method || activeLabel,
        ...(splitMode ? { multi_payment: multiPaymentMap } : {}),
        ...(selectedCustomer
          ? {
              customer_id: selectedCustomer._id,
              customer_name: selectedCustomer.name,
              customer_phone: selectedCustomer.phone || '',
            }
          : { customer_name: 'Walk-in Customer' }),
        billing_transaction_id: transactionId,
        ...(combinedNote ? { sales_description: combinedNote } : {}),
      };

      const res = await api.post<{
        _id?: string;
        sales_id?: string;
        sale_number?: string;
      }>('/sales', payload);

      const saved = res.data || {};
      const receiptData: CompletedReceipt = {
        sales_id: saved.sale_number || saved.sales_id || saved._id || 'BILL',
        sale_doc_id: String(saved._id || saved.sales_id || ''),
        timestamp: formatPKTDate(new Date(), {
          day: '2-digit',
          month: 'short',
          year: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
          hour12: true,
        }),
        customer_name: selectedCustomer?.name || 'Walk-in Customer',
        customer_phone: selectedCustomer?.phone,
        paymentAccountDetails: activeAccountDetails || undefined,
        items: cart.map((line) => {
          const pricing = computeLinePricing(line);
          return {
            name: line.item.name,
            variant: line.item.variant_value,
            qty: line.quantity,
            unitPrice: pricing.unitPrice,
            lineTotal: pricing.net,
          };
        }),
        subtotal,
        discount: discountAmount,
        total: netTotal,
        payment_mode: splitMode ? 'Split Payment' : activeLabel,
        split_payments: splitMode
          ? splitEntries.map((e) => ({ method: e.method, amount: e.amount }))
          : undefined,
        tendered: isCashPayment ? cashTendered : undefined,
        change: isCashPayment ? cashChange : undefined,
        note: saleNote.trim() || undefined,
      };

      setCheckoutOpen(false);
      setReceipt(receiptData);
      if (autoPrint) {
        setPrintJobData({
          salesId: receiptData.sales_id,
          timestamp: receiptData.timestamp,
          operatorName: user?.name || user?.username,
          customerName: receiptData.customer_name,
          customerPhone: receiptData.customer_phone,
          items: receiptData.items.map((l) => ({
            name: l.name,
            variant: l.variant,
            qty: l.qty,
            unitPrice: l.unitPrice,
            lineTotal: l.lineTotal,
          })),
          subtotal: receiptData.subtotal,
          discount: receiptData.discount,
          total: receiptData.total,
          paymentMode: receiptData.payment_mode,
          paymentAccountDetails: receiptData.paymentAccountDetails,
          splitPayments: receiptData.split_payments,
          tendered: receiptData.tendered,
          change: receiptData.change,
          note: receiptData.note,
        });
      }
      handleClearCart();
      setSelectedCustomer(null);
      setCustomerQuery('');
      onToast?.('Sale completed', `Invoice ${receiptData.sales_id} saved.`, 'success');
      void loadCatalogue();
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Could not complete sale.';
      setCheckoutError(msg);
      onToast?.('Checkout failed', msg, 'danger');
    } finally {
      setSubmitting(false);
    }
  };

  const isOutsideReceipt = (e: React.PointerEvent<HTMLDialogElement>) => {
    const dialog = receiptDialogRef.current;
    if (!dialog) return false;
    const rect = dialog.getBoundingClientRect();
    return (
      e.clientX < rect.left ||
      e.clientX > rect.right ||
      e.clientY < rect.top ||
      e.clientY > rect.bottom
    );
  };

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col gap-2.5 lg:overflow-hidden">
      {/* Header + Mobile Products/Cart Switch */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <h1 className="text-lg font-semibold tracking-tight sm:text-xl">POS Counter</h1>
        </div>

        <div className="flex items-center gap-2">
          <div role="tablist" aria-label="POS view switch" className="corbel-pill-track lg:hidden">
            <button
              type="button"
              role="tab"
              aria-selected={mobileView === 'products'}
              onClick={() => setMobileView('products')}
              className="corbel-pill-tab"
            >
              Garments
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mobileView === 'cart'}
              onClick={() => setMobileView('cart')}
              className="corbel-pill-tab tabular-nums"
            >
              Cart ({cartCount})
            </button>
          </div>

          <button
            type="button"
            onClick={() => void loadCatalogue()}
            disabled={loadingItems}
            aria-label="Refresh garments"
            className="corbel-btn-secondary h-9 min-h-0 px-3 text-xs"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loadingItems ? 'animate-spin' : ''}`} />
            <span className="hidden sm:inline">Refresh</span>
          </button>
        </div>
      </div>

      {/* Main Split Workspace */}
      <div className="grid grid-cols-1 gap-[var(--density-section-gap)] lg:min-h-0 lg:flex-1 lg:grid-cols-12 lg:overflow-hidden">
        {/* Left: Barcode + Garments Grid */}
        <section
          aria-label="Garments catalogue"
          className={`flex-col gap-3 lg:col-span-7 lg:h-full lg:min-h-0 lg:overflow-hidden xl:col-span-8 ${
            mobileView === 'products' ? 'flex' : 'hidden lg:flex'
          }`}
        >
          <div className="corbel-pane flex shrink-0 flex-col gap-2.5 sm:flex-row sm:items-center">
            <div className="relative flex-1">
              <Barcode
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2"
                style={{ color: 'var(--corbel-muted-fg)' }}
                aria-hidden="true"
              />
              <input
                ref={searchInputRef}
                type="search"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                onKeyDown={(e) => void handleSearchKeyDown(e)}
                placeholder="Scan barcode, SKU, or type garment name + Enter..."
                aria-label="Scan barcode or search garment"
                className="corbel-input pl-9"
              />
            </div>

            {categories.length > 0 && (
              <select
                aria-label="Filter by category"
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
                className="corbel-input sm:w-44"
              >
                <option value="">All Categories</option>
                {categories.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            )}
          </div>

          {loadError && (
            <div
              role="alert"
              className="corbel-pane flex items-center justify-between gap-2 text-xs"
              style={{
                borderColor: 'var(--corbel-danger)',
                backgroundColor: 'var(--corbel-danger-bg)',
                color: 'var(--corbel-danger)',
              }}
            >
              <span>{loadError}</span>
              <button
                type="button"
                onClick={() => void loadCatalogue()}
                className="corbel-btn-secondary h-8 min-h-0 px-2.5 text-xs"
              >
                Retry
              </button>
            </div>
          )}

          {loadingItems && catalogue.length === 0 ? (
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
              {[1, 2, 3, 4, 5, 6].map((n) => (
                <div
                  key={n}
                  className="h-28 animate-pulse rounded-xl"
                  style={{ backgroundColor: 'var(--corbel-muted)' }}
                />
              ))}
            </div>
          ) : catalogue.length === 0 ? (
            !searchTerm.trim() && !categoryFilter && canItems ? (
              <PrerequisiteBanner
                stepLabel="Catalogue Empty"
                title="Add garments to stock before billing"
                description="Your POS counter is ready. Add garments and opening stock first so cashiers can ring up bills."
                actionLabel="Add Garments"
                onAction={() => onNavigate?.('items')}
              />
            ) : (
              <div className="corbel-pane flex flex-col items-center justify-center gap-2 py-12 text-center">
                <Package className="h-8 w-8" style={{ color: 'var(--corbel-muted-fg)' }} aria-hidden="true" />
                <p className="text-sm font-medium">No garments found</p>
                <p className="text-xs" style={{ color: 'var(--corbel-muted-fg)' }}>
                  Try another search term{canItems ? ' or add garments under Garments & Stock.' : '.'}
                </p>
                {canItems && (
                  <button
                    type="button"
                    onClick={() => onNavigate?.('items')}
                    className="corbel-btn-secondary mt-1 h-9 min-h-0 px-3 text-xs"
                  >
                    Open Garments &amp; Stock
                  </button>
                )}
              </div>
            )
          ) : (
            <div className="corbel-scroll grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:flex-1 lg:min-h-0 lg:content-start lg:overflow-y-auto lg:pr-1 xl:grid-cols-3">
              {catalogue.map((item) => {
                const tracked = isTrackedStock(item);
                const stock = getAvailableStock(item);
                const outOfStock = tracked && stock <= 0;
                const inCartQty = cart.find((line) => line.item._id === item._id)?.quantity ?? 0;
                const metaParts = [item.category_name, item.variant_value, item.sku || item.itemid].filter(Boolean);

                return (
                  <button
                    key={item._id}
                    type="button"
                    data-list-item="true"
                    disabled={outOfStock}
                    onClick={() => addToCart(item)}
                    className="corbel-pane flex flex-col justify-between gap-3 text-left transition-colors hover:border-[var(--corbel-primary)] disabled:cursor-not-allowed disabled:opacity-55"
                    style={{
                      padding: '0.75rem',
                      backgroundColor: inCartQty > 0 ? 'var(--corbel-accent-soft)' : 'var(--corbel-card)',
                    }}
                  >
                    <div className="relative h-36 w-full overflow-hidden rounded-xl border" style={{ borderColor: 'var(--corbel-border)', backgroundColor: 'var(--corbel-muted)' }}>
                      <SafeImage
                        src={item.image}
                        alt={item.name}
                        fallbackVariant="product"
                        className="h-full w-full"
                        imgClassName="h-full w-full object-cover"
                      />
                      {inCartQty > 0 && (
                        <span
                          className="absolute right-2 top-2 flex h-6 min-w-6 items-center justify-center rounded-full px-2 text-xs font-semibold tabular-nums shadow-sm"
                          style={{
                            backgroundColor: 'var(--corbel-primary)',
                            color: 'var(--corbel-primary-fg)',
                          }}
                        >
                          {inCartQty}
                        </span>
                      )}
                    </div>

                    <div className="flex min-w-0 flex-1 flex-col justify-between gap-2">
                      <div className="min-w-0">
                        <p className="line-clamp-2 text-sm font-semibold leading-snug">
                          {item.name}
                        </p>
                        {metaParts.length > 0 && (
                          <p
                            className="mt-1 truncate text-[11px]"
                            style={{ color: 'var(--corbel-muted-fg)' }}
                          >
                            {metaParts.join(' · ')}
                          </p>
                        )}
                      </div>

                      <div className="flex items-end justify-between gap-2 pt-0.5">
                        <span className="text-base font-bold tabular-nums">
                          {formatPKR(item.selling_price ?? 0)}
                        </span>
                        <span
                          className="shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium tabular-nums"
                          style={{
                            backgroundColor: outOfStock
                              ? 'var(--corbel-danger-bg)'
                              : tracked && stock <= 5
                                ? 'var(--corbel-warning-bg)'
                                : 'var(--corbel-muted)',
                            color: outOfStock
                              ? 'var(--corbel-danger)'
                              : tracked && stock <= 5
                                ? 'var(--corbel-warning)'
                                : 'var(--corbel-muted-fg)',
                          }}
                        >
                          {tracked ? (outOfStock ? 'Out' : `${stock} left`) : 'Open'}
                        </span>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}

          {/* Mobile sticky bar to jump to cart */}
          {cartCount > 0 && (
            <div className="sticky bottom-2 lg:hidden">
              <button
                type="button"
                onClick={() => setMobileView('cart')}
                className="corbel-btn-primary w-full justify-between shadow-lg"
              >
                <span className="flex items-center gap-2">
                  <ShoppingBag className="h-4 w-4" aria-hidden="true" />
                  {cartCount} {cartCount === 1 ? 'garment' : 'garments'} in cart
                </span>
                <span className="font-semibold tabular-nums">{formatPKR(netTotal)} →</span>
              </button>
            </div>
          )}
        </section>

        {/* Right: Cart & Pakistan Payment Checkout */}
        <aside
          aria-label="Checkout cart"
          className={`flex-col gap-3 lg:col-span-5 lg:h-full lg:min-h-0 xl:col-span-4 ${
            mobileView === 'cart' ? 'flex' : 'hidden lg:flex'
          }`}
        >
          <div className="corbel-pane flex flex-col gap-3.5 lg:h-full lg:min-h-0">
            {/* Customer Picker */}
            <div className="flex shrink-0 flex-col gap-1.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold">Customer</span>
                {selectedCustomer && (
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedCustomer(null);
                      setCustomerQuery('');
                    }}
                    className="text-[11px] font-medium underline"
                    style={{ color: 'var(--corbel-muted-fg)' }}
                  >
                    Reset to Walk-in
                  </button>
                )}
              </div>

              {selectedCustomer ? (
                <div
                  className="flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs"
                  style={{
                    backgroundColor: 'var(--corbel-accent-soft)',
                    borderColor: 'var(--corbel-border)',
                  }}
                >
                  <span className="flex items-center gap-1.5 font-medium">
                    <UserCheck className="h-3.5 w-3.5" aria-hidden="true" />
                    {selectedCustomer.name}
                    {selectedCustomer.phone ? ` · ${selectedCustomer.phone}` : ''}
                  </span>
                </div>
              ) : (
                <div className="relative">
                  <Search
                    className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2"
                    style={{ color: 'var(--corbel-muted-fg)' }}
                    aria-hidden="true"
                  />
                  <input
                    type="search"
                    value={customerQuery}
                    onChange={(e) => setCustomerQuery(e.target.value)}
                    placeholder="Walk-in Customer (search name or 03XX...)"
                    aria-label="Search customer"
                    className="corbel-input pl-8 text-xs"
                  />
                  {(customerResults.length > 0 || searchingCustomers) && customerQuery.trim() && (
                    <div
                      className="absolute left-0 right-0 top-full z-20 mt-1 max-h-44 overflow-auto rounded-xl border p-1 shadow-lg"
                      style={{
                        backgroundColor: 'var(--corbel-card-elevated)',
                        borderColor: 'var(--corbel-border)',
                      }}
                    >
                      {searchingCustomers ? (
                        <p className="px-2.5 py-2 text-xs" style={{ color: 'var(--corbel-muted-fg)' }}>
                          Searching customers...
                        </p>
                      ) : (
                        customerResults.map((c) => (
                          <button
                            key={c._id}
                            type="button"
                            onClick={() => {
                              setSelectedCustomer(c);
                              setCustomerQuery('');
                              setCustomerResults([]);
                            }}
                            className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-xs hover:bg-[var(--corbel-muted)]"
                          >
                            <span className="font-medium">{c.name}</span>
                            <span className="tabular-nums" style={{ color: 'var(--corbel-muted-fg)' }}>
                              {c.phone || ''}
                            </span>
                          </button>
                        ))
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Cart Items */}
            <div className="flex flex-col border-t pt-3 lg:min-h-0 lg:flex-1" style={{ borderColor: 'var(--corbel-border)' }}>
              <div className="mb-2 flex shrink-0 items-center justify-between">
                <span className="flex items-center gap-1.5 text-xs font-semibold">
                  <ShoppingCart className="h-3.5 w-3.5" aria-hidden="true" />
                  Bill Items ({cartCount})
                </span>
                {cart.length > 0 && (
                  <button
                    type="button"
                    onClick={handleClearCart}
                    className="text-[11px] font-medium"
                    style={{ color: 'var(--corbel-danger)' }}
                  >
                    Clear cart
                  </button>
                )}
              </div>

              {cart.length === 0 ? (
                <div
                  className="rounded-xl border border-dashed py-8 text-center text-xs"
                  style={{
                    borderColor: 'var(--corbel-border)',
                    color: 'var(--corbel-muted-fg)',
                  }}
                >
                  Tap any garment or scan a barcode to start a bill.
                </div>
              ) : (
                <div className="corbel-scroll flex max-h-80 flex-col gap-2 overflow-y-auto pr-0.5 lg:min-h-0 lg:max-h-none lg:flex-1">
                  {cart.map((line) => {
                    const pricing = computeLinePricing(line);
                    const discType = line.discountType || 'amount';
                    return (
                      <div
                        key={line.item._id}
                        data-list-item="true"
                        className="flex flex-col gap-2 rounded-lg border p-2.5"
                        style={{
                          borderColor: 'var(--corbel-border)',
                          backgroundColor: 'var(--corbel-card-elevated)',
                        }}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-xs font-semibold">{line.item.name}</p>
                            <p className="mt-0.5 text-[11px] tabular-nums" style={{ color: 'var(--corbel-muted-fg)' }}>
                              {line.item.variant_value ? `${line.item.variant_value} · ` : ''}
                              {formatPKR(pricing.unitPrice)} × {line.quantity}
                            </p>
                          </div>

                          <div className="flex shrink-0 items-center gap-1">
                            <button
                              type="button"
                              onClick={() => updateCartQty(line.item._id, -1)}
                              aria-label={`Decrease ${line.item.name}`}
                              className="flex h-7 w-7 items-center justify-center rounded-md border hover:bg-[var(--corbel-muted)]"
                              style={{ borderColor: 'var(--corbel-border)' }}
                            >
                              <Minus className="h-3 w-3" />
                            </button>
                            <span className="w-6 text-center text-xs font-semibold tabular-nums">
                              {line.quantity}
                            </span>
                            <button
                              type="button"
                              onClick={() => updateCartQty(line.item._id, 1)}
                              aria-label={`Increase ${line.item.name}`}
                              className="flex h-7 w-7 items-center justify-center rounded-md border hover:bg-[var(--corbel-muted)]"
                              style={{ borderColor: 'var(--corbel-border)' }}
                            >
                              <Plus className="h-3 w-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() => removeFromCart(line.item._id)}
                              aria-label={`Remove ${line.item.name}`}
                              className="ml-0.5 flex h-7 w-7 items-center justify-center rounded-md hover:bg-[var(--corbel-danger-bg)]"
                              style={{ color: 'var(--corbel-danger)' }}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>

                        <div className="flex items-center justify-between gap-2 border-t pt-1.5 text-[11px]" style={{ borderColor: 'var(--corbel-border)' }}>
                          <div className="flex items-center gap-1">
                            <span style={{ color: 'var(--corbel-muted-fg)' }}>Disc:</span>
                            <div className="inline-flex overflow-hidden rounded border" style={{ borderColor: 'var(--corbel-border)' }}>
                              <button
                                type="button"
                                onClick={() => updateLineDiscount(line.item._id, { discountType: 'amount' })}
                                className="px-1.5 py-0.5 text-[10px] font-semibold"
                                style={{
                                  backgroundColor: discType === 'amount' ? 'var(--corbel-primary)' : 'transparent',
                                  color: discType === 'amount' ? 'var(--corbel-primary-fg)' : 'var(--corbel-muted-fg)',
                                }}
                              >
                                Rs
                              </button>
                              <button
                                type="button"
                                onClick={() => updateLineDiscount(line.item._id, { discountType: 'percent' })}
                                className="px-1.5 py-0.5 text-[10px] font-semibold"
                                style={{
                                  backgroundColor: discType === 'percent' ? 'var(--corbel-primary)' : 'transparent',
                                  color: discType === 'percent' ? 'var(--corbel-primary-fg)' : 'var(--corbel-muted-fg)',
                                }}
                              >
                                %
                              </button>
                            </div>
                            <input
                              type="number"
                              min={0}
                              max={discType === 'percent' ? 100 : pricing.gross}
                              step="1"
                              aria-label={`Discount for ${line.item.name}`}
                              value={line.discountValue ?? ''}
                              onChange={(e) =>
                                updateLineDiscount(line.item._id, { discountValue: e.target.value })
                              }
                              placeholder="0"
                              className="corbel-input h-6 min-h-0 w-16 px-1.5 text-right text-[11px] tabular-nums"
                            />
                          </div>
                          <span className="text-xs font-semibold tabular-nums">
                            {formatPKR(pricing.net)}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Discount & Totals */}
            <div className="flex shrink-0 flex-col gap-2 border-t pt-3 text-xs" style={{ borderColor: 'var(--corbel-border)' }}>
              <div className="flex items-center justify-between">
                <span style={{ color: 'var(--corbel-muted-fg)' }}>Subtotal</span>
                <span className="font-medium tabular-nums">{formatPKR(subtotal)}</span>
              </div>

              {itemDiscountTotal > 0 && (
                <div className="flex items-center justify-between">
                  <span style={{ color: 'var(--corbel-muted-fg)' }}>Item Discounts</span>
                  <span className="font-medium tabular-nums" style={{ color: 'var(--corbel-success)' }}>
                    -{formatPKR(itemDiscountTotal)}
                  </span>
                </div>
              )}

              <div className="flex items-center justify-between gap-2">
                <label htmlFor="pos-discount" style={{ color: 'var(--corbel-muted-fg)' }}>
                  Bill Discount
                </label>
                <div className="flex items-center gap-1.5">
                  <div className="inline-flex overflow-hidden rounded-md border" style={{ borderColor: 'var(--corbel-border)' }}>
                    <button
                      type="button"
                      onClick={() => {
                        setBillDiscountType('amount');
                        setTransactionId(createTransactionId());
                      }}
                      className="px-2 py-1 text-[11px] font-semibold"
                      style={{
                        backgroundColor: billDiscountType === 'amount' ? 'var(--corbel-primary)' : 'transparent',
                        color: billDiscountType === 'amount' ? 'var(--corbel-primary-fg)' : 'var(--corbel-muted-fg)',
                      }}
                    >
                      Rs
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setBillDiscountType('percent');
                        setTransactionId(createTransactionId());
                      }}
                      className="px-2 py-1 text-[11px] font-semibold"
                      style={{
                        backgroundColor: billDiscountType === 'percent' ? 'var(--corbel-primary)' : 'transparent',
                        color: billDiscountType === 'percent' ? 'var(--corbel-primary-fg)' : 'var(--corbel-muted-fg)',
                      }}
                    >
                      %
                    </button>
                  </div>
                  <input
                    id="pos-discount"
                    type="number"
                    min={0}
                    max={billDiscountType === 'percent' ? 100 : afterItemDiscounts}
                    step="1"
                    value={discountInput}
                    onChange={(e) => {
                      setDiscountInput(e.target.value);
                      setTransactionId(createTransactionId());
                    }}
                    placeholder="0"
                    className="corbel-input h-8 min-h-0 w-24 px-2 text-right text-xs tabular-nums"
                  />
                </div>
              </div>

              <div
                className="flex items-center justify-between border-t pt-2 text-base font-semibold"
                style={{ borderColor: 'var(--corbel-border)' }}
              >
                <span>Total (PKR)</span>
                <span className="tabular-nums">{formatPKR(netTotal)}</span>
              </div>

              <button
                type="button"
                disabled={cart.length === 0 || netTotal <= 0}
                onClick={() => {
                  setCheckoutError(null);
                  setCheckoutOpen(true);
                }}
                className="corbel-btn-primary mt-1 w-full font-semibold"
              >
                Checkout · {formatPKR(netTotal)}
              </button>
            </div>
          </div>
        </aside>
      </div>

      {/* Checkout Payment Modal */}
      <dialog
        ref={checkoutDialogRef}
        aria-labelledby={checkoutTitleId}
        {...({ closedby: 'any' } as Record<string, string>)}
        onCancel={() => {
          if (!submitting) setCheckoutOpen(false);
        }}
        onClose={() => {
          if (checkoutOpen && !submitting) setCheckoutOpen(false);
        }}
        onPointerDown={(e) => {
          const dialog = checkoutDialogRef.current;
          if (!dialog) {
            checkoutBackdropPress.current = false;
            return;
          }
          const rect = dialog.getBoundingClientRect();
          checkoutBackdropPress.current =
            e.clientX < rect.left ||
            e.clientX > rect.right ||
            e.clientY < rect.top ||
            e.clientY > rect.bottom;
        }}
        onPointerUp={(e) => {
          const dialog = checkoutDialogRef.current;
          if (!dialog) {
            checkoutBackdropPress.current = false;
            return;
          }
          const rect = dialog.getBoundingClientRect();
          const outside =
            e.clientX < rect.left ||
            e.clientX > rect.right ||
            e.clientY < rect.top ||
            e.clientY > rect.bottom;
          if (!submitting && checkoutBackdropPress.current && outside) {
            setCheckoutOpen(false);
          }
          checkoutBackdropPress.current = false;
        }}
        className="m-auto w-full max-w-lg"
      >
        <div className="flex flex-col gap-4 p-5">
          <div className="flex items-start justify-between gap-2 border-b pb-3" style={{ borderColor: 'var(--corbel-border)' }}>
            <div>
              <h2 id={checkoutTitleId} className="text-base font-semibold">
                Complete Payment
              </h2>
              <p className="mt-0.5 text-xs" style={{ color: 'var(--corbel-muted-fg)' }}>
                {selectedCustomer ? selectedCustomer.name : 'Walk-in Customer'} · {cartCount}{' '}
                {cartCount === 1 ? 'item' : 'items'}
              </p>
            </div>
            <button
              type="button"
              disabled={submitting}
              onClick={() => setCheckoutOpen(false)}
              aria-label="Close payment modal"
              className="flex h-8 w-8 items-center justify-center rounded-lg hover:bg-[var(--corbel-muted)]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div
            className="flex flex-col gap-1.5 rounded-xl border p-3 text-xs"
            style={{ borderColor: 'var(--corbel-border)', backgroundColor: 'var(--corbel-muted)' }}
          >
            <div className="flex items-center justify-between">
              <span style={{ color: 'var(--corbel-muted-fg)' }}>Subtotal</span>
              <span className="font-medium tabular-nums">{formatPKR(subtotal)}</span>
            </div>
            {discountAmount > 0 && (
              <div className="flex items-center justify-between">
                <span style={{ color: 'var(--corbel-muted-fg)' }}>Total Discount</span>
                <span className="font-medium tabular-nums" style={{ color: 'var(--corbel-success)' }}>
                  -{formatPKR(discountAmount)}
                </span>
              </div>
            )}
            <div className="flex items-center justify-between border-t pt-1.5 text-sm font-bold" style={{ borderColor: 'var(--corbel-border)' }}>
              <span>Payable Total</span>
              <span className="tabular-nums">{formatPKR(netTotal)}</span>
            </div>
          </div>

          <div className="flex flex-col gap-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold">Payment Method</span>
              <button
                type="button"
                onClick={() => {
                  setSplitMode((prev) => !prev);
                  setCheckoutError(null);
                }}
                className="flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium hover:bg-[var(--corbel-muted)]"
                style={{
                  borderColor: 'var(--corbel-border)',
                  backgroundColor: splitMode ? 'var(--corbel-accent-soft)' : 'transparent',
                }}
              >
                <Split className="h-3 w-3" aria-hidden="true" />
                {splitMode ? 'Single Mode' : 'Split Payment'}
              </button>
            </div>

            {!splitMode ? (
              <>
                <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
                  {paymentOptions.map((opt) => {
                    const active = selectedPaymentOption?.id === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setSelectedPaymentId(opt.id)}
                        aria-pressed={active}
                        className="flex flex-col items-center justify-center rounded-lg border px-2.5 py-2 text-center text-xs font-medium"
                        style={
                          active
                            ? {
                                backgroundColor: 'var(--corbel-primary)',
                                color: 'var(--corbel-primary-fg)',
                                borderColor: 'transparent',
                              }
                            : {
                                backgroundColor: 'var(--corbel-card-elevated)',
                                color: 'var(--corbel-fg)',
                                borderColor: 'var(--corbel-border)',
                              }
                        }
                      >
                        <span className="truncate">{opt.label}</span>
                        {opt.accountDetails && (
                          <span className="mt-0.5 max-w-full truncate text-[10px] opacity-80">
                            {opt.accountDetails}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>

                {selectedPaymentOption?.accountDetails && (
                  <p className="text-[11px]" style={{ color: 'var(--corbel-muted-fg)' }}>
                    Account: <strong style={{ color: 'var(--corbel-fg)' }}>{selectedPaymentOption.accountDetails}</strong>
                  </p>
                )}

                {isCashPayment && netTotal > 0 && (
                  <div
                    className="flex flex-col gap-2 rounded-xl border p-3"
                    style={{
                      borderColor: 'var(--corbel-border)',
                      backgroundColor: 'var(--corbel-muted)',
                    }}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <label htmlFor="pos-tendered" className="text-xs font-medium">
                        Cash Received (PKR)
                      </label>
                      <input
                        id="pos-tendered"
                        type="number"
                        min={0}
                        step="1"
                        value={tenderedInput}
                        onChange={(e) => setTenderedInput(e.target.value)}
                        placeholder={String(Math.round(netTotal))}
                        className="corbel-input h-8 min-h-0 w-28 px-2 text-right text-xs tabular-nums"
                      />
                    </div>
                    <div className="flex flex-wrap gap-1">
                      <button
                        type="button"
                        onClick={() => setTenderedInput(String(Math.round(netTotal)))}
                        className="rounded border px-2 py-0.5 text-[11px] font-medium"
                        style={{
                          borderColor: 'var(--corbel-border)',
                          backgroundColor: 'var(--corbel-card)',
                        }}
                      >
                        Exact
                      </button>
                      {[500, 1000, 2000, 5000].map((note) => (
                        <button
                          key={note}
                          type="button"
                          onClick={() => setTenderedInput(String(note))}
                          className="rounded border px-2 py-0.5 text-[11px] font-medium tabular-nums"
                          style={{
                            borderColor: 'var(--corbel-border)',
                            backgroundColor: 'var(--corbel-card)',
                          }}
                        >
                          Rs {note.toLocaleString('en-PK')}
                        </button>
                      ))}
                    </div>
                    <div className="flex items-center justify-between text-xs font-semibold">
                      <span>{cashTendered < netTotal ? 'Remaining Due' : 'Change to Return'}</span>
                      <span
                        className="tabular-nums"
                        style={{ color: cashTendered < netTotal ? 'var(--corbel-danger)' : 'var(--corbel-fg)' }}
                      >
                        {formatPKR(cashTendered < netTotal ? netTotal - cashTendered : cashChange)}
                      </span>
                    </div>
                  </div>
                )}
              </>
            ) : (
              <div className="flex flex-col gap-2">
                {paymentOptions.map((opt) => (
                  <div key={opt.id} className="flex items-center justify-between gap-2 text-xs">
                    <div className="w-32 shrink-0">
                      <p className="truncate font-medium">{opt.label}</p>
                      {opt.accountDetails && (
                        <p className="truncate text-[10px]" style={{ color: 'var(--corbel-muted-fg)' }}>
                          {opt.accountDetails}
                        </p>
                      )}
                    </div>
                    <div className="flex flex-1 items-center gap-1">
                      <input
                        type="number"
                        min={0}
                        step="1"
                        aria-label={`${opt.label} amount in PKR`}
                        value={splitAmounts[opt.id] || ''}
                        onChange={(e) =>
                          setSplitAmounts((prev) => ({ ...prev, [opt.id]: e.target.value }))
                        }
                        placeholder="0"
                        className="corbel-input h-8 min-h-0 px-2 text-right text-xs tabular-nums"
                      />
                      {splitRemaining > 0 && (
                        <button
                          type="button"
                          onClick={() => handleFillRemainingSplit(opt.id)}
                          className="shrink-0 rounded border px-2 py-1 text-[11px]"
                          style={{ borderColor: 'var(--corbel-border)' }}
                        >
                          Fill
                        </button>
                      )}
                    </div>
                  </div>
                ))}
                <div
                  className="flex items-center justify-between rounded-lg px-2.5 py-1.5 text-xs font-semibold tabular-nums"
                  style={{
                    backgroundColor:
                      Math.abs(splitRemaining) <= 0.01
                        ? 'var(--corbel-success-bg)'
                        : 'var(--corbel-warning-bg)',
                    color:
                      Math.abs(splitRemaining) <= 0.01
                        ? 'var(--corbel-success)'
                        : 'var(--corbel-warning)',
                  }}
                >
                  <span>{Math.abs(splitRemaining) <= 0.01 ? 'Split balanced' : 'Remaining'}</span>
                  <span>{formatPKR(splitRemaining)}</span>
                </div>
              </div>
            )}

            <input
              type="text"
              value={saleNote}
              onChange={(e) => setSaleNote(e.target.value)}
              placeholder="Optional bill note or reference..."
              aria-label="Bill note"
              className="corbel-input h-9 min-h-0 text-xs"
            />
          </div>

          {checkoutError && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg border px-3 py-2 text-xs font-medium"
              style={{
                borderColor: 'var(--corbel-danger)',
                backgroundColor: 'var(--corbel-danger-bg)',
                color: 'var(--corbel-danger)',
              }}
            >
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{checkoutError}</span>
            </div>
          )}

          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <button
              type="button"
              disabled={submitting}
              onClick={() => setCheckoutOpen(false)}
              className="corbel-btn-secondary w-full sm:w-auto"
            >
              Back to Bill
            </button>
            <button
              type="button"
              disabled={submitting || cart.length === 0}
              onClick={() => void handleCompleteSale()}
              className="corbel-btn-primary w-full font-semibold sm:w-auto"
            >
              {submitting ? 'Completing Sale...' : `Complete Sale · ${formatPKR(netTotal)}`}
            </button>
          </div>
        </div>
      </dialog>

      {/* Printable Receipt Modal */}
      <dialog
        ref={receiptDialogRef}
        aria-labelledby={receiptTitleId}
        {...({ closedby: 'any' } as Record<string, string>)}
        onCancel={() => setReceipt(null)}
        onClose={() => {
          if (receipt) setReceipt(null);
        }}
        onPointerDown={(e) => {
          pressedOutsideRef.current = isOutsideReceipt(e);
        }}
        onPointerUp={(e) => {
          if (pressedOutsideRef.current && isOutsideReceipt(e)) {
            setReceipt(null);
          }
          pressedOutsideRef.current = false;
        }}
        className="m-auto"
      >
        {receipt && (
          <div className="flex max-h-[90svh] flex-col">
            <div
              className="flex items-center justify-between border-b px-5 py-3.5"
              style={{ borderColor: 'var(--corbel-border)' }}
            >
              <div className="flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4" style={{ color: 'var(--corbel-success)' }} />
                <h1 id={receiptTitleId} className="text-sm font-semibold">
                  Sale Receipt · {receipt.sales_id}
                </h1>
              </div>
              <button
                type="button"
                onClick={() => setReceipt(null)}
                aria-label="Close receipt"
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
                  <p className="text-sm font-bold tracking-tight">ELiteDev Garments</p>
                  <p className="mt-0.5 tabular-nums" style={{ color: 'var(--corbel-muted-fg)' }}>
                    Invoice #{receipt.sales_id} · {receipt.timestamp} PKT
                  </p>
                  <p className="mt-0.5" style={{ color: 'var(--corbel-muted-fg)' }}>
                    Customer: {receipt.customer_name}
                    {receipt.customer_phone ? ` (${receipt.customer_phone})` : ''}
                  </p>
                </div>

                <div className="my-3 flex flex-col gap-1.5 border-b pb-3" style={{ borderColor: 'var(--corbel-border)' }}>
                  {receipt.items.map((line, idx) => (
                    <div key={`${line.name}-${idx}`} className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="font-medium">
                          {line.name}
                          {line.variant ? ` (${line.variant})` : ''}
                        </p>
                        <p className="tabular-nums" style={{ color: 'var(--corbel-muted-fg)' }}>
                          {line.qty} × {formatPKR(line.unitPrice)}
                        </p>
                      </div>
                      <span className="shrink-0 font-semibold tabular-nums">
                        {formatPKR(line.lineTotal)}
                      </span>
                    </div>
                  ))}
                </div>

                <div className="flex flex-col gap-1 tabular-nums">
                  <div className="flex justify-between">
                    <span style={{ color: 'var(--corbel-muted-fg)' }}>Subtotal</span>
                    <span>{formatPKR(receipt.subtotal)}</span>
                  </div>
                  {receipt.discount > 0 && (
                    <div className="flex justify-between">
                      <span style={{ color: 'var(--corbel-muted-fg)' }}>Discount</span>
                      <span>-{formatPKR(receipt.discount)}</span>
                    </div>
                  )}
                  <div className="mt-1 flex justify-between border-t pt-1.5 text-sm font-bold" style={{ borderColor: 'var(--corbel-border)' }}>
                    <span>Total Paid ({receipt.payment_mode})</span>
                    <span>{formatPKR(receipt.total)}</span>
                  </div>
                  {receipt.split_payments && (
                    <div className="mt-1 flex flex-col gap-0.5 pl-2" style={{ color: 'var(--corbel-muted-fg)' }}>
                      {receipt.split_payments.map((sp) => (
                        <div key={sp.method} className="flex justify-between">
                          <span>{sp.method}</span>
                          <span>{formatPKR(sp.amount)}</span>
                        </div>
                      ))}
                    </div>
                  )}
                  {receipt.tendered !== undefined && (
                    <div className="mt-1 flex justify-between" style={{ color: 'var(--corbel-muted-fg)' }}>
                      <span>Cash Tendered / Change</span>
                      <span>
                        {formatPKR(receipt.tendered)} / {formatPKR(receipt.change ?? 0)}
                      </span>
                    </div>
                  )}
                </div>
              </div>
            </div>

            <div
              className="flex flex-col gap-3 border-t px-5 py-3.5"
              style={{ borderColor: 'var(--corbel-border)' }}
            >
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2">
                  <label htmlFor="pos-print-format" className="font-medium" style={{ color: 'var(--corbel-muted-fg)' }}>
                    Format
                  </label>
                  <select
                    id="pos-print-format"
                    value={printFormat}
                    onChange={(e) => setPrintFormat(e.target.value as PrintFormat)}
                    className="corbel-input h-8 min-h-0 w-36 px-2 text-xs"
                  >
                    <option value="thermal80">80mm Thermal</option>
                    <option value="thermal58">58mm Compact</option>
                    <option value="a4">A4 Invoice</option>
                  </select>
                </div>
                <label className="flex cursor-pointer items-center gap-1.5 font-medium" style={{ color: 'var(--corbel-muted-fg)' }}>
                  <input
                    type="checkbox"
                    checked={autoPrint}
                    onChange={(e) => setAutoPrint(e.target.checked)}
                    className="h-3.5 w-3.5 rounded"
                  />
                  Auto-print on sale
                </label>
              </div>

              <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-between">
                {canOrders ? (
                  <button
                    type="button"
                    onClick={() => {
                      setReceipt(null);
                      onNavigate?.('orders');
                    }}
                    className="corbel-btn-secondary w-full sm:w-auto"
                  >
                    View Orders
                  </button>
                ) : (
                  <span />
                )}
                <div className="flex flex-col-reverse gap-2 sm:flex-row">
                  <button
                    type="button"
                    onClick={() => {
                      if (!receipt) return;
                      const job: ReceiptPrintData = {
                        salesId: receipt.sales_id,
                        timestamp: receipt.timestamp,
                        operatorName: user?.name || user?.username,
                        customerName: receipt.customer_name,
                        customerPhone: receipt.customer_phone,
                        items: receipt.items.map((l) => ({
                          name: l.name,
                          variant: l.variant,
                          qty: l.qty,
                          unitPrice: l.unitPrice,
                          lineTotal: l.lineTotal,
                        })),
                        subtotal: receipt.subtotal,
                        discount: receipt.discount,
                        total: receipt.total,
                        paymentMode: receipt.payment_mode,
                        paymentAccountDetails: receipt.paymentAccountDetails,
                        splitPayments: receipt.split_payments,
                        tendered: receipt.tendered,
                        change: receipt.change,
                        note: receipt.note,
                      };
                      setReceipt(null);
                      setPrintJobData(job);
                    }}
                    className="corbel-btn-secondary w-full sm:w-auto"
                  >
                    <Printer className="h-4 w-4" aria-hidden="true" />
                    Print Receipt
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setReceipt(null);
                      searchInputRef.current?.focus();
                    }}
                    className="corbel-btn-primary w-full sm:w-auto"
                  >
                    New Sale
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
      </dialog>

      <PrintJobModal
        open={Boolean(printJobData)}
        data={printJobData}
        format={printFormat}
        onClose={() => setPrintJobData(null)}
      />
    </div>
  );
}

export default PosPage;
