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

export type IncomingStatusKind = 'broadcast' | 'group_status' | 'status_mention';

export interface StatusMessageKeyLike {
  remoteJid?: string | null;
  fromMe?: boolean | null;
  id?: string | null;
  participant?: string | null;
}

export interface ClassifiedIncomingStatus {
  kind: IncomingStatusKind;
  /** Unique ID used for deduplicating reads/likes (for mentions, prefers the referenced status ID). */
  statusId: string;
  /** Original message key where the packet arrived. */
  originKey: StatusMessageKeyLike;
  /** Primary key passed to `sock.readMessages(...)`. */
  readKey: StatusMessageKeyLike;
  /** Chat JID to send the reaction to (`status@broadcast` for broadcast/mention, or group JID for group status). */
  reactTargetJid: string;
  /** Contact JID of the status author (used for hidden/exempted enforcement and `statusJidList`). */
  posterJid: string;
  /** Optional PN alias carried on the message key. */
  posterPn?: string;
  isGroupMention: boolean;
  /** Inner message payload unwrapped from `groupStatusMessageV2` / `groupStatusMessage` when applicable. */
  contentMessage: Record<string, unknown>;
}

const STATUS_WRAPPER_KEYS = [
  'ephemeralMessage',
  'viewOnceMessage',
  'viewOnceMessageV2',
  'viewOnceMessageV2Extension',
  'documentWithCaptionMessage',
] as const;

function unwrapGroupStatusContainer(
  message: Record<string, unknown> | null | undefined,
  depth = 0
): Record<string, unknown> | null {
  if (!message || typeof message !== 'object' || depth > 5) return null;
  const v2 = message.groupStatusMessageV2 as { message?: Record<string, unknown> } | undefined;
  if (v2?.message && typeof v2.message === 'object') {
    return v2.message;
  }
  const v1 = message.groupStatusMessage as { message?: Record<string, unknown> } | undefined;
  if (v1?.message && typeof v1.message === 'object') {
    return v1.message;
  }
  for (const key of STATUS_WRAPPER_KEYS) {
    const inner = (message[key] as { message?: Record<string, unknown> } | undefined)?.message;
    if (inner && typeof inner === 'object') {
      const found = unwrapGroupStatusContainer(inner, depth + 1);
      if (found) return found;
    }
  }
  return null;
}

function hasContextInfoGroupStatus(
  message: Record<string, unknown> | null | undefined,
  depth = 0
): boolean {
  if (!message || typeof message !== 'object' || depth > 5) return false;
  for (const [key, val] of Object.entries(message)) {
    if (!val || typeof val !== 'object') continue;
    const obj = val as { contextInfo?: { isGroupStatus?: boolean }; message?: Record<string, unknown> };
    if (obj.contextInfo?.isGroupStatus === true) return true;
    if (
      STATUS_WRAPPER_KEYS.includes(key as (typeof STATUS_WRAPPER_KEYS)[number]) &&
      obj.message &&
      hasContextInfoGroupStatus(obj.message, depth + 1)
    ) {
      return true;
    }
  }
  return false;
}

export function isGroupStatusMessageLike(msg: {
  key?: StatusMessageKeyLike | null;
  message?: Record<string, unknown> | null;
  isGroupStatus?: boolean | null;
}): boolean {
  const remoteJid = msg.key?.remoteJid || '';
  if (!remoteJid.endsWith('@g.us')) return false;
  if (msg.isGroupStatus === true) return true;
  if (!msg.message || typeof msg.message !== 'object') return false;
  return (
    Boolean(unwrapGroupStatusContainer(msg.message)) ||
    hasContextInfoGroupStatus(msg.message)
  );
}

