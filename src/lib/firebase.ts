import { initializeApp, getApps, getApp } from 'firebase/app';
import { browserLocalPersistence, getAuth, setPersistence } from 'firebase/auth';
import {
  doc,
  getDocFromServer,
  getFirestore,
  initializeFirestore,
  type Firestore,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
const databaseId = firebaseConfig.firestoreDatabaseId || '(default)';

function createFirestoreClient(): Firestore {
  try {
    // Use HTTPS long-polling so Firestore does not stall for 10s and drop offline
    // behind proxied networks, mobile firewalls, or sandboxed preview iframes.
    return initializeFirestore(
      app,
      { experimentalForceLongPolling: true },
      databaseId
    );
  } catch {
    return getFirestore(app, databaseId);
  }
}

export const db = createFirestoreClient();
export const auth = getAuth(app);

// Keep sessions persistent across reloads without manually storing tokens or passwords
void setPersistence(auth, browserLocalPersistence).catch((err) => {
  console.warn('Could not configure local auth persistence:', err);
});

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error:', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

let connectionTested = false;

export async function testFirestoreConnection(): Promise<boolean> {
  if (connectionTested) return true;
  connectionTested = true;

  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      await getDocFromServer(doc(db, 'test', 'connection'));
      return true;
    } catch (error) {
      const code =
        typeof error === 'object' && error !== null && 'code' in error
          ? String((error as { code?: unknown }).code ?? '')
          : '';
      const message = error instanceof Error ? error.message : String(error ?? '');

      // Permission denied on default-deny test path proves live Firestore reachability.
      if (code === 'permission-denied' || /Missing or insufficient permissions/i.test(message)) {
        return true;
      }

      const isOfflineLike =
        code === 'unavailable' || /the client is offline|Could not reach Cloud Firestore/i.test(message);

      if (isOfflineLike && attempt === 0) {
        await new Promise((resolve) => setTimeout(resolve, 1500));
        continue;
      }

      if (isOfflineLike) {
        console.warn(
          'Firestore temporarily unreachable; continuing with server API fallback.'
        );
        return false;
      }

      return true;
    }
  }
  return false;
}

export { app };
