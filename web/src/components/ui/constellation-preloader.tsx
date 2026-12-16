import { useEffect, useMemo, useRef, useState } from 'react';
import {
  animate,
  motion,
  useMotionTemplate,
  useMotionValue,
  useReducedMotion,
  useTransform,
} from 'motion/react';

export interface ConstellationPreloaderProps {
  dots?: number;
  stepDuration?: number;
  size?: number;
  backgroundColor?: string;
  color?: string;
  lineOpacity?: number;
  exitStyle?: 'fade' | 'scale' | 'slideUp' | 'expand';
  exitDuration?: number;
  fullscreen?: boolean;
  lockScroll?: boolean;
  showOncePerSession?: boolean;
  zIndex?: number;
  onComplete?: () => void;
}

const SESSION_KEY = 'edg_constellation_preloader_shown';

export function ConstellationPreloader({
  dots = 6,
  stepDuration = 0.95,
  size = 128,
  backgroundColor = 'var(--corbel-bg)',
  color = 'var(--corbel-primary)',
  lineOpacity = 0.5,
  exitStyle = 'expand',
  exitDuration = 0.8,
  fullscreen = true,
  lockScroll = true,
  showOncePerSession = false,
  zIndex = 9999,
  onComplete,
}: ConstellationPreloaderProps) {
  const prefersReducedMotion = useReducedMotion();
  const [visible, setVisible] = useState(() => {
    if (!showOncePerSession) return true;
    try {
      return window.sessionStorage.getItem(SESSION_KEY) !== '1';
    } catch {
      return true;
    }
  });
  // Phases 0..6:
  // 0: single center dot ripple
  // 1: dots expand into ring
  // 2: star thread connects dots
  // 3: sunburst rotate
  // 4: fold back to center
  // 5: radial expand hole reveal / exit
  // 6: complete
  const [phase, setPhase] = useState<number>(0);
  const completedRef = useRef(false);

  const maskRadius = useMotionValue(0);
  const maskImage = useMotionTemplate`radial-gradient(circle at 50% 50%, transparent ${maskRadius}vmax, black ${maskRadius}vmax)`;
  const threadProgress = useMotionValue(0);
  const dashOffset = useTransform(threadProgress, [0, 1], [1, 0]);
  const rotation = useMotionValue(0);

  const count = Math.max(3, Math.min(12, dots));
  const cx = size / 2;
  const cy = size / 2;
  const radius = size * 0.35;

  const ringPoints = useMemo(() => {
    return Array.from({ length: count }, (_, idx) => {
      const angle = (idx / count) * Math.PI * 2 - Math.PI / 2;
      return {
        x: cx + Math.cos(angle) * radius,
        y: cy + Math.sin(angle) * radius,
      };
    });
  }, [count, cx, cy, radius]);

  // Star-thread order (skip-1 or perimeter depending on count)
  const starPath = useMemo(() => {
    if (ringPoints.length < 3) return '';
    const step = ringPoints.length >= 5 ? 2 : 1;
    const pts: string[] = [];
    for (let i = 0; i <= ringPoints.length; i += 1) {
      const p = ringPoints[(i * step) % ringPoints.length];
      pts.push(`${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`);
    }
    return pts.join(' ');
  }, [ringPoints]);

  useEffect(() => {
    if (!visible) {
      if (!completedRef.current) {
        completedRef.current = true;
        onComplete?.();
      }
      return;
    }

    if (showOncePerSession) {
      try {
        window.sessionStorage.setItem(SESSION_KEY, '1');
      } catch {
        // Ignore storage errors
      }
    }

    let prevOverflow = '';
    if (lockScroll && fullscreen) {
      prevOverflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
    }

    if (prefersReducedMotion) {
      setPhase(5);
      const t = window.setTimeout(() => {
        setPhase(6);
        setVisible(false);
        if (!completedRef.current) {
          completedRef.current = true;
          onComplete?.();
        }
      }, 180);
      return () => {
        window.clearTimeout(t);
        if (lockScroll && fullscreen) {
          document.body.style.overflow = prevOverflow;
        }
      };
    }

    let cancelled = false;
    const stepMs = Math.max(120, (stepDuration * 1000) / 4);
    const exitMs = Math.max(250, exitDuration * 1000);

    const t1 = window.setTimeout(() => {
      if (cancelled) return;
      setPhase(1);
    }, Math.round(stepMs * 0.65));

    const t2 = window.setTimeout(() => {
      if (cancelled) return;
      setPhase(2);
      animate(threadProgress, 1, { duration: (stepMs * 1.4) / 1000, ease: 'easeInOut' });
    }, Math.round(stepMs * 1.55));

    const t3 = window.setTimeout(() => {
      if (cancelled) return;
      setPhase(3);
      animate(rotation, 180, { duration: (stepMs * 1.5) / 1000, ease: [0.22, 1, 0.36, 1] });
    }, Math.round(stepMs * 2.9));

    const t4 = window.setTimeout(() => {
      if (cancelled) return;
      setPhase(4);
      animate(threadProgress, 0, { duration: (stepMs * 0.9) / 1000, ease: 'easeIn' });
    }, Math.round(stepMs * 4.3));

    const t5 = window.setTimeout(() => {
      if (cancelled) return;
      setPhase(5);
      if (exitStyle === 'expand') {
        animate(maskRadius, 110, { duration: exitMs / 1000, ease: [0.22, 1, 0.36, 1] });
      }
    }, Math.round(stepMs * 5.1));

    const t6 = window.setTimeout(() => {
      if (cancelled) return;
      setPhase(6);
      setVisible(false);
      if (!completedRef.current) {
        completedRef.current = true;
        onComplete?.();
      }
    }, Math.round(stepMs * 5.1 + exitMs));

    return () => {
      cancelled = true;
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      window.clearTimeout(t3);
      window.clearTimeout(t4);
      window.clearTimeout(t5);
      window.clearTimeout(t6);
      if (lockScroll && fullscreen) {
        document.body.style.overflow = prevOverflow;
      }
    };
  }, [
    visible,
    showOncePerSession,
    lockScroll,
    fullscreen,
    prefersReducedMotion,
    stepDuration,
    exitDuration,
    exitStyle,
    threadProgress,
    rotation,
    maskRadius,
    onComplete,
  ]);

  if (!visible) return null;

  const isExiting = phase >= 5;
  const isRingExpanded = phase >= 1 && phase < 4;

  return (
    <motion.div
      aria-label="Loading workspace"
      role="status"
      className={
        fullscreen
          ? 'fixed inset-0 flex flex-col items-center justify-center'
          : 'relative flex h-full w-full flex-col items-center justify-center'
      }
      style={{
        zIndex,
        backgroundColor,
        color,
        WebkitMaskImage: exitStyle === 'expand' && isExiting ? maskImage : undefined,
        maskImage: exitStyle === 'expand' && isExiting ? maskImage : undefined,
      }}
      animate={
        isExiting && exitStyle !== 'expand'
          ? {
              opacity: 0,
              scale: exitStyle === 'scale' ? 0.92 : 1,
              y: exitStyle === 'slideUp' ? -24 : 0,
            }
          : { opacity: 1, scale: 1, y: 0 }
      }
      transition={{ duration: Math.max(0.2, exitDuration), ease: [0.22, 1, 0.36, 1] }}
    >
      <motion.svg
        width={size}
        height={size}
        viewBox={`0 0 ${size} ${size}`}
        style={{ rotate: rotation }}
        className="overflow-visible"
      >
        {/* Phase 0 center ripple */}
        {phase === 0 && (
          <motion.circle
            cx={cx}
            cy={cy}
            r={6}
            fill="none"
            stroke="currentColor"
            strokeWidth={1.5}
            initial={{ scale: 0.6, opacity: 0.85 }}
            animate={{ scale: 3.2, opacity: 0 }}
            transition={{ duration: 0.55, ease: 'easeOut' }}
            style={{ transformOrigin: `${cx}px ${cy}px` }}
          />
        )}

        {/* Star thread */}
        {starPath && (
          <motion.path
            d={starPath}
            fill="none"
            stroke="currentColor"
            strokeWidth={1.5}
            strokeOpacity={lineOpacity}
            strokeLinecap="round"
            strokeLinejoin="round"
            pathLength={1}
            style={{
              strokeDasharray: 1,
              strokeDashoffset: dashOffset,
            }}
          />
        )}

        {/* Sunburst rays in phase 3 */}
        {phase === 3 &&
          ringPoints.map((pt, idx) => (
            <motion.line
              key={`ray-${idx}`}
              x1={cx}
              y1={cy}
              x2={pt.x}
              y2={pt.y}
              stroke="currentColor"
              strokeWidth={1}
              strokeOpacity={lineOpacity * 0.7}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ duration: 0.25 }}
            />
          ))}

        {/* Ring dots */}
        {ringPoints.map((pt, idx) => (
          <motion.circle
            key={`dot-${idx}`}
            r={phase === 0 ? 5 : 4}
            fill="currentColor"
            initial={{ cx, cy, scale: 0.8 }}
            animate={{
              cx: isRingExpanded ? pt.x : cx,
              cy: isRingExpanded ? pt.y : cy,
              scale: phase >= 4 ? 0.6 : 1,
            }}
            transition={{
              duration: 0.38,
              delay: isRingExpanded ? idx * 0.025 : 0,
              ease: [0.22, 1, 0.36, 1],
            }}
          />
        ))}
      </motion.svg>
    </motion.div>
  );
}
