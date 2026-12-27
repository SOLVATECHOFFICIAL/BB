import crypto from 'node:crypto';
import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import {
  SUPER_ADMIN_EMAIL,
  getAdminFirestore,
  getAdminMessaging,
  getUserAuthCreatedAtMs,
} from './firebaseAdmin.ts';
import { loadUserBotConfig, saveUserBotConfigPatch } from './groupSharedStateService.ts';
import {
  bumpAdminSyncVersion,
  bumpConfigSyncVersion,
  bumpUserSyncVersion,
} from './adminSyncVersion.ts';
import { isFirebaseToMongoSwapCompleted } from './firebaseToMongoSwapService.ts';
import type { AppTabId } from '../src/types/whatsapp.ts';
import { sanitizePublicSiteUrl } from '../src/utils/branding.ts';
import { resolveShortPagePath } from '../src/utils/pageMeta.ts';
import type { CustomerNotification, NotificationSeverity } from '../src/utils/subscription.ts';

export type PushPlatform = 'android' | 'ios' | 'desktop' | 'unknown';

export interface PushDeviceSummary {
  id: string;
  platform: PushPlatform;
  isStandalone: boolean;
  updatedAt: string | null;
}

export interface PushDeliveryResult {
  attempted: number;
  sent: number;
  failed: number;
  removedInvalid: number;
  skippedReason?: string;
}

const INVALID_FCM_ERROR_CODES = new Set([
  'messaging/registration-token-not-registered',
  'messaging/invalid-registration-token',
  'messaging/unregistered',
  'messaging/mismatched-credential',
]);

export function isInvalidFcmErrorCode(code: string | null | undefined): boolean {
  return typeof code === 'string' && INVALID_FCM_ERROR_CODES.has(code);
}

export interface MulticastLikeMessaging {
  sendEachForMulticast: (message: Record<string, unknown>) => Promise<{
    responses: Array<{ success: boolean; error?: { code?: string } }>;
  }>;
}

export interface PushStoreAdapter {
  deleteById: (id: string) => Promise<void>;
  markSent: (id: string) => Promise<void>;
  markTransientFailure: (id: string, code: string) => Promise<void>;
}

/**
 * Shared delivery + invalid-token cleanup engine used by sendPushNotification
 * and exercised directly by automated unit tests.
 */
export async function dispatchPushMulticast(params: {
  messaging: MulticastLikeMessaging;
  store: PushStoreAdapter;
  targets: Array<{ id: string; token: string }>;
  type: string;
  title: string;
  body: string;
  severity: NotificationSeverity;
  linkTab?: AppTabId | null;
  clickUrl: string;
  iconUrl: string;
}): Promise<PushDeliveryResult> {
  if (params.targets.length === 0) {
    return {
      attempted: 0,
      sent: 0,
      failed: 0,
      removedInvalid: 0,
      skippedReason: 'NO_REGISTERED_DEVICES',
    };
  }

  let sent = 0;
  let failed = 0;
  let removedInvalid = 0;

  for (let i = 0; i < params.targets.length; i += 500) {
    const chunk = params.targets.slice(i, i + 500);
    const response = await params.messaging.sendEachForMulticast({
      tokens: chunk.map((t) => t.token),
      notification: {
        title: params.title,
        body: params.body,
      },
      data: {
        type: String(params.type).slice(0, 64),
        severity: params.severity === 'important' ? 'important' : 'info',
        linkTab: params.linkTab || 'notifications',
        url: params.clickUrl,
        title: params.title,
        body: params.body,
      },
      webpush: {
        headers: {
          Urgency: params.severity === 'important' ? 'high' : 'normal',
        },
        notification: {
          title: params.title,
          body: params.body,
          icon: params.iconUrl,
          badge: params.iconUrl,
          tag: `phantom-${params.type}`.slice(0, 64),
          requireInteraction: params.severity === 'important',
        },
        fcmOptions: {
          link: params.clickUrl,
        },
      },
    });

    await Promise.all(
      response.responses.map(async (res, idx) => {
        const target = chunk[idx];
        if (!target) return;
        if (res.success) {
          sent += 1;
          await params.store.markSent(target.id).catch(() => undefined);
          return;
        }
        failed += 1;
        const code = res.error?.code || '';
        if (isInvalidFcmErrorCode(code)) {
          await params.store.deleteById(target.id).catch(() => undefined);
          removedInvalid += 1;
        } else {
          await params.store
            .markTransientFailure(target.id, String(code).slice(0, 80))
            .catch(() => undefined);
        }
      })
    );
  }

  return {
    attempted: params.targets.length,
    sent,
    failed,
    removedInvalid,
  };
}

function resolveSiteBaseUrl(): string {
  return sanitizePublicSiteUrl(process.env.APP_URL || process.env.PUBLIC_SITE_URL);
}

