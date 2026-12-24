import { composeMessageWithLink, type TemplateLinkKey } from './adminMessageTemplates.ts';

export type RecoveryGroupId =
  | 'license_expired'
  | 'trial_expired'
  | 'payment_pending'
  | 'email_unverified'
  | 'whatsapp_unlinked'
  | 'reconnect_failed'
  | 'active_not_connected'
  | 'phone_offline';

export interface RecoveryGroupMeta {
  id: RecoveryGroupId;
  priority: number; // Lower number = higher priority (1 user belongs to AT MOST 1 group)
  label: string;
  shortLabel: string;
  description: string;
  badgeTone: 'rose' | 'amber' | 'sky' | 'violet' | 'emerald' | 'zinc';
  defaultLinkKey: TemplateLinkKey;
  defaultCooldownHours: number;
  defaultMaxReminders: number;
  defaultMessage: string;
  defaultFollowUpMessage: string;
}

/**
 * Strict priority order:
 *   0. Suspended (never messaged — returns null)
 *   1. license_expired   (overrides ALL disconnect/unlink/offline groups!)
 *   2. trial_expired     (overrides ALL disconnect/unlink/offline groups!)
 *   3. payment_pending
 *   4. email_unverified
 *   5. whatsapp_unlinked (401 loggedOut / removedFromPhone)
 *   6. reconnect_failed  (repeated failures / missing or unreadable backup)
 *   7. active_not_connected (active license, never linked)
 *   8. phone_offline     (registered session waiting for phone signal)
 */
