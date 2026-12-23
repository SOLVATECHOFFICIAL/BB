import { Timestamp, type Firestore } from 'firebase-admin/firestore';
import { getRawAdminFirestore, registerMongoCutoverResolver } from './firebaseAdmin.ts';
import {
  getMongoAppDb,
  isMongoAppStateConfigured,
  mongoGetAppStateDoc,
  mongoUpsertAppStateDoc,
} from './mongoAppStateStore.ts';
import { createMongoRoutedFirestore } from './mongoFirestoreCompat.ts';
import { bumpAdminSyncVersion } from './adminSyncVersion.ts';

export const SWAP_STATE_DOC_ID = 'system:firebase_to_mongo_swap';

export interface SwapCollectionSpec {
  firestoreCollection: string;
  mongoCollection: string;
  label: string;
  /** Read-only mirror (keeps Firebase as auth anchor while letting Admin/Queue read from Mongo). */
  readOnlyMirror?: boolean;
}

export const SWAP_COLLECTIONS: readonly SwapCollectionSpec[] = [
  { firestoreCollection: 'subscriptions', mongoCollection: 'fs_subscriptions', label: 'Subscriptions & Licences' },
  { firestoreCollection: 'licenseCodes', mongoCollection: 'fs_license_codes', label: 'Licence Keys' },
  { firestoreCollection: 'subscriptionPlans', mongoCollection: 'fs_subscription_plans', label: 'Plans & Pricing' },
  { firestoreCollection: 'appConfig', mongoCollection: 'fs_app_config', label: 'App & Bank Settings' },
  { firestoreCollection: 'notifications', mongoCollection: 'fs_notifications', label: 'Notifications' },
  { firestoreCollection: 'notificationStates', mongoCollection: 'fs_notification_states', label: 'Notification Read States' },
  { firestoreCollection: 'pushSubscriptions', mongoCollection: 'fs_push_subscriptions', label: 'Push Devices' },
  { firestoreCollection: 'whatsappSessions', mongoCollection: 'fs_whatsapp_sessions', label: 'Session Metadata' },
  { firestoreCollection: 'paymentOrders', mongoCollection: 'fs_payment_orders', label: 'Payment Orders' },
  { firestoreCollection: 'paymentSubmissions', mongoCollection: 'fs_payment_submissions', label: 'Payment Submissions' },
  { firestoreCollection: 'paymentReferences', mongoCollection: 'fs_payment_references', label: 'Payment References' },
  { firestoreCollection: 'paymentAuditLogs', mongoCollection: 'fs_payment_audit_logs', label: 'Payment Audit Logs' },
  { firestoreCollection: 'activationHistory', mongoCollection: 'fs_activation_history', label: 'Activation History' },
  { firestoreCollection: 'suspensionHistory', mongoCollection: 'fs_suspension_history', label: 'Suspension History' },
  { firestoreCollection: 'userBotConfigs', mongoCollection: 'fs_user_bot_configs', label: 'User Bot Configs' },
  { firestoreCollection: 'groupSharedConfigs', mongoCollection: 'fs_group_shared_configs', label: 'Legacy Group Configs' },
  { firestoreCollection: 'groupEventClaims', mongoCollection: 'fs_group_event_claims', label: 'Group Event Claims' },
  { firestoreCollection: 'users', mongoCollection: 'fs_users_mirror', label: 'Users Directory (Read Mirror)', readOnlyMirror: true },
  { firestoreCollection: 'admins', mongoCollection: 'fs_admins_mirror', label: 'Admins Directory (Read Mirror)', readOnlyMirror: true },
] as const;

export type SwapRunStatus = 'idle' | 'running' | 'completed' | 'failed';

export interface SwapCollectionProgress {
  firestoreCollection: string;
  mongoCollection: string;
  label: string;
  status: 'pending' | 'packing' | 'verifying' | 'done' | 'error';
  copiedCount: number;
  verifiedCount: number;
  error: string | null;
}

export interface FirebaseToMongoSwapState {
  status: SwapRunStatus;
  mongoConfigured: boolean;
  firebaseAdminConfigured: boolean;
  startedAt: string | null;
  completedAt: string | null;
  updatedAt: string;
  startedByUid: string | null;
  currentLabel: string | null;
  currentStepIndex: number;
  totalSteps: number;
  totalDocsCopied: number;
  totalDocsVerified: number;
  lastError: string | null;
  collections: SwapCollectionProgress[];
}

type SwapListener = (state: FirebaseToMongoSwapState) => void;

const BATCH_SIZE = 100;
const BATCH_PAUSE_MS = 120;

