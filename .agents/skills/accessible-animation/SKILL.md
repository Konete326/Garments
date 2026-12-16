---
name: accessible-animation
description: Implement WCAG-compliant reduced motion across CSS, JavaScript, and React using a three-tier motion strategy (remove vestibular triggers, soften state transitions <=200ms, keep essential loading/focus indicators).
---

# Accessible Animation

Motion should clarify state changes without causing vestibular discomfort, motion sickness, or lost system feedback. This skill defines a three-tier `prefers-reduced-motion` strategy aligned with WCAG 2.3.3, Technique C39, and WCAG 2.2.2.

---

## Three-Tier Motion Strategy

### Tier 1 — Remove (Vestibular & Decorative Triggers)
Remove motion that simulates spatial movement, parallax, or continuous looping:
- Parallax scrolling and scroll-driven spatial reveals
- Zoom / scale-in entrances (`scale(0.95) -> scale(1)`) and active-press scale (`scale(0.98)`)
- Large horizontal or vertical slide-ins (`translateX` / `translateY` > 4px)
- Continuous decorative loops (`animate-bounce`, `animate-pulse` on non-skeletons, `animate-shimmer`, marquee/auto-scroll)
- Smooth-scroll jumps (`scroll-behavior: auto !important`)

### Tier 2 — Soften & Shorten (`<= 200ms` Opacity / Color)
Replace spatial entrances/exits on interactive surfaces (dialogs, popovers, dropdowns, collapsibles, buttons) with short, non-spatial fades:
- Duration: `150ms` (`<= 200ms` ceiling)
- Easing: `ease`
- Allowed properties: `opacity`, `background-color`, `color`, `border-color`
- Never teleport abruptly when a gentle `150ms` opacity fade preserves spatial orientation.

### Tier 3 — Keep (Essential System Status & Focus)
Preserve indicators that communicate active background work or keyboard location:
- Loading spinners (`.animate-spin`) remain active so users know an operation is in progress.
- Focus rings (`:focus-visible` outlines) remain crisp and immediate.
- Progress bars and determinate status indicators continue updating cleanly.

---

## CSS Implementation (Global Safety Net + Tier Overrides)

Always use `0.01ms !important` instead of `0s` in the global net. Setting `0s` prevents `animationend` and `transitionend` events from firing in JavaScript, which can leave modals, drawers, or animated mount/unmount logic stuck.

```css
@keyframes reduced-fade-in {
  from {
    opacity: 0;
  }
  to {
    opacity: 1;
  }
}

@media (prefers-reduced-motion: reduce) {
  html {
    scroll-behavior: auto !important;
  }

  /* Global safety net: 0.01ms preserves animationend/transitionend JS hooks */
  *,
  *::before,
  *::after {
    animation-duration: 0.01ms !important;
    animation-iteration-count: 1 !important;
    transition-duration: 0.01ms !important;
    scroll-behavior: auto !important;
  }

  /* Tier 1: Remove vestibular & decorative triggers */
  button:not(:disabled):active,
  [role="button"]:not([aria-disabled="true"]):active {
    transform: none !important;
  }

  .animate-shimmer {
    animation: none !important;
  }

  /* Tier 2: Soften overlays & interactive controls to <= 200ms opacity/color */
  .animate-in,
  [data-slot="dialog-content"][data-state="open"],
  [data-slot="alert-dialog-content"][data-state="open"],
  [data-slot="dropdown-menu-content"][data-state="open"],
  [data-slot="popover-content"][data-state="open"],
  [data-slot="select-content"][data-state="open"] {
    animation: reduced-fade-in 150ms ease both !important;
  }

  button,
  a[href],
  [role="button"],
  input,
  select,
  textarea {
    transition:
      opacity 150ms ease,
      background-color 150ms ease,
      color 150ms ease,
      border-color 150ms ease !important;
  }

  /* Keep high-frequency table rows and list items instant */
  tbody tr,
  [role="row"],
  [data-list-item] {
    transition: none !important;
  }

  /* Tier 3: Keep essential loading spinners */
  .animate-spin {
    animation-duration: 1s !important;
    animation-iteration-count: infinite !important;
    animation-timing-function: linear !important;
  }
}
```

---

## JavaScript `matchMedia` Pattern

Use `window.matchMedia` when imperative JS animations, canvas loops, or chart transitions need to respect the OS setting and react to live changes:

```ts
const mql = window.matchMedia("(prefers-reduced-motion: reduce)");
const prefersReduced = mql.matches;

mql.addEventListener("change", (event) => {
  // Update imperative animation state when user toggles OS preference
  updateMotionPreference(event.matches);
});
```

---

## React `useReducedMotion` Hook

Use `src/hooks/use-reduced-motion.ts` in client components that branch on motion behavior (e.g., disabling auto-scroll, skipping spring physics, or swapping animated charts for static renders):

```tsx
import { useReducedMotion } from "@/hooks/use-reduced-motion";

export function AnimatedChart() {
  const prefersReducedMotion = useReducedMotion();
  return <Chart animate={!prefersReducedMotion} />;
}
```

SSR safety rules:
- Initialize state to `false` so server HTML and initial client hydration match without mismatch warnings.
- Sync `mediaQuery.matches` inside `useEffect` and clean up the `change` listener on unmount.

---

## WCAG References

- **WCAG 2.3.3 — Animation from Interactions (Level AAA)**: Motion animation triggered by interaction can be disabled unless essential to the functionality or information being conveyed.
- **WCAG Technique C39**: Using the CSS `prefers-reduced-motion` media query to prevent or reduce motion.
- **WCAG 2.2.2 — Pause, Stop, Hide (Level A)**: Moving, blinking, scrolling, or auto-updating content lasting longer than 5 seconds must be pausable, stoppable, or hideable.