export const RECOVERY_GROUPS: RecoveryGroupMeta[] = [
  {
    id: 'license_expired',
    priority: 1,
    label: 'License Ended',
    shortLabel: 'Expired',
    description: 'Paid access expired and bot paused automatically. Beats all reconnect groups.',
    badgeTone: 'rose',
    defaultLinkKey: 'subscription',
    defaultCooldownHours: 24,
    defaultMaxReminders: 2,
    defaultMessage:
      'Hi {name}, your PHANTOM license ended {timeAgo}, so your bot is paused right now. Your WhatsApp session is safely kept — renew below to turn it back on automatically.',
    defaultFollowUpMessage:
      'Hi {name}, just a quick reminder that your PHANTOM license ended {timeAgo}. Renew anytime below and your bot will come right back online.',
  },
  {
    id: 'trial_expired',
    priority: 2,
    label: 'Trial Ended',
    shortLabel: 'Trial',
    description: '30-minute free trial finished without upgrading yet.',
    badgeTone: 'amber',
    defaultLinkKey: 'subscription',
    defaultCooldownHours: 24,
    defaultMaxReminders: 2,
    defaultMessage:
      'Hi {name}, your PHANTOM free trial ended {timeAgo}. We hope you liked it! Pick a plan below to keep your bot running 24/7.',
    defaultFollowUpMessage:
      'Hi {name}, ready to activate your PHANTOM bot again? Your trial ended {timeAgo} — pick a plan below whenever you are ready.',
  },
  {
    id: 'payment_pending',
    priority: 3,
    label: 'Payment Pending',
    shortLabel: 'Payment',
    description: 'Customer has a pending or incomplete subscription payment.',
    badgeTone: 'amber',
    defaultLinkKey: 'subscription',
    defaultCooldownHours: 24,
    defaultMaxReminders: 2,
    defaultMessage:
      'Hi {name}, we noticed your PHANTOM payment is still pending ({timeAgo}). Open your subscription page below to complete or check its status.',
    defaultFollowUpMessage:
      'Hi {name}, friendly follow-up on your pending PHANTOM payment from {timeAgo}. Tap below if you still need to finish activating your plan.',
  },
  {
    id: 'email_unverified',
    priority: 4,
    label: 'Unverified Email',
    shortLabel: 'Unverified',
    description: 'Registered account whose email is not verified yet.',
    badgeTone: 'sky',
    defaultLinkKey: 'signin',
    defaultCooldownHours: 24,
    defaultMaxReminders: 2,
    defaultMessage:
      'Hi {name}, your PHANTOM account email has not been verified yet. Verify it below so you can activate your free trial and connect your WhatsApp bot.',
    defaultFollowUpMessage:
      'Hi {name}, just checking in — you are one quick step away from activating PHANTOM. Verify your email below to get started.',
  },
  {
    id: 'whatsapp_unlinked',
    priority: 5,
    label: 'Unlinked from WhatsApp',
    shortLabel: 'Unlinked',
    description: 'WhatsApp unlinked this device (401 logout), possibly by mistake.',
    badgeTone: 'rose',
    defaultLinkKey: 'pair',
    defaultCooldownHours: 24,
    defaultMaxReminders: 2,
    defaultMessage:
      'Hi {name}, your WhatsApp unlinked from PHANTOM {timeAgo} — if that was by mistake, no worries! You can link it back in seconds below.',
    defaultFollowUpMessage:
      'Hi {name}, quick reminder that your WhatsApp is still unlinked from PHANTOM ({timeAgo}). Tap below whenever you want to re-link.',
  },
  {
    id: 'reconnect_failed',
    priority: 6,
    label: 'Reconnect Failed',
    shortLabel: 'Failed',
    description: 'Auto-reconnect kept failing or backup was missing/unreadable.',
    badgeTone: 'amber',
    defaultLinkKey: 'pair',
    defaultCooldownHours: 24,
    defaultMaxReminders: 2,
    defaultMessage:
      'Hi {name}, we tried reconnecting your PHANTOM bot automatically ({timeAgo}), but WhatsApp did not complete the link. Please tap below to reconnect fresh.',
    defaultFollowUpMessage:
      'Hi {name}, your PHANTOM bot still needs a quick reconnect ({timeAgo}). Open Pair below to bring it straight back online.',
  },
  {
    id: 'active_not_connected',
    priority: 7,
    label: 'Active · Never Connected',
    shortLabel: 'Not Paired',
    description: 'Active license paid right now, but WhatsApp is not paired yet.',
    badgeTone: 'violet',
    defaultLinkKey: 'pair',
    defaultCooldownHours: 24,
    defaultMaxReminders: 2,
    defaultMessage:
      'Hi {name}, your PHANTOM license is active, but your WhatsApp bot is not paired yet. Link your number below so your plan starts working for you!',
    defaultFollowUpMessage:
      'Hi {name}, your active PHANTOM license is still waiting for you to link WhatsApp. Tap below to connect in under a minute.',
  },
  {
    id: 'phone_offline',
    priority: 8,
    label: 'Phone Offline / Retrying',
    shortLabel: 'Offline',
    description: 'Registered bot still retrying in the background (phone off or no signal).',
    badgeTone: 'zinc',
    defaultLinkKey: 'pair',
    defaultCooldownHours: 24,
    defaultMaxReminders: 1,
    defaultMessage:
      'Hi {name}, your PHANTOM bot is saved and retrying in the background ({timeAgo}), but it looks like your phone signal is offline. Turn your phone data back on or check below.',
    defaultFollowUpMessage:
      'Hi {name}, your bot is still waiting for a signal from your phone ({timeAgo}). Check your connection status anytime below.',
  },
];

export const RECOVERY_GROUP_MAP: Record<RecoveryGroupId, RecoveryGroupMeta> = RECOVERY_GROUPS.reduce(
  (acc, meta) => {
    acc[meta.id] = meta;
    return acc;
  },
  {} as Record<RecoveryGroupId, RecoveryGroupMeta>
);

export const VALID_RECOVERY_GROUP_IDS = new Set<RecoveryGroupId>(
  RECOVERY_GROUPS.map((g) => g.id)
);

export interface RecoveryClassificationInput {
  uid: string;
  role?: string | null;
  accountStatus?: string | null;
  emailVerified?: boolean;
  subscriptionStatus?: string | null;
  isLifetime?: boolean;
  expiresAt?: string | null;
  trialExpiresAt?: string | null;
  hasSavedSession?: boolean;
  sessionRevoked?: boolean;
  createdAt?: string | null;
  // Live worker state (optional)
  socketLive?: boolean;
  workerStatus?: string | null;
  removedFromPhone?: boolean;
  failureCategory?: string | null;
  retryAttempts?: number;
  lastError?: string | null;
  lastConnectedAt?: string | null;
  /** Optional Connecting Queue state so solved/connecting users never appear as Company problems. */
  queueState?: 'active' | 'connected' | 'needs_attention' | 'logged_out' | null;
  queueReason?: string | null;
  /** True while Admin Global Free Access is switched ON. */
  freeAccessActive?: boolean;
  freeAccessTitle?: string | null;
  nowMs?: number;
}

