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
  CheckCircle2,
  CreditCard,
  Edit3,
  Loader2,
  Plus,
  Power,
  RefreshCw,
  Search,
  Shield,
  ShieldCheck,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import type { ModulePageProps } from '@/App';
import {
  api,
  ApiError,
  getActiveBranchId,
  PAKISTAN_PAYMENT_METHODS,
  switchActiveBranch,
} from '@/lib/api';
import { useRealtimeRefresh } from '@/lib/useRealtimeRefresh';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { DataPagination, usePagination } from '@/components/DataPagination';
import { canAccessRoute, isUserAdmin } from '@/components/CorbelShell';
import {
  hasValidationErrors,
  sanitizePakistanPhoneInput,
  validateEmail,
  validatePakistanPhone,
  validatePassword,
  validateRequiredText,
} from '@/lib/validation';

type AdminTab = 'branches' | 'team' | 'payments';

interface BranchRecord {
  _id: string;
  name?: string;
  branch_name?: string;
  store_name?: string;
  phone?: string;
  store_telephone?: string;
  email?: string;
  store_email?: string;
  address?: string;
  store_address?: string;
  country?: string;
  state?: string;
  city?: string;
  status?: string | boolean;
  is_active?: boolean;
  is_main?: boolean;
}

interface BranchDependenciesResponse {
  branchId: string;
  isMain: boolean;
  branchCount: number;
  dependencies: {
    items: number;
    sales: number;
    customers: number;
    expenses: number;
    categories: number;
    staff: number;
    total: number;
  };
  canDeleteDirectly: boolean;
}

interface StaffUserRecord {
  _id: string;
  id?: string;
  firstname?: string;
  lastname?: string;
  name?: string;
  username?: string;
  email?: string;
  phone?: string;
  role?: string;
  usertype?: string;
  branch_id?: string;
  branch_name?: string;
  branch_access?: Array<{ branch_id?: string; branch_name?: string }>;
  access?: Record<string, Record<string, boolean>>;
  status?: string | boolean;
}

const STAFF_PAGE_MODULES: Array<{
  key: string;
  label: string;
  dependsOn?: string[];
  note?: string;
}> = [
  { key: 'dashboard', label: 'Dashboard' },
  { key: 'categories', label: 'Categories' },
  { key: 'items', label: 'Garments & Stock', dependsOn: ['categories'], note: 'Auto-includes Categories' },
  { key: 'pos', label: 'POS Counter', dependsOn: ['orders', 'items', 'categories'], note: 'Auto-includes Orders, Garments & Categories' },
  { key: 'orders', label: 'Orders & Bills' },
  { key: 'customers', label: 'Customers' },
  { key: 'suppliers', label: 'Suppliers' },
  { key: 'purchases', label: 'Purchases', dependsOn: ['suppliers'], note: 'Auto-includes Suppliers' },
  { key: 'expenses', label: 'Expenses' },
  { key: 'reports', label: 'Reports' },
];

function applyModuleDependencies(selected: Record<string, boolean>): Record<string, boolean> {
  const next = { ...selected };
  // Never allow non-admin staff to hold admin/superadmin access
  delete next.admin;
  delete next.superadmin;
  for (const mod of STAFF_PAGE_MODULES) {
    if (next[mod.key] && mod.dependsOn) {
      for (const dep of mod.dependsOn) {
        next[dep] = true;
      }
    }
  }
  return next;
}

function buildStaffAccessPayload(selected: Record<string, boolean>): Record<string, Record<string, boolean>> {
  const resolved = applyModuleDependencies(selected);
  const access: Record<string, Record<string, boolean>> = {
    admin: { read: false, write: false, delete: false },
    superadmin: { read: false, write: false, delete: false },
  };
  for (const mod of STAFF_PAGE_MODULES) {
    const enabled = Boolean(resolved[mod.key]);
    access[mod.key] = { read: enabled, write: enabled };
  }
  return access;
}

const PAYMENT_ACCOUNTS_STORAGE_KEY = 'edg_payment_accounts';

export interface PaymentAccountEntry {
  id: string;
  method: string;
  label: string;
  bankName?: string;
  accountTitle?: string;
  accountNumber?: string;
  isActive: boolean;
  backendId?: string;
}

const DEFAULT_PAYMENT_ACCOUNT_LIST: PaymentAccountEntry[] = [
  { id: 'cash-default', method: 'Cash', label: 'Counter Cash', isActive: true },
];

function loadSavedPaymentAccounts(): PaymentAccountEntry[] {
  try {
    const raw = localStorage.getItem(PAYMENT_ACCOUNTS_STORAGE_KEY);
    if (!raw) return DEFAULT_PAYMENT_ACCOUNT_LIST;
    const parsed = JSON.parse(raw) as unknown;
    if (Array.isArray(parsed)) {
      return parsed.filter(
        (item): item is PaymentAccountEntry =>
          Boolean(item && typeof item === 'object' && 'method' in item && String((item as PaymentAccountEntry).method).toLowerCase() !== 'upi')
      );
    }
    // Migrate legacy object format if present
    if (parsed && typeof parsed === 'object') {
      const leg = parsed as Record<string, Record<string, string>>;
      const migrated: PaymentAccountEntry[] = [
        { id: 'cash-default', method: 'Cash', label: 'Counter Cash', isActive: true },
      ];
      if (leg.bank && (leg.bank.bankName || leg.bank.accountTitle || leg.bank.accountNumber)) {
        migrated.push({
          id: 'bank-migrated',
          method: 'Bank Transfer',
          label: leg.bank.bankName || 'Bank Transfer',
          bankName: leg.bank.bankName || '',
          accountTitle: leg.bank.accountTitle || '',
          accountNumber: leg.bank.accountNumber || '',
          isActive: true,
        });
      }
      if (leg.easypaisa && (leg.easypaisa.accountTitle || leg.easypaisa.mobile)) {
        migrated.push({
          id: 'easypaisa-migrated',
          method: 'Easypaisa',
          label: 'Easypaisa',
          accountTitle: leg.easypaisa.accountTitle || '',
          accountNumber: leg.easypaisa.mobile || '',
          isActive: true,
        });
      }
      if (leg.jazzcash && (leg.jazzcash.accountTitle || leg.jazzcash.mobile)) {
        migrated.push({
          id: 'jazzcash-migrated',
          method: 'JazzCash',
          label: 'JazzCash',
          accountTitle: leg.jazzcash.accountTitle || '',
          accountNumber: leg.jazzcash.mobile || '',
          isActive: true,
        });
      }
      return migrated;
    }
    return DEFAULT_PAYMENT_ACCOUNT_LIST;
  } catch {
    return DEFAULT_PAYMENT_ACCOUNT_LIST;
  }
}

function saveAndBroadcastPaymentAccounts(list: PaymentAccountEntry[]) {
  localStorage.setItem(PAYMENT_ACCOUNTS_STORAGE_KEY, JSON.stringify(list));
  window.dispatchEvent(new CustomEvent('edg:payment-accounts-updated', { detail: list }));
}

interface RoleRecord {
  _id?: string;
  name: string;
  label?: string;
  description?: string;
  usertype?: string;
}

interface PaymentMethodRecord {
  _id: string;
  payment_value?: string;
  name?: string;
  value?: string;
  status?: string | boolean;
}

