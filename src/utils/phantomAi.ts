import type { AppTabId } from '../types/whatsapp.ts';

/** Stored strictly in browser localStorage (Chrome) — ZERO Firestore or MongoDB storage. */
export const PHANTOM_AI_STORAGE_KEY = 'phantom_ai_chat_v2';
export const PHANTOM_AI_POSITION_STORAGE_KEY = 'phantom_ai_float_pos_v2';
/** Legacy sessionStorage keys migrated automatically on first load so history is never lost. */
export const PHANTOM_AI_SESSION_STORAGE_KEY = 'phantom_ai_session_v1';
export const PHANTOM_AI_POSITION_SESSION_KEY = 'phantom_ai_float_pos_v1';

export const MAX_AI_HISTORY_TURNS = 20;
export const MAX_AI_SAVED_MESSAGES = 80;
export const MAX_AI_MESSAGE_LENGTH = 1600;

/** Internal support destination digits — NEVER display raw digits in UI or AI text. */
const ADMIN_WA_DIGITS = ['234', '906', '328', '5877'].join('');

export type PhantomAiAuthAction =
  | 'switch_login'
  | 'switch_register'
  | 'switch_forgot'
  | 'resend_verification'
  | 'check_verification';

export interface PhantomAiLinkButton {
  label: string;
  description?: string;
  tab?: AppTabId | null;
  groupJid?: string | null;
  groupName?: string | null;
  authAction?: PhantomAiAuthAction | null;
  badge?: string | null;
}

export interface PhantomAiActionResult {
  tool: string;
  summary: string;
  ok: boolean;
}

export interface PhantomAiChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  timestamp: string;
  actions?: PhantomAiActionResult[];
  links?: PhantomAiLinkButton[];
  showAdminChatButton?: boolean;
  adminContextText?: string;
  navigateTab?: AppTabId | null;
  isError?: boolean;
  retryText?: string;
}

export interface PhantomAiHistoryTurn {
  role: 'user' | 'assistant';
  text: string;
}

/** Safe, password-free snapshot of the user's current Auth / Onboarding stage. */
export interface PhantomAiAuthStageContext {
  stage: 'login' | 'register' | 'forgot' | 'verify_email' | 'authenticated';
  hasFullName?: boolean;
  fullNameLength?: number;
  hasEmail?: boolean;
  emailPreview?: string;
  emailValid?: boolean;
  emailError?: string | null;
  countryIso?: string;
  countryDialCode?: string;
  hasPhone?: boolean;
  phoneValid?: boolean;
  phoneError?: string | null;
  hasPassword?: boolean;
  passwordLength?: number;
  passwordStrong?: boolean;
  hasConfirmPassword?: boolean;
  passwordsMatch?: boolean;
  submitting?: boolean;
  resetSent?: boolean;
  lastError?: string | null;
  verificationNotice?: string | null;
  emailVerified?: boolean;
  adminConfigured?: boolean;
  resendCooldownSec?: number;
}

export interface PhantomAiChatRequest {
  message: string;
  history?: PhantomAiHistoryTurn[];
  currentTab?: AppTabId;
  authContext?: PhantomAiAuthStageContext;
}

export interface PhantomAiChatResponse {
  reply: string;
  executedActions: PhantomAiActionResult[];
  links?: PhantomAiLinkButton[];
  navigateTab?: AppTabId | null;
  openGroupJid?: string | null;
  showAdminChatButton?: boolean;
  adminContextText?: string;
  stateChanged?: boolean;
  subscriptionChanged?: boolean;
}

export interface MatchableEntity {
  jid: string;
  name: string;
  isAdmin?: boolean;
  participantCount?: number;
}

export interface FuzzyMatchResult<T extends MatchableEntity> {
  query: string;
  matches: T[];
  uniqueMatch: T | null;
  ambiguous: boolean;
}

const GROUP_STOP_WORDS = new Set([
  'the',
  'my',
  'our',
  'this',
  'that',
  'a',
  'an',
  'in',
  'on',
  'for',
  'to',
  'of',
  'group',
  'groups',
  'chat',
  'chats',
  'whatsapp',
  'channel',
  'channels',
  'update',
  'updates',
]);

