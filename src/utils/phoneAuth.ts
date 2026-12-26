export interface NormalizedPhoneResult {
  valid: true;
  e164: string;
  display: string;
  digits: string;
  countryCode: string;
}

export interface NormalizedPhoneError {
  valid: false;
  error: string;
}

export type PhoneValidationResult = NormalizedPhoneResult | NormalizedPhoneError;

export interface RegistrationInput {
  fullName: string;
  email: string;
  countryDialCode: string;
  phoneNumber: string;
  password: string;
  confirmPassword: string;
  referralConfirmationToken?: string;
}

export interface ValidatedRegistration {
  fullName: string;
  email: string;
  phoneNumber: string;
  phoneNumberNormalized: string;
  password: string;
}

export const E164_REGEX = /^\+[1-9][0-9]{6,14}$/;
export const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
export const SAFE_ID_REGEX = /^[a-zA-Z0-9_-]+$/;

export function isSafeId(id: string): boolean {
  return typeof id === 'string' && id.length >= 1 && id.length <= 128 && SAFE_ID_REGEX.test(id);
}

/**
 * Normalizes a country calling code and local/international phone number into strict E.164 format.
 * Pure helper shared between the browser registration UI and the Express registration backend.
 */
export function normalizePhoneToE164(
  rawPhone: string,
  countryDialCode?: string
): PhoneValidationResult {
  const trimmed = String(rawPhone ?? '').trim();
  if (!trimmed) {
    return { valid: false, error: 'Enter your phone number.' };
  }

  const dialDigits = String(countryDialCode ?? '').replace(/\D+/g, '');
  const startsWithPlus = trimmed.startsWith('+');
  const startsWithDoubleZero = trimmed.startsWith('00');
  let rawDigits = trimmed.replace(/\D+/g, '');

  if (!rawDigits) {
    return { valid: false, error: 'Phone number must contain digits.' };
  }

  let combinedDigits = '';
  let resolvedCountryCode = dialDigits;

  const stripTrunkZero = (code: string, subscriber: string): string => {
    const keepLeadingZero = code === '225' && /^(01|05|07)\d{8}$/.test(subscriber);
    return keepLeadingZero ? subscriber : subscriber.replace(/^0+/, '');
  };

  if (startsWithPlus) {
    combinedDigits = rawDigits;
  } else if (startsWithDoubleZero) {
    combinedDigits = rawDigits.slice(2);
  } else if (dialDigits) {
    // Strip a single national trunk leading 0 (e.g., 0803... -> 803..., 090... -> 90..., 070... -> 70...)
    const rawSubscriber =
      rawDigits.startsWith(dialDigits) && rawDigits.length >= dialDigits.length + 7
        ? rawDigits.slice(dialDigits.length)
        : rawDigits;
    const localDigits = stripTrunkZero(dialDigits, rawSubscriber);
    if (!localDigits) {
      return { valid: false, error: 'Enter a valid local phone number.' };
    }
    combinedDigits = `${dialDigits}${localDigits}`;
  } else {
    combinedDigits = rawDigits.replace(/^0+/, '');
  }

  // Also strip accidental national trunk zero after an explicit country code
  // (e.g., +234 090 123 4567 -> +234901234567, 00234 070 123 4567 -> +234701234567)
  if (resolvedCountryCode && combinedDigits.startsWith(resolvedCountryCode)) {
    const sub = combinedDigits.slice(resolvedCountryCode.length);
    if (sub.startsWith('0') && sub.length >= 8) {
      combinedDigits = `${resolvedCountryCode}${stripTrunkZero(resolvedCountryCode, sub)}`;
    }
  } else if (/^2340[789]\d{9}$/.test(combinedDigits)) {
    combinedDigits = `234${combinedDigits.slice(4)}`;
  }

  const e164 = `+${combinedDigits}`;
  if (!E164_REGEX.test(e164)) {
    return {
      valid: false,
      error: 'Enter a valid phone number with country code (7 to 15 digits total).',
    };
  }

  const display =
    resolvedCountryCode && combinedDigits.startsWith(resolvedCountryCode)
      ? `+${resolvedCountryCode} ${combinedDigits.slice(resolvedCountryCode.length)}`
      : e164;

  return {
    valid: true,
    e164,
    display,
    digits: combinedDigits,
    countryCode: resolvedCountryCode,
  };
}