export interface RecoveryClassificationResult {
  groupId: RecoveryGroupId;
  incidentKey: string;
  incidentStartedAt: string;
  reasonDetail: string;
}

function parseMs(iso: string | null | undefined): number {
  if (!iso) return NaN;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : NaN;
}

/**
 * Pure strict-priority classifier. Guarantees every user sits in AT MOST 1 group,
 * and expired licenses ALWAYS beat disconnect/unlink/offline groups.
 */
export function classifyRecoveryCandidate(
  input: RecoveryClassificationInput
): RecoveryClassificationResult | null {
  const nowMs = input.nowMs ?? Date.now();
  const role = String(input.role || '').toLowerCase();
  if (role === 'admin' || role === 'super_admin') return null;

  const accountStatus = String(input.accountStatus || '').toLowerCase();
  if (accountStatus === 'suspended') return null;

  const subStatus = String(input.subscriptionStatus || 'none').toLowerCase();
  const paidExpiryMs = parseMs(input.expiresAt);
  const trialExpiryMs = parseMs(input.trialExpiresAt);

  const freeAccessActive = Boolean(input.freeAccessActive);
  const freeAccessTitle = (input.freeAccessTitle || 'Free Access').trim();

  // Priority 1: Paid license expired (skipped while Global Free Access is ON)
  const isPaidExpired =
    !freeAccessActive &&
    (subStatus === 'expired' ||
      (subStatus === 'active' && !input.isLifetime && Number.isFinite(paidExpiryMs) && paidExpiryMs <= nowMs));
  if (isPaidExpired) {
    const hasTs = Number.isFinite(paidExpiryMs);
    const startedIso = hasTs ? new Date(paidExpiryMs).toISOString() : (input.createdAt || new Date(nowMs).toISOString());
    const keyPart = hasTs ? new Date(paidExpiryMs).toISOString().slice(0, 10) : 'unknown';
    return {
      groupId: 'license_expired',
      incidentKey: `license_expired:${keyPart}`,
      incidentStartedAt: startedIso,
      reasonDetail: 'Paid license ended',
    };
  }

  // Priority 2: Trial expired (skipped while Global Free Access is ON)
  const isTrialExpired =
    !freeAccessActive &&
    (subStatus === 'trial_expired' ||
      (subStatus === 'trial_active' && Number.isFinite(trialExpiryMs) && trialExpiryMs <= nowMs));
  if (isTrialExpired) {
    const hasTs = Number.isFinite(trialExpiryMs);
    const startedIso = hasTs ? new Date(trialExpiryMs).toISOString() : (input.createdAt || new Date(nowMs).toISOString());
    const keyPart = hasTs ? new Date(trialExpiryMs).toISOString().slice(0, 10) : 'unknown';
    return {
      groupId: 'trial_expired',
      incidentKey: `trial_expired:${keyPart}`,
      incidentStartedAt: startedIso,
      reasonDetail: '30-minute free trial ended',
    };
  }

  // Priority 3: Payment pending (skipped while Global Free Access is ON)
  if (!freeAccessActive && subStatus === 'pending_payment') {
    const startedIso = input.createdAt || new Date(nowMs).toISOString();
    return {
      groupId: 'payment_pending',
      incidentKey: 'payment_pending:active',
      incidentStartedAt: startedIso,
      reasonDetail: 'Subscription payment pending verification or completion',
    };
  }

  // Priority 4: Email unverified
  if (input.emailVerified === false || accountStatus === 'pending_verification') {
    const startedIso = input.createdAt || new Date(nowMs).toISOString();
    return {
      groupId: 'email_unverified',
      incidentKey: 'email_unverified:active',
      incidentStartedAt: startedIso,
      reasonDetail: 'Email address not verified yet',
    };
  }

  const isActiveAccess =
    freeAccessActive ||
    subStatus === 'active' ||
    subStatus === 'trial_active' ||
    Boolean(input.isLifetime);
  const isConnected = Boolean(
    input.socketLive || input.workerStatus === 'connected' || input.queueState === 'connected'
  );
  if (isConnected) return null;

  // Priority 5: Genuine WhatsApp unlink (401 logout / removedFromPhone / sessionRevoked)
  if (
    input.sessionRevoked ||
    input.removedFromPhone ||
    input.failureCategory === 'auth_revoked' ||
    input.queueState === 'logged_out'
  ) {
    const startedIso = input.lastConnectedAt || input.createdAt || new Date(nowMs).toISOString();
    return {
      groupId: 'whatsapp_unlinked',
      incidentKey: 'whatsapp_unlinked:active',
      incidentStartedAt: startedIso,
      reasonDetail: input.queueReason || input.lastError || 'Unlinked from WhatsApp Linked Devices',
    };
  }

  // While the 3-pass reconnect queue is still actively handling this user, hold off on alarming/messaging them.
  if (isActiveAccess && input.queueState === 'active') {
    return null;
  }

  // Priority 6: Reconnect failed / stuck / missing or unreadable backup (or stopped after all 3 passes)
  const retries = input.retryAttempts ?? 0;
  const isFailedState =
    input.queueState === 'needs_attention' ||
    input.failureCategory === 'backup_unavailable' ||
    input.failureCategory === 'forbidden' ||
    input.workerStatus === 'error' ||
    (retries >= 4 && !input.socketLive);
  if (isActiveAccess && isFailedState) {
    const startedIso = input.lastConnectedAt || input.createdAt || new Date(nowMs).toISOString();
    return {
      groupId: 'reconnect_failed',
      incidentKey: 'reconnect_failed:active',
      incidentStartedAt: startedIso,
      reasonDetail:
        input.queueReason ||
        input.lastError ||
        (input.failureCategory === 'backup_unavailable'
          ? 'Saved session backup unavailable'
          : `Reconnect failed after ${retries} attempts`),
    };
  }

  // Priority 7: Active license, not paired / no saved session (even if worker was initialized once)
  if (isActiveAccess && !input.hasSavedSession) {
    const startedIso = input.createdAt || new Date(nowMs).toISOString();
    return {
      groupId: 'active_not_connected',
      incidentKey: freeAccessActive
        ? `active_not_connected:free:${freeAccessTitle.toLowerCase().replace(/\s+/g, '_')}`
        : 'active_not_connected:active',
      incidentStartedAt: startedIso,
      reasonDetail: freeAccessActive
        ? `Active license (${freeAccessTitle}) — WhatsApp not paired yet`
        : 'Active license — WhatsApp not linked yet',
    };
  }

  // Priority 8: Saved registered bot offline / waiting for phone signal
  if (isActiveAccess && input.hasSavedSession) {
    const lastSeenMs = parseMs(input.lastConnectedAt);
    const offlineLongEnough = !Number.isFinite(lastSeenMs) || nowMs - lastSeenMs >= 10 * 60_000;
    if (offlineLongEnough) {
      const startedIso = input.lastConnectedAt || input.createdAt || new Date(nowMs).toISOString();
      return {
        groupId: 'phone_offline',
        incidentKey: 'phone_offline:active',
        incidentStartedAt: startedIso,
        reasonDetail: input.lastError || 'Waiting for phone or WhatsApp signal',
      };
    }
  }

  return null;
}

