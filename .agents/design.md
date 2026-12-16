# Portable UI/UX & Design System Standard

Production-tested design, layout, theming, accessibility, motion, and front-desk UX architecture extracted from **Gymkhana (Elite Fitness)**. Drop this file into `.agents/design.md` of any Next.js / React / Tailwind CSS v4 project to apply the exact same visual discipline, component contracts, and zero-overlap guarantees.

---

## 1. Purpose & Portability

Use this document as the single source of truth when building or auditing any SaaS admin dashboard, operational POS/ERP workspace, or marketing + auth entry flow:

- **Token-driven styling**: Zero hardcoded light/dark colors (`bg-blue-500`, raw `#hex` backgrounds, or fixed white/black surfaces). Every surface, text, border, badge, chart, and focus ring resolves through CSS custom properties.
- **Zero-clipping responsive contract**: Every screen works cleanly from `320px` mobile up to `1440px+` desktop with zero horizontal page overflow, zero clipped labels, and zero double nested scrollbars.
- **Portability rule**: Keep project-specific brand names, currencies, and routes configurable (e.g., `site-config`, regional locale helpers), while keeping the token structure, shell layout, pagination, filters, confirmation dialogs, and motion contracts identical across projects.

---

## 2. Theme, Color & Density Architecture

Reference implementation: [globals.css](file:///d:/project/gymkhana/src/app/globals.css), [theme-context.tsx](file:///d:/project/gymkhana/src/contexts/theme-context.tsx), [theme-colors-modal.tsx](file:///d:/project/gymkhana/src/components/theme/theme-colors-modal.tsx).

### 2.1 Warm Light & Deep Dark Foundation Tokens

Avoid harsh blue-white glare in light mode and muddy grey washouts in dark mode. Define HSL channel tokens on `:root` (Warm Light) and `.dark` (Deep Dark):

| Token | Warm Light (`:root`) | Deep Dark (`.dark`) | Role |
|---|---|---|---|
| `--background` | `40 20% 97.5%` | `240 6% 7.5%` | Main workspace canvas |
| `--foreground` | `24 10% 10%` | `0 0% 98%` | Primary readable text |
| `--card` / `--popover` | `40 25% 99.5%` | `240 5% 11.5%` / `240 5% 11%` | Elevated card & menu surfaces |
| `--secondary` / `--muted` / `--accent` | `38 16% 93.5%` | `240 5% 14%` | Subtle fills, segmented tracks |
| `--muted-foreground` | `25 8% 38%` | `240 5% 65%` | Secondary labels & metadata |
| `--border` / `--input` | `36 13% 87%` | `240 5% 17.5%` / `240 5% 18%` | Crisp `1px` structural hairlines |
| `--destructive` | `0 72% 48%` | `0 65% 42%` | Errors & destructive actions |

- **Semantic status colors**: Always ensure status badges (`Active`, `Paid`, `Due soon`, `Overdue`, `Cancelled`) use dark-mode-safe translucent fills + high-contrast text (never bright saturated light-mode greens/yellows clashing against dark cards or blue/navy themes).
- **Color scheme & Forced Colors**:
  - Declare `<meta name="color-scheme" content="light dark">` and CSS `color-scheme: light dark` on `:root` (`color-scheme: dark` on `.dark`).
  - Provide `@media (forced-colors: active)` fallbacks (`Canvas`, `CanvasText`, `ButtonFace`, `ButtonText`, `Field`, `FieldText`, `Mark`, `Highlight`).

### 2.2 Single Curated Palette System (No Conflicting Accent Pickers)

Never split sidebar theme and main accent color into two unrelated pickers that produce mismatched contrast. Drive **sidebar, header (`[data-site-header]`), `--primary`, `--ring`, and subtle `--main-gradient`** from ONE curated `THEME_PALETTES` array applied via `html[data-sidebar-preset="..."]` + `html.dark[data-sidebar-preset="..."]`:

1. `cyan` (**Elite Cyan**): Warm stone / deep charcoal chrome paired with crisp cyan accent (`196 88% 31%` light, `193 90% 48%` dark).
2. `navy` (**Navy**): Cool slate-navy sidebar/header (`222 42% 91%` light, `222 52% 10%` dark) with accessible royal/sky accent.
3. `pine` (**Pine**): Deep forest-pine surfaces (`152 26% 90%` light, `152 38% 8.5%` dark) with balanced emerald accent.
4. `graphite` (**Warm Graphite**): Neutral warm stone/graphite surfaces (`32 14% 91%` light, `24 7% 9.5%` dark).

### 2.3 Sidebar & Header Contrast Isolation (Critical)

Whenever a user switches Light <-> Dark or picks Navy/Pine/Graphite, **both** `[data-sidebar="sidebar"]` and `[data-site-header]` must remap semantic tokens locally so child text, muted labels, borders, hover states, and native `<select>` options stay legible:

```css
[data-sidebar="sidebar"],
[data-site-header] {
  --foreground: var(--sidebar-foreground);
  --muted: var(--sidebar-accent);
  --muted-foreground: var(--sidebar-muted-foreground);
  --accent: var(--sidebar-accent);
  --accent-foreground: var(--sidebar-accent-foreground);
  --border: var(--sidebar-border);
  --ring: var(--sidebar-ring);
}

[data-site-header] {
  background-color: hsl(var(--sidebar-background) / 0.96);
  color: hsl(var(--sidebar-foreground));
  border-color: hsl(var(--sidebar-border));
}

.main-panel-surface {
  background-color: hsl(var(--background));
  background-image: var(--main-gradient);
}
```

### 2.4 Theme Modal, Density Toggle & Persistence

- **ThemeColorsModal**: Include `Mode` (`Light` / `Dark`), `Palette` (`cyan` / `navy` / `pine` / `graphite`), `Spacing` (`Normal` / `Compact`), live `Auto-Saved` badge, and `Reset` button.
- **Density tokens**: `html[data-density="compact"]` tightens `--density-card-pad` (`1.5rem -> 1rem`), `--density-section-gap` (`1.5rem -> 1rem`), `--density-row-py` (`0.75rem -> 0.45rem`), `--density-control-h` (`2.5rem -> 2.125rem`), sidebar menu items, and table cell padding.
- **Zero-flash transitions**: Use View Transitions API (`::view-transition-old(root)` / `::view-transition-new(root)` with `animation: none; mix-blend-mode: normal`) when switching modes while respecting `prefers-reduced-motion`.
- **Legacy migration & onboarding**: Persist in `localStorage` (`elite_theme_prefs_v1`), map old preset keys gracefully (`LEGACY_PALETTE_MAP`), and expose Light/Dark + palette selection inside initial workspace onboarding ([OnboardingWizard.tsx](file:///d:/project/gymkhana/src/components/dashboard/OnboardingWizard.tsx)).

---

## 3. App Shell: Sidebar, Header (Navbar), Main Canvas & Bottom Nav

Reference implementation: [dashboard-shell.tsx](file:///d:/project/gymkhana/src/components/dashboard/dashboard-shell.tsx), [app-sidebar.tsx](file:///d:/project/gymkhana/src/components/app-sidebar.tsx), [site-header.tsx](file:///d:/project/gymkhana/src/components/site-header.tsx), [mobile-bottom-nav.tsx](file:///d:/project/gymkhana/src/components/dashboard/mobile-bottom-nav.tsx).

### 3.1 Single Scroll Area & Fluid Viewport Budget

- Lock outer shell to `h-svh overflow-hidden` so navigation stays anchored without page-level horizontal scroll.
- Keep **one primary scrollable region**:
  ```tsx
  <SidebarInset className="main-panel-surface flex h-svh w-full min-w-0 flex-col overflow-hidden border-l border-border">
    <SiteHeader ... />
    <div className="@container/main flex w-full min-w-0 flex-1 flex-col gap-4 overflow-y-auto overflow-x-clip p-3 pb-[calc(4.25rem+env(safe-area-inset-bottom))] sm:p-4 md:p-6 md:pb-6">
      {children}
    </div>
    <MobileBottomNav />
  </SidebarInset>
  ```
- **Intrinsic sizing rule**: Use flex/grid intrinsic sizing with `min-h-0` and `min-w-0` inside split layouts (e.g., POS catalog + cart) so short content never creates dead vertical scrollbars, while long lists stay scrollable without clipping or fixed viewport hacks.
- **Fluid full-width workspace**: Never box operational tables or dashboards inside `max-w-7xl`; fill available width cleanly.

### 3.2 Desktop Sidebar & Navigation Clarity

- Expanded width `--sidebar-width: 15rem`, collapsed icon rail `--sidebar-width-icon: 3rem` (`collapsible="icon"`), state saved in `localStorage`.
- **Core Navigation stays permanently visible**: Never hide primary daily workflows (`Dashboard`, `Members`, `Fees`, `Attendance`, `POS`, `Finances`) inside a collapsible accordion. Group infrequent operational pages under a clean collapsible **More** section.
- **No noisy badge clutter**: Keep sidebar labels clean without redundant unread counters or competing double numbers.
- **Strict RBAC & Demo visibility**: Hide routes and actions that the current role or read-only demo session cannot access—never show locked links that bounce into 403/restricted screens.
- **Deterministic Radix IDs**: Provide stable deterministic `id` / `aria-controls` / `aria-labelledby` pairings on Radix `Collapsible` and `DropdownMenu` triggers/content so SSR and CSR never log hydration attribute mismatches. Also avoid unnecessary conditional `<Suspense>` wrappers that change initial server vs client trees.

### 3.3 Site Header (Top Navbar)

- Clean single-row bar with clear spacing so controls never touch or merge visually:
  - Sidebar toggle trigger + workspace/tenant switcher (`GymSelector` wide enough that names do not prematurely clip into `...` on normal desktop widths)
  - Right utilities: Quick Theme Toggle, `ThemeColorsModal` trigger, Global Undo (staff only), PWA Install dialog/trigger (when installable), and Account / Sign-out overflow menu.
- **No duplicate `+` buttons**: Never stack duplicate `+` quick-create buttons across both the navbar and page header.
- **Settings redundancy rule**: Avoid duplicating links inside horizontal settings sub-navs when those exact destinations already live directly in the sidebar.

### 3.4 Mobile Drawer & Fixed Bottom Navigation (`< md`)

- **Auto-close drawer**: `MobileSidebarCloseOnNavigate` closes the mobile sheet immediately on route change.
- **Bottom Nav (`MobileBottomNav`)**:
  - Fixed at bottom only below `md`, matching exact desktop names (`Home`, `Members`, `Fees`, `Attendance`, `Quick`/`POS`) with `>= 44px` touch targets and safe bottom padding (`pb-[calc(4.25rem+env(safe-area-inset-bottom))]`) so bottom content/pagination is never covered by the bar.
- **Read-only Demo Banner**: Render one compact, calm strip (`IronDemoBanner` initialized from SSR prop `initialIsDemo`) with `Exit demo` and `>= 320px` fit.

---

## 4. Typography, Spacing & Modern Web CSS Baseline

- **Fonts**: `Geist Sans` (`--font-geist-sans`) for UI + `Geist Mono` (`--font-geist-mono`) with `tabular-nums` for IDs, `Rs`/`PKR` amounts, phone numbers, dates, and counters.
- **Safe viewport & sticky**: Use `overflow-x: clip` on `html, body` (never `overflow-x: hidden`, which breaks `position: sticky`).
- **Heading balance**: `h1, h2, h3, h4 { text-wrap: balance; }`
- **Auto-growing textareas**: `textarea { field-sizing: content; min-height: 4.5rem; max-height: 20rem; }`
- **Concentric border radii**: Base `--radius: 0.5rem`, derived `--radius-sm`, `--radius-md`, `--radius-lg`, `--radius-xl`. Inner elements inside `rounded-xl` cards use `rounded-lg` or `rounded-md`.
- **Scrollbars & disclosures**:
  - `scrollbar-width: thin; scrollbar-color: hsl(var(--muted-foreground) / 0.7) hsl(var(--muted));` (contrast-checked, never animated).
  - `interpolate-size: allow-keywords` on `:root`.
- **Native dialogs & selects**:
  - `dialog:modal` and `dialog::backdrop` enforce `overscroll-behavior: contain`.
  - Suppress double native arrows when custom chevrons exist (`appearance: none` + `::-ms-expand { display: none }`).

---

## 5. Cards, KPI Cards, Specialty Surfaces & Detail Views

Reference implementation: [card.tsx](file:///d:/project/gymkhana/src/components/ui/card.tsx), [kpi-card-3d.tsx](file:///d:/project/gymkhana/src/components/ui/kpi-card-3d.tsx), [specialty-cards.tsx](file:///d:/project/gymkhana/src/components/ui/specialty-cards.tsx), [stat-card.tsx](file:///d:/project/gymkhana/src/components/dashboard/stat-card.tsx).

- **Standard Flat Card**: `rounded-xl border border-border/80 bg-card text-card-foreground shadow-xs dark:shadow-none` with optional `interactive` prop (`cursor-pointer transition-none hover:border-primary/40 hover:bg-muted/30`) so clicking a row or card feels instant without sluggish hover lag.
- **KPI & Stat Cards**:
  - Keep dashboards clean and operational—avoid KPI card overload. Prioritize essential metrics (`Today's collection`, `Monthly collection`, `Active members`, `Due & overdue`).
  - `KpiCard3D` + `AnimatedCounter`: Smooth `tabular-nums` number transitions (`prefers-reduced-motion` aware), crisp trend/delta pill, zero neon glows, zero floating bounce.
- **Specialty Cards**:
  - `WelcomeHeroCard`: Greeting, PKT date pill, `Rs` revenue + check-in summary, and primary actions.
  - `DotMatrixMetricCard`: Clean SVG dot-matrix ring split (e.g., `Active vs Inactive` or `Cash vs Digital & bank`) using `--primary` and semantic muted tokens.
  - `NotchedCoverCard`: Concentric notched showcase cards for Plans, Workouts, Challenges, or Marketplace items.
  - `ServiceActionCard`: Clear shortcut tiles (`Add member`, `Collect fee`, `Mark attendance`, `POS sale`) leading directly to the main desk workflows.
- **Compact Identity Hierarchy & Profile Views**:
  - Directory cards and detail headers surface avatar/initials, name, status pill, plan/expiry summary, and a primary `View` action (moving secondary metadata like joined date or contact info into the View modal or aligned profile summary).
  - Profile/Detail pages (`/dashboard/members/[id]`, financial breakdown modals) align label/value rows on a clean responsive grid with full-width tabs and zero overflow at `320px`.
  - Cards and rows across dashboard/lists must click through cleanly to their target detail/action route.

---

## 6. Data Tables, `< md` Mobile Card-Lists & 5-Row Pagination

Reference implementation: [smart-data-table.tsx](file:///d:/project/gymkhana/src/components/ui/smart-data-table.tsx), [data-pagination.tsx](file:///d:/project/gymkhana/src/components/ui/data-pagination.tsx).

1. **5-Row Default Pagination (`usePagination(items, 5)` + `<DataPagination />`)**:
   - Every paginated table, directory grid, notification feed, and changelog defaults to **5 items per page**.
   - Auto-clamps `safePage` whenever filters narrow results; displays compact range summary (`1-5 of 24`), `Previous` / `Next` buttons, and numbered buttons with ellipsis (`<= 7` inline or smart window).
2. **`< md` Mobile Stacked Cards (Mandatory)**:
   - Below `md` (`< 768px`), hide wide desktop tables (`hidden md:block`) and render clean stacked card lists (`md:hidden`).
   - **Never show desktop table grids on phones**, and never force a phone user to toggle between broken table/card views when screen width is `< 768px`.
3. **Desktop Table Discipline (`>= md`)**:
   - Keep columns essential (4–5 columns max: Identity `TableEntityBadge`, Plan/Category, Status/Due date, Amount, Primary Action). Move extra details into an accessible View modal.
   - Support natural numeric/alphanumeric sorting via `Intl.Collator(undefined, { numeric: true, sensitivity: "base" })`.
   - Enforce `transition: none` on `tbody tr`, `[role="row"]`, and `[data-list-item]` for instant hover feedback.

---

## 7. Filters, Search & Searchable Comboboxes

Reference implementation: [filter-toolbar.tsx](file:///d:/project/gymkhana/src/components/ui/filter-toolbar.tsx), [searchable-select.tsx](file:///d:/project/gymkhana/src/components/ui/searchable-select.tsx).

- **One Search per Active View**: Never show duplicated search boxes on the same tab/screen. Share the search query directly with the visible list below.
- **Single-Row Desktop Filter Bar (`FilterToolbar`)**:
  - Combine Search input + primary segmented status tabs (`inlineSegmented`) + secondary Filters menu + Reset button into **one clean horizontal bar** at desktop widths (`>= 1024px`), wrapping cleanly onto tidy rows on narrow/mobile screens (`320px`–`768px`) without spilling or stretching cards unevenly.
  - Tuck infrequent filter dropdowns behind a clean **Filters** control instead of cluttering the toolbar with 5 separate `<select>` boxes.
- **IME Composition Guard**: Every Enter/search key handler MUST check:
  ```ts
  if (e.isComposing || e.keyCode === 229) return;
  ```
- **Searchable Combobox (`SearchableSelect`)**:
  - Mandatory wherever a dropdown selects from a dynamic or large dataset (Members, Customers, Products, Trainers, Plans). Never use plain native `<select>` for member/product pickers that can grow to dozens/hundreds of rows.
  - Provide instant live filtering on `label`, `subtitle`, and `keywords`, full keyboard navigation (`ArrowUp`, `ArrowDown`, `Enter`, `Escape`), clear button, and theme-matched popover surface.

---

## 8. Forms, Real-Time Validation & Mandatory Confirmation Modals

Reference implementation: [confirm-dialog.tsx](file:///d:/project/gymkhana/src/components/ui/confirm-dialog.tsx), [validated-field.tsx](file:///d:/project/gymkhana/src/components/ui/validated-field.tsx), [dialog.tsx](file:///d:/project/gymkhana/src/components/ui/dialog.tsx).

- **Aligned Multi-Column Grid**: Group inputs into symmetrical 2-column / 3-column responsive rows (`grid-cols-1 sm:grid-cols-2`, equal label heights and consistent helper/error spacing) so fields never stagger vertically out of alignment.
- **Smart Form Defaults**:
  - Pre-fill suggested IDs/codes on create dialogs.
  - Auto-select when only 1 option exists.
  - Bidirectionally infer parent IDs (selecting a child automatically populates parent entity) to avoid manual guesswork.
- **Post-Interaction Validation Only**:
  - Use `zod` + `react-hook-form` + CSS `:user-invalid` / `:has(:user-invalid)` so untouched fields never flash premature red errors.
  - Validate real-time patterns cleanly (e.g., `+92` / `03XX-XXXXXXX` phones with optional phone support where intended, valid email format, positive currency amounts, non-empty required names).
  - Show inline spinner + disabled submit state during async requests; clear toast/alert feedback when requests fail or succeed.
- **Drag-Safe Modal Backdrop**:
  - Dialog backdrops verify `onPointerDown` target (`e.target === e.currentTarget`) so dragging highlighted text out past modal edges never accidentally closes the dialog.
- **Mandatory Confirmation Dialog (`ConfirmDialog`)**:
  - **Every delete/void/archive action AND Logout / Sign-out action MUST open `ConfirmDialog`** with explicit impact description and safe Cancel default.
  - Zero browser `alert()`, `confirm()`, or `prompt()`.
  - Zero dead buttons: wire unready or blocked prerequisites cleanly to `ComingSoonModal` or `PrerequisiteModal`, or hide unavailable actions from restricted roles.

---

## 9. Public Landing, Auth Carousel & Admin-Managed Media

Reference implementation: [public-landing.tsx](file:///d:/project/gymkhana/src/components/landing/public-landing.tsx), [edge-blur-marquee-hero.tsx](file:///d:/project/gymkhana/src/components/landing/edge-blur-marquee-hero.tsx), [login-showcase-carousel.tsx](file:///d:/project/gymkhana/src/components/auth/login-showcase-carousel.tsx), [public-media.ts](file:///d:/project/gymkhana/src/lib/public-media.ts), [PublicMediaPanel.tsx](file:///d:/project/gymkhana/src/components/super-admin/PublicMediaPanel.tsx).

- **Public Landing (`/`)**:
  - Quiet charcoal/primary hero (`EdgeBlurMarqueeHero`) with low-speed marquee, restrained edge blur, user Pause/Play control, static reduced-motion/mobile fallback, and clean Bento feature summary below.
  - Clear real CTAs (`Sign in` + `Try Iron demo` only when server demo flag is enabled), footer `Terms` and `Privacy` links using Next `<Link>` routes.
- **Split Auth Layout (`/login`)**:
  - Form-first ordering on phones (`order-1`), side-by-side form + `LoginShowcaseCarousel` on desktop (`lg:col-span-5` + `lg:col-span-7`).
  - Auto-pauses on hover, user pause toggle, and `prefers-reduced-motion`; 3–4 curated slides with clear indicators.
- **Admin-Managed Media Persistence**:
  - Store platform-wide public gallery/carousel configuration in master DB (`PlatformSetting` keyed by `public_site_media_v1`, never attached to a tenant gym).
  - Strict `SUPER_ADMIN` auth guards (`401`/`403`), file type/size limits (`PNG`/`JPEG`/`WebP` <= 5MB), signed Cloudinary uploads, strict `https://res.cloudinary.com/<CLOUDINARY_CLOUD_NAME>/...` or local default allowlist (`isAllowedPublicMediaUrl`), and automatic fallback to 6 local default images on unset/DB errors.

---

## 10. Centralized Accessible Motion & WebGL Safety

Reference implementation: [motion.ts](file:///d:/project/gymkhana/src/lib/motion.ts), [use-reduced-motion.ts](file:///d:/project/gymkhana/src/hooks/use-reduced-motion.ts), [fluid-type.tsx](file:///d:/project/gymkhana/src/components/brand/fluid-type.tsx).

- **Root Wrapper**: Wrap the app in `<AppMotionConfig>` (`<MotionConfig reducedMotion="user">`).
- **GPU-Only Curves**: Animate only `transform`, `opacity`, and `clip-path`:
  - `EASE_OUT = [0.23, 1, 0.32, 1]`, `EASE_EXIT = [0.4, 0, 1, 1]`
  - `DURATION = { press: 0.1, hover: 0.12, exit: 0.14, fast: 0.16, enter: 0.18, route: 0.18, theme: 0.28 }`
- **Three-Tier `accessible-animation` Rule**:
  1. **Remove**: No parallax, bounce, large slide-ins, continuous shimmer loops, or jarring scale entrances.
  2. **Soften (`<= 200ms`)**: Dialog/popover fade+subtle scale (`0.97 -> 1`), route fade+6px lift (`RouteTransition`).
  3. **Keep**: Essential `.animate-spin` loading indicators and crisp `:focus-visible` outlines.
- **CSS Safety Net**:
  - `@media (prefers-reduced-motion: reduce)` sets `0.01ms !important` (never `0s`, preserving `transitionend`/`animationend`), `animation-iteration-count: 1 !important`, and `scroll-behavior: auto !important`.
- **WebGL Intro Splash (`FluidType`)**:
  - Strictly `sessionStorage`-gated (plays once per session if enabled, skipped on public `/login` or demo fast entry), clean `Skip` button, reduced-motion + WebGL2 fallback, and deterministic GPU buffer/texture/program disposal on unmount.

---

## 11. Anti-AI-Slop Rules, Copy Discipline, UX Laws & Localization

### 11.1 Seven Non-Negotiable Anti-Slop Rules

1. **No purple/neon gradients** or glowing borders—stay within clean surface tokens and subtle accent highlights.
2. **No pill badge spam**—badges use understated `rounded-md px-2 py-0.5 text-xs font-medium`.
3. **No fake macOS window chrome** or decorative placeholder frames.
4. **No generic icon boxes (`rounded-xl bg-muted`)** padding headings or empty sections.
5. **No nested card-spam or bouncy hover cards**—prefer crisp `1px` borders (`--border`) and clean spacing.
6. **No decorative background grids/dots** cluttering data workspaces.
7. **No AI cliché copy**—follow [unslop/SKILL.md](file:///d:/project/gymkhana/.agents/skills/unslop/SKILL.md): plain everyday English in sentence case (`Add member`, `Collect fee`, `No dues found`). Zero hype words (*seamless, leverage, delve, robust, elevate*), zero decorative emoji spam.

### 11.2 Core UX & Operational Workflow Laws

- **Hick's Law**: Keep visible choices focused so front-desk staff act in 1–2 clicks without hunting across tabs.
- **Fitts's Law**: Comfortable hit targets (`>= 44px` on mobile / primary buttons, `h-10` default, `h-9` compact).
- **Miller's Law**: Group related controls and KPIs into 3–5 scannable units.
- **Jakob's Law**: Match familiar table, combobox, and dialog conventions.
- **Frequency of Use**: Keep high-frequency actions (`Find member -> Collect fee`, `Add member`, `Mark attendance`, `POS checkout`) upfront; group bulk CSV/import/admin actions in secondary menus.
- **Truthful UI States**: Show `Paid` when already paid (never misleading `Mark Paid` on settled cycles unless recording a separate/advance payment), keep quick connect/dead actions hidden when unconfigured, and keep all rows clickable to reach detail/action screens.

### 11.3 Regional Baseline (Configurable per Project)

- **This Project (Pakistan-first)**:
  - Currency: `Rs` / `PKR` formatted via `en-PK` (`tabular-nums`)
  - Payment Methods: Cash, JazzCash, EasyPaisa, Bank transfer
  - Phones: `+92` validation & formatting
  - Timezone: `Asia/Karachi` (PKT, UTC+5) for attendance check-ins, billing cycles, and receipts
- *(When reusing in another region, extract currency, phone regex, payment rails, and timezone into a single config module rather than scattering literals across components.)*

---

## 12. Complete Skills Registry & Portable Setup

All workspace and global skills used to build, audit, and maintain this design system. Add these to any new project's `.agents/skills/` or global agent environment:

### 12.1 Workspace-Bundled Skills (`.agents/skills/`)

| Skill | Path | Primary Purpose |
|---|---|---|
| `modern-web-guidance` | `.agents/skills/modern-web-guidance/SKILL.md` | **Run first** for HTML/CSS/client JS: `:user-invalid`, `light-dark()`, `field-sizing`, `overflow-x: clip`, dialogs, popover/anchor APIs, CWV, security |
| `accessible-animation` | `.agents/skills/accessible-animation/SKILL.md` | Three-tier `prefers-reduced-motion` strategy (`0.01ms` CSS rule, `useReducedMotion()`, GPU-only transforms <= 200ms) |
| `unslop` | `.agents/skills/unslop/SKILL.md` | Eliminates AI-slop copy, banned buzzwords, fake typography ticks, and overblown claims across UI/docs |

### 12.2 Installed UI, Dashboard, Motion, Forms & Verification Stack

#### A. High-Craft UI, Dashboards & Charts
```bash
npx skills add 21st-dev/skill -a antigravity -g
npx skills add https://github.com/nextlevelbuilder/ui-ux-pro-max-skill --skill ui-ux-pro-max -a antigravity -g
npx skills add https://github.com/shadcn-ui/ui --skill shadcn -a antigravity -g
npx skills add https://github.com/plugin87/ux-ui-agent-skills --skill data-dashboard -a antigravity -g
npx skills add https://github.com/anthropics/knowledge-work-plugins --skill data-visualization -a antigravity -g
```

#### B. Anti-AI-Slop, Copy & Web Guidelines
```bash
npx skills add cursor/plugins --skill unslop -a antigravity -g
npx skills add pbakaus/impeccable -a antigravity -g
npx skills add anthropics/skills --skill frontend-design -a antigravity -g
npx skills add vercel-labs/agent-skills --skill web-design-guidelines --skill vercel-react-best-practices -a antigravity -g
```

#### C. Accessible Motion, WebGL & Transitions
```bash
npx skills add https://github.com/iart-ai/webgl-animation-skills --skill shader-glsl -a antigravity -g
npx skills add iart-ai/web-animation-skills --skill accessible-animation -a antigravity -g
npx skills add emilkowalski/skills -a antigravity -g
npx skills add imskyleen/animate-ui -a antigravity -g
npx skills add sammii-hk/skills --skill motion -a antigravity -g
```

#### D. Real-Time Forms, Modern Web, Tailwind & Quality/Security
```bash
npx skills add https://github.com/canatufkansu/claude-skills --skill zod-react-hook-form -a antigravity -g
npx skills add GoogleChrome/modern-web-guidance -a antigravity -g
npx skills add addyosmani/web-quality-skills -a antigravity -g
npx skills add wshobson/agents --skill tailwind-design-system -a antigravity -g
npx skills add cloudflare/security-audit-skill --skill security-audit -a antigravity -g
npx skills add obra/superpowers -a antigravity -g
```

*(Also pair with built-in Chrome DevTools skills `a11y-debugging`, `chrome-devtools`, `cookie-debugging`, and `memory-leak-debugging` during live browser verification.)*

---

## 13. Universal Pre-Ship UI/UX Verification Checklist

Run through this exact gate before signing off any page, component, or new project:

1. **Theme & Contrast Matrix**: Verify **Warm Light** x **Deep Dark** x **all palettes (`cyan`, `navy`, `pine`, `graphite`)** x **Normal / Compact density** across main canvas, sidebar, top navbar, modals, native `<select>`, badges, charts, and skeletons—zero unreadable contrast or mismatched status fills.
2. **Responsive Breakpoints (`320px`, `390px`, `768px`, `1185px+`)**:
   - Zero horizontal overflow (`document.documentElement.scrollWidth <= window.innerWidth`).
   - Desktop `>= md` tables are concise (`<= 5` core columns) with 5-row pagination; `< md` mobile views automatically switch to clean stacked cards (never cramped horizontal tables).
   - Fixed bottom nav never obscures the last card or pagination controls.
3. **Header, Sidebar & Shell**:
   - Zero clipped labels/ellipses where space exists; zero overlapping badges or duplicate `+` icons.
   - Zero SSR/CSR hydration warnings on Radix triggers (`More`, user menu, workspace switcher).
   - Restricted routes and demo write actions are hidden cleanly in the UI **and** denied on the server.
4. **Filters, Comboboxes & Forms**:
   - One search box per view on desktop aligned in a single filter bar row; dynamic dropdowns (`Member`, `Product`, `Staff`) use `SearchableSelect`.
   - Forms align cleanly into multi-column grids, pre-fill smart defaults, validate post-interaction only (`:user-invalid`), and guard Enter against IME composition.
   - Every Delete / Void / Logout action triggers `ConfirmDialog`.
5. **Accessibility, Motion & Build**:
   - Keyboard Tab/`Shift+Tab`/`Escape`/`Enter` works across dialogs, comboboxes, and tables with crisp `:focus-visible` rings.
   - `prefers-reduced-motion: reduce` disables transitions, counters, marquees, and WebGL motion cleanly.
   - `npm run typecheck`, targeted `eslint`, unit tests, and `npm run build` pass with zero errors and zero runtime console errors.
