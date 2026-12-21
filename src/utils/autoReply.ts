export type AutoReplyMatchMode = 'contains' | 'exact' | 'starts_with' | 'similar';
export type AutoReplyScope = 'all' | 'direct' | 'groups';
export type AutoReplyGroupMode = 'everyone' | 'mentioned_only' | 'both';

export interface AutoReplyRule {
  id: string;
  enabled: boolean;
  trigger: string;
  matchMode: AutoReplyMatchMode;
  similarityPercent: number;
  reply: string;
  scope: AutoReplyScope;
  /**
   * Explicit group reply mode:
   * - 'everyone': reply to ordinary group messages matching the trigger (even if someone else is @mentioned)
   * - 'mentioned_only': reply in groups ONLY when the bot account JID/LID is genuinely in mentionedJid
   * - 'both': reply to ordinary group messages AND when the bot is mentioned
   */
  groupReplyMode?: AutoReplyGroupMode;
  /** Group filter: only reply in groups when the owner is @tagged (can combine with groupOnlyWhenReplied) */
  groupOnlyWhenTagged?: boolean;
  /** Group filter: only reply in groups when someone replies to the owner's message */
  groupOnlyWhenReplied?: boolean;
  cooldownSeconds: number;
  caseSensitive: boolean;
}

export interface AutoReplyConfig {
  enabled: boolean;
  rules: AutoReplyRule[];
}

export interface AutoReplyLogEntry {
  id: string;
  timestamp: string;
  ruleId: string;
  trigger: string;
  matchedKeyword: string;
  chatJid: string;
  chatLabel: string;
  isGroup: boolean;
  senderName: string;
  incomingPreview: string;
  replyPreview: string;
  status: 'sent' | 'error';
  error?: string;
}

export interface AutoReplyConflict {
  existingRule: AutoReplyRule;
  candidateKeyword: string;
  existingKeyword: string;
  reason: string;
  similarityPercent: number;
}

export interface AutoReplyMatchResult {
  rule: AutoReplyRule;
  matchedKeyword: string;
  cooldownKey: string;
  similarityPercent: number;
}

export const MAX_AUTO_REPLY_RULES = 50;
export const DEFAULT_AUTO_REPLY_COOLDOWN_SECONDS = 30;
export const MAX_AUTO_REPLY_COOLDOWN_SECONDS = 86400;
export const DEFAULT_SIMILARITY_PERCENT = 50;

export const DEFAULT_AUTO_REPLY_CONFIG: AutoReplyConfig = {
  enabled: false,
  rules: [],
};

const BOT_COMMAND_RE =
  /^(?:\.(?:menu|ping|uptime|owner|signature|share|plans|expire|ai|read|send|sticker|antisticker|tagall|tag\s+all|open|link|groupinfo|profile|pin|del|admins|schedules|cancel_schedule|kick|add|promote|demote|lock|unlock|warnlimit|warn|warns|clearwarns|resetwarns|spam|stop_spam|anti_status)|open)(?:\s|$)/i;

/**
 * Normalizes a WhatsApp JID or LID to its canonical `user@server` form (stripping device suffix `:N`).
 */
export function normalizeParticipantId(raw: string | null | undefined): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed || !trimmed.includes('@')) return null;
  const [userPart, serverPart] = trimmed.split('@');
  const bareUser = userPart.split(':')[0]?.trim();
  const bareServer = serverPart?.trim();
  if (!bareUser || !bareServer) return null;
  return `${bareUser}@${bareServer}`;
}

/**
 * Strict participant-ID check against WhatsApp's actual `mentionedJid` array.
 * NEVER falls back to plain-text `@name` or `@all` matching so messages like
 * "Wassup @Awoyinfa Solomon" or "Wassup @all" never falsely match the bot.
 */
