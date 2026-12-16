/* ==========================================================================
   Corbel Theme, Palette & Density Manager
   - Supports mode: 'system' | 'light' | 'dark'
   - Supports 4 palettes: 'mono' | 'pastel' | 'ocean' | 'sage'
   - Supports density: 'normal' | 'compact'
   - Uses View Transitions API when available & reduced-motion is not active
   ========================================================================== */

export type ThemeMode = 'system' | 'light' | 'dark';
export type CorbelPalette = 'mono' | 'pastel' | 'ocean' | 'sage';
export type DensityMode = 'normal' | 'compact';

export interface PaletteMeta {
  id: CorbelPalette;
  name: string;
  description: string;
  swatchLight: string;
  swatchDark: string;
  accentLight: string;
  accentDark: string;
}

export const CORBEL_PALETTES: readonly PaletteMeta[] = [
  {
    id: 'mono',
    name: 'Mono',
    description: 'Classic Black & White',
    swatchLight: '#f6f4ef',
    swatchDark: '#111114',
    accentLight: '#1c1917',
    accentDark: '#f5f5f4',
  },
  {
    id: 'pastel',
    name: 'Rose',
    description: 'Soft Rose',
    swatchLight: '#f8f4f2',
    swatchDark: '#141217',
    accentLight: '#b84a62',
    accentDark: '#f09bb0',
  },
  {
    id: 'ocean',
    name: 'Ocean',
    description: 'Ocean Blue',
    swatchLight: '#f2f6f8',
    swatchDark: '#0f141a',
    accentLight: '#0d6e8a',
    accentDark: '#4cc9e8',
  },
  {
    id: 'sage',
    name: 'Forest',
    description: 'Forest Green',
    swatchLight: '#f3f6f2',
    swatchDark: '#101512',
    accentLight: '#2c6a4f',
    accentDark: '#6ee7b7',
  },
] as const;

const MODE_KEY = 'edg_color_scheme';
const PALETTE_KEY = 'edg_palette';
const DENSITY_KEY = 'edg_density';

export function getSystemPrefersDark(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

export function getStoredThemeMode(): ThemeMode {
  try {
    const val = localStorage.getItem(MODE_KEY);
    if (val === 'light' || val === 'dark') return val;
  } catch {
    // ignore
  }
  return 'system';
}

export function getStoredPalette(): CorbelPalette {
  try {
    const val = localStorage.getItem(PALETTE_KEY);
    if (val === 'mono' || val === 'pastel' || val === 'ocean' || val === 'sage') return val;
  } catch {
    // ignore
  }
  return 'ocean';
}

export function getStoredDensity(): DensityMode {
  try {
    const val = localStorage.getItem(DENSITY_KEY);
    if (val === 'compact') return 'compact';
  } catch {
    // ignore
  }
  return 'normal';
}

export function resolveEffectiveDark(mode: ThemeMode): boolean {
  if (mode === 'dark') return true;
  if (mode === 'light') return false;
  return getSystemPrefersDark();
}

let fallbackTransitionTimer: number | undefined;
let lastPointer: { x: number; y: number } | null = null;
let pointerListenerAttached = false;

function ensurePointerTracker(): void {
  if (pointerListenerAttached || typeof window === 'undefined') return;
  pointerListenerAttached = true;
  window.addEventListener(
    'pointerdown',
    (e: PointerEvent) => {
      lastPointer = { x: e.clientX, y: e.clientY };
    },
    { passive: true, capture: true }
  );
}

if (typeof window !== 'undefined') {
  ensurePointerTracker();
}

function runWithFallbackTransition(update: () => void): void {
  const root = document.documentElement;
  root.classList.add('corbel-theme-transitioning');
  update();
  if (typeof window !== 'undefined') {
    window.clearTimeout(fallbackTransitionTimer);
    fallbackTransitionTimer = window.setTimeout(() => {
      root.classList.remove('corbel-theme-transitioning');
    }, 380);
  }
}

export type ThemeTransitionKind = 'mode' | 'palette';

function runWithViewTransition(update: () => void, kind: ThemeTransitionKind = 'mode'): void {
  const prefersReduced =
    typeof window !== 'undefined' &&
    window.matchMedia &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  if (prefersReduced) {
    update();
    return;
  }

  ensurePointerTracker();

  const doc = document as Document & {
    startViewTransition?: (cb: () => void) => {
      ready?: Promise<unknown>;
      finished?: Promise<unknown>;
    };
  };

  if (typeof doc.startViewTransition === 'function') {
    const x = lastPointer?.x ?? (typeof window !== 'undefined' ? window.innerWidth / 2 : 0);
    const y = lastPointer?.y ?? (typeof window !== 'undefined' ? window.innerHeight / 2 : 0);
    const maxRadius =
      typeof window !== 'undefined'
        ? Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y))
        : 1200;

    const transition = doc.startViewTransition(update);
    transition?.ready
      ?.then(() => {
        if (kind === 'palette') {
          document.documentElement.animate(
            {
              clipPath: [
                'polygon(0 0, 0 0, -25% 100%, -25% 100%)',
                'polygon(0 0, 130% 0, 100% 100%, 0 100%)',
              ],
              opacity: [0.88, 1],
            },
            {
              duration: 480,
              easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
              pseudoElement: '::view-transition-new(root)',
            }
          );
        } else {
          document.documentElement.animate(
            {
              clipPath: [
                `circle(0px at ${x}px ${y}px)`,
                `circle(${maxRadius}px at ${x}px ${y}px)`,
              ],
            },
            {
              duration: 420,
              easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
              pseudoElement: '::view-transition-new(root)',
            }
          );
        }
      })
      .catch(() => {});
    transition?.finished?.catch(() => {});
  } else {
    runWithFallbackTransition(update);
  }
}

