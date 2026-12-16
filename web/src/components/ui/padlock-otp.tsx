import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type ChangeEvent,
  type ClipboardEvent,
  type KeyboardEvent,
} from 'react';
import {
  motion,
  useMotionValue,
  useReducedMotion,
  useSpring,
  useTransform,
} from 'motion/react';

export type PadlockPhase =
  | 'closing'
  | 'idle'
  | 'checking'
  | 'set'
  | 'open'
  | 'wrong';

export interface PadlockOtpLabels {
  title?: string;
  description?: string;
  openTitle?: string;
  openDescription?: string;
  wrong?: string;
  accepted?: string;
  resend?: string;
}

export interface PadlockOtpProps {
  value: string;
  onValueChange: (next: string) => void;
  length?: number;
  expiresIn?: number;
  metal?: string;
  onVerify: (code: string) => boolean | Promise<boolean>;
  onOpen?: () => void;
  onResend?: () => void;
  labels?: PadlockOtpLabels;
  inputRef?: React.RefObject<HTMLInputElement | null>;
  className?: string;
}

interface ShackleProps {
  phase: PadlockPhase;
  metal: string;
  pullY: ReturnType<typeof useSpring>;
}

function Shackle({ phase, metal, pullY }: ShackleProps) {
  const isOpen = phase === 'open';
  const isWrong = phase === 'wrong';
  const shackleY = useTransform(pullY, [0, 28], [0, 12]);
  const gradId = useId();

  return (
    <motion.svg
      width="124"
      height="74"
      viewBox="0 0 124 74"
      className="mx-auto -mb-3 block overflow-visible"
      style={{ y: isOpen ? -16 : shackleY }}
      animate={{
        y: isOpen ? -18 : phase === 'closing' ? [-14, 0] : 0,
        rotate: isWrong ? [0, -5, 5, -4, 4, 0] : 0,
      }}
      transition={{
        type: 'spring',
        stiffness: 340,
        damping: 22,
      }}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={gradId} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor={`oklch(from ${metal} calc(l + 0.18) c h)`} />
          <stop offset="50%" stopColor={metal} />
          <stop offset="100%" stopColor={`oklch(from ${metal} calc(l - 0.14) c h)`} />
        </linearGradient>
      </defs>
      <path
        d="M 26 70 L 26 38 C 26 16 98 16 98 38 L 98 70"
        fill="none"
        stroke={`url(#${gradId})`}
        strokeWidth="14"
        strokeLinecap="round"
      />
      <path
        d="M 26 70 L 26 38 C 26 16 98 16 98 38 L 98 70"
        fill="none"
        stroke="rgba(255,255,255,0.28)"
        strokeWidth="3"
        strokeLinecap="round"
      />
    </motion.svg>
  );
}

interface WheelProps {
  digit: string;
  active: boolean;
  phase: PadlockPhase;
  metal: string;
  onFocusInput: () => void;
}

function Wheel({ digit, active, phase, metal, onFocusInput }: WheelProps) {
  const prefersReduced = useReducedMotion();
  const isWrong = phase === 'wrong';
  const isOpen = phase === 'open' || phase === 'set';

  return (
    <button
      type="button"
      onClick={onFocusInput}
      tabIndex={-1}
      className={`relative flex h-12 w-9 items-center justify-center overflow-hidden rounded-lg border text-lg font-bold tabular-nums transition-colors ${
        isWrong
          ? 'border-destructive bg-background/70 text-destructive'
          : active
            ? 'border-ring bg-background/70 text-foreground ring-2 ring-ring/30'
            : isOpen
              ? 'border-input bg-accent text-accent-foreground'
              : 'border-input bg-background/70 text-foreground'
      }`}
      style={
        active && !isWrong
          ? { borderColor: metal }
          : undefined
      }
      aria-hidden="true"
    >
      <motion.span
        key={digit || 'empty'}
        initial={prefersReduced ? false : { y: -12, opacity: 0.3 }}
        animate={{ y: 0, opacity: 1 }}
        transition={{ duration: prefersReduced ? 0 : 0.14, ease: 'easeOut' }}
      >
        {digit ? '•' : ''}
      </motion.span>
      {!digit && (
        <span
          className="h-1.5 w-1.5 rounded-full opacity-35"
          style={{ backgroundColor: 'currentColor' }}
        />
      )}
    </button>
  );
}

