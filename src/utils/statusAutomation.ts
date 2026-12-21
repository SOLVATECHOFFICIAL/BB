export const STATUS_LIKE_EMOJI = '💚';
export const STATUS_EXPIRY_MS = 24 * 60 * 60 * 1000;
export const MAX_PENDING_STATUSES = 300;

export interface StatusAutomationConfig {
  autoViewEnabled: boolean;
  autoLikeEnabled: boolean;
  likeEmoji: string;
}

export interface StatusAutomationLogEntry {
  id: string;
  timestamp: string;
  posterJid: string;
  posterName: string;
  statusType: string;
  viewed: boolean;
  liked: boolean;
  emoji?: string;
  error?: string;
}

export interface PendingStatusItem {
  id: string;
  posterJid: string;
  posterName: string;
  statusType: string;
  receivedAt: string;
  /** Epoch ms when the status expires (24h after posting/receipt) */
  expiresAtMs: number;
}

export interface PendingStatusProgress {
  running: boolean;
  autoLikeForSession: boolean;
  total: number;
  processed: number;
  viewed: number;
  liked: number;
  failed: number;
  expired: number;
  remaining: number;
  currentPosterName: string | null;
  lastError: string | null;
}

export const DEFAULT_STATUS_AUTOMATION_CONFIG: StatusAutomationConfig = {
  autoViewEnabled: false,
  autoLikeEnabled: false,
  likeEmoji: STATUS_LIKE_EMOJI,
};

export const DEFAULT_PENDING_STATUS_PROGRESS: PendingStatusProgress = {
  running: false,
  autoLikeForSession: false,
  total: 0,
  processed: 0,
  viewed: 0,
  liked: 0,
  failed: 0,
  expired: 0,
  remaining: 0,
  currentPosterName: null,
  lastError: null,
};

export function isStatusBroadcastJid(jid?: string | null): boolean {
  return jid === 'status@broadcast';
}

export function sanitizeStatusAutomationConfig(
  patch: Partial<StatusAutomationConfig>,
  current: StatusAutomationConfig = DEFAULT_STATUS_AUTOMATION_CONFIG
): StatusAutomationConfig {
  const autoViewEnabled =
    typeof patch.autoViewEnabled === 'boolean'
      ? patch.autoViewEnabled
      : current.autoViewEnabled;

  // Auto-View is the parent/owner of Auto-Like. Auto-Like can never be ON
  // while Auto-View is OFF, and turning Auto-View OFF turns Auto-Like OFF.
  const autoLikeEnabled = autoViewEnabled
    ? typeof patch.autoLikeEnabled === 'boolean'
      ? patch.autoLikeEnabled
      : current.autoLikeEnabled
    : false;

  // Status Like is always WhatsApp's green heart (💚).
  return {
    autoViewEnabled,
    autoLikeEnabled,
    likeEmoji: STATUS_LIKE_EMOJI,
  };
}

export function isPendingStatusExpired(
  item: Pick<PendingStatusItem, 'expiresAtMs'>,
  nowMs: number = Date.now()
): boolean {
  return !Number.isFinite(item.expiresAtMs) || nowMs >= item.expiresAtMs;
}

export function prunePendingStatuses(
  items: PendingStatusItem[],
  nowMs: number = Date.now(),
  maxItems: number = MAX_PENDING_STATUSES
): PendingStatusItem[] {
  const seen = new Set<string>();
  const kept: PendingStatusItem[] = [];
  for (const item of items) {
    if (!item?.id || seen.has(item.id)) continue;
    if (isPendingStatusExpired(item, nowMs)) continue;
    seen.add(item.id);
    kept.push(item);
    if (kept.length >= maxItems) break;
  }
  return kept;
}

export const MAX_HIDDEN_STATUS_EXEMPTIONS = 500;

export interface HiddenStatusContact {
  jid: string;
  phoneJid?: string;
  lidJid?: string;
  displayName: string;
  phoneDisplay?: string;
  hasSavedName?: boolean;
  hasActiveStatus?: boolean;
  exempted: boolean;
}

export interface HiddenStatusState {
  scanning: boolean;
  lastScannedAt: string | null;
  scanError: string | null;
  contacts: HiddenStatusContact[];
  exemptedJids: string[];
  totalHiddenCount: number;
  activeStatusCount?: number;
  blockedCount: number;
  exemptedCount: number;
}

export const DEFAULT_HIDDEN_STATUS_STATE: HiddenStatusState = {
  scanning: false,
  lastScannedAt: null,
  scanError: null,
  contacts: [],
  exemptedJids: [],
  totalHiddenCount: 0,
  activeStatusCount: 0,
  blockedCount: 0,
  exemptedCount: 0,
};