export function buildPushClickUrl(linkTab?: AppTabId | null): string {
  const base = resolveSiteBaseUrl();
  return `${base}${resolveShortPagePath(linkTab)}`;
}

export function hashPushSubscriptionId(uid: string, token: string): string {
  return crypto.createHash('sha256').update(`${uid}:${token}`).digest('hex').slice(0, 48);
}

export function sanitizePushToken(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const cleaned = raw.trim();
  if (cleaned.length < 32 || cleaned.length > 4096 || /\s/.test(cleaned)) return '';
  return cleaned;
}

function toIso(value: unknown): string | null {
  if (!value) return null;
  if (typeof value === 'string') return value;
  if (value instanceof Timestamp) return value.toDate().toISOString();
  if (
    typeof value === 'object' &&
    value !== null &&
    'toDate' in value &&
    typeof (value as { toDate?: unknown }).toDate === 'function'
  ) {
    return (value as { toDate: () => Date }).toDate().toISOString();
  }
  return null;
}

function mapNotificationDoc(
  id: string,
  data: Record<string, unknown>,
  readOverride?: boolean
): CustomerNotification {
  const role =
    data.recipientRole === 'all'
      ? 'all'
      : data.recipientRole === 'admin'
      ? 'admin'
      : 'customer';
  return {
    id,
    recipientUid: typeof data.recipientUid === 'string' ? data.recipientUid : null,
    recipientRole: role,
    isGlobal: Boolean(data.isGlobal || role === 'all'),
    type: typeof data.type === 'string' ? data.type : 'system',
    title: typeof data.title === 'string' ? data.title : 'Notification',
    message: typeof data.message === 'string' ? data.message : '',
    severity: data.severity === 'important' ? 'important' : 'info',
    read: typeof readOverride === 'boolean' ? readOverride : Boolean(data.read),
    dismissed: Boolean(data.dismissed),
    linkTab: typeof data.linkTab === 'string' ? (data.linkTab as AppTabId) : null,
    createdAt: toIso(data.createdAt),
  };
}

export function getPushPublicConfig() {
  const vapidPublicKey = (
    process.env.FIREBASE_VAPID_KEY ||
    process.env.VITE_FIREBASE_VAPID_KEY ||
    ''
  ).trim();
  return {
    vapidKeyConfigured: Boolean(vapidPublicKey),
    vapidPublicKey: vapidPublicKey || null,
    fcmConfigured: Boolean(getAdminMessaging() && getAdminFirestore()),
    publicSiteUrl: resolveSiteBaseUrl(),
  };
}

export async function registerPushToken(params: {
  uid: string;
  email: string | null;
  isAdmin: boolean;
  token: string;
  previousToken?: string | null;
  platform?: PushPlatform;
  isStandalone?: boolean;
  userAgent?: string | null;
}): Promise<{ id: string; deviceCount: number; rotatedFromPrevious: boolean }> {
  const db = getAdminFirestore();
  if (!db) {
    throw new Error('Firebase Admin is not configured on the server.');
  }
  const cleanToken = sanitizePushToken(params.token);
  if (!cleanToken) {
    throw new Error('Invalid push notification token.');
  }
  const cleanPrev = sanitizePushToken(params.previousToken);
  const platform: PushPlatform =
    params.platform === 'android' ||
    params.platform === 'ios' ||
    params.platform === 'desktop'
      ? params.platform
      : 'unknown';

  const normalizedEmail = (params.email || '').trim().toLowerCase() || null;
  const effectiveAdmin = Boolean(
    params.isAdmin || normalizedEmail === SUPER_ADMIN_EMAIL
  );
  const docId = hashPushSubscriptionId(params.uid, cleanToken);
  const ref = db.collection('pushSubscriptions').doc(docId);
  const existing = await ref.get().catch(() => null);

  await ref.set(
    {
      uid: params.uid,
      email: normalizedEmail,
      isAdmin: effectiveAdmin,
      token: cleanToken,
      platform,
      isStandalone: Boolean(params.isStandalone),
      userAgent: typeof params.userAgent === 'string' ? params.userAgent.slice(0, 200) : '',
      failureCount: 0,
      updatedAt: FieldValue.serverTimestamp(),
      ...(existing?.exists ? {} : { createdAt: FieldValue.serverTimestamp() }),
    },
    { merge: true }
  );

  // Clean up rotated previous token owned strictly by the same user
  let rotatedFromPrevious = false;
  if (cleanPrev && cleanPrev !== cleanToken) {
    const prevDocId = hashPushSubscriptionId(params.uid, cleanPrev);
    if (prevDocId !== docId) {
      const prevRef = db.collection('pushSubscriptions').doc(prevDocId);
      const prevSnap = await prevRef.get().catch(() => null);
      if (prevSnap?.exists && prevSnap.data()?.uid === params.uid) {
        await prevRef.delete().catch(() => undefined);
        rotatedFromPrevious = true;
      }
    }
  }

  const devices = await listUserPushDevices(params.uid);
  return { id: docId, deviceCount: devices.length, rotatedFromPrevious };
}