function normalizeText(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenizeMeaningful(value: string): string[] {
  const tokens = normalizeText(value).split(' ').filter(Boolean);
  const filtered = tokens.filter((t) => !GROUP_STOP_WORDS.has(t));
  return filtered.length > 0 ? filtered : tokens;
}

/**
 * Fuzzy-matches WhatsApp groups or channels by natural user queries like "church group"
 * or "school updates". Ranks exact > startsWith > substring > all-tokens > partial-token.
 */
export function matchEntitiesByQuery<T extends MatchableEntity>(
  items: readonly T[],
  rawQuery: string
): FuzzyMatchResult<T> {
  const query = rawQuery.trim();
  const normQuery = normalizeText(query);
  if (!normQuery) {
    return { query, matches: [], uniqueMatch: null, ambiguous: false };
  }

  const jidHit = items.find((item) => item.jid.toLowerCase() === query.toLowerCase());
  if (jidHit) {
    return { query, matches: [jidHit], uniqueMatch: jidHit, ambiguous: false };
  }

  const tokens = tokenizeMeaningful(query);
  const compactQuery = tokens.join(' ');

  const scored: Array<{ item: T; score: number }> = [];
  for (const item of items) {
    const normName = normalizeText(item.name || '');
    if (!normName) continue;
    const nameTokens = normName.split(' ').filter(Boolean);

    let score = 0;
    if (normName === normQuery || (compactQuery && normName === compactQuery)) {
      score = 100;
    } else if (
      normName.startsWith(normQuery) ||
      (compactQuery && normName.startsWith(compactQuery))
    ) {
      score = 85;
    } else if (
      normName.includes(normQuery) ||
      (compactQuery.length >= 2 && normName.includes(compactQuery))
    ) {
      score = 72;
    } else if (tokens.length > 0) {
      const matchedTokens = tokens.filter((tok) =>
        nameTokens.some((nt) => nt === tok || nt.includes(tok) || tok.includes(nt))
      );
      if (matchedTokens.length === tokens.length) {
        score = 62;
      } else if (matchedTokens.length > 0) {
        score = 35 + Math.round((matchedTokens.length / tokens.length) * 20);
      }
    }

    if (score > 0) {
      scored.push({ item, score });
    }
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return (b.item.participantCount ?? 0) - (a.item.participantCount ?? 0);
  });

  if (scored.length === 0) {
    return { query, matches: [], uniqueMatch: null, ambiguous: false };
  }

  const topScore = scored[0].score;
  const strongMatches =
    topScore >= 85
      ? scored.filter((s) => s.score >= 85)
      : topScore >= 72
      ? scored.filter((s) => s.score >= 70)
      : scored;

  const matches = strongMatches.slice(0, 12).map((s) => s.item);
  const uniqueMatch = matches.length === 1 ? matches[0] : null;
  return {
    query,
    matches,
    uniqueMatch,
    ambiguous: matches.length > 1,
  };
}

/**
 * Redacts the real admin phone number (any formatting) from AI text so users only
 * see the tappable "Chat Real Admin on WhatsApp" button.
 */
export function redactAdminPhone(text: string): string {
  if (!text) return '';
  return text
    .replace(/(?:\+?234|0)[\s\-().]*906[\s\-().]*328[\s\-().]*5877/g, 'the Chat Real Admin button below')
    .replace(/wa\.me\/2349063285877(?:\?[^\s)]*)?/gi, 'the Chat Real Admin button below')
    .replace(/906[\s\-().]*328[\s\-().]*5877/g, 'the Chat Real Admin button below');
}

/**
 * Builds the WhatsApp escalation link opened ONLY by the "Chat Real Admin" button.
 */
export function buildAdminWhatsAppSupportUrl(contextText?: string | null): string {
  const cleanContext = contextText ? redactAdminPhone(contextText).trim().slice(0, 320) : '';
  const message = cleanContext
    ? `Hello PHANTOM Admin, I need help from PHANTOM AI support.\n\nIssue: ${cleanContext}`
    : 'Hello PHANTOM Admin, I need help with my PHANTOM account.';
  return `https://wa.me/${ADMIN_WA_DIGITS}?text=${encodeURIComponent(message)}`;
}

const VALID_NAV_TABS = new Set<AppTabId>([
  'dashboard',
  'pair',
  'groups',
  'notifications',
  'settings',
  'automation',
  'autoreply',
  'broadcast',
  'users',
  'security',
  'vault',
  'channel_check',
  'subscription',
  'affiliate',
  'guides',
  'admin',
  'company',
]);

const VALID_AUTH_ACTIONS = new Set<PhantomAiAuthAction>([
  'switch_login',
  'switch_register',
  'switch_forgot',
  'resend_verification',
  'check_verification',
]);