export function isBotMentionedInJids(
  mentionedJids: readonly string[] | null | undefined,
  botIdentityJids: Iterable<string>
): boolean {
  if (!mentionedJids || mentionedJids.length === 0) return false;
  const normalizedBotSet = new Set<string>();
  for (const id of botIdentityJids) {
    const norm = normalizeParticipantId(id);
    if (norm) normalizedBotSet.add(norm);
  }
  if (normalizedBotSet.size === 0) return false;

  for (const rawMention of mentionedJids) {
    const norm = normalizeParticipantId(rawMention);
    if (norm && normalizedBotSet.has(norm)) {
      return true;
    }
  }
  return false;
}

/**
 * Resolves the effective group reply mode while preserving backward compatibility
 * with rules that only specify `groupOnlyWhenTagged` / `groupOnlyWhenReplied`.
 */
export function resolveGroupReplyMode(rule: Pick<AutoReplyRule, 'groupReplyMode' | 'groupOnlyWhenTagged' | 'groupOnlyWhenReplied'>): AutoReplyGroupMode {
  if (
    rule.groupReplyMode === 'everyone' ||
    rule.groupReplyMode === 'mentioned_only' ||
    rule.groupReplyMode === 'both'
  ) {
    return rule.groupReplyMode;
  }
  if (rule.groupOnlyWhenTagged) {
    return 'mentioned_only';
  }
  return 'everyone';
}

// Lightweight WhatsApp shorthand / intent families for smarter "touch of AI" matching
const SYNONYM_FAMILIES: string[][] = [
  ['ok', 'okay', 'oky', 'okk', 'okie', 'okey', 'k', 'alright', 'aight', 'aiit', 'kk'],
  ['hi', 'hii', 'hey', 'hello', 'helo', 'hlo', 'hy', 'yo', 'sup', 'hiya'],
  ['thanks', 'thank you', 'thank u', 'thankyou', 'thx', 'tnx', 'tanks', 'ty', 'tyvm'],
  ['yes', 'yeah', 'yep', 'yup', 'yah', 'ys', 'yea', 'sure', 'definitely'],
  ['no', 'nope', 'nah', 'na', 'never', 'noo'],
  ['please', 'pls', 'plz', 'plss'],
  ['good morning', 'gm', 'morning', 'gd morning', 'gd mng'],
  ['good night', 'gn', 'night', 'gd night', 'gdn'],
  ['good afternoon', 'ga', 'afternoon'],
  ['good evening', 'ge', 'evening'],
  ['bye', 'goodbye', 'cya', 'see ya', 'see you', 'later'],
  ['price', 'cost', 'how much', 'amount', 'fee', 'rate', 'pricing'],
  ['help', 'assist', 'support', 'info', 'information'],
  ['sorry', 'sry', 'apologies', 'my bad'],
  ['welcome', 'wc', 'wlcm'],
  ['location', 'address', 'where', 'loc'],
  ['available', 'in stock', 'avail', 'avl'],
  ['account', 'acc', 'acct', 'bank', 'opay', 'transfer'],
];

const CANONICAL_BY_TOKEN = new Map<string, number>();
SYNONYM_FAMILIES.forEach((family, familyIdx) => {
  for (const term of family) {
    CANONICAL_BY_TOKEN.set(term.toLowerCase(), familyIdx);
  }
});

export function splitTriggerKeywords(rawTrigger: string): string[] {
  return rawTrigger
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
}

export function clampCooldownSeconds(raw: unknown): number {
  const num = Number(raw);
  if (!Number.isFinite(num)) return DEFAULT_AUTO_REPLY_COOLDOWN_SECONDS;
  return Math.max(0, Math.min(MAX_AUTO_REPLY_COOLDOWN_SECONDS, Math.round(num)));
}

export function clampSimilarityPercent(raw: unknown): number {
  const num = Number(raw);
  if (!Number.isFinite(num)) return DEFAULT_SIMILARITY_PERCENT;
  return Math.max(1, Math.min(100, Math.round(num)));
}

function normalizeForMatch(input: string, caseSensitive = false): string {
  const stripped = input
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return caseSensitive ? stripped : stripped.toLowerCase();
}

