export interface AllowedPayoutBank {
  key: 'moniepoint' | 'opay' | 'palmpay';
  bankName: 'Moniepoint' | 'OPay' | 'PalmPay';
  bankCode: '50515' | '999992' | '999991';
  subtitle: string;
}

/**
 * Strictly allowed pre-fed payout banks for PHANTOM affiliate withdrawals.
 * No free-text bank names or arbitrary bank codes are accepted.
 */
export const ALLOWED_PAYOUT_BANKS: readonly AllowedPayoutBank[] = [
  {
    key: 'moniepoint',
    bankName: 'Moniepoint',
    bankCode: '50515',
    subtitle: 'Moniepoint MFB',
  },
  {
    key: 'opay',
    bankName: 'OPay',
    bankCode: '999992',
    subtitle: 'OPay Digital Services',
  },
  {
    key: 'palmpay',
    bankName: 'PalmPay',
    bankCode: '999991',
    subtitle: 'PalmPay Wallet',
  },
] as const;

const BANK_NAME_ALIASES: Record<string, AllowedPayoutBank['key']> = {
  moniepoint: 'moniepoint',
  'moniepoint mfb': 'moniepoint',
  'moniepoint microfinance bank': 'moniepoint',
  opay: 'opay',
  'opay digital services': 'opay',
  'opay digital services limited': 'opay',
  palmpay: 'palmpay',
  'palm pay': 'palmpay',
  'palmpay limited': 'palmpay',
};

export function findAllowedPayoutBank(input: {
  bankName?: unknown;
  bankCode?: unknown;
}): AllowedPayoutBank | null {
  const rawName = typeof input.bankName === 'string' ? input.bankName.trim().toLowerCase() : '';
  const rawCode = typeof input.bankCode === 'string' ? input.bankCode.trim() : '';

  if (rawName) {
    const aliasKey = BANK_NAME_ALIASES[rawName.replace(/\s+/g, ' ')];
    if (aliasKey) {
      return ALLOWED_PAYOUT_BANKS.find((b) => b.key === aliasKey) ?? null;
    }
    return null;
  }

  if (rawCode) {
    return ALLOWED_PAYOUT_BANKS.find((b) => b.bankCode === rawCode) ?? null;
  }

  return null;
}

/**
 * Normalizes a single name field into strict UPPERCASE letters only
 * (allows single hyphen or apostrophe inside compound names).
 */
export function normalizeUppercaseNamePart(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw
    .toUpperCase()
    .replace(/[^A-Z'-]/g, '')
    .replace(/[-']{2,}/g, (m) => m[0])
    .replace(/^[-']+|[-']+$/g, '')
    .slice(0, 40);
}

/**
 * Splits a stored accountName string into structured uppercase name boxes
 * so both new and legacy saved records populate cleanly in the edit form.
 */
export function splitAccountNameToParts(accountName?: string | null): {
  firstName: string;
  secondName: string;
  thirdName: string;
} {
  if (!accountName || typeof accountName !== 'string') {
    return { firstName: '', secondName: '', thirdName: '' };
  }
  const tokens = accountName
    .toUpperCase()
    .trim()
    .split(/\s+/)
    .map((t) => normalizeUppercaseNamePart(t))
    .filter(Boolean);

  return {
    firstName: tokens[0] ?? '',
    secondName: tokens[1] ?? '',
    thirdName: tokens.slice(2).join('') ? tokens[2] ?? '' : '',
  };
}

export type PayoutNameValidationResult =
  | {
      ok: true;
      firstName: string;
      secondName: string;
      thirdName: string | null;
      accountName: string;
    }
  | {
      ok: false;
      error: string;
    };

export function validateAndFormatPayoutAccountName(input: {
  firstName?: unknown;
  secondName?: unknown;
  thirdName?: unknown;
  accountName?: unknown;
}): PayoutNameValidationResult {
  const hasStructured =
    input.firstName !== undefined ||
    input.secondName !== undefined ||
    input.thirdName !== undefined;

  let rawFirst = '';
  let rawSecond = '';
  let rawThird = '';

  if (hasStructured) {
    rawFirst = typeof input.firstName === 'string' ? input.firstName : '';
    rawSecond = typeof input.secondName === 'string' ? input.secondName : '';
    rawThird = typeof input.thirdName === 'string' ? input.thirdName : '';
  } else if (typeof input.accountName === 'string') {
    const parts = input.accountName.trim().split(/\s+/).filter(Boolean);
    rawFirst = parts[0] ?? '';
    rawSecond = parts[1] ?? '';
    rawThird = parts[2] ?? '';
    if (parts.length > 3) {
      return {
        ok: false,
        error: 'Enter First Name, Second Name, and at most one optional Third Name.',
      };
    }
  }

  const firstName = normalizeUppercaseNamePart(rawFirst);
  const secondName = normalizeUppercaseNamePart(rawSecond);
  const thirdTrimmed = rawThird.trim();
  const thirdName = thirdTrimmed ? normalizeUppercaseNamePart(thirdTrimmed) : '';

  if (firstName.length < 2) {
    return {
      ok: false,
      error: 'Enter your FIRST NAME in capital letters (at least 2 letters).',
    };
  }
  if (secondName.length < 2) {
    return {
      ok: false,
      error: 'Enter your SECOND NAME in capital letters (at least 2 letters).',
    };
  }
  if (thirdTrimmed && thirdName.length < 2) {
    return {
      ok: false,
      error: 'Optional THIRD NAME must be at least 2 letters in capital letters.',
    };
  }

  const fullParts = thirdName ? [firstName, secondName, thirdName] : [firstName, secondName];
  return {
    ok: true,
    firstName,
    secondName,
    thirdName: thirdName || null,
    accountName: fullParts.join(' '),
  };
}
