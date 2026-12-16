# UI Upgrade Checklist

Design & engineering checklist for the Fitness360 (Gymkhana) UI upgrade.
Follows `.agents/design.md`, `.agents/rules/project-rules.md`, and `.agents/skills/unslop/SKILL.md`.
Standards: sentence case plain English, PKR / Rs currency, `+92` phone formatting, `Asia/Karachi` (PKT), 5-row desktop pagination with stacked `< md` mobile cards, `320px+` responsiveness, and zero Playwright tests.

---

## Phase 1: Audit, Route Inventory & Architecture

- [x] Inventory every `page.tsx` route in `src/app/` via `Get-ChildItem -Path src\app -Recurse -Filter "page.tsx"` (62 routes total)
- [x] Audit UX bugs and define shared visual primitives across dashboard, portal, auth, and admin surfaces
- [x] Define Warm Light (`:root`), Deep Dark (`.dark`), 8 Sidebar & Header presets, 14 accent swatches, and Compact density tokens

### UX Bugs & Shared Primitives Backlog

#### Shared Primitives & Brand System
- `Theme & Colors Modal` (`src/components/theme/theme-colors-modal.tsx`)
- `Setup Wizard Theme Step` (`src/components/dashboard/OnboardingWizard.tsx`)
- `EliteLogo`
- `FluidType Intro Splash`
- `KpiCard3D`
- `WelcomeHeroCard`
- `DotMatrixMetricCard`
- `NotchedCoverCard`
- `ServiceActionCard`
- `SmartDataTable` (5-row pagination + `< md` mobile card view + `transition: none` rows)
- `FilterToolbar`
- `MemberQrPassCard`
- `ValidatedField` (`:user-invalid` + `:has(:user-invalid)`)

#### Critical UX & Functional Fixes
- `Tabs` collision fix (prevent overlapping / colliding tab triggers and panels across mobile and desktop)
- Payments `"Paid"` vs `"Needs Payment"` status clarity fix
- Remove fake WhatsApp Quick Connect / QR placeholder UI
- Fix Gym Logo upload flow (Cloudinary upload + immediate sidebar/header refresh)

---

## Phase 2: Theme System & Shared Primitives

- [x] **Warm Light & Deep Dark Token System** (`src/app/globals.css`)
  - Warm Light (`:root`) alabaster canvas, elevated warm cards, structural warm borders, forest green primary (`145 63% 29%`), `color-scheme: light dark`, `@media (forced-colors: active)`, `field-sizing: content`, `:user-invalid`, `transition: none` on `tbody tr`, and `@media (prefers-reduced-motion: reduce)`
  - Deep Dark (`.dark`) pure deep neutral surfaces (`240 6% 6.5%` / `240 5% 10.5%`)
  - 8 Sidebar & Header presets via `html[data-sidebar-preset="..."]`: `default`, `dark`, `dark-green`, `blue`, `green`, `red`, `purple`, `amber`
  - Compact spacing via `html[data-density="compact"]`
- [x] **Upgraded ThemeContext** (`src/contexts/theme-context.tsx`)
  - Exports `ACCENT_PRESETS` (14 swatches: cyan, coral, pink, teal, emerald, blue, amber, orange, periwinkle, indigo, violet, red, forest, purple), `SIDEBAR_PRESETS`, `ThemeProvider`, and `useTheme()` (preserving `{ theme, toggleTheme }`)
  - Persists preferences in `localStorage` (`elite_theme_prefs_v1` + `theme`), supports View Transitions API
- [x] **Theme & Colors Modal** (`src/components/theme/theme-colors-modal.tsx`)
  - Palette header + `"Auto-Saved"` badge + `"Reset to default"` action
  - Light (Warm) vs Dark (Deep) mode cards, 8 Sidebar & Header pills, 14 accent swatches, Normal vs Compact spacing cards
- [x] **Header Integration** (`src/components/site-header.tsx`)
  - Mounts `<ThemeColorsModal />` and adds Palette trigger next to Light/Dark toggle