function collapseRepeats(input: string): string {
  // Collapse 3+ repeated letters ("okaaay" -> "okay", "hiii" -> "hii")
  return input.replace(/(\p{L})\1{2,}/gu, '$1$1');
}

function collapseAllRepeats(input: string): string {
  // Collapse 2+ repeated letters ("ookk" -> "ok", "helloo" -> "helo")
  return input.replace(/(\p{L})\1+/gu, '$1');
}

function levenshteinDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;

  const prev = new Array<number>(b.length + 1);
  const curr = new Array<number>(b.length + 1);
  for (let j = 0; j <= b.length; j++) prev[j] = j;

  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(curr[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= b.length; j++) prev[j] = curr[j];
  }
  return prev[b.length];
}

function stringSimilarityPct(a: string, b: string): number {
  if (!a && !b) return 100;
  if (!a || !b) return 0;
  if (a === b) return 100;

  const maxLen = Math.max(a.length, b.length);
  const dist = levenshteinDistance(a, b);
  return Math.max(0, Math.round(((maxLen - dist) / maxLen) * 100));
}

function getFamilyId(phrase: string): number | undefined {
  const lower = phrase.toLowerCase().trim();
  return (
    CANONICAL_BY_TOKEN.get(lower) ??
    CANONICAL_BY_TOKEN.get(collapseRepeats(lower)) ??
    CANONICAL_BY_TOKEN.get(collapseAllRepeats(lower))
  );
}

/**
 * Computes a 0..100 smart similarity score between an incoming message and a rule keyword.
 * Handles typos, stretched words ("okaaay"), prefixes ("ok" vs "okay"), and common shorthand twins.
 */
export function computeKeywordSimilarity(
  messageText: string,
  keyword: string,
  caseSensitive = false
): number {
  const rawMsg = caseSensitive ? messageText.trim() : messageText.trim().toLowerCase();
  const rawKey = caseSensitive ? keyword.trim() : keyword.trim().toLowerCase();
  if (!rawMsg || !rawKey) return 0;
  if (rawMsg === rawKey) return 100;

  const msg = normalizeForMatch(messageText, caseSensitive);
  const key = normalizeForMatch(keyword, caseSensitive);
  if (!msg || !key) {
    // Emoji / symbol-only keywords fall back to exact/substring match
    return rawMsg.includes(rawKey) ? Math.round((rawKey.length / rawMsg.length) * 100) : 0;
  }
  if (msg === key) return 100;

  // Collapsed stretched letters match (e.g. "okaaay" -> "okay")
  const msgTight = collapseRepeats(msg);
  const keyTight = collapseRepeats(key);
  if (msgTight === keyTight) return 96;
  const msgSqueezed = collapseAllRepeats(msg);
  const keySqueezed = collapseAllRepeats(key);
  if (msgSqueezed === keySqueezed) return 92;

  // Same WhatsApp shorthand / synonym family (e.g. "ok" <-> "okay", "gm" <-> "good morning")
  const msgFam = getFamilyId(msg);
  const keyFam = getFamilyId(key);
  if (msgFam !== undefined && keyFam !== undefined && msgFam === keyFam) {
    return 85;
  }

  let best = Math.max(
    stringSimilarityPct(msg, key),
    stringSimilarityPct(msgTight, keyTight),
    stringSimilarityPct(msgSqueezed, keySqueezed)
  );

  // Check whole-message prefix/substring ratio
  if (msg.startsWith(key)) {
    best = Math.max(best, Math.max(50, Math.round((key.length / msg.length) * 100)));
  } else if (msg.includes(key)) {
    best = Math.max(best, Math.round((key.length / msg.length) * 100));
  }

  // Check word & sliding phrase windows inside longer sentences
  const msgWords = msg.split(' ').filter(Boolean);
  const keyWords = key.split(' ').filter(Boolean);
  if (keyWords.length > 0 && msgWords.length >= keyWords.length) {
    const windowSize = keyWords.length;
    for (let i = 0; i <= msgWords.length - windowSize; i++) {
      const slice = msgWords.slice(i, i + windowSize).join(' ');
      if (slice === key) {
        best = Math.max(best, msgWords.length === windowSize ? 100 : 90);
        break;
      }
      const sFam = getFamilyId(slice);
      if (sFam !== undefined && keyFam !== undefined && sFam === keyFam) {
        best = Math.max(best, 85);
      }
      best = Math.max(
        best,
        stringSimilarityPct(slice, key),
        stringSimilarityPct(collapseRepeats(slice), keyTight),
        stringSimilarityPct(collapseAllRepeats(slice), keySqueezed)
      );
    }
  } else if (keyWords.length === 1) {
    for (const word of msgWords) {
      const wFam = getFamilyId(word);
      if (wFam !== undefined && keyFam !== undefined && wFam === keyFam) {
        best = Math.max(best, 85);
      }
      best = Math.max(
        best,
        stringSimilarityPct(word, key),
        stringSimilarityPct(collapseRepeats(word), keyTight),
        stringSimilarityPct(collapseAllRepeats(word), keySqueezed)
      );
    }
  }

  return Math.max(0, Math.min(100, best));
}

