import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

export interface ThermalPrinterProps {
  lines: string[];
  model?: string;
  caption?: string;
  logoSrc?: string;
  reprint?: boolean;
  autoTear?: number;
  printKey?: number;
  background?: string;
  onFeed?: () => void;
  onTear?: () => void;
  onPrinted?: () => void;
  className?: string;
}

function resolvePrinterLogo(raw?: string): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return '/brand-logo.png';
  const lower = trimmed.toLowerCase();
  if (
    lower.endsWith('/store.png') ||
    lower === 'store.png' ||
    lower.endsWith('/user.svg') ||
    lower === 'user.svg' ||
    lower.endsWith('/default.png') ||
    lower === 'default.png'
  ) {
    return '/brand-logo.png';
  }
  return trimmed;
}

const TEETH_COUNT = 44;

function zigPath(width: number, height: number, teeth: number): string {
  const step = width / teeth;
  let d = `M 0 0 L ${width} 0 L ${width} ${height * 0.35}`;
  for (let i = teeth; i >= 0; i -= 1) {
    const x = i * step;
    const y = i % 2 === 0 ? height : height * 0.35;
    d += ` L ${x.toFixed(2)} ${y.toFixed(2)}`;
  }
  d += ' Z';
  return d;
}

function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return false;
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  });

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = () => setReduced(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  return reduced;
}

function renderReceiptLine(raw: string, idx: number) {
  const line = raw.trimEnd();
  if (line === '=') {
    return (
      <div
        key={idx}
        className="my-1.5 border-t border-neutral-800"
        aria-hidden="true"
      />
    );
  }
  if (line === '-') {
    return (
      <div
        key={idx}
        className="my-1.5 border-t border-dashed border-neutral-400"
        aria-hidden="true"
      />
    );
  }
  if (line.startsWith('# ')) {
    return (
      <p
        key={idx}
        className="text-center text-[13px] font-bold tracking-tight text-neutral-900"
      >
        {line.slice(2)}
      </p>
    );
  }
  if (line.startsWith('^')) {
    return (
      <p key={idx} className="text-center text-[10px] text-neutral-500">
        {line.slice(1)}
      </p>
    );
  }
  if (line.startsWith('* ')) {
    const content = line.slice(2);
    const sepIdx = content.indexOf('|');
    if (sepIdx >= 0) {
      const left = content.slice(0, sepIdx).trim();
      const right = content.slice(sepIdx + 1).trim();
      return (
        <div
          key={idx}
          className="flex items-baseline justify-between gap-2 text-[12px] font-bold text-neutral-900 tabular-nums"
        >
          <span className="truncate">{left}</span>
          <span className="shrink-0">{right}</span>
        </div>
      );
    }
    return (
      <p key={idx} className="text-[11px] font-bold text-neutral-900">
        {content}
      </p>
    );
  }
  const sepIdx = line.indexOf('|');
  if (sepIdx >= 0) {
    const left = line.slice(0, sepIdx).trim();
    const right = line.slice(sepIdx + 1).trim();
    return (
      <div
        key={idx}
        className="flex items-baseline justify-between gap-2 text-[11px] text-neutral-800 tabular-nums"
      >
        <span className="min-w-0 truncate">{left}</span>
        <span className="shrink-0">{right}</span>
      </div>
    );
  }
  if (!line.trim()) {
    return <div key={idx} className="h-1.5" aria-hidden="true" />;
  }
  return (
    <p key={idx} className="text-[11px] text-neutral-700">
      {line}
    </p>
  );
}

const PANEL_GRADIENT =
  'linear-gradient(180deg, #2b2e35 0%, #1d1f24 62%, #15171b 100%)';
const LIP_GRADIENT =
  'linear-gradient(180deg, #101215 0%, #1d2026 55%, #0e1013 100%)';
const TEETH_GRADIENT = '#e5e7eb';