export async function unregisterPushToken(params: {
  uid: string;
  token: string;
}): Promise<boolean> {
  const db = getAdminFirestore();
  if (!db) return false;
  const cleanToken = sanitizePushToken(params.token);
  if (!cleanToken) return false;
  const docId = hashPushSubscriptionId(params.uid, cleanToken);
  const ref = db.collection('pushSubscriptions').doc(docId);
  const snap = await ref.get();
  if (!snap.exists || snap.data()?.uid !== params.uid) return false;
  await ref.delete();
  return true;
}

/** Returns device metadata only — NEVER returns raw FCM tokens to clients. */
export async function listUserPushDevices(uid: string): Promise<PushDeviceSummary[]> {
  const db = getAdminFirestore();
  if (!db) return [];
  const snap = await db
    .collection('pushSubscriptions')
    .where('uid', '==', uid)
    .limit(25)
    .get();
  return snap.docs.map((doc) => {
    const data = doc.data() as Record<string, unknown>;
    const platform: PushPlatform =
      data.platform === 'android' ||
      data.platform === 'ios' ||
      data.platform === 'desktop'
        ? data.platform
        : 'unknown';
    return {
      id: doc.id,
      platform,
      isStandalone: Boolean(data.isStandalone),
      updatedAt: toIso(data.updatedAt),
    };
  });
}

async function resolveTargetTokenDocs(params: {
  recipientRole: 'customer' | 'admin' | 'all';
  recipientUid?: string | null;
}): Promise<Array<{ id: string; token: string }>> {
  const db = getAdminFirestore();
  if (!db) return [];
  const col = db.collection('pushSubscriptions');
  const seen = new Map<string, string>();

  const collect = (docs: FirebaseFirestore.QueryDocumentSnapshot[]) => {
    for (const d of docs) {
      const token = sanitizePushToken(d.data()?.token);
      if (token && !seen.has(token)) {
        seen.set(token, d.id);
      }
    }
  };

  if (params.recipientRole === 'customer') {
    if (!params.recipientUid) return [];
    const snap = await col.where('uid', '==', params.recipientUid).limit(25).get();
    collect(snap.docs);
  } else if (params.recipientRole === 'admin') {
    // Always reach verified admins AND the official Super Admin email
    const [adminSnap, emailSnap] = await Promise.all([
      col.where('isAdmin', '==', true).limit(50).get(),
      col.where('email', '==', SUPER_ADMIN_EMAIL).limit(25).get(),
    ]);
    collect(adminSnap.docs);
    collect(emailSnap.docs);
  } else {
    const snap = await col.limit(500).get();
    collect(snap.docs);
  }

  return Array.from(seen.entries()).map(([token, id]) => ({ id, token }));
}

export interface NotificationPreferences {
  disconnects: boolean;
  reconnects: boolean;
  licenceExpiry: boolean;
  payments: boolean;
  groupEvents: boolean;
  announcements: boolean;
  securityAlerts: boolean;
}

export const DEFAULT_NOTIFICATION_PREFERENCES: NotificationPreferences = {
  disconnects: true,
  reconnects: true,
  licenceExpiry: true,
  payments: true,
  groupEvents: true,
  announcements: true,
  securityAlerts: true,
};

const memoryNotificationPrefs = new Map<string, NotificationPreferences>();

const pushDeliveryStats = {
  attempted: 0,
  sent: 0,
  failed: 0,
  removedInvalid: 0,
  lastSentAt: null as string | null,
  lastSkippedReason: null as string | null,
};

export function getPushDeliveryStats() {
  return { ...pushDeliveryStats };
}

export function sanitizeNotificationPreferences(
  raw: unknown,
  fallback: NotificationPreferences = DEFAULT_NOTIFICATION_PREFERENCES
): NotificationPreferences {
  if (!raw || typeof raw !== 'object') return { ...fallback };
  const obj = raw as Record<string, unknown>;
  return {
    disconnects: typeof obj.disconnects === 'boolean' ? obj.disconnects : fallback.disconnects,
    reconnects: typeof obj.reconnects === 'boolean' ? obj.reconnects : fallback.reconnects,
    licenceExpiry: typeof obj.licenceExpiry === 'boolean' ? obj.licenceExpiry : fallback.licenceExpiry,
    payments: typeof obj.payments === 'boolean' ? obj.payments : fallback.payments,
    groupEvents: typeof obj.groupEvents === 'boolean' ? obj.groupEvents : fallback.groupEvents,
    announcements: typeof obj.announcements === 'boolean' ? obj.announcements : fallback.announcements,
    securityAlerts: typeof obj.securityAlerts === 'boolean' ? obj.securityAlerts : fallback.securityAlerts,
  };
}

