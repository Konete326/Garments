import {
  Barcode,
  Bell,
  CheckCircle2,
  Grid3X3,
  Printer,
  ShieldCheck,
  ShoppingCart,
  Store,
  Wallet,
} from 'lucide-react';
import type { AppRoute } from '@/components/CorbelShell';

export interface ChangelogPageProps {
  onNavigate?: (route: AppRoute) => void;
  updateAvailable?: boolean;
  onCheckOrInstallUpdate?: () => void;
}

interface UpdateSection {
  id: string;
  version: string;
  date: string;
  headline: string;
  items: Array<{
    title: string;
    detail: string;
    icon: typeof ShoppingCart;
    route?: AppRoute;
    actionLabel?: string;
  }>;
}

export const UPDATES: readonly UpdateSection[] = [
  {
    id: 'v2-8',
    version: 'Latest Update',
    date: 'Today',
    headline: 'Admin-only bill delete, live thermal receipts, smart updates & full store data sync',
    items: [
      {
        title: 'Admin Password-Verified Bill Delete',
        detail:
          'Store Admins can remove mistaken bills safely using a two-step password check and confirmation, while cashier accounts cannot delete bills.',
        icon: ShieldCheck,
        route: 'orders',
        actionLabel: 'Open Orders',
      },
      {
        title: 'Thermal Receipt Preview & Default ELiteDev Logo',
        detail:
          'Receipts show your store logo or the default ELiteDev Garments logo cleanly, and the live receipt preview rolls out smoothly without flickering.',
        icon: Printer,
        route: 'pos',
        actionLabel: 'Open POS',
      },
      {
        title: 'Smart Header Update & PWA Install Slot',
        detail:
          'A single clean header button lets you install the app or switches automatically to Update App whenever a new release is ready.',
        icon: CheckCircle2,
      },
      {
        title: 'Multi-Tenant Data Import & Analytics Sync',
        detail:
          'Imported categories, products, orders, and Dashboard quantities sold stay accurately linked and visible across every report.',
        icon: Store,
      },
    ],
  },
  {
    id: 'v2-7',
    version: 'Previous Update',
    date: 'Recent',
    headline: 'Real-Time Print Preview, Smarter Data Import & Post-Update Summary',
    items: [
      {
        title: 'Live Receipt & Invoice Print Preview',
        detail:
          'Watch your thermal receipt roll out or your A4 invoice sheet glide through as it prints, with one-click Print Extra Copy and instant error retry.',
        icon: Printer,
        route: 'pos',
        actionLabel: 'Open POS',
      },
      {
        title: 'Safe In-Progress Cart Backup',
        detail:
          'Your current POS bill stays saved even if the app restarts for an update, so cashiers never lose an active sale.',
        icon: ShoppingCart,
      },
      {
        title: 'Smarter Store Data Import',
        detail:
          'Testing a database now previews record counts right away, skips duplicates safely, and shows live progress as categories, products, and sales transfer.',
        icon: ShieldCheck,
      },
      {
        title: 'Post-Update Summary Window',
        detail:
          'Right after an update finishes, a quick summary shows what changed while keeping your open page ready to continue.',
        icon: CheckCircle2,
      },
    ],
  },
  {
    id: 'v2-6',
    version: 'Previous Update',
    date: 'Recent',
    headline: 'Offline Auto-Sync & Smooth Update Experience',
    items: [
      {
        title: 'Offline Auto-Sync',
        detail:
          'Keep billing and updating stock even if Wi-Fi drops. Changes save safely on your device and sync automatically as soon as your connection returns.',
        icon: Bell,
      },
      {
        title: 'Smooth Update Experience',
        detail:
          'When a new update is ready, you get a clean 5-second countdown before restarting—never interrupting a bill in progress.',
        icon: CheckCircle2,
      },
    ],
  },
  {
    id: 'v2-5',
    version: 'Earlier Update',
    date: 'Recent',
    headline: 'Official ELiteDev Garments branding, Store Setup Wizard, and safer branch management',
    items: [
      {
        title: 'Official Brand Logo & Ocean Blue Theme',
        detail:
          'Added the official ELiteDev Garments logo across login, sidebar, and image placeholders, with Ocean Blue set as the default color style.',
        icon: Store,
        route: 'settings',
        actionLabel: 'Theme settings',
      },
      {
        title: 'Quick Store Setup Wizard',
        detail:
          'New shop admins get a 3-step setup guide for store name, logo, main branch address, and payment methods—with the option to skip or re-run anytime in Settings.',
        icon: CheckCircle2,
        route: 'settings',
        actionLabel: 'Open Settings',
      },
      {
        title: 'Safe Branch Delete & Data Transfer',
        detail:
          'Branches with products, sales, or customers cannot be deleted by mistake. Move all records cleanly to another branch first before removing an outlet.',
        icon: ShieldCheck,
      },
      {
        title: 'Payment Account Management',
        detail:
          'Add, edit, deactivate, or remove Cash, Bank Transfer, Easypaisa, JazzCash, and Raast accounts so only active accounts appear at POS Checkout.',
        icon: Wallet,
        route: 'pos',
        actionLabel: 'Open POS',
      },
      {
        title: 'Store Data Export & Safe Migration',
        detail:
          'Download a portable backup of any store and preview records before importing from another store or backup file—without changing or deleting the original data.',
        icon: ShieldCheck,
      },
    ],
  },
  {
    id: 'v2-4',
    version: 'Earlier Update',
    date: 'Recent',
    headline: 'Faster counter billing, direct receipt printing, and staff access controls',
    items: [
      {
        title: 'POS Checkout & Discounts',
        detail:
          'Apply discounts per garment or on the full bill in Rs or %. Checkout now opens in a clean payment window with cash change calculation and split payments.',
        icon: ShoppingCart,
        route: 'pos',
        actionLabel: 'Open POS',
      },
      {
        title: 'Receipt & Invoice Printing',
        detail:
          'Print receipts in 80mm Thermal, 58mm Compact Thermal, or A4 Full Invoice formats. Choose your default printer format in Settings and reprint any bill from Orders.',
        icon: Printer,
        route: 'settings',
        actionLabel: 'Printer settings',
      },
      {
        title: 'Barcode Scanner Support',
        detail:
          'Scan garment barcodes directly at the POS counter to add items to the bill right away, or scan into Garments & Stock to look up or add products faster.',
        icon: Barcode,
        route: 'items',
        actionLabel: 'View stock',
      },
      {
        title: 'Staff Permissions',
        detail:
          'Give each staff member access only to the pages they need. Admin settings and branch controls stay locked to store owners and admins.',
        icon: ShieldCheck,
      },
      {
        title: 'Pakistan Payment Methods',
        detail:
          'Record Cash, Bank Transfer, Easypaisa, JazzCash, and Raast payments with saved account details shown clearly on bills and reports.',
        icon: Wallet,
        route: 'reports',
        actionLabel: 'View reports',
      },
    ],
  },
  {
    id: 'v2-3',
    version: 'Earlier Update',
    date: 'Previous',
    headline: 'Garment size & color matrix, store branding, and live stock alerts',
    items: [
      {
        title: 'Garment Color & Size Matrix',
        detail:
          'Create all sizes and colors of a garment together in one table, with separate stock counts and barcodes for each piece.',
        icon: Grid3X3,
        route: 'items',
        actionLabel: 'Open stock',
      },
      {
        title: 'Live Stock Alerts on Every Page',
        detail:
          'Check low-stock and out-of-stock items anytime from the bell icon in the top bar, dismiss alerts one by one, or clear them all.',
        icon: Bell,
      },
      {
        title: 'Store Logo & Receipt Footer',
        detail:
          'Upload your store logo, update your shop address, and add a custom exchange or return note at the bottom of printed receipts.',
        icon: Store,
        route: 'settings',
        actionLabel: 'Edit profile',
      },
    ],
  },
];

