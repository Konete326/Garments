export const DEFAULT_LOCK_PIN = '123456';

const LOCK_PIN_PREFIX = 'edg_lock_pin_';

function storageKey(userKey?: string): string {
  const normalized = (userKey || 'default').trim().toLowerCase() || 'default';
  return `${LOCK_PIN_PREFIX}${normalized}`;
}

export function hasCustomLockPin(userKey?: string): boolean {
  try {
    const raw = window.localStorage.getItem(storageKey(userKey));
    return Boolean(raw && /^\d{6}$/.test(raw));
  } catch {
    return false;
  }
}

export function getLockPin(userKey?: string): string {
  try {
    const raw = window.localStorage.getItem(storageKey(userKey));
    if (raw && /^\d{6}$/.test(raw)) return raw;
  } catch {
    // Fallback to default PIN
  }
  return DEFAULT_LOCK_PIN;
}

export function setLockPin(userKey: string | undefined, pin: string): boolean {
  const trimmed = pin.trim();
  if (!/^\d{6}$/.test(trimmed)) return false;
  try {
    window.localStorage.setItem(storageKey(userKey), trimmed);
    return true;
  } catch {
    return false;
  }
}

export function verifyLockPin(userKey: string | undefined, code: string): boolean {
  const trimmed = code.trim();
  if (!/^\d{6}$/.test(trimmed)) return false;
  return trimmed === getLockPin(userKey);
}
