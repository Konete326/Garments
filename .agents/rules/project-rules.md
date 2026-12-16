# Project Rules — Fitness360 (Gymkhana)

These rules govern all code, UI, database, API, and documentation work in `d:\project\gymkhana`.

---

## 1. Locked Tech Stack

- **Framework**: Next.js 16 (App Router, React 19, TypeScript strict mode)
- **Database & ORM**: MongoDB Atlas + Prisma (`@prisma/client` with `mongodb` provider)
  - **NO Postgres, NO Supabase, NO SQLite, NO MySQL.** Do not add or reference non-MongoDB drivers or schemas.
- **Styling**: Tailwind CSS v4 + CSS custom properties / modern baseline CSS
- **Media / Uploads**: Cloudinary (signed/configured via environment variables)
- **Package Manager**: `npm` (use `npx.cmd` on Windows when invoking binaries)

---

## 2. Security, Secrets & Privacy

- **`.env` Mandate**: All credentials (`DATABASE_URL`, `CLOUDINARY_*`, auth secrets, API keys) MUST live in `.env` (never committed).
- **Zero Hardcoded Secrets**: Never hardcode tokens, passwords, connection strings, or fallback secrets in `src/`, `prisma/`, `public/`, or scripts.
- **Zero Outbound Telemetry / Phone-Home**: Never add analytics beacons, third-party tracking scripts, or hidden outbound calls. All third-party tools/skills must be verified to have zero telemetry.
- **Server-Side Validation**: Validate all API route inputs, enforce auth/role checks on protected endpoints, and never expose internal stack traces or secret env values in client responses.

---

## 3. Modern Web Guidance Baseline (CSS & UI)

- **Color Scheme**: Declare `<meta name="color-scheme" content="light dark">` (or `colorScheme` metadata) and `color-scheme: light dark` in root CSS.
- **Adaptive Colors**: Use `light-dark()` with `@media (prefers-color-scheme: dark)` and `@media (forced-colors: active)` fallbacks so Light, Dark, and High-Contrast modes all work cleanly.
- **Form Validation**: Use `:user-invalid` and `:has(:user-invalid)` for validation styling—never premature `:invalid` before user interaction.
- **Auto-Growing Textareas**: Use CSS `field-sizing: content` on `<textarea>` elements where appropriate.
- **IME Composition Guard**: Guard Enter-key handlers against IME composition:
  ```ts
  if (e.isComposing || e.keyCode === 229) return;
  ```
- **Drag-Safe Backdrop Dismiss**: Modal/drawer backdrop clicks must check `onPointerDown` target (`e.target === e.currentTarget`) so dragging text inside a modal and releasing outside does not close it.
- **Layout & Typography Hygiene**:
  - `overflow-x: clip` (avoid `overflow-x: hidden` breaking sticky elements)
  - `text-wrap: balance` on headings
  - `interpolate-size: allow-keywords` where smooth `auto` height transitions are used
  - Contrast-checked, non-animated `scrollbar-color`
  - Concentric border radii and instant (`transition-none`) hover feedback on high-frequency table rows and list items
- **Smart Form Defaults**: Pre-fill suggested codes/IDs on create modals, auto-select single options, and infer parent IDs automatically without forcing redundant manual selection.

---

## 4. Layout, Responsiveness & Navigation

- **Mobile-First (`320px+`)**: Every page, modal, form, and drawer must work cleanly down to `320px` width with zero horizontal page overflow.
- **Mobile Card-Lists (`< md`)**: Below `md` (`768px`), render data tables as clean stacked cards rather than cramped horizontal-scrolling tables.
- **Full-Width Fluid Layout**: Use full-width fluid content regions inside the app shell—do NOT box dashboards or tables inside a centered `max-w-7xl` container.
- **5-Row Pagination**: All data tables/lists with pagination default to **5 rows per page** (with clean prev/next & page indicator controls).
- **Light & Dark Mode Completeness**: Every component, badge, border, chart, modal, and skeleton must be tested and readable in both Light and Dark themes.
- **Collapsible Sidebar**: Sidebar must collapse/expand cleanly on both desktop and mobile (off-canvas drawer on mobile, collapsible rail on desktop).
- **Zero Dead Routes & Duplicate `+` Icons**: Every link/button must lead to a real, working route or action. Never render duplicate `+` create buttons in the same header/toolbar context.
- **PWA Support**: Maintain valid `manifest` / PWA metadata, app icons, and offline/installable readiness in `public/` and app metadata.

### Front-desk workflow

- Put Members, Fees, Attendance, and POS within easy reach. Use the same names across desktop and mobile. Keep one primary action per workflow and group occasional admin actions.
- Use the supplied teal-blue brand, existing theme tokens, and flat shared components. Check light, dark, keyboard navigation, and reduced motion. Use 44px touch targets for primary controls.
- Keep the operational workspace fluid and use one main scroll area. Keep list controls close to their results, paginate lists at five rows by default, and use stacked cards on narrow screens.
- Prioritize the next task over decorative metrics. Show real tenant data, clear empty states, and feedback when saving fails. Seed fictional records only in dedicated demo data.
- Preserve role and tenant checks on the server. Hide actions that the current user cannot take, including write controls in the public demo. Remove dead controls from everyday navigation until their workflows are ready.
- Verify each workflow with a representative desk task from start to finish at desktop and narrow mobile sizes. Use an isolated fixture for write checks. Keep shared changes reviewable and extract focused components when a screen grows difficult to maintain.

---

## 5. Copy & Communication (Unslop + Roman Urdu)

- **Unslop UI Copy**: Follow `.agents/skills/unslop/SKILL.md` for all UI strings, empty states, errors, and docs:
  - Simple everyday English, sentence case, zero AI clichés (*delve, seamless, leverage, robust, elevate*, etc.), zero em-dash overload, zero decorative emoji spam.
- **User Replies in Roman Urdu**: Always reply to the user in clear **Roman Urdu** (never Hindi/Devanagari script), keeping file paths, CLI commands, and code identifiers exact.

---

## 6. Release & Changelog Discipline

- **Pre-Deploy Version Bump**: Before every production deploy, bump `APP_VERSION` and add 1–3 short, non-technical user-facing highlights to `CHANGELOG_ENTRIES` in `src/lib/changelog.ts` (plain everyday language, no developer jargon).