export function sanitizeNavigateTab(raw: unknown): AppTabId | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.trim().toLowerCase() as AppTabId;
  if (cleaned === ('home' as AppTabId) || cleaned === ('connect' as AppTabId)) return 'pair';
  if (cleaned === ('bot' as AppTabId) || cleaned === ('controls' as AppTabId)) return 'automation';
  if (
    cleaned === ('account' as AppTabId) ||
    cleaned === ('profile' as AppTabId)
  ) {
    return 'settings';
  }
  if (
    cleaned === ('alerts' as AppTabId) ||
    cleaned === ('sounds' as AppTabId) ||
    cleaned === ('bell' as AppTabId)
  ) {
    return 'notifications';
  }
  if (cleaned === ('auto_reply' as AppTabId) || cleaned === ('reply' as AppTabId)) {
    return 'autoreply';
  }
  if (
    cleaned === ('broadcasts' as AppTabId) ||
    cleaned === ('bulk' as AppTabId) ||
    cleaned === ('announcement' as AppTabId) ||
    cleaned === ('announcements' as AppTabId)
  ) {
    return 'broadcast';
  }
  if (cleaned === ('contacts' as AppTabId)) {
    return 'users';
  }
  if (
    cleaned === ('plans' as AppTabId) ||
    cleaned === ('license' as AppTabId) ||
    cleaned === ('licence' as AppTabId) ||
    cleaned === ('billing' as AppTabId)
  ) {
    return 'subscription';
  }
  if (
    cleaned === ('aff' as AppTabId) ||
    cleaned === ('affiliates' as AppTabId) ||
    cleaned === ('referral' as AppTabId) ||
    cleaned === ('referrals' as AppTabId) ||
    cleaned === ('partner' as AppTabId) ||
    cleaned === ('partners' as AppTabId) ||
    cleaned === ('commission' as AppTabId) ||
    cleaned === ('commissions' as AppTabId) ||
    cleaned === ('withdrawal' as AppTabId) ||
    cleaned === ('withdrawals' as AppTabId)
  ) {
    return 'affiliate';
  }
  if (
    cleaned === ('video_guides' as AppTabId) ||
    cleaned === ('guide' as AppTabId) ||
    cleaned === ('videos' as AppTabId) ||
    cleaned === ('video' as AppTabId) ||
    cleaned === ('tutorials' as AppTabId) ||
    cleaned === ('tutorial' as AppTabId)
  ) {
    return 'guides';
  }
  if (cleaned === ('channels' as AppTabId)) return 'channel_check';
  if (cleaned === ('admin_hub' as AppTabId) || cleaned === ('admin_panel' as AppTabId)) {
    return 'admin';
  }
  if (cleaned === ('recovery' as AppTabId) || cleaned === ('recovery_hub' as AppTabId)) {
    return 'company';
  }
  return VALID_NAV_TABS.has(cleaned) ? cleaned : null;
}

export function sanitizeAuthAction(raw: unknown): PhantomAiAuthAction | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.trim().toLowerCase() as PhantomAiAuthAction;
  return VALID_AUTH_ACTIONS.has(cleaned) ? cleaned : null;
}

export function sanitizeLinkButtons(raw: unknown): PhantomAiLinkButton[] {
  if (!Array.isArray(raw)) return [];
  const out: PhantomAiLinkButton[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const label = typeof obj.label === 'string' ? redactAdminPhone(obj.label).trim().slice(0, 72) : '';
    if (!label) continue;
    const tab = sanitizeNavigateTab(obj.tab);
    const authAction = sanitizeAuthAction(obj.authAction);
    const groupJid =
      typeof obj.groupJid === 'string' && obj.groupJid.trim().endsWith('@g.us')
        ? obj.groupJid.trim().slice(0, 120)
        : null;
    if (!tab && !authAction && !groupJid) continue;
    out.push({
      label,
      description:
        typeof obj.description === 'string'
          ? redactAdminPhone(obj.description).trim().slice(0, 120)
          : undefined,
      tab: groupJid ? 'groups' : tab,
      groupJid,
      groupName:
        typeof obj.groupName === 'string' ? obj.groupName.trim().slice(0, 80) : null,
      authAction,
      badge: typeof obj.badge === 'string' ? obj.badge.trim().slice(0, 24) : null,
    });
    if (out.length >= 6) break;
  }
  return out;
}

