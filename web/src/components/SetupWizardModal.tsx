import { useEffect, useId, useRef, useState, type ChangeEvent } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Building2,
  Check,
  CreditCard,
  Loader2,
  Store,
  Upload,
  X,
} from 'lucide-react';
import {
  api,
  ApiError,
  PAKISTAN_PAYMENT_METHODS,
  uploadMediaImage,
  type AuthUser,
  type BranchItem,
} from '@/lib/api';
import {
  sanitizePakistanPhoneInput,
  validatePakistanPhone,
  validateRequiredText,
} from '@/lib/validation';
import { SafeImage } from '@/components/BrandPlaceholder';

const PAKISTAN_PROVINCES = [
  'Punjab',
  'Sindh',
  'Khyber Pakhtunkhwa',
  'Balochistan',
  'Islamabad Capital Territory',
  'Gilgit-Baltistan',
  'Azad Jammu & Kashmir',
] as const;

export interface SetupWizardModalProps {
  open: boolean;
  user: AuthUser;
  mainBranch: BranchItem | null;
  onClose: (reason: 'skipped' | 'completed') => void;
  onBranchUpdated?: () => void;
  onToast?: (title: string, description?: string, tone?: 'default' | 'success' | 'danger') => void;
}

export function getSetupDoneKey(user: AuthUser | null | undefined): string {
  const uid = String(user?._id || user?.id || user?.email || 'default');
  return `edg_setup_done_${uid}`;
}

