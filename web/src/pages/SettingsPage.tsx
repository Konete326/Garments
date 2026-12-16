import { useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  Check,
  Globe,
  Loader2,
  Monitor,
  Moon,
  Palette,
  Printer,
  RotateCcw,
  Save,
  Store,
  Sun,
  Trash2,
  Upload,
  User as UserIcon,
  Users,
} from 'lucide-react';
import {
  api,
  ApiError,
  getUserDisplayName,
  getUserInitials,
  PAKISTAN_PAYMENT_METHODS,
  uploadMediaImage,
  type AuthUser,
  type BranchItem,
} from '@/lib/api';
import {
  CORBEL_PALETTES,
  getSystemPrefersDark,
  type CorbelPalette,
  type DensityMode,
  type ThemeMode,
} from '@/lib/theme';
import { useRealtimeRefresh } from '@/lib/useRealtimeRefresh';
import {
  hasValidationErrors,
  sanitizePakistanPhoneInput,
  validateEmail,
  validatePakistanPhone,
  validateRequiredText,
  validateUrl,
} from '@/lib/validation';
import { BrandLogoMark, SafeImage } from '@/components/BrandPlaceholder';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { isPlatformSuperAdmin, isUserAdmin } from '@/components/CorbelShell';
import { DataPagination, usePagination } from '@/components/DataPagination';

export type SettingsTab = 'profile' | 'appearance' | 'store' | 'team';

export interface SettingsPageProps {
  user: AuthUser;
  onUserUpdated: (user: AuthUser) => void;
  initialTab?: SettingsTab;
  initialTabSeq?: number;
  themeMode: ThemeMode;
  effectiveDark: boolean;
  palette: CorbelPalette;
  density: DensityMode;
  onChangeThemeMode: (mode: ThemeMode) => void;
  onChangePalette: (palette: CorbelPalette) => void;
  onChangeDensity: (density: DensityMode) => void;
  onResetAppearance: () => void;
  onOpenSetupWizard?: () => void;
  onToast: (title: string, description?: string, tone?: 'default' | 'success' | 'danger') => void;
}

interface StoredBrandProfile {
  brandName?: string;
  brandLogo?: string;
  website?: string;
  storeAddress?: string;
  receiptFooter?: string;
  storePhone?: string;
  storeEmail?: string;
}

type PrintFormat = 'thermal80' | 'thermal58' | 'a4';

interface StoredPrintPrefs {
  format: PrintFormat;
  silentPrint: boolean;
}

const BRAND_STORAGE_KEY = 'edg_brand_profile';
const PRINT_PREFS_STORAGE_KEY = 'edg_print_prefs';

