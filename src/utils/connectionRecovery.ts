export type ConnectionFailureCategory =
  | 'none'
  | 'network_interruption'
  | 'auth_revoked'
  | 'backup_unavailable'
  | 'worker_restart'
  | 'licence_expired'
  | 'wa_unavailable'
  | 'recovery_in_progress'
  | 'connection_replaced'
  | 'forbidden'
  | 'unknown';

export interface DisconnectClassification {
  category: ConnectionFailureCategory;
  shouldReconnect: boolean;
  canRestoreBackup: boolean;
  technicalReason: string;
  userMessage: string;
}

/**
 * Standard Baileys / WhatsApp Web socket disconnect codes.
 * Kept numeric here so client & pure unit tests don't need to import Baileys runtime.
 */
export const WA_DISCONNECT_CODES = {
  connectionClosed: 428,
  connectionLost: 408,
  connectionReplaced: 440,
  timedOut: 408,
  loggedOut: 401,
  badSession: 500,
  restartRequired: 515,
  multideviceMismatch: 411,
  forbidden: 403,
  unavailableService: 503,
} as const;

export function classifyDisconnectReason(
  statusCode: number | undefined | null,
  context?: { manualDisconnect?: boolean; licenseExpired?: boolean; backupFailed?: boolean }
): DisconnectClassification {
  if (context?.licenseExpired) {
    return {
      category: 'licence_expired',
      shouldReconnect: false,
      canRestoreBackup: false,
      technicalReason: 'Licence expired or inactive',
      userMessage: 'Your licence expired. Bot is paused — renew to resume automatically.',
    };
  }
  if (context?.manualDisconnect) {
    return {
      category: 'none',
      shouldReconnect: false,
      canRestoreBackup: false,
      technicalReason: 'Manual disconnect requested',
      userMessage: 'Disconnected by user. Tap Reconnect anytime to resume.',
    };
  }
  if (context?.backupFailed) {
    return {
      category: 'backup_unavailable',
      shouldReconnect: true,
      canRestoreBackup: true,
      technicalReason: 'Session backup unavailable during restore',
      userMessage: 'Saved backup is temporarily unavailable. Retrying recovery shortly.',
    };
  }

  switch (statusCode) {
    case WA_DISCONNECT_CODES.loggedOut:
      return {
        category: 'auth_revoked',
        shouldReconnect: false,
        canRestoreBackup: false,
        technicalReason: 'HTTP 401 loggedOut — unlinked from phone',
        userMessage: 'WhatsApp unlinked this device from your phone. Pair again to reconnect.',
      };
    case WA_DISCONNECT_CODES.badSession:
      return {
        category: 'auth_revoked',
        shouldReconnect: false,
        canRestoreBackup: true,
        technicalReason: 'HTTP 500 badSession — session keys invalid or corrupt',
        userMessage: 'Session keys became invalid. Trying saved backup before requesting re-pair.',
      };
    case WA_DISCONNECT_CODES.multideviceMismatch:
      return {
        category: 'auth_revoked',
        shouldReconnect: false,
        canRestoreBackup: true,
        technicalReason: 'HTTP 411 multideviceMismatch — device state out of sync',
        userMessage: 'WhatsApp reported a device sync mismatch. Trying saved backup before re-pair.',
      };
    case WA_DISCONNECT_CODES.forbidden:
      return {
        category: 'forbidden',
        shouldReconnect: false,
        canRestoreBackup: false,
        technicalReason: 'HTTP 403 forbidden — connection rejected by WhatsApp',
        userMessage: 'WhatsApp rejected this connection (403). Check your phone and tap Reconnect.',
      };
    case WA_DISCONNECT_CODES.connectionReplaced:
      return {
        category: 'connection_replaced',
        shouldReconnect: true,
        canRestoreBackup: false,
        technicalReason: 'HTTP 440 connectionReplaced — another session opened',
        userMessage: 'Another WhatsApp Web session briefly took over. Waiting before reconnecting.',
      };
    case WA_DISCONNECT_CODES.restartRequired:
      return {
        category: 'worker_restart',
        shouldReconnect: true,
        canRestoreBackup: false,
        technicalReason: 'HTTP 515 restartRequired — WhatsApp requested socket restart',
        userMessage: 'WhatsApp requested a quick socket restart. Reconnecting automatically...',
      };
    case WA_DISCONNECT_CODES.unavailableService:
      return {
        category: 'wa_unavailable',
        shouldReconnect: true,
        canRestoreBackup: false,
        technicalReason: 'HTTP 503 unavailableService — WhatsApp temporarily unavailable',
        userMessage: 'WhatsApp service is temporarily unavailable. Retrying with backoff...',
      };
    case WA_DISCONNECT_CODES.connectionClosed:
    case WA_DISCONNECT_CODES.connectionLost:
      return {
        category: 'network_interruption',
        shouldReconnect: true,
        canRestoreBackup: false,
        technicalReason: `HTTP ${statusCode} — network interruption or timeout`,
        userMessage: 'Temporary network interruption. Reconnecting automatically...',
      };
    default:
      return {
        category: statusCode ? 'unknown' : 'network_interruption',
        shouldReconnect: true,
        canRestoreBackup: false,
        technicalReason: statusCode
          ? `Disconnect code ${statusCode}`
          : 'Socket closed without status code',
        userMessage: statusCode
          ? `Connection interrupted (code ${statusCode}). Reconnecting automatically...`
          : 'Temporary network interruption. Reconnecting automatically...',
      };
  }
}

