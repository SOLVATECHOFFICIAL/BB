import { type AppTabId } from '../types/whatsapp';

export const PHANTOM_AI_SESSION_STORAGE_KEY = 'phantom_ai_session_v1';
export const PHANTOM_AI_POSITION_SESSION_KEY = 'phantom_ai_float_pos_v1';
export const MAX_AI_HISTORY_TURNS = 14;
export const MAX_AI_MESSAGE_LENGTH = 1600;

/** Internal support destination digits — NEVER display raw digits in UI or AI text. */
const ADMIN_WA_DIGITS = ['234', '906', '328', '5877'].join('');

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
  showAdminChatButton?: boolean;
  adminContextText?: string;
  navigateTab?: AppTabId | null;
  isError?: boolean;
}

export interface PhantomAiHistoryTurn {
  role: 'user' | 'assistant';
  text: string;
}

export interface PhantomAiChatRequest {
  message: string;
  history?: PhantomAiHistoryTurn[];
  currentTab?: AppTabId;
}

export interface PhantomAiChatResponse {
  reply: string;
  executedActions: PhantomAiActionResult[];
  navigateTab?: AppTabId | null;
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

  // Direct JID match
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
  // Exact/near-exact single winner is unambiguous even if weaker partial hits exist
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
  'security',
  'vault',
  'channel_check',
  'subscription',
  'admin',
]);

export function sanitizeNavigateTab(raw: unknown): AppTabId | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.trim().toLowerCase() as AppTabId;
  if (cleaned === ('controls' as AppTabId)) return 'automation';
  if (cleaned === ('alerts' as AppTabId)) return 'notifications';
  if (cleaned === ('auto_reply' as AppTabId) || cleaned === ('reply' as AppTabId)) {
    return 'autoreply';
  }
  if (cleaned === ('plans' as AppTabId) || cleaned === ('license' as AppTabId)) {
    return 'subscription';
  }
  if (cleaned === ('channels' as AppTabId)) return 'channel_check';
  return VALID_NAV_TABS.has(cleaned) ? cleaned : null;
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

export function formatActionLabel(action: PhantomAiActionResult): string {
  return action.summary || action.tool;
}

export const PHANTOM_AI_QUICK_PROMPTS: readonly string[] = [
  'Check my bot status & license',
  'Turn on my auto-reply',
  'List my groups & channels',
  'Explain View-Once & commands',
  'Chat with real admin',
];