export function isNotificationTypeAllowedByPrefs(
  type: string,
  prefs: NotificationPreferences
): boolean {
  const t = String(type || '').toLowerCase();
  if (t === 'push_test') return true;
  if (t.includes('disconnect') || t.includes('revoked')) return prefs.disconnects;
  if (t.includes('connect') || t.includes('reconnect')) return prefs.reconnects;
  if (t.includes('license') || t.includes('licence') || t.includes('expir') || t.includes('trial')) return prefs.licenceExpiry;
  if (t.includes('payment') || t.includes('order')) return prefs.payments;
  if (t.includes('group') || t.includes('warn') || t.includes('moderat')) return prefs.groupEvents;
  if (t.includes('broadcast') || t.includes('announcement')) return prefs.announcements;
  if (t.includes('security') || t.includes('suspend')) return prefs.securityAlerts;
  return true;
}

export async function getNotificationPreferences(uid: string): Promise<NotificationPreferences> {
  if (!uid) return { ...DEFAULT_NOTIFICATION_PREFERENCES };
  const cached = memoryNotificationPrefs.get(uid);
  try {
    const config = await loadUserBotConfig(uid);
    const raw = config?.notificationPreferences;
    const prefs = sanitizeNotificationPreferences(raw, DEFAULT_NOTIFICATION_PREFERENCES);
    memoryNotificationPrefs.set(uid, prefs);
    return prefs;
  } catch {
    return cached ? { ...cached } : { ...DEFAULT_NOTIFICATION_PREFERENCES };
  }
}

export async function saveNotificationPreferences(
  uid: string,
  patch: Partial<NotificationPreferences>
): Promise<NotificationPreferences> {
  const current = await getNotificationPreferences(uid);
  const next = sanitizeNotificationPreferences({ ...current, ...patch }, current);
  memoryNotificationPrefs.set(uid, next);
  if (uid) {
    await saveUserBotConfigPatch(uid, {
      notificationPreferences: next as unknown as Record<string, unknown>,
    });
  }
  return next;
}

export async function sendPushNotification(params: {
  recipientRole: 'customer' | 'admin' | 'all';
  recipientUid?: string | null;
  type: string;
  title: string;
  message: string;
  severity?: NotificationSeverity;
  linkTab?: AppTabId | null;
}): Promise<PushDeliveryResult> {
  if (params.recipientRole === 'customer' && params.recipientUid) {
    const prefs = await getNotificationPreferences(params.recipientUid);
    if (!isNotificationTypeAllowedByPrefs(params.type, prefs)) {
      pushDeliveryStats.lastSkippedReason = 'PREFERENCE_DISABLED';
      return {
        attempted: 0,
        sent: 0,
        failed: 0,
        removedInvalid: 0,
        skippedReason: 'PREFERENCE_DISABLED',
      };
    }
  }

  const db = getAdminFirestore();
  const messaging = getAdminMessaging();
  if (!db || !messaging) {
    pushDeliveryStats.lastSkippedReason = 'FCM_NOT_CONFIGURED';
    return {
      attempted: 0,
      sent: 0,
      failed: 0,
      removedInvalid: 0,
      skippedReason: 'FCM_NOT_CONFIGURED',
    };
  }

  const targets = await resolveTargetTokenDocs({
    recipientRole: params.recipientRole,
    recipientUid: params.recipientUid,
  });
  if (targets.length === 0) {
    pushDeliveryStats.lastSkippedReason = 'NO_REGISTERED_DEVICES';
    return {
      attempted: 0,
      sent: 0,
      failed: 0,
      removedInvalid: 0,
      skippedReason: 'NO_REGISTERED_DEVICES',
    };
  }

  const clickUrl = buildPushClickUrl(params.linkTab);
  const title = String(params.title).slice(0, 120);
  const body = String(params.message).slice(0, 500);
  const iconUrl = `${resolveSiteBaseUrl()}/icons/phantom-192.png`;

  const result = await dispatchPushMulticast({
    messaging: messaging as unknown as MulticastLikeMessaging,
    store: {
      deleteById: async (id) => {
        await db.collection('pushSubscriptions').doc(id).delete();
      },
      markSent: async (id) => {
        await db.collection('pushSubscriptions').doc(id).update({
          lastSentAt: FieldValue.serverTimestamp(),
          failureCount: 0,
        });
      },
      markTransientFailure: async (id, code) => {
        await db.collection('pushSubscriptions').doc(id).update({
          failureCount: FieldValue.increment(1),
          lastErrorCode: code,
        });
      },
    },
    targets,
    type: params.type,
    title,
    body,
    severity: params.severity === 'important' ? 'important' : 'info',
    linkTab: params.linkTab,
    clickUrl,
    iconUrl,
  });
  pushDeliveryStats.attempted += result.attempted;
  pushDeliveryStats.sent += result.sent;
  pushDeliveryStats.failed += result.failed;
  pushDeliveryStats.removedInvalid += result.removedInvalid;
  if (result.sent > 0) {
    pushDeliveryStats.lastSentAt = new Date().toISOString();
    pushDeliveryStats.lastSkippedReason = null;
  } else if (result.skippedReason) {
    pushDeliveryStats.lastSkippedReason = result.skippedReason;
  }
  return result;
}