export function sanitizeAutoReplyRule(
  raw: Partial<AutoReplyRule>,
  fallbackId?: string
): AutoReplyRule | null {
  const trigger = typeof raw.trigger === 'string' ? raw.trigger.trim().slice(0, 200) : '';
  const reply = typeof raw.reply === 'string' ? raw.reply.trim().slice(0, 2000) : '';
  if (!trigger || splitTriggerKeywords(trigger).length === 0 || !reply) {
    return null;
  }

  const matchMode: AutoReplyMatchMode =
    raw.matchMode === 'exact' ||
    raw.matchMode === 'starts_with' ||
    raw.matchMode === 'contains' ||
    raw.matchMode === 'similar'
      ? raw.matchMode
      : 'contains';

  const scope: AutoReplyScope =
    raw.scope === 'direct' || raw.scope === 'groups' || raw.scope === 'all'
      ? raw.scope
      : 'all';

  const id =
    typeof raw.id === 'string' && raw.id.trim()
      ? raw.id.trim().slice(0, 64)
      : fallbackId || `ar-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

  const applyGroupFilters = scope !== 'direct';
  let groupReplyMode: AutoReplyGroupMode | undefined;
  let groupOnlyWhenTagged = applyGroupFilters ? Boolean(raw.groupOnlyWhenTagged) : false;
  const groupOnlyWhenReplied = applyGroupFilters ? Boolean(raw.groupOnlyWhenReplied) : false;

  if (applyGroupFilters) {
    if (
      raw.groupReplyMode === 'everyone' ||
      raw.groupReplyMode === 'mentioned_only' ||
      raw.groupReplyMode === 'both'
    ) {
      groupReplyMode = raw.groupReplyMode;
      // Keep legacy flag aligned with explicit mode
      groupOnlyWhenTagged = groupReplyMode === 'mentioned_only';
    } else if (groupOnlyWhenTagged) {
      groupReplyMode = 'mentioned_only';
    } else {
      groupReplyMode = 'everyone';
    }
  }

  return {
    id,
    enabled: typeof raw.enabled === 'boolean' ? raw.enabled : true,
    trigger,
    matchMode,
    similarityPercent: clampSimilarityPercent(raw.similarityPercent),
    reply,
    scope,
    ...(applyGroupFilters && groupReplyMode ? { groupReplyMode } : {}),
    groupOnlyWhenTagged,
    groupOnlyWhenReplied,
    cooldownSeconds: clampCooldownSeconds(raw.cooldownSeconds),
    caseSensitive: Boolean(raw.caseSensitive),
  };
}

export function sanitizeAutoReplyConfig(raw: unknown): AutoReplyConfig {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_AUTO_REPLY_CONFIG, rules: [] };
  }
  const obj = raw as { enabled?: unknown; rules?: unknown };
  const rules: AutoReplyRule[] = [];
  const seenIds = new Set<string>();

  if (Array.isArray(obj.rules)) {
    for (const item of obj.rules) {
      if (rules.length >= MAX_AUTO_REPLY_RULES) break;
      if (!item || typeof item !== 'object') continue;
      const sanitized = sanitizeAutoReplyRule(item as Partial<AutoReplyRule>);
      if (!sanitized || seenIds.has(sanitized.id)) continue;
      seenIds.add(sanitized.id);
      rules.push(sanitized);
    }
  }

  return {
    enabled: Boolean(obj.enabled),
    rules,
  };
}

function scopesOverlap(a: AutoReplyScope, b: AutoReplyScope): boolean {
  return a === 'all' || b === 'all' || a === b;
}

function keywordsCanCollide(
  aKwRaw: string,
  aMode: AutoReplyMatchMode,
  aSim: number,
  bKwRaw: string,
  bMode: AutoReplyMatchMode,
  bSim: number,
  caseSensitive: boolean
): { collides: boolean; reason: string; similarity: number } {
  const aRaw = caseSensitive ? aKwRaw.trim() : aKwRaw.trim().toLowerCase();
  const bRaw = caseSensitive ? bKwRaw.trim() : bKwRaw.trim().toLowerCase();
  if (!aRaw || !bRaw) return { collides: false, reason: '', similarity: 0 };

  if (aRaw === bRaw) {
    return {
      collides: true,
      reason: `Duplicate trigger "${aKwRaw}" already exists`,
      similarity: 100,
    };
  }

  const aNorm = normalizeForMatch(aKwRaw, caseSensitive);
  const bNorm = normalizeForMatch(bKwRaw, caseSensitive);
  const similarity = Math.max(
    computeKeywordSimilarity(aKwRaw, bKwRaw, caseSensitive),
    computeKeywordSimilarity(bKwRaw, aKwRaw, caseSensitive)
  );

  // Shorthand / synonym clash (e.g. "ok" vs "okay")
  const aFam = aNorm ? getFamilyId(aNorm) : undefined;
  const bFam = bNorm ? getFamilyId(bNorm) : undefined;
  if (
    aFam !== undefined &&
    bFam !== undefined &&
    aFam === bFam &&
    (aMode === 'similar' || bMode === 'similar' || aMode === 'starts_with' || bMode === 'starts_with' || aMode === 'contains' || bMode === 'contains' || aMode === bMode)
  ) {
    return {
      collides: true,
      reason: `"${aKwRaw}" means the same as "${bKwRaw}"`,
      similarity: Math.max(similarity, 85),
    };
  }

  // Starts-with vs another rule starting with the same text (e.g. "ok" starts_with vs "okay")
  if (
    (aMode === 'starts_with' && (bRaw.startsWith(aRaw) || (bNorm && aNorm && bNorm.startsWith(aNorm)))) ||
    (bMode === 'starts_with' && (aRaw.startsWith(bRaw) || (aNorm && bNorm && aNorm.startsWith(bNorm))))
  ) {
    return {
      collides: true,
      reason: `Prefix clash between "${aKwRaw}" and "${bKwRaw}"`,
      similarity,
    };
  }

  // Contains overlap (e.g. "hi" contains vs "hi there")
  if (
    (aMode === 'contains' && (bRaw.includes(aRaw) || (bNorm && aNorm && bNorm.includes(aNorm)))) ||
    (bMode === 'contains' && (aRaw.includes(bRaw) || (aNorm && bNorm && aNorm.includes(bNorm))))
  ) {
    return {
      collides: true,
      reason: `"${aKwRaw}" and "${bKwRaw}" overlap on the same messages`,
      similarity,
    };
  }

  // Similar (%) threshold clash
  if (aMode === 'similar' && similarity >= aSim) {
    return {
      collides: true,
      reason: `"${aKwRaw}" (${aSim}% similar) would also match "${bKwRaw}" (${similarity}%)`,
      similarity,
    };
  }
  if (bMode === 'similar' && similarity >= bSim) {
    return {
      collides: true,
      reason: `Existing "${bKwRaw}" (${bSim}% similar) already catches "${aKwRaw}" (${similarity}%)`,
      similarity,
    };
  }

  return { collides: false, reason: '', similarity };
}

/**
 * Checks whether a new or edited rule would collide with any existing rule in an overlapping scope.
 * Prevents the same command/message from producing two conflicting answers.
 */
export function findAutoReplyRuleConflict(
  candidate: AutoReplyRule,
  existingRules: AutoReplyRule[],
  excludeRuleId?: string
): AutoReplyConflict | null {
  const candidateKeywords = splitTriggerKeywords(candidate.trigger);

  for (const existing of existingRules) {
    if (excludeRuleId && existing.id === excludeRuleId) continue;
    if (!scopesOverlap(candidate.scope, existing.scope)) continue;

    const existingKeywords = splitTriggerKeywords(existing.trigger);
    const caseSensitive = candidate.caseSensitive && existing.caseSensitive;

    for (const cKw of candidateKeywords) {
      for (const eKw of existingKeywords) {
        const check = keywordsCanCollide(
          cKw,
          candidate.matchMode,
          candidate.similarityPercent,
          eKw,
          existing.matchMode,
          existing.similarityPercent,
          caseSensitive
        );
        if (check.collides) {
          return {
            existingRule: existing,
            candidateKeyword: cKw,
            existingKeyword: eKw,
            reason: check.reason,
            similarityPercent: check.similarity,
          };
        }
      }
    }
  }

  return null;
}

/**
 * Removes leading/trailing WhatsApp @mention tokens (e.g. "@2348000000000 Wassup"
 * or "Wassup @2348000000000") ONLY after real mentionedJid verification has
 * confirmed the bot itself was tagged. Never used to detect mentions from text.
 */
export function stripLeadingTrailingMentionsForMatch(
  text: string,
  ownerDisplayNames?: string[]
): string {
  let cleaned = text.trim();
  if (Array.isArray(ownerDisplayNames) && ownerDisplayNames.length > 0) {
    for (const rawName of ownerDisplayNames) {
      const name = rawName.trim();
      if (!name) continue;
      const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      cleaned = cleaned
        .replace(new RegExp(`^@${escaped}\\s+`, 'iu'), '')
        .replace(new RegExp(`\\s+@${escaped}$`, 'iu'), '')
        .trim();
    }
  }
  return cleaned
    .replace(/^(?:@\S+\s+)+/u, '')
    .replace(/(?:\s+@\S+)+$/u, '')
    .trim();
}

function evaluateKeywordMatch(
  rule: AutoReplyRule,
  trimmedText: string,
  keyword: string
): { matched: boolean; similarityPercent: number } {
  const haystack = rule.caseSensitive ? trimmedText : trimmedText.toLowerCase();
  const needle = rule.caseSensitive ? keyword : keyword.toLowerCase();

  if (rule.matchMode === 'exact') {
    const matched = haystack === needle;
    return { matched, similarityPercent: matched ? 100 : 0 };
  }
  if (rule.matchMode === 'starts_with') {
    const matched = haystack.startsWith(needle);
    return {
      matched,
      similarityPercent: matched
        ? Math.max(1, Math.round((needle.length / haystack.length) * 100))
        : 0,
    };
  }
  if (rule.matchMode === 'similar') {
    const score = computeKeywordSimilarity(trimmedText, keyword, rule.caseSensitive);
    return { matched: score >= rule.similarityPercent, similarityPercent: score };
  }
  const matched = haystack.includes(needle);
  return {
    matched,
    similarityPercent: matched
      ? Math.max(1, Math.round((needle.length / haystack.length) * 100))
      : 0,
  };
}

export function matchAutoReplyRule(params: {
  config: AutoReplyConfig;
  text: string;
  chatJid: string;
  isFromMe: boolean;
  isOwnerTagged?: boolean;
  isReplyToOwner?: boolean;
  ownerDisplayNames?: string[];
  nowMs?: number;
  cooldownMap?: Map<string, number>;
}): AutoReplyMatchResult | null {
  const { config, text, chatJid, isFromMe } = params;
  if (!config.enabled || config.rules.length === 0) return null;
  if (isFromMe) return null;
  if (!chatJid) return null;
  if (
    chatJid === 'status@broadcast' ||
    chatJid.endsWith('@broadcast') ||
    chatJid.endsWith('@newsletter')
  ) {
    return null;
  }

  const trimmed = text.trim();
  if (!trimmed) return null;
  if (BOT_COMMAND_RE.test(trimmed)) return null;

  const isGroup = chatJid.endsWith('@g.us');
  const nowMs = params.nowMs ?? Date.now();
  const mentionStripped =
    isGroup && params.isOwnerTagged
      ? stripLeadingTrailingMentionsForMatch(trimmed, params.ownerDisplayNames)
      : '';
  const allowStrippedCandidate =
    Boolean(mentionStripped) &&
    mentionStripped !== trimmed &&
    !BOT_COMMAND_RE.test(mentionStripped);

  for (const rule of config.rules) {
    if (!rule.enabled) continue;
    if (rule.scope === 'direct' && isGroup) continue;
    if (rule.scope === 'groups' && !isGroup) continue;

    // Group reply filtering:
    // - 'everyone' / 'both': allow ordinary group messages (even when someone else is mentioned)
    // - 'mentioned_only': require genuine bot mention in mentionedJid (or reply-to-owner if enabled)
    // - 'groupOnlyWhenReplied' alone: require reply to owner
    if (isGroup) {
      const groupMode = resolveGroupReplyMode(rule);
      const taggedRequired = groupMode === 'mentioned_only';
      const repliedRequired = Boolean(rule.groupOnlyWhenReplied);

      if (taggedRequired || repliedRequired) {
        const taggedMatch = Boolean(taggedRequired && params.isOwnerTagged);
        const replyMatch = Boolean(repliedRequired && params.isReplyToOwner);
        if (!taggedMatch && !replyMatch) continue;
      }
    }

    const cooldownKey = `${chatJid}::${rule.id}`;
    if (params.cooldownMap && rule.cooldownSeconds > 0) {
      const lastMs = params.cooldownMap.get(cooldownKey);
      if (typeof lastMs === 'number' && nowMs - lastMs < rule.cooldownSeconds * 1000) {
        continue;
      }
    }

    const keywords = splitTriggerKeywords(rule.trigger);
    for (const kw of keywords) {
      let check = evaluateKeywordMatch(rule, trimmed, kw);
      if (!check.matched && allowStrippedCandidate && !kw.trim().startsWith('@')) {
        check = evaluateKeywordMatch(rule, mentionStripped, kw);
      }
      if (check.matched) {
        return {
          rule,
          matchedKeyword: kw,
          cooldownKey,
          similarityPercent: check.similarityPercent,
        };
      }
    }
  }

  return null;
}

export function previewAutoReplyMatch(
  rules: AutoReplyRule[],
  sampleText: string,
  sampleScope: 'direct' | 'groups' = 'direct',
  opts?: { isOwnerTagged?: boolean; isReplyToOwner?: boolean }
): AutoReplyMatchResult | null {
  const chatJid =
    sampleScope === 'groups' ? '120363000000000000@g.us' : '2348000000000@s.whatsapp.net';
  return matchAutoReplyRule({
    config: { enabled: true, rules },
    text: sampleText,
    chatJid,
    isFromMe: false,
    isOwnerTagged: opts?.isOwnerTagged,
    isReplyToOwner: opts?.isReplyToOwner,
  });
}
