/**
 * Pure helper utilities for PHANTOM New Year 2027 Auto-Wish.
 * - Default ON for everyone while Admin's New Year 2027 season switch is ON.
 * - Strictly 1-on-1 chats only (never groups, channels, status, broadcasts).
 * - Fast multilingual keyword pre-filter + high-confidence fallback matcher
 *   paired with Gemini AI intent verification on the server.
 * - 5-step progressive animated caption sequence.
 */

export const NEW_YEAR_WISH_YEAR = 2027;
export const NEW_YEAR_WISH_EDIT_DELAY_MS = 2000;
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

function normalizeForWishMatch(text: string): string {
  return text
    .replace(/[\u200B-\u200F\u202A-\u202E\u2060-\u206F]/g, '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/3/g, 'e')
    .replace(/0/g, 'o')
    .replace(/[@]/g, 'a')
    .replace(/[$]/g, 's')
    .replace(/([a-z])!([a-z])/g, '$1i$2')
    .replace(/([a-z])[|1]([a-z])/g, '$1i$2')
    .replace(/[^\p{L}\p{N}\s.+-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function collapseRuns(word: string): string {
  return word.replace(/(.)\1+/g, '$1');
}

function levenshteinBounded(a: string, b: string, maxDist: number): number {
  if (a === b) return 0;
  const la = a.length;
  const lb = b.length;
  if (Math.abs(la - lb) > maxDist) return maxDist + 1;
  const prev = new Array<number>(lb + 1);
  const curr = new Array<number>(lb + 1);
  for (let j = 0; j <= lb; j += 1) prev[j] = j;
  for (let i = 1; i <= la; i += 1) {
    curr[0] = i;
    let rowMin = curr[0];
    const ca = a.charCodeAt(i - 1);
    for (let j = 1; j <= lb; j += 1) {
      const cost = ca === b.charCodeAt(j - 1) ? 0 : 1;
      const val = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
      curr[j] = val;
      if (val < rowMin) rowMin = val;
    }
    if (rowMin > maxDist) return maxDist + 1;
    for (let j = 0; j <= lb; j += 1) prev[j] = curr[j];
  }
  return prev[lb];
}

const HAPPY_TARGETS = ['happy', 'hapy', 'happi', 'hapi', 'hppy', 'hpy', 'hpapy', 'habby', 'happey', 'happie', 'mery', 'merry'];
const NEW_TARGETS = ['new', 'nwe', 'nw', 'nu', 'nuw', 'neew', 'nrw', 'nwu', 'mew', 'hew', 'bew'];
const YEAR_TARGETS = ['year', 'yr', 'yer', 'yaer', 'yera', 'yar', 'yeer', 'yaar', 'yeat', 'yewr', 'ywar', 'yier', 'yiar', 'yea', 'yrs', 'yerz', 'yare', 'yeae'];

/**
 * Ultra-fast fuzzy 3-word window catching thousands of random keyboard typos
 * like "hzppy nwe ywar", "hpapy mew yera", "jappy nw yerz", "ahppy nwu yaer", etc.
 */
function hasFuzzyHappyNewYearPhrase(rawText: string): boolean {
  const tokens = rawText
    .replace(/[\u200B-\u200F\u202A-\u202E\u2060-\u206F]/g, '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/3/g, 'e')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2 && w.length <= 32);

  if (tokens.length === 0) return false;

  const isHappyWord = (w: string): boolean => {
    const cw = collapseRuns(w);
    if (w.length < 3 || w.length > 10) return false;
    // Avoid matching ordinary short words like "have", "here", "hope", "help"
    if (/^(have|here|hope|help|home|hear|hard|hand|head|hold|high|hire|hour|hate|hurt|huge|hide|hero|hint|hype)$/.test(w)) {
      return false;
    }
    return HAPPY_TARGETS.some((t) => levenshteinBounded(w, t, 1) <= 1 || levenshteinBounded(cw, collapseRuns(t), 1) <= 1) ||
      (w.startsWith('h') && levenshteinBounded(cw, 'hapy', 1) <= 1) ||
      levenshteinBounded(cw, 'hapy', 1) <= 1 && /^[hgj]/.test(w);
  };

  const isNewWord = (w: string): boolean => {
    const cw = collapseRuns(w);
    if (w.length < 2 || w.length > 6) return false;
    if (/^(now|not|nor|net|nap|nod|non|num)$/.test(w)) return false;
    return NEW_TARGETS.includes(w) || NEW_TARGETS.includes(cw) || levenshteinBounded(w, 'new', 1) <= 1 && w !== 'now' && w !== 'not' && w !== 'nor' && w !== 'net';
  };

  const isYearWord = (w: string): boolean => {
    const cw = collapseRuns(w);
    if (w.length < 2 || w.length > 9) return false;
    if (/^(yes|yet|you|yoo|yap|yep|yard|yarn|yell|yoga|yawn|yuck|yolk|yale)$/.test(w)) return false;
    return YEAR_TARGETS.includes(w) || YEAR_TARGETS.includes(cw) ||
      (w.startsWith('y') && (levenshteinBounded(w, 'year', 1) <= 1 || levenshteinBounded(cw, 'year', 1) <= 1 || levenshteinBounded(cw, 'yer', 1) <= 1));
  };

  // Standard 3-word window: "hapy nw yer" / "hzppy nwe ywar mummy"
  for (let i = 0; i <= tokens.length - 3; i += 1) {
    if (isHappyWord(tokens[i]) && isNewWord(tokens[i + 1]) && isYearWord(tokens[i + 2])) {
      return true;
    }
  }

  // Collapsed 2-word typo window: "hapy newyear", "happynew yr", "happynewyer"
  for (let i = 0; i <= tokens.length - 2; i += 1) {
    const joined = collapseRuns(tokens[i] + tokens[i + 1]);
    if (
      /^[hgj]apynewy[ea]*r/.test(joined) ||
      /^[hgj]apyny[ea]*r/.test(joined) ||
      /^[hgj]apynwy[ea]*r/.test(joined) ||
      /^hap[iy]nw?yr/.test(joined)
    ) {
      return true;
    }
  }

  // Single jammed-together typo token: "happynewyear", "hapynewyr", "hppynewyer", "happynewyearbro"
  for (const w of tokens) {
    if (w.length < 3) continue;
    const cw = collapseRuns(w);
    if (
      /^(?:[hgja]ap[iye]*|hpapy|ahpy|haby|hpy)n[ewu]*y+[eaio]*r/.test(cw) ||
      /^(?:hapy|hapi|hpy|haby|hpapy|ahpy)(?:2027|2k27|27)$/.test(cw) ||
      /^(?:hny|hpny)(?:2027|2k27|27)?$/.test(cw)
    ) {
      return true;
    }
  }

  return false;
}

const DIRECT_WISH_REGEX = new RegExp(
  [
    // Classic, stretched & common typo forms of "Happy New Year" (matches start OR anywhere inside!)
    String.raw`\b[hgja]+a*p+p*[yieuy]*\s+[nmbh]+e*w*e*\s*y+[eaio]*r+s?z?\b`,
    String.raw`\b[hgja]+a*p+y+\s+[nmbh]+[ewu]+\s*y+[eaio]*r+s?z?\b`,
    String.raw`\bh+p+p*y+\s+n+e*w*\s*y+[ea]*r*\b`,
    String.raw`\bh+a+p+p*[yie]*\s*n+w+\s*y+r+s?\b`,
    String.raw`\bh+a+p+p*[yie]*\s*n+u+w*\s*y+[ea]*r+s?\b`,
    String.raw`\bh+a+p+p*[yie]*\s*n+y+\b`,
    // Joined / no-space / hyphen / dot variants
    String.raw`\b(happynewyear|hapynewyear|happinewyear|hapinewyear|hppynewyear|hpynewyear|hpapynewyear|ahppynewyear|habbynewyear|happeynewyear|happienewyear|happynewyr|hapynewyr|happinewyr|hppynewyr|hpynewyr|happynewyer|happynewyaer|happynewyar|happyny|hapny|hppyny|hny2027|hny2k27|hny27|hpny|hppny|hn2027|h2027|happy2027|hapy2027|happi2027|hapi2027|hppy2027|hpy2027|happy2k27|hapy2k27|happy27|hello2027|welcome2027|cheers2027|blessed2027)\b`,
    // HNY shorthand forms
    String.raw`\bh[\s.\-_]*n[\s.\-_]*y[\s.\-_]*(?:2027|2k27|27)?\b`,
    // Explicit 2027 greetings & crossover wishes
    String.raw`\b(happy|hapy|happi|hapi|hppy|hpy|merry|mery|blessed|prosperous|wonderful|glorious|joyful|fruitful|successful|peaceful|amazing|fantastic|bright|great|fabulous|awesome|magical|splendid|lovely|hello|hi|hey|welcome(?:\s+to)?|cheers(?:\s+to)?|toast(?:\s+to)?|heres?\s+to|congrats?(?:\s+on)?|congratulations(?:\s+on)?|enjoy|here\s+we\s+go)\s+(?:to\s+)?(?:the\s+)?(?:year\s+)?2027\b`,
    String.raw`\b(goodbye|bye|bye\s*bye|farewell|adios|goodbye\s+to)\s+2026\b`,
    String.raw`\b(new\s*y(?:ea)?r|2027)\s+(don\s+enter|don\s+land|blessings?|wishes?|cheers?|greetings?|joy|peace|vibes?|energy|goals?|chapter|grace|favour|favor|miracles?)\b`,
    String.raw`\b(we\s+don\s+enter|we\s+made\s+it\s+to|we\s+don\s+cross(?:\s*over)?(?:\s+to)?|welcome\s+into|entering|stepping\s+into)\s+(?:the\s+)?(?:new\s*y(?:ea)?r|2027)\b`,
    String.raw`\b(happy|hapy|happi|blessed|merry|glorious|wonderful|joyful|prosperous|fruitful|successful|peaceful|amazing|fantastic|bright|great|fabulous|awesome|magical|splendid|lovely|best|greatest|happiest)\s+(?:a\s+)?(?:very\s+)?(?:new\s*y(?:ea)?r|nw\s*yr|nwe\s*yer|new\s*yr|crossover|2k27)\b`,
    String.raw`\b(new\s*y(?:ea)?r\s+new\s+blessings|may\s+(?:this|the)\s+new\s*y(?:ea)?r|may\s+2027\s+bring|2027\s+is\s+(?:your|our)\s+year|2027\s+will\s+be\s+(?:your|our|a\s+great))\b`,
    String.raw`\b(crossover\s+(?:night|blessings?|greetings?|joy)|happy\s+jan(?:uary)?\s*1(?:st)?|happy\s+1st\s+of\s+jan(?:uary)?)\b`,
    // Nigerian & African languages (diacritics stripped above)
    String.raw`\b(eku\s*odun|e\s*ku\s*odun|odun\s*tuntun|odun\s*ayo|iyedun|barka\s+da\s+sabuwar|barka\s+da\s+sabon|sabuwar\s+shekara|sabon\s+shekara|afo\s*ohuru|anuri\s+afo|nno\s+afo|mwaka\s+mpya|heri\s+ya\s+mwaka)\b`,
    // International wishes (diacritics stripped above)
    String.raw`\b(bonne\s*anne+e?|bon\s*anne+e?|heureuse\s*anne+e?|nouvelle\s*anne+e?|meilleurs\s*voeux|feliz\s*ano\s*nuevo|feliz\s*anonuevo|prospero\s*ano\s*nuevo|feliz\s*ano\s*novo|feliz\s*anonovo|prospero\s*ano\s*novo|frohes\s*neues|gutes\s*neues|sana\s*saeed|sana\s*saida|naya\s*saal\s*mubarak|nav\s*varsh)\b`,
  ].join('|'),
  'i'
);

/**
 * Fast zero-cost pre-filter so ordinary daily texts don't burn API calls.
 * Captures 200+ Happy New Year typos, slang, Pidgin, Yoruba, Hausa, Igbo,
 * French, Spanish, Portuguese, no-space forms, and fuzzy keyboard typos.
 */
export function hasNewYearWishKeywordHint(text: string | null | undefined): boolean {
  if (!text || typeof text !== 'string') return false;
  const trimmed = text.trim();
  if (trimmed.length < 2 || trimmed.length > 4000) return false;

  if (isLikelyObviousNewYearWish(trimmed)) return true;

  const lower = trimmed.toLowerCase();
  if (/\bnew\s*y(?:ea|e|a)?r|\bny\b|\bnw\s*yr|\b2k27\b|\bcrossover\b/i.test(lower)) {
    return true;
  }

  if (/\b2027\b/.test(lower)) {
    if (
      /\b(happy|hapy|wish|blessed|bless|prosper|great|best|amazing|wonderful|cheers|welcome|joy|peace|win|wins|success|grace|favor|favour|amen|congrat|celebrat|enjoy|love|toast|bright|bigger|better|health|wealth|see\s+you|enter(?:ing)?)\b/i.test(
        lower
      ) ||
      /[🎉🎊🥂🎆🎇✨🍾❤️🙏🥳💫🌟]/.test(trimmed)
    ) {
      return true;
    }
  }

  return false;
}

/**
 * Instant zero-AI matcher covering 200+ Happy New Year spellings, typos,
 * recipient suffixes ("happy new year mummy/bro/love/boss"), no-space forms,
 * multilingual greetings, Pidgin phrases, and a fast 3-word fuzzy typo check.
 */
export function isLikelyObviousNewYearWish(text: string | null | undefined): boolean {
  if (!text || typeof text !== 'string') return false;
  const trimmed = text.trim();
  if (trimmed.length < 2 || trimmed.length > 4000) return false;

  const rawLower = trimmed.toLowerCase().replace(/\s+/g, ' ');
  const normalized = normalizeForWishMatch(trimmed);

  // Fast direct regex sweep (covers exact, stretched, joined, shorthand, multilingual & Pidgin)
  if (DIRECT_WISH_REGEX.test(rawLower) || DIRECT_WISH_REGEX.test(normalized)) {
    return true;
  }

  // Reject clear transactional/scheduling sentences that merely mention "new year"
  if (
    /\b(pay|invoice|rent|debt|salary|meeting|deadline|project|deliver|ship|refund|owe|borrow|loan|price|order|fix|update|submit|schedule|call me|resume|reopen)\b/i.test(
      rawLower
    )
  ) {
    return false;
  }

  // Fuzzy 3-word / 2-word / jammed-token typo detector (catches unseen keyboard slips in < 0.1ms)
  return hasFuzzyHappyNewYearPhrase(trimmed);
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
 * Frame 0 is sent immediately with the media; Frames 1–4 edit the caption in place (2.0s apart = 8s total).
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
      ? '_Replies instantly in 1-on-1 chats when someone wishes you Happy New Year. Sends the fast 2027 card and edits the caption over 8 seconds._'
      : '_Paused for your account. Other users are not affected._',
    '',
    '_Commands: *.newyear on|off|status|reset* (aliases *.wish*, *.hny*)_',
  ].join('\n');
}
