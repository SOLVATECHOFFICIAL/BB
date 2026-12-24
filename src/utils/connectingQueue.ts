export type ConnectingEntryStatus =
  | 'waiting'
  | 'connecting'
  | 'connected'
  | 'paused'
  | 'needs_attention'
  | 'logged_out'
  | 'eliminated_no_license'
  | 'eliminated_suspended'
  | 'eliminated_never_linked';

export type ConnectingQueuePhase =
  | 'idle'
  | 'eliminating'
  | 'connecting'
  | 'cooling_down'
  | 'completed';

export interface ConnectingQueueUser {
  uid: string;
  name: string;
  email: string;
  phone: string;
  status: ConnectingEntryStatus;
  attemptsInPass: number;
  totalAttempts: number;
  lastError: string | null;
  updatedAt: string;
  connectedAt: string | null;
  notifiedLoggedOut: boolean;
  /** True once a single polite "couldn't reconnect automatically" notification was sent. */
  notifiedNeedsAttention?: boolean;
  /** True when user actively tapped "Reconnect now" on the website and jumped to the front. */
  priority?: boolean;
  /** Timestamp used to order priority users ahead of standard queue entries. */
  priorityRequestedAt?: string | null;
  /** Populated when saved backup metadata points to a different storage provider. */
  providerMismatch?: string | null;
  /** ISO timestamp for the single quiet delayed safety retry outside the main queue. */
  delayedRetryAt?: string | null;
  /** True once the single delayed safety retry has already been attempted. */
  delayedRetryUsed?: boolean;
}

export interface ConnectingQueueCounts {
  connected: number;
  waiting: number;
  connecting: number;
  paused: number;
  needsAttention: number;
  loggedOut: number;
  eliminatedNoLicense: number;
  eliminatedSuspended: number;
  eliminatedNeverLinked: number;
}

export interface ConnectingQueueSnapshot {
  runId: string;
  phase: ConnectingQueuePhase;
  passNumber: number;
  maxPasses: number;
  maxAttemptsPerPass: number;
  concurrency: number;
  startedAt: string;
  updatedAt: string;
  finishedAt: string | null;
  nextPassAt: string | null;
  totalUsers: number;
  processedCount: number;
  currentUid: string | null;
  activeUids: string[];
  counts: ConnectingQueueCounts;
  users: ConnectingQueueUser[];
}

export interface CustomerQueueStatus {
  queueActive: boolean;
  phase: ConnectingQueuePhase;
  passNumber: number;
  maxPasses: number;
  status: ConnectingEntryStatus | null;
  /** 1-based position among users currently waiting to connect, or null if not waiting. */
  position: number | null;
  waitingTotal: number;
  concurrency: number;
  attemptsInPass: number;
  maxAttemptsPerPass: number;
  priority: boolean;
  lastError: string | null;
  nextPassAt: string | null;
  delayedRetryAt?: string | null;
}

export interface ConnectingCandidateInput {
  uid: string;
  fullName?: string | null;
  email?: string | null;
  phoneNumberNormalized?: string | null;
  role?: string | null;
  accountStatus?: string | null;
  subscriptionStatus?: string | null;
  isLifetime?: boolean;
  expiresAt?: string | null;
  trialExpiresAt?: string | null;
  hasSavedSession?: boolean;
  sessionRevoked?: boolean;
  isAlreadyConnected?: boolean;
  /** Non-empty description when backup lives on a different storage provider. */
  providerMismatch?: string | null;
  /** True while Admin Global Free Access is switched ON (treats every non-suspended user as active). */
  freeAccessActive?: boolean;
  /** Optional hint to reconnect active users / group owners ahead of idle accounts. */
  lastActiveAtMs?: number | null;
}

export interface CompanyQueueContext {
  /** Users currently being handled inside an active 3-pass queue run (do NOT alarm or message yet). */
  activeUids: Set<string>;
  /** Users marked connected in the latest queue run (solved!). */
  connectedUids: Set<string>;
  /** Users stopped permanently after 3 passes or non-retryable backup error. */
  needsAttentionByUid: Map<string, string>;
  /** Users confirmed logged out on WhatsApp during discovery or reconnect. */
  loggedOutByUid: Map<string, string>;
}

/**
 * Default tiered per-attempt timeout:
 * - Pass 1: 75s (fast clean pass, slightly above WhatsApp's 60s connect timeout)
 * - Pass 2+: 120s (patient 2-minute window for stubborn slow accounts)
 */
export function getAttemptTimeoutMsForPass(passNumber: number): number {
  return passNumber <= 1 ? 75_000 : 120_000;
}

export function isCandidateLicenseActive(
  c: ConnectingCandidateInput,
  nowMs = Date.now()
): boolean {
  if (c.freeAccessActive) return true;
  if (c.role === 'admin' || c.role === 'super_admin') return true;
  if (c.isLifetime) return true;
  const status = String(c.subscriptionStatus || '').toLowerCase();
  if (status === 'active') {
    if (!c.expiresAt) return true;
    const exp = Date.parse(c.expiresAt);
    return Number.isFinite(exp) && exp > nowMs;
  }
  if (status === 'trial_active') {
    if (!c.trialExpiresAt) return true;
    const exp = Date.parse(c.trialExpiresAt);
    return Number.isFinite(exp) && exp > nowMs;
  }
  return false;
}

export function classifyUserForConnectingQueue(
  c: ConnectingCandidateInput,
  nowMs = Date.now()
): ConnectingEntryStatus {
  if (String(c.accountStatus || '').toLowerCase() === 'suspended') {
    return 'eliminated_suspended';
  }
  if (c.isAlreadyConnected) {
    return 'connected';
  }
  if (!isCandidateLicenseActive(c, nowMs)) {
    return 'eliminated_no_license';
  }
  if (c.sessionRevoked) {
    return 'logged_out';
  }
  if (!c.hasSavedSession) {
    return 'eliminated_never_linked';
  }
  return 'waiting';
}

export function computeConnectingCounts(users: ConnectingQueueUser[]): ConnectingQueueCounts {
  const counts: ConnectingQueueCounts = {
    connected: 0,
    waiting: 0,
    connecting: 0,
    paused: 0,
    needsAttention: 0,
    loggedOut: 0,
    eliminatedNoLicense: 0,
    eliminatedSuspended: 0,
    eliminatedNeverLinked: 0,
  };
  for (const u of users) {
    switch (u.status) {
      case 'connected':
        counts.connected += 1;
        break;
      case 'waiting':
        counts.waiting += 1;
        break;
      case 'connecting':
        counts.connecting += 1;
        break;
      case 'paused':
        counts.paused += 1;
        break;
      case 'needs_attention':
        counts.needsAttention += 1;
        break;
      case 'logged_out':
        counts.loggedOut += 1;
        break;
      case 'eliminated_no_license':
        counts.eliminatedNoLicense += 1;
        break;
      case 'eliminated_suspended':
        counts.eliminatedSuspended += 1;
        break;
      case 'eliminated_never_linked':
        counts.eliminatedNeverLinked += 1;
        break;
    }
  }
  return counts;
}

export function computeProcessedCount(counts: ConnectingQueueCounts): number {
  return (
    counts.connected +
    counts.needsAttention +
    counts.loggedOut +
    counts.eliminatedNoLicense +
    counts.eliminatedSuspended +
    counts.eliminatedNeverLinked
  );
}
