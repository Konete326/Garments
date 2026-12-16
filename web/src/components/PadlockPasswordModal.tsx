import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import {
  AnimatePresence,
  motion,
  useMotionValue,
  useReducedMotion,
  useSpring,
} from 'motion/react';
import { Check, Eye, EyeOff, Loader2, XCircle } from 'lucide-react';

export interface PadlockPasswordModalProps {
  open: boolean;
  title: string;
  description: string;
  onVerify: (password: string) => Promise<boolean>;
  onVerified: (password: string) => void;
  onCancel: () => void;
  metal?: string;
}

type PadlockPhase = 'closing' | 'idle' | 'checking' | 'open' | 'wrong';

function resist(delta: number, limit = 26): number {
  const sign = delta < 0 ? -1 : 1;
  const abs = Math.abs(delta);
  return sign * ((limit * abs) / (abs + limit * 1.4));
}

interface ShackleProps {
  phase: PadlockPhase;
  metal: string;
  pullX: ReturnType<typeof useSpring>;
  pullY: ReturnType<typeof useSpring>;
}

function Shackle({ phase, metal, pullX, pullY }: ShackleProps) {
  const prefersReduced = useReducedMotion();
  const gradId = useId();
  const isOpen = phase === 'open';
  const isWrong = phase === 'wrong';

  return (
    <div
      className="pointer-events-none absolute inset-x-0 top-0 flex justify-center"
      aria-hidden="true"
    >
      {/* Left & right metallic collars at the shackle entry */}
      <div className="relative flex justify-center">
        <span
          className="absolute top-[116px] z-20 -ml-[90px] h-3.5 w-9 rounded-full border border-white/20 shadow-inner"
          style={{
            background: `linear-gradient(180deg, oklch(from ${metal} calc(l + 0.14) c h), oklch(from ${metal} calc(l - 0.12) c h))`,
          }}
        />
        <span
          className="absolute top-[116px] z-20 ml-[54px] h-3.5 w-9 rounded-full border border-white/20 shadow-inner"
          style={{
            background: `linear-gradient(180deg, oklch(from ${metal} calc(l + 0.14) c h), oklch(from ${metal} calc(l - 0.12) c h))`,
          }}
        />

        <motion.svg
          width="182"
          height="226"
          viewBox="0 0 182 226"
          className="overflow-visible"
          style={{
            x: pullX,
            y: pullY,
            transformOrigin: '163px 144px',
          }}
          animate={
            isOpen
              ? {
                  y: -26,
                  rotate: prefersReduced ? 0 : -38,
                }
              : isWrong && !prefersReduced
                ? {
                    y: [0, -5, 0, -4, 0],
                    rotate: [0, -3, 3, -2, 2, 0],
                  }
                : phase === 'closing' && !prefersReduced
                  ? { y: [-18, 0], rotate: 0 }
                  : { y: 0, rotate: 0 }
          }
          transition={
            isOpen
              ? { type: 'spring', stiffness: 260, damping: 18 }
              : isWrong
                ? { duration: 0.45 }
                : { type: 'spring', stiffness: 320, damping: 22 }
          }
        >
          <defs>
            <linearGradient id={gradId} x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor={`oklch(from ${metal} calc(l + 0.2) c h)`} />
              <stop offset="48%" stopColor={metal} />
              <stop offset="100%" stopColor={`oklch(from ${metal} calc(l - 0.16) c h)`} />
            </linearGradient>
          </defs>
          <path
            d="M19 144V88a72 72 0 0 1 144 0V222"
            fill="none"
            stroke={`url(#${gradId})`}
            strokeWidth="22"
            strokeLinecap="round"
          />
          <path
            d="M19 144V88a72 72 0 0 1 144 0V222"
            fill="none"
            stroke="rgba(255,255,255,0.28)"
            strokeWidth="4.5"
            strokeLinecap="round"
          />
        </motion.svg>
      </div>
    </div>
  );
}

