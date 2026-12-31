/**
 * Pure helper utilities for PHANTOM New Year 2027 Auto-Wish.
 * - Default ON for everyone while Admin's New Year 2027 season switch is ON.
 * - Strictly 1-on-1 chats only (never groups, channels, status, broadcasts).
 * - Fast multilingual keyword pre-filter + high-confidence fallback matcher
 *   paired with Gemini AI intent verification on the server.
 * - 5-step progressive animated caption sequence.
 */

export const NEW_YEAR_WISH_YEAR = 2027;
export const NEW_YEAR_WISH_EDIT_DELAY_MS = 3000;
export const MAX_CONCURRENT_NEW_YEAR_WISHES = 25;

export interface NewYearWishConfig {
  enabled: boolean;
}

export const DEFAULT_NEW_YEAR_WISH_CONFIG: NewYearWishConfig = {
  enabled: true,
};

export function sanitizeNewYearWishConfig(
  raw: Partial<NewYearWishConfig> | null | undefined
): NewYearWishConfig {
  return {
    enabled: typeof raw?.enabled === 'boolean' ? raw.enabled : true,
  };
}

/**
 * Returns true strictly for 1-on-1 WhatsApp direct chats (`@s.whatsapp.net` or `@lid`).
 * Always rejects groups, status broadcasts, newsletters/channels, and empty JIDs.
 */
export function isOneOnOneWishCandidateJid(jid: string | null | undefined): boolean {
  if (!jid || typeof jid !== 'string') return false;
  const trimmed = jid.trim().toLowerCase();
  if (!trimmed) return false;
  if (
    trimmed.endsWith('@g.us') ||
    trimmed === 'status@broadcast' ||
    trimmed.endsWith('@broadcast') ||
    trimmed.endsWith('@newsletter')
  ) {
    return false;
  }
  return trimmed.endsWith('@s.whatsapp.net') || trimmed.endsWith('@lid');
}

/**
 * Fast zero-cost pre-filter so ordinary daily texts don't burn Gemini API calls.
 * Captures English, Nigerian Pidgin, Yoruba, Hausa, Igbo, and shorthand wishes.
 */
export function hasNewYearWishKeywordHint(text: string | null | undefined): boolean {
  if (!text || typeof text !== 'string') return false;
  const normalized = text.trim().toLowerCase().replace(/\s+/g, ' ');
  if (normalized.length < 2 || normalized.length > 420) return false;

  // Direct phrases & multilingual greetings
  if (
    /\b(h\.?n\.?y\.?|happy\s+new\s*y(?:ea)?r|new\s*y(?:ea)?r'?s?\s+wish|blessed\s+new\s*y(?:ea)?r|prosperous\s+new\s*y(?:ea)?r|wonderful\s+new\s*y(?:ea)?r|merry\s+new\s*y(?:ea)?r|welcome\s+(?:to\s+)?2027|cheers\s+to\s+2027|happy\s+2027|crossover|odun\s+tuntun|eku\s+odun|sabuwar\s+shekara|barka\s+da\s+sabuwar|afo\s+ohuru|afọ\s+ọhụrụ|bonne\s+ann[eé]e|feliz\s+a[nñ]o\s+nuevo)\b/i.test(
      normalized
    )
  ) {
    return true;
  }

  // "new year" combined with typical wish context
  if (/\bnew\s*y(?:ea)?r\b/i.test(normalized)) {
    return true;
  }

  // Explicit mention of 2027 alongside celebratory/wish words or celebratory emojis
  if (/\b2027\b/.test(normalized)) {
    if (
      /\b(happy|wish|blessed|bless|prosper|great|best|amazing|wonderful|cheers|welcome|joy|peace|win|wins|success|grace|favor|favour|amen|congrat|celebrat|enjoy|love|toast|bright|bigger|better|health|wealth|see\s+you|enter(?:ing)?)\b/i.test(
        normalized
      ) ||
      /[🎉🎊🥂🎆🎇✨🍾❤️🙏🥳💫🌟]/.test(text)
    ) {
      return true;
    }
  }

  return false;
}

/**
 * High-confidence fallback matcher used only if Gemini AI is unavailable/times out.
 * Intentionally stricter than the keyword pre-filter to avoid false positives like
 * "I'll pay you in the new year".
 */