function readStoredBrandProfile(): StoredBrandProfile {
  try {
    const raw = window.localStorage.getItem(BRAND_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as StoredBrandProfile;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function saveStoredBrandProfile(profile: StoredBrandProfile): void {
  try {
    window.localStorage.setItem(BRAND_STORAGE_KEY, JSON.stringify(profile));
    window.dispatchEvent(new CustomEvent('edg:brand-updated', { detail: profile }));
    if (typeof BroadcastChannel !== 'undefined') {
      const ch = new BroadcastChannel('edg_brand_sync');
      ch.postMessage(profile);
      ch.close();
    }
  } catch {
    // Ignore storage quota / privacy errors
  }
}

function readStoredPrintPrefs(): StoredPrintPrefs {
  try {
    const raw = window.localStorage.getItem(PRINT_PREFS_STORAGE_KEY);
    if (!raw) return { format: 'thermal80', silentPrint: true };
    const parsed = JSON.parse(raw) as Partial<StoredPrintPrefs>;
    const format: PrintFormat =
      parsed.format === 'thermal58' || parsed.format === 'a4' ? parsed.format : 'thermal80';
    return {
      format,
      silentPrint: parsed.silentPrint !== false,
    };
  } catch {
    return { format: 'thermal80', silentPrint: true };
  }
}

function saveStoredPrintPrefs(prefs: StoredPrintPrefs): void {
  try {
    window.localStorage.setItem(PRINT_PREFS_STORAGE_KEY, JSON.stringify(prefs));
    window.dispatchEvent(new CustomEvent('edg:print-prefs-updated', { detail: prefs }));
  } catch {
    // Ignore storage errors
  }
}

interface TeamMember {
  _id?: string;
  id?: string;
  name?: string;
  firstname?: string;
  lastname?: string;
  username?: string;
  email?: string;
  role?: string;
  usertype?: string;
  status?: string | boolean;
}

export function SettingsPage({
  user,
  onUserUpdated,
  initialTab,
  initialTabSeq,
  themeMode,
  effectiveDark,
  palette,
  density,
  onChangeThemeMode,
  onChangePalette,
  onChangeDensity,
  onResetAppearance,
  onOpenSetupWizard,
  onToast,
}: SettingsPageProps) {
  const [activeTab, setActiveTab] = useState<SettingsTab>(initialTab || 'appearance');

  useEffect(() => {
    if (initialTab) {
      setActiveTab(initialTab);
    }
  }, [initialTab, initialTabSeq]);

  const initialBrand = readStoredBrandProfile();

  // Admin Profile form state
  const [profileName, setProfileName] = useState(getUserDisplayName(user));
  const [profileEmail, setProfileEmail] = useState(user.email || '');
  const [profilePhone, setProfilePhone] = useState(user.phone || '');
  const [profileTouched, setProfileTouched] = useState<{ name: boolean; email: boolean; phone: boolean }>({
    name: false,
    email: false,
    phone: false,
  });
  const [profileSubmitted, setProfileSubmitted] = useState(false);
  const [savingProfile, setSavingProfile] = useState(false);

  // Store & Brand Profile state (shared with Store tab)
  const [storeLoading, setStoreLoading] = useState(false);
  const [savingStore, setSavingStore] = useState(false);
  const [savingBrand, setSavingBrand] = useState(false);
  const [uploadingLogo, setUploadingLogo] = useState(false);
  const [storeName, setStoreName] = useState(initialBrand.brandName || 'ELiteDev Garments');
  const [brandLogo, setBrandLogo] = useState(initialBrand.brandLogo || '');
  const [storeWebsite, setStoreWebsite] = useState(initialBrand.website || '');
  const [storePhone, setStorePhone] = useState('');
  const [storeAddress, setStoreAddress] = useState(initialBrand.storeAddress || '');
  const [storeEmail, setStoreEmail] = useState('');
  const [receiptFooter, setReceiptFooter] = useState(initialBrand.receiptFooter || '');
  const [brandTouched, setBrandTouched] = useState<{ name: boolean; website: boolean }>({
    name: false,
    website: false,
  });
  const [brandSubmitted, setBrandSubmitted] = useState(false);
  const [storeTouched, setStoreTouched] = useState<{ name: boolean; phone: boolean; email: boolean }>({
    name: false,
    phone: false,
    email: false,
  });
  const [storeSubmitted, setStoreSubmitted] = useState(false);
  const [removeLogoConfirmOpen, setRemoveLogoConfirmOpen] = useState(false);
  const [printPrefs, setPrintPrefs] = useState<StoredPrintPrefs>(() => readStoredPrintPrefs());
  const logoInputRef = useRef<HTMLInputElement | null>(null);

  const handleUpdatePrintPrefs = (patch: Partial<StoredPrintPrefs>) => {
    setPrintPrefs((prev) => {
      const next = { ...prev, ...patch };
      saveStoredPrintPrefs(next);
      return next;
    });
    onToast('Printer settings saved', 'Applied to POS receipts and invoices.', 'success');
  };

  // Real-time field validations (only flag required fields or non-empty optional fields)
  const profileErrors = {
    name: validateRequiredText(profileName, 'Admin full name', 2),
    email: validateEmail(profileEmail, true),
    phone: validatePakistanPhone(profilePhone, false),
  };
  const brandErrors = {
    name: validateRequiredText(storeName, 'Store / Brand name', 2),
    website: validateUrl(storeWebsite, false),
  };
  const storeErrors = {
    name: validateRequiredText(storeName, 'Outlet name', 2),
    phone: validatePakistanPhone(storePhone, false),
    email: validateEmail(storeEmail, false),
  };

  // Team list state
  const [team, setTeam] = useState<TeamMember[]>([]);
  const [teamLoading, setTeamLoading] = useState(false);
  const [teamError, setTeamError] = useState<string | null>(null);
  const teamPagination = usePagination(team, 5);

  const systemIsDark = getSystemPrefersDark();

  const canManageStore = isUserAdmin(user) && !isPlatformSuperAdmin(user);

  // Load Store details when Profile or Store tab is opened (Store Admin only)
  useEffect(() => {
    if (!canManageStore || (activeTab !== 'store' && activeTab !== 'profile')) return;
    let cancelled = false;
    setStoreLoading(true);
    api
      .get<BranchItem | Record<string, unknown>>('/branches/getOneStore')
      .then((res) => {
        if (cancelled) return;
        const raw = res.data as Record<string, unknown>;
        const store = (raw?.store || raw?.branch || raw) as BranchItem & {
          website?: string;
          printing_address?: string;
          logo?: string;
          branch_logo?: string;
        };
        if (store?.store_name || store?.branch_name || store?.name) {
          setStoreName(store.store_name || store.branch_name || store.name || 'ELiteDev Garments');
        }
        if (store?.store_telephone) setStorePhone(store.store_telephone);
        if (store?.store_address) setStoreAddress(store.store_address);
        if (store?.store_email) setStoreEmail(store.store_email);
        if (store?.website) setStoreWebsite(store.website);
        if (store?.printing_address && !receiptFooter) setReceiptFooter(store.printing_address);
        if ((store?.logo || store?.branch_logo) && !brandLogo) {
          setBrandLogo(String(store.logo || store.branch_logo));
        }
      })
      .catch(() => {
        // Keep defaults if single-store endpoint is unavailable
      })
      .finally(() => {
        if (!cancelled) setStoreLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeTab]);

  // Load Team (supports silent background refresh via useRealtimeRefresh)
  const loadTeam = useCallback(async (silent = false) => {
    if (!silent) {
      setTeamLoading(true);
      setTeamError(null);
    }
    try {
      const res = await api.get<unknown>('/users');
      const data = res.data;
      let list: TeamMember[] = [];
      if (Array.isArray(data)) {
        list = data as TeamMember[];
      } else if (data && typeof data === 'object') {
        const obj = data as Record<string, unknown>;
        const candidate = obj.users || obj.docs || obj.data || obj.list;
        if (Array.isArray(candidate)) list = candidate as TeamMember[];
      }
      setTeam(list);
      setTeamError(null);
    } catch (err) {
      if (!silent) {
        setTeamError(err instanceof ApiError ? err.message : 'Unable to load team directory.');
      }
    } finally {
      if (!silent) {
        setTeamLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    if (activeTab !== 'team') return;
    void loadTeam(false);
  }, [activeTab, loadTeam]);

  useRealtimeRefresh(() => loadTeam(true), { enabled: activeTab === 'team' });

  const handleSaveProfile = async (e: FormEvent) => {
    e.preventDefault();
    setProfileSubmitted(true);
    setProfileTouched({ name: true, email: true, phone: true });
    if (hasValidationErrors(profileErrors)) return;

    setSavingProfile(true);
    try {
      await api.patch('/auth/update-me', {
        name: profileName.trim(),
        email: profileEmail.trim(),
        phone: profilePhone.trim(),
      });
      onUserUpdated({
        ...user,
        name: profileName.trim(),
        email: profileEmail.trim(),
        phone: profilePhone.trim(),
      });
      window.dispatchEvent(new CustomEvent('edg:profile-updated'));
      onToast('Admin profile updated', 'Your account details have been saved.', 'success');
    } catch (err) {
      onToast(
        'Could not update profile',
        err instanceof ApiError ? err.message : 'Try again in a moment.',
        'danger'
      );
    } finally {
      setSavingProfile(false);
    }
  };

  const handleLogoUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploadingLogo(true);
    try {
      const uploaded = await uploadMediaImage(file, 'garments/branding');
      setBrandLogo(uploaded.url);
      saveStoredBrandProfile({
        brandName: storeName.trim() || 'ELiteDev Garments',
        brandLogo: uploaded.url,
        website: storeWebsite.trim(),
        storeAddress: storeAddress.trim(),
        receiptFooter: receiptFooter.trim(),
      });
      onToast('Brand logo uploaded', 'Store logo updated for sidebar and receipts.', 'success');
    } catch (err) {
      onToast(
        'Could not upload logo',
        err instanceof Error ? err.message : 'Choose a valid image under 3MB.',
        'danger'
      );
    } finally {
      setUploadingLogo(false);
    }
  };

  const handleRemoveLogo = () => {
    setBrandLogo('');
    saveStoredBrandProfile({
      brandName: storeName.trim() || 'ELiteDev Garments',
      brandLogo: '',
      website: storeWebsite.trim(),
      storeAddress: storeAddress.trim(),
      receiptFooter: receiptFooter.trim(),
    });
    onToast('Brand logo removed', 'Reverted to brand initials badge.');
  };

  const persistStoreSettings = async (source: 'brand' | 'store') => {
    const safeName = storeName.trim() || 'ELiteDev Garments';
    const safeEmail = storeEmail.trim() || profileEmail.trim() || user.email || 'billing@elitedevgarments.pk';
    const safePhone = storePhone.trim() || profilePhone.trim() || '+92 300 0000000';
    const safeAddress = storeAddress.trim() || 'Pakistan';
    const safeFooter = receiptFooter.trim() || safeAddress;

    saveStoredBrandProfile({
      brandName: safeName,
      brandLogo: brandLogo.trim(),
      website: storeWebsite.trim(),
      storeAddress: storeAddress.trim(),
      receiptFooter: receiptFooter.trim(),
      storePhone: storePhone.trim(),
      storeEmail: storeEmail.trim(),
    });

    await api.put('/settings/general', {
      store_name: safeName,
      store_telephone: safePhone,
      store_address: safeAddress,
      printing_address: safeFooter,
      store_email: safeEmail,
      website: storeWebsite.trim() || undefined,
      logo: brandLogo.trim() || undefined,
      currency_code: 'PKR',
      currency_symbol: 'Rs',
      currencyText: 'Rs',
      currencyTextname: 'Pakistan Rupee / PKR or Rs',
      currency_setting: 'Pakistan Rupee / PKR or Rs',
      currency_type: 'Rs',
      time_zone: 'Asia/Karachi',
      setting_country: 'Pakistan',
      country: 'Pakistan',
    });

    onToast(
      source === 'brand' ? 'Brand profile saved' : 'Store settings saved',
      source === 'brand'
        ? 'Store name, branding, and receipt details updated.'
        : 'Pakistan retail defaults updated.',
      'success'
    );
  };

  const handleSaveBrandProfile = async (e: FormEvent) => {
    e.preventDefault();
    setBrandSubmitted(true);
    setBrandTouched({ name: true, website: true });
    if (hasValidationErrors(brandErrors)) return;

    setSavingBrand(true);
    try {
      await persistStoreSettings('brand');
    } catch (err) {
      onToast(
        'Saved locally — server sync failed',
        err instanceof ApiError ? err.message : 'Check store permissions and try again.',
        'danger'
      );
    } finally {
      setSavingBrand(false);
    }
  };

  const handleSaveStore = async (e: FormEvent) => {
    e.preventDefault();
    setStoreSubmitted(true);
    setStoreTouched({ name: true, phone: true, email: true });
    if (hasValidationErrors(storeErrors)) return;

    setSavingStore(true);
    try {
      await persistStoreSettings('store');
    } catch (err) {
      onToast(
        'Could not save store settings',
        err instanceof ApiError ? err.message : 'Check your permissions and try again.',
        'danger'
      );
    } finally {
      setSavingStore(false);
    }
  };

  const tabs: Array<{ id: SettingsTab; label: string; icon: typeof UserIcon }> = canManageStore
    ? [
        { id: 'profile', label: 'Profile', icon: UserIcon },
        { id: 'appearance', label: 'Appearance', icon: Palette },
        { id: 'store', label: 'Store (Pakistan)', icon: Store },
        { id: 'team', label: 'Team', icon: Users },
      ]
    : [
        { id: 'profile', label: 'Profile', icon: UserIcon },
        { id: 'appearance', label: 'Appearance', icon: Palette },
      ];

  useEffect(() => {
    if (!canManageStore && (activeTab === 'store' || activeTab === 'team')) {
      setActiveTab('appearance');
    }
  }, [canManageStore, activeTab]);

  return (
    <div className="flex flex-col gap-[var(--density-section-gap)]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">Settings</h1>
          <p className="mt-0.5 text-sm" style={{ color: 'var(--corbel-muted-fg)' }}>
            {canManageStore
              ? 'Manage your profile, theme, store info, and staff.'
              : 'Manage your personal profile and theme.'}
          </p>
        </div>

        {canManageStore && user.plan_type === 'trial' && (
          <div
            className="inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-medium tabular-nums"
            style={{
              borderColor: 'var(--corbel-warning)',
              backgroundColor: 'var(--corbel-warning-bg)',
              color: 'var(--corbel-warning)',
            }}
          >
            <span>
              Free Trial
              {typeof user.trial_days_remaining === 'number'
                ? ` · ${Math.max(0, user.trial_days_remaining)} ${
                    user.trial_days_remaining === 1 ? 'day' : 'days'
                  } remaining`
                : ''}
            </span>
          </div>
        )}
      </div>

      {/* Pill Tab Navigation */}
      <div className="overflow-x-auto pb-1">
        <div role="tablist" aria-label="Settings sections" className="corbel-pill-track">
          {tabs.map((tab) => {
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

      {/* Tab 1: Admin & Store Brand Profile (2-column split for Store Admin; personal profile only for Staff/SuperAdmin) */}
      {activeTab === 'profile' && (
        <div className="grid w-full grid-cols-1 gap-4 lg:grid-cols-12">
          {/* Left Column: Personal Account Profile */}
          <section
            className={`corbel-pane flex flex-col justify-between gap-5 ${
              canManageStore ? 'lg:col-span-6' : 'lg:col-span-12'
            }`}
          >
            <div>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="text-base font-semibold">Admin profile</h2>
                  <p className="mt-0.5 text-xs" style={{ color: 'var(--corbel-muted-fg)' }}>
                    Your login and contact info.
                  </p>
                </div>
                <div className="flex items-center gap-1.5 text-[11px]">
                  <span
                    className="rounded-md px-2 py-0.5 font-medium capitalize"
                    style={{ backgroundColor: 'var(--corbel-muted)', color: 'var(--corbel-fg)' }}
                  >
                    {user.role || user.usertype || 'Staff'}
                  </span>
                  <span
                    className="rounded-md border px-2 py-0.5 font-medium tabular-nums"
                    style={{ borderColor: 'var(--corbel-border)', color: 'var(--corbel-muted-fg)' }}
                  >
                    PKR · PKT
                  </span>
                </div>
              </div>

              <div
                className="mt-4 flex items-center gap-3.5 rounded-xl border p-3.5"
                style={{
                  borderColor: 'var(--corbel-border)',
                  backgroundColor: 'var(--corbel-muted)',
                }}
              >
                {isPlatformSuperAdmin(user) ? (
                  <div
                    className="grid h-12 w-12 shrink-0 place-items-center rounded-xl border"
                    style={{
                      borderColor: 'var(--corbel-border)',
                      backgroundColor: 'var(--corbel-card)',
                    }}
                  >
                    <BrandLogoMark className="h-8 w-8" />
                  </div>
                ) : (
                  <div
                    className="grid h-12 w-12 shrink-0 place-items-center rounded-full text-sm font-bold"
                    style={{
                      backgroundColor: 'var(--corbel-primary)',
                      color: 'var(--corbel-primary-fg)',
                    }}
                  >
                    {getUserInitials({ ...user, name: profileName })}
                  </div>
                )}
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold">
                    {isPlatformSuperAdmin(user)
                      ? 'ELiteDev Garments · Platform Super Admin'
                      : profileName || user.username}
                  </p>
                  <p className="truncate text-xs" style={{ color: 'var(--corbel-muted-fg)' }}>
                    {profileEmail || user.email || user.username}
                  </p>
                </div>
              </div>

              <form onSubmit={handleSaveProfile} noValidate className="mt-5 flex flex-col gap-4">
                {/* Required fields at top */}
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div className="corbel-field flex flex-col gap-1.5 sm:col-span-2">
                    <label htmlFor="prof-name" className="text-xs font-medium">
                      Admin full name <span style={{ color: 'var(--corbel-danger)' }}>*</span>
                    </label>
                    <input
                      id="prof-name"
                      type="text"
                      required
                      value={profileName}
                      aria-invalid={(profileTouched.name || profileSubmitted) && Boolean(profileErrors.name)}
                      onChange={(e) => {
                        setProfileName(e.target.value);
                        if (!profileTouched.name) setProfileTouched((p) => ({ ...p, name: true }));
                      }}
                      onBlur={() => setProfileTouched((p) => ({ ...p, name: true }))}
                      placeholder="System Administrator"
                      className="corbel-input"
                      style={
                        (profileTouched.name || profileSubmitted) && profileErrors.name
                          ? { borderColor: 'var(--corbel-danger)' }
                          : undefined
                      }
                    />
                    {(profileTouched.name || profileSubmitted) && profileErrors.name && (
                      <span className="text-[11px]" style={{ color: 'var(--corbel-danger)' }}>
                        {profileErrors.name}
                      </span>
                    )}
                  </div>

                  <div className="corbel-field flex flex-col gap-1.5 sm:col-span-2">
                    <label htmlFor="prof-email" className="text-xs font-medium">
                      Login email <span style={{ color: 'var(--corbel-danger)' }}>*</span>
                    </label>
                    <input
                      id="prof-email"
                      type="email"
                      required
                      value={profileEmail}
                      aria-invalid={(profileTouched.email || profileSubmitted) && Boolean(profileErrors.email)}
                      onChange={(e) => {
                        setProfileEmail(e.target.value);
                        if (!profileTouched.email) setProfileTouched((p) => ({ ...p, email: true }));
                      }}
                      onBlur={() => setProfileTouched((p) => ({ ...p, email: true }))}
                      placeholder="admin@elitedevgarments.pk"
                      className="corbel-input"
                      style={
                        (profileTouched.email || profileSubmitted) && profileErrors.email
                          ? { borderColor: 'var(--corbel-danger)' }
                          : undefined
                      }
                    />
                    {(profileTouched.email || profileSubmitted) && profileErrors.email && (
                      <span className="text-[11px]" style={{ color: 'var(--corbel-danger)' }}>
                        {profileErrors.email}
                      </span>
                    )}
                  </div>
                </div>

                {/* Optional details neatly grouped below */}
                <div
                  className="flex flex-col gap-3 border-t pt-4"
                  style={{ borderColor: 'var(--corbel-border)' }}
                >
                  <p
                    className="text-[11px] font-semibold uppercase tracking-wider"
                    style={{ color: 'var(--corbel-muted-fg)' }}
                  >
                    Optional details
                  </p>
                  <div className="corbel-field flex flex-col gap-1.5">
                    <label htmlFor="prof-phone" className="text-xs font-medium">
                      Contact phone (+92){' '}
                      <span className="font-normal" style={{ color: 'var(--corbel-muted-fg)' }}>
                        (optional)
                      </span>
                    </label>
                    <input
                      id="prof-phone"
                      type="tel"
                      value={profilePhone}
                      aria-invalid={(profileTouched.phone || profileSubmitted) && Boolean(profileErrors.phone)}
                      onChange={(e) => {
                        setProfilePhone(sanitizePakistanPhoneInput(e.target.value));
                        if (!profileTouched.phone) setProfileTouched((p) => ({ ...p, phone: true }));
                      }}
                      onBlur={() => setProfileTouched((p) => ({ ...p, phone: true }))}
                      placeholder="0300-1234567 or +92 300 1234567"
                      className="corbel-input tabular-nums"
                      style={
                        (profileTouched.phone || profileSubmitted) && profileErrors.phone
                          ? { borderColor: 'var(--corbel-danger)' }
                          : undefined
                      }
                    />
                    {(profileTouched.phone || profileSubmitted) && profileErrors.phone && (
                      <span className="text-[11px]" style={{ color: 'var(--corbel-danger)' }}>
                        {profileErrors.phone}
                      </span>
                    )}
                  </div>
                </div>

                <div className="pt-1">
                  <button
                    type="submit"
                    disabled={savingProfile || (profileSubmitted && hasValidationErrors(profileErrors))}
                    className="corbel-btn-primary"
                  >
                    {savingProfile ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" />
                        Saving...
                      </>
                    ) : (
                      <>
                        <Save className="h-4 w-4" />
                        Save admin profile
                      </>
                    )}
                  </button>
                </div>
              </form>
            </div>
          </section>

          {/* Right Column: Store & Brand Profile (Store Admin only) */}
          {canManageStore && (
          <section className="corbel-pane flex flex-col gap-5 lg:col-span-6">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold">Store &amp; brand profile</h2>
                <p className="mt-0.5 text-xs" style={{ color: 'var(--corbel-muted-fg)' }}>
                  Store name, logo, and receipt footer.
                </p>
              </div>
              {storeLoading && <Loader2 className="h-4 w-4 shrink-0 animate-spin" />}
            </div>

            <form onSubmit={handleSaveBrandProfile} noValidate className="flex flex-col gap-4">
              {/* Required field at top */}
              <div className="corbel-field flex flex-col gap-1.5">
                <label htmlFor="brand-name" className="text-xs font-medium">
                  Store / Brand name <span style={{ color: 'var(--corbel-danger)' }}>*</span>
                </label>
                <input
                  id="brand-name"
                  type="text"
                  required
                  value={storeName}
                  aria-invalid={(brandTouched.name || brandSubmitted) && Boolean(brandErrors.name)}
                  onChange={(e) => {
                    setStoreName(e.target.value);
                    if (!brandTouched.name) setBrandTouched((p) => ({ ...p, name: true }));
                  }}
                  onBlur={() => setBrandTouched((p) => ({ ...p, name: true }))}
                  placeholder="ELiteDev Garments"
                  className="corbel-input"
                  style={
                    (brandTouched.name || brandSubmitted) && brandErrors.name
                      ? { borderColor: 'var(--corbel-danger)' }
                      : undefined
                  }
                />
                {(brandTouched.name || brandSubmitted) && brandErrors.name && (
                  <span className="text-[11px]" style={{ color: 'var(--corbel-danger)' }}>
                    {brandErrors.name}
                  </span>
                )}
              </div>

              {/* Optional branding & receipt details */}
              <div
                className="flex flex-col gap-4 border-t pt-4"
                style={{ borderColor: 'var(--corbel-border)' }}
              >
                <p
                  className="text-[11px] font-semibold uppercase tracking-wider"
                  style={{ color: 'var(--corbel-muted-fg)' }}
                >
                  Optional branding &amp; receipt details
                </p>

                {/* Store Logo Upload */}
                <div
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl border p-3.5"
                  style={{
                    borderColor: 'var(--corbel-border)',
                    backgroundColor: 'var(--corbel-muted)',
                  }}
                >
                  <div className="flex min-w-0 items-center gap-3.5">
                    <SafeImage
                      src={brandLogo}
                      alt={storeName || 'Store logo'}
                      fallbackVariant="logo"
                      className="h-14 w-14 shrink-0 rounded-xl border"
                    />
                    <div className="min-w-0">
                      <p className="text-xs font-semibold">
                        Store logo{' '}
                        <span className="font-normal" style={{ color: 'var(--corbel-muted-fg)' }}>
                          (optional)
                        </span>
                      </p>
                      <p className="mt-0.5 text-[11px]" style={{ color: 'var(--corbel-muted-fg)' }}>
                        PNG, JPG or WebP up to 3MB. Used on receipts.
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <input
                      ref={logoInputRef}
                      type="file"
                      accept="image/*"
                      onChange={handleLogoUpload}
                      className="hidden"
                    />
                    <button
                      type="button"
                      disabled={uploadingLogo}
                      onClick={() => logoInputRef.current?.click()}
                      className="corbel-btn-secondary h-8 min-h-0 px-3 text-xs transition-colors duration-150"
                    >
                      {uploadingLogo ? (
                        <>
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          Uploading...
                        </>
                      ) : (
                        <>
                          <Upload className="h-3.5 w-3.5" />
                          Upload
                        </>
                      )}
                    </button>
                    {brandLogo && (
                      <button
                        type="button"
                        onClick={() => setRemoveLogoConfirmOpen(true)}
                        aria-label="Remove store logo"
                        title="Remove logo"
                        className="corbel-btn-secondary h-8 min-h-0 px-2.5 text-xs transition-colors duration-150"
                        style={{ color: 'var(--corbel-danger)' }}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        Remove
                      </button>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div className="corbel-field flex flex-col gap-1.5 sm:col-span-2">
                    <label htmlFor="brand-website" className="text-xs font-medium">
                      Website URL{' '}
                      <span className="font-normal" style={{ color: 'var(--corbel-muted-fg)' }}>
                        (optional)
                      </span>
                    </label>
                    <div className="relative flex items-center">
                      <Globe
                        className="pointer-events-none absolute left-3 h-3.5 w-3.5"
                        style={{ color: 'var(--corbel-muted-fg)' }}
                        aria-hidden="true"
                      />
                      <input
                        id="brand-website"
                        type="url"
                        value={storeWebsite}
                        aria-invalid={
                          (brandTouched.website || brandSubmitted) && Boolean(brandErrors.website)
                        }
                        onChange={(e) => {
                          setStoreWebsite(e.target.value);
                          if (!brandTouched.website) setBrandTouched((p) => ({ ...p, website: true }));
                        }}
                        onBlur={() => setBrandTouched((p) => ({ ...p, website: true }))}
                        placeholder="https://elitedevgarments.pk"
                        className="corbel-input pl-8"
                        style={
                          (brandTouched.website || brandSubmitted) && brandErrors.website
                            ? { borderColor: 'var(--corbel-danger)' }
                            : undefined
                        }
                      />
                    </div>
                    {(brandTouched.website || brandSubmitted) && brandErrors.website && (
                      <span className="text-[11px]" style={{ color: 'var(--corbel-danger)' }}>
                        {brandErrors.website}
                      </span>
                    )}
                  </div>

                  <div className="corbel-field flex flex-col gap-1.5 sm:col-span-2">
                    <label htmlFor="brand-address" className="text-xs font-medium">
                      Store address{' '}
                      <span className="font-normal" style={{ color: 'var(--corbel-muted-fg)' }}>
                        (optional)
                      </span>
                    </label>
                    <input
                      id="brand-address"
                      type="text"
                      value={storeAddress}
                      onChange={(e) => setStoreAddress(e.target.value)}
                      placeholder="Shop #12, Liberty Market, Gulberg III, Lahore"
                      className="corbel-input"
                    />
                  </div>

                  <div className="corbel-field flex flex-col gap-1.5 sm:col-span-2">
                    <label htmlFor="brand-footer" className="text-xs font-medium">
                      Receipt footer note{' '}
                      <span className="font-normal" style={{ color: 'var(--corbel-muted-fg)' }}>
                        (optional)
                      </span>
                    </label>
                    <textarea
                      id="brand-footer"
                      value={receiptFooter}
                      onChange={(e) => setReceiptFooter(e.target.value)}
                      placeholder="Thank you for shopping with us. Exchange within 7 days with original receipt."
                      className="corbel-input"
                    />
                  </div>
                </div>
              </div>

              <div className="pt-1">
                <button
                  type="submit"
                  disabled={savingBrand || (brandSubmitted && hasValidationErrors(brandErrors))}
                  className="corbel-btn-primary"
                >
                  {savingBrand ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Saving...
                    </>
                  ) : (
                    <>
                      <Save className="h-4 w-4" />
                      Save brand profile
                    </>
                  )}
                </button>
              </div>
            </form>
          </section>
          )}
        </div>
      )}

      {/* Tab 2: Appearance (Light/Dark/System + 4 Corbel Palettes + Density) */}
      {activeTab === 'appearance' && (
        <div className="grid w-full grid-cols-1 gap-4 lg:grid-cols-12">
          <section className="corbel-pane flex flex-col gap-6 lg:col-span-7">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-semibold">Theme &amp; colors</h2>
                <p className="mt-0.5 text-xs" style={{ color: 'var(--corbel-muted-fg)' }}>
                  Simple light and dark colors. Saved automatically.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <span
                  className="rounded-md px-2 py-0.5 text-xs font-medium"
                  style={{
                    backgroundColor: 'var(--corbel-success-bg)',
                    color: 'var(--corbel-success)',
                  }}
                >
                  Auto-saved
                </span>
                <button
                  type="button"
                  onClick={onResetAppearance}
                  className="corbel-btn-secondary h-8 min-h-0 px-2.5 text-xs"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Reset
                </button>
              </div>
            </div>

          {/* Mode (3-state: System / Light / Dark) */}
          <div className="flex flex-col gap-2">
            <span className="text-xs font-medium">Color mode</span>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              {(
                [
                  {
                    id: 'system',
                    label: `System (${systemIsDark ? 'Dark' : 'Light'})`,
                    icon: Monitor,
                  },
                  { id: 'light', label: 'Light', icon: Sun },
                  { id: 'dark', label: 'Dark', icon: Moon },
                ] as const
              ).map((opt) => {
                const Icon = opt.icon;
                const active = themeMode === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => onChangeThemeMode(opt.id)}
                    className="flex min-h-[44px] items-center justify-between rounded-xl border px-3.5 py-2.5 text-sm font-medium"
                    style={
                      active
                        ? {
                            borderColor: 'var(--corbel-primary)',
                            backgroundColor: 'var(--corbel-accent-soft)',
                          }
                        : {
                            borderColor: 'var(--corbel-border)',
                            backgroundColor: 'var(--corbel-card-elevated)',
                          }
                    }
                  >
                    <span className="flex items-center gap-2">
                      <Icon className="h-4 w-4" aria-hidden="true" />
                      <span>{opt.label}</span>
                    </span>
                    {active && <Check className="h-4 w-4" />}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Density */}
          <div className="flex flex-col gap-2">
            <span className="text-xs font-medium">Workspace spacing</span>
            <div className="grid grid-cols-2 gap-2.5">
              {(
                [
                  { id: 'normal', label: 'Normal' },
                  { id: 'compact', label: 'Compact' },
                ] as const
              ).map((opt) => {
                const active = density === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => onChangeDensity(opt.id)}
                    className="flex min-h-[40px] items-center justify-between rounded-xl border px-3.5 text-sm font-medium"
                    style={
                      active
                        ? {
                            borderColor: 'var(--corbel-primary)',
                            backgroundColor: 'var(--corbel-accent-soft)',
                          }
                        : {
                            borderColor: 'var(--corbel-border)',
                            backgroundColor: 'var(--corbel-card-elevated)',
                          }
                    }
                  >
                    <span>{opt.label}</span>
                    {active && <Check className="h-4 w-4" />}
                  </button>
                );
              })}
            </div>
          </div>
          </section>

          {/* 4 Curated Corbel Palettes */}
          <aside className="corbel-pane flex flex-col gap-4 lg:col-span-5">
            <div>
              <h2 className="text-base font-semibold">Color style</h2>
              <p className="mt-0.5 text-xs" style={{ color: 'var(--corbel-muted-fg)' }}>
                Pick a color style for light and dark mode.
              </p>
            </div>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
              {CORBEL_PALETTES.map((p) => {
                const active = palette === p.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => onChangePalette(p.id)}
                    className="flex items-center justify-between gap-3 rounded-xl border p-3.5 text-left"
                    style={
                      active
                        ? {
                            borderColor: 'var(--corbel-primary)',
                            backgroundColor: 'var(--corbel-accent-soft)',
                          }
                        : {
                            borderColor: 'var(--corbel-border)',
                            backgroundColor: 'var(--corbel-card-elevated)',
                          }
                    }
                  >
                    <div className="flex items-center gap-3">
                      <span
                        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border"
                        style={{
                          backgroundColor: effectiveDark ? p.swatchDark : p.swatchLight,
                          borderColor: 'var(--corbel-border)',
                        }}
                      >
                        <span
                          className="h-4 w-4 rounded-full"
                          style={{
                            backgroundColor: effectiveDark ? p.accentDark : p.accentLight,
                          }}
                        />
                      </span>
                      <div>
                        <p className="text-sm font-semibold">{p.name}</p>
                        <p className="text-xs" style={{ color: 'var(--corbel-muted-fg)' }}>
                          {p.description}
                        </p>
                      </div>
                    </div>
                    {active && <Check className="h-4 w-4 shrink-0" />}
                  </button>
                );
              })}
            </div>
          </aside>
        </div>
      )}

      {/* Tab 3: Store (Pakistan Defaults) */}
      {activeTab === 'store' && (
        <div className="grid w-full grid-cols-1 gap-4 lg:grid-cols-12">
          <section className="corbel-pane lg:col-span-7">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-base font-semibold">Store details</h2>
                <p className="mt-0.5 text-xs" style={{ color: 'var(--corbel-muted-fg)' }}>
                  Currency is PKR (Rs) and timezone is PKT.
                </p>
              </div>
              <div className="flex items-center gap-2">
                {onOpenSetupWizard && (
                  <button
                    type="button"
                    onClick={onOpenSetupWizard}
                    className="corbel-btn-secondary h-8 min-h-0 px-2.5 text-xs"
                  >
                    Run Setup Wizard
                  </button>
                )}
                {storeLoading && <Loader2 className="h-4 w-4 animate-spin" />}
              </div>
            </div>

            <form onSubmit={handleSaveStore} noValidate className="mt-5 flex flex-col gap-4">
              {/* Required field at top */}
              <div className="corbel-field flex flex-col gap-1.5">
                <label htmlFor="store-name" className="text-xs font-medium">
                  Outlet name <span style={{ color: 'var(--corbel-danger)' }}>*</span>
                </label>
                <input
                  id="store-name"
                  type="text"
                  required
                  value={storeName}
                  aria-invalid={(storeTouched.name || storeSubmitted) && Boolean(storeErrors.name)}
                  onChange={(e) => {
                    setStoreName(e.target.value);
                    if (!storeTouched.name) setStoreTouched((p) => ({ ...p, name: true }));
                  }}
                  onBlur={() => setStoreTouched((p) => ({ ...p, name: true }))}
                  className="corbel-input"
                  style={
                    (storeTouched.name || storeSubmitted) && storeErrors.name
                      ? { borderColor: 'var(--corbel-danger)' }
                      : undefined
                  }
                />
                {(storeTouched.name || storeSubmitted) && storeErrors.name && (
                  <span className="text-[11px]" style={{ color: 'var(--corbel-danger)' }}>
                    {storeErrors.name}
                  </span>
                )}
              </div>

              {/* Optional contact & address details */}
              <div
                className="flex flex-col gap-4 border-t pt-4"
                style={{ borderColor: 'var(--corbel-border)' }}
              >
                <p
                  className="text-[11px] font-semibold uppercase tracking-wider"
                  style={{ color: 'var(--corbel-muted-fg)' }}
                >
                  Optional contact &amp; receipt details
                </p>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div className="corbel-field flex flex-col gap-1.5">
                    <label htmlFor="store-phone" className="text-xs font-medium">
                      Outlet phone (+92){' '}
                      <span className="font-normal" style={{ color: 'var(--corbel-muted-fg)' }}>
                        (optional)
                      </span>
                    </label>
                    <input
                      id="store-phone"
                      type="tel"
                      value={storePhone}
                      aria-invalid={(storeTouched.phone || storeSubmitted) && Boolean(storeErrors.phone)}
                      onChange={(e) => {
                        setStorePhone(sanitizePakistanPhoneInput(e.target.value));
                        if (!storeTouched.phone) setStoreTouched((p) => ({ ...p, phone: true }));
                      }}
                      onBlur={() => setStoreTouched((p) => ({ ...p, phone: true }))}
                      placeholder="042-35710000 or +92 300 1234567"
                      className="corbel-input tabular-nums"
                      style={
                        (storeTouched.phone || storeSubmitted) && storeErrors.phone
                          ? { borderColor: 'var(--corbel-danger)' }
                          : undefined
                      }
                    />
                    {(storeTouched.phone || storeSubmitted) && storeErrors.phone && (
                      <span className="text-[11px]" style={{ color: 'var(--corbel-danger)' }}>
                        {storeErrors.phone}
                      </span>
                    )}
                  </div>

                  <div className="corbel-field flex flex-col gap-1.5">
                    <label htmlFor="store-email" className="text-xs font-medium">
                      Receipt contact email{' '}
                      <span className="font-normal" style={{ color: 'var(--corbel-muted-fg)' }}>
                        (optional)
                      </span>
                    </label>
                    <input
                      id="store-email"
                      type="email"
                      value={storeEmail}
                      aria-invalid={(storeTouched.email || storeSubmitted) && Boolean(storeErrors.email)}
                      onChange={(e) => {
                        setStoreEmail(e.target.value);
                        if (!storeTouched.email) setStoreTouched((p) => ({ ...p, email: true }));
                      }}
                      onBlur={() => setStoreTouched((p) => ({ ...p, email: true }))}
                      placeholder="billing@elitedevgarments.pk"
                      className="corbel-input"
                      style={
                        (storeTouched.email || storeSubmitted) && storeErrors.email
                          ? { borderColor: 'var(--corbel-danger)' }
                          : undefined
                      }
                    />
                    {(storeTouched.email || storeSubmitted) && storeErrors.email && (
                      <span className="text-[11px]" style={{ color: 'var(--corbel-danger)' }}>
                        {storeErrors.email}
                      </span>
                    )}
                  </div>

                  <div className="corbel-field flex flex-col gap-1.5 sm:col-span-2">
                    <label htmlFor="store-address" className="text-xs font-medium">
                      Outlet address{' '}
                      <span className="font-normal" style={{ color: 'var(--corbel-muted-fg)' }}>
                        (optional)
                      </span>
                    </label>
                    <textarea
                      id="store-address"
                      value={storeAddress}
                      onChange={(e) => setStoreAddress(e.target.value)}
                      placeholder="Shop #12, Liberty Market, Gulberg III, Lahore"
                      className="corbel-input"
                    />
                  </div>
                </div>
              </div>

              <div className="pt-1">
                <button
                  type="submit"
                  disabled={savingStore || (storeSubmitted && hasValidationErrors(storeErrors))}
                  className="corbel-btn-primary"
                >
                  {savingStore ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Saving...
                    </>
                  ) : (
                    <>
                      <Save className="h-4 w-4" />
                      Save outlet settings
                    </>
                  )}
                </button>
              </div>
            </form>
          </section>

          <aside className="corbel-pane flex flex-col gap-4 lg:col-span-5">
            <div>
              <h2 className="text-base font-semibold">Currency &amp; payments</h2>
              <p className="mt-0.5 text-xs" style={{ color: 'var(--corbel-muted-fg)' }}>
                Used across POS, bills, and reports.
              </p>
            </div>

            <div className="grid grid-cols-1 gap-3 text-xs sm:grid-cols-2">
              <div
                className="rounded-xl border p-3.5"
                style={{
                  borderColor: 'var(--corbel-border)',
                  backgroundColor: 'var(--corbel-muted)',
                }}
              >
                <span style={{ color: 'var(--corbel-muted-fg)' }}>Currency</span>
                <p className="mt-1 text-sm font-semibold tabular-nums">PKR (Rs)</p>
              </div>
              <div
                className="rounded-xl border p-3.5"
                style={{
                  borderColor: 'var(--corbel-border)',
                  backgroundColor: 'var(--corbel-muted)',
                }}
              >
                <span style={{ color: 'var(--corbel-muted-fg)' }}>Timezone</span>
                <p className="mt-1 text-sm font-semibold">Asia/Karachi (PKT)</p>
              </div>
            </div>

            <div
              className="rounded-xl border p-3.5"
              style={{
                borderColor: 'var(--corbel-border)',
                backgroundColor: 'var(--corbel-muted)',
              }}
            >
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold">Payment rails</span>
                <span style={{ color: 'var(--corbel-muted-fg)' }}>
                  {PAKISTAN_PAYMENT_METHODS.length} enabled
                </span>
              </div>
              <div className="mt-3 flex flex-wrap gap-1.5">
                {PAKISTAN_PAYMENT_METHODS.map((rail) => (
                  <span
                    key={rail}
                    className="rounded-md border px-2.5 py-1 text-xs font-medium"
                    style={{
                      borderColor: 'var(--corbel-border)',
                      backgroundColor: 'var(--corbel-card-elevated)',
                    }}
                  >
                    {rail}
                  </span>
                ))}
              </div>
            </div>

            {/* Receipt & Invoice Printer Preferences */}
            <div
              className="flex flex-col gap-3 rounded-xl border p-3.5"
              style={{
                borderColor: 'var(--corbel-border)',
                backgroundColor: 'var(--corbel-card-elevated)',
              }}
            >
              <div className="flex items-center gap-2">
                <Printer className="h-4 w-4" style={{ color: 'var(--corbel-muted-fg)' }} aria-hidden="true" />
                <div>
                  <h3 className="text-sm font-semibold">Receipt &amp; Invoice Printer</h3>
                  <p className="text-[11px]" style={{ color: 'var(--corbel-muted-fg)' }}>
                    Default paper size for POS bills and reprints.
                  </p>
                </div>
              </div>

              <div className="flex flex-col gap-1.5">
                {(
                  [
                    { id: 'thermal80', label: '80mm Thermal POS', hint: 'Standard counter receipt roll' },
                    { id: 'thermal58', label: '58mm Compact Thermal', hint: 'Narrow portable receipt roll' },
                    { id: 'a4', label: 'A4 Full Invoice', hint: 'Full page office printer invoice' },
                  ] as const
                ).map((opt) => {
                  const active = printPrefs.format === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => handleUpdatePrintPrefs({ format: opt.id })}
                      className="flex items-center justify-between rounded-xl border px-3 py-2 text-left transition-colors duration-150"
                      style={
                        active
                          ? {
                              borderColor: 'var(--corbel-primary)',
                              backgroundColor: 'var(--corbel-accent-soft)',
                            }
                          : {
                              borderColor: 'var(--corbel-border)',
                              backgroundColor: 'var(--corbel-card)',
                            }
                      }
                    >
                      <div>
                        <p className="text-xs font-semibold">{opt.label}</p>
                        <p className="text-[11px]" style={{ color: 'var(--corbel-muted-fg)' }}>
                          {opt.hint}
                        </p>
                      </div>
                      {active && <Check className="h-4 w-4 shrink-0" aria-hidden="true" />}
                    </button>
                  );
                })}
              </div>

              <label
                className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border px-3 py-2.5 text-xs"
                style={{
                  borderColor: 'var(--corbel-border)',
                  backgroundColor: 'var(--corbel-card)',
                }}
              >
                <div>
                  <span className="font-semibold">Direct / Silent Print</span>
                  <p className="text-[11px]" style={{ color: 'var(--corbel-muted-fg)' }}>
                    Send receipts straight to the default printer without extra prompts.
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={printPrefs.silentPrint}
                  onChange={(e) => handleUpdatePrintPrefs({ silentPrint: e.target.checked })}
                  className="h-4 w-4 shrink-0"
                />
              </label>
            </div>
          </aside>
        </div>
      )}

      {/* Tab 4: Team */}
      {activeTab === 'team' && (
        <section className="corbel-pane flex flex-col gap-3">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-base font-semibold">Staff</h2>
              <p className="mt-0.5 text-xs" style={{ color: 'var(--corbel-muted-fg)' }}>
                Users with access to this store.
              </p>
            </div>
            {teamLoading && <Loader2 className="h-4 w-4 animate-spin" />}
          </div>

          {teamError ? (
            <p className="py-4 text-sm" style={{ color: 'var(--corbel-danger)' }}>
              {teamError}
            </p>
          ) : team.length === 0 && !teamLoading ? (
            <p className="py-6 text-center text-sm" style={{ color: 'var(--corbel-muted-fg)' }}>
              No team records returned for this outlet.
            </p>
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
                      <th className="py-2 font-medium">Name</th>
                      <th className="py-2 font-medium">Email / Username</th>
                      <th className="py-2 font-medium">Role</th>
                    </tr>
                  </thead>
                  <tbody>
                    {teamPagination.pageItems.map((member, idx) => {
                      const fullName =
                        [member.firstname, member.lastname].filter(Boolean).join(' ').trim() ||
                        member.name ||
                        member.username ||
                        'Staff';
                      return (
                        <tr
                          key={member._id || member.id || idx}
                          className="border-b last:border-b-0 hover:bg-[var(--corbel-muted)]/50"
                          style={{ borderColor: 'var(--corbel-border)' }}
                        >
                          <td className="py-[var(--density-row-py)] font-medium">{fullName}</td>
                          <td
                            className="py-[var(--density-row-py)] text-xs"
                            style={{ color: 'var(--corbel-muted-fg)' }}
                          >
                            {member.email || member.username || '—'}
                          </td>
                          <td className="py-[var(--density-row-py)]">
                            <span
                              className="rounded-md px-2 py-0.5 text-xs font-medium capitalize"
                              style={{
                                backgroundColor: 'var(--corbel-muted)',
                                color: 'var(--corbel-fg)',
                              }}
                            >
                              {member.role || member.usertype || 'staff'}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div className="flex flex-col gap-2 md:hidden">
                {teamPagination.pageItems.map((member, idx) => {
                  const fullName =
                    [member.firstname, member.lastname].filter(Boolean).join(' ').trim() ||
                    member.name ||
                    member.username ||
                    'Staff';
                  return (
                    <div
                      key={member._id || member.id || `m-${idx}`}
                      data-list-item
                      className="flex items-center justify-between gap-2 rounded-xl border p-3"
                      style={{
                        borderColor: 'var(--corbel-border)',
                        backgroundColor: 'var(--corbel-card-elevated)',
                      }}
                    >
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium">{fullName}</p>
                        <p
                          className="truncate text-xs"
                          style={{ color: 'var(--corbel-muted-fg)' }}
                        >
                          {member.email || member.username || '—'}
                        </p>
                      </div>
                      <span
                        className="shrink-0 rounded-md px-2 py-0.5 text-xs font-medium capitalize"
                        style={{ backgroundColor: 'var(--corbel-muted)' }}
                      >
                        {member.role || member.usertype || 'staff'}
                      </span>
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
      )}
      <ConfirmDialog
        open={removeLogoConfirmOpen}
        title="Remove store logo?"
        description="Your store logo will be removed from receipts and replaced with the default mark."
        confirmLabel="Remove logo"
        cancelLabel="Cancel"
        variant="danger"
        onConfirm={() => {
          setRemoveLogoConfirmOpen(false);
          handleRemoveLogo();
        }}
        onCancel={() => setRemoveLogoConfirmOpen(false)}
      />
    </div>
  );
}