const PAKISTAN_PROVINCES = [
  'Punjab',
  'Sindh',
  'Khyber Pakhtunkhwa',
  'Balochistan',
  'Islamabad Capital Territory',
  'Gilgit-Baltistan',
  'Azad Kashmir',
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

function getBranchLabel(b: BranchRecord): string {
  return b.store_name || b.branch_name || b.name || 'Unnamed outlet';
}

function isBranchActive(b: BranchRecord): boolean {
  if (typeof b.is_active === 'boolean') return b.is_active;
  if (typeof b.status === 'boolean') return b.status;
  const st = String(b.status ?? 'active').toLowerCase();
  return st !== 'inactive' && st !== 'disabled' && st !== '0' && st !== 'false';
}

export function SuperAdminPage({ branchId, user, onNavigate, onToast }: ModulePageProps) {
  const hasAdminAccess = isUserAdmin(user) && canAccessRoute(user, 'superadmin');
  const [activeTab, setActiveTab] = useState<AdminTab>('branches');
  const [activeBranch, setActiveBranch] = useState<string>(branchId || getActiveBranchId() || '');

  // Branches state
  const [branches, setBranches] = useState<BranchRecord[]>([]);
  const [branchesLoading, setBranchesLoading] = useState(true);
  const [branchesError, setBranchesError] = useState<string | null>(null);
  const [branchSearch, setBranchSearch] = useState('');

  // Team & Roles state
  const [users, setUsers] = useState<StaffUserRecord[]>([]);
  const [roles, setRoles] = useState<RoleRecord[]>([]);
  const [teamLoading, setTeamLoading] = useState(false);
  const [teamError, setTeamError] = useState<string | null>(null);
  const [teamSearch, setTeamSearch] = useState('');

  // Payment methods state
  const [payments, setPayments] = useState<PaymentMethodRecord[]>([]);
  const [paymentsLoading, setPaymentsLoading] = useState(false);
  const [paymentsError, setPaymentsError] = useState<string | null>(null);
  const [newPaymentLabel, setNewPaymentLabel] = useState('');
  const [addingPayment, setAddingPayment] = useState(false);

  // Branch create/edit modal
  const [branchModalOpen, setBranchModalOpen] = useState(false);
  const [editingBranch, setEditingBranch] = useState<BranchRecord | null>(null);
  const [savingBranch, setSavingBranch] = useState(false);
  const [bName, setBName] = useState('');
  const [bPhone, setBPhone] = useState('');
  const [bEmail, setBEmail] = useState('');
  const [bAddress, setBAddress] = useState('');
  const [bState, setBState] = useState<string>(PAKISTAN_PROVINCES[0]);
  const [bCity, setBCity] = useState('Lahore');

  // Toggle branch status confirm
  const [toggleTarget, setToggleTarget] = useState<BranchRecord | null>(null);
  const [toggling, setToggling] = useState(false);

  // User create/edit modal
  const [userModalOpen, setUserModalOpen] = useState(false);
  const [editingUser, setEditingUser] = useState<StaffUserRecord | null>(null);
  const [savingUser, setSavingUser] = useState(false);
  const [uFirst, setUFirst] = useState('');
  const [uLast, setULast] = useState('');
  const [uUsername, setUUsername] = useState('');
  const [uEmail, setUEmail] = useState('');
  const [uPassword, setUPassword] = useState('');
  const [uRole, setURole] = useState('cashier');
  const [uCustomPages, setUCustomPages] = useState<Record<string, boolean>>({
    dashboard: true,
    pos: true,
    orders: true,
    items: true,
    categories: true,
  });
  const [uBranchId, setUBranchId] = useState('');
  const [paymentAccounts, setPaymentAccounts] = useState<PaymentAccountEntry[]>(loadSavedPaymentAccounts);
  const [editingAccount, setEditingAccount] = useState<PaymentAccountEntry | null>(null);
  const [accMethod, setAccMethod] = useState('Bank Transfer');
  const [accCustomMethod, setAccCustomMethod] = useState('');
  const [accLabel, setAccLabel] = useState('');
  const [accBankName, setAccBankName] = useState('');
  const [accTitle, setAccTitle] = useState('');
  const [accNumber, setAccNumber] = useState('');
  const [deleteAccountTarget, setDeleteAccountTarget] = useState<PaymentAccountEntry | null>(null);
  const [savingAccounts, setSavingAccounts] = useState(false);

  // Safe branch delete & data transfer state
  const [checkingBranchDepsId, setCheckingBranchDepsId] = useState<string | null>(null);
  const [directDeleteBranch, setDirectDeleteBranch] = useState<BranchRecord | null>(null);
  const [deletingBranchDirect, setDeletingBranchDirect] = useState(false);
  const [transferBranch, setTransferBranch] = useState<BranchRecord | null>(null);
  const [transferDeps, setTransferDeps] = useState<BranchDependenciesResponse | null>(null);
  const [targetTransferBranchId, setTargetTransferBranchId] = useState('');
  const [transferringBranch, setTransferringBranch] = useState(false);
  const transferDialogRef = useRef<HTMLDialogElement | null>(null);
  const transferBackdropPress = useRef(false);
  const transferTitleId = useId();

  // Delete user / payment confirm
  const [deleteUserTarget, setDeleteUserTarget] = useState<StaffUserRecord | null>(null);
  const [deletingUser, setDeletingUser] = useState(false);
  const [deletePaymentTarget, setDeletePaymentTarget] = useState<PaymentMethodRecord | null>(null);
  const [deletingPayment, setDeletingPayment] = useState(false);

  const branchDialogRef = useRef<HTMLDialogElement | null>(null);
  const userDialogRef = useRef<HTMLDialogElement | null>(null);
  const branchBackdropPress = useRef(false);
  const userBackdropPress = useRef(false);
  const branchTitleId = useId();
  const userTitleId = useId();

  useEffect(() => {
    if (branchId) setActiveBranch(branchId);
  }, [branchId]);

  const loadBranches = useCallback(async () => {
    setBranchesLoading(true);
    setBranchesError(null);
    try {
      const res = await api.get<Record<string, unknown>>('/branches', { page: 1, limit: 50 });
      const data = res.data || {};
      const list = Array.isArray(data.list)
        ? (data.list as BranchRecord[])
        : Array.isArray(data)
          ? (data as unknown as BranchRecord[])
          : [];
      setBranches(list);
      if (!activeBranch && list[0]?._id) {
        setActiveBranch(list[0]._id);
      }
    } catch (err) {
      setBranchesError(err instanceof ApiError ? err.message : 'Unable to load outlets.');
    } finally {
      setBranchesLoading(false);
    }
  }, [activeBranch]);

  const loadTeamAndRoles = useCallback(async () => {
    setTeamLoading(true);
    setTeamError(null);
    try {
      const [uRes, rRes] = await Promise.allSettled([
        api.get<unknown>('/users', { page: 1, limit: 100 }),
        api.get<unknown>('/roles'),
      ]);

      if (uRes.status === 'fulfilled') {
        const raw = uRes.value.data;
        let list: StaffUserRecord[] = [];
        if (Array.isArray(raw)) list = raw as StaffUserRecord[];
        else if (raw && typeof raw === 'object') {
          const obj = raw as Record<string, unknown>;
          const candidate = obj.list || obj.users || obj.docs || obj.data;
          if (Array.isArray(candidate)) list = candidate as StaffUserRecord[];
        }
        setUsers(list);
      } else {
        throw uRes.reason;
      }

      if (rRes.status === 'fulfilled') {
        const rawRoles = rRes.value.data;
        const rList = Array.isArray(rawRoles)
          ? (rawRoles as RoleRecord[])
          : Array.isArray((rawRoles as { roles?: RoleRecord[] })?.roles)
            ? ((rawRoles as { roles: RoleRecord[] }).roles)
            : [];
        setRoles(rList);
      }
    } catch (err) {
      setTeamError(err instanceof ApiError ? err.message : 'Unable to load team directory.');
    } finally {
      setTeamLoading(false);
    }
  }, []);

  const loadPayments = useCallback(async () => {
    setPaymentsLoading(true);
    setPaymentsError(null);
    try {
      const res = await api.get<unknown>('/settings/getPaymentAll');
      const raw = res.data;
      const rawList = Array.isArray(raw)
        ? (raw as PaymentMethodRecord[])
        : Array.isArray((raw as { list?: PaymentMethodRecord[] })?.list)
          ? ((raw as { list: PaymentMethodRecord[] }).list)
          : [];
      const filteredList = rawList.filter(
        (p) => String(p.payment_value || p.name || p.value || '').trim().toLowerCase() !== 'upi'
      );
      setPayments(filteredList);
    } catch (err) {
      setPaymentsError(err instanceof ApiError ? err.message : 'Unable to load payment methods.');
    } finally {
      setPaymentsLoading(false);
    }
  }, [activeBranch]);

  useEffect(() => {
    if (!hasAdminAccess) return;
    void loadBranches();
    void loadTeamAndRoles();
    void loadPayments();
  }, [hasAdminAccess, loadBranches, loadTeamAndRoles, loadPayments]);

  useRealtimeRefresh(() => {
    if (!hasAdminAccess) return;
    void loadBranches();
    void loadTeamAndRoles();
    void loadPayments();
  });

  useEffect(() => {
    const d = branchDialogRef.current;
    if (!d) return;
    if (branchModalOpen && !d.open) d.showModal();
    else if (!branchModalOpen && d.open) d.close();
  }, [branchModalOpen]);

  useEffect(() => {
    const d = userDialogRef.current;
    if (!d) return;
    if (userModalOpen && !d.open) d.showModal();
    else if (!userModalOpen && d.open) d.close();
  }, [userModalOpen]);

  useEffect(() => {
    const d = transferDialogRef.current;
    if (!d) return;
    if (transferBranch && !d.open) d.showModal();
    else if (!transferBranch && d.open) d.close();
  }, [transferBranch]);

  const filteredBranches = useMemo(() => {
    const q = branchSearch.trim().toLowerCase();
    if (!q) return branches;
    return branches.filter((b) =>
      [getBranchLabel(b), b.phone, b.store_telephone, b.state, b.city, b.address, b.store_address]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
        .includes(q)
    );
  }, [branches, branchSearch]);

  const filteredUsers = useMemo(() => {
    const q = teamSearch.trim().toLowerCase();
    if (!q) return users;
    return users.filter((u) =>
      [u.firstname, u.lastname, u.name, u.username, u.email, u.role, u.usertype]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
        .includes(q)
    );
  }, [users, teamSearch]);

  const branchPagination = usePagination(filteredBranches, 5);
  const teamPagination = usePagination(filteredUsers, 5);
  const paymentPagination = usePagination(payments, 5);

  const handleSearchKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (e.key === 'Enter') e.preventDefault();
  };

  const handleSwitchBranch = async (id: string) => {
    if (!id) return;
    await switchActiveBranch(id);
    setActiveBranch(id);
    const found = branches.find((b) => b._id === id);
    onToast?.(
      'Active outlet switched',
      `Now governing ${found ? getBranchLabel(found) : 'selected outlet'}.`,
      'success'
    );
    void loadPayments();
  };

  const [branchTouched, setBranchTouched] = useState<Record<string, boolean>>({});
  const [branchSubmitted, setBranchSubmitted] = useState(false);
  const [userTouched, setUserTouched] = useState<Record<string, boolean>>({});
  const [userSubmitted, setUserSubmitted] = useState(false);
  const [payTouched, setPayTouched] = useState(false);
  const [paySubmitted, setPaySubmitted] = useState(false);

  const branchErrors = useMemo(
    () => ({
      name: validateRequiredText(bName, 'Outlet name', 3),
      phone: validatePakistanPhone(bPhone, true),
      email: validateEmail(bEmail, true),
      state: validateRequiredText(bState, 'Province', 2),
      city: validateRequiredText(bCity, 'City', 2),
      address: validateRequiredText(bAddress, 'Street address', 3),
    }),
    [bName, bPhone, bEmail, bState, bCity, bAddress]
  );

  const showBranchErr = (field: keyof typeof branchErrors) =>
    branchSubmitted || branchTouched[field] ? branchErrors[field] : null;

  const userErrors = useMemo(() => {
    const uname = uUsername.trim();
    const usernameErr =
      validateRequiredText(uname, 'Username', 2) ||
      (!/^[a-zA-Z0-9_-]+$/.test(uname) ? 'Use only letters, numbers, _ or -' : null);
    const targetBranch = uBranchId || activeBranch || branches[0]?._id || '';
    return {
      first: validateRequiredText(uFirst, 'First name', 2),
      username: usernameErr,
      email: validateEmail(uEmail, true),
      branch: !targetBranch ? 'Select a primary outlet' : null,
      password: validatePassword(uPassword, !editingUser, 6),
    };
  }, [uFirst, uUsername, uEmail, uBranchId, activeBranch, branches, uPassword, editingUser]);

  const showUserErr = (field: keyof typeof userErrors) =>
    userSubmitted || userTouched[field] ? userErrors[field] : null;

  const payError = useMemo(
    () => validateRequiredText(newPaymentLabel, 'Payment method name', 2),
    [newPaymentLabel]
  );
  const showPayErr = paySubmitted || payTouched ? payError : null;

  const openCreateBranch = () => {
    setEditingBranch(null);
    setBName('');
    setBPhone('');
    setBEmail('');
    setBAddress('');
    setBState(PAKISTAN_PROVINCES[0]);
    setBCity('Lahore');
    setBranchTouched({});
    setBranchSubmitted(false);
    setBranchModalOpen(true);
  };

  const openEditBranch = (b: BranchRecord) => {
    setEditingBranch(b);
    setBName(getBranchLabel(b));
    setBPhone(b.phone || b.store_telephone || '');
    setBEmail(b.email || b.store_email || '');
    setBAddress(b.address || b.store_address || '');
    setBState(b.state || PAKISTAN_PROVINCES[0]);
    setBCity(b.city || 'Lahore');
    setBranchTouched({});
    setBranchSubmitted(false);
    setBranchModalOpen(true);
  };

  const handleSaveBranch = async (e: FormEvent) => {
    e.preventDefault();
    setBranchSubmitted(true);
    if (hasValidationErrors(branchErrors)) return;
    setSavingBranch(true);
    try {
      const payload = {
        name: bName.trim(),
        phone: bPhone.replace(/[\s()-]/g, '').trim(),
        email: bEmail.trim(),
        address: bAddress.trim(),
        country: 'Pakistan',
        state: bState,
        city: bCity.trim() || 'Lahore',
        currency_code: 'PKR',
        currency_symbol: 'Rs',
        time_zone: 'Asia/Karachi',
      };

      if (!editingBranch) {
        await api.post('/branches', payload);
        onToast?.('Outlet created', `${payload.name} is ready for operations.`, 'success');
      } else {
        await api.put(`/branches/${editingBranch._id}`, payload);
        onToast?.('Outlet updated', `${payload.name} settings saved.`, 'success');
      }
      setBranchModalOpen(false);
      await loadBranches();
    } catch (err) {
      onToast?.(
        editingBranch ? 'Outlet update failed' : 'Could not create outlet',
        err instanceof ApiError ? err.message : 'Check required outlet fields.',
        'danger'
      );
    } finally {
      setSavingBranch(false);
    }
  };

  const handleConfirmToggleBranch = async () => {
    if (!toggleTarget) return;
    setToggling(true);
    try {
      await api.patch(`/branches/${toggleTarget._id}/toggle-status`);
      onToast?.(
        'Outlet status updated',
        `${getBranchLabel(toggleTarget)} status toggled.`,
        'success'
      );
      setToggleTarget(null);
      await loadBranches();
    } catch (err) {
      onToast?.(
        'Status change failed',
        err instanceof ApiError ? err.message : 'Unable to toggle outlet status.',
        'danger'
      );
    } finally {
      setToggling(false);
    }
  };

  const handleRequestDeleteBranch = async (b: BranchRecord) => {
    setCheckingBranchDepsId(b._id);
    try {
      const res = await api.get<BranchDependenciesResponse>(`/branches/${b._id}/dependencies`);
      const deps = res.data;
      if (deps?.canDeleteDirectly) {
        setDirectDeleteBranch(b);
      } else {
        setTransferBranch(b);
        setTransferDeps(deps || null);
        const replacement = branches.find((other) => other._id !== b._id);
        setTargetTransferBranchId(replacement?._id || '');
      }
    } catch (err) {
      onToast?.(
        'Could not check branch data',
        err instanceof ApiError ? err.message : 'Unable to inspect branch dependencies.',
        'danger'
      );
    } finally {
      setCheckingBranchDepsId(null);
    }
  };

  const handleConfirmDirectDeleteBranch = async () => {
    if (!directDeleteBranch) return;
    setDeletingBranchDirect(true);
    try {
      await api.delete(`/branches/${directDeleteBranch._id}`);
      onToast?.('Branch deleted', `${getBranchLabel(directDeleteBranch)} removed.`, 'success');
      const deletedId = directDeleteBranch._id;
      setDirectDeleteBranch(null);
      await loadBranches();
      if (activeBranch === deletedId) {
        const next = branches.find((b) => b._id !== deletedId);
        if (next) void handleSwitchBranch(next._id);
      }
    } catch (err) {
      onToast?.(
        'Delete blocked',
        err instanceof ApiError ? err.message : 'Unable to delete branch.',
        'danger'
      );
    } finally {
      setDeletingBranchDirect(false);
    }
  };

  const handleTransferAndDeleteBranch = async (e: FormEvent) => {
    e.preventDefault();
    if (!transferBranch || !targetTransferBranchId) return;
    setTransferringBranch(true);
    try {
      await api.post(`/branches/${transferBranch._id}/transfer-and-delete`, {
        targetBranchId: targetTransferBranchId,
      });
      onToast?.(
        'Data transferred & branch deleted',
        `${getBranchLabel(transferBranch)} data moved cleanly.`,
        'success'
      );
      const deletedId = transferBranch._id;
      const replacementId = targetTransferBranchId;
      setTransferBranch(null);
      setTransferDeps(null);
      await loadBranches();
      if (activeBranch === deletedId) {
        await switchActiveBranch(replacementId);
        setActiveBranch(replacementId);
      }
    } catch (err) {
      onToast?.(
        'Transfer failed',
        err instanceof ApiError ? err.message : 'Could not transfer branch data.',
        'danger'
      );
    } finally {
      setTransferringBranch(false);
    }
  };

  const resetAccountForm = () => {
    setEditingAccount(null);
    setAccMethod('Bank Transfer');
    setAccCustomMethod('');
    setAccLabel('');
    setAccBankName('');
    setAccTitle('');
    setAccNumber('');
  };

  const handleSavePaymentAccount = async (e: FormEvent) => {
    e.preventDefault();
    const method = accMethod === 'Custom' ? accCustomMethod.trim() : accMethod;
    if (!method || method.toLowerCase() === 'upi') {
      onToast?.('Invalid payment method', 'Enter a valid Pakistan payment method.', 'danger');
      return;
    }
    const cleanLabel = accLabel.trim() || accBankName.trim() || method;
    setSavingAccounts(true);
    try {
      let nextList: PaymentAccountEntry[];
      if (editingAccount) {
        nextList = paymentAccounts.map((item) =>
          item.id === editingAccount.id
            ? {
                ...item,
                method,
                label: cleanLabel,
                bankName: accBankName.trim() || undefined,
                accountTitle: accTitle.trim() || undefined,
                accountNumber: accNumber.trim() || undefined,
              }
            : item
        );
        onToast?.('Account updated', `${cleanLabel} saved.`, 'success');
      } else {
        const entry: PaymentAccountEntry = {
          id: `acc-${Date.now()}`,
          method,
          label: cleanLabel,
          bankName: accBankName.trim() || undefined,
          accountTitle: accTitle.trim() || undefined,
          accountNumber: accNumber.trim() || undefined,
          isActive: true,
        };
        nextList = [...paymentAccounts, entry];
        if (!existingPaymentNames.has(method.toLowerCase())) {
          void api.post('/settings/addPaymentData', { payment_value: method }).then(() => loadPayments()).catch(() => {});
        }
        onToast?.('Account added', `${cleanLabel} is now active at POS.`, 'success');
      }
      setPaymentAccounts(nextList);
      saveAndBroadcastPaymentAccounts(nextList);
      resetAccountForm();
    } finally {
      setSavingAccounts(false);
    }
  };

  const handleToggleAccountActive = (acc: PaymentAccountEntry) => {
    const nextList = paymentAccounts.map((item) =>
      item.id === acc.id ? { ...item, isActive: !item.isActive } : item
    );
    setPaymentAccounts(nextList);
    saveAndBroadcastPaymentAccounts(nextList);
    onToast?.(
      acc.isActive ? 'Account deactivated' : 'Account activated',
      `${acc.label} ${acc.isActive ? 'hidden from' : 'enabled at'} POS Counter.`,
      'success'
    );
  };

  const handleConfirmDeleteAccount = () => {
    if (!deleteAccountTarget) return;
    const nextList = paymentAccounts.filter((item) => item.id !== deleteAccountTarget.id);
    setPaymentAccounts(nextList);
    saveAndBroadcastPaymentAccounts(nextList);
    onToast?.('Account removed', `${deleteAccountTarget.label} deleted.`, 'success');
    setDeleteAccountTarget(null);
  };

  const openCreateUser = () => {
    setEditingUser(null);
    setUFirst('');
    setULast('');
    setUUsername('');
    setUEmail('');
    setUPassword('');
    setURole(roles[0]?.usertype || roles[0]?.name || 'cashier');
    setUCustomPages(
      applyModuleDependencies({
        dashboard: true,
        pos: true,
        orders: true,
        items: true,
        categories: true,
      })
    );
    setUBranchId(activeBranch || branches[0]?._id || '');
    setUserTouched({});
    setUserSubmitted(false);
    setUserModalOpen(true);
  };

  const openEditUser = (u: StaffUserRecord) => {
    setEditingUser(u);
    setUFirst(u.firstname || u.name || '');
    setULast(u.lastname || '');
    setUUsername(u.name || u.username || '');
    setUEmail(u.email || '');
    setUPassword('');
    const existingRole = u.usertype || u.role || 'cashier';
    const hasCustomAccess =
      existingRole === 'custom' ||
      (existingRole !== 'admin' &&
        u.access &&
        Object.keys(u.access).some((k) => k !== 'admin' && u.access?.[k]?.read));
    setURole(existingRole === 'custom' ? 'custom' : existingRole);
    if (hasCustomAccess && u.access) {
      const nextPages: Record<string, boolean> = {};
      for (const mod of STAFF_PAGE_MODULES) {
        nextPages[mod.key] = Boolean(u.access[mod.key]?.read);
      }
      setUCustomPages(applyModuleDependencies(nextPages));
    } else {
      setUCustomPages(
        applyModuleDependencies({
          dashboard: true,
          pos: true,
          orders: true,
          items: true,
          categories: true,
        })
      );
    }
    setUBranchId(u.branch_id || u.branch_access?.[0]?.branch_id || activeBranch || branches[0]?._id || '');
    setUserTouched({});
    setUserSubmitted(false);
    setUserModalOpen(true);
  };

  const handleSaveUser = async (e: FormEvent) => {
    e.preventDefault();
    setUserSubmitted(true);
    if (hasValidationErrors(userErrors)) return;
    const targetBranch = uBranchId || activeBranch || branches[0]?._id || '';

    setSavingUser(true);
    try {
      const cleanUsername = uUsername.trim().replace(/[^a-zA-Z0-9_-]/g, '_');
      const isCustomRole = uRole === 'custom';
      const normalizedRole = isCustomRole ? 'employee' : uRole;
      const payload: Record<string, unknown> = {
        firstname: uFirst.trim(),
        lastname: uLast.trim() || undefined,
        name: cleanUsername,
        email: uEmail.trim(),
        usertype: isCustomRole ? 'custom' : normalizedRole,
        role: normalizedRole,
        branch_id: targetBranch,
        branch_data: [targetBranch],
      };
      if (isCustomRole) {
        payload.access = buildStaffAccessPayload(uCustomPages);
      } else if (normalizedRole !== 'admin') {
        payload.access = {
          admin: { read: false, write: false, delete: false },
        };
      }
      if (uPassword.trim()) {
        payload.password = uPassword.trim();
      } else if (!editingUser) {
        onToast?.('Password required', 'Set an initial password for the new user.', 'danger');
        setSavingUser(false);
        return;
      }

      if (!editingUser) {
        await api.post('/users', payload);
        onToast?.('Staff member added', `${uFirst.trim()} created (${uRole}).`, 'success');
      } else {
        await api.put(`/users/${editingUser._id}`, payload);
        onToast?.('Staff member updated', `${uFirst.trim()} permissions updated.`, 'success');
      }

      setUserModalOpen(false);
      await loadTeamAndRoles();
    } catch (err) {
      onToast?.(
        editingUser ? 'User update failed' : 'Could not add staff',
        err instanceof ApiError ? err.message : 'Check username (letters/numbers/_/-) and email.',
        'danger'
      );
    } finally {
      setSavingUser(false);
    }
  };

  const handleConfirmDeleteUser = async () => {
    if (!deleteUserTarget) return;
    setDeletingUser(true);
    try {
      await api.delete(`/users/${deleteUserTarget._id}`);
      onToast?.('Staff removed', `${deleteUserTarget.firstname || deleteUserTarget.name} deactivated.`, 'success');
      setDeleteUserTarget(null);
      await loadTeamAndRoles();
    } catch (err) {
      onToast?.(
        'Delete failed',
        err instanceof ApiError ? err.message : 'Unable to remove staff user.',
        'danger'
      );
    } finally {
      setDeletingUser(false);
    }
  };

  const handleAddPayment = async (value: string) => {
    const trimmed = value.trim();
    if (validateRequiredText(trimmed, 'Payment method name', 2)) {
      setPaySubmitted(true);
      return;
    }
    setAddingPayment(true);
    try {
      await api.post('/settings/addPaymentData', { payment_value: trimmed });
      onToast?.('Payment method added', `${trimmed} enabled for POS checkout.`, 'success');
      setNewPaymentLabel('');
      setPayTouched(false);
      setPaySubmitted(false);
      await loadPayments();
    } catch (err) {
      onToast?.(
        'Could not add payment method',
        err instanceof ApiError ? err.message : 'Try again.',
        'danger'
      );
    } finally {
      setAddingPayment(false);
    }
  };

  const handleConfirmDeletePayment = async () => {
    if (!deletePaymentTarget) return;
    setDeletingPayment(true);
    try {
      await api.delete(`/settings/deletePayment?id=${encodeURIComponent(deletePaymentTarget._id)}`);
      onToast?.(
        'Payment method removed',
        `${deletePaymentTarget.payment_value || deletePaymentTarget.name || 'Method'} deleted.`,
        'success'
      );
      setDeletePaymentTarget(null);
      await loadPayments();
    } catch (err) {
      onToast?.(
        'Delete failed',
        err instanceof ApiError ? err.message : 'Unable to delete payment method.',
        'danger'
      );
    } finally {
      setDeletingPayment(false);
    }
  };

  const existingPaymentNames = useMemo(
    () =>
      new Set(
        payments.map((p) => String(p.payment_value || p.name || p.value || '').toLowerCase().trim())
      ),
    [payments]
  );

  if (!hasAdminAccess) {
    return (
      <div className="corbel-pane flex flex-col items-start gap-3 p-6">
        <div className="flex items-center gap-2 text-sm font-semibold" style={{ color: 'var(--corbel-danger)' }}>
          <Shield className="h-4 w-4" aria-hidden="true" />
          Access Restricted
        </div>
        <p className="text-xs" style={{ color: 'var(--corbel-muted-fg)' }}>
          Only store administrators can manage outlets, staff roles, and payment settings.
        </p>
        {onNavigate && (
          <button
            type="button"
            onClick={() => onNavigate('dashboard')}
            className="corbel-btn-secondary h-9 min-h-0 px-3 text-xs"
          >
            Back to Dashboard
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-[var(--density-section-gap)]">
      {/* Header + Branch Switcher */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="min-w-0">
          <h1 className="text-lg font-semibold tracking-tight sm:text-xl">Branches &amp; Staff</h1>
          <p className="text-xs sm:text-sm" style={{ color: 'var(--corbel-muted-fg)' }}>
            Manage shop branches, staff, and payment methods.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {branches.length > 0 && (
            <div className="flex items-center gap-2">
              <label
                htmlFor="superadmin-branch-switch"
                className="text-xs font-medium whitespace-nowrap"
                style={{ color: 'var(--corbel-muted-fg)' }}
              >
                Active outlet:
              </label>
              <select
                id="superadmin-branch-switch"
                value={activeBranch}
                onChange={(e) => void handleSwitchBranch(e.target.value)}
                className="corbel-input h-9 min-h-0 max-w-[14rem] py-1 text-xs font-medium"
              >
                {branches.map((b) => (
                  <option key={b._id} value={b._id}>
                    {getBranchLabel(b)}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>
      </div>

      {/* Governance Summary Tiles */}
      <section aria-label="Governance summary" className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
        <button
          type="button"
          onClick={() => setActiveTab('branches')}
          className="corbel-kpi cursor-pointer py-2.5 px-3.5 text-left transition-colors hover:border-[var(--corbel-primary)]"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium" style={{ color: 'var(--corbel-muted-fg)' }}>
              Branches
            </span>
            <Building2 className="h-3.5 w-3.5" style={{ color: 'var(--corbel-muted-fg)' }} />
          </div>
          <p className="text-xl font-semibold tracking-tight tabular-nums">{branches.length}</p>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('team')}
          className="corbel-kpi cursor-pointer py-2.5 px-3.5 text-left transition-colors hover:border-[var(--corbel-primary)]"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium" style={{ color: 'var(--corbel-muted-fg)' }}>
              Staff
            </span>
            <Users className="h-3.5 w-3.5" style={{ color: 'var(--corbel-muted-fg)' }} />
          </div>
          <p className="text-xl font-semibold tracking-tight tabular-nums">{users.length}</p>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('payments')}
          className="corbel-kpi cursor-pointer py-2.5 px-3.5 text-left transition-colors hover:border-[var(--corbel-primary)]"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium" style={{ color: 'var(--corbel-muted-fg)' }}>
              Payment methods
            </span>
            <CreditCard className="h-3.5 w-3.5" style={{ color: 'var(--corbel-muted-fg)' }} />
          </div>
          <p className="text-xl font-semibold tracking-tight tabular-nums">{payments.length}</p>
        </button>
      </section>

      {/* Pill Tab Navigation */}
      <div className="overflow-x-auto pb-1">
        <div role="tablist" aria-label="Admin sections" className="corbel-pill-track">
          {(
            [
              { id: 'branches', label: 'Branches & Outlets', icon: Building2 },
              { id: 'team', label: 'Team & Roles', icon: ShieldCheck },
              { id: 'payments', label: 'Pakistan Payments', icon: CreditCard },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={activeTab === tab.id}
                onClick={() => setActiveTab(tab.id)}
                className="corbel-pill-tab inline-flex items-center gap-1.5"
              >
                <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* TAB 1: BRANCHES */}
      {activeTab === 'branches' && (
        <section className="corbel-pane flex flex-col gap-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="relative w-full sm:max-w-sm">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2"
                style={{ color: 'var(--corbel-muted-fg)' }}
                aria-hidden="true"
              />
              <input
                type="search"
                value={branchSearch}
                onChange={(e) => {
                  setBranchSearch(e.target.value);
                  branchPagination.setPage(1);
                }}
                onKeyDown={handleSearchKeyDown}
                placeholder="Search outlet name, city, phone..."
                aria-label="Search outlets"
                className="corbel-input pl-9"
              />
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void loadBranches()}
                disabled={branchesLoading}
                className="corbel-btn-secondary h-9 min-h-0 px-3 text-xs"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${branchesLoading ? 'animate-spin' : ''}`} />
                Refresh
              </button>
              <button
                type="button"
                onClick={openCreateBranch}
                className="corbel-btn-primary h-9 min-h-0 px-3.5 text-xs"
              >
                <Plus className="h-3.5 w-3.5" />
                Add outlet
              </button>
            </div>
          </div>

          {branchesError && (
            <div
              role="alert"
              className="flex items-center gap-2 rounded-xl border p-3 text-xs"
              style={{
                borderColor: 'var(--corbel-danger)',
                backgroundColor: 'var(--corbel-danger-bg)',
              }}
            >
              <AlertCircle className="h-4 w-4 shrink-0" style={{ color: 'var(--corbel-danger)' }} />
              <span>{branchesError}</span>
            </div>
          )}

          {branchesLoading && branches.length === 0 ? (
            <div className="flex items-center justify-center gap-2 py-12 text-sm" style={{ color: 'var(--corbel-muted-fg)' }}>
              <Loader2 className="h-4 w-4 animate-spin" />
              Loading outlets...
            </div>
          ) : (
            <>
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
                      <th className="py-2.5 pr-3 font-medium">Outlet</th>
                      <th className="py-2.5 px-3 font-medium">Contact</th>
                      <th className="py-2.5 px-3 font-medium">Province / City</th>
                      <th className="py-2.5 px-3 font-medium">Status</th>
                      <th className="py-2.5 pl-3 text-right font-medium">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {branchPagination.pageItems.map((b, idx) => {
                      const active = isBranchActive(b);
                      const isCurrent = b._id === activeBranch;
                      const isMain = Boolean(b.is_main || idx === 0);
                      return (
                        <tr
                          key={b._id}
                          className="border-b last:border-b-0 hover:bg-[var(--corbel-muted)]/50"
                          style={{ borderColor: 'var(--corbel-border)' }}
                        >
                          <td className="py-[var(--density-row-py)] pr-3">
                            <p className="font-medium">
                              {getBranchLabel(b)}
                              {isMain && (
                                <span
                                  className="ml-2 rounded px-1.5 py-0.5 text-[10px] font-semibold"
                                  style={{
                                    backgroundColor: 'color-mix(in srgb, var(--corbel-primary) 14%, transparent)',
                                    color: 'var(--corbel-primary)',
                                  }}
                                >
                                  Main Branch
                                </span>
                              )}
                              {isCurrent && (
                                <span
                                  className="ml-1.5 rounded px-1.5 py-0.5 text-[10px] font-medium"
                                  style={{
                                    backgroundColor: 'var(--corbel-accent-soft)',
                                    color: 'var(--corbel-fg)',
                                  }}
                                >
                                  Active
                                </span>
                              )}
                            </p>
                            <p className="text-xs" style={{ color: 'var(--corbel-muted-fg)' }}>
                              {b.address || b.store_address || '—'}
                            </p>
                          </td>
                          <td className="py-[var(--density-row-py)] px-3 text-xs tabular-nums">
                            <p>{b.phone || b.store_telephone || '—'}</p>
                            <p style={{ color: 'var(--corbel-muted-fg)' }}>
                              {b.email || b.store_email || '—'}
                            </p>
                          </td>
                          <td className="py-[var(--density-row-py)] px-3 text-xs">
                            {b.city || '—'}
                            {b.state ? `, ${b.state}` : ''}
                          </td>
                          <td className="py-[var(--density-row-py)] px-3">
                            <span
                              className="inline-block rounded-md px-2 py-0.5 text-xs font-medium"
                              style={{
                                backgroundColor: active
                                  ? 'var(--corbel-success-bg)'
                                  : 'var(--corbel-danger-bg)',
                                color: active ? 'var(--corbel-success)' : 'var(--corbel-danger)',
                              }}
                            >
                              {active ? 'Active' : 'Inactive'}
                            </span>
                          </td>
                          <td className="py-[var(--density-row-py)] pl-3">
                            <div className="flex items-center justify-end gap-1">
                              {!isCurrent && (
                                <button
                                  type="button"
                                  onClick={() => void handleSwitchBranch(b._id)}
                                  className="corbel-btn-secondary h-8 min-h-0 px-2.5 text-xs"
                                >
                                  <CheckCircle2 className="h-3.5 w-3.5" />
                                  Switch
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => openEditBranch(b)}
                                aria-label={`Edit ${getBranchLabel(b)}`}
                                className="corbel-btn-secondary h-8 min-h-0 px-2 text-xs"
                              >
                                <Edit3 className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setToggleTarget(b)}
                                aria-label={`Toggle status for ${getBranchLabel(b)}`}
                                className="corbel-btn-secondary h-8 min-h-0 px-2 text-xs"
                              >
                                <Power className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                disabled={checkingBranchDepsId === b._id}
                                onClick={() => void handleRequestDeleteBranch(b)}
                                aria-label={`Delete ${getBranchLabel(b)}`}
                                className="corbel-btn-secondary h-8 min-h-0 px-2 text-xs"
                                style={{ color: 'var(--corbel-danger)' }}
                              >
                                {checkingBranchDepsId === b._id ? (
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                ) : (
                                  <Trash2 className="h-3.5 w-3.5" />
                                )}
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
                {branchPagination.pageItems.map((b, idx) => {
                  const active = isBranchActive(b);
                  const isCurrent = b._id === activeBranch;
                  const isMain = Boolean(b.is_main || idx === 0);
                  return (
                    <div
                      key={b._id}
                      data-list-item
                      className="flex flex-col gap-2 rounded-xl border p-3"
                      style={{
                        borderColor: 'var(--corbel-border)',
                        backgroundColor: 'var(--corbel-card-elevated)',
                      }}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="truncate text-sm font-semibold">
                            {getBranchLabel(b)}
                            {isMain && (
                              <span
                                className="ml-1.5 rounded px-1.5 py-0.5 text-[10px] font-semibold"
                                style={{
                                  backgroundColor: 'color-mix(in srgb, var(--corbel-primary) 14%, transparent)',
                                  color: 'var(--corbel-primary)',
                                }}
                              >
                                Main
                              </span>
                            )}
                          </p>
                          <p className="truncate text-xs" style={{ color: 'var(--corbel-muted-fg)' }}>
                            {b.city || b.state || 'Pakistan'} · {b.phone || b.store_telephone || 'No phone'}
                          </p>
                        </div>
                        <span
                          className="shrink-0 rounded-md px-2 py-0.5 text-[11px] font-medium"
                          style={{
                            backgroundColor: active
                              ? 'var(--corbel-success-bg)'
                              : 'var(--corbel-danger-bg)',
                            color: active ? 'var(--corbel-success)' : 'var(--corbel-danger)',
                          }}
                        >
                          {active ? 'Active' : 'Inactive'}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 pt-1">
                        {!isCurrent && (
                          <button
                            type="button"
                            onClick={() => void handleSwitchBranch(b._id)}
                            className="corbel-btn-secondary h-8 min-h-0 flex-1 px-2 text-xs"
                          >
                            Switch
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => openEditBranch(b)}
                          className="corbel-btn-secondary h-8 min-h-0 flex-1 px-2 text-xs"
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => setToggleTarget(b)}
                          className="corbel-btn-secondary h-8 min-h-0 px-2.5 text-xs"
                        >
                          <Power className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={checkingBranchDepsId === b._id}
                          onClick={() => void handleRequestDeleteBranch(b)}
                          aria-label={`Delete ${getBranchLabel(b)}`}
                          className="corbel-btn-secondary h-8 min-h-0 px-2.5 text-xs"
                          style={{ color: 'var(--corbel-danger)' }}
                        >
                          {checkingBranchDepsId === b._id ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Trash2 className="h-3.5 w-3.5" />
                          )}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              <DataPagination
                page={branchPagination.page}
                totalPages={branchPagination.totalPages}
                totalItems={branchPagination.totalItems}
                startIndex={branchPagination.startIndex}
                endIndex={branchPagination.endIndex}
                pageSize={branchPagination.pageSize}
                onPageSizeChange={branchPagination.setPageSize}
                onPageChange={branchPagination.setPage}
              />
            </>
          )}
        </section>
      )}

      {/* TAB 2: TEAM & ROLES */}
      {activeTab === 'team' && (
        <div className="flex flex-col gap-4">
          {roles.length > 0 && (
            <section className="corbel-pane flex flex-col gap-2.5">
              <div className="flex items-center gap-2">
                <Shield className="h-4 w-4" style={{ color: 'var(--corbel-muted-fg)' }} />
                <h2 className="text-sm font-semibold">Available role presets</h2>
              </div>
              <div className="flex flex-wrap gap-2">
                {roles.map((r, idx) => (
                  <div
                    key={r._id || r.name || idx}
                    className="rounded-lg border px-2.5 py-1.5 text-xs"
                    style={{
                      borderColor: 'var(--corbel-border)',
                      backgroundColor: 'var(--corbel-card-elevated)',
                    }}
                  >
                    <span className="font-medium capitalize">{r.label || r.name}</span>
                  </div>
                ))}
              </div>
            </section>
          )}

          <section className="corbel-pane flex flex-col gap-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="relative w-full sm:max-w-sm">
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2"
                  style={{ color: 'var(--corbel-muted-fg)' }}
                  aria-hidden="true"
                />
                <input
                  type="search"
                  value={teamSearch}
                  onChange={(e) => {
                    setTeamSearch(e.target.value);
                    teamPagination.setPage(1);
                  }}
                  onKeyDown={handleSearchKeyDown}
                  placeholder="Search staff name, username, role..."
                  aria-label="Search staff"
                  className="corbel-input pl-9"
                />
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void loadTeamAndRoles()}
                  disabled={teamLoading}
                  className="corbel-btn-secondary h-9 min-h-0 px-3 text-xs"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${teamLoading ? 'animate-spin' : ''}`} />
                  Refresh
                </button>
                <button
                  type="button"
                  onClick={openCreateUser}
                  className="corbel-btn-primary h-9 min-h-0 px-3.5 text-xs"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Add staff
                </button>
              </div>
            </div>

            {teamError && (
              <div
                role="alert"
                className="flex items-center gap-2 rounded-xl border p-3 text-xs"
                style={{
                  borderColor: 'var(--corbel-danger)',
                  backgroundColor: 'var(--corbel-danger-bg)',
                }}
              >
                <AlertCircle className="h-4 w-4 shrink-0" style={{ color: 'var(--corbel-danger)' }} />
                <span>{teamError}</span>
              </div>
            )}

            {teamLoading && users.length === 0 ? (
              <div className="flex items-center justify-center gap-2 py-12 text-sm" style={{ color: 'var(--corbel-muted-fg)' }}>
                <Loader2 className="h-4 w-4 animate-spin" />
                Loading staff directory...
              </div>
            ) : (
              <>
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
                        <th className="py-2.5 pr-3 font-medium">Staff Member</th>
                        <th className="py-2.5 px-3 font-medium">Email / Login</th>
                        <th className="py-2.5 px-3 font-medium">Role</th>
                        <th className="py-2.5 pl-3 text-right font-medium">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {teamPagination.pageItems.map((u) => {
                        const displayName =
                          [u.firstname, u.lastname].filter(Boolean).join(' ').trim() ||
                          u.name ||
                          u.username ||
                          'Staff';
                        const roleLabel = u.usertype || u.role || 'staff';
                        return (
                          <tr
                            key={u._id}
                            className="border-b last:border-b-0 hover:bg-[var(--corbel-muted)]/50"
                            style={{ borderColor: 'var(--corbel-border)' }}
                          >
                            <td className="py-[var(--density-row-py)] pr-3">
                              <p className="font-medium">{displayName}</p>
                              <p className="text-xs" style={{ color: 'var(--corbel-muted-fg)' }}>
                                @{u.name || u.username || 'user'}
                              </p>
                            </td>
                            <td className="py-[var(--density-row-py)] px-3 text-xs">
                              {u.email || '—'}
                            </td>
                            <td className="py-[var(--density-row-py)] px-3">
                              <span
                                className="inline-block rounded-md px-2 py-0.5 text-xs font-medium capitalize"
                                style={{ backgroundColor: 'var(--corbel-muted)' }}
                              >
                                {roleLabel}
                              </span>
                            </td>
                            <td className="py-[var(--density-row-py)] pl-3">
                              <div className="flex items-center justify-end gap-1">
                                <button
                                  type="button"
                                  onClick={() => openEditUser(u)}
                                  aria-label={`Edit ${displayName}`}
                                  className="corbel-btn-secondary h-8 min-h-0 px-2 text-xs"
                                >
                                  <Edit3 className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setDeleteUserTarget(u)}
                                  aria-label={`Remove ${displayName}`}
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

                {/* Mobile Stacked Cards */}
                <div className="flex flex-col gap-2.5 md:hidden">
                  {teamPagination.pageItems.map((u) => {
                    const displayName =
                      [u.firstname, u.lastname].filter(Boolean).join(' ').trim() ||
                      u.name ||
                      u.username ||
                      'Staff';
                    const roleLabel = u.usertype || u.role || 'staff';
                    return (
                      <div
                        key={u._id}
                        data-list-item
                        className="flex flex-col gap-2 rounded-xl border p-3"
                        style={{
                          borderColor: 'var(--corbel-border)',
                          backgroundColor: 'var(--corbel-card-elevated)',
                        }}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="truncate text-sm font-semibold">{displayName}</p>
                            <p className="truncate text-xs" style={{ color: 'var(--corbel-muted-fg)' }}>
                              {u.email || `@${u.name || u.username}`}
                            </p>
                          </div>
                          <span
                            className="shrink-0 rounded-md px-2 py-0.5 text-[11px] font-medium capitalize"
                            style={{ backgroundColor: 'var(--corbel-muted)' }}
                          >
                            {roleLabel}
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5 pt-1">
                          <button
                            type="button"
                            onClick={() => openEditUser(u)}
                            className="corbel-btn-secondary h-8 min-h-0 flex-1 px-2 text-xs"
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteUserTarget(u)}
                            className="corbel-btn-secondary h-8 min-h-0 px-3 text-xs"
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
                  page={teamPagination.page}
                  totalPages={teamPagination.totalPages}
                  totalItems={teamPagination.totalItems}
                  startIndex={teamPagination.startIndex}
                  endIndex={teamPagination.endIndex}
                  pageSize={teamPagination.pageSize}
                  onPageSizeChange={teamPagination.setPageSize}
                  onPageChange={teamPagination.setPage}
                />
              </>
            )}
          </section>
        </div>
      )}

      {/* TAB 3: PAKISTAN PAYMENT METHODS */}
      {activeTab === 'payments' && (
        <section className="corbel-pane flex flex-col gap-5">
          <div>
            <h2 className="text-base font-semibold">Pakistan Payment Methods</h2>
            <p className="mt-0.5 text-xs" style={{ color: 'var(--corbel-muted-fg)' }}>
              Configure POS checkout tenders: Cash, Card, JazzCash, Easypaisa, Raast, and Bank Transfer.
            </p>
          </div>

          {/* Quick Add Presets */}
          <div className="flex flex-wrap items-center gap-2">
            {PAKISTAN_PAYMENT_METHODS.map((preset) => {
              const exists = existingPaymentNames.has(preset.toLowerCase());
              return (
                <button
                  key={preset}
                  type="button"
                  disabled={exists || addingPayment}
                  onClick={() => void handleAddPayment(preset)}
                  className="corbel-btn-secondary h-8 min-h-0 px-3 text-xs"
                >
                  {exists ? (
                    <CheckCircle2 className="h-3.5 w-3.5" style={{ color: 'var(--corbel-success)' }} />
                  ) : (
                    <Plus className="h-3.5 w-3.5" />
                  )}
                  {preset}
                </button>
              );
            })}
          </div>

          {/* Custom Add Form */}
          <form
            noValidate
            onSubmit={(e) => {
              e.preventDefault();
              void handleAddPayment(newPaymentLabel);
            }}
            className="flex flex-col gap-2 sm:flex-row sm:items-start"
          >
            <div className="flex flex-1 flex-col gap-1 sm:max-w-sm">
              <input
                type="text"
                required
                value={newPaymentLabel}
                aria-invalid={Boolean(showPayErr)}
                onChange={(e) => {
                  setNewPaymentLabel(e.target.value);
                  setPayTouched(true);
                }}
                onBlur={() => setPayTouched(true)}
                placeholder="Add custom tender (e.g. SadaPay / NayaPay / HBL IBFT)"
                className="corbel-input"
              />
              {showPayErr && (
                <span className="text-[11px]" style={{ color: 'var(--corbel-danger)' }}>
                  {showPayErr}
                </span>
              )}
            </div>
            <button type="submit" disabled={addingPayment} className="corbel-btn-primary shrink-0 text-xs">
              {addingPayment ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
              Add tender
            </button>
          </form>

          {/* Payment Methods & Accounts CRUD */}
          <div
            className="flex flex-col gap-4 rounded-xl border p-4"
            style={{
              borderColor: 'var(--corbel-border)',
              backgroundColor: 'var(--corbel-card-elevated)',
            }}
          >
            <div>
              <h3 className="text-sm font-semibold">Payment Methods &amp; Accounts</h3>
              <p className="text-xs" style={{ color: 'var(--corbel-muted-fg)' }}>
                Add, edit, activate/deactivate, or remove payment accounts. Only active accounts appear at POS Counter.
              </p>
            </div>

            <form onSubmit={handleSavePaymentAccount} className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
              <select
                value={accMethod}
                onChange={(e) => setAccMethod(e.target.value)}
                aria-label="Payment method type"
                className="corbel-input h-9 text-xs"
              >
                <option value="Cash">Cash</option>
                <option value="Card">Card</option>
                <option value="Bank Transfer">Bank Transfer</option>
                <option value="Easypaisa">Easypaisa</option>
                <option value="JazzCash">JazzCash</option>
                <option value="Raast">Raast</option>
                <option value="SadaPay">SadaPay</option>
                <option value="NayaPay">NayaPay</option>
                <option value="Custom">Custom Bank / Wallet...</option>
              </select>

              {accMethod === 'Custom' && (
                <input
                  type="text"
                  required
                  value={accCustomMethod}
                  onChange={(e) => setAccCustomMethod(e.target.value)}
                  placeholder="Custom method name *"
                  className="corbel-input h-9 text-xs"
                />
              )}

              <input
                type="text"
                value={accLabel}
                onChange={(e) => setAccLabel(e.target.value)}
                placeholder="Display label (e.g. Meezan Main)"
                className="corbel-input h-9 text-xs"
              />

              <input
                type="text"
                value={accBankName}
                onChange={(e) => setAccBankName(e.target.value)}
                placeholder="Bank name (optional)"
                className="corbel-input h-9 text-xs"
              />

              <input
                type="text"
                value={accTitle}
                onChange={(e) => setAccTitle(e.target.value)}
                placeholder="Account title (optional)"
                className="corbel-input h-9 text-xs"
              />

              <input
                type="text"
                value={accNumber}
                onChange={(e) => setAccNumber(e.target.value)}
                placeholder="Account # / IBAN / 03XX (optional)"
                className="corbel-input h-9 text-xs tabular-nums"
              />

              <div className="flex items-center gap-2 sm:col-span-2 lg:col-span-2">
                <button type="submit" disabled={savingAccounts} className="corbel-btn-primary h-9 min-h-0 px-3 text-xs">
                  {editingAccount ? 'Save account' : 'Add account'}
                </button>
                {editingAccount && (
                  <button
                    type="button"
                    onClick={resetAccountForm}
                    className="corbel-btn-secondary h-9 min-h-0 px-3 text-xs"
                  >
                    Cancel
                  </button>
                )}
              </div>
            </form>

            {paymentAccounts.length === 0 ? (
              <p className="py-3 text-center text-xs" style={{ color: 'var(--corbel-muted-fg)' }}>
                No payment accounts configured yet. Add one above.
              </p>
            ) : (
              <div className="flex flex-col gap-2">
                {paymentAccounts.map((acc) => (
                  <div
                    key={acc.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs"
                    style={{
                      borderColor: 'var(--corbel-border)',
                      backgroundColor: 'var(--corbel-card)',
                      opacity: acc.isActive ? 1 : 0.65,
                    }}
                  >
                    <div className="min-w-0">
                      <p className="font-semibold">
                        {acc.label}
                        <span className="ml-2 font-normal" style={{ color: 'var(--corbel-muted-fg)' }}>
                          ({acc.method})
                        </span>
                        <span
                          className="ml-2 rounded px-1.5 py-0.5 text-[10px] font-medium"
                          style={{
                            backgroundColor: acc.isActive ? 'var(--corbel-success-bg)' : 'var(--corbel-danger-bg)',
                            color: acc.isActive ? 'var(--corbel-success)' : 'var(--corbel-danger)',
                          }}
                        >
                          {acc.isActive ? 'Active' : 'Inactive'}
                        </span>
                      </p>
                      {(acc.bankName || acc.accountTitle || acc.accountNumber) && (
                        <p className="mt-0.5 text-[11px] tabular-nums" style={{ color: 'var(--corbel-muted-fg)' }}>
                          {[acc.bankName, acc.accountTitle, acc.accountNumber].filter(Boolean).join(' · ')}
                        </p>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingAccount(acc);
                          const known = ['Cash', 'Card', 'Bank Transfer', 'Easypaisa', 'JazzCash', 'Raast', 'SadaPay', 'NayaPay'];
                          if (known.includes(acc.method)) {
                            setAccMethod(acc.method);
                            setAccCustomMethod('');
                          } else {
                            setAccMethod('Custom');
                            setAccCustomMethod(acc.method);
                          }
                          setAccLabel(acc.label || '');
                          setAccBankName(acc.bankName || '');
                          setAccTitle(acc.accountTitle || '');
                          setAccNumber(acc.accountNumber || '');
                        }}
                        className="corbel-btn-secondary h-7 min-h-0 px-2 text-xs"
                      >
                        <Edit3 className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleToggleAccountActive(acc)}
                        title={acc.isActive ? 'Deactivate' : 'Activate'}
                        className="corbel-btn-secondary h-7 min-h-0 px-2 text-xs"
                      >
                        <Power className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeleteAccountTarget(acc)}
                        aria-label={`Delete ${acc.label}`}
                        className="corbel-btn-secondary h-7 min-h-0 px-2 text-xs"
                        style={{ color: 'var(--corbel-danger)' }}
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {paymentsError && (
            <div
              role="alert"
              className="flex items-center gap-2 rounded-xl border p-3 text-xs"
              style={{
                borderColor: 'var(--corbel-danger)',
                backgroundColor: 'var(--corbel-danger-bg)',
              }}
            >
              <AlertCircle className="h-4 w-4 shrink-0" style={{ color: 'var(--corbel-danger)' }} />
              <span>{paymentsError}</span>
            </div>
          )}

          {paymentsLoading && payments.length === 0 ? (
            <div className="flex items-center justify-center gap-2 py-8 text-sm" style={{ color: 'var(--corbel-muted-fg)' }}>
              <Loader2 className="h-4 w-4 animate-spin" />
              Loading payment tenders...
            </div>
          ) : payments.length === 0 ? (
            <p className="py-6 text-center text-xs" style={{ color: 'var(--corbel-muted-fg)' }}>
              No custom payment methods saved yet. Use the Pakistan presets above to add them.
            </p>
          ) : (
            <>
              <div className="flex flex-col gap-2">
                {paymentPagination.pageItems.map((p) => {
                  const label = p.payment_value || p.name || p.value || 'Payment';
                  return (
                    <div
                      key={p._id}
                      data-list-item
                      className="flex items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-sm"
                      style={{
                        borderColor: 'var(--corbel-border)',
                        backgroundColor: 'var(--corbel-card-elevated)',
                      }}
                    >
                      <span className="font-medium">{label}</span>
                      <button
                        type="button"
                        onClick={() => setDeletePaymentTarget(p)}
                        aria-label={`Delete ${label}`}
                        className="corbel-btn-secondary h-8 min-h-0 px-2.5 text-xs"
                        style={{ color: 'var(--corbel-danger)' }}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        Remove
                      </button>
                    </div>
                  );
                })}
              </div>

              <DataPagination
                page={paymentPagination.page}
                totalPages={paymentPagination.totalPages}
                totalItems={paymentPagination.totalItems}
                startIndex={paymentPagination.startIndex}
                endIndex={paymentPagination.endIndex}
                pageSize={paymentPagination.pageSize}
                onPageSizeChange={paymentPagination.setPageSize}
                onPageChange={paymentPagination.setPage}
              />
            </>
          )}
        </section>
      )}

      {/* Create / Edit Outlet Dialog */}
      <dialog
        ref={branchDialogRef}
        aria-labelledby={branchTitleId}
        {...({ closedby: savingBranch ? 'none' : 'any' } as Record<string, string>)}
        onClose={() => {
          if (branchModalOpen && !savingBranch) setBranchModalOpen(false);
        }}
        onPointerDown={(e) => {
          branchBackdropPress.current = isDialogBackdropPress(branchDialogRef.current, e);
        }}
        onPointerUp={(e) => {
          if (
            !savingBranch &&
            branchBackdropPress.current &&
            isDialogBackdropPress(branchDialogRef.current, e)
          ) {
            setBranchModalOpen(false);
          }
          branchBackdropPress.current = false;
        }}
        className="m-auto"
      >
        <form onSubmit={handleSaveBranch} noValidate className="flex flex-col gap-4 p-5 sm:p-6">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 id={branchTitleId} className="text-base font-semibold">
                {editingBranch ? 'Edit outlet' : 'Create outlet'}
              </h2>
              <p className="mt-0.5 text-xs" style={{ color: 'var(--corbel-muted-fg)' }}>
                Pakistan store branch (PKR / Asia/Karachi)
              </p>
            </div>
            <button
              type="button"
              disabled={savingBranch}
              onClick={() => setBranchModalOpen(false)}
              aria-label="Close modal"
              className="flex h-8 w-8 items-center justify-center rounded-lg hover:bg-[var(--corbel-muted)]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="corbel-field flex flex-col gap-1 sm:col-span-2">
              <label htmlFor="br-name" className="text-xs font-medium">
                Outlet name *
              </label>
              <input
                id="br-name"
                type="text"
                required
                minLength={3}
                value={bName}
                aria-invalid={Boolean(showBranchErr('name'))}
                onChange={(e) => {
                  setBName(e.target.value);
                  setBranchTouched((prev) => ({ ...prev, name: true }));
                }}
                onBlur={() => setBranchTouched((prev) => ({ ...prev, name: true }))}
                placeholder="e.g. ELiteDev Garments — Gulberg"
                className="corbel-input"
              />
              {showBranchErr('name') && (
                <span className="text-[11px]" style={{ color: 'var(--corbel-danger)' }}>
                  {showBranchErr('name')}
                </span>
              )}
            </div>

            <div className="corbel-field flex flex-col gap-1">
              <label htmlFor="br-phone" className="text-xs font-medium">
                Phone (+92 / 03XX) *
              </label>
              <input
                id="br-phone"
                type="tel"
                required
                value={bPhone}
                aria-invalid={Boolean(showBranchErr('phone'))}
                onChange={(e) => {
                  setBPhone(sanitizePakistanPhoneInput(e.target.value));
                  setBranchTouched((prev) => ({ ...prev, phone: true }));
                }}
                onBlur={() => setBranchTouched((prev) => ({ ...prev, phone: true }))}
                placeholder="0300-1234567"
                className="corbel-input tabular-nums"
              />
              {showBranchErr('phone') && (
                <span className="text-[11px]" style={{ color: 'var(--corbel-danger)' }}>
                  {showBranchErr('phone')}
                </span>
              )}
            </div>

            <div className="corbel-field flex flex-col gap-1">
              <label htmlFor="br-email" className="text-xs font-medium">
                Outlet email *
              </label>
              <input
                id="br-email"
                type="email"
                required
                value={bEmail}
                aria-invalid={Boolean(showBranchErr('email'))}
                onChange={(e) => {
                  setBEmail(e.target.value);
                  setBranchTouched((prev) => ({ ...prev, email: true }));
                }}
                onBlur={() => setBranchTouched((prev) => ({ ...prev, email: true }))}
                placeholder="gulberg@elitedev.pk"
                className="corbel-input"
              />
              {showBranchErr('email') && (
                <span className="text-[11px]" style={{ color: 'var(--corbel-danger)' }}>
                  {showBranchErr('email')}
                </span>
              )}
            </div>

            <div className="corbel-field flex flex-col gap-1">
              <label htmlFor="br-state" className="text-xs font-medium">
                Province / Territory *
              </label>
              <select
                id="br-state"
                required
                value={bState}
                aria-invalid={Boolean(showBranchErr('state'))}
                onChange={(e) => {
                  setBState(e.target.value);
                  setBranchTouched((prev) => ({ ...prev, state: true }));
                }}
                className="corbel-input"
              >
                {PAKISTAN_PROVINCES.map((prov) => (
                  <option key={prov} value={prov}>
                    {prov}
                  </option>
                ))}
              </select>
            </div>

            <div className="corbel-field flex flex-col gap-1">
              <label htmlFor="br-city" className="text-xs font-medium">
                City *
              </label>
              <input
                id="br-city"
                type="text"
                required
                value={bCity}
                aria-invalid={Boolean(showBranchErr('city'))}
                onChange={(e) => {
                  setBCity(e.target.value);
                  setBranchTouched((prev) => ({ ...prev, city: true }));
                }}
                onBlur={() => setBranchTouched((prev) => ({ ...prev, city: true }))}
                placeholder="Lahore / Karachi / Islamabad"
                className="corbel-input"
              />
              {showBranchErr('city') && (
                <span className="text-[11px]" style={{ color: 'var(--corbel-danger)' }}>
                  {showBranchErr('city')}
                </span>
              )}
            </div>

            <div className="corbel-field flex flex-col gap-1 sm:col-span-2">
              <label htmlFor="br-address" className="text-xs font-medium">
                Street address *
              </label>
              <input
                id="br-address"
                type="text"
                required
                minLength={3}
                value={bAddress}
                aria-invalid={Boolean(showBranchErr('address'))}
                onChange={(e) => {
                  setBAddress(e.target.value);
                  setBranchTouched((prev) => ({ ...prev, address: true }));
                }}
                onBlur={() => setBranchTouched((prev) => ({ ...prev, address: true }))}
                placeholder="MM Alam Road, Gulberg III, Lahore"
                className="corbel-input"
              />
              {showBranchErr('address') && (
                <span className="text-[11px]" style={{ color: 'var(--corbel-danger)' }}>
                  {showBranchErr('address')}
                </span>
              )}
            </div>
          </div>

          <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
            <button
              type="button"
              disabled={savingBranch}
              onClick={() => setBranchModalOpen(false)}
              className="corbel-btn-secondary w-full sm:w-auto"
            >
              Cancel
            </button>
            <button type="submit" disabled={savingBranch} className="corbel-btn-primary w-full sm:w-auto">
              {savingBranch ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Saving...
                </>
              ) : editingBranch ? (
                'Save outlet'
              ) : (
                'Create outlet'
              )}
            </button>
          </div>
        </form>
      </dialog>

      {/* Create / Edit Staff User Dialog */}
      <dialog
        ref={userDialogRef}
        aria-labelledby={userTitleId}
        {...({ closedby: savingUser ? 'none' : 'any' } as Record<string, string>)}
        onClose={() => {
          if (userModalOpen && !savingUser) setUserModalOpen(false);
        }}
        onPointerDown={(e) => {
          userBackdropPress.current = isDialogBackdropPress(userDialogRef.current, e);
        }}
        onPointerUp={(e) => {
          if (
            !savingUser &&
            userBackdropPress.current &&
            isDialogBackdropPress(userDialogRef.current, e)
          ) {
            setUserModalOpen(false);
          }
          userBackdropPress.current = false;
        }}
        className="m-auto"
      >
        <form onSubmit={handleSaveUser} noValidate className="flex flex-col gap-4 p-5 sm:p-6">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 id={userTitleId} className="text-base font-semibold">
                {editingUser ? 'Edit staff member' : 'Add staff member'}
              </h2>
              <p className="mt-0.5 text-xs" style={{ color: 'var(--corbel-muted-fg)' }}>
                Assign outlet access and POS role
              </p>
            </div>
            <button
              type="button"
              disabled={savingUser}
              onClick={() => setUserModalOpen(false)}
              aria-label="Close modal"
              className="flex h-8 w-8 items-center justify-center rounded-lg hover:bg-[var(--corbel-muted)]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="corbel-field flex flex-col gap-1">
              <label htmlFor="usr-first" className="text-xs font-medium">
                First name *
              </label>
              <input
                id="usr-first"
                type="text"
                required
                minLength={2}
                maxLength={20}
                value={uFirst}
                aria-invalid={Boolean(showUserErr('first'))}
                onChange={(e) => {
                  setUFirst(e.target.value);
                  setUserTouched((prev) => ({ ...prev, first: true }));
                }}
                onBlur={() => setUserTouched((prev) => ({ ...prev, first: true }))}
                placeholder="e.g. Bilal"
                className="corbel-input"
              />
              {showUserErr('first') && (
                <span className="text-[11px]" style={{ color: 'var(--corbel-danger)' }}>
                  {showUserErr('first')}
                </span>
              )}
            </div>

            <div className="corbel-field flex flex-col gap-1">
              <label htmlFor="usr-username" className="text-xs font-medium">
                Username *
              </label>
              <input
                id="usr-username"
                type="text"
                required
                maxLength={30}
                value={uUsername}
                aria-invalid={Boolean(showUserErr('username'))}
                onChange={(e) => {
                  setUUsername(e.target.value);
                  setUserTouched((prev) => ({ ...prev, username: true }));
                }}
                onBlur={() => setUserTouched((prev) => ({ ...prev, username: true }))}
                placeholder="bilal_cashier"
                className="corbel-input"
              />
              {showUserErr('username') && (
                <span className="text-[11px]" style={{ color: 'var(--corbel-danger)' }}>
                  {showUserErr('username')}
                </span>
              )}
            </div>

            <div className="corbel-field flex flex-col gap-1 sm:col-span-2">
              <label htmlFor="usr-email" className="text-xs font-medium">
                Email *
              </label>
              <input
                id="usr-email"
                type="email"
                required
                value={uEmail}
                aria-invalid={Boolean(showUserErr('email'))}
                onChange={(e) => {
                  setUEmail(e.target.value);
                  setUserTouched((prev) => ({ ...prev, email: true }));
                }}
                onBlur={() => setUserTouched((prev) => ({ ...prev, email: true }))}
                placeholder="bilal@elitedev.pk"
                className="corbel-input"
              />
              {showUserErr('email') && (
                <span className="text-[11px]" style={{ color: 'var(--corbel-danger)' }}>
                  {showUserErr('email')}
                </span>
              )}
            </div>

            <div className="corbel-field flex flex-col gap-1">
              <label htmlFor="usr-role" className="text-xs font-medium">
                Role *
              </label>
              <select
                id="usr-role"
                required
                value={uRole}
                onChange={(e) => setURole(e.target.value)}
                className="corbel-input"
              >
                {roles.length > 0 ? (
                  roles.map((r, idx) => {
                    const val = r.usertype || r.name;
                    return (
                      <option key={r._id || val || idx} value={val}>
                        {r.label || r.name}
                      </option>
                    );
                  })
                ) : (
                  <>
                    <option value="admin">Admin</option>
                    <option value="manager">Manager</option>
                    <option value="cashier">Cashier</option>
                  </>
                )}
                <option value="custom">Custom (select pages)</option>
              </select>
            </div>

            {uRole === 'custom' && (
              <div
                className="flex flex-col gap-2 rounded-xl border p-3 sm:col-span-2"
                style={{
                  borderColor: 'var(--corbel-border)',
                  backgroundColor: 'var(--corbel-card-elevated)',
                }}
              >
                <div className="flex flex-col gap-0.5">
                  <span className="text-xs font-semibold">Custom Page Access</span>
                  <span className="text-[11px]" style={{ color: 'var(--corbel-muted-fg)' }}>
                    Dependencies are auto-included (e.g. POS Counter includes Orders, Garments &amp; Categories; Purchases includes Suppliers). Admin pages stay locked for staff.
                  </span>
                </div>
                <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                  {STAFF_PAGE_MODULES.map((mod) => {
                    const checked = Boolean(uCustomPages[mod.key]);
                    return (
                      <label
                        key={mod.key}
                        className="flex cursor-pointer items-start gap-2 rounded-lg border px-2.5 py-1.5 text-xs"
                        style={{ borderColor: 'var(--corbel-border)' }}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => {
                            const nextVal = e.target.checked;
                            setUCustomPages((prev) =>
                              applyModuleDependencies({ ...prev, [mod.key]: nextVal })
                            );
                          }}
                          className="mt-0.5 h-3.5 w-3.5 rounded"
                        />
                        <span className="flex flex-col">
                          <span className="font-medium">{mod.label}</span>
                          {mod.note && (
                            <span className="text-[10px]" style={{ color: 'var(--corbel-muted-fg)' }}>
                              {mod.note}
                            </span>
                          )}
                        </span>
                      </label>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="corbel-field flex flex-col gap-1">
              <label htmlFor="usr-branch" className="text-xs font-medium">
                Primary outlet *
              </label>
              <select
                id="usr-branch"
                required
                value={uBranchId}
                aria-invalid={Boolean(showUserErr('branch'))}
                onChange={(e) => {
                  setUBranchId(e.target.value);
                  setUserTouched((prev) => ({ ...prev, branch: true }));
                }}
                className="corbel-input"
              >
                <option value="">Choose outlet...</option>
                {branches.map((b) => (
                  <option key={b._id} value={b._id}>
                    {getBranchLabel(b)}
                  </option>
                ))}
              </select>
              {showUserErr('branch') && (
                <span className="text-[11px]" style={{ color: 'var(--corbel-danger)' }}>
                  {showUserErr('branch')}
                </span>
              )}
            </div>

            <div className="corbel-field flex flex-col gap-1 sm:col-span-2">
              <label htmlFor="usr-pass" className="text-xs font-medium">
                {editingUser ? 'New password (optional — leave blank to keep)' : 'Password *'}
              </label>
              <input
                id="usr-pass"
                type="password"
                required={!editingUser}
                maxLength={20}
                value={uPassword}
                aria-invalid={Boolean(showUserErr('password'))}
                onChange={(e) => {
                  setUPassword(e.target.value);
                  setUserTouched((prev) => ({ ...prev, password: true }));
                }}
                onBlur={() => setUserTouched((prev) => ({ ...prev, password: true }))}
                placeholder="Minimum 6 characters"
                className="corbel-input"
              />
              {showUserErr('password') && (
                <span className="text-[11px]" style={{ color: 'var(--corbel-danger)' }}>
                  {showUserErr('password')}
                </span>
              )}
            </div>

            <div className="border-t pt-3 sm:col-span-2" style={{ borderColor: 'var(--corbel-border)' }}>
              <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide" style={{ color: 'var(--corbel-muted-fg)' }}>
                Optional details
              </p>
              <div className="corbel-field flex flex-col gap-1">
                <label htmlFor="usr-last" className="text-xs font-medium">
                  Last name (optional)
                </label>
                <input
                  id="usr-last"
                  type="text"
                  maxLength={20}
                  value={uLast}
                  onChange={(e) => setULast(e.target.value)}
                  placeholder="e.g. Ahmed"
                  className="corbel-input"
                />
              </div>
            </div>
          </div>

          <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
            <button
              type="button"
              disabled={savingUser}
              onClick={() => setUserModalOpen(false)}
              className="corbel-btn-secondary w-full sm:w-auto"
            >
              Cancel
            </button>
            <button type="submit" disabled={savingUser} className="corbel-btn-primary w-full sm:w-auto">
              {savingUser ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Saving...
                </>
              ) : editingUser ? (
                'Save user'
              ) : (
                'Create user'
              )}
            </button>
          </div>
        </form>
      </dialog>

      {/* Safe Branch Delete & Data Transfer Dialog */}
      <dialog
        ref={transferDialogRef}
        aria-labelledby={transferTitleId}
        {...({ closedby: transferringBranch ? 'none' : 'any' } as Record<string, string>)}
        onClose={() => {
          if (transferBranch && !transferringBranch) setTransferBranch(null);
        }}
        onPointerDown={(e) => {
          transferBackdropPress.current = isDialogBackdropPress(transferDialogRef.current, e);
        }}
        onPointerUp={(e) => {
          if (!transferringBranch && transferBackdropPress.current && isDialogBackdropPress(transferDialogRef.current, e)) {
            setTransferBranch(null);
          }
          transferBackdropPress.current = false;
        }}
        className="m-auto w-[min(94vw,30rem)]"
      >
        <form onSubmit={handleTransferAndDeleteBranch} className="flex flex-col gap-4 p-5 sm:p-6">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 id={transferTitleId} className="text-base font-semibold tracking-tight">
                Cannot Delete Branch Directly
              </h2>
              <p className="mt-0.5 text-xs" style={{ color: 'var(--corbel-muted-fg)' }}>
                {transferBranch ? getBranchLabel(transferBranch) : ''}
              </p>
            </div>
            <button
              type="button"
              disabled={transferringBranch}
              onClick={() => setTransferBranch(null)}
              aria-label="Close modal"
              className="flex h-8 w-8 items-center justify-center rounded-lg hover:bg-[var(--corbel-muted)]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {transferDeps && (
            <div
              className="grid grid-cols-3 gap-2 rounded-xl border p-3 text-xs tabular-nums"
              style={{ borderColor: 'var(--corbel-border)', backgroundColor: 'var(--corbel-card-elevated)' }}
            >
              <div>Products: <strong>{transferDeps.dependencies.items}</strong></div>
              <div>Sales: <strong>{transferDeps.dependencies.sales}</strong></div>
              <div>Customers: <strong>{transferDeps.dependencies.customers}</strong></div>
              <div>Expenses: <strong>{transferDeps.dependencies.expenses}</strong></div>
              <div>Categories: <strong>{transferDeps.dependencies.categories}</strong></div>
              <div>Staff: <strong>{transferDeps.dependencies.staff}</strong></div>
            </div>
          )}

          {(transferDeps?.branchCount ?? branches.length) <= 1 ? (
            <div className="flex flex-col gap-3">
              <p className="text-xs" style={{ color: 'var(--corbel-muted-fg)' }}>
                This is your only remaining branch. Create a replacement outlet first before transferring data and deleting this branch.
              </p>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setTransferBranch(null)}
                  className="corbel-btn-secondary"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setTransferBranch(null);
                    openCreateBranch();
                  }}
                  className="corbel-btn-primary"
                >
                  Create Replacement Outlet
                </button>
              </div>
            </div>
          ) : (
            <div className="flex flex-col gap-3">
              <div className="corbel-field flex flex-col gap-1">
                <label htmlFor="transfer-target-branch" className="text-xs font-medium">
                  Destination Branch *
                </label>
                <select
                  id="transfer-target-branch"
                  required
                  value={targetTransferBranchId}
                  onChange={(e) => setTargetTransferBranchId(e.target.value)}
                  className="corbel-input"
                >
                  {branches
                    .filter((b) => b._id !== transferBranch?._id)
                    .map((b) => (
                      <option key={b._id} value={b._id}>
                        {getBranchLabel(b)}
                      </option>
                    ))}
                </select>
              </div>

              <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
                <button
                  type="button"
                  disabled={transferringBranch}
                  onClick={() => setTransferBranch(null)}
                  className="corbel-btn-secondary w-full sm:w-auto"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={transferringBranch || !targetTransferBranchId}
                  className="corbel-btn-primary w-full sm:w-auto"
                  style={{ backgroundColor: 'var(--corbel-danger)', color: '#fff' }}
                >
                  {transferringBranch ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Transferring...
                    </>
                  ) : (
                    'Transfer Data & Delete Branch'
                  )}
                </button>
              </div>
            </div>
          )}
        </form>
      </dialog>

      <ConfirmDialog
        open={Boolean(directDeleteBranch)}
        title="Delete empty branch?"
        description={`Delete "${directDeleteBranch ? getBranchLabel(directDeleteBranch) : ''}"? It has no linked products, sales, or staff.`}
        confirmLabel="Delete branch"
        variant="danger"
        busy={deletingBranchDirect}
        onConfirm={handleConfirmDirectDeleteBranch}
        onCancel={() => {
          if (!deletingBranchDirect) setDirectDeleteBranch(null);
        }}
      />

      <ConfirmDialog
        open={Boolean(deleteAccountTarget)}
        title="Delete payment account?"
        description={`Remove "${deleteAccountTarget?.label || ''}" from POS payment options?`}
        confirmLabel="Delete account"
        variant="danger"
        onConfirm={handleConfirmDeleteAccount}
        onCancel={() => setDeleteAccountTarget(null)}
      />

      <ConfirmDialog
        open={Boolean(toggleTarget)}
        title="Toggle outlet status?"
        description={`Switch "${toggleTarget ? getBranchLabel(toggleTarget) : ''}" between Active and Inactive?`}
        confirmLabel="Toggle status"
        busy={toggling}
        onConfirm={handleConfirmToggleBranch}
        onCancel={() => {
          if (!toggling) setToggleTarget(null);
        }}
      />

      <ConfirmDialog
        open={Boolean(deleteUserTarget)}
        title="Remove staff member?"
        description={`Remove "${deleteUserTarget?.firstname || deleteUserTarget?.name || ''}" from outlet access?`}
        confirmLabel="Remove user"
        variant="danger"
        busy={deletingUser}
        onConfirm={handleConfirmDeleteUser}
        onCancel={() => {
          if (!deletingUser) setDeleteUserTarget(null);
        }}
      />

      <ConfirmDialog
        open={Boolean(deletePaymentTarget)}
        title="Remove payment method?"
        description={`Remove "${deletePaymentTarget?.payment_value || deletePaymentTarget?.name || ''}" from POS tender options?`}
        confirmLabel="Remove tender"
        variant="danger"
        busy={deletingPayment}
        onConfirm={handleConfirmDeletePayment}
        onCancel={() => {
          if (!deletingPayment) setDeletePaymentTarget(null);
        }}
      />
    </div>
  );
}

export default SuperAdminPage;