export function sanitizeHistoryTurns(raw: unknown): PhantomAiHistoryTurn[] {
  if (!Array.isArray(raw)) return [];
  const out: PhantomAiHistoryTurn[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const role = (item as { role?: unknown }).role;
    const text = (item as { text?: unknown }).text;
    if ((role !== 'user' && role !== 'assistant') || typeof text !== 'string') continue;
    const trimmed = redactAdminPhone(text).trim().slice(0, MAX_AI_MESSAGE_LENGTH);
    if (!trimmed) continue;
    out.push({ role, text: trimmed });
  }
  return out.slice(-MAX_AI_HISTORY_TURNS);
}

/**
 * Strips any sensitive fields before passing onboarding/auth state to guest AI endpoint.
 * NEVER includes raw password values.
 */
export function sanitizeAuthStageContext(raw: unknown): PhantomAiAuthStageContext | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  const stageRaw = String(o.stage || 'login');
  const stage: PhantomAiAuthStageContext['stage'] =
    stageRaw === 'register' ||
    stageRaw === 'forgot' ||
    stageRaw === 'verify_email' ||
    stageRaw === 'authenticated'
      ? stageRaw
      : 'login';
  const emailPreviewRaw = typeof o.emailPreview === 'string' ? o.emailPreview.trim().slice(0, 80) : '';
  return {
    stage,
    hasFullName: Boolean(o.hasFullName),
    fullNameLength: typeof o.fullNameLength === 'number' ? Math.max(0, Math.min(200, Math.floor(o.fullNameLength))) : undefined,
    hasEmail: Boolean(o.hasEmail),
    emailPreview: emailPreviewRaw || undefined,
    emailValid: typeof o.emailValid === 'boolean' ? o.emailValid : undefined,
    emailError: typeof o.emailError === 'string' ? o.emailError.slice(0, 120) : null,
    countryIso: typeof o.countryIso === 'string' ? o.countryIso.slice(0, 8) : undefined,
    countryDialCode: typeof o.countryDialCode === 'string' ? o.countryDialCode.slice(0, 8) : undefined,
    hasPhone: typeof o.hasPhone === 'boolean' ? o.hasPhone : undefined,
    phoneValid: typeof o.phoneValid === 'boolean' ? o.phoneValid : undefined,
    phoneError: typeof o.phoneError === 'string' ? o.phoneError.slice(0, 140) : null,
    hasPassword: typeof o.hasPassword === 'boolean' ? o.hasPassword : undefined,
    passwordLength:
      typeof o.passwordLength === 'number'
        ? Math.max(0, Math.min(200, Math.floor(o.passwordLength)))
        : undefined,
    passwordStrong: typeof o.passwordStrong === 'boolean' ? o.passwordStrong : undefined,
    hasConfirmPassword: typeof o.hasConfirmPassword === 'boolean' ? o.hasConfirmPassword : undefined,
    passwordsMatch: typeof o.passwordsMatch === 'boolean' ? o.passwordsMatch : undefined,
    submitting: Boolean(o.submitting),
    resetSent: Boolean(o.resetSent),
    lastError:
      typeof o.lastError === 'string' ? redactAdminPhone(o.lastError).slice(0, 220) : null,
    verificationNotice:
      typeof o.verificationNotice === 'string'
        ? redactAdminPhone(o.verificationNotice).slice(0, 220)
        : null,
    emailVerified: typeof o.emailVerified === 'boolean' ? o.emailVerified : undefined,
    adminConfigured: typeof o.adminConfigured === 'boolean' ? o.adminConfigured : undefined,
    resendCooldownSec:
      typeof o.resendCooldownSec === 'number'
        ? Math.max(0, Math.min(300, Math.floor(o.resendCooldownSec)))
        : undefined,
  };
}

export function formatActionLabel(action: PhantomAiActionResult): string {
  return action.summary || action.tool;
}

export const PHANTOM_AI_QUICK_PROMPTS: readonly string[] = [
  'Check my bot, licence & time left',
  'Get my pairing code',
  'How does the Affiliate Program work?',
  'Check my notifications & alerts',
  'Toggle Fake Typing settings',
  'Show all WhatsApp commands',
  'Turn on Auto-Reply',
  'Help me pay for a license',
];

export const PHANTOM_AI_GUEST_QUICK_PROMPTS: readonly string[] = [
  'Any festive promo or free access?',
  'How does the Affiliate Program work?',
  'Which stage am I on?',
  'Check what I filled wrong',
  'Why didn’t I get my email link?',
  'Show video guides',
  'Contact real admin',
];