export function validateFullName(rawName: string): string | null {
  const name = String(rawName ?? '').trim().replace(/\s+/g, ' ');
  if (name.length < 2) return 'Enter your full name (at least 2 characters).';
  if (name.length > 120) return 'Full name must be 120 characters or fewer.';
  return null;
}

export function normalizeFullNameKey(rawName: string): string {
  return String(rawName ?? '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

export function validateEmail(rawEmail: string): string | null {
  const email = String(rawEmail ?? '').trim().toLowerCase();
  if (!email) return 'Enter your email address.';
  if (email.length < 5 || email.length > 254 || !EMAIL_REGEX.test(email)) {
    return 'Enter a valid email address.';
  }
  return null;
}

export function validatePassword(rawPassword: string): string | null {
  const password = String(rawPassword ?? '');
  if (password.length < 8) return 'Password must be at least 8 characters long.';
  if (password.length > 128) return 'Password must be 128 characters or fewer.';
  if (!/[A-Za-z]/.test(password) || !/[0-9]/.test(password)) {
    return 'Password must include at least one letter and one number.';
  }
  return null;
}

export function validateRegistrationInput(
  input: RegistrationInput
): { valid: true; data: ValidatedRegistration } | { valid: false; error: string } {
  const nameErr = validateFullName(input.fullName);
  if (nameErr) return { valid: false, error: nameErr };

  const emailErr = validateEmail(input.email);
  if (emailErr) return { valid: false, error: emailErr };

  const phoneResult = normalizePhoneToE164(input.phoneNumber, input.countryDialCode);
  if (!phoneResult.valid) return { valid: false, error: phoneResult.error };

  const passwordErr = validatePassword(input.password);
  if (passwordErr) return { valid: false, error: passwordErr };

  if (input.password !== input.confirmPassword) {
    return { valid: false, error: 'Passwords do not match.' };
  }

  return {
    valid: true,
    data: {
      fullName: input.fullName.trim().replace(/\s+/g, ' '),
      email: input.email.trim().toLowerCase(),
      phoneNumber: phoneResult.display,
      phoneNumberNormalized: phoneResult.e164,
      password: input.password,
    },
  };
}

export function mapFirebaseAuthError(error: unknown): string {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code ?? '')
      : '';
  const msg = error instanceof Error ? error.message : String(error ?? '');

  if (
    code === 'auth/invalid-credential' ||
    code === 'auth/wrong-password' ||
    code === 'auth/user-not-found'
  ) {
    return 'Invalid email address or password.';
  }
  if (code === 'auth/email-already-in-use') {
    return 'An account with this email address already exists.';
  }
  if (code === 'auth/invalid-email') {
    return 'Please enter a valid email address.';
  }
  if (code === 'auth/weak-password') {
    return 'Password is too weak. Use at least 8 characters with letters and numbers.';
  }
  if (code === 'auth/user-disabled') {
    return 'This account has been disabled. Contact support.';
  }
  if (code === 'auth/too-many-requests') {
    return 'Too many attempts. Please wait a moment and try again.';
  }
  if (code === 'auth/network-request-failed') {
    return 'Network error. Check your internet connection and try again.';
  }
  if (
    code === 'auth/user-token-expired' ||
    code === 'auth/id-token-expired' ||
    code === 'auth/requires-recent-login'
  ) {
    return 'Your session expired. Please sign in again.';
  }
  if (code === 'auth/operation-not-allowed') {
    return 'Email/Password sign-in is temporarily unavailable.';
  }
  if (code === 'auth/configuration-not-found') {
    return 'Sign-in service is temporarily unavailable. Please try again shortly.';
  }
  if (
    code === 'auth/internal-error' ||
    /DB_TIMEOUT|internal-error/i.test(msg)
  ) {
    return 'Sign-in server timed out briefly. Please wait a few seconds and tap Sign In again.';
  }
  if (msg.includes('Missing or insufficient permissions')) {
    return 'You do not have permission to access this resource.';
  }
  return msg || 'Authentication failed. Please try again.';
}