/**
 * Sends a background push notification without adding clutter to the in-app
 * notification centre (use for routine status events like reconnects).
 */
export async function sendPushOnlyToUser(params: {
  uid: string;
  type: string;
  title: string;
  message: string;
  severity?: NotificationSeverity;
  linkTab?: AppTabId | null;
}): Promise<PushDeliveryResult> {
  return sendPushNotification({
    recipientRole: 'customer',
    recipientUid: params.uid,
    type: params.type,
    title: params.title,
    message: params.message,
    severity: params.severity ?? 'info',
    linkTab: params.linkTab ?? 'pair',
  });
}

export async function createNotification(params: {
  recipientUid?: string | null;
  recipientRole: 'customer' | 'admin';
  type: string;
  title: string;
  message: string;
  severity?: NotificationSeverity;
  linkTab?: AppTabId | null;
  persistInApp?: boolean;
}): Promise<void> {
  const shouldPersist = params.persistInApp !== false;
  const db = getAdminFirestore();

  if (shouldPersist && db) {
    try {
      await db.collection('notifications').add({
        recipientUid: params.recipientRole === 'customer' ? params.recipientUid || null : null,
        recipientRole: params.recipientRole,
        isGlobal: false,
        type: String(params.type).slice(0, 64),
        title: String(params.title).slice(0, 120),
        message: String(params.message).slice(0, 500),
        severity: params.severity === 'important' ? 'important' : 'info',
        read: false,
        dismissed: false,
        linkTab: params.linkTab ?? null,
        createdAt: FieldValue.serverTimestamp(),
      });
      if (params.recipientRole === 'admin') {
        invalidateAdminNotificationCaches();
      } else if (params.recipientUid) {
        invalidateUserNotificationCache(params.recipientUid);
      }
    } catch {
      // Non-fatal: never block core business transactions on notification write failure
    }
  }

  // Deliver real FCM web push asynchronously so business transactions never block
  void sendPushNotification({
    recipientRole: params.recipientRole,
    recipientUid: params.recipientUid,
    type: params.type,
    title: params.title,
    message: params.message,
    severity: params.severity,
    linkTab: params.linkTab,
  }).catch(() => undefined);
}

/**
 * Publishes one compact global broadcast document delivered to every user's
 * Notifications feed and dispatches an FCM push to registered devices.
 */
export async function createGlobalNotification(params: {
  adminUid: string;
  title: string;
  message: string;
  severity?: NotificationSeverity;
  linkTab?: AppTabId | null;
}): Promise<CustomerNotification> {
  const db = getAdminFirestore();
  if (!db) {
    throw new Error('Firebase Admin is not configured on the server.');
  }
  const cleanTitle = String(params.title ?? '').trim().slice(0, 120);
  const cleanMessage = String(params.message ?? '').trim().slice(0, 500);
  if (cleanTitle.length < 2) {
    throw new Error('Enter a notification title (at least 2 characters).');
  }
  if (cleanMessage.length < 2) {
    throw new Error('Enter a notification message (at least 2 characters).');
  }
  const validTabs: AppTabId[] = [
    'groups',
    'pair',
    'notifications',
    'settings',
    'automation',
    'security',
    'vault',
    'subscription',
    'affiliate',
  ];
  const safeLinkTab =
    params.linkTab && validTabs.includes(params.linkTab) ? params.linkTab : null;

  const ref = db.collection('notifications').doc();
  const payload = {
    recipientUid: null,
    recipientRole: 'all',
    isGlobal: true,
    type: 'global_broadcast',
    title: cleanTitle,
    message: cleanMessage,
    severity: params.severity === 'important' ? 'important' : 'info',
    read: false,
    dismissed: false,
    linkTab: safeLinkTab,
    createdBy: params.adminUid,
    createdAt: FieldValue.serverTimestamp(),
  };
  await ref.set(payload);
  invalidateAllNotificationCaches();

  void sendPushNotification({
    recipientRole: 'all',
    type: 'global_broadcast',
    title: cleanTitle,
    message: cleanMessage,
    severity: params.severity === 'important' ? 'important' : 'info',
    linkTab: safeLinkTab,
  }).catch(() => undefined);

  const snap = await ref.get();
  return mapNotificationDoc(snap.id, snap.data() as Record<string, unknown>, false);
}