export const LATEST_RELEASE: UpdateSection = UPDATES[0];

export function ChangelogPage({
  onNavigate,
  updateAvailable = false,
  onCheckOrInstallUpdate,
}: ChangelogPageProps) {
  return (
    <div className="flex flex-col gap-[var(--density-section-gap)]">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="text-lg font-semibold tracking-tight sm:text-xl">What&apos;s New</h1>
          <p className="mt-0.5 text-xs sm:text-sm" style={{ color: 'var(--corbel-muted-fg)' }}>
            Recent improvements made to help you run your garments shop faster.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {onCheckOrInstallUpdate && (
            <button
              type="button"
              onClick={onCheckOrInstallUpdate}
              className={
                updateAvailable
                  ? 'corbel-btn-primary h-8 min-h-0 px-3 text-xs'
                  : 'corbel-btn-secondary h-8 min-h-0 px-3 text-xs'
              }
            >
              {updateAvailable ? 'Install Update' : 'Check for Updates'}
            </button>
          )}
          <span
            className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium"
            style={{
              borderColor: 'var(--corbel-border)',
              backgroundColor: 'var(--corbel-card)',
              color: updateAvailable ? 'var(--corbel-warning)' : 'var(--corbel-success)',
            }}
          >
            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
            {updateAvailable ? 'Update ready' : 'Up to date'}
          </span>
        </div>
      </div>

      <div className="flex flex-col gap-4">
        {UPDATES.map((release) => (
          <section key={release.id} className="corbel-pane flex flex-col gap-4">
            <div
              className="flex flex-wrap items-center justify-between gap-2 border-b pb-3"
              style={{ borderColor: 'var(--corbel-border)' }}
            >
              <div>
                <div className="flex items-center gap-2">
                  <span
                    className="rounded-md px-2 py-0.5 text-[11px] font-semibold"
                    style={{
                      backgroundColor: 'var(--corbel-accent-soft)',
                      color: 'var(--corbel-fg)',
                    }}
                  >
                    {release.version}
                  </span>
                  <span className="text-xs" style={{ color: 'var(--corbel-muted-fg)' }}>
                    {release.date}
                  </span>
                </div>
                <h2 className="mt-1.5 text-base font-semibold">{release.headline}</h2>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {release.items.map((item) => {
                const Icon = item.icon;
                return (
                  <div
                    key={item.title}
                    className="flex items-start gap-3 rounded-xl border p-3.5"
                    style={{
                      borderColor: 'var(--corbel-border)',
                      backgroundColor: 'var(--corbel-card-elevated)',
                    }}
                  >
                    <span
                      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg"
                      style={{
                        backgroundColor: 'var(--corbel-muted)',
                        color: 'var(--corbel-fg)',
                      }}
                    >
                      <Icon className="h-4 w-4" aria-hidden="true" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h3 className="text-sm font-semibold">{item.title}</h3>
                        {item.route && item.actionLabel && onNavigate && (
                          <button
                            type="button"
                            onClick={() => onNavigate(item.route!)}
                            className="text-xs font-medium hover:underline"
                            style={{ color: 'var(--corbel-primary)' }}
                          >
                            {item.actionLabel}
                          </button>
                        )}
                      </div>
                      <p
                        className="mt-1 text-xs leading-relaxed"
                        style={{ color: 'var(--corbel-muted-fg)' }}
                      >
                        {item.detail}
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}

export default ChangelogPage;
