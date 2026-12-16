/* ==========================================================================
   Real-Time Form Validation & Sanitization Helpers (Pakistan-First)
   - Used across Login, Settings, Customers, Suppliers, Items, Expenses, etc.
   - Pure functions returning `string | null` (null = valid)
   ========================================================================== */

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/**
 * Strips invalid characters as the user types a Pakistani phone number.
 * Keeps digits, a single leading `+`, `-`, and spaces; caps length at 16.
 */
export function sanitizePakistanPhoneInput(raw: string): string {
  const trimmedStart = raw.replace(/^\s+/, '');
  const hasLeadingPlus = trimmedStart.startsWith('+');
  const cleanedBody = trimmedStart.replace(/[^0-9\s-]/g, '');
  const combined = `${hasLeadingPlus ? '+' : ''}${cleanedBody}`;
  return combined.slice(0, 16);
}

/**
 * Validates Pakistani mobile (`03XX-XXXXXXX` / `+92 3XX XXXXXXX`)
 * and Pakistani landline (`0XX-XXXXXXX` / `+92 XX XXXXXXX`) numbers.
 */
export function validatePakistanPhone(value: string, required = false): string | null {
  const trimmed = value.trim();
  if (!trimmed) {
    return required ? 'Phone number is required.' : null;
  }

  // Normalize to digits with optional leading +
  const compact = trimmed.replace(/[\s-]/g, '');
  if (!/^\+?\d+$/.test(compact)) {
    return 'Enter a valid Pakistan number (e.g. 0300-1234567 or +92 300 1234567).';
  }

  // Pakistani mobile: 03XXXXXXXXX (11 digits) or +923XXXXXXXXX (13 chars) or 923XXXXXXXXX (12 digits)
  const isMobile =
    /^03\d{9}$/.test(compact) ||
    /^\+923\d{9}$/.test(compact) ||
    /^923\d{9}$/.test(compact);

  // Pakistani landline: 0[2-9]X XXXXXXX (9-11 digits total) or +92[2-9]X XXXXXXX (11-13 chars)
  const isLandline =
    /^0[2-9]\d{7,9}$/.test(compact) ||
    /^\+92[2-9]\d{7,9}$/.test(compact) ||
    /^92[2-9]\d{7,9}$/.test(compact);

  if (!isMobile && !isLandline) {
    return 'Enter a valid Pakistan number (e.g. 0300-1234567 or +92 300 1234567).';
  }
  return null;
}

/**
 * Validates an email address. Returns null when optional & empty.
 */
export function validateEmail(value: string, required = false): string | null {
  const trimmed = value.trim();
  if (!trimmed) {
    return required ? 'Email address is required.' : null;
  }
  if (!EMAIL_RE.test(trimmed)) {
    return 'Enter a valid email address (e.g. name@example.com).';
  }
  return null;
}

/**
 * Validates a required text field with minimum length.
 */
export function validateRequiredText(value: string, label: string, minLen = 2): string | null {
  const trimmed = value.trim();
  if (!trimmed) {
    return `${label} is required.`;
  }
  if (trimmed.length < minLen) {
    return `${label} must be at least ${minLen} characters.`;
  }
  return null;
}

/**
 * Validates a non-negative number (>= 0). Returns null when optional & empty.
 */
export function validateNonNegativeNumber(
  value: string,
  label: string,
  required = false
): string | null {
  const trimmed = value.trim();
  if (!trimmed) {
    return required ? `${label} is required.` : null;
  }
  const num = Number(trimmed);
  if (!Number.isFinite(num) || num < 0) {
    return `${label} must be 0 or greater.`;
  }
  return null;
}

/**
 * Validates a strictly positive number (> 0). Returns null when optional & empty.
 */
export function validatePositiveNumber(
  value: string,
  label: string,
  required = false
): string | null {
  const trimmed = value.trim();
  if (!trimmed) {
    return required ? `${label} is required.` : null;
  }
  const num = Number(trimmed);
  if (!Number.isFinite(num) || num <= 0) {
    return `${label} must be greater than 0.`;
  }
  return null;
}

/**
 * Validates a password field.
 */
export function validatePassword(value: string, required = true, minLen = 6): string | null {
  if (!value) {
    return required ? 'Password is required.' : null;
  }
  if (value.length < minLen) {
    return `Password must be at least ${minLen} characters.`;
  }
  return null;
}

/**
 * Validates an HTTP(S) URL. Returns null when optional & empty.
 */
export function validateUrl(value: string, required = false): string | null {
  const trimmed = value.trim();
  if (!trimmed) {
    return required ? 'Website URL is required.' : null;
  }
  try {
    const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    const parsed = new URL(candidate);
    if (!parsed.hostname || !parsed.hostname.includes('.')) {
      return 'Enter a valid website URL (e.g. https://elitedevgarments.pk).';
    }
    return null;
  } catch {
    return 'Enter a valid website URL (e.g. https://elitedevgarments.pk).';
  }
}

/**
 * Returns true if any key in the errors record holds a non-empty error string.
 */
export function hasValidationErrors(
  errors: Record<string, string | null | undefined>
): boolean {
  return Object.values(errors).some((msg) => Boolean(msg));
}
