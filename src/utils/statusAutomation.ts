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

  // Auto-Like Status is now independently controllable so users can toggle it
  // alongside Auto-View without forcing Auto-View ON/OFF.
  const autoLikeEnabled =
    typeof patch.autoLikeEnabled === 'boolean'
      ? patch.autoLikeEnabled
      : current.autoLikeEnabled;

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