export function extractStatusMentionInfo(
  message: Record<string, unknown> | null | undefined,
  depth = 0
): { statusId?: string; statusKey?: StatusMessageKeyLike; isGroupMention: boolean } | null {
  if (!message || typeof message !== 'object' || depth > 5) return null;

  const groupProto = (
    message.groupStatusMentionMessage as
      | { message?: { protocolMessage?: { type?: number | string; key?: StatusMessageKeyLike } } }
      | undefined
  )?.message?.protocolMessage;
  const userProto = (
    message.statusMentionMessage as
      | { message?: { protocolMessage?: { type?: number | string; key?: StatusMessageKeyLike } } }
      | undefined
  )?.message?.protocolMessage;

  const protocol = groupProto || userProto;
  if (
    protocol &&
    (protocol.type === 25 || protocol.type === 'STATUS_MENTION_MESSAGE')
  ) {
    return {
      statusId: typeof protocol.key?.id === 'string' && protocol.key.id.trim()
        ? protocol.key.id.trim()
        : undefined,
      statusKey: protocol.key ?? undefined,
      isGroupMention: Boolean(groupProto),
    };
  }

  for (const key of STATUS_WRAPPER_KEYS) {
    const inner = (message[key] as { message?: Record<string, unknown> } | undefined)?.message;
    if (inner && typeof inner === 'object') {
      const found = extractStatusMentionInfo(inner, depth + 1);
      if (found) return found;
    }
  }
  return null;
}

const NON_CONTENT_STATUS_KEYS = new Set([
  'protocolMessage',
  'reactionMessage',
  'encReactionMessage',
  'senderKeyDistributionMessage',
  'fastRatchetKeySenderKeyDistributionMessage',
  'messageContextInfo',
  'keepInChatMessage',
  'pinInChatMessage',
  'secretEncryptedMessage',
  'messageHistoryBundle',
  'pollUpdateMessage',
]);

export function hasViewableStatusPayload(
  message: Record<string, unknown> | null | undefined,
  depth = 0
): boolean {
  if (!message || typeof message !== 'object' || depth > 5) return false;
  if (message.protocolMessage || message.reactionMessage || message.encReactionMessage) {
    return false;
  }

  for (const key of STATUS_WRAPPER_KEYS) {
    const inner = (message[key] as { message?: Record<string, unknown> } | undefined)?.message;
    if (inner && typeof inner === 'object') {
      if (hasViewableStatusPayload(inner, depth + 1)) return true;
    }
  }

  for (const [key, val] of Object.entries(message)) {
    if (val === undefined || val === null) continue;
    if (STATUS_WRAPPER_KEYS.includes(key as (typeof STATUS_WRAPPER_KEYS)[number])) continue;
    if (NON_CONTENT_STATUS_KEYS.has(key)) continue;
    if (key === 'conversation') {
      if (typeof val === 'string') return true;
      continue;
    }
    if (typeof val === 'object') return true;
  }

  return false;
}

/**
 * Classifies any incoming WhatsApp status packet:
 * - personal broadcast status (`status@broadcast`)
 * - group status (`isGroupStatus`, `groupStatusMessageV2`, `groupStatusMessage`, `contextInfo.isGroupStatus`)
 * - status mention (`statusMentionMessage`, `groupStatusMentionMessage` with `STATUS_MENTION_MESSAGE`)
 */