/**
 * Exponential backoff with bounded random jitter to prevent thundering herds
 * when many customer sessions reconnect after a restart or WhatsApp outage.
 */
export function computeReconnectBackoffMs(
  attempt: number,
  opts?: {
    baseMs?: number;
    maxMs?: number;
    jitterRatio?: number;
    random?: () => number;
  }
): number {
  const safeAttempt = Math.max(0, Math.min(20, Math.floor(attempt)));
  const baseMs = Math.max(250, opts?.baseMs ?? 1500);
  const maxMs = Math.max(baseMs, opts?.maxMs ?? 60_000);
  const jitterRatio = Math.max(0, Math.min(0.5, opts?.jitterRatio ?? 0.25));
  const rand = opts?.random ?? Math.random;

  const exponential = Math.min(maxMs, baseMs * Math.pow(2, Math.min(safeAttempt, 6)));
  const spread = exponential * jitterRatio;
  const jitterOffset = (rand() * 2 - 1) * spread;
  return Math.max(baseMs, Math.min(maxMs, Math.round(exponential + jitterOffset)));
}

/**
 * Determines whether a new worker may acquire an existing lease.
 * Active leases belonging to a different live worker are respected until expired.
 */
export function shouldTakeOverLease(params: {
  existingOwnerId?: string | null;
  existingExpiresAtMs?: number | null;
  currentOwnerId: string;
  nowMs?: number;
  forceTakeover?: boolean;
}): { allowed: boolean; staleTakeover: boolean } {
  const now = params.nowMs ?? Date.now();
  const existingOwner = params.existingOwnerId?.trim() || '';
  const expiresAt = typeof params.existingExpiresAtMs === 'number' ? params.existingExpiresAtMs : 0;

  if (!existingOwner || expiresAt <= now) {
    return { allowed: true, staleTakeover: Boolean(existingOwner && expiresAt > 0) };
  }
  if (existingOwner === params.currentOwnerId) {
    return { allowed: true, staleTakeover: false };
  }
  if (params.forceTakeover) {
    return { allowed: true, staleTakeover: true };
  }
  return { allowed: false, staleTakeover: false };
}

export interface ReconnectionQueueItem {
  uid: string;
  attempts: number;
  nextAttemptAtMs: number;
  lastError: string | null;
  lastFailureCategory: ConnectionFailureCategory;
}

/**
 * Bounded per-UID reconnection scheduler with exponential backoff + jitter.
 * Prevents duplicate concurrent reconnect attempts and tracks failed recoveries
 * for Admin Panel monitoring.
 */