export function PadlockPasswordModal({
  open,
  title,
  description,
  onVerify,
  onVerified,
  onCancel,
  metal = 'var(--corbel-primary)',
}: PadlockPasswordModalProps) {
  const prefersReduced = useReducedMotion();
  const titleId = useId();
  const passwordInputId = useId();
  const inputRef = useRef<HTMLInputElement | null>(null);

  const [phase, setPhase] = useState<PadlockPhase>('closing');
  const [password, setPassword] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [touched, setTouched] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);

  const rawPullX = useMotionValue(0);
  const rawPullY = useMotionValue(0);
  const pullX = useSpring(rawPullX, { stiffness: 340, damping: 24 });
  const pullY = useSpring(rawPullY, { stiffness: 340, damping: 24 });
  const dragOriginRef = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    if (!open) return;
    setPassword('');
    setShowPw(false);
    setTouched(false);
    setErrorText(null);
    setPhase('closing');

    const t = window.setTimeout(() => {
      setPhase('idle');
      inputRef.current?.focus();
    }, prefersReduced ? 40 : 260);

    return () => window.clearTimeout(t);
  }, [open, prefersReduced]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape' && phase !== 'checking' && phase !== 'open') {
        e.preventDefault();
        onCancel();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, phase, onCancel]);

  const handleCardPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (phase === 'open' || phase === 'checking') return;
    const target = e.target as HTMLElement;
    if (target.closest('input, button, label')) return;
    dragOriginRef.current = { x: e.clientX, y: e.clientY };
  };

  const handleCardPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!dragOriginRef.current || prefersReduced) return;
    rawPullX.set(resist(e.clientX - dragOriginRef.current.x, 12));
    rawPullY.set(resist(Math.max(0, e.clientY - dragOriginRef.current.y), 24));
  };

  const handleCardPointerUp = () => {
    dragOriginRef.current = null;
    rawPullX.set(0);
    rawPullY.set(0);
  };

  const handleSubmit = useCallback(
    async (e?: FormEvent<HTMLFormElement>) => {
      e?.preventDefault();
      if (phase === 'checking' || phase === 'open') return;
      setTouched(true);
      if (!password.trim()) {
        setErrorText('Password is required.');
        inputRef.current?.focus();
        return;
      }

      setErrorText(null);
      setPhase('checking');
      try {
        const ok = await onVerify(password);
        if (ok) {
          setPhase('open');
          window.setTimeout(
            () => {
              onVerified(password);
            },
            prefersReduced ? 150 : 650
          );
        } else {
          setPhase('wrong');
          setErrorText('Incorrect password. Try again.');
          window.setTimeout(
            () => {
              setPhase('idle');
              inputRef.current?.focus();
              inputRef.current?.select();
            },
            prefersReduced ? 250 : 1000
          );
        }
      } catch {
        setPhase('wrong');
        setErrorText('Incorrect password. Try again.');
        window.setTimeout(
          () => {
            setPhase('idle');
            inputRef.current?.focus();
          },
          prefersReduced ? 250 : 1000
        );
      }
    },
    [phase, password, onVerify, onVerified, prefersReduced]
  );

  const handleInputKeyDown = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      void handleSubmit();
    }
  };

  const isOpen = phase === 'open';
  const isWrong = phase === 'wrong';
  const isChecking = phase === 'checking';
  const showEmptyError = touched && !password.trim() && !errorText;

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: prefersReduced ? 0.1 : 0.2 }}
          onPointerDown={(e) => {
            if (e.target === e.currentTarget && !isChecking && !isOpen) {
              onCancel();
            }
          }}
          className="fixed inset-0 z-[90] flex items-center justify-center bg-black/40 px-4 pb-16 backdrop-blur-md"
        >
          <div
            className="relative w-[392px] max-w-full pt-[122px]"
            onPointerDown={handleCardPointerDown}
            onPointerMove={handleCardPointerMove}
            onPointerUp={handleCardPointerUp}
            onPointerCancel={handleCardPointerUp}
          >
            <Shackle phase={phase} metal={metal} pullX={pullX} pullY={pullY} />

            <motion.div
              animate={
                isWrong && !prefersReduced
                  ? { x: [0, -9, 9, -7, 7, -4, 4, 0] }
                  : { x: 0 }
              }
              transition={{ duration: 0.45 }}
              className="relative z-10 rounded-[22px] border border-input bg-popover/90 px-7 pt-6 pb-5 text-popover-foreground shadow-2xl backdrop-blur-xl"
            >
              <div className="text-center">
                <h2 id={titleId} className="text-base font-bold tracking-tight">
                  {isOpen ? 'Unlocked' : title}
                </h2>
                <p className="mt-1 text-xs opacity-75">
                  {isOpen ? 'Verified.' : description}
                </p>
              </div>

              <form onSubmit={(e) => void handleSubmit(e)} className="mt-4 flex flex-col gap-3" noValidate>
                <div className="flex flex-col gap-1.5">
                  <label htmlFor={passwordInputId} className="text-xs font-medium">
                    Sign-in Password *
                  </label>
                  <div className="relative">
                    <input
                      ref={inputRef}
                      id={passwordInputId}
                      type={showPw ? 'text' : 'password'}
                      value={password}
                      disabled={isChecking || isOpen}
                      aria-invalid={Boolean(isWrong || errorText || showEmptyError)}
                      onChange={(e) => {
                        setPassword(e.target.value);
                        setTouched(true);
                        if (errorText) setErrorText(null);
                      }}
                      onBlur={() => setTouched(true)}
                      onKeyDown={handleInputKeyDown}
                      placeholder="Enter your password"
                      className={`corbel-input pr-10 ${
                        isWrong || errorText || showEmptyError
                          ? 'border-destructive ring-1 ring-destructive/40'
                          : ''
                      }`}
                    />
                    <button
                      type="button"
                      onClick={() => setShowPw((prev) => !prev)}
                      disabled={isChecking || isOpen}
                      aria-label={showPw ? 'Hide password' : 'Show password'}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-1 opacity-70 hover:opacity-100"
                    >
                      {showPw ? (
                        <EyeOff className="h-4 w-4" aria-hidden="true" />
                      ) : (
                        <Eye className="h-4 w-4" aria-hidden="true" />
                      )}
                    </button>
                  </div>
                  {(errorText || showEmptyError) && (
                    <p className="text-[11px] font-medium text-destructive">
                      {errorText || 'Password is required.'}
                    </p>
                  )}
                </div>

                {/* Bottom Status + Actions */}
                <div className="mt-1 flex items-center justify-between gap-2 pt-1">
                  <div className="flex min-w-0 items-center gap-1.5 text-xs font-medium">
                    {isChecking && (
                      <>
                        <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" style={{ color: metal }} />
                        <span className="truncate opacity-80">Checking...</span>
                      </>
                    )}
                    {isWrong && (
                      <>
                        <XCircle className="h-3.5 w-3.5 shrink-0 text-destructive" />
                        <span className="truncate text-destructive">Incorrect password</span>
                      </>
                    )}
                    {isOpen && (
                      <>
                        <Check className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--corbel-success)' }} />
                        <span className="truncate" style={{ color: 'var(--corbel-success)' }}>
                          Password accepted
                        </span>
                      </>
                    )}
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    <button
                      type="button"
                      disabled={isChecking || isOpen}
                      onClick={onCancel}
                      className="corbel-btn-secondary h-9 min-h-0 px-3 text-xs"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={isChecking || isOpen || !password.trim()}
                      className="corbel-btn-primary h-9 min-h-0 px-4 text-xs font-semibold disabled:opacity-50"
                    >
                      {isChecking ? 'Verifying...' : 'Unlock'}
                    </button>
                  </div>
                </div>
              </form>
            </motion.div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