export function applyThemeToDocument(
  mode: ThemeMode,
  palette: CorbelPalette,
  density: DensityMode,
  animate: boolean | ThemeTransitionKind = false
): void {
  const apply = () => {
    const root = document.documentElement;
    const isDark = resolveEffectiveDark(mode);
    const meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');

    if (meta) {
      meta.content = mode === 'system' ? 'light dark' : mode;
    }
    root.classList.toggle('dark', isDark);
    root.setAttribute('data-palette', palette);
    root.setAttribute('data-density', density);
  };

  if (animate) {
    const kind: ThemeTransitionKind = animate === 'palette' ? 'palette' : 'mode';
    runWithViewTransition(apply, kind);
  } else {
    apply();
  }
}

const USER_THEME_PREFIX = 'edg_theme_user_';
let activeThemeUserKey: string | null = null;

function normalizeThemeUserKey(userKey: string | null | undefined): string | null {
  const cleaned = String(userKey || '').trim().toLowerCase();
  return cleaned ? cleaned : null;
}

function writeGlobalThemeKeys(mode: ThemeMode, palette: CorbelPalette, density: DensityMode): void {
  try {
    if (mode === 'system') {
      localStorage.removeItem(MODE_KEY);
    } else {
      localStorage.setItem(MODE_KEY, mode);
    }
    localStorage.setItem(PALETTE_KEY, palette);
    localStorage.setItem(DENSITY_KEY, density);
  } catch {
    // ignore
  }
}

function persistPerUserTheme(): void {
  if (!activeThemeUserKey) return;
  try {
    const payload = {
      mode: getStoredThemeMode(),
      palette: getStoredPalette(),
      density: getStoredDensity(),
    };
    localStorage.setItem(`${USER_THEME_PREFIX}${activeThemeUserKey}`, JSON.stringify(payload));
  } catch {
    // ignore
  }
}

export function setActiveThemeUser(userKey: string | null): {
  mode: ThemeMode;
  palette: CorbelPalette;
  density: DensityMode;
} {
  const normalized = normalizeThemeUserKey(userKey);
  activeThemeUserKey = normalized;

  if (!normalized) {
    return {
      mode: getStoredThemeMode(),
      palette: getStoredPalette(),
      density: getStoredDensity(),
    };
  }

  let mode: ThemeMode = 'system';
  let palette: CorbelPalette = 'ocean';
  let density: DensityMode = 'normal';

  try {
    const raw = localStorage.getItem(`${USER_THEME_PREFIX}${normalized}`);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<{
        mode: string;
        palette: string;
        density: string;
      }>;
      if (parsed.mode === 'light' || parsed.mode === 'dark' || parsed.mode === 'system') {
        mode = parsed.mode;
      }
      if (
        parsed.palette === 'mono' ||
        parsed.palette === 'pastel' ||
        parsed.palette === 'ocean' ||
        parsed.palette === 'sage'
      ) {
        palette = parsed.palette;
      }
      if (parsed.density === 'compact' || parsed.density === 'normal') {
        density = parsed.density;
      }
    }
  } catch {
    // fallback to defaults
  }

  writeGlobalThemeKeys(mode, palette, density);
  applyThemeToDocument(mode, palette, density, false);
  return { mode, palette, density };
}

export function saveThemeMode(mode: ThemeMode): void {
  try {
    if (mode === 'system') {
      localStorage.removeItem(MODE_KEY);
    } else {
      localStorage.setItem(MODE_KEY, mode);
    }
    persistPerUserTheme();
  } catch {
    // ignore
  }
}

export function savePalette(palette: CorbelPalette): void {
  try {
    localStorage.setItem(PALETTE_KEY, palette);
    persistPerUserTheme();
  } catch {
    // ignore
  }
}

export function saveDensity(density: DensityMode): void {
  try {
    localStorage.setItem(DENSITY_KEY, density);
    persistPerUserTheme();
  } catch {
    // ignore
  }
}