- [x] **Setup Wizard Theme Step** (`src/components/dashboard/OnboardingWizard.tsx`)
  - Optional `"Theme & Look"` step for Warm Light vs Deep Dark, Sidebar & Header style, and Main Color
- [x] `EliteLogo` and `FluidType Intro Splash` (`src/components/brand/elite-logo.tsx`, `fluid-type.tsx`, `app-intro-splash.tsx`, `src/app/icon.svg`, `src/app/providers.tsx`)
- [x] `KpiCard3D`, `WelcomeHeroCard`, `DotMatrixMetricCard`, `NotchedCoverCard`, `ServiceActionCard` (`src/components/ui/kpi-card-3d.tsx`, `specialty-cards.tsx`, `src/components/dashboard/stat-card.tsx`)
- [x] `SmartDataTable`, `FilterToolbar`, `MemberQrPassCard`, `ValidatedField` (`smart-data-table.tsx`, `filter-toolbar.tsx`, `member-qr-pass-card.tsx`, `validated-field.tsx`, `AttendanceHeatmap.tsx`)
- [x] `Tabs` collision fix (`src/components/ui/tabs.tsx`)
- [x] Payments `"Paid"` vs `"Needs Payment"` fix (`src/app/dashboard/payments/page.tsx`)
- [x] Remove fake WhatsApp Quick Connect / QR (`src/app/dashboard/bills/whatsapp/page.tsx`, `whatsapp/page.tsx`, `wa-history/page.tsx`)
- [x] Fix Gym Logo upload (`src/components/settings/UnifiedProfileGymForm.tsx`, `src/app/api/gym/logo/route.ts`, `gym/profile/route.ts`, `profile/route.ts`)

---

## Phase 3: Route Sweep (62 Routes)

### 1. Core Dashboard (5 routes)
- [x] `/dashboard` (`src/app/dashboard/page.tsx` + `src/components/dashboard/dashboard-overview-top.tsx`)
- [x] `/dashboard/workspace` (`src/app/dashboard/workspace/page.tsx`)
- [x] `/dashboard/tasks` (`src/app/dashboard/tasks/page.tsx`)
- [x] `/dashboard/changelog` (`src/app/dashboard/changelog/page.tsx`)
- [x] `/dashboard/marketplace` (`src/app/dashboard/marketplace/page.tsx`)

### 2. Members (9 routes)
- [x] `/dashboard/members` (`src/app/dashboard/members/page.tsx`)
- [x] `/dashboard/members/new` (`src/app/dashboard/members/new/page.tsx`)
- [x] `/dashboard/members/[id]` (`src/app/dashboard/members/[id]/page.tsx`)
- [x] `/dashboard/members/[id]/add-payment` (`src/app/dashboard/members/[id]/add-payment/page.tsx`)
- [x] `/dashboard/members/[id]/renew` (`src/app/dashboard/members/[id]/renew/page.tsx`)
- [x] `/dashboard/leads` (`src/app/dashboard/leads/page.tsx`)
- [x] `/dashboard/classes` (`src/app/dashboard/classes/page.tsx`)
- [x] `/dashboard/workouts` (`src/app/dashboard/workouts/page.tsx`)
- [x] `/dashboard/challenges` (`src/app/dashboard/challenges/page.tsx`)

### 3. Payments / Finances / Bills (10 routes)
- [x] `/dashboard/payments` (`src/app/dashboard/payments/page.tsx`)
- [x] `/dashboard/payments/future-membership-stack-cleanup` (`src/app/dashboard/payments/future-membership-stack-cleanup/page.tsx`)
- [x] `/dashboard/finances` (`src/app/dashboard/finances/page.tsx`)
- [x] `/dashboard/overdue` (`src/app/dashboard/overdue/page.tsx`)
- [x] `/dashboard/renewals` (`src/app/dashboard/renewals/page.tsx`)
- [x] `/dashboard/bills` (`src/app/dashboard/bills/page.tsx`)
- [x] `/dashboard/bills/generate` (`src/app/dashboard/bills/generate/page.tsx`)
- [x] `/dashboard/bills/[id]` (`src/app/dashboard/bills/[id]/page.tsx`)
- [x] `/dashboard/bills/[id]/print` (`src/app/dashboard/bills/[id]/print/page.tsx`)
- [x] `/dashboard/bills/whatsapp` (`src/app/dashboard/bills/whatsapp/page.tsx`)

