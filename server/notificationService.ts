import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import { getAdminFirestore } from './firebaseAdmin.ts';
import type { AppTabId } from '../src/types/whatsapp.ts';
import type { CustomerNotification, NotificationSeverity } from '../src/utils/subscription.ts';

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

export async function createNotification(params: {
  recipientUid?: string | null;
  recipientRole: 'customer' | 'admin';
  type: string;
  title: string;
  message: string;
  severity?: NotificationSeverity;
  linkTab?: AppTabId | null;
}): Promise<void> {
  const db = getAdminFirestore();
  if (!db) return;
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
  } catch {
    // Non-fatal: never block core business transactions on notification write failure
  }
}

/**
 * Publishes one compact global broadcast document delivered to every user's
 * Notifications feed just like a normal notification (with per-user read/dismiss state).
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

  const snap = await ref.get();
  return mapNotificationDoc(snap.id, snap.data() as Record<string, unknown>, false);
}

export async function listGlobalBroadcasts(limitCount = 25): Promise<CustomerNotification[]> {
  const db = getAdminFirestore();
  if (!db) return [];
  const cap = Math.max(1, Math.min(50, limitCount));
  const snap = await db
    .collection('notifications')
    .where('recipientRole', '==', 'all')
    .orderBy('createdAt', 'desc')
    .limit(cap)
    .get()
    .catch(async () =>
      db.collection('notifications').where('recipientRole', '==', 'all').limit(cap).get()
    );
  return snap.docs
    .map((d) => mapNotificationDoc(d.id, d.data() as Record<string, unknown>, true))
    .sort((a, b) => Date.parse(b.createdAt || '0') - Date.parse(a.createdAt || '0'));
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
  const db = getAdminFirestore();
  if (!db) return { notifications: [], unreadCount: 0 };
  const cap = Math.max(1, Math.min(100, params.limitCount ?? 50));

  const [customerSnap, globalSnap, adminSnap, userState] = await Promise.all([
    db
      .collection('notifications')
      .where('recipientUid', '==', params.uid)
      .orderBy('createdAt', 'desc')
      .limit(cap)
      .get()
      .catch(async () =>
        db.collection('notifications').where('recipientUid', '==', params.uid).limit(cap).get()
      ),
    db
      .collection('notifications')
      .where('recipientRole', '==', 'all')
      .orderBy('createdAt', 'desc')
      .limit(30)
      .get()
      .catch(async () =>
        db.collection('notifications').where('recipientRole', '==', 'all').limit(30).get()
      ),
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

  for (const d of globalSnap.docs) {
    if (seen.has(d.id)) continue;
    if (userState.dismissedGlobalIds.has(d.id)) continue;
    seen.add(d.id);
    const raw = d.data() as Record<string, unknown>;
    items.push(mapNotificationDoc(d.id, raw, userState.readGlobalIds.has(d.id)));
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
  return {
    notifications: bounded,
    unreadCount: bounded.filter((n) => !n.read).length,
  };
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
    return true;
  }

  const ownsCustomer = data.recipientRole === 'customer' && data.recipientUid === params.uid;
  const ownsAdmin = data.recipientRole === 'admin' && params.isAdmin;
  if (!ownsCustomer && !ownsAdmin) {
    return false;
  }
  await ref.update({ read: true });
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
    return true;
  }

  const ownsCustomer = data.recipientRole === 'customer' && data.recipientUid === params.uid;
  const ownsAdmin = data.recipientRole === 'admin' && params.isAdmin;
  if (!ownsCustomer && !ownsAdmin) {
    return false;
  }
  await ref.update({ read: true, dismissed: true });
  return true;
}

export async function markAllNotificationsRead(params: {
  uid: string;
  isAdmin: boolean;
}): Promise<number> {
  const db = getAdminFirestore();
  if (!db) return 0;

  const [customerSnap, globalSnap, adminSnap, userState] = await Promise.all([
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
  }
  return updated;
}