export function PadlockOtp({
  value,
  onValueChange,
  length = 6,
  expiresIn = 300,
  metal = 'var(--color-primary)',
  onVerify,
  onOpen,
  onResend,
  labels,
  inputRef: externalRef,
  className = '',
}: PadlockOtpProps) {
  const prefersReduced = useReducedMotion();
  const internalRef = useRef<HTMLInputElement | null>(null);
  const resolvedRef = externalRef ?? internalRef;

  const [phase, setPhase] = useState<PadlockPhase>('closing');
  const [focused, setFocused] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState(expiresIn);

  const dragY = useMotionValue(0);
  const pullY = useSpring(dragY, { stiffness: 320, damping: 24 });

  useEffect(() => {
    const t = window.setTimeout(() => {
      setPhase('idle');
      resolvedRef.current?.focus();
    }, prefersReduced ? 50 : 280);
    return () => window.clearTimeout(t);
  }, [prefersReduced, resolvedRef]);

  useEffect(() => {
    if (expiresIn <= 0) return;
    setSecondsLeft(expiresIn);
    const id = window.setInterval(() => {
      setSecondsLeft((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(id);
  }, [expiresIn]);

  const submitCode = useCallback(
    async (code: string) => {
      if (phase === 'checking' || phase === 'open') return;
      setPhase('checking');
      try {
        const ok = await onVerify(code);
        if (ok) {
          setPhase('set');
          window.setTimeout(() => {
            setPhase('open');
            onOpen?.();
          }, prefersReduced ? 60 : 220);
        } else {
          setPhase('wrong');
          window.setTimeout(() => {
            onValueChange('');
            setPhase('idle');
            resolvedRef.current?.focus();
          }, prefersReduced ? 220 : 620);
        }
      } catch {
        setPhase('wrong');
        window.setTimeout(() => {
          onValueChange('');
          setPhase('idle');
          resolvedRef.current?.focus();
        }, 620);
      }
    },
    [phase, onVerify, onOpen, onValueChange, prefersReduced, resolvedRef]
  );

  const handleChange = (e: ChangeEvent<HTMLInputElement>) => {
    const cleaned = e.target.value.replace(/\D/g, '').slice(0, length);
    onValueChange(cleaned);
    if (cleaned.length === length) {
      void submitCode(cleaned);
    }
  };

  const handlePaste = (e: ClipboardEvent<HTMLInputElement>) => {
    const pasted = e.clipboardData.getData('text').replace(/\D/g, '').slice(0, length);
    if (!pasted) return;
    e.preventDefault();
    onValueChange(pasted);
    if (pasted.length === length) {
      void submitCode(pasted);
    }
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' && value.length === length) {
      e.preventDefault();
      void submitCode(value);
    }
  };

  const mins = Math.floor(secondsLeft / 60);
  const secs = String(secondsLeft % 60).padStart(2, '0');
  const isOpen = phase === 'open';
  const isWrong = phase === 'wrong';
  const isAccepted = phase === 'set' || phase === 'open';

  return (
    <div className={`flex w-full max-w-sm flex-col items-center ${className}`}>
      <Shackle phase={phase} metal={metal} pullY={pullY} />

      {/* Padlock Body */}
      <motion.div
        drag={!isOpen && !prefersReduced ? 'y' : false}
        dragConstraints={{ top: 0, bottom: 26 }}
        dragElastic={0.25}
        onDrag={(_, info) => dragY.set(Math.max(0, info.offset.y))}
        onDragEnd={() => dragY.set(0)}
        animate={{
          x: isWrong && !prefersReduced ? [0, -8, 8, -6, 6, 0] : 0,
        }}
        transition={{ duration: 0.35 }}
        onClick={() => resolvedRef.current?.focus()}
        className="relative z-10 w-full cursor-text rounded-2xl border border-input bg-popover/80 p-6 text-popover-foreground shadow-2xl backdrop-blur-xl"
      >
        <div className="text-center">
          <h2 className="text-base font-bold tracking-tight">
            {isOpen ? labels?.openTitle || 'Unlocked' : labels?.title || 'Workspace Locked'}
          </h2>
          <p className="mt-1 text-xs opacity-75">
            {isOpen
              ? labels?.openDescription || 'Welcome back.'
              : labels?.description || 'Enter your 6-digit PIN to unlock.'}
          </p>
        </div>

        {/* Hidden Numeric Input */}
        <input
          ref={resolvedRef}
          type="password"
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={length}
          value={value}
          onChange={handleChange}
          onPaste={handlePaste}
          onKeyDown={handleKeyDown}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          aria-label="6-digit workspace lock PIN"
          className="sr-only"
        />

        {/* 6 Spinning Number Wheels */}
        <div className="mt-5 flex items-center justify-center gap-2">
          {Array.from({ length }).map((_, idx) => (
            <Wheel
              key={idx}
              digit={value[idx] || ''}
              active={focused && value.length === idx}
              phase={phase}
              metal={metal}
              onFocusInput={() => resolvedRef.current?.focus()}
            />
          ))}
        </div>

        {/* Status Line */}
        <div className="mt-4 min-h-5 text-center text-xs font-medium">
          {isWrong && (
            <span className="text-destructive">
              {labels?.wrong || 'Incorrect PIN. Try again.'}
            </span>
          )}
          {isAccepted && (
            <span style={{ color: 'var(--corbel-success)' }}>
              {labels?.accepted || 'PIN accepted'}
            </span>
          )}
          {!isWrong && !isAccepted && (
            <span className="opacity-65 tabular-nums">
              {phase === 'checking'
                ? 'Checking PIN...'
                : `Session timer ${mins}:${secs}`}
            </span>
          )}
        </div>

        {onResend && !isOpen && (
          <div className="mt-3 border-t border-input pt-3 text-center">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onResend();
              }}
              className="text-xs font-medium underline opacity-75 hover:opacity-100"
            >
              {labels?.resend || 'Sign out instead'}
            </button>
          </div>
        )}
      </motion.div>
    </div>
  );
}