export function isLikelyObviousNewYearWish(text: string | null | undefined): boolean {
  if (!text || typeof text !== 'string') return false;
  const normalized = text.trim().toLowerCase().replace(/\s+/g, ' ');
  if (normalized.length < 2 || normalized.length > 360) return false;

  // Reject clear transactional/scheduling sentences about the new year unless paired with an explicit wish
  if (
    /\b(pay|invoice|rent|debt|salary|meeting|deadline|project|deliver|ship|refund|owe|borrow|loan|price|order|fix|update|submit|schedule|call me|resume|reopen)\b/i.test(
      normalized
    ) &&
    !/\bh+a+p+p+[yi]+\s+n+e+w\s*y+(?:e+a+)?r+|\bh\.?n\.?y\.?\b|\bh+a+p+p+[yi]+\s+2027\b/i.test(
      normalized
    )
  ) {
    return false;
  }

  return /\b(h+a+p+p+[yi]+\s+n+e+w\s*y+(?:e+a+)?r+|h+a+p+y+\s+n+e+w\s*y+(?:e+a+)?r+|h\.?n\.?y\.?|h+a+p+p+[yi]+\s+2027|prosperous\s+new\s*y(?:ea)?r|blessed\s+new\s*y(?:ea)?r|wonderful\s+new\s*y(?:ea)?r|new\s*y(?:ea)?r\s+blessings?|welcome\s+to\s+2027|cheers\s+to\s+2027|happy\s+crossover|odun\s+tuntun|eku\s+odun|barka\s+da\s+sabuwar\s+shekara|afo\s+ohuru|bonne\s+ann[eé]e|feliz\s+a[nñ]o\s+nuevo)\b/i.test(
    normalized
  );
}

/**
 * Cleans a WhatsApp pushName so we never greet someone by a raw phone number,
 * punctuation, or placeholder like "Unknown".
 */
export function sanitizeWishDisplayName(rawName: string | null | undefined): string | null {
  if (!rawName || typeof rawName !== 'string') return null;
  // Strip invisible characters & excessive whitespace
  const cleaned = rawName
    .replace(/[\u200B-\u200F\u202A-\u202E\u2060-\u206F]/g, '')
    .trim()
    .replace(/\s+/g, ' ');
  if (!cleaned || cleaned.length < 2 || cleaned.length > 28) return null;
  // Skip pure numbers / phone-like strings
  if (/^\+?[\d\s().-]+$/.test(cleaned)) return null;
  // Skip generic placeholder labels
  if (/^(unknown|user|contact|whatsapp|me|owner|admin|none|null)$/i.test(cleaned)) {
    return null;
  }
  return cleaned;
}

/**
 * Builds the 5-step progressive animated caption frames shown directly beneath
 * the New Year 2027 visual in WhatsApp.
 * Frame 0 is sent immediately with the media; Frames 1–4 edit the caption in place (3.0s apart = 12s total).
 */
export function buildNewYearWishSteps(rawSenderName?: string | null): string[] {
  const safeName = sanitizeWishDisplayName(rawSenderName);
  const nameSuffix = safeName ? `, ${safeName}` : '';

  return [
    `✨ *Preparing something special for you${nameSuffix}...*`,
    `🎆 *3... 2... 1...*\nWelcome to a brand new chapter — *2027*! ✨`,
    `🥂 *Happy New Year 2027${nameSuffix}!*\nThank you for crossing over into this new year. May every door you knock on open with grace.`,
    `🌟 *Happy New Year 2027${nameSuffix}!*\nMay 2027 bring you *good health*, *unstoppable progress*, *peace of mind*, and wins that speak louder than words.`,
    `🎉 *HAPPY NEW YEAR 2027${nameSuffix}!* 🥂\n\nWishing you a year overflowing with good health, breakthrough wins, deep peace, loyal blessings, and reasons to smile every single day.\n\nMay *2027* be your best, brightest, and most rewarding year yet! ✨\n— _With warm wishes for 2027_`,
  ];
}

export function formatNewYearWishStatusReply(
  config: NewYearWishConfig,
  seasonEnabled: boolean
): string {
  if (!seasonEnabled) {
    return [
      '🎆 *New Year 2027 Auto-Wish*',
      `Personal switch: *${config.enabled ? 'ON' : 'OFF'}*`,
      'Season switch: *OFF* _(Admin paused the New Year season)_',
      '',
      '_Toggle anytime with *.newyear on* or *.newyear off*._',
    ].join('\n');
  }
  return [
    `🎆 *New Year 2027 Auto-Wish* is now *${config.enabled ? 'ON' : 'OFF'}*`,
    config.enabled
      ? '_Replies instantly in 1-on-1 chats when someone wishes you Happy New Year. Sends the fast 2027 card and edits the caption over 12 seconds._'
      : '_Paused for your account. Other users are not affected._',
    '',
    '_Commands: *.newyear on|off|status* (aliases *.wish*, *.hny*)_',
  ].join('\n');
}