export function classifyIncomingStatus(msg: {
  key?: (StatusMessageKeyLike & { participantPn?: string | null; senderPn?: string | null }) | null;
  message?: Record<string, unknown> | null;
  isGroupStatus?: boolean | null;
}): ClassifiedIncomingStatus | null {
  const key = msg?.key;
  const message = msg?.message;
  const msgId = typeof key?.id === 'string' ? key.id.trim() : '';
  if (!key || !msgId || !message || typeof message !== 'object' || key.fromMe) {
    return null;
  }

  const remoteJid = typeof key.remoteJid === 'string' ? key.remoteJid : '';
  const posterPn =
    (typeof key.participantPn === 'string' && key.participantPn) ||
    (typeof key.senderPn === 'string' && key.senderPn) ||
    undefined;

  // 1. Personal / Broadcast status (`status@broadcast`)
  if (isStatusBroadcastJid(remoteJid)) {
    if (!hasViewableStatusPayload(message)) return null;
    const posterJid =
      (typeof key.participant === 'string' && key.participant.trim()) ||
      posterPn ||
      '';
    return {
      kind: 'broadcast',
      statusId: msgId,
      originKey: key,
      readKey: key,
      reactTargetJid: 'status@broadcast',
      posterJid,
      posterPn,
      isGroupMention: false,
      contentMessage: message,
    };
  }

  // 2. Status Mention (`statusMentionMessage` or `groupStatusMentionMessage`)
  const mention = extractStatusMentionInfo(message);
  if (mention?.statusId) {
    const isGroupOrigin = remoteJid.endsWith('@g.us');
    const posterJid =
      (typeof mention.statusKey?.participant === 'string' && mention.statusKey.participant) ||
      (typeof key.participant === 'string' && key.participant) ||
      (!isGroupOrigin ? remoteJid : '');
    const targetRemote =
      (typeof mention.statusKey?.remoteJid === 'string' && mention.statusKey.remoteJid) ||
      'status@broadcast';
    const readKey: StatusMessageKeyLike = {
      remoteJid: targetRemote,
      id: mention.statusId,
      fromMe: false,
      ...(posterJid ? { participant: posterJid } : {}),
    };
    return {
      kind: 'status_mention',
      statusId: mention.statusId,
      originKey: key,
      readKey,
      reactTargetJid: targetRemote,
      posterJid,
      posterPn,
      isGroupMention: mention.isGroupMention || isGroupOrigin,
      contentMessage: message,
    };
  }

  // 3. Group Status (`@g.us` with `isGroupStatus` flag or `groupStatusMessageV2` / `groupStatusMessage`)
  if (isGroupStatusMessageLike(msg)) {
    if (message.protocolMessage) return null;
    const inner = unwrapGroupStatusContainer(message) ?? message;
    const posterJid =
      (typeof key.participant === 'string' && key.participant.trim()) ||
      posterPn ||
      '';
    return {
      kind: 'group_status',
      statusId: msgId,
      originKey: key,
      readKey: key,
      reactTargetJid: remoteJid,
      posterJid,
      posterPn,
      isGroupMention: false,
      contentMessage: inner,
    };
  }

  return null;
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

export interface HiddenStatusCollectionDiagnostic {
  name: string;
  status: 'ok' | 'partial' | 'empty' | 'error' | 'rate_limited';
  pagesFetched: number;
  finalVersion: number;
  hasMorePatches: boolean;
  snapshotRecords: number;
  patchCount: number;
  patchMutations: number;
  externalPatchDownloads: number;
  decodedCount: number;
  missingKeyCount: number;
  missingKeyIds: string[];
  decryptErrorCount: number;
  statusMuteMatches: number;
  error?: string;
  indexCounts: Record<string, number>;
  actionKeyCounts: Record<string, number>;
}

export interface HiddenStatusRecentDecision {
  at: string;
  kind: IncomingStatusKind;
  decision: 'SKIP_HIDDEN' | 'ALLOW_EXEMPT' | 'ALLOW_NOT_HIDDEN';
  posterJid: string;
  posterPn?: string;
  aliasCount: number;
  lidMapped: boolean;
  hiddenSetSize: number;
}

export interface HiddenStatusKeyRequestStatus {
  attempted: boolean;
  requestedIds: string[];
  skippedCooldownIds: string[];
  msgId?: string;
  error?: string;
  sentAt?: string;
}

export interface HiddenStatusScanDiagnostics {
  scannedAt: string;
  durationMs: number;
  availableKeyCount: number;
  rateLimited: boolean;
  preservedPreviousList: boolean;
  mergedPartialScan: boolean;
  discoveredCount: number;
  activeHiddenSetSize: number;
  pnCount: number;
  lidCount: number;
  exemptedCount: number;
  mediaHost: string | null;
  keyRequestStatus?: HiddenStatusKeyRequestStatus | null;
  lastKeyShareAt?: string | null;
  lastKeyShareId?: string | null;
  collections: HiddenStatusCollectionDiagnostic[];
  recentDecisions: HiddenStatusRecentDecision[];
  rawLogLines: string[];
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
  diagnostics?: HiddenStatusScanDiagnostics | null;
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
  diagnostics: null,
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
      statusPrivacy?: unknown;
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
  return (
    lower === 'userstatusmute' ||
    lower === 'user_status_mute' ||
    lower === 'statusmute' ||
    lower === 'status_mute'
  );
}

/**
 * Inspects a decoded app-state mutation and returns its raw index name and
 * active `syncAction.value` field names for diagnostic logging (no message content).
 */
export function inspectAppStateMutationMeta(mutation: UserStatusMuteMutationLike): {
  indexName: string | null;
  targetJid: string | null;
  actionKeys: string[];
  operation: 'SET' | 'REMOVE' | 'UNKNOWN';
  mutedValue?: boolean;
} {
  const parts = parseMutationIndexParts(mutation);
  const indexName = typeof parts?.[0] === 'string' && parts[0].trim() ? parts[0].trim() : null;
  const targetJid =
    typeof parts?.[1] === 'string' ? normalizeStatusContactJid(parts[1]) : null;
  const value = mutation?.syncAction?.value;
  const actionKeys: string[] = [];
  if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== null && v !== undefined && k !== 'timestamp') {
        actionKeys.push(k);
      }
    }
  }
  const opRaw = mutation?.operation;
  const operation: 'SET' | 'REMOVE' | 'UNKNOWN' =
    opRaw === 1 || opRaw === 'REMOVE'
      ? 'REMOVE'
      : opRaw === 0 || opRaw === 'SET' || opRaw === undefined || opRaw === null
        ? 'SET'
        : 'UNKNOWN';
  const mutedRaw = value?.userStatusMuteAction?.muted;
  return {
    indexName,
    targetJid,
    actionKeys,
    operation,
    ...(typeof mutedRaw === 'boolean' ? { mutedValue: mutedRaw } : {}),
  };
}