export function formatRelativeDuration(isoOrMs: string | number | null | undefined, nowMs = Date.now()): string {
  const ts = typeof isoOrMs === 'number' ? isoOrMs : parseMs(isoOrMs);
  if (!Number.isFinite(ts)) return 'recently';
  const diffMs = Math.max(0, nowMs - ts);
  const mins = Math.floor(diffMs / 60_000);
  if (mins < 2) return 'just now';
  if (mins < 60) return `${mins} minute${mins === 1 ? '' : 's'} ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs} hour${hrs === 1 ? '' : 's'} ago`;
  const days = Math.floor(hrs / 24);
  if (days < 30) return `${days} day${days === 1 ? '' : 's'} ago`;
  const months = Math.floor(days / 30);
  return `${months} month${months === 1 ? '' : 's'} ago`;
}

export function renderRecoveryMessage(params: {
  template: string;
  linkKey: TemplateLinkKey;
  siteUrl?: string | null;
  name?: string | null;
  email?: string | null;
  phone?: string | null;
  planName?: string | null;
  incidentStartedAt?: string | null;
  nowMs?: number;
}): string {
  const cleanName = params.name?.trim() || 'there';
  const cleanEmail = params.email?.trim() || '';
  const cleanPhone = params.phone?.trim() || '';
  const cleanPlan = params.planName?.trim() || 'PHANTOM';
  const timeAgo = formatRelativeDuration(params.incidentStartedAt, params.nowMs);
  const replaced = params.template
    .replace(/\{name\}/gi, cleanName)
    .replace(/\{email\}/gi, cleanEmail)
    .replace(/\{phone\}/gi, cleanPhone)
    .replace(/\{plan\}/gi, cleanPlan)
    .replace(/\{timeAgo\}/gi, timeAgo)
    .trim();
  return composeMessageWithLink(replaced, params.linkKey, params.siteUrl);
}