export function SetupWizardModal({
  open,
  user,
  mainBranch,
  onClose,
  onBranchUpdated,
  onToast,
}: SetupWizardModalProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const pointerDownOnBackdrop = useRef(false);
  const logoInputRef = useRef<HTMLInputElement | null>(null);
  const titleId = useId();

  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [saving, setSaving] = useState(false);
  const [uploadingLogo, setUploadingLogo] = useState(false);

  // Step 1: Store & Brand
  const [storeName, setStoreName] = useState('ELiteDev Garments');
  const [brandLogo, setBrandLogo] = useState('');
  const [phone, setPhone] = useState('');
  const [receiptFooter, setReceiptFooter] = useState('');

  // Step 2: Main Branch
  const [branchName, setBranchName] = useState('Main Branch');
  const [province, setProvince] = useState<string>('Punjab');
  const [city, setCity] = useState('');
  const [address, setAddress] = useState('');

  // Step 3: Payment Tenders
  const [selectedTenders, setSelectedTenders] = useState<string[]>([
    'Cash',
    'Card',
    'Bank Transfer',
    'Easypaisa',
    'JazzCash',
  ]);

  // Seed initial values when opened
  useEffect(() => {
    if (!open) return;
    setStep(1);
    let storedBrand: Record<string, string> = {};
    try {
      const raw = window.localStorage.getItem('edg_brand_profile');
      if (raw) storedBrand = JSON.parse(raw) as Record<string, string>;
    } catch {
      storedBrand = {};
    }

    const defaults = user.profile_defaults || {};
    const initialStore =
      storedBrand.brandName ||
      mainBranch?.store_name ||
      mainBranch?.branch_name ||
      mainBranch?.name ||
      'ELiteDev Garments';

    setStoreName(initialStore);
    setBrandLogo(storedBrand.brandLogo || defaults.logo_url || '');
    setPhone(storedBrand.storePhone || mainBranch?.store_telephone || defaults.phone || '');
    setReceiptFooter(storedBrand.receiptFooter || defaults.receipt_footer || '');

    setBranchName(mainBranch?.branch_name || mainBranch?.store_name || mainBranch?.name || 'Main Branch');
    setCity(defaults.city || '');
    setAddress(storedBrand.storeAddress || mainBranch?.store_address || defaults.address || '');
  }, [open, user, mainBranch]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  const storeNameError = validateRequiredText(storeName, 'Store name', 2);
  const phoneError = validatePakistanPhone(phone, false);
  const branchNameError = validateRequiredText(branchName, 'Main branch name', 2);

  const handleLogoUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploadingLogo(true);
    try {
      const uploaded = await uploadMediaImage(file, 'garments/branding');
      setBrandLogo(uploaded.url);
      onToast?.('Logo uploaded', 'Preview updated.', 'success');
    } catch (err) {
      onToast?.(
        'Could not upload logo',
        err instanceof Error ? err.message : 'Choose an image under 3MB.',
        'danger'
      );
    } finally {
      setUploadingLogo(false);
    }
  };

  const toggleTender = (method: string) => {
    setSelectedTenders((prev) => {
      if (method === 'Cash') return prev.includes('Cash') ? prev : ['Cash', ...prev];
      return prev.includes(method) ? prev.filter((m) => m !== method) : [...prev, method];
    });
  };

  const handleSkip = () => {
    try {
      window.localStorage.setItem(getSetupDoneKey(user), 'skipped');
    } catch {
      // Ignore storage errors
    }
    onClose('skipped');
  };

  const handleNext = () => {
    if (step === 1) {
      if (storeNameError || phoneError) {
        onToast?.('Check store details', storeNameError || phoneError || undefined, 'danger');
        return;
      }
      setStep(2);
      return;
    }
    if (step === 2) {
      if (branchNameError) {
        onToast?.('Check branch name', branchNameError, 'danger');
        return;
      }
      setStep(3);
    }
  };

  const handleFinish = async () => {
    setSaving(true);
    try {
      const safeStoreName = storeName.trim() || 'ELiteDev Garments';
      const safeBranchName = branchName.trim() || 'Main Branch';
      const safePhone = phone.trim();
      const safeAddress = address.trim();
      const safeCity = city.trim();
      const safeFooter = receiptFooter.trim();

      // 1. Save brand profile locally + broadcast to sidebar & receipts
      const nextBrand = {
        brandName: safeStoreName,
        brandLogo: brandLogo.trim(),
        storeAddress: safeAddress,
        receiptFooter: safeFooter,
        storePhone: safePhone,
        storeEmail: user.email || '',
      };
      try {
        window.localStorage.setItem('edg_brand_profile', JSON.stringify(nextBrand));
        window.dispatchEvent(new CustomEvent('edg:brand-updated', { detail: nextBrand }));
      } catch {
        // Ignore storage errors
      }

      // 2. Save payment tenders locally + broadcast to POS
      try {
        const paymentEntries = PAKISTAN_PAYMENT_METHODS.map((method) => ({
          id: `setup-${method.toLowerCase().replace(/\s+/g, '-')}`,
          method,
          label: method,
          isActive: selectedTenders.includes(method),
        }));
        window.localStorage.setItem('edg_payment_accounts', JSON.stringify(paymentEntries));
        window.dispatchEvent(new CustomEvent('edg:payment-accounts-updated', { detail: paymentEntries }));
      } catch {
        // Ignore storage errors
      }

      // 3. Persist store/branch settings on backend
      if (mainBranch?._id) {
        await api
          .post('/branches/editBranch', {
            _id: mainBranch._id,
            branch_id: mainBranch._id,
            branch_name: safeBranchName,
            store_name: safeStoreName,
            store_telephone: safePhone || '+92 300 0000000',
            store_email: mainBranch.store_email || user.email || 'billing@elitedevgarments.pk',
            store_address: safeAddress || safeCity || 'Pakistan',
            city: safeCity,
            state: province,
            country: 'Pakistan',
          })
          .catch(() => null);
      }

      await api.put('/settings/general', {
        store_name: safeStoreName,
        store_telephone: safePhone || '+92 300 0000000',
        store_address: safeAddress || safeCity || 'Pakistan',
        printing_address: safeFooter || safeAddress || safeStoreName,
        store_email: mainBranch?.store_email || user.email || 'billing@elitedevgarments.pk',
        city: safeCity,
        setting_state: province,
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

      try {
        window.localStorage.setItem(getSetupDoneKey(user), 'done');
      } catch {
        // Ignore storage errors
      }

      onBranchUpdated?.();
      onToast?.('Store setup complete', 'Your shop profile, branch, and payment methods are ready.', 'success');
      onClose('completed');
    } catch (err) {
      onToast?.(
        'Could not save setup',
        err instanceof ApiError ? err.message : 'You can update these anytime in Settings.',
        'danger'
      );
    } finally {
      setSaving(false);
    }
  };

  const steps = [
    { id: 1 as const, label: 'Store & Logo', icon: Store },
    { id: 2 as const, label: 'Main Branch', icon: Building2 },
    { id: 3 as const, label: 'Payments', icon: CreditCard },
  ];

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        handleSkip();
      }}
      onPointerDown={(e) => {
        pointerDownOnBackdrop.current = e.target === dialogRef.current;
      }}
      onClick={(e) => {
        if (pointerDownOnBackdrop.current && e.target === dialogRef.current) {
          handleSkip();
        }
        pointerDownOnBackdrop.current = false;
      }}
      className="max-w-xl"
    >
      <div className="flex flex-col">
        {/* Header */}
        <div
          className="flex items-start justify-between gap-3 border-b px-5 py-4"
          style={{ borderColor: 'var(--corbel-border)' }}
        >
          <div>
            <h2 id={titleId} className="text-base font-semibold tracking-tight">
              Set up your shop
            </h2>
            <p className="mt-0.5 text-xs" style={{ color: 'var(--corbel-muted-fg)' }}>
              Quick 3-step setup for receipts, your main branch, and payment methods.
            </p>
          </div>
          <button
            type="button"
            onClick={handleSkip}
            aria-label="Close setup wizard"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg transition-colors duration-150 hover:bg-[var(--corbel-muted)]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Stepper */}
        <div
          className="grid grid-cols-3 gap-2 border-b px-5 py-2.5"
          style={{
            borderColor: 'var(--corbel-border)',
            backgroundColor: 'var(--corbel-muted)',
          }}
        >
          {steps.map((s) => {
            const Icon = s.icon;
            const active = step === s.id;
            const done = step > s.id;
            return (
              <div
                key={s.id}
                className="flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium"
                style={
                  active
                    ? {
                        backgroundColor: 'var(--corbel-card-elevated)',
                        color: 'var(--corbel-fg)',
                        border: '1px solid var(--corbel-border)',
                      }
                    : {
                        color: done ? 'var(--corbel-success)' : 'var(--corbel-muted-fg)',
                      }
                }
              >
                {done ? (
                  <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                ) : (
                  <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                )}
                <span className="truncate">{s.label}</span>
              </div>
            );
          })}
        </div>

        {/* Body */}
        <div className="flex flex-col gap-4 p-5">
          {step === 1 && (
            <>
              <div className="corbel-field flex flex-col gap-1.5">
                <label htmlFor="wiz-store-name" className="text-xs font-medium">
                  Store / Brand name <span style={{ color: 'var(--corbel-danger)' }}>*</span>
                </label>
                <input
                  id="wiz-store-name"
                  type="text"
                  value={storeName}
                  onChange={(e) => setStoreName(e.target.value)}
                  placeholder="ELiteDev Garments"
                  className="corbel-input"
                />
                {storeNameError && (
                  <span className="text-[11px]" style={{ color: 'var(--corbel-danger)' }}>
                    {storeNameError}
                  </span>
                )}
              </div>

              <div
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border p-3"
                style={{
                  borderColor: 'var(--corbel-border)',
                  backgroundColor: 'var(--corbel-muted)',
                }}
              >
                <div className="flex items-center gap-3">
                  <SafeImage
                    src={brandLogo}
                    alt={storeName}
                    fallbackVariant="logo"
                    className="h-12 w-12 shrink-0 rounded-xl border"
                  />
                  <div>
                    <p className="text-xs font-semibold">
                      Store logo{' '}
                      <span className="font-normal" style={{ color: 'var(--corbel-muted-fg)' }}>
                        (optional)
                      </span>
                    </p>
                    <p className="text-[11px]" style={{ color: 'var(--corbel-muted-fg)' }}>
                      Shown on printed bills &amp; invoices.
                    </p>
                  </div>
                </div>
                <div>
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
                    className="corbel-btn-secondary h-8 min-h-0 px-3 text-xs"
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
                </div>
              </div>

              <div className="corbel-field flex flex-col gap-1.5">
                <label htmlFor="wiz-phone" className="text-xs font-medium">
                  Phone (+92){' '}
                  <span className="font-normal" style={{ color: 'var(--corbel-muted-fg)' }}>
                    (optional)
                  </span>
                </label>
                <input
                  id="wiz-phone"
                  type="tel"
                  value={phone}
                  onChange={(e) => setPhone(sanitizePakistanPhoneInput(e.target.value))}
                  placeholder="0300-1234567 or +92 300 1234567"
                  className="corbel-input tabular-nums"
                />
                {phoneError && (
                  <span className="text-[11px]" style={{ color: 'var(--corbel-danger)' }}>
                    {phoneError}
                  </span>
                )}
              </div>

              <div className="corbel-field flex flex-col gap-1.5">
                <label htmlFor="wiz-footer" className="text-xs font-medium">
                  Receipt footer note{' '}
                  <span className="font-normal" style={{ color: 'var(--corbel-muted-fg)' }}>
                    (optional)
                  </span>
                </label>
                <textarea
                  id="wiz-footer"
                  value={receiptFooter}
                  onChange={(e) => setReceiptFooter(e.target.value)}
                  placeholder="Thank you for shopping! Exchange within 7 days with original receipt."
                  className="corbel-input"
                />
              </div>
            </>
          )}

          {step === 2 && (
            <>
              <div className="corbel-field flex flex-col gap-1.5">
                <label htmlFor="wiz-branch-name" className="text-xs font-medium">
                  Main branch name <span style={{ color: 'var(--corbel-danger)' }}>*</span>
                </label>
                <input
                  id="wiz-branch-name"
                  type="text"
                  value={branchName}
                  onChange={(e) => setBranchName(e.target.value)}
                  placeholder="Main Branch"
                  className="corbel-input"
                />
                {branchNameError && (
                  <span className="text-[11px]" style={{ color: 'var(--corbel-danger)' }}>
                    {branchNameError}
                  </span>
                )}
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="corbel-field flex flex-col gap-1.5">
                  <label htmlFor="wiz-province" className="text-xs font-medium">
                    Province / Territory
                  </label>
                  <select
                    id="wiz-province"
                    value={province}
                    onChange={(e) => setProvince(e.target.value)}
                    className="corbel-input"
                  >
                    {PAKISTAN_PROVINCES.map((prov) => (
                      <option key={prov} value={prov}>
                        {prov}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="corbel-field flex flex-col gap-1.5">
                  <label htmlFor="wiz-city" className="text-xs font-medium">
                    City{' '}
                    <span className="font-normal" style={{ color: 'var(--corbel-muted-fg)' }}>
                      (optional)
                    </span>
                  </label>
                  <input
                    id="wiz-city"
                    type="text"
                    value={city}
                    onChange={(e) => setCity(e.target.value)}
                    placeholder="Lahore"
                    className="corbel-input"
                  />
                </div>
              </div>

              <div className="corbel-field flex flex-col gap-1.5">
                <label htmlFor="wiz-address" className="text-xs font-medium">
                  Street address{' '}
                  <span className="font-normal" style={{ color: 'var(--corbel-muted-fg)' }}>
                    (optional)
                  </span>
                </label>
                <textarea
                  id="wiz-address"
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  placeholder="Shop #12, Liberty Market, Gulberg III, Lahore"
                  className="corbel-input"
                />
              </div>
            </>
          )}

          {step === 3 && (
            <div className="flex flex-col gap-3">
              <p className="text-xs" style={{ color: 'var(--corbel-muted-fg)' }}>
                Pick which payment methods to show at the POS checkout counter. You can add bank
                account details anytime in Outlets &amp; Admin.
              </p>

              <div className="grid grid-cols-2 gap-2.5">
                {PAKISTAN_PAYMENT_METHODS.map((method) => {
                  const active = selectedTenders.includes(method);
                  const isCash = method === 'Cash';
                  return (
                    <button
                      key={method}
                      type="button"
                      disabled={isCash}
                      aria-pressed={active}
                      onClick={() => toggleTender(method)}
                      className="flex min-h-[44px] items-center justify-between rounded-xl border px-3.5 py-2 text-left text-sm font-medium transition-colors duration-150"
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
                      <span>{method}</span>
                      {active && <Check className="h-4 w-4 shrink-0" aria-hidden="true" />}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div
          className="flex flex-wrap items-center justify-between gap-2 border-t px-5 py-3.5"
          style={{ borderColor: 'var(--corbel-border)' }}
        >
          <button
            type="button"
            onClick={handleSkip}
            className="text-xs font-medium hover:underline"
            style={{ color: 'var(--corbel-muted-fg)' }}
          >
            Skip for now
          </button>

          <div className="flex items-center gap-2">
            {step > 1 && (
              <button
                type="button"
                onClick={() => setStep((s) => (s === 3 ? 2 : 1))}
                className="corbel-btn-secondary h-9 min-h-0 px-3 text-xs"
              >
                <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                Back
              </button>
            )}

            {step < 3 ? (
              <button
                type="button"
                onClick={handleNext}
                className="corbel-btn-primary h-9 min-h-0 px-4 text-xs"
              >
                Next
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            ) : (
              <button
                type="button"
                disabled={saving}
                onClick={handleFinish}
                className="corbel-btn-primary h-9 min-h-0 px-4 text-xs"
              >
                {saving ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    Saving...
                  </>
                ) : (
                  <>
                    <Check className="h-3.5 w-3.5" aria-hidden="true" />
                    Finish Setup
                  </>
                )}
              </button>
            )}
          </div>
        </div>
      </div>
    </dialog>
  );
}