export function normalizeStatusContactJid(raw?: string | null): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || !trimmed.includes('@')) return null;
  const [userRaw, domainRaw] = trimmed.split('@');
  const user = userRaw.split(':')[0].trim();
  const domain = domainRaw.trim().toLowerCase();
  if (!user || !domain) return null;
  if (domain === 'g.us' || domain === 'broadcast' || domain === 'newsletter') return null;
  return `${user}@${domain}`;
}

export function sanitizeExemptedHiddenJids(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    const norm = normalizeStatusContactJid(typeof item === 'string' ? item : null);
    if (!norm || seen.has(norm)) continue;
    seen.add(norm);
    out.push(norm);
    if (out.length >= MAX_HIDDEN_STATUS_EXEMPTIONS) break;
  }
  return out;
}

/**
 * WhatsApp stores `userStatusMute` inside `regular_high` (and older/alternate builds
 * may place it in `regular_low` or `regular`). We scan all three in priority order.
 */
export const HIDDEN_STATUS_APP_STATE_COLLECTIONS = [
  'regular_high',
  'regular_low',
  'regular',
] as const;

export interface SyncedContactRecord {
  id?: string;
  lid?: string;
  phoneNumber?: string;
  name?: string;
  username?: string;
}

export interface UserStatusMuteMutationLike {
  operation?: number | string | null;
  index?: Array<unknown> | null;
  syncAction?: {
    index?: Array<unknown> | Uint8Array | string | null;
    value?: {
      userStatusMuteAction?: { muted?: boolean | null } | null;
      contactAction?: {
        fullName?: string | null;
        firstName?: string | null;
        username?: string | null;
        lidJid?: string | null;
        pnJid?: string | null;
      } | null;
      lidContactAction?: {
        fullName?: string | null;
        firstName?: string | null;
        username?: string | null;
      } | null;
    } | null;
  } | null;
}

function parseMutationIndexParts(mutation: UserStatusMuteMutationLike): Array<unknown> | null {
  if (Array.isArray(mutation?.index)) return mutation.index;
  const raw = mutation?.syncAction?.index;
  if (Array.isArray(raw)) return raw;
  if (raw && typeof raw === 'object' && typeof (raw as Uint8Array).byteLength === 'number') {
    try {
      const text = new TextDecoder('utf-8').decode(raw as Uint8Array);
      const parsed = JSON.parse(text);
      if (Array.isArray(parsed)) return parsed;
    } catch {
      return null;
    }
  }
  if (typeof raw === 'string' && raw.trim().startsWith('[')) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
    } catch {
      return null;
    }
  }
  return null;
}

function isUserStatusMuteIndexName(name: unknown): boolean {
  if (typeof name !== 'string') return false;
  const lower = name.trim().toLowerCase();
  return lower === 'userstatusmute' || lower === 'user_status_mute';
}

/**
 * Extracts currently hidden/muted WhatsApp status contact JIDs from WhatsApp
 * app-state sync mutations (`SyncActionValue.userStatusMuteAction`, index `userStatusMute`).
 */
export function extractUserStatusMuteJidsFromMutations(
  mutations: UserStatusMuteMutationLike[]
): Set<string> {
  const hidden = new Set<string>();
  for (const mutation of mutations) {
    const action = mutation?.syncAction?.value?.userStatusMuteAction;
    const rawIndex = parseMutationIndexParts(mutation);
    if (!action && !isUserStatusMuteIndexName(rawIndex?.[0])) continue;

    const rawJid = typeof rawIndex?.[1] === 'string' ? rawIndex[1] : null;
    const normJid = normalizeStatusContactJid(rawJid);
    if (!normJid) continue;

    // SyncdOperation.REMOVE is 1 in WAProto
    const isRemove = mutation?.operation === 1 || mutation?.operation === 'REMOVE';
    if (isRemove || action?.muted === false) {
      hidden.delete(normJid);
    } else if (action?.muted === true) {
      hidden.add(normJid);
    }
  }
  return hidden;
}

/**
 * Extracts saved WhatsApp address-book contact names and LID↔PN mappings from
 * `contactAction` (`critical_unblock_low`) and `lidContactAction` app-state sync mutations.
 */
