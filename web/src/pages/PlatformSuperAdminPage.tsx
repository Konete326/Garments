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
  type PointerEvent as ReactPointerEvent,
} from 'react';
import {
  AlertCircle,
  ArrowRightLeft,
  Building2,
  CalendarClock,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Database,
  Download,
  Edit3,
  Eye,
  EyeOff,
  FileJson,
  KeyRound,
  Loader2,
  PauseCircle,
  PlayCircle,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  api,
  createPlatformTenant,
  deletePlatformTenant,
  exportPlatformTenantData,
  getPlatformTenantCredentials,
  getPlatformTenantImportProgress,
  importPlatformTenantData,
  listPlatformTenants,
  startPlatformTenantImport,
  testTenantMongoUri,
  updatePlatformTenant,
  ApiError,
  type CreatePlatformTenantInput,
  type PlatformTenantCredentials,
  type PlatformTenantItem,
  type TenantExportBundle,
  type TenantImportCommitResult,
  type TenantImportPreviewResult,
  type TestTenantUriResult,
  type UpdatePlatformTenantInput,
} from '@/lib/api';
import { useRealtimeRefresh } from '@/lib/useRealtimeRefresh';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { DataPagination } from '@/components/DataPagination';
import { PadlockPasswordModal } from '@/components/PadlockPasswordModal';
import {
  hasValidationErrors,
  sanitizePakistanPhoneInput,
  validateEmail,
  validatePakistanPhone,
  validatePassword,
  validateRequiredText,
  validateUrl,
} from '@/lib/validation';

export interface PlatformSuperAdminPageProps {
  onToast?: (title: string, detail?: string, tone?: 'default' | 'success' | 'danger') => void;
}

type StatusFilter = 'all' | 'active' | 'suspended';
type TrialPreset = '14' | '30' | '60' | '90' | 'custom';
type ImportTab = 'uri' | 'bundle';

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

function getTenantId(t: PlatformTenantItem): string {
  return t.tenant_id;
}

function getTenantOwnerName(t: PlatformTenantItem): string {
  return t.owner_name || '';
}

function getTenantOwnerEmail(t: PlatformTenantItem): string {
  return t.owner_email || '';
}

function generateStrongPassword(length = 12): string {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower = 'abcdefghijkmnopqrstuvwxyz';
  const digits = '23456789';
  const symbols = '!@#$%';
  const all = upper + lower + digits + symbols;
  const chars = [
    upper[Math.floor(Math.random() * upper.length)],
    lower[Math.floor(Math.random() * lower.length)],
    digits[Math.floor(Math.random() * digits.length)],
    symbols[Math.floor(Math.random() * symbols.length)],
  ];
  for (let i = chars.length; i < length; i++) {
    chars.push(all[Math.floor(Math.random() * all.length)]);
  }
  return chars.sort(() => Math.random() - 0.5).join('');
}

function addDaysIsoDate(days: number): string {
  const dt = new Date(Date.now() + days * 86_400_000);
  return dt.toISOString().slice(0, 10);
}