let cachedSwapState: FirebaseToMongoSwapState | null = null;
let loadedFromMongo = false;
let jobRunningInProcess = false;
let cachedMongoRoutedDb: Firestore | null = null;
let cachedRawDbForRouter: Firestore | null = null;
const listeners = new Set<SwapListener>();

// Register the exclusive MongoDB cutover router so once Swap is completed,
// every read/write/query/batch/transaction on moved collections goes strictly to MongoDB.
registerMongoCutoverResolver(
  () => isMongoAppStateConfigured() && cachedSwapState?.status === 'completed',
  (rawDb) => {
    if (!cachedMongoRoutedDb || cachedRawDbForRouter !== rawDb) {
      cachedRawDbForRouter = rawDb;
      cachedMongoRoutedDb = createMongoRoutedFirestore(rawDb);
    }
    return cachedMongoRoutedDb;
  }
);

function createEmptyState(): FirebaseToMongoSwapState {
  return {
    status: 'idle',
    mongoConfigured: isMongoAppStateConfigured(),
    firebaseAdminConfigured: Boolean(getRawAdminFirestore()),
    startedAt: null,
    completedAt: null,
    updatedAt: new Date().toISOString(),
    startedByUid: null,
    currentLabel: null,
    currentStepIndex: 0,
    totalSteps: SWAP_COLLECTIONS.length,
    totalDocsCopied: 0,
    totalDocsVerified: 0,
    lastError: null,
    collections: SWAP_COLLECTIONS.map((spec) => ({
      firestoreCollection: spec.firestoreCollection,
      mongoCollection: spec.mongoCollection,
      label: spec.label,
      status: 'pending',
      copiedCount: 0,
      verifiedCount: 0,
      error: null,
    })),
  };
}

function serializeFirestoreValue(value: unknown): unknown {
  if (value === null || value === undefined) return value;
  if (value instanceof Timestamp) {
    return value.toDate().toISOString();
  }
  if (typeof value === 'object') {
    if ('toDate' in value && typeof (value as { toDate?: unknown }).toDate === 'function') {
      try {
        return (value as { toDate: () => Date }).toDate().toISOString();
      } catch {
        return null;
      }
    }
    if (value instanceof Date) {
      return value.toISOString();
    }
    if (Array.isArray(value)) {
      return value.map(serializeFirestoreValue);
    }
    const obj = value as Record<string, unknown>;
    if (typeof obj.latitude === 'number' && typeof obj.longitude === 'number' && Object.keys(obj).length === 2) {
      return { latitude: obj.latitude, longitude: obj.longitude };
    }
    if (typeof obj.path === 'string' && 'firestore' in obj) {
      return obj.path;
    }
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj)) {
      if (v === undefined) continue;
      out[k] = serializeFirestoreValue(v);
    }
    return out;
  }
  return value;
}

function emitSwapState(state: FirebaseToMongoSwapState): void {
  const copy: FirebaseToMongoSwapState = {
    ...state,
    mongoConfigured: isMongoAppStateConfigured(),
    firebaseAdminConfigured: Boolean(getRawAdminFirestore()),
    collections: state.collections.map((c) => ({ ...c })),
  };
  for (const listener of listeners) {
    try {
      listener(copy);
    } catch {
      // Non-fatal listener error
    }
  }
}