export function extractContactRecordsFromMutations(
  mutations: UserStatusMuteMutationLike[]
): SyncedContactRecord[] {
  const out: SyncedContactRecord[] = [];
  const cleanStr = (v: unknown): string | undefined => {
    if (typeof v !== 'string') return undefined;
    const t = v.trim();
    return t.length > 0 ? t : undefined;
  };

  for (const mutation of mutations) {
    const isRemove = mutation?.operation === 1 || mutation?.operation === 'REMOVE';
    if (isRemove) continue;

    const value = mutation?.syncAction?.value;
    if (!value) continue;
    const parts = parseMutationIndexParts(mutation);
    const id = normalizeStatusContactJid(typeof parts?.[1] === 'string' ? parts[1] : null);

    if (value.contactAction) {
      const ca = value.contactAction;
      const lid = normalizeStatusContactJid(ca.lidJid);
      const pn =
        (id && id.endsWith('@s.whatsapp.net') ? id : null) ||
        normalizeStatusContactJid(ca.pnJid);
      const name = cleanStr(ca.fullName) || cleanStr(ca.firstName);
      const username = cleanStr(ca.username);
      if (id || lid || pn) {
        out.push({
          ...(id ? { id } : {}),
          ...(lid ? { lid } : {}),
          ...(pn ? { phoneNumber: pn } : {}),
          ...(name ? { name } : {}),
          ...(username ? { username } : {}),
        });
      }
    }

    if (value.lidContactAction && id) {
      const lca = value.lidContactAction;
      const name = cleanStr(lca.fullName) || cleanStr(lca.firstName);
      const username = cleanStr(lca.username);
      out.push({
        id,
        ...(id.endsWith('@lid') ? { lid: id } : {}),
        ...(name ? { name } : {}),
        ...(username ? { username } : {}),
      });
    }
  }
  return out;
}

export function isPosterHiddenFromAutomation(params: {
  candidateJids: Array<string | null | undefined>;
  whatsappHiddenJids: ReadonlySet<string>;
  exemptedJids: ReadonlySet<string>;
}): boolean {
  const normalizedCandidates = params.candidateJids
    .map((j) => normalizeStatusContactJid(j))
    .filter((j): j is string => Boolean(j));
  if (normalizedCandidates.length === 0) return false;

  const isHiddenInWhatsApp = normalizedCandidates.some((jid) =>
    params.whatsappHiddenJids.has(jid)
  );
  if (!isHiddenInWhatsApp) return false;

  const isExempted = normalizedCandidates.some((jid) =>
    params.exemptedJids.has(jid)
  );
  return !isExempted;
}

export function validateHiddenStatusExemptionUpdate(params: {
  targetJid: string;
  aliases?: Array<string | null | undefined>;
  exempted: boolean;
  whatsappHiddenJids: ReadonlySet<string>;
  currentExemptedJids: ReadonlySet<string>;
}): { ok: true; canonicalJid: string } | { ok: false; error: string } {
  const canonicalJid = normalizeStatusContactJid(params.targetJid);
  if (!canonicalJid) {
    return { ok: false, error: 'Invalid WhatsApp contact JID.' };
  }
  const candidates = [
    canonicalJid,
    ...(params.aliases ?? [])
      .map((a) => normalizeStatusContactJid(a))
      .filter((a): a is string => Boolean(a)),
  ];
  const isRealHidden = candidates.some((j) => params.whatsappHiddenJids.has(j));
  const isAlreadyExempt = candidates.some((j) => params.currentExemptedJids.has(j));

  if (params.exempted) {
    if (!isRealHidden) {
      return {
        ok: false,
        error:
          'Only contacts hidden on WhatsApp can be exempted. Hide this contact on WhatsApp first, then tap Refresh.',
      };
    }
    return { ok: true, canonicalJid };
  }

  // Returning to hidden is only permitted for real WhatsApp-hidden contacts or previously exempted ones
  if (!isRealHidden && !isAlreadyExempt) {
    return {
      ok: false,
      error:
        'Normal contacts cannot be hidden from the bot. Hide this contact in WhatsApp, then tap Refresh.',
    };
  }
  return { ok: true, canonicalJid };
}

export function buildHiddenStatusStateSummary(params: {
  contacts: HiddenStatusContact[];
  exemptedJids: string[];
  scanning: boolean;
  lastScannedAt: string | null;
  scanError: string | null;
}): HiddenStatusState {
  const sorted = [...params.contacts].sort((a, b) => {
    if (a.exempted !== b.exempted) return a.exempted ? 1 : -1;
    const aActive = Boolean(a.hasActiveStatus);
    const bActive = Boolean(b.hasActiveStatus);
    if (aActive !== bActive) return aActive ? -1 : 1;
    const aNamed = a.hasSavedName !== false;
    const bNamed = b.hasSavedName !== false;
    if (aNamed !== bNamed) return aNamed ? -1 : 1;
    return a.displayName.localeCompare(b.displayName);
  });
  const exemptedCount = sorted.filter((c) => c.exempted).length;
  const activeStatusCount = sorted.filter((c) => c.hasActiveStatus).length;
  const totalHiddenCount = sorted.length;
  return {
    scanning: params.scanning,
    lastScannedAt: params.lastScannedAt,
    scanError: params.scanError,
    contacts: sorted,
    exemptedJids: [...params.exemptedJids],
    totalHiddenCount,
    activeStatusCount,
    blockedCount: Math.max(0, totalHiddenCount - exemptedCount),
    exemptedCount,
  };
}