const GLOBAL_NOTIF_CACHE_TTL_MS = 24 * 60 * 60_000;
const ADMIN_NOTIF_CACHE_TTL_MS = 24 * 60 * 60_000;
const USER_NOTIF_CACHE_TTL_MS = 24 * 60 * 60_000;
const USER_NOTIF_CACHE_MAX_ENTRIES = 500;
const USER_CREATED_AT_CACHE_MAX_ENTRIES = 2000;
const USER_CREATED_AT_NEGATIVE_TTL_MS = 60_000;

let globalBroadcastCache: { items: CustomerNotification[]; cachedAt: number } | null = null;
const userCreatedAtCache = new Map<string, { createdAtMs: number | null; cachedAt: number }>();
const userNotifCache = new Map<
  string,
  {
    result: { notifications: CustomerNotification[]; unreadCount: number };
    cachedAt: number;
  }
>();

function parseTimestampMs(value: unknown): number | null {
  if (!value) return null;
  if (typeof value === 'number') {
    return Number.isFinite(value) && value > 0 ? value : null;
  }
  const iso = toIso(value);
  if (!iso) return null;
  const parsed = Date.parse(iso);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

/**
 * Global broadcasts should never stack inside a brand-new user's inbox from
 * before they created their account. Admins keep full announcement history.
 */
export function shouldIncludeGlobalBroadcastForUser(
  itemCreatedAt: string | null | undefined,
  accountCreatedAtMs: number | null,
  isAdmin: boolean
): boolean {
  if (isAdmin) return true;
  if (accountCreatedAtMs === null || !Number.isFinite(accountCreatedAtMs)) {
    return false;
  }
  if (!itemCreatedAt) return false;
  const itemMs = Date.parse(itemCreatedAt);
  if (!Number.isFinite(itemMs)) return false;
  return itemMs >= accountCreatedAtMs;
}

async function getUserCreatedAtMs(uid: string): Promise<number | null> {
  const cleanUid = String(uid ?? '').trim();
  if (!cleanUid) return null;

  const cached = userCreatedAtCache.get(cleanUid);
  if (cached) {
    if (cached.createdAtMs !== null) {
      return cached.createdAtMs;
    }
    if (Date.now() - cached.cachedAt < USER_CREATED_AT_NEGATIVE_TTL_MS) {
      return null;
    }
  }

  let createdAtMs: number | null = null;
  const db = getAdminFirestore();
  if (db) {
    try {
      const snap = await db.collection('users').doc(cleanUid).get();
      if (snap.exists) {
        const data = snap.data() as Record<string, unknown> | undefined;
        createdAtMs = parseTimestampMs(data?.createdAt);
      }
    } catch {
      // Fall through to Firebase Auth creation timestamp
    }
  }

  if (createdAtMs === null) {
    createdAtMs = await getUserAuthCreatedAtMs(cleanUid);
  }

  if (userCreatedAtCache.size >= USER_CREATED_AT_CACHE_MAX_ENTRIES) {
    const oldest = userCreatedAtCache.keys().next().value;
    if (oldest) userCreatedAtCache.delete(oldest);
  }
  userCreatedAtCache.set(cleanUid, { createdAtMs, cachedAt: Date.now() });
  return createdAtMs;
}

function invalidateUserNotificationCache(uid?: string): void {
  if (uid) {
    const cleanUid = uid.split(':')[0] || uid;
    userNotifCache.delete(`${cleanUid}:user`);
    userNotifCache.delete(`${cleanUid}:admin`);
    bumpUserSyncVersion(cleanUid);
  } else {
    userNotifCache.clear();
    bumpConfigSyncVersion();
  }
}

function invalidateAdminNotificationCaches(): void {
  for (const key of userNotifCache.keys()) {
    if (key.endsWith(':admin')) {
      userNotifCache.delete(key);
    }
  }
  bumpAdminSyncVersion();
}

function invalidateAllNotificationCaches(): void {
  globalBroadcastCache = null;
  userNotifCache.clear();
  bumpConfigSyncVersion();
}

export async function listGlobalBroadcasts(limitCount = 25): Promise<CustomerNotification[]> {
  const cap = Math.max(1, Math.min(50, limitCount));
  const liveFromMongo = isFirebaseToMongoSwapCompleted();
  if (
    !liveFromMongo &&
    globalBroadcastCache &&
    Date.now() - globalBroadcastCache.cachedAt < GLOBAL_NOTIF_CACHE_TTL_MS
  ) {
    return globalBroadcastCache.items.slice(0, cap);
  }
  const db = getAdminFirestore();
  if (!db) return [];
  const snap = await db
    .collection('notifications')
    .where('recipientRole', '==', 'all')
    .orderBy('createdAt', 'desc')
    .limit(30)
    .get()
    .catch(async () =>
      db.collection('notifications').where('recipientRole', '==', 'all').limit(30).get()
    );
  const items = snap.docs
    .map((d) => mapNotificationDoc(d.id, d.data() as Record<string, unknown>, true))
    .sort((a, b) => Date.parse(b.createdAt || '0') - Date.parse(a.createdAt || '0'));
  if (!liveFromMongo) {
    globalBroadcastCache = { items, cachedAt: Date.now() };
  }
  return items.slice(0, cap);
}

async function getUserNotificationState(
  uid: string
): Promise<{ readGlobalIds: Set<string>; dismissedGlobalIds: Set<string> }> {
  const db = getAdminFirestore();
  if (!db) {
    return { readGlobalIds: new Set(), dismissedGlobalIds: new Set() };
  }
  const snap = await db.collection('notificationStates').doc(uid).get().catch(() => null);
  const data = snap && snap.exists ? (snap.data() as Record<string, unknown>) : undefined;
  const readList = Array.isArray(data?.readGlobalIds)
    ? data!.readGlobalIds.filter((v): v is string => typeof v === 'string')
    : [];
  const dismissedList = Array.isArray(data?.dismissedGlobalIds)
    ? data!.dismissedGlobalIds.filter((v): v is string => typeof v === 'string')
    : [];
  return {
    readGlobalIds: new Set(readList),
    dismissedGlobalIds: new Set(dismissedList),
  };
}

function capIds(ids: Set<string>, max = 120): string[] {
  const arr = Array.from(ids);
  return arr.length > max ? arr.slice(arr.length - max) : arr;
}

export async function listNotificationsForUser(params: {
  uid: string;
  isAdmin: boolean;
  limitCount?: number;
}): Promise<{ notifications: CustomerNotification[]; unreadCount: number }> {
  const liveFromMongo = isFirebaseToMongoSwapCompleted();
  const cacheKey = `${params.uid}:${params.isAdmin ? 'admin' : 'user'}`;
  const ttlMs = params.isAdmin ? ADMIN_NOTIF_CACHE_TTL_MS : USER_NOTIF_CACHE_TTL_MS;
  const cached = !liveFromMongo ? userNotifCache.get(cacheKey) : undefined;
  if (cached && Date.now() - cached.cachedAt < ttlMs) {
    return cached.result;
  }

  const db = getAdminFirestore();
  if (!db) return { notifications: [], unreadCount: 0 };
  const cap = Math.max(1, Math.min(100, params.limitCount ?? 50));

  const [customerSnap, globalItems, adminSnap, userState, accountCreatedAtMs] = await Promise.all([
    db
      .collection('notifications')
      .where('recipientUid', '==', params.uid)
      .orderBy('createdAt', 'desc')
      .limit(cap)
      .get()
      .catch(async () =>
        db.collection('notifications').where('recipientUid', '==', params.uid).limit(cap).get()
      ),
    listGlobalBroadcasts(30),
    params.isAdmin
      ? db
          .collection('notifications')
          .where('recipientRole', '==', 'admin')
          .orderBy('createdAt', 'desc')
          .limit(cap)
          .get()
          .catch(async () =>
            db.collection('notifications').where('recipientRole', '==', 'admin').limit(cap).get()
          )
      : Promise.resolve(null),
    getUserNotificationState(params.uid),
    params.isAdmin ? Promise.resolve(null) : getUserCreatedAtMs(params.uid),
  ]);

  const seen = new Set<string>();
  const items: CustomerNotification[] = [];

  for (const d of customerSnap.docs) {
    if (seen.has(d.id)) continue;
    const raw = d.data() as Record<string, unknown>;
    if (raw.dismissed === true) continue;
    seen.add(d.id);
    items.push(mapNotificationDoc(d.id, raw));
  }

  for (const item of globalItems) {
    if (seen.has(item.id)) continue;
    if (userState.dismissedGlobalIds.has(item.id)) continue;
    if (!shouldIncludeGlobalBroadcastForUser(item.createdAt, accountCreatedAtMs, params.isAdmin)) {
      continue;
    }
    seen.add(item.id);
    items.push({ ...item, read: userState.readGlobalIds.has(item.id) });
  }

  if (adminSnap) {
    for (const d of adminSnap.docs) {
      if (seen.has(d.id)) continue;
      const raw = d.data() as Record<string, unknown>;
      if (raw.dismissed === true) continue;
      seen.add(d.id);
      items.push(mapNotificationDoc(d.id, raw));
    }
  }

  items.sort((a, b) => Date.parse(b.createdAt || '0') - Date.parse(a.createdAt || '0'));
  const bounded = items.slice(0, cap);
  const finalResult = {
    notifications: bounded,
    unreadCount: bounded.filter((n) => !n.read).length,
  };
  if (!liveFromMongo) {
    if (userNotifCache.size >= USER_NOTIF_CACHE_MAX_ENTRIES) {
      const oldest = userNotifCache.keys().next().value;
      if (oldest) userNotifCache.delete(oldest);
    }
    userNotifCache.set(cacheKey, { result: finalResult, cachedAt: Date.now() });
  }
  return finalResult;
}

export async function markNotificationRead(params: {
  notificationId: string;
  uid: string;
  isAdmin: boolean;
}): Promise<boolean> {
  const db = getAdminFirestore();
  if (!db) return false;
  const ref = db.collection('notifications').doc(params.notificationId);
  const snap = await ref.get();
  if (!snap.exists) return false;
  const data = snap.data() as Record<string, unknown>;

  if (data.recipientRole === 'all') {
    const state = await getUserNotificationState(params.uid);
    state.readGlobalIds.add(params.notificationId);
    await db
      .collection('notificationStates')
      .doc(params.uid)
      .set(
        {
          readGlobalIds: capIds(state.readGlobalIds),
          dismissedGlobalIds: capIds(state.dismissedGlobalIds),
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true }
      );
    invalidateUserNotificationCache(params.uid);
    return true;
  }

  const ownsCustomer = data.recipientRole === 'customer' && data.recipientUid === params.uid;
  const ownsAdmin = data.recipientRole === 'admin' && params.isAdmin;
  if (!ownsCustomer && !ownsAdmin) {
    return false;
  }
  await ref.update({ read: true });
  invalidateUserNotificationCache(params.uid);
  return true;
}

export async function dismissNotification(params: {
  notificationId: string;
  uid: string;
  isAdmin: boolean;
}): Promise<boolean> {
  const db = getAdminFirestore();
  if (!db) return false;
  const ref = db.collection('notifications').doc(params.notificationId);
  const snap = await ref.get();
  if (!snap.exists) return false;
  const data = snap.data() as Record<string, unknown>;

  if (data.recipientRole === 'all') {
    const state = await getUserNotificationState(params.uid);
    state.dismissedGlobalIds.add(params.notificationId);
    state.readGlobalIds.add(params.notificationId);
    await db
      .collection('notificationStates')
      .doc(params.uid)
      .set(
        {
          readGlobalIds: capIds(state.readGlobalIds),
          dismissedGlobalIds: capIds(state.dismissedGlobalIds),
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true }
      );
    invalidateUserNotificationCache(params.uid);
    return true;
  }

  const ownsCustomer = data.recipientRole === 'customer' && data.recipientUid === params.uid;
  const ownsAdmin = data.recipientRole === 'admin' && params.isAdmin;
  if (!ownsCustomer && !ownsAdmin) {
    return false;
  }
  await ref.update({ read: true, dismissed: true });
  invalidateUserNotificationCache(params.uid);
  return true;
}

export async function markAllNotificationsRead(params: {
  uid: string;
  isAdmin: boolean;
}): Promise<number> {
  const db = getAdminFirestore();
  if (!db) return 0;

  const [customerSnap, globalSnap, adminSnap, userState, accountCreatedAtMs] = await Promise.all([
    db
      .collection('notifications')
      .where('recipientUid', '==', params.uid)
      .where('read', '==', false)
      .limit(100)
      .get()
      .catch(() => null),
    db
      .collection('notifications')
      .where('recipientRole', '==', 'all')
      .limit(50)
      .get()
      .catch(() => null),
    params.isAdmin
      ? db
          .collection('notifications')
          .where('recipientRole', '==', 'admin')
          .where('read', '==', false)
          .limit(100)
          .get()
          .catch(() => null)
      : Promise.resolve(null),
    getUserNotificationState(params.uid),
    params.isAdmin ? Promise.resolve(null) : getUserCreatedAtMs(params.uid),
  ]);

  const batch = db.batch();
  let updated = 0;
  for (const d of customerSnap?.docs ?? []) {
    batch.update(d.ref, { read: true });
    updated += 1;
  }
  for (const d of adminSnap?.docs ?? []) {
    batch.update(d.ref, { read: true });
    updated += 1;
  }

  let globalAdded = 0;
  for (const d of globalSnap?.docs ?? []) {
    const raw = d.data() as Record<string, unknown>;
    if (!shouldIncludeGlobalBroadcastForUser(toIso(raw.createdAt), accountCreatedAtMs, params.isAdmin)) {
      continue;
    }
    if (!userState.readGlobalIds.has(d.id)) {
      userState.readGlobalIds.add(d.id);
      globalAdded += 1;
    }
  }
  if (globalAdded > 0) {
    batch.set(
      db.collection('notificationStates').doc(params.uid),
      {
        readGlobalIds: capIds(userState.readGlobalIds),
        dismissedGlobalIds: capIds(userState.dismissedGlobalIds),
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );
    updated += globalAdded;
  }

  if (updated > 0) {
    await batch.commit();
    invalidateUserNotificationCache(params.uid);
  }
  return updated;
}