### 4. Attendance / QR (1 route)
- [x] `/dashboard/attendance` (`src/app/dashboard/attendance/page.tsx`)

### 5. WhatsApp / Messaging / Engage (5 routes)
- [x] `/dashboard/whatsapp` (`src/app/dashboard/whatsapp/page.tsx`)
- [x] `/dashboard/wa-history` (`src/app/dashboard/wa-history/page.tsx`)
- [x] `/dashboard/messages` (`src/app/dashboard/messages/page.tsx`)
- [x] `/dashboard/campaigns` (`src/app/dashboard/campaigns/page.tsx`)
- [x] `/dashboard/reminders` (`src/app/dashboard/reminders/page.tsx`)

### 6. POS / Supplements (3 routes)
- [x] `/dashboard/pos` (`src/app/dashboard/pos/page.tsx`)
- [x] `/dashboard/supplements` (`src/app/dashboard/supplements/page.tsx`)
- [x] `/dashboard/supplements/invoices/[id]/print` (`src/app/dashboard/supplements/invoices/[id]/print/page.tsx`)

### 7. Staff / Trainers / Analytics (3 routes)
- [x] `/dashboard/employees` (`src/app/dashboard/employees/page.tsx`)
- [x] `/dashboard/trainers` (`src/app/dashboard/trainers/page.tsx`)
- [x] `/dashboard/analytics` (`src/app/dashboard/analytics/page.tsx`)

### 8. Settings & Profile (12 routes)
- [x] `/dashboard/profile` (`src/app/dashboard/profile/page.tsx`)
- [x] `/dashboard/settings` (`src/app/dashboard/settings/page.tsx`)
- [x] `/dashboard/settings/gym` (`src/app/dashboard/settings/gym/page.tsx`)
- [x] `/dashboard/settings/plans` (`src/app/dashboard/settings/plans/page.tsx`)
- [x] `/dashboard/settings/users` (`src/app/dashboard/settings/users/page.tsx`)
- [x] `/dashboard/settings/notifications` (`src/app/dashboard/settings/notifications/page.tsx`)
- [x] `/dashboard/settings/session` (`src/app/dashboard/settings/session/page.tsx`)
- [x] `/dashboard/settings/ai` (`src/app/dashboard/settings/ai/page.tsx`)
- [x] `/dashboard/settings/logs` (`src/app/dashboard/settings/logs/page.tsx`)
- [x] `/settings/account` (`src/app/settings/account/page.tsx`)
- [x] `/settings/billing` (`src/app/settings/billing/page.tsx`)
- [x] `/settings/notifications` (`src/app/settings/notifications/page.tsx`)

### 9. Auth / Public / Booking (9 routes)
- [x] `/` (`src/app/page.tsx`)
- [x] `/login` (`src/app/login/page.tsx`)
- [x] `/signup` (`src/app/signup/page.tsx`)
- [x] `/forgot-password` (`src/app/forgot-password/page.tsx`)
- [x] `/reset-password` (`src/app/reset-password/page.tsx`)
- [x] `/privacy` (`src/app/privacy/page.tsx`)
- [x] `/terms` (`src/app/terms/page.tsx`)
- [x] `/book/[slug]` (`src/app/book/[slug]/page.tsx`)
- [x] `/widget/book/[slug]` (`src/app/widget/book/[slug]/page.tsx`)

### 10. Member Portal (4 routes)
- [x] `/member` (`src/app/member/page.tsx`)
- [x] `/member/classes` (`src/app/member/classes/page.tsx`)
- [x] `/member/pay` (`src/app/member/pay/page.tsx`)
- [x] `/member/supplements` (`src/app/member/supplements/page.tsx`)

### 11. Super Admin (1 route)
- [x] `/super-admin` (`src/app/super-admin/page.tsx`)
