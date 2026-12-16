import { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { RefreshCw, X } from 'lucide-react';
import { BrandLogoMark } from '@/components/BrandPlaceholder';
import { IceLayer, type IceLayerController } from '@/components/ui/frozen-session';

export interface UpdateFreezeOverlayProps {
  open: boolean;
  durationSeconds?: number;
  iceColor?: string;
  onPrepareUpdate?: () => void | Promise<void>;
  onRestartNow: () => void | Promise<void>;
  onClose?: () => void;
}

type OverlayPhase = 'warning' | 'frozen' | 'shattering';

export function UpdateFreezeOverlay({
  open,
  durationSeconds = 5,
  iceColor = 'color-mix(in oklab, var(--corbel-primary) 16%, white)',
  onPrepareUpdate,
  onRestartNow,
  onClose,
}: UpdateFreezeOverlayProps) {
  const prefersReducedMotion = useReducedMotion();
  const [phase, setPhase] = useState<OverlayPhase>('warning');
  const [secondsLeft, setSecondsLeft] = useState(durationSeconds);
  const [frostLevel, setFrostLevel] = useState(0);
  const [restarting, setRestarting] = useState(false);

  const backRef = useRef<IceLayerController | null>(null);
  const frontRef = useRef<IceLayerController | null>(null);

  useEffect(() => {
    if (!open) {
      setPhase('warning');
      setSecondsLeft(durationSeconds);
      setFrostLevel(0);
      setRestarting(false);
      return;
    }

    setPhase('warning');
    setSecondsLeft(durationSeconds);
    setFrostLevel(0);
    setRestarting(false);

    if (onPrepareUpdate) {
      void Promise.resolve(onPrepareUpdate()).catch(() => undefined);
    }

    const totalMs = Math.max(1000, durationSeconds * 1000);
    const startedAt = performance.now();

    const interval = window.setInterval(() => {
      const elapsed = performance.now() - startedAt;
      const ratio = Math.min(1, elapsed / totalMs);
      setFrostLevel(ratio);
      setSecondsLeft(Math.max(0, Math.ceil((totalMs - elapsed) / 1000)));
      if (ratio >= 1) {
        window.clearInterval(interval);
        setPhase('frozen');
      }
    }, 50);

    return () => window.clearInterval(interval);
  }, [open, durationSeconds, onPrepareUpdate]);

  const handleRestartClick = useCallback(
    (clientX: number, clientY: number) => {
      if (restarting || phase !== 'frozen') return;
      setRestarting(true);
      setPhase('shattering');

      backRef.current?.breakIce(clientX, clientY);
      frontRef.current?.breakIce(clientX, clientY);

      const waitMs = prefersReducedMotion ? 300 : 1400;
      window.setTimeout(() => {
        void Promise.resolve(onRestartNow()).catch(() => {
          setRestarting(false);
        });
      }, waitMs);
    },
    [restarting, phase, prefersReducedMotion, onRestartNow]
  );

  const isBroken = phase === 'shattering';

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          role="dialog"
          aria-modal="true"
          aria-labelledby="edg-update-freeze-title"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: prefersReducedMotion ? 0.12 : 0.25 }}
          className="fixed inset-0 z-[10000] flex items-center justify-center p-4"
        >
          {/* Blurred viewport backdrop */}
          <div
            className="fixed inset-0"
            style={{
              backgroundColor: 'rgba(10, 14, 22, 0.42)',
              backdropFilter: `blur(${Math.round(frostLevel * 8)}px)`,
              WebkitBackdropFilter: `blur(${Math.round(frostLevel * 8)}px)`,
            }}
          />

          {/* Viewport IceLayer (backRef) */}
          <IceLayer
            frost={frostLevel}
            broken={isBroken}
            ice={iceColor}
            zIndex={1}
            className="pointer-events-none fixed inset-0"
            controllerRef={backRef}
          />

          {/* Center Update Modal Card with Front IceLayer directly on top */}
          <motion.div
            initial={{ scale: 0.96, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            exit={{ scale: 0.96, opacity: 0 }}
            className="relative z-10 w-full max-w-md overflow-hidden rounded-2xl border p-6 shadow-2xl"
            style={{
              borderColor: 'var(--corbel-border)',
              backgroundColor: 'var(--corbel-card)',
              color: 'var(--corbel-fg)',
            }}
          >
            {/* Card IceLayer (frontRef) */}
            <IceLayer
              frost={frostLevel}
              broken={isBroken}
              ice={iceColor}
              zIndex={20}
              className="pointer-events-none absolute inset-0"
              controllerRef={frontRef}
            />

            <div className="relative z-30 flex flex-col gap-4">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <span
                    className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border p-1.5"
                    style={{
                      borderColor: 'var(--corbel-border)',
                      backgroundColor: 'var(--corbel-card-elevated)',
                    }}
                  >
                    <BrandLogoMark className="h-7 w-7" />
                  </span>
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-wider" style={{ color: 'var(--corbel-muted-fg)' }}>
                      ELiteDev Garments
                    </p>
                    <h2 id="edg-update-freeze-title" className="text-base font-semibold tracking-tight">
                      {phase === 'warning'
                        ? 'Preparing update...'
                        : phase === 'frozen'
                          ? 'Update ready'
                          : 'Restarting...'}
                    </h2>
                  </div>
                </div>

                {onClose && phase === 'warning' && (
                  <button
                    type="button"
                    onClick={onClose}
                    aria-label="Cancel update"
                    className="flex h-8 w-8 items-center justify-center rounded-lg transition-colors duration-150 hover:bg-[var(--corbel-muted)]"
                  >
                    <X className="h-4 w-4" aria-hidden="true" />
                  </button>
                )}
              </div>

              <div
                className="rounded-xl border px-4 py-3 text-xs"
                style={{
                  borderColor: 'var(--corbel-border)',
                  backgroundColor: 'var(--corbel-muted)',
                }}
              >
                {phase === 'warning' ? (
                  <div className="flex items-center justify-between gap-3">
                    <span>Saving current session and preparing files...</span>
                    <span className="font-mono text-sm font-bold tabular-nums">
                      {secondsLeft}s
                    </span>
                  </div>
                ) : phase === 'frozen' ? (
                  <span>Update ready — click Restart Now to apply.</span>
                ) : (
                  <span>Applying update and restarting ELiteDev Garments...</span>
                )}
              </div>

              <div className="flex items-center justify-end gap-2">
                {onClose && phase !== 'shattering' && (
                  <button
                    type="button"
                    onClick={onClose}
                    className="corbel-btn-secondary h-9 min-h-0 px-3 text-xs"
                  >
                    Later
                  </button>
                )}
                <button
                  type="button"
                  disabled={phase !== 'frozen' || restarting}
                  onClick={(e) => handleRestartClick(e.clientX, e.clientY)}
                  className="corbel-btn-primary h-9 min-h-0 px-4 text-xs"
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 ${restarting ? 'animate-spin' : ''}`}
                    aria-hidden="true"
                  />
                  Restart Now
                </button>
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