function formatTrialEndPreview(dateStr: string): string {
  if (!dateStr) return 'Select an end date';
  const parsed = new Date(`${dateStr}T23:59:59`);
  if (Number.isNaN(parsed.getTime())) return 'Invalid date';
  return new Intl.DateTimeFormat('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(parsed);
}

function getTenantPlanBadge(t: PlatformTenantItem): {
  label: string;
  tone: 'paid' | 'trial' | 'expired';
} {
  if (t.plan_type !== 'trial') {
    return { label: 'Paid', tone: 'paid' };
  }
  if (t.is_trial_expired || (typeof t.trial_days_remaining === 'number' && t.trial_days_remaining <= 0)) {
    return { label: 'Trial Expired', tone: 'expired' };
  }
  if (typeof t.trial_days_remaining === 'number') {
    return { label: `Trial · ${t.trial_days_remaining}d left`, tone: 'trial' };
  }
  if (t.trial_ends_at) {
    const diff = Math.ceil((new Date(t.trial_ends_at).getTime() - Date.now()) / 86_400_000);
    if (diff <= 0) return { label: 'Trial Expired', tone: 'expired' };
    return { label: `Trial · ${diff}d left`, tone: 'trial' };
  }
  return { label: `Trial · ${t.trial_days || 30}d`, tone: 'trial' };
}

function formatUriSummary(res: TestTenantUriResult): string {
  if (!res.ok) return res.message || 'Could not reach MongoDB cluster.';
  const total = res.counts?.total ?? 0;
  if (!res.hasData || total === 0) {
    return `Empty database${res.dbName ? ` (${res.dbName})` : ''} — ready for fresh start.`;
  }
  const c = res.counts;
  const parts = [
    c?.categories ? `${c.categories} categories` : '',
    c?.products || c?.items ? `${(c.products || 0) + (c.items || 0)} products` : '',
    c?.customers ? `${c.customers} customers` : '',
    c?.orders || c?.sales ? `${(c.orders || 0) + (c.sales || 0)} orders` : '',
  ].filter(Boolean);
  return `Existing data found: ${total} records${parts.length ? ` (${parts.join(', ')})` : ''}`;
}

export function PlatformSuperAdminPage({ onToast }: PlatformSuperAdminPageProps) {
  const [tenants, setTenants] = useState<PlatformTenantItem[]>([]);
  const [totalItems, setTotalItems] = useState(0);
  const [summary, setSummary] = useState<{
    total: number;
    active: number;
    suspended: number;
    dedicated: number;
  }>({ total: 0, active: 0, suspended: 0, dedicated: 0 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(5);
  const [searchInput, setSearchInput] = useState('');
  const [appliedSearch, setAppliedSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');

  // Create / Edit Modal
  const [modalOpen, setModalOpen] = useState(false);
  const [editingTenant, setEditingTenant] = useState<PlatformTenantItem | null>(null);
  const [saving, setSaving] = useState(false);

  // 1. Store & Admin Login
  const [shopName, setShopName] = useState('');
  const [adminName, setAdminName] = useState('');
  const [adminEmail, setAdminEmail] = useState('');
  const [adminPassword, setAdminPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [tenantStatus, setTenantStatus] = useState<'active' | 'suspended'>('active');

  // 2. Subscription / Trial Plan
  const [planType, setPlanType] = useState<'trial' | 'paid'>('trial');
  const [trialPreset, setTrialPreset] = useState<TrialPreset>('30');
  const [customTrialDate, setCustomTrialDate] = useState(() => addDaysIsoDate(30));

  // 3. Dedicated Database + Test-gated Import
  const [mongoUri, setMongoUri] = useState('');
  const [showMongoUri, setShowMongoUri] = useState(false);
  const [testingUri, setTestingUri] = useState(false);
  const [uriTestResult, setUriTestResult] = useState<TestTenantUriResult | null>(null);
  const [importOnCreate, setImportOnCreate] = useState(false);
  const [createProgress, setCreateProgress] = useState<{ pct: number; label: string } | null>(null);

  // 4. Collapsible Optional Store Details
  const [showOptionalDetails, setShowOptionalDetails] = useState(false);
  const [phone, setPhone] = useState('');
  const [city, setCity] = useState('');
  const [address, setAddress] = useState('');
  const [website, setWebsite] = useState('');
  const [receiptFooter, setReceiptFooter] = useState('');

  // Validation state
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [submitted, setSubmitted] = useState(false);

  // View Details Modal (with Credentials, Plan Actions, Export, Import)
  const [viewTenant, setViewTenant] = useState<PlatformTenantItem | null>(null);
  const [viewCreds, setViewCreds] = useState<PlatformTenantCredentials | null>(null);
  const [viewCredsLoading, setViewCredsLoading] = useState(false);
  const [viewCredsError, setViewCredsError] = useState<string | null>(null);
  const [showViewPass, setShowViewPass] = useState(false);
  const [showViewUri, setShowViewUri] = useState(false);
  const [exportProgress, setExportProgress] = useState<{ pct: number; label: string } | null>(null);

  // Edit prefill + Copy
  const [initialCreds, setInitialCreds] = useState<{ password: string; mongodbUri: string } | null>(null);
  const [loadingEditCreds, setLoadingEditCreds] = useState(false);
  const [copiedField, setCopiedField] = useState<'email' | 'password' | 'uri' | null>(null);

  // Dedicated Import / Migrate Modal
  const [importTargetTenant, setImportTargetTenant] = useState<PlatformTenantItem | null>(null);
  const [importTab, setImportTab] = useState<ImportTab>('uri');
  const [useOwnUri, setUseOwnUri] = useState(true);
  const [importSourceUri, setImportSourceUri] = useState('');
  const [showImportUri, setShowImportUri] = useState(false);
  const [testingImportUri, setTestingImportUri] = useState(false);
  const [importUriTest, setImportUriTest] = useState<TestTenantUriResult | null>(null);
  const [bundleFileName, setBundleFileName] = useState('');
  const [parsedBundle, setParsedBundle] = useState<TenantExportBundle | null>(null);
  const [bundleError, setBundleError] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewResult, setPreviewResult] = useState<TenantImportPreviewResult | null>(null);
  const [importing, setImporting] = useState(false);
  const [importProgress, setImportProgress] = useState<{ pct: number; label: string } | null>(null);
  const [importCommitResult, setImportCommitResult] = useState<TenantImportCommitResult | null>(null);
  const [importError, setImportError] = useState<string | null>(null);

  // Confirm dialogs + Step 1 Padlock password verification
  const [passwordTarget, setPasswordTarget] = useState<PlatformTenantItem | null>(null);
  const [verifiedDeletePassword, setVerifiedDeletePassword] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<PlatformTenantItem | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [statusToggleTarget, setStatusToggleTarget] = useState<PlatformTenantItem | null>(null);
  const [togglingStatus, setTogglingStatus] = useState(false);
  const [planActionTarget, setPlanActionTarget] = useState<{
    tenant: PlatformTenantItem;
    action: 'extend_month' | 'activate_paid';
  } | null>(null);
  const [updatingPlan, setUpdatingPlan] = useState(false);

  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const backdropPress = useRef(false);
  const dialogTitleId = useId();

  const viewDialogRef = useRef<HTMLDialogElement | null>(null);
  const viewBackdropPress = useRef(false);
  const viewTitleId = useId();

  const importDialogRef = useRef<HTMLDialogElement | null>(null);
  const importBackdropPress = useRef(false);
  const importTitleId = useId();

  const copyField = (field: 'email' | 'password' | 'uri', value: string) => {
    if (!value) return;
    void navigator.clipboard?.writeText(value).then(() => {
      setCopiedField(field);
      window.setTimeout(() => {
        setCopiedField((curr) => (curr === field ? null : curr));
      }, 1800);
    });
  };

  const loadTenants = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await listPlatformTenants({
        page,
        limit: pageSize,
        search: appliedSearch || undefined,
        status: statusFilter,
      });
      setTenants(res.list);
      setTotalItems(res.total);
      if (res.summary) {
        setSummary({
          total: Number(res.summary.total ?? res.total ?? 0),
          active: Number(res.summary.active ?? 0),
          suspended: Number(res.summary.suspended ?? 0),
          dedicated: Number(res.summary.dedicated ?? 0),
        });
      } else {
        setSummary({
          total: res.total,
          active: res.list.filter((t) => t.status === 'active').length,
          suspended: res.list.filter((t) => t.status === 'suspended').length,
          dedicated: res.list.filter((t) => t.has_dedicated_uri).length,
        });
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load store admins.');
    } finally {
      setLoading(false);
    }
  }, [page, pageSize, appliedSearch, statusFilter]);

  useEffect(() => {
    void loadTenants();
  }, [loadTenants]);

  useRealtimeRefresh(() => {
    void loadTenants();
  });

  useEffect(() => {
    const d = dialogRef.current;
    if (!d) return;
    if (modalOpen && !d.open) d.showModal();
    else if (!modalOpen && d.open) d.close();
  }, [modalOpen]);

  useEffect(() => {
    const d = viewDialogRef.current;
    if (!d) return;
    if (viewTenant && !d.open) d.showModal();
    else if (!viewTenant && d.open) d.close();
  }, [viewTenant]);

  useEffect(() => {
    const d = importDialogRef.current;
    if (!d) return;
    if (importTargetTenant && !d.open) d.showModal();
    else if (!importTargetTenant && d.open) d.close();
  }, [importTargetTenant]);

  const effectiveTrialEndDate = useMemo(() => {
    if (trialPreset === 'custom') return customTrialDate;
    return addDaysIsoDate(Number(trialPreset));
  }, [trialPreset, customTrialDate]);

  const formErrors = useMemo(() => {
    const uriTrimmed = mongoUri.trim();
    let uriErr: string | null = null;
    if (!editingTenant && !uriTrimmed) {
      uriErr = 'Dedicated MongoDB URI is required';
    } else if (uriTrimmed && !/^mongodb(\+srv)?:\/\/.+/i.test(uriTrimmed)) {
      uriErr = 'Must start with mongodb:// or mongodb+srv://';
    }
    let trialErr: string | null = null;
    if (planType === 'trial' && trialPreset === 'custom' && !customTrialDate) {
      trialErr = 'Select a trial end date';
    }
    return {
      shopName: validateRequiredText(shopName, 'Store Name', 2),
      adminName: validateRequiredText(adminName, 'Admin Name', 2),
      adminEmail: validateEmail(adminEmail, true),
      adminPassword: validatePassword(adminPassword, !editingTenant, 6),
      mongoUri: uriErr,
      trialDate: trialErr,
      phone: validatePakistanPhone(phone, false),
      website: validateUrl(website, false),
    };
  }, [
    shopName,
    adminName,
    adminEmail,
    adminPassword,
    mongoUri,
    planType,
    trialPreset,
    customTrialDate,
    phone,
    website,
    editingTenant,
  ]);

  const showErr = (field: keyof typeof formErrors) =>
    submitted || touched[field] ? formErrors[field] : null;

  const openCreateModal = () => {
    setEditingTenant(null);
    setShopName('');
    setAdminName('');
    setAdminEmail('');
    setAdminPassword('');
    setShowPassword(false);
    setTenantStatus('active');
    setPlanType('trial');
    setTrialPreset('30');
    setCustomTrialDate(addDaysIsoDate(30));
    setMongoUri('');
    setShowMongoUri(false);
    setUriTestResult(null);
    setImportOnCreate(false);
    setCreateProgress(null);
    setShowOptionalDetails(false);
    setPhone('');
    setCity('');
    setAddress('');
    setWebsite('');
    setReceiptFooter('');
    setTouched({});
    setSubmitted(false);
    setInitialCreds(null);
    setLoadingEditCreds(false);
    setCopiedField(null);
    setModalOpen(true);
  };

  const openEditModal = (t: PlatformTenantItem) => {
    setEditingTenant(t);
    setShopName(t.shop_name || '');
    setAdminName(getTenantOwnerName(t));
    setAdminEmail(getTenantOwnerEmail(t));
    setAdminPassword('');
    setShowPassword(false);
    setTenantStatus(t.status || 'active');
    setPlanType(t.plan_type === 'trial' ? 'trial' : 'paid');
    if (t.trial_ends_at) {
      setTrialPreset('custom');
      setCustomTrialDate(String(t.trial_ends_at).slice(0, 10));
    } else {
      const daysStr = String(t.trial_days || 30);
      if (daysStr === '14' || daysStr === '30' || daysStr === '60' || daysStr === '90') {
        setTrialPreset(daysStr);
      } else {
        setTrialPreset('30');
      }
      setCustomTrialDate(addDaysIsoDate(t.trial_days || 30));
    }
    setMongoUri('');
    setShowMongoUri(false);
    setUriTestResult(null);
    setImportOnCreate(false);
    setCreateProgress(null);
    const hasOptional = Boolean(
      t.profile_defaults?.phone ||
        t.profile_defaults?.city ||
        t.profile_defaults?.address ||
        t.profile_defaults?.website ||
        t.profile_defaults?.receipt_footer
    );
    setShowOptionalDetails(hasOptional);
    setPhone(t.profile_defaults?.phone || '');
    setCity(t.profile_defaults?.city || '');
    setAddress(t.profile_defaults?.address || '');
    setWebsite(t.profile_defaults?.website || '');
    setReceiptFooter(t.profile_defaults?.receipt_footer || '');
    setTouched({});
    setSubmitted(false);
    setInitialCreds(null);
    setCopiedField(null);
    setModalOpen(true);

    setLoadingEditCreds(true);
    void getPlatformTenantCredentials(getTenantId(t))
      .then((creds) => {
        const pwd = creds.admin_password || '';
        const uri = creds.mongodb_uri || '';
        setInitialCreds({ password: pwd, mongodbUri: uri });
        if (pwd) setAdminPassword(pwd);
        if (uri) setMongoUri(uri);
      })
      .catch(() => {})
      .finally(() => {
        setLoadingEditCreds(false);
      });
  };

  const openViewModal = (t: PlatformTenantItem) => {
    setViewTenant(t);
    setViewCreds(null);
    setViewCredsError(null);
    setShowViewPass(false);
    setShowViewUri(false);
    setExportProgress(null);
    setCopiedField(null);
    setViewCredsLoading(true);
    void getPlatformTenantCredentials(getTenantId(t))
      .then((creds) => setViewCreds(creds))
      .catch((err) => {
        setViewCredsError(err instanceof ApiError ? err.message : 'Unable to load credentials.');
      })
      .finally(() => setViewCredsLoading(false));
  };

  const runPreview = async (
    target: PlatformTenantItem,
    mode: ImportTab,
    ownUriFlag: boolean,
    srcUri: string,
    bundleObj: TenantExportBundle | null = null
  ) => {
    setPreviewLoading(true);
    setImportError(null);
    setPreviewResult(null);
    setImportCommitResult(null);
    try {
      const res = await importPlatformTenantData(getTenantId(target), {
        mode,
        sourceUri: mode === 'uri' ? (ownUriFlag ? undefined : srcUri.trim()) : undefined,
        bundle: mode === 'bundle' ? bundleObj : undefined,
        dryRun: true,
      });
      if (res.dryRun) {
        setPreviewResult(res);
      }
    } catch (err) {
      setImportError(err instanceof ApiError ? err.message : 'Unable to preview import.');
    } finally {
      setPreviewLoading(false);
    }
  };

  const runServerTrackedImport = async (
    tenantId: string,
    payload: { mode: 'uri' | 'bundle'; sourceUri?: string; bundle?: unknown },
    onProgress: (p: { pct: number; label: string }) => void
  ) => {
    const started = await startPlatformTenantImport(tenantId, payload);
    onProgress({ pct: 0, label: `Starting (${started.total} records)...` });
    while (true) {
      await new Promise((r) => window.setTimeout(r, 350));
      const prog = await getPlatformTenantImportProgress(tenantId, started.jobId);
      const countText = prog.total > 0 ? ` (${prog.processed}/${prog.total})` : '';
      onProgress({
        pct: Math.max(0, Math.min(100, Number(prog.percent ?? 0))),
        label: `${prog.phase || 'Transferring...'}${countText}`,
      });
      if (prog.status === 'completed') {
        return prog;
      }
      if (prog.status === 'failed') {
        throw new Error(prog.error || 'Import job failed.');
      }
    }
  };

  const openImportModal = (
    t: PlatformTenantItem,
    prefillUri?: string,
    prefillTest?: TestTenantUriResult | null
  ) => {
    setImportTargetTenant(t);
    setImportTab('uri');
    setUseOwnUri(!prefillUri);
    setImportSourceUri(prefillUri || '');
    setShowImportUri(false);
    setImportUriTest(prefillTest || null);
    setBundleFileName('');
    setParsedBundle(null);
    setBundleError(null);
    setPreviewResult(null);
    setImportCommitResult(null);
    setImportProgress(null);
    setImportError(null);

    if (prefillUri && prefillTest?.ok && prefillTest?.hasData && (prefillTest.counts?.total ?? 0) > 0) {
      void runPreview(t, 'uri', false, prefillUri);
    } else if (!prefillUri) {
      void getPlatformTenantCredentials(getTenantId(t))
        .then((creds) => {
          if (creds.mongodb_uri) {
            setImportSourceUri(creds.mongodb_uri);
          }
        })
        .catch(() => {});
    }
  };

  const handleTestUri = async () => {
    const trimmed = mongoUri.trim();
    if (!trimmed || !/^mongodb(\+srv)?:\/\/.+/i.test(trimmed)) {
      setTouched((prev) => ({ ...prev, mongoUri: true }));
      return;
    }
    setTestingUri(true);
    setUriTestResult(null);
    try {
      const res = await testTenantMongoUri(trimmed);
      setUriTestResult(res);
      if (res.ok && res.hasData && (res.counts?.total ?? 0) > 0 && !editingTenant) {
        setImportOnCreate(true);
      }
    } catch (err) {
      setUriTestResult({
        ok: false,
        message: err instanceof ApiError ? err.message : 'Connection test failed.',
      });
    } finally {
      setTestingUri(false);
    }
  };

  const handleTestImportUri = async () => {
    const trimmed = importSourceUri.trim();
    if (!trimmed || !/^mongodb(\+srv)?:\/\/.+/i.test(trimmed)) {
      setImportError('Enter a valid MongoDB Atlas URI starting with mongodb:// or mongodb+srv://.');
      return;
    }
    setTestingImportUri(true);
    setImportError(null);
    setImportUriTest(null);
    setPreviewResult(null);
    setImportCommitResult(null);
    try {
      const res = await testTenantMongoUri(trimmed);
      setImportUriTest(res);
      if (res.ok && res.hasData && (res.counts?.total ?? 0) > 0 && importTargetTenant) {
        await runPreview(importTargetTenant, 'uri', useOwnUri, trimmed);
      }
    } catch (err) {
      setImportUriTest({
        ok: false,
        message: err instanceof ApiError ? err.message : 'Connection test failed.',
      });
    } finally {
      setTestingImportUri(false);
    }
  };

  const handleSaveTenant = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitted(true);
    if (hasValidationErrors(formErrors)) return;

    const profileDefaults = {
      phone: phone.trim() || undefined,
      city: city.trim() || undefined,
      address: address.trim() || undefined,
      website: website.trim() || undefined,
      receipt_footer: receiptFooter.trim() || undefined,
    };

    const trialPayload =
      planType === 'trial'
        ? trialPreset === 'custom'
          ? {
              plan_type: 'trial' as const,
              trial_ends_at: new Date(`${customTrialDate}T23:59:59.999Z`).toISOString(),
            }
          : {
              plan_type: 'trial' as const,
              trial_days: Number(trialPreset),
            }
        : {
            plan_type: 'paid' as const,
          };

    setSaving(true);
    try {
      if (!editingTenant) {
        const shouldImportAfter =
          importOnCreate &&
          Boolean(uriTestResult?.ok && uriTestResult?.hasData && (uriTestResult.counts?.total ?? 0) > 0);
        if (shouldImportAfter) {
          setCreateProgress({ pct: 25, label: 'Creating Store Admin...' });
        }
        const payload: CreatePlatformTenantInput = {
          shop_name: shopName.trim(),
          owner_name: adminName.trim(),
          owner_email: adminEmail.trim(),
          password: adminPassword.trim(),
          mongodb_uri: mongoUri.trim(),
          status: tenantStatus,
          ...trialPayload,
          profile_defaults: profileDefaults,
        };
        const created = await createPlatformTenant(payload);

        if (shouldImportAfter && created?.tenant_id) {
          const finalProg = await runServerTrackedImport(
            created.tenant_id,
            { mode: 'uri', sourceUri: mongoUri.trim() },
            (p) => setCreateProgress(p)
          );
          onToast?.(
            'Store Admin created & data imported',
            `${shopName.trim()} ready with ${finalProg.imported.total} imported records.`,
            'success'
          );
        } else {
          onToast?.(
            'Store Admin created',
            `${shopName.trim()} is ready (${planType === 'trial' ? 'Free Trial' : 'Full Plan'}).`,
            'success'
          );
        }
      } else {
        const payload: UpdatePlatformTenantInput = {
          shop_name: shopName.trim(),
          owner_name: adminName.trim(),
          owner_email: adminEmail.trim(),
          status: tenantStatus,
          ...trialPayload,
          profile_defaults: profileDefaults,
        };
        if (adminPassword.trim() && adminPassword !== initialCreds?.password) {
          payload.password = adminPassword.trim();
        }
        if (mongoUri.trim() && mongoUri.trim() !== initialCreds?.mongodbUri) {
          payload.mongodb_uri = mongoUri.trim();
        }
        await updatePlatformTenant(getTenantId(editingTenant), payload);
        onToast?.('Store Admin updated', `${shopName.trim()} settings saved.`, 'success');
      }
      setModalOpen(false);
      await loadTenants();
    } catch (err) {
      onToast?.(
        editingTenant ? 'Update failed' : 'Could not create Store Admin',
        err instanceof ApiError ? err.message : 'Check details and try again.',
        'danger'
      );
    } finally {
      setSaving(false);
      setCreateProgress(null);
    }
  };

  const handleExportStore = async (t: PlatformTenantItem) => {
    setExportProgress({ pct: 25, label: 'Connecting to store database...' });
    const timer1 = window.setTimeout(() => setExportProgress({ pct: 65, label: 'Reading store records...' }), 300);
    try {
      const { bundle, filename } = await exportPlatformTenantData(getTenantId(t));
      window.clearTimeout(timer1);
      setExportProgress({ pct: 95, label: 'Preparing download...' });
      const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setExportProgress({ pct: 100, label: `Downloaded ${bundle.counts?.total ?? 0} records` });
      onToast?.('Store data exported', `${filename} downloaded.`, 'success');
    } catch (err) {
      window.clearTimeout(timer1);
      setExportProgress(null);
      onToast?.(
        'Export failed',
        err instanceof ApiError ? err.message : 'Unable to export store data.',
        'danger'
      );
    }
  };

  const handleBundleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    setBundleError(null);
    setParsedBundle(null);
    setPreviewResult(null);
    setImportCommitResult(null);
    if (!file) {
      setBundleFileName('');
      return;
    }
    setBundleFileName(file.name);
    try {
      const text = await file.text();
      const json = JSON.parse(text) as TenantExportBundle;
      if (json?.format !== 'elitedev-pos-bundle-v1' || !json.data) {
        setBundleError('Invalid backup file. Please upload a valid Elite Dev POS export (.json).');
        return;
      }
      setParsedBundle(json);
      if (importTargetTenant) {
        await runPreview(importTargetTenant, 'bundle', false, '', json);
      }
    } catch {
      setBundleError('Could not read JSON file. Please select a valid .json backup.');
    }
  };

  const canPreviewImport = useMemo(() => {
    if (importTab === 'uri') {
      return Boolean(importUriTest?.ok && importUriTest?.hasData && (importUriTest.counts?.total ?? 0) > 0);
    }
    return Boolean(parsedBundle && !bundleError);
  }, [importTab, importUriTest, parsedBundle, bundleError]);

  const handlePreviewImport = async () => {
    if (!importTargetTenant || !canPreviewImport) return;
    await runPreview(importTargetTenant, importTab, useOwnUri, importSourceUri, parsedBundle);
  };

  const handleConfirmImport = async () => {
    if (!importTargetTenant || !canPreviewImport) return;
    setImporting(true);
    setImportError(null);
    setImportProgress({ pct: 0, label: 'Starting import...' });
    try {
      const prog = await runServerTrackedImport(
        getTenantId(importTargetTenant),
        {
          mode: importTab,
          sourceUri: importTab === 'uri' ? (useOwnUri ? undefined : importSourceUri.trim()) : undefined,
          bundle: importTab === 'bundle' ? parsedBundle : undefined,
        },
        (p) => setImportProgress(p)
      );
      setImportCommitResult({
        dryRun: false,
        imported: prog.imported,
        skipped: prog.skipped,
      });
      onToast?.(
        'Data imported',
        `Imported ${prog.imported.total} records (${prog.skipped.total} already present).`,
        'success'
      );
    } catch (err) {
      setImportProgress(null);
      setImportError(err instanceof ApiError || err instanceof Error ? err.message : 'Import failed.');
    } finally {
      setImporting(false);
    }
  };

  const handleConfirmPlanAction = async () => {
    if (!planActionTarget) return;
    const { tenant, action } = planActionTarget;
    setUpdatingPlan(true);
    try {
      if (action === 'activate_paid') {
        const updated = await updatePlatformTenant(getTenantId(tenant), { plan_type: 'paid' });
        if (viewTenant && getTenantId(viewTenant) === getTenantId(tenant)) setViewTenant(updated);
        onToast?.('Full Plan activated', `${tenant.shop_name} upgraded to Paid plan.`, 'success');
      } else {
        const baseTime =
          tenant.trial_ends_at && new Date(tenant.trial_ends_at).getTime() > Date.now()
            ? new Date(tenant.trial_ends_at).getTime()
            : Date.now();
        const nextEnd = new Date(baseTime + 30 * 86_400_000).toISOString();
        const updated = await updatePlatformTenant(getTenantId(tenant), {
          plan_type: 'trial',
          trial_ends_at: nextEnd,
        });
        if (viewTenant && getTenantId(viewTenant) === getTenantId(tenant)) setViewTenant(updated);
        onToast?.('Trial extended', `Added +1 Month (30 days) to ${tenant.shop_name}.`, 'success');
      }
      setPlanActionTarget(null);
      await loadTenants();
    } catch (err) {
      onToast?.(
        'Plan update failed',
        err instanceof ApiError ? err.message : 'Could not update subscription plan.',
        'danger'
      );
    } finally {
      setUpdatingPlan(false);
    }
  };

  const handleConfirmToggleStatus = async () => {
    if (!statusToggleTarget) return;
    const nextStatus = statusToggleTarget.status === 'active' ? 'suspended' : 'active';
    setTogglingStatus(true);
    try {
      const updated = await updatePlatformTenant(getTenantId(statusToggleTarget), { status: nextStatus });
      if (viewTenant && getTenantId(viewTenant) === getTenantId(statusToggleTarget)) setViewTenant(updated);
      onToast?.(
        nextStatus === 'active' ? 'Tenant activated' : 'Tenant suspended',
        `${statusToggleTarget.shop_name} is now ${nextStatus}.`,
        'success'
      );
      setStatusToggleTarget(null);
      await loadTenants();
    } catch (err) {
      onToast?.(
        'Status update failed',
        err instanceof ApiError ? err.message : 'Unable to update tenant status.',
        'danger'
      );
    } finally {
      setTogglingStatus(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    const pw = verifiedDeletePassword;
    setDeleting(true);
    try {
      await deletePlatformTenant(getTenantId(deleteTarget), pw);
      setVerifiedDeletePassword('');
      onToast?.('Store Admin removed', `${deleteTarget.shop_name} deleted from registry.`, 'success');
      if (viewTenant && getTenantId(viewTenant) === getTenantId(deleteTarget)) setViewTenant(null);
      setDeleteTarget(null);
      await loadTenants();
    } catch (err) {
      setVerifiedDeletePassword('');
      onToast?.(
        'Delete failed',
        err instanceof ApiError ? err.message : 'Unable to remove store admin.',
        'danger'
      );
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

  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  const startIndex = totalItems === 0 ? 0 : (page - 1) * pageSize + 1;
  const endIndex = Math.min(page * pageSize, totalItems);

  return (
    <div className="flex flex-col gap-[var(--density-section-gap)]">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <h1 className="text-lg font-semibold tracking-tight sm:text-xl">Tenants &amp; Store Admins</h1>
          <p className="text-xs sm:text-sm" style={{ color: 'var(--corbel-muted-fg)' }}>
            Manage multi-tenant stores, trial plans, backups, and dedicated MongoDB Atlas databases.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void loadTenants()}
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
            Add Store Admin
          </button>
        </div>
      </div>

      {/* 4 Clickable KPI Summary Cards */}
      <section aria-label="Tenant summary" className="grid grid-cols-2 gap-2.5 xl:grid-cols-4">
        <button
          type="button"
          onClick={() => {
            setStatusFilter('all');
            setPage(1);
          }}
          className="corbel-kpi cursor-pointer py-2.5 px-3.5 text-left transition-colors hover:border-[var(--corbel-primary)]"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium" style={{ color: 'var(--corbel-muted-fg)' }}>
              Total Store Admins
            </span>
            <Building2 className="h-3.5 w-3.5" style={{ color: 'var(--corbel-muted-fg)' }} />
          </div>
          <p className="text-xl font-semibold tracking-tight tabular-nums">{summary.total}</p>
        </button>

        <button
          type="button"
          onClick={() => {
            setStatusFilter('active');
            setPage(1);
          }}
          className="corbel-kpi cursor-pointer py-2.5 px-3.5 text-left transition-colors hover:border-[var(--corbel-primary)]"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium" style={{ color: 'var(--corbel-muted-fg)' }}>
              Active Tenants
            </span>
            <ShieldCheck className="h-3.5 w-3.5" style={{ color: 'var(--corbel-success)' }} />
          </div>
          <p className="text-xl font-semibold tracking-tight tabular-nums">{summary.active}</p>
        </button>

        <button
          type="button"
          onClick={() => {
            setStatusFilter('suspended');
            setPage(1);
          }}
          className="corbel-kpi cursor-pointer py-2.5 px-3.5 text-left transition-colors hover:border-[var(--corbel-primary)]"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium" style={{ color: 'var(--corbel-muted-fg)' }}>
              Suspended
            </span>
            <PauseCircle className="h-3.5 w-3.5" style={{ color: 'var(--corbel-warning)' }} />
          </div>
          <p className="text-xl font-semibold tracking-tight tabular-nums">{summary.suspended}</p>
        </button>

        <button
          type="button"
          onClick={() => {
            setStatusFilter('all');
            setPage(1);
          }}
          className="corbel-kpi cursor-pointer py-2.5 px-3.5 text-left transition-colors hover:border-[var(--corbel-primary)]"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium" style={{ color: 'var(--corbel-muted-fg)' }}>
              Dedicated Atlas DBs
            </span>
            <Database className="h-3.5 w-3.5" style={{ color: 'var(--corbel-primary)' }} />
          </div>
          <p className="text-xl font-semibold tracking-tight tabular-nums">{summary.dedicated}</p>
        </button>
      </section>

      {/* Main List Pane */}
      <section className="corbel-pane flex flex-col gap-3">
        <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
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
                placeholder="Search store, admin, or email..."
                aria-label="Search store admins"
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

          <div role="tablist" aria-label="Tenant status filter" className="corbel-pill-track shrink-0">
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'active', label: 'Active' },
                { id: 'suspended', label: 'Suspended' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                role="tab"
                aria-selected={statusFilter === opt.id}
                onClick={() => {
                  setStatusFilter(opt.id);
                  setPage(1);
                }}
                className="corbel-pill-tab"
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {error && (
          <div
            role="alert"
            className="flex items-center justify-between gap-2 rounded-xl border p-3 text-xs"
            style={{
              borderColor: 'var(--corbel-danger)',
              backgroundColor: 'var(--corbel-danger-bg)',
            }}
          >
            <div className="flex items-center gap-2">
              <AlertCircle className="h-4 w-4 shrink-0" style={{ color: 'var(--corbel-danger)' }} />
              <span>{error}</span>
            </div>
            <button
              type="button"
              onClick={() => void loadTenants()}
              className="corbel-btn-secondary h-8 min-h-0 px-2.5 text-xs"
            >
              Retry
            </button>
          </div>
        )}

        {loading && tenants.length === 0 ? (
          <div className="flex items-center justify-center gap-2 py-10 text-sm" style={{ color: 'var(--corbel-muted-fg)' }}>
            <Loader2 className="h-4 w-4 animate-spin" />
            Loading store admins...
          </div>
        ) : tenants.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-2 py-10 text-center">
            <Building2 className="h-8 w-8" style={{ color: 'var(--corbel-muted-fg)' }} />
            <p className="text-sm font-medium">No store admins found</p>
            <p className="text-xs" style={{ color: 'var(--corbel-muted-fg)' }}>
              Add a store admin with a dedicated MongoDB Atlas URI to get started.
            </p>
            <button type="button" onClick={openCreateModal} className="corbel-btn-primary mt-1 h-9 min-h-0 px-3.5 text-xs">
              <Plus className="h-3.5 w-3.5" />
              Add Store Admin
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
                    <th className="py-2 pr-3 font-medium">Store / Brand</th>
                    <th className="py-2 px-3 font-medium">Admin</th>
                    <th className="py-2 px-3 font-medium">Plan</th>
                    <th className="py-2 px-3 font-medium">Status</th>
                    <th className="py-2 pl-3 text-right font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {tenants.map((t) => {
                    const id = getTenantId(t);
                    const owner = getTenantOwnerName(t);
                    const email = getTenantOwnerEmail(t);
                    const isActive = t.status === 'active';
                    const planBadge = getTenantPlanBadge(t);
                    return (
                      <tr
                        key={id}
                        className="border-b last:border-b-0 transition-none"
                        style={{ borderColor: 'var(--corbel-border)' }}
                      >
                        <td className="py-2.5 pr-3">
                          <p className="font-medium">{t.shop_name}</p>
                          {t.profile_defaults?.city && (
                            <p className="text-xs" style={{ color: 'var(--corbel-muted-fg)' }}>
                              {t.profile_defaults.city}
                            </p>
                          )}
                        </td>
                        <td className="py-2.5 px-3">
                          <p className="text-xs font-medium">{owner}</p>
                          <p className="text-xs" style={{ color: 'var(--corbel-muted-fg)' }}>
                            {email}
                          </p>
                        </td>
                        <td className="py-2.5 px-3 text-xs">
                          <span
                            className="inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium"
                            style={{
                              backgroundColor:
                                planBadge.tone === 'paid'
                                  ? 'var(--corbel-success-bg)'
                                  : planBadge.tone === 'expired'
                                    ? 'var(--corbel-danger-bg)'
                                    : 'var(--corbel-warning-bg)',
                              color:
                                planBadge.tone === 'paid'
                                  ? 'var(--corbel-success)'
                                  : planBadge.tone === 'expired'
                                    ? 'var(--corbel-danger)'
                                    : 'var(--corbel-warning)',
                            }}
                          >
                            {planBadge.label}
                          </span>
                        </td>
                        <td className="py-2.5 px-3">
                          <span
                            className="inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium"
                            style={{
                              backgroundColor: isActive ? 'var(--corbel-success-bg)' : 'var(--corbel-warning-bg)',
                              color: isActive ? 'var(--corbel-success)' : 'var(--corbel-warning)',
                            }}
                          >
                            {isActive ? 'Active' : 'Suspended'}
                          </span>
                        </td>
                        <td className="py-2.5 pl-3 text-right">
                          <div className="inline-flex items-center justify-end gap-1">
                            <button
                              type="button"
                              onClick={() => openViewModal(t)}
                              aria-label={`View ${t.shop_name}`}
                              title="View details, credentials & export/import"
                              className="corbel-btn-secondary h-8 min-h-0 px-2.5 text-xs"
                            >
                              <Eye className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => openEditModal(t)}
                              aria-label={`Edit ${t.shop_name}`}
                              title="Edit"
                              className="corbel-btn-secondary h-8 min-h-0 px-2.5 text-xs"
                            >
                              <Edit3 className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setVerifiedDeletePassword('');
                                setPasswordTarget(t);
                              }}
                              aria-label={`Delete ${t.shop_name}`}
                              title="Delete"
                              className="corbel-btn-secondary h-8 min-h-0 px-2.5 text-xs"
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

            {/* Mobile Stacked Cards */}
            <div className="flex flex-col gap-2.5 md:hidden">
              {tenants.map((t) => {
                const id = getTenantId(t);
                const owner = getTenantOwnerName(t);
                const email = getTenantOwnerEmail(t);
                const isActive = t.status === 'active';
                const planBadge = getTenantPlanBadge(t);
                return (
                  <div
                    key={`${id}-m`}
                    data-list-item
                    className="flex flex-col gap-2 rounded-xl border p-3"
                    style={{
                      borderColor: 'var(--corbel-border)',
                      backgroundColor: 'var(--corbel-card-elevated)',
                    }}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold">{t.shop_name}</p>
                        <p className="truncate text-xs" style={{ color: 'var(--corbel-muted-fg)' }}>
                          {owner} · {email}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        <span
                          className="rounded-full px-2 py-0.5 text-[11px] font-medium"
                          style={{
                            backgroundColor:
                              planBadge.tone === 'paid'
                                ? 'var(--corbel-success-bg)'
                                : planBadge.tone === 'expired'
                                  ? 'var(--corbel-danger-bg)'
                                  : 'var(--corbel-warning-bg)',
                            color:
                              planBadge.tone === 'paid'
                                ? 'var(--corbel-success)'
                                : planBadge.tone === 'expired'
                                  ? 'var(--corbel-danger)'
                                  : 'var(--corbel-warning)',
                          }}
                        >
                          {planBadge.label}
                        </span>
                        <span
                          className="rounded-full px-2 py-0.5 text-[11px] font-medium"
                          style={{
                            backgroundColor: isActive ? 'var(--corbel-success-bg)' : 'var(--corbel-warning-bg)',
                            color: isActive ? 'var(--corbel-success)' : 'var(--corbel-warning)',
                          }}
                        >
                          {isActive ? 'Active' : 'Suspended'}
                        </span>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center justify-end gap-1.5 border-t pt-2" style={{ borderColor: 'var(--corbel-border)' }}>
                      <button
                        type="button"
                        onClick={() => openViewModal(t)}
                        className="corbel-btn-secondary h-8 min-h-0 flex-1 px-2.5 text-xs"
                      >
                        <Eye className="h-3.5 w-3.5" />
                        View
                      </button>
                      <button
                        type="button"
                        onClick={() => openEditModal(t)}
                        className="corbel-btn-secondary h-8 min-h-0 flex-1 px-2.5 text-xs"
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setVerifiedDeletePassword('');
                          setPasswordTarget(t);
                        }}
                        aria-label={`Delete ${t.shop_name}`}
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
              page={page}
              totalPages={totalPages}
              totalItems={totalItems}
              startIndex={startIndex}
              endIndex={endIndex}
              pageSize={pageSize}
              onPageSizeChange={(size) => {
                setPageSize(size);
                setPage(1);
              }}
              onPageChange={setPage}
            />
          </>
        )}
      </section>

      {/* View Store Admin Details Modal */}
      <dialog
        ref={viewDialogRef}
        aria-labelledby={viewTitleId}
        onClose={() => setViewTenant(null)}
        onPointerDown={(e) => {
          viewBackdropPress.current = isDialogBackdropPress(viewDialogRef.current, e);
        }}
        onPointerUp={(e) => {
          if (viewBackdropPress.current && isDialogBackdropPress(viewDialogRef.current, e)) {
            setViewTenant(null);
          }
          viewBackdropPress.current = false;
        }}
        className="m-auto w-[min(94vw,36rem)]"
      >
        {viewTenant && (
          <div className="flex flex-col gap-4 p-5 sm:p-6">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 id={viewTitleId} className="text-base font-semibold tracking-tight">
                  {viewTenant.shop_name}
                </h2>
                <p className="mt-0.5 text-xs" style={{ color: 'var(--corbel-muted-fg)' }}>
                  {getTenantOwnerName(viewTenant)} · {getTenantOwnerEmail(viewTenant)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setViewTenant(null)}
                aria-label="Close modal"
                className="flex h-8 w-8 items-center justify-center rounded-lg hover:bg-[var(--corbel-muted)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Plan & Status Controls */}
            <div
              className="flex flex-wrap items-center justify-between gap-2 rounded-xl border p-3"
              style={{ borderColor: 'var(--corbel-border)', backgroundColor: 'var(--corbel-card-elevated)' }}
            >
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="font-semibold">{getTenantPlanBadge(viewTenant).label}</span>
                <span style={{ color: 'var(--corbel-muted-fg)' }}>·</span>
                <span
                  style={{
                    color: viewTenant.status === 'active' ? 'var(--corbel-success)' : 'var(--corbel-warning)',
                  }}
                >
                  {viewTenant.status === 'active' ? 'Active' : 'Suspended'}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {viewTenant.plan_type === 'trial' && (
                  <>
                    <button
                      type="button"
                      onClick={() => setPlanActionTarget({ tenant: viewTenant, action: 'extend_month' })}
                      className="corbel-btn-secondary h-7 min-h-0 px-2.5 text-xs"
                    >
                      Extend +1 Month
                    </button>
                    <button
                      type="button"
                      onClick={() => setPlanActionTarget({ tenant: viewTenant, action: 'activate_paid' })}
                      className="corbel-btn-secondary h-7 min-h-0 px-2.5 text-xs"
                      style={{ color: 'var(--corbel-success)' }}
                    >
                      Activate Full Plan
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={() => setStatusToggleTarget(viewTenant)}
                  className="corbel-btn-secondary h-7 min-h-0 px-2.5 text-xs"
                >
                  {viewTenant.status === 'active' ? (
                    <>
                      <PauseCircle className="h-3.5 w-3.5" />
                      Suspend
                    </>
                  ) : (
                    <>
                      <PlayCircle className="h-3.5 w-3.5" />
                      Activate
                    </>
                  )}
                </button>
              </div>
            </div>

            {/* Profile Defaults */}
            {(viewTenant.profile_defaults?.phone ||
              viewTenant.profile_defaults?.city ||
              viewTenant.profile_defaults?.address ||
              viewTenant.profile_defaults?.website ||
              viewTenant.profile_defaults?.receipt_footer) && (
              <div
                className="grid grid-cols-1 gap-1.5 rounded-xl border p-3 text-xs sm:grid-cols-2"
                style={{ borderColor: 'var(--corbel-border)' }}
              >
                <p className="font-semibold sm:col-span-2">Store Profile Defaults</p>
                {viewTenant.profile_defaults.phone && (
                  <p>Phone: <span style={{ color: 'var(--corbel-muted-fg)' }}>{viewTenant.profile_defaults.phone}</span></p>
                )}
                {viewTenant.profile_defaults.city && (
                  <p>City: <span style={{ color: 'var(--corbel-muted-fg)' }}>{viewTenant.profile_defaults.city}</span></p>
                )}
                {viewTenant.profile_defaults.address && (
                  <p className="sm:col-span-2">Address: <span style={{ color: 'var(--corbel-muted-fg)' }}>{viewTenant.profile_defaults.address}</span></p>
                )}
                {viewTenant.profile_defaults.website && (
                  <p className="sm:col-span-2">Website: <span style={{ color: 'var(--corbel-muted-fg)' }}>{viewTenant.profile_defaults.website}</span></p>
                )}
                {viewTenant.profile_defaults.receipt_footer && (
                  <p className="sm:col-span-2">Receipt Note: <span style={{ color: 'var(--corbel-muted-fg)' }}>{viewTenant.profile_defaults.receipt_footer}</span></p>
                )}
              </div>
            )}

            {/* Credentials */}
            <div className="flex flex-col gap-2.5 rounded-xl border p-3" style={{ borderColor: 'var(--corbel-border)' }}>
              <p className="text-xs font-semibold">Credentials &amp; Database</p>
              {viewCredsLoading ? (
                <div className="flex items-center gap-2 py-2 text-xs" style={{ color: 'var(--corbel-muted-fg)' }}>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Loading encrypted credentials...
                </div>
              ) : viewCredsError ? (
                <p className="text-xs" style={{ color: 'var(--corbel-danger)' }}>{viewCredsError}</p>
              ) : (
                <div className="flex flex-col gap-2">
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      readOnly
                      value={viewCreds?.owner_email || getTenantOwnerEmail(viewTenant)}
                      className="corbel-input h-8 flex-1 text-xs"
                    />
                    <button
                      type="button"
                      onClick={() => copyField('email', viewCreds?.owner_email || getTenantOwnerEmail(viewTenant))}
                      className="corbel-btn-secondary h-8 min-h-0 px-2.5 text-xs"
                    >
                      {copiedField === 'email' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                      {copiedField === 'email' ? 'Copied!' : 'Copy'}
                    </button>
                  </div>

                  <div className="flex items-center gap-2">
                    <div className="relative flex-1">
                      <input
                        type={showViewPass ? 'text' : 'password'}
                        readOnly
                        value={viewCreds?.admin_password || ''}
                        placeholder="Password not stored (reset in Edit)"
                        className="corbel-input h-8 pr-8 text-xs"
                      />
                      <button
                        type="button"
                        onClick={() => setShowViewPass((v) => !v)}
                        aria-label={showViewPass ? 'Hide password' : 'Show password'}
                        className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--corbel-muted-fg)]"
                      >
                        {showViewPass ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                      </button>
                    </div>
                    <button
                      type="button"
                      disabled={!viewCreds?.admin_password}
                      onClick={() => copyField('password', viewCreds?.admin_password || '')}
                      className="corbel-btn-secondary h-8 min-h-0 px-2.5 text-xs"
                    >
                      {copiedField === 'password' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                      {copiedField === 'password' ? 'Copied!' : 'Copy'}
                    </button>
                  </div>

                  <div className="flex items-center gap-2">
                    <div className="relative flex-1">
                      <input
                        type={showViewUri ? 'text' : 'password'}
                        readOnly
                        value={viewCreds?.mongodb_uri || ''}
                        placeholder="URI not configured"
                        className="corbel-input h-8 pr-8 text-xs"
                      />
                      <button
                        type="button"
                        onClick={() => setShowViewUri((v) => !v)}
                        aria-label={showViewUri ? 'Hide URI' : 'Show URI'}
                        className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--corbel-muted-fg)]"
                      >
                        {showViewUri ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                      </button>
                    </div>
                    <button
                      type="button"
                      disabled={!viewCreds?.mongodb_uri}
                      onClick={() => copyField('uri', viewCreds?.mongodb_uri || '')}
                      className="corbel-btn-secondary h-8 min-h-0 px-2.5 text-xs"
                    >
                      {copiedField === 'uri' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                      {copiedField === 'uri' ? 'Copied!' : 'Copy'}
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Export Progress Bar */}
            {exportProgress && (
              <div className="flex flex-col gap-1.5 rounded-xl border p-3" style={{ borderColor: 'var(--corbel-border)' }}>
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium">{exportProgress.label}</span>
                  <span className="tabular-nums">{exportProgress.pct}%</span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full" style={{ backgroundColor: 'var(--corbel-muted)' }}>
                  <div
                    className="h-full rounded-full transition-all duration-300"
                    style={{ width: `${exportProgress.pct}%`, backgroundColor: 'var(--corbel-primary)' }}
                  />
                </div>
              </div>
            )}

            {/* Data Export / Import Actions */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleExportStore(viewTenant)}
                  className="corbel-btn-secondary h-9 min-h-0 px-3 text-xs"
                >
                  <Download className="h-3.5 w-3.5" />
                  Export Store Data
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const target = viewTenant;
                    setViewTenant(null);
                    openImportModal(target);
                  }}
                  className="corbel-btn-primary h-9 min-h-0 px-3 text-xs"
                >
                  <ArrowRightLeft className="h-3.5 w-3.5" />
                  Import / Migrate Data
                </button>
              </div>
              <button
                type="button"
                onClick={() => setViewTenant(null)}
                className="corbel-btn-secondary h-9 min-h-0 px-3 text-xs"
              >
                Close
              </button>
            </div>
          </div>
        )}
      </dialog>

      {/* Dedicated Import / Migrate Modal */}
      <dialog
        ref={importDialogRef}
        aria-labelledby={importTitleId}
        {...({ closedby: importing ? 'none' : 'any' } as Record<string, string>)}
        onClose={() => {
          if (importTargetTenant && !importing) setImportTargetTenant(null);
        }}
        onPointerDown={(e) => {
          importBackdropPress.current = isDialogBackdropPress(importDialogRef.current, e);
        }}
        onPointerUp={(e) => {
          if (!importing && importBackdropPress.current && isDialogBackdropPress(importDialogRef.current, e)) {
            setImportTargetTenant(null);
          }
          importBackdropPress.current = false;
        }}
        className="m-auto w-[min(94vw,38rem)]"
      >
        {importTargetTenant && (
          <div className="flex flex-col gap-4 p-5 sm:p-6">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 id={importTitleId} className="text-base font-semibold tracking-tight">
                  Import / Migrate Store Data
                </h2>
                <p className="mt-0.5 text-xs" style={{ color: 'var(--corbel-muted-fg)' }}>
                  Destination: <strong style={{ color: 'var(--corbel-fg)' }}>{importTargetTenant.shop_name}</strong> · Original data is never deleted.
                </p>
              </div>
              <button
                type="button"
                disabled={importing}
                onClick={() => setImportTargetTenant(null)}
                aria-label="Close modal"
                className="flex h-8 w-8 items-center justify-center rounded-lg hover:bg-[var(--corbel-muted)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Source Tabs */}
            <div role="tablist" aria-label="Import source" className="corbel-pill-track grid grid-cols-2">
              <button
                type="button"
                role="tab"
                aria-selected={importTab === 'uri'}
                onClick={() => {
                  setImportTab('uri');
                  setPreviewResult(null);
                  setImportCommitResult(null);
                  setImportError(null);
                }}
                className="corbel-pill-tab justify-center"
              >
                From MongoDB URI
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={importTab === 'bundle'}
                onClick={() => {
                  setImportTab('bundle');
                  setPreviewResult(null);
                  setImportCommitResult(null);
                  setImportError(null);
                }}
                className="corbel-pill-tab justify-center"
              >
                From Backup (.json)
              </button>
            </div>

            {importTab === 'uri' ? (
              <div className="flex flex-col gap-2.5">
                <label className="flex cursor-pointer items-center gap-2 text-xs font-medium">
                  <input
                    type="checkbox"
                    checked={useOwnUri}
                    onChange={(e) => {
                      const next = e.target.checked;
                      setUseOwnUri(next);
                      setImportUriTest(null);
                      setPreviewResult(null);
                      if (next) {
                        void getPlatformTenantCredentials(getTenantId(importTargetTenant)).then((c) => {
                          if (c.mongodb_uri) setImportSourceUri(c.mongodb_uri);
                        });
                      } else {
                        setImportSourceUri('');
                      }
                    }}
                    className="h-4 w-4 rounded"
                  />
                  Use this store&apos;s own existing database URI (safe in-place migration)
                </label>

                <div className="flex flex-col gap-2 sm:flex-row">
                  <div className="relative flex-1">
                    <input
                      type={showImportUri ? 'text' : 'password'}
                      value={importSourceUri}
                      readOnly={useOwnUri}
                      onChange={(e) => {
                        setImportSourceUri(e.target.value);
                        setImportUriTest(null);
                        setPreviewResult(null);
                      }}
                      placeholder="mongodb+srv://user:pass@cluster.mongodb.net/source_db"
                      className="corbel-input pr-9 text-xs"
                    />
                    <button
                      type="button"
                      onClick={() => setShowImportUri((v) => !v)}
                      aria-label={showImportUri ? 'Hide URI' : 'Show URI'}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--corbel-muted-fg)]"
                    >
                      {showImportUri ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                  <button
                    type="button"
                    disabled={testingImportUri || !importSourceUri.trim()}
                    onClick={() => void handleTestImportUri()}
                    className="corbel-btn-secondary shrink-0 px-3 text-xs"
                  >
                    {testingImportUri ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        Testing...
                      </>
                    ) : (
                      'Test'
                    )}
                  </button>
                </div>

                {!importUriTest && (
                  <p className="text-[11px]" style={{ color: 'var(--corbel-muted-fg)' }}>
                    Click <strong>Test</strong> first to inspect records before importing.
                  </p>
                )}

                {importUriTest && (
                  <div
                    className="flex items-start gap-2 rounded-xl border p-2.5 text-xs"
                    style={{
                      borderColor: importUriTest.ok
                        ? importUriTest.hasData
                          ? 'var(--corbel-success)'
                          : 'var(--corbel-border)'
                        : 'var(--corbel-danger)',
                      backgroundColor: importUriTest.ok
                        ? importUriTest.hasData
                          ? 'var(--corbel-success-bg)'
                          : 'var(--corbel-card-elevated)'
                        : 'var(--corbel-danger-bg)',
                    }}
                  >
                    {importUriTest.ok ? (
                      <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" style={{ color: 'var(--corbel-success)' }} />
                    ) : (
                      <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" style={{ color: 'var(--corbel-danger)' }} />
                    )}
                    <span>{formatUriSummary(importUriTest)}</span>
                  </div>
                )}
              </div>
            ) : (
              <div className="flex flex-col gap-2.5">
                <label
                  className="flex cursor-pointer flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed p-5 text-center hover:bg-[var(--corbel-muted)]/40"
                  style={{ borderColor: 'var(--corbel-border)' }}
                >
                  <FileJson className="h-6 w-6" style={{ color: 'var(--corbel-primary)' }} />
                  <span className="text-xs font-medium">
                    {bundleFileName || 'Choose exported .json backup file'}
                  </span>
                  <span className="text-[11px]" style={{ color: 'var(--corbel-muted-fg)' }}>
                    Supports files downloaded from Export Store Data
                  </span>
                  <input
                    type="file"
                    accept=".json,application/json"
                    onChange={handleBundleFileChange}
                    className="sr-only"
                  />
                </label>

                {bundleError && (
                  <p className="text-xs" style={{ color: 'var(--corbel-danger)' }}>{bundleError}</p>
                )}

                {parsedBundle && !bundleError && (
                  <div
                    className="rounded-xl border p-2.5 text-xs"
                    style={{ borderColor: 'var(--corbel-success)', backgroundColor: 'var(--corbel-success-bg)' }}
                  >
                    Valid backup from <strong>{parsedBundle.shop_name}</strong> ·{' '}
                    {parsedBundle.counts?.total ?? 0} total records ready to preview.
                  </div>
                )}
              </div>
            )}

            {importError && (
              <div
                role="alert"
                className="flex items-center gap-2 rounded-xl border p-3 text-xs"
                style={{ borderColor: 'var(--corbel-danger)', backgroundColor: 'var(--corbel-danger-bg)' }}
              >
                <AlertCircle className="h-4 w-4 shrink-0" style={{ color: 'var(--corbel-danger)' }} />
                <span>{importError}</span>
              </div>
            )}

            {/* Dry-Run Preview Table */}
            {previewResult && !importCommitResult && (
              <div className="flex flex-col gap-2 rounded-xl border p-3 text-xs" style={{ borderColor: 'var(--corbel-border)' }}>
                <div className="flex items-center justify-between">
                  <span className="font-semibold">Dry-Run Preview</span>
                  <span style={{ color: 'var(--corbel-success)' }}>Original database will NOT be modified or deleted</span>
                </div>
                <div className="grid grid-cols-2 gap-1.5 tabular-nums sm:grid-cols-4">
                  <div>Categories: <strong>{previewResult.willImport.categories}</strong> ({previewResult.alreadyPresent.categories} skip)</div>
                  <div>Products: <strong>{previewResult.willImport.items}</strong> ({previewResult.alreadyPresent.items} skip)</div>
                  <div>Customers: <strong>{previewResult.willImport.customers}</strong> ({previewResult.alreadyPresent.customers} skip)</div>
                  <div>Suppliers: <strong>{previewResult.willImport.suppliers}</strong> ({previewResult.alreadyPresent.suppliers} skip)</div>
                  <div>Sales: <strong>{previewResult.willImport.sales}</strong> ({previewResult.alreadyPresent.sales} skip)</div>
                  <div>Expenses: <strong>{previewResult.willImport.expenses}</strong> ({previewResult.alreadyPresent.expenses} skip)</div>
                  <div>Payments: <strong>{previewResult.willImport.payment_fields}</strong> ({previewResult.alreadyPresent.payment_fields} skip)</div>
                  <div>Total New: <strong>{previewResult.totalToImport}</strong></div>
                </div>
              </div>
            )}

            {/* Progress Bar */}
            {importProgress && (
              <div className="flex flex-col gap-1.5 rounded-xl border p-3" style={{ borderColor: 'var(--corbel-border)' }}>
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium">{importProgress.label}</span>
                  <span className="tabular-nums">{importProgress.pct}%</span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full" style={{ backgroundColor: 'var(--corbel-muted)' }}>
                  <div
                    className="h-full rounded-full transition-all duration-300"
                    style={{ width: `${importProgress.pct}%`, backgroundColor: 'var(--corbel-primary)' }}
                  />
                </div>
              </div>
            )}

            {/* Completion Summary */}
            {importCommitResult && (
              <div
                className="flex items-center gap-2 rounded-xl border p-3 text-xs font-medium"
                style={{ borderColor: 'var(--corbel-success)', backgroundColor: 'var(--corbel-success-bg)' }}
              >
                <CheckCircle2 className="h-4 w-4 shrink-0" style={{ color: 'var(--corbel-success)' }} />
                <span>
                  Imported {importCommitResult.imported.total} records, {importCommitResult.skipped.total} already present.
                </span>
              </div>
            )}

            <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
              <button
                type="button"
                disabled={importing}
                onClick={() => setImportTargetTenant(null)}
                className="corbel-btn-secondary w-full sm:w-auto"
              >
                {importCommitResult ? 'Done' : 'Cancel'}
              </button>
              {!importCommitResult && (
                <>
                  <button
                    type="button"
                    disabled={!canPreviewImport || previewLoading || importing}
                    onClick={() => void handlePreviewImport()}
                    className="corbel-btn-secondary w-full sm:w-auto"
                  >
                    {previewLoading ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        Checking...
                      </>
                    ) : (
                      'Preview Import'
                    )}
                  </button>
                  <button
                    type="button"
                    disabled={!previewResult || importing}
                    onClick={() => void handleConfirmImport()}
                    className="corbel-btn-primary w-full sm:w-auto"
                  >
                    <Upload className="h-3.5 w-3.5" />
                    Confirm &amp; Import
                  </button>
                </>
              )}
            </div>
          </div>
        )}
      </dialog>

      {/* Create / Edit Store Admin Modal */}
      <dialog
        ref={dialogRef}
        aria-labelledby={dialogTitleId}
        {...({ closedby: saving ? 'none' : 'any' } as Record<string, string>)}
        onClose={() => {
          if (modalOpen && !saving) setModalOpen(false);
        }}
        onPointerDown={(e) => {
          backdropPress.current = isDialogBackdropPress(dialogRef.current, e);
        }}
        onPointerUp={(e) => {
          if (!saving && backdropPress.current && isDialogBackdropPress(dialogRef.current, e)) {
            setModalOpen(false);
          }
          backdropPress.current = false;
        }}
        className="m-auto w-[min(94vw,36rem)]"
      >
        <form onSubmit={handleSaveTenant} noValidate className="flex flex-col gap-4 p-5 sm:p-6">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 id={dialogTitleId} className="text-base font-semibold tracking-tight">
                {editingTenant ? 'Edit Store Admin' : 'Add Store Admin'}
              </h2>
              <p className="mt-0.5 text-xs" style={{ color: 'var(--corbel-muted-fg)' }}>
                Set up store login, trial or paid plan, and dedicated database.
              </p>
            </div>
            <button
              type="button"
              disabled={saving}
              onClick={() => setModalOpen(false)}
              aria-label="Close modal"
              className="flex h-8 w-8 items-center justify-center rounded-lg hover:bg-[var(--corbel-muted)]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* 1. Store & Admin Login */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="corbel-field flex flex-col gap-1">
              <label htmlFor="ten-shop" className="text-xs font-medium">
                Store Name *
              </label>
              <input
                id="ten-shop"
                type="text"
                required
                value={shopName}
                aria-invalid={Boolean(showErr('shopName'))}
                onChange={(e) => {
                  setShopName(e.target.value);
                  setTouched((prev) => ({ ...prev, shopName: true }));
                }}
                onBlur={() => setTouched((prev) => ({ ...prev, shopName: true }))}
                placeholder="e.g. Al-Karam Garments"
                className="corbel-input"
              />
              {showErr('shopName') && (
                <span className="text-[11px]" style={{ color: 'var(--corbel-danger)' }}>
                  {showErr('shopName')}
                </span>
              )}
            </div>

            <div className="corbel-field flex flex-col gap-1">
              <label htmlFor="ten-owner" className="text-xs font-medium">
                Admin Name *
              </label>
              <input
                id="ten-owner"
                type="text"
                required
                value={adminName}
                aria-invalid={Boolean(showErr('adminName'))}
                onChange={(e) => {
                  setAdminName(e.target.value);
                  setTouched((prev) => ({ ...prev, adminName: true }));
                }}
                onBlur={() => setTouched((prev) => ({ ...prev, adminName: true }))}
                placeholder="e.g. Usman Tariq"
                className="corbel-input"
              />
              {showErr('adminName') && (
                <span className="text-[11px]" style={{ color: 'var(--corbel-danger)' }}>
                  {showErr('adminName')}
                </span>
              )}
            </div>

            <div className="corbel-field flex flex-col gap-1">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="ten-email" className="text-xs font-medium">
                  Login Email *
                </label>
                {editingTenant && adminEmail.trim() && (
                  <button
                    type="button"
                    onClick={() => copyField('email', adminEmail.trim())}
                    className="inline-flex items-center gap-1 text-[11px] font-medium hover:underline"
                    style={{ color: copiedField === 'email' ? 'var(--corbel-success)' : 'var(--corbel-muted-fg)' }}
                  >
                    {copiedField === 'email' ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                    {copiedField === 'email' ? 'Copied!' : 'Copy'}
                  </button>
                )}
              </div>
              <input
                id="ten-email"
                type="email"
                required
                value={adminEmail}
                aria-invalid={Boolean(showErr('adminEmail'))}
                onChange={(e) => {
                  setAdminEmail(e.target.value);
                  setTouched((prev) => ({ ...prev, adminEmail: true }));
                }}
                onBlur={() => setTouched((prev) => ({ ...prev, adminEmail: true }))}
                placeholder="owner@shop.pk"
                className="corbel-input"
              />
              {showErr('adminEmail') && (
                <span className="text-[11px]" style={{ color: 'var(--corbel-danger)' }}>
                  {showErr('adminEmail')}
                </span>
              )}
            </div>

            <div className="corbel-field flex flex-col gap-1">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="ten-pass" className="text-xs font-medium">
                  {editingTenant ? 'Login Password (masked)' : 'Login Password *'}
                </label>
                <div className="flex items-center gap-2">
                  {editingTenant && adminPassword && (
                    <button
                      type="button"
                      onClick={() => copyField('password', adminPassword)}
                      className="inline-flex items-center gap-1 text-[11px] font-medium hover:underline"
                      style={{ color: copiedField === 'password' ? 'var(--corbel-success)' : 'var(--corbel-muted-fg)' }}
                    >
                      {copiedField === 'password' ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                      {copiedField === 'password' ? 'Copied!' : 'Copy'}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setAdminPassword(generateStrongPassword(12));
                      setShowPassword(true);
                      setTouched((prev) => ({ ...prev, adminPassword: true }));
                    }}
                    className="inline-flex items-center gap-1 text-[11px] font-medium hover:underline"
                    style={{ color: 'var(--corbel-primary)' }}
                  >
                    <KeyRound className="h-3 w-3" />
                    Generate
                  </button>
                </div>
              </div>
              <div className="relative">
                <input
                  id="ten-pass"
                  type={showPassword ? 'text' : 'password'}
                  required={!editingTenant}
                  value={adminPassword}
                  aria-invalid={Boolean(showErr('adminPassword'))}
                  onChange={(e) => {
                    setAdminPassword(e.target.value);
                    setTouched((prev) => ({ ...prev, adminPassword: true }));
                  }}
                  onBlur={() => setTouched((prev) => ({ ...prev, adminPassword: true }))}
                  placeholder={
                    loadingEditCreds
                      ? 'Loading password...'
                      : editingTenant
                        ? 'Leave blank to keep'
                        : 'Minimum 6 characters'
                  }
                  className="corbel-input pr-9"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--corbel-muted-fg)] hover:text-[var(--corbel-fg)]"
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
              {showErr('adminPassword') && (
                <span className="text-[11px]" style={{ color: 'var(--corbel-danger)' }}>
                  {showErr('adminPassword')}
                </span>
              )}
            </div>
          </div>

          {/* 2. Subscription / Trial Plan */}
          <div
            className="flex flex-col gap-2.5 rounded-xl border p-3"
            style={{
              borderColor: 'var(--corbel-border)',
              backgroundColor: 'var(--corbel-card-elevated)',
            }}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold">
                <CalendarClock className="h-3.5 w-3.5" style={{ color: 'var(--corbel-primary)' }} />
                Subscription Plan
              </span>
              <div role="tablist" aria-label="Plan type" className="corbel-pill-track">
                <button
                  type="button"
                  role="tab"
                  aria-selected={planType === 'trial'}
                  onClick={() => setPlanType('trial')}
                  className="corbel-pill-tab"
                >
                  Free Trial
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={planType === 'paid'}
                  onClick={() => setPlanType('paid')}
                  className="corbel-pill-tab"
                >
                  Full Plan (Paid)
                </button>
              </div>
            </div>

            {planType === 'trial' ? (
              <div className="flex flex-col gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  {(
                    [
                      { id: '14', label: '14 Days' },
                      { id: '30', label: '1 Month' },
                      { id: '60', label: '2 Months' },
                      { id: '90', label: '3 Months' },
                      { id: 'custom', label: 'Custom Date' },
                    ] as const
                  ).map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => setTrialPreset(preset.id)}
                      className={
                        trialPreset === preset.id
                          ? 'corbel-btn-primary h-7 min-h-0 px-2.5 text-xs'
                          : 'corbel-btn-secondary h-7 min-h-0 px-2.5 text-xs'
                      }
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>

                {trialPreset === 'custom' && (
                  <div className="flex flex-col gap-1 sm:max-w-[14rem]">
                    <input
                      type="date"
                      value={customTrialDate}
                      min={new Date().toISOString().slice(0, 10)}
                      aria-invalid={Boolean(showErr('trialDate'))}
                      onChange={(e) => {
                        setCustomTrialDate(e.target.value);
                        setTouched((prev) => ({ ...prev, trialDate: true }));
                      }}
                      className="corbel-input h-8 text-xs tabular-nums"
                    />
                    {showErr('trialDate') && (
                      <span className="text-[11px]" style={{ color: 'var(--corbel-danger)' }}>
                        {showErr('trialDate')}
                      </span>
                    )}
                  </div>
                )}

                <p className="text-xs" style={{ color: 'var(--corbel-muted-fg)' }}>
                  Trial ends on: <strong style={{ color: 'var(--corbel-fg)' }}>{formatTrialEndPreview(effectiveTrialEndDate)}</strong>
                </p>
              </div>
            ) : (
              <p className="text-xs" style={{ color: 'var(--corbel-muted-fg)' }}>
                Full paid access with no expiry date.
              </p>
            )}
          </div>

          {/* 3. Dedicated Database */}
          <div className="corbel-field flex flex-col gap-1.5">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="ten-uri" className="text-xs font-medium">
                {editingTenant ? 'Dedicated MongoDB Atlas URI (masked)' : 'Dedicated MongoDB Atlas URI *'}
              </label>
              {editingTenant && mongoUri.trim() && (
                <button
                  type="button"
                  onClick={() => copyField('uri', mongoUri.trim())}
                  className="inline-flex items-center gap-1 text-[11px] font-medium hover:underline"
                  style={{ color: copiedField === 'uri' ? 'var(--corbel-success)' : 'var(--corbel-muted-fg)' }}
                >
                  {copiedField === 'uri' ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                  {copiedField === 'uri' ? 'Copied!' : 'Copy'}
                </button>
              )}
            </div>
            <div className="flex flex-col gap-2 sm:flex-row">
              <div className="relative flex-1">
                <input
                  id="ten-uri"
                  type={showMongoUri ? 'text' : 'password'}
                  required={!editingTenant}
                  value={mongoUri}
                  aria-invalid={Boolean(showErr('mongoUri'))}
                  onChange={(e) => {
                    setMongoUri(e.target.value);
                    setUriTestResult(null);
                    setImportOnCreate(false);
                    setTouched((prev) => ({ ...prev, mongoUri: true }));
                  }}
                  onBlur={() => setTouched((prev) => ({ ...prev, mongoUri: true }))}
                  placeholder={loadingEditCreds ? 'Loading MongoDB URI...' : 'mongodb+srv://user:pass@cluster.mongodb.net/store_db'}
                  className="corbel-input pr-9"
                />
                <button
                  type="button"
                  onClick={() => setShowMongoUri((v) => !v)}
                  aria-label={showMongoUri ? 'Hide MongoDB URI' : 'Show MongoDB URI'}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--corbel-muted-fg)] hover:text-[var(--corbel-fg)]"
                >
                  {showMongoUri ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
              <button
                type="button"
                disabled={testingUri || !mongoUri.trim()}
                onClick={() => void handleTestUri()}
                className="corbel-btn-secondary shrink-0 px-3 text-xs"
              >
                {testingUri ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    Testing...
                  </>
                ) : (
                  'Test'
                )}
              </button>
            </div>
            <p className="text-[11px]" style={{ color: 'var(--corbel-muted-fg)' }}>
              Stored encrypted; all store sales and stock data stay isolated in this database.
            </p>
            {showErr('mongoUri') && (
              <span className="text-[11px]" style={{ color: 'var(--corbel-danger)' }}>
                {showErr('mongoUri')}
              </span>
            )}
            {uriTestResult && (
              <div
                className="flex flex-col gap-2 rounded-xl border p-2.5 text-xs"
                style={{
                  borderColor: uriTestResult.ok
                    ? uriTestResult.hasData
                      ? 'var(--corbel-success)'
                      : 'var(--corbel-border)'
                    : 'var(--corbel-danger)',
                  backgroundColor: uriTestResult.ok
                    ? uriTestResult.hasData
                      ? 'var(--corbel-success-bg)'
                      : 'var(--corbel-card-elevated)'
                    : 'var(--corbel-danger-bg)',
                }}
              >
                <div className="flex items-center gap-1.5 font-medium">
                  {uriTestResult.ok ? (
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--corbel-success)' }} />
                  ) : (
                    <AlertCircle className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--corbel-danger)' }} />
                  )}
                  <span>{formatUriSummary(uriTestResult)}</span>
                </div>

                {uriTestResult.ok && uriTestResult.hasData && (uriTestResult.counts?.total ?? 0) > 0 && (
                  !editingTenant ? (
                    <label className="flex cursor-pointer items-center gap-2 text-xs font-medium">
                      <input
                        type="checkbox"
                        checked={importOnCreate}
                        onChange={(e) => setImportOnCreate(e.target.checked)}
                        className="h-4 w-4 rounded"
                      />
                      Import detected data into this store after creating
                    </label>
                  ) : (
                    <div>
                      <button
                        type="button"
                        onClick={() => {
                          const target = editingTenant;
                          const preUri = mongoUri.trim();
                          const preTest = uriTestResult;
                          setModalOpen(false);
                          openImportModal(target, preUri, preTest);
                        }}
                        className="corbel-btn-secondary h-7 min-h-0 px-2.5 text-xs"
                      >
                        <ArrowRightLeft className="h-3.5 w-3.5" />
                        Preview &amp; Import Data
                      </button>
                    </div>
                  )
                )}
              </div>
            )}
          </div>

          {createProgress && (
            <div className="flex flex-col gap-1.5 rounded-xl border p-3" style={{ borderColor: 'var(--corbel-border)' }}>
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium">{createProgress.label}</span>
                <span className="tabular-nums">{createProgress.pct}%</span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full" style={{ backgroundColor: 'var(--corbel-muted)' }}>
                <div
                  className="h-full rounded-full transition-all duration-300"
                  style={{ width: `${createProgress.pct}%`, backgroundColor: 'var(--corbel-primary)' }}
                />
              </div>
            </div>
          )}

          {/* 4. Collapsible Optional Store Details */}
          <div className="border-t pt-2.5" style={{ borderColor: 'var(--corbel-border)' }}>
            <button
              type="button"
              onClick={() => setShowOptionalDetails((v) => !v)}
              aria-expanded={showOptionalDetails}
              className="flex w-full items-center justify-between gap-2 py-1 text-left text-xs font-medium"
              style={{ color: 'var(--corbel-muted-fg)' }}
            >
              <span>Optional store profile details (Phone, City, Address, Footer)</span>
              {showOptionalDetails ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
            </button>

            {showOptionalDetails && (
              <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="corbel-field flex flex-col gap-1">
                  <label htmlFor="ten-phone" className="text-xs font-medium">
                    Phone (+92)
                  </label>
                  <input
                    id="ten-phone"
                    type="tel"
                    value={phone}
                    aria-invalid={Boolean(showErr('phone'))}
                    onChange={(e) => {
                      setPhone(sanitizePakistanPhoneInput(e.target.value));
                      setTouched((prev) => ({ ...prev, phone: true }));
                    }}
                    onBlur={() => setTouched((prev) => ({ ...prev, phone: true }))}
                    placeholder="0300-1234567"
                    className="corbel-input tabular-nums"
                  />
                  {showErr('phone') && (
                    <span className="text-[11px]" style={{ color: 'var(--corbel-danger)' }}>
                      {showErr('phone')}
                    </span>
                  )}
                </div>

                <div className="corbel-field flex flex-col gap-1">
                  <label htmlFor="ten-city" className="text-xs font-medium">
                    City
                  </label>
                  <input
                    id="ten-city"
                    type="text"
                    value={city}
                    onChange={(e) => setCity(e.target.value)}
                    placeholder="Lahore / Karachi"
                    className="corbel-input"
                  />
                </div>

                <div className="corbel-field flex flex-col gap-1 sm:col-span-2">
                  <label htmlFor="ten-address" className="text-xs font-medium">
                    Store Address
                  </label>
                  <input
                    id="ten-address"
                    type="text"
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    placeholder="Shop #, Market / Road"
                    className="corbel-input"
                  />
                </div>

                <div className="corbel-field flex flex-col gap-1">
                  <label htmlFor="ten-website" className="text-xs font-medium">
                    Website URL
                  </label>
                  <input
                    id="ten-website"
                    type="url"
                    value={website}
                    aria-invalid={Boolean(showErr('website'))}
                    onChange={(e) => {
                      setWebsite(e.target.value);
                      setTouched((prev) => ({ ...prev, website: true }));
                    }}
                    onBlur={() => setTouched((prev) => ({ ...prev, website: true }))}
                    placeholder="https://store.pk"
                    className="corbel-input"
                  />
                  {showErr('website') && (
                    <span className="text-[11px]" style={{ color: 'var(--corbel-danger)' }}>
                      {showErr('website')}
                    </span>
                  )}
                </div>

                <div className="corbel-field flex flex-col gap-1">
                  <label htmlFor="ten-footer" className="text-xs font-medium">
                    Receipt Footer Note
                  </label>
                  <input
                    id="ten-footer"
                    type="text"
                    value={receiptFooter}
                    onChange={(e) => setReceiptFooter(e.target.value)}
                    placeholder="Exchange within 7 days with tag"
                    className="corbel-input"
                  />
                </div>
              </div>
            )}
          </div>

          <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
            <button
              type="button"
              disabled={saving}
              onClick={() => setModalOpen(false)}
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
              ) : editingTenant ? (
                'Save changes'
              ) : (
                'Create Store Admin'
              )}
            </button>
          </div>
        </form>
      </dialog>

      <ConfirmDialog
        open={Boolean(planActionTarget)}
        title={
          planActionTarget?.action === 'activate_paid'
            ? 'Activate Full Paid Plan?'
            : 'Extend Free Trial (+1 Month)?'
        }
        description={
          planActionTarget?.action === 'activate_paid'
            ? `Switch "${planActionTarget.tenant.shop_name}" to the Full Paid plan with no expiry?`
            : `Add 30 days (+1 Month) to "${planActionTarget?.tenant.shop_name}"'s free trial?`
        }
        confirmLabel={planActionTarget?.action === 'activate_paid' ? 'Activate Full Plan' : 'Extend +1 Month'}
        busy={updatingPlan}
        onConfirm={handleConfirmPlanAction}
        onCancel={() => {
          if (!updatingPlan) setPlanActionTarget(null);
        }}
      />

      <ConfirmDialog
        open={Boolean(statusToggleTarget)}
        title={statusToggleTarget?.status === 'active' ? 'Suspend Store Admin?' : 'Activate Store Admin?'}
        description={
          statusToggleTarget?.status === 'active'
            ? `Suspend "${statusToggleTarget?.shop_name}"? Their login will be blocked until reactivated.`
            : `Reactivate "${statusToggleTarget?.shop_name}" so they can sign in again?`
        }
        confirmLabel={statusToggleTarget?.status === 'active' ? 'Suspend' : 'Activate'}
        variant={statusToggleTarget?.status === 'active' ? 'danger' : 'default'}
        busy={togglingStatus}
        onConfirm={handleConfirmToggleStatus}
        onCancel={() => {
          if (!togglingStatus) setStatusToggleTarget(null);
        }}
      />

      <PadlockPasswordModal
        open={Boolean(passwordTarget)}
        title="Verify Super Admin Password"
        description={
          passwordTarget
            ? `Enter your Super Admin sign-in password to remove ${passwordTarget.shop_name}.`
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
          const target = passwordTarget;
          setVerifiedDeletePassword(pw);
          setPasswordTarget(null);
          if (target) setDeleteTarget(target);
        }}
        onCancel={() => {
          setPasswordTarget(null);
          setVerifiedDeletePassword('');
        }}
      />

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete Store Admin?"
        description={`Remove "${deleteTarget?.shop_name || ''}" from the platform registry? Their external database is not wiped.`}
        confirmLabel="Delete Store Admin"
        variant="danger"
        busy={deleting}
        onConfirm={handleConfirmDelete}
        onCancel={() => {
          if (!deleting) {
            setDeleteTarget(null);
            setVerifiedDeletePassword('');
          }
        }}
      />
    </div>
  );
}

export default PlatformSuperAdminPage;