export function ThermalPrinter({
  lines,
  model = 'EDG-80',
  caption = 'ELITEDEV POS PRINTER',
  logoSrc,
  reprint = false,
  autoTear = 0,
  printKey = 0,
  background = 'transparent',
  onFeed,
  onTear,
  onPrinted,
  className = '',
}: ThermalPrinterProps) {
  const prefersReducedMotion = usePrefersReducedMotion();
  const is58 = model.includes('58');
  const slipWidth = is58 ? 226 : 284;
  const effectiveLogo = resolvePrinterLogo(logoSrc);
  const linesSig = useMemo(() => lines.join('\n'), [lines]);

  const [visibleCount, setVisibleCount] = useState(lines.length);
  const [printing, setPrinting] = useState(false);
  const [feedingOffset, setFeedingOffset] = useState(0);
  const [tornPhysics, setTornPhysics] = useState<{
    active: boolean;
    y: number;
    rot: number;
    opacity: number;
  }>({ active: false, y: 0, rot: 0, opacity: 1 });

  const rafRef = useRef<number | null>(null);
  const tearRafRef = useRef<number | null>(null);
  const printedFiredRef = useRef(false);
  const onPrintedRef = useRef(onPrinted);
  const onTearRef = useRef(onTear);
  const linesRef = useRef(lines);

  useEffect(() => {
    onPrintedRef.current = onPrinted;
  }, [onPrinted]);

  useEffect(() => {
    onTearRef.current = onTear;
  }, [onTear]);

  useEffect(() => {
    linesRef.current = lines;
  }, [lines]);

  const serratedPath = useMemo(() => zigPath(slipWidth, 12, TEETH_COUNT), [slipWidth]);

  // Line-by-line thermal print clock via requestAnimationFrame (stable against parent re-renders)
  useEffect(() => {
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (tearRafRef.current !== null) {
      window.cancelAnimationFrame(tearRafRef.current);
      tearRafRef.current = null;
    }
    setTornPhysics({ active: false, y: 0, rot: 0, opacity: 1 });
    setFeedingOffset(0);
    printedFiredRef.current = false;

    const totalLines = linesRef.current.length;
    if (prefersReducedMotion || totalLines === 0) {
      setVisibleCount(totalLines);
      setPrinting(false);
      if (!printedFiredRef.current) {
        printedFiredRef.current = true;
        onPrintedRef.current?.();
      }
      return;
    }

    setVisibleCount(1);
    setPrinting(true);
    let lastTick = performance.now();
    let count = 1;
    const msPerLine = 26;

    const tick = (now: number) => {
      if (now - lastTick >= msPerLine) {
        const steps = Math.max(1, Math.floor((now - lastTick) / msPerLine));
        count = Math.min(totalLines, count + steps);
        lastTick = now;
        setVisibleCount(count);
      }
      if (count < totalLines) {
        rafRef.current = window.requestAnimationFrame(tick);
      } else {
        setPrinting(false);
        if (!printedFiredRef.current) {
          printedFiredRef.current = true;
          onPrintedRef.current?.();
        }
      }
    };

    rafRef.current = window.requestAnimationFrame(tick);
    return () => {
      if (rafRef.current !== null) window.cancelAnimationFrame(rafRef.current);
    };
  }, [linesSig, printKey, prefersReducedMotion]);

  const handleTear = useCallback(() => {
    if (tornPhysics.active) return;
    if (prefersReducedMotion) {
      setTornPhysics({ active: true, y: 40, rot: 0, opacity: 0 });
      onTearRef.current?.();
      return;
    }

    const start = performance.now();
    const duration = 680;
    const animateTear = (now: number) => {
      const t = Math.min(1, (now - start) / duration);
      const easeIn = t * t;
      setTornPhysics({
        active: true,
        y: easeIn * 170,
        rot: easeIn * -6.5,
        opacity: Math.max(0, 1 - t * 1.15),
      });
      if (t < 1) {
        tearRafRef.current = window.requestAnimationFrame(animateTear);
      }
    };
    tearRafRef.current = window.requestAnimationFrame(animateTear);
    onTearRef.current?.();
  }, [tornPhysics.active, prefersReducedMotion]);

  useEffect(() => {
    if (autoTear > 0 && !printing && !tornPhysics.active) {
      const timer = window.setTimeout(() => {
        handleTear();
      }, autoTear);
      return () => window.clearTimeout(timer);
    }
    return undefined;
  }, [autoTear, printing, tornPhysics.active, handleTear]);

  useEffect(() => {
    return () => {
      if (tearRafRef.current !== null) window.cancelAnimationFrame(tearRafRef.current);
    };
  }, []);

  const handleFeed = () => {
    setFeedingOffset((prev) => Math.min(36, prev + 12));
    onFeed?.();
  };

  return (
    <div
      className={`flex flex-col items-center select-none ${className}`}
      style={{ background }}
    >
      {/* Graphite Printer Body */}
      <div
        className="relative z-10 flex w-full max-w-[336px] flex-col gap-2 rounded-t-2xl border border-neutral-700/80 px-4 pt-3 pb-2.5 shadow-lg"
        style={{ background: PANEL_GRADIENT }}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span
              className="h-2.5 w-2.5 rounded-full transition-colors"
              style={{
                backgroundColor: printing ? '#f59e0b' : '#10b981',
                boxShadow: printing
                  ? '0 0 8px rgba(245, 158, 11, 0.85)'
                  : '0 0 6px rgba(16, 185, 129, 0.7)',
              }}
              aria-hidden="true"
            />
            <span className="text-[10px] font-bold tracking-[0.14em] text-neutral-300 uppercase">
              {caption}
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            <span className="rounded bg-neutral-900/80 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-neutral-300">
              {model}
            </span>
            <button
              type="button"
              onClick={handleFeed}
              className="rounded border border-neutral-600 bg-neutral-800 px-2 py-0.5 font-mono text-[9px] font-semibold tracking-wider text-neutral-200 hover:bg-neutral-700 active:translate-y-px"
            >
              FEED
            </button>
            <button
              type="button"
              onClick={handleTear}
              disabled={tornPhysics.active}
              className="rounded border border-neutral-600 bg-neutral-800 px-2 py-0.5 font-mono text-[9px] font-semibold tracking-wider text-neutral-200 hover:bg-neutral-700 active:translate-y-px disabled:opacity-45"
            >
              TEAR
            </button>
          </div>
        </div>
      </div>

      {/* Recessed Exit Lip + Serrated Cutter Bar */}
      <div
        className="relative z-10 flex w-full max-w-[336px] flex-col items-center rounded-b-lg border-x border-b border-neutral-800 pt-1 pb-0 shadow-inner"
        style={{ background: LIP_GRADIENT }}
        aria-hidden="true"
      >
        <svg
          width={slipWidth}
          height={10}
          viewBox={`0 0 ${slipWidth} 10`}
          className="block opacity-85"
        >
          <path d={serratedPath} fill={TEETH_GRADIENT} />
        </svg>
      </div>

      {/* Emerging Thermal Paper Slip */}
      <div className="relative -mt-1 flex w-full justify-center overflow-hidden pb-2">
        <div
          style={{
            width: slipWidth,
            transform: `translate3d(0, ${tornPhysics.y + feedingOffset}px, 0) rotate(${tornPhysics.rot}deg)`,
            opacity: tornPhysics.opacity,
            transformOrigin: 'top center',
            transition: tornPhysics.active ? 'none' : 'transform 160ms ease-out',
          }}
          className="max-h-[340px] overflow-y-auto rounded-b-md border border-t-0 border-neutral-200 bg-white px-3.5 py-3 font-mono text-neutral-900 shadow-md"
        >
          <img
            src={effectiveLogo}
            alt="Store logo"
            className="mx-auto mb-1.5 h-8 w-8 object-contain"
            onError={(e) => {
              e.currentTarget.src = '/brand-logo.png';
            }}
          />
          {reprint && (
            <p className="mb-1 text-center text-[9px] font-bold tracking-widest text-neutral-400 uppercase">
              *** REPRINT COPY ***
            </p>
          )}
          <div className="flex flex-col gap-0.5">
            {lines.slice(0, visibleCount).map((line, idx) => renderReceiptLine(line, idx))}
          </div>
          <svg
            width={slipWidth - 28}
            height={10}
            viewBox={`0 0 ${slipWidth - 28} 10`}
            className="mt-2.5 block w-full opacity-45"
            aria-hidden="true"
          >
            <path d={zigPath(slipWidth - 28, 10, 34)} fill="#e5e7eb" />
          </svg>
        </div>
      </div>
    </div>
  );
}
