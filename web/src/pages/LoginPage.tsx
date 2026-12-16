import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Eye, EyeOff, Loader2, Lock, Moon, Sun, User } from 'lucide-react';
import { motion, useReducedMotion } from 'motion/react';
import { ApiError, loginWithCredentials, type AuthUser } from '@/lib/api';
import { BrandLogoMark } from '@/components/BrandPlaceholder';
import { ThermalPrinter } from '@/components/ui/thermal-printer';
import {
  hasValidationErrors,
  validateEmail,
  validatePassword,
  validateRequiredText,
} from '@/lib/validation';

export interface LoginPageProps {
  effectiveDark: boolean;
  onToggleDark: () => void;
  onLoginSuccess: (user: AuthUser) => void;
}

const LOGIN_RECEIPT_LINES: string[] = [
  '# ELiteDev Garments',
  '^ PKR · Asia/Karachi',
  '=',
  'Bill #EDG-1042 | Walk-in',
  '-',
  'Cotton Kurta (M) | Rs 2,450',
  'Denim Slim (32) | Rs 3,200',
  '-',
  '* Paid · JazzCash | Rs 5,650',
  '=',
];

export function LoginPage({ effectiveDark, onToggleDark, onLoginSuccess }: LoginPageProps) {
  const prefersReducedMotion = useReducedMotion();
  const [demoPrintKey, setDemoPrintKey] = useState(0);
  const tearTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (tearTimerRef.current !== null) {
        window.clearTimeout(tearTimerRef.current);
      }
    };
  }, []);

  const handleDemoTear = () => {
    if (tearTimerRef.current !== null) {
      window.clearTimeout(tearTimerRef.current);
    }
    tearTimerRef.current = window.setTimeout(() => {
      tearTimerRef.current = null;
      setDemoPrintKey((k) => k + 1);
    }, 1400);
  };
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [touched, setTouched] = useState<{ username: boolean; password: boolean }>({
    username: false,
    password: false,
  });
  const [submitted, setSubmitted] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const usernameError = username.includes('@')
    ? validateEmail(username, true)
    : validateRequiredText(username, 'Username or email', 3);
  const passwordError = validatePassword(password, true, 6);

  const showUsernameError = (touched.username || submitted) && Boolean(usernameError);
  const showPasswordError = (touched.password || submitted) && Boolean(passwordError);
  const formInvalid = hasValidationErrors({ username: usernameError, password: passwordError });

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setSubmitted(true);
    setTouched({ username: true, password: true });
    if (formInvalid) {
      return;
    }

    const trimmedUser = username.trim();
    setSubmitting(true);
    setError(null);
    try {
      const user = await loginWithCredentials(trimmedUser, password);
      onLoginSuccess(user);
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError('Could not reach the store server. Check that the API is running.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="flex min-h-svh w-full flex-col lg:grid lg:grid-cols-12"
      style={{ backgroundColor: 'var(--corbel-bg)', color: 'var(--corbel-fg)' }}
    >
      {/* Form Column (first on mobile) */}
      <div className="order-1 flex flex-1 flex-col justify-between p-5 sm:p-8 lg:col-span-5 lg:p-12">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <span
              className="flex h-10 w-10 items-center justify-center rounded-xl border p-1"
              style={{
                borderColor: 'var(--corbel-border)',
                backgroundColor: 'var(--corbel-card-elevated)',
              }}
            >
              <img
                src="/brand-logo.png"
                alt="ELiteDev Garments"
                className="h-full w-full object-contain"
              />
            </span>
            <div>
              <p className="text-sm font-semibold tracking-tight">ELiteDev Garments</p>
              <p className="text-xs" style={{ color: 'var(--corbel-muted-fg)' }}>
                Garments POS
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onToggleDark}
            aria-label={effectiveDark ? 'Switch to light mode' : 'Switch to dark mode'}
            className="corbel-btn-secondary h-9 min-h-0 w-9 px-0"
          >
            {effectiveDark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>
        </div>

        <div className="mx-auto my-8 w-full max-w-sm">
          <h1 className="text-2xl font-semibold tracking-tight">Sign in</h1>
          <p className="mt-1.5 text-sm" style={{ color: 'var(--corbel-muted-fg)' }}>
            Enter your email or username to open billing and stock.
          </p>

          <form onSubmit={handleSubmit} className="mt-6 flex flex-col gap-4" noValidate>
            {error && (
              <div
                role="alert"
                className="rounded-xl border px-3.5 py-2.5 text-sm"
                style={{
                  backgroundColor: 'var(--corbel-danger-bg)',
                  borderColor: 'var(--corbel-danger)',
                  color: 'var(--corbel-danger)',
                }}
              >
                {error}
              </div>
            )}

            <div className="corbel-field flex flex-col gap-1.5">
              <label htmlFor="login-username" className="text-xs font-medium">
                Username or email <span style={{ color: 'var(--corbel-danger)' }}>*</span>
              </label>
              <div className="relative">
                <User
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2"
                  style={{ color: 'var(--corbel-muted-fg)' }}
                  aria-hidden="true"
                />
                <input
                  id="login-username"
                  name="username"
                  type="text"
                  autoComplete="username"
                  required
                  minLength={3}
                  value={username}
                  aria-invalid={showUsernameError}
                  aria-describedby={showUsernameError ? 'login-username-err' : undefined}
                  onChange={(e) => {
                    setUsername(e.target.value);
                    if (!touched.username) setTouched((prev) => ({ ...prev, username: true }));
                    if (error) setError(null);
                  }}
                  onBlur={() => setTouched((prev) => ({ ...prev, username: true }))}
                  onKeyDown={(e) => {
                    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                  }}
                  placeholder="admin@elitedevgarments.pk"
                  className="corbel-input pl-9"
                  style={showUsernameError ? { borderColor: 'var(--corbel-danger)' } : undefined}
                />
              </div>
              {showUsernameError && (
                <span
                  id="login-username-err"
                  role="alert"
                  className="text-[11px]"
                  style={{ color: 'var(--corbel-danger)' }}
                >
                  {usernameError}
                </span>
              )}
            </div>

            <div className="corbel-field flex flex-col gap-1.5">
              <label htmlFor="login-password" className="text-xs font-medium">
                Password <span style={{ color: 'var(--corbel-danger)' }}>*</span>
              </label>
              <div className="relative">
                <Lock
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2"
                  style={{ color: 'var(--corbel-muted-fg)' }}
                  aria-hidden="true"
                />
                <input
                  id="login-password"
                  name="password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  required
                  value={password}
                  aria-invalid={showPasswordError}
                  aria-describedby={showPasswordError ? 'login-password-err' : undefined}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    if (!touched.password) setTouched((prev) => ({ ...prev, password: true }));
                    if (error) setError(null);
                  }}
                  onBlur={() => setTouched((prev) => ({ ...prev, password: true }))}
                  onKeyDown={(e) => {
                    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                  }}
                  placeholder="Enter your password"
                  className="corbel-input pl-9 pr-10"
                  style={showPasswordError ? { borderColor: 'var(--corbel-danger)' } : undefined}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute right-2 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-md transition-colors duration-150 hover:bg-[var(--corbel-muted)]"
                  style={{ color: 'var(--corbel-muted-fg)' }}
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
              {showPasswordError && (
                <span
                  id="login-password-err"
                  role="alert"
                  className="text-[11px]"
                  style={{ color: 'var(--corbel-danger)' }}
                >
                  {passwordError}
                </span>
              )}
            </div>

            <button
              type="submit"
              disabled={submitting || (submitted && formInvalid)}
              className="corbel-btn-primary mt-2 h-11 w-full"
            >
              {submitting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  Signing in...
                </>
              ) : (
                'Sign in'
              )}
            </button>
          </form>
        </div>

        <p className="text-xs" style={{ color: 'var(--corbel-muted-fg)' }}>
          PKR · Asia/Karachi (PKT) · Cash, Card, JazzCash, Easypaisa, Raast &amp; Bank Transfer
        </p>
      </div>

      {/* Studio Showcase Panel (desktop) */}
      <div
        className="order-2 hidden flex-col justify-between overflow-hidden border-l p-10 lg:col-span-7 lg:flex xl:p-12"
        style={{
          backgroundColor: 'var(--corbel-card)',
          borderColor: 'var(--corbel-border)',
          color: 'var(--corbel-fg)',
        }}
      >
        <div
          className="flex items-center justify-between text-xs"
          style={{ color: 'var(--corbel-muted-fg)' }}
        >
          <span className="inline-flex items-center gap-2 font-medium" style={{ color: 'var(--corbel-fg)' }}>
            <BrandLogoMark className="h-5 w-5" />
            ELiteDev Garments
          </span>
          <span className="tabular-nums">PKR · Asia/Karachi</span>
        </div>

        <div className="my-auto flex flex-col items-center gap-6 py-4 text-center">
          <motion.div
            initial={prefersReducedMotion ? false : { opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
            className="flex max-w-md flex-col items-center space-y-2.5"
          >
            <div
              className="flex h-12 w-12 items-center justify-center rounded-2xl border shadow-sm"
              style={{
                backgroundColor: 'var(--corbel-bg)',
                borderColor: 'var(--corbel-border)',
              }}
            >
              <BrandLogoMark className="h-7 w-7" />
            </div>
            <h2 className="text-3xl font-semibold tracking-tight">
              Built for the counter.
            </h2>
            <p
              className="text-sm leading-relaxed"
              style={{ color: 'var(--corbel-muted-fg)' }}
            >
              Fast garment billing, real-time stock, and clean thermal receipts.
            </p>
          </motion.div>

          <motion.div
            initial={prefersReducedMotion ? false : { opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.45, delay: 0.08, ease: [0.16, 1, 0.3, 1] }}
            className="flex w-full justify-center"
          >
            <ThermalPrinter
              lines={LOGIN_RECEIPT_LINES}
              model="EDG-80"
              caption="ELITEDEV POS PRINTER"
              logoSrc="/brand-logo.png"
              autoTear={prefersReducedMotion ? 0 : 4500}
              printKey={demoPrintKey}
              onTear={handleDemoTear}
            />
          </motion.div>
        </div>

        <div
          className="flex items-center justify-between border-t pt-4 text-xs"
          style={{
            borderColor: 'var(--corbel-border)',
            color: 'var(--corbel-muted-fg)',
          }}
        >
          <span>Offline-ready POS · Multi-branch sync</span>
          <span style={{ color: 'var(--corbel-primary)' }}>80mm Thermal</span>
        </div>
      </div>
    </div>
  );
}