export function subscribeSwapProgress(listener: SwapListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

async function persistSwapState(state: FirebaseToMongoSwapState): Promise<void> {
  state.updatedAt = new Date().toISOString();
  cachedSwapState = state;
  emitSwapState(state);
  if (isMongoAppStateConfigured()) {
    await mongoUpsertAppStateDoc(
      SWAP_STATE_DOC_ID,
      'swap_state',
      state as unknown as Record<string, unknown>
    ).catch(() => false);
  }
}

export async function loadSwapStateFromMongo(): Promise<FirebaseToMongoSwapState> {
  if (cachedSwapState && (cachedSwapState.status === 'completed' || jobRunningInProcess)) {
    return {
      ...cachedSwapState,
      mongoConfigured: isMongoAppStateConfigured(),
      firebaseAdminConfigured: Boolean(getRawAdminFirestore()),
      collections: cachedSwapState.collections.map((c) => ({ ...c })),
    };
  }
  if (!loadedFromMongo) {
    if (isMongoAppStateConfigured()) {
      try {
        const doc = await mongoGetAppStateDoc(SWAP_STATE_DOC_ID);
        loadedFromMongo = true;
        if (doc && typeof doc.status === 'string') {
          const stored = doc as unknown as FirebaseToMongoSwapState;
          // If server restarted mid-swap, mark as failed so Admin can safely resume/retry
          const normalizedStatus: SwapRunStatus =
            stored.status === 'running' && !jobRunningInProcess ? 'failed' : stored.status;
          cachedSwapState = {
            ...createEmptyState(),
            ...stored,
            status: normalizedStatus,
            lastError:
              stored.status === 'running' && !jobRunningInProcess
                ? 'Server restarted during swap. Tap Swap again to safely resume — nothing was lost.'
                : stored.lastError ?? null,
            collections: Array.isArray(stored.collections) && stored.collections.length > 0
              ? stored.collections
              : createEmptyState().collections,
          };
        }
      } catch {
        // Leave loadedFromMongo false so the next call retries once MongoDB responds
      }
    } else {
      loadedFromMongo = true;
    }
  }
  if (!cachedSwapState) {
    cachedSwapState = createEmptyState();
  }
  return {
    ...cachedSwapState,
    mongoConfigured: isMongoAppStateConfigured(),
    firebaseAdminConfigured: Boolean(getRawAdminFirestore()),
    collections: cachedSwapState.collections.map((c) => ({ ...c })),
  };
}

/**
 * Fast, zero-DB-read check once swap state has been loaded.
 * Returns true ONLY after the one-time swap has completed and verified in MongoDB.
 */
export function isFirebaseToMongoSwapCompleted(): boolean {
  return cachedSwapState?.status === 'completed';
}

export async function getSwapStatus(): Promise<FirebaseToMongoSwapState> {
  return loadSwapStateFromMongo();
}

export async function startFirebaseToMongoSwap(actorUid: string): Promise<{
  ok: boolean;
  alreadyCompleted?: boolean;
  alreadyRunning?: boolean;
  error?: string;
  state: FirebaseToMongoSwapState;
}> {
  const current = await loadSwapStateFromMongo();
  if (current.status === 'completed') {
    return { ok: true, alreadyCompleted: true, state: current };
  }
  if (jobRunningInProcess || current.status === 'running') {
    return { ok: true, alreadyRunning: true, state: current };
  }
  if (!isMongoAppStateConfigured()) {
    return {
      ok: false,
      error: 'MONGODB_URI is not configured on this server. Add your MongoDB Atlas URI before swapping.',
      state: current,
    };
  }
  const db = getRawAdminFirestore();
  if (!db) {
    return {
      ok: false,
      error: 'Firebase Admin credentials are not configured, so existing Firebase data cannot be packed right now.',
      state: current,
    };
  }
  const mongoDb = await getMongoAppDb();
  if (!mongoDb) {
    return {
      ok: false,
      error: 'Could not reach MongoDB right now. Wait a moment and try again.',
      state: current,
    };
  }

  const nextState: FirebaseToMongoSwapState = {
    ...createEmptyState(),
    status: 'running',
    mongoConfigured: true,
    firebaseAdminConfigured: true,
    startedAt: current.startedAt || new Date().toISOString(),
    completedAt: null,
    startedByUid: actorUid,
    currentLabel: 'Preparing swap to MongoDB...',
    currentStepIndex: 0,
    totalSteps: SWAP_COLLECTIONS.length,
    totalDocsCopied: 0,
    totalDocsVerified: 0,
    lastError: null,
  };

  jobRunningInProcess = true;
  await persistSwapState(nextState);

  // Detached background runner — keeps packing even if Admin closes browser/phone
  void runSwapBackground(nextState).finally(() => {
    jobRunningInProcess = false;
  });

  return { ok: true, state: nextState };
}

async function sleepMs(ms: number): Promise<void> {
  await new Promise<void>((resolve) => {
    const t = setTimeout(resolve, ms);
    if (typeof t.unref === 'function') t.unref();
  });
}

async function runSwapBackground(state: FirebaseToMongoSwapState): Promise<void> {
  const fsDb = getRawAdminFirestore();
  const mongoDb = await getMongoAppDb();
  if (!fsDb || !mongoDb) {
    state.status = 'failed';
    state.lastError = !mongoDb
      ? 'Lost connection to MongoDB while starting swap.'
      : 'Firebase Admin became unavailable while starting swap.';
    state.currentLabel = null;
    await persistSwapState(state);
    return;
  }

  let totalCopied = 0;
  let totalVerified = 0;
  let failedCount = 0;

  for (let i = 0; i < SWAP_COLLECTIONS.length; i += 1) {
    const spec = SWAP_COLLECTIONS[i];
    const progress = state.collections[i];
    state.currentStepIndex = i + 1;
    state.currentLabel = `Packing ${spec.label}...`;
    progress.status = 'packing';
    progress.error = null;
    progress.copiedCount = 0;
    progress.verifiedCount = 0;
    await persistSwapState(state);

    try {
      const targetCol = mongoDb.collection<{ _id: string; data: Record<string, unknown>; syncedAt: string }>(
        spec.mongoCollection
      );
      let lastDocId: string | null = null;
      let copied = 0;

      while (true) {
        let query = fsDb
          .collection(spec.firestoreCollection)
          .orderBy('__name__')
          .limit(BATCH_SIZE);
        if (lastDocId) {
          query = query.startAfter(lastDocId);
        }
        const snap = await query.get();
        if (snap.empty) break;

        const syncedAt = new Date().toISOString();
        const ops = snap.docs.map((docSnap) => ({
          replaceOne: {
            filter: { _id: docSnap.id },
            replacement: {
              _id: docSnap.id,
              data: serializeFirestoreValue(docSnap.data()) as Record<string, unknown>,
              syncedAt,
            },
            upsert: true,
          },
        }));

        if (ops.length > 0) {
          await targetCol.bulkWrite(ops, { ordered: false });
          copied += ops.length;
        }
        lastDocId = snap.docs[snap.docs.length - 1].id;
        progress.copiedCount = copied;
        state.totalDocsCopied = totalCopied + copied;
        state.currentLabel = `Packing ${spec.label}... (${copied})`;
        await persistSwapState(state);

        if (snap.size < BATCH_SIZE) break;
        await sleepMs(BATCH_PAUSE_MS);
      }

      progress.status = 'verifying';
      state.currentLabel = `Verifying ${spec.label}...`;
      await persistSwapState(state);

      const verifiedCount = await targetCol.countDocuments({});
      progress.copiedCount = copied;
      progress.verifiedCount = verifiedCount;
      totalCopied += copied;
      totalVerified += verifiedCount;
      state.totalDocsCopied = totalCopied;
      state.totalDocsVerified = totalVerified;

      if (verifiedCount < copied) {
        progress.status = 'error';
        progress.error = `Verification mismatch: copied ${copied} but MongoDB holds ${verifiedCount}.`;
        failedCount += 1;
      } else {
        progress.status = 'done';
      }
      await persistSwapState(state);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      progress.status = 'error';
      progress.error = msg.slice(0, 220);
      failedCount += 1;
      console.warn(`[firebase-to-mongo-swap] failed on ${spec.firestoreCollection}:`, msg);
      await persistSwapState(state);
    }
  }

  if (failedCount === 0) {
    state.status = 'completed';
    state.completedAt = new Date().toISOString();
    state.currentLabel = 'Swap complete — running on MongoDB.';
    state.lastError = null;
    console.log(
      `[firebase-to-mongo-swap] COMPLETED: copied=${totalCopied}, verified=${totalVerified} across ${SWAP_COLLECTIONS.length} collections.`
    );
    bumpAdminSyncVersion();
  } else {
    state.status = 'failed';
    state.currentLabel = `Finished with ${failedCount} collection error(s). Tap Swap again to retry.`;
    state.lastError = `${failedCount} collection(s) failed to pack. Safe to retry — existing packed items are preserved.`;
  }

  await persistSwapState(state);
}

/**
 * Helper used by services to mirror single writes directly into the swapped MongoDB collection
 * once MongoDB is configured (zero impact if MongoDB is unset).
 */
export async function mirrorDocToSwappedMongoCollection(
  firestoreCollection: string,
  docId: string,
  data: Record<string, unknown>
): Promise<boolean> {
  if (!isMongoAppStateConfigured() || !docId) return false;
  const spec = SWAP_COLLECTIONS.find((s) => s.firestoreCollection === firestoreCollection);
  if (!spec) return false;
  const mongoDb = await getMongoAppDb();
  if (!mongoDb) return false;
  try {
    await mongoDb.collection<{ _id: string; data: Record<string, unknown>; syncedAt: string }>(
      spec.mongoCollection
    ).replaceOne(
      { _id: docId },
      {
        data: serializeFirestoreValue(data) as Record<string, unknown>,
        syncedAt: new Date().toISOString(),
      },
      { upsert: true }
    );
    return true;
  } catch {
    return false;
  }
}

export async function deleteDocFromSwappedMongoCollection(
  firestoreCollection: string,
  docId: string
): Promise<boolean> {
  if (!isMongoAppStateConfigured() || !docId) return false;
  const spec = SWAP_COLLECTIONS.find((s) => s.firestoreCollection === firestoreCollection);
  if (!spec) return false;
  const mongoDb = await getMongoAppDb();
  if (!mongoDb) return false;
  try {
    const res = await mongoDb.collection(spec.mongoCollection).deleteOne({ _id: docId as never });
    return Boolean(res.deletedCount && res.deletedCount > 0);
  } catch {
    return false;
  }
}
