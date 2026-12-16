import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { PadlockOtp } from '@/components/ui/padlock-otp';
import { hasCustomLockPin, verifyLockPin } from '@/lib/screenLock';

export interface ScreenLockOverlayProps {
  locked: boolean;
  userKey?: string;
  userName?: string;
  onUnlock: () => void;
  onSignOut: () => void;
}

export function ScreenLockOverlay({
  locked,
  userKey,
  userName,
  onUnlock,
  onSignOut,
}: ScreenLockOverlayProps) {
  const prefersReduced = useReducedMotion();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [code, setCode] = useState('');
  const [round, setRound] = useState(0);

  useEffect(() => {
    if (locked) {
      setCode('');
      setRound((prev) => prev + 1);
      const t = window.setTimeout(() => {
        inputRef.current?.focus();
      }, 60);
      return () => window.clearTimeout(t);
    }
    return undefined;
  }, [locked]);

  const custom = hasCustomLockPin(userKey);

  return (
    <AnimatePresence>
      {locked && (
        <motion.div
          role="dialog"
          aria-modal="true"
          aria-label="Workspace Locked"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: prefersReduced ? 0.1 : 0.22 }}
          className="fixed inset-0 z-[90] flex items-center justify-center p-4"
          style={{
            backgroundColor: 'color-mix(in srgb, var(--corbel-bg) 72%, transparent)',
            backdropFilter: 'blur(12px)',
          }}
        >
          <PadlockOtp
            key={round}
            inputRef={inputRef}
            value={code}
            onValueChange={setCode}
            length={6}
            expiresIn={300}
            metal="var(--corbel-primary)"
            onVerify={(val) => verifyLockPin(userKey, val)}
            onOpen={() => {
              window.setTimeout(onUnlock, prefersReduced ? 150 : 700);
            }}
            onResend={onSignOut}
            labels={{
              title: 'Workspace Locked',
              description: custom
                ? `Locked by ${userName || 'Operator'}. Enter your 6-digit PIN.`
                : 'Enter your 6-digit PIN to unlock (default: 123456)',
              openTitle: 'Unlocked',
              openDescription: 'Welcome back.',
              wrong: 'Incorrect PIN. Try again.',
              accepted: 'PIN accepted',
              resend: 'Sign out instead',
            }}
          />
        </motion.div>
      )}
    </AnimatePresence>
  );
}