export class ReconnectionQueue {
  private readonly items = new Map<string, ReconnectionQueueItem>();
  private readonly inFlight = new Set<string>();
  private readonly maxAttemptsBeforePause: number;
  private readonly baseBackoffMs: number;
  private readonly maxBackoffMs: number;
  private readonly randomFn: () => number;
  public totalFailedRecoveries = 0;

  constructor(opts?: {
    maxAttemptsBeforePause?: number;
    baseBackoffMs?: number;
    maxBackoffMs?: number;
    random?: () => number;
  }) {
    this.maxAttemptsBeforePause = Math.max(1, opts?.maxAttemptsBeforePause ?? 10);
    this.baseBackoffMs = Math.max(500, opts?.baseBackoffMs ?? 8_000);
    this.maxBackoffMs = Math.max(this.baseBackoffMs, opts?.maxBackoffMs ?? 2 * 60 * 1000);
    this.randomFn = opts?.random ?? Math.random;
  }

  public isDue(uid: string, nowMs = Date.now()): boolean {
    if (this.inFlight.has(uid)) return false;
    const item = this.items.get(uid);
    if (!item) return true;
    return nowMs >= item.nextAttemptAtMs;
  }

  public markInFlight(uid: string): boolean {
    if (this.inFlight.has(uid)) return false;
    this.inFlight.add(uid);
    return true;
  }

  public markSuccess(uid: string): void {
    this.inFlight.delete(uid);
    this.items.delete(uid);
  }

  public markFailure(
    uid: string,
    error: string,
    category: ConnectionFailureCategory = 'unknown',
    nowMs = Date.now()
  ): ReconnectionQueueItem {
    this.inFlight.delete(uid);
    const prev = this.items.get(uid);
    const attempts = (prev?.attempts ?? 0) + 1;
    const delayMs = computeReconnectBackoffMs(attempts - 1, {
      baseMs: this.baseBackoffMs,
      maxMs: this.maxBackoffMs,
      random: this.randomFn,
    });
    const entry: ReconnectionQueueItem = {
      uid,
      attempts,
      nextAttemptAtMs: nowMs + (attempts >= this.maxAttemptsBeforePause ? this.maxBackoffMs : delayMs),
      lastError: error.slice(0, 220),
      lastFailureCategory: category,
    };
    this.items.set(uid, entry);
    this.totalFailedRecoveries += 1;
    return entry;
  }

  public releaseInFlight(uid: string): void {
    this.inFlight.delete(uid);
  }

  public remove(uid: string): void {
    this.inFlight.delete(uid);
    this.items.delete(uid);
  }

  public getItem(uid: string): ReconnectionQueueItem | null {
    const entry = this.items.get(uid);
    return entry ? { ...entry } : null;
  }

  public getStats(): {
    queuedCount: number;
    inFlightCount: number;
    totalFailedRecoveries: number;
    entries: ReconnectionQueueItem[];
  } {
    const entries = Array.from(this.items.values())
      .sort((a, b) => a.nextAttemptAtMs - b.nextAttemptAtMs)
      .slice(0, 50)
      .map((e) => ({ ...e }));
    return {
      queuedCount: this.items.size,
      inFlightCount: this.inFlight.size,
      totalFailedRecoveries: this.totalFailedRecoveries,
      entries,
    };
  }
}

export function formatFailureCategoryLabel(
  category?: ConnectionFailureCategory | null
): string {
  switch (category) {
    case 'network_interruption':
      return 'Network Interruption';
    case 'auth_revoked':
      return 'Unlinked / Auth Revoked';
    case 'backup_unavailable':
      return 'Backup Unavailable';
    case 'worker_restart':
      return 'Worker Restart';
    case 'licence_expired':
      return 'Licence Expired';
    case 'wa_unavailable':
      return 'WhatsApp Unavailable';
    case 'recovery_in_progress':
      return 'Recovery in Progress';
    case 'connection_replaced':
      return 'Connection Replaced';
    case 'forbidden':
      return 'Rejected by WhatsApp';
    case 'unknown':
      return 'Connection Interrupted';
    default:
      return 'Healthy';
  }
}