/**
 * Tracks explicit mute additions AND explicit unmute/REMOVE removals from decoded
 * app-state mutations so partial scans can safely merge without wiping known hidden contacts.
 */
export function extractUserStatusMuteChangesFromMutations(
  mutations: UserStatusMuteMutationLike[]
): { muted: Set<string>; unmuted: Set<string>; rawMatches: number } {
  const muted = new Set<string>();
  const unmuted = new Set<string>();
  let rawMatches = 0;
  for (const mutation of mutations) {
    const action = mutation?.syncAction?.value?.userStatusMuteAction;
    const rawIndex = parseMutationIndexParts(mutation);
    if (!action && !isUserStatusMuteIndexName(rawIndex?.[0])) continue;

    rawMatches++;
    const rawJid = typeof rawIndex?.[1] === 'string' ? rawIndex[1] : null;
    const normJid = normalizeStatusContactJid(rawJid);
    if (!normJid) continue;

    // SyncdOperation.REMOVE is 1 in WAProto
    const isRemove = mutation?.operation === 1 || mutation?.operation === 'REMOVE';
    if (isRemove || action?.muted === false) {
      muted.delete(normJid);
      unmuted.add(normJid);
    } else if (action?.muted === true) {
      unmuted.delete(normJid);
      muted.add(normJid);
    }
  }
  return { muted, unmuted, rawMatches };
}

/**
 * Extracts currently hidden/muted WhatsApp status contact JIDs from WhatsApp
 * app-state sync mutations (`SyncActionValue.userStatusMuteAction`, index `userStatusMute`).
 */
export function extractUserStatusMuteJidsFromMutations(
  mutations: UserStatusMuteMutationLike[]
): Set<string> {
  return extractUserStatusMuteChangesFromMutations(mutations).muted;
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
  diagnostics?: HiddenStatusScanDiagnostics | null;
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
    ...(params.diagnostics !== undefined ? { diagnostics: params.diagnostics } : {}),
  };
}