export interface RecoveryGroupRule {
  groupId: RecoveryGroupId;
  autoSend: boolean; // Defaults to false — admin explicitly enables per group
  cooldownHours: number;
  maxReminders: number;
  linkKey: TemplateLinkKey;
  message: string;
  followUpMessage: string;
}

export interface RecoveryTrackingEntry {
  uid: string;
  groupId: RecoveryGroupId;
  incidentKey: string;
  incidentStartedAt: string;
  lastSentAt: string | null;
  /** Durable cross-group timestamp of the most recent recovery message sent to this user. */
  lastAnySentAt?: string | null;
  /** Durable per-group last-sent timestamps so a flapping status can never bypass cooldownHours. */
  lastSentByGroup?: Partial<Record<RecoveryGroupId, string>>;
  reminderCount: number;
  /** Locked timestamp when the next automatic reminder is allowed (changing rule hours never cuts this short). */
  nextReminderAt?: string | null;
  lockedCooldownHours?: number | null;
  snoozedUntil: string | null;
  doNotRemind: boolean;
  resolvedAt: string | null;
  updatedAt: string;
}

export interface PendingQueueItem {
  id: string;
  uid: string;
  name: string;
  email: string;
  phone: string;
  groupId: RecoveryGroupId;
  incidentKey: string;
  incidentStartedAt: string;
  reasonDetail: string;
  messagePreview: string;
  customMessage?: string;
  linkKey: TemplateLinkKey;
  queuedAt: string;
  source: 'auto' | 'manual';
}

export interface RecoveryUserItem {
  uid: string;
  name: string;
  email: string;
  phone: string;
  planName: string | null;
  groupId: RecoveryGroupId;
  incidentKey: string;
  incidentStartedAt: string;
  timeAgoLabel: string;
  reasonDetail: string;
  bucket: 'new' | 'past';
  reminderCount: number;
  lastSentAt: string | null;
  lastSentLabel: string | null;
  dueForReminder: boolean;
  nextReminderInHours: number | null;
  nextReminderAt?: string | null;
  lockedCooldownHours?: number | null;
  snoozedUntil: string | null;
  doNotRemind: boolean;
  inPendingQueue: boolean;
}

export interface CompanyGroupSummary {
  meta: RecoveryGroupMeta;
  rule: RecoveryGroupRule;
  newCount: number;
  pastCount: number;
  dueRemindersCount: number;
  newItems: RecoveryUserItem[];
  pastItems: RecoveryUserItem[];
}

export interface CompanyHubSnapshot {
  serverTime: string;
  adminBotConnected: boolean;
  storageMode: 'mongodb' | 'local';
  stats: {
    totalAttention: number;
    newCount: number;
    pastCount: number;
    dueRemindersCount: number;
    pendingQueueCount: number;
    recoveredCount: number;
  };
  groups: CompanyGroupSummary[];
  pendingQueue: PendingQueueItem[];
  freeAccessActive?: boolean;
  freeAccessTitle?: string | null;
}
