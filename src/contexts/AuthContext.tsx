import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  onAuthStateChanged,
  reload,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signOut,
  type User,
} from 'firebase/auth';
import { doc, getDoc } from 'firebase/firestore';
import { readLocalCache, writeLocalCache } from '../utils/localSyncCache';
import {
  OperationType,
  auth,
  db,
  handleFirestoreError,
  testFirestoreConnection,
} from '../lib/firebase';
import { unregisterCurrentPushToken } from '../utils/pwa';
import {
  mapFirebaseAuthError,
  validateRegistrationInput,
  type RegistrationInput,
} from '../utils/phoneAuth';
import { showErrorPopup } from '../utils/errorPopup';
import { apiUrl } from '../utils/apiUrl';

export interface CustomerProfile {
  uid: string;
  fullName: string;
  email: string;
  phoneNumber: string;
  phoneNumberNormalized: string;
  role: 'customer' | 'admin';
  accountStatus: 'active' | 'pending_verification' | 'suspended';
  suspensionReason?: string | null;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface AuthHealthStatus {
  projectId: string;
  databaseId: string;
  tokenVerificationReady: boolean;
  adminConfigured: boolean;
  adminStatusMessage: string | null;
}

interface AuthContextValue {
  authReady: boolean;
  user: User | null;
  profile: CustomerProfile | null;
  emailVerified: boolean;
  profileLoading: boolean;
  profileError: string | null;
  sessionNotice: string | null;
  authHealth: AuthHealthStatus | null;
  clearSessionNotice: () => void;
  signIn: (email: string, password: string) => Promise<void>;
  register: (input: RegistrationInput) => Promise<void>;
  sendPasswordReset: (email: string) => Promise<void>;
  resendVerification: () => Promise<void>;
  refreshVerification: () => Promise<boolean>;
  signOutUser: (notice?: string) => Promise<void>;
  getIdToken: (forceRefresh?: boolean) => Promise<string | null>;
  authFetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [emailVerified, setEmailVerified] = useState(false);
  const [profile, setProfile] = useState<CustomerProfile | null>(null);
  const [profileLoading, setProfileLoading] = useState(false);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [sessionNotice, setSessionNotice] = useState<string | null>(null);
  const [authHealth, setAuthHealth] = useState<AuthHealthStatus | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    void testFirestoreConnection();

    void (async () => {
      try {
        const res = await fetch(apiUrl('/api/auth/health'), { cache: 'no-store' });
        if (res.ok && mountedRef.current) {
          setAuthHealth((await res.json()) as AuthHealthStatus);
        }
      } catch {
        // Leave authHealth null; UI handles missing health gracefully
      }
    })();

    const unsubscribe = onAuthStateChanged(auth, (firebaseUser) => {
      if (!mountedRef.current) return;
      setUser(firebaseUser);
      setEmailVerified(Boolean(firebaseUser?.emailVerified));
      if (firebaseUser?.emailVerified) {
        // Keep the cached ID token claim in sync if emailVerified became true in another tab/flow
        void firebaseUser
          .getIdTokenResult(false)
          .then((res) => {
            if (res.claims.email_verified !== true) {
              return firebaseUser.getIdToken(true);
            }
            return undefined;
          })
          .catch(() => undefined);
      }
      if (!firebaseUser) {
        setProfile(null);
        setProfileError(null);
        setProfileLoading(false);
      }
      setAuthReady(true);
    });

    return () => {
      mountedRef.current = false;
      unsubscribe();
    };
  }, []);

  const signOutUser = useCallback(async (notice?: string) => {
    try {
      const current = auth.currentUser;
      const bearerToken = current ? await current.getIdToken(false).catch(() => null) : null;
      await unregisterCurrentPushToken({ bearerToken });
      await signOut(auth);
    } finally {
      if (mountedRef.current) {
        setUser(null);
        setEmailVerified(false);
        setProfile(null);
        setProfileError(null);
        setProfileLoading(false);
        setSessionNotice(notice ?? null);
      }
    }
  }, []);

  const getIdToken = useCallback(
    async (forceRefresh = false): Promise<string | null> => {
      const current = auth.currentUser;
      if (!current) return null;
      try {
        return await current.getIdToken(forceRefresh);
      } catch (err) {
        await signOutUser(mapFirebaseAuthError(err));
        return null;
      }
    },
    [signOutUser]
  );

  const authFetch = useCallback(
    async (input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> => {
      const token = await getIdToken(false);
      if (!token) {
        throw new Error('Authentication required. Please sign in again.');
      }

      const buildHeaders = (bearer: string) => {
        const headers = new Headers(init.headers);
        headers.set('Authorization', `Bearer ${bearer}`);
        return headers;
      };

      const resolvedInput =
        typeof input === 'string' && input.startsWith('/api/') ? apiUrl(input) : input;
      const firstRes = await fetch(resolvedInput, { ...init, headers: buildHeaders(token) });
      let shouldRefresh = firstRes.status === 401;
      if (!shouldRefresh && firstRes.status === 403) {
        try {
          const payload = (await firstRes.clone().json()) as { code?: string };
          if (payload?.code === 'EMAIL_NOT_VERIFIED') {
            shouldRefresh = true;
          }
        } catch {
          // Non-JSON 403 response — return as-is
        }
      }
      if (!shouldRefresh) {
        return firstRes;
      }

      // Attempt one silent token refresh on expired token or stale email_verified claim
      const refreshed = await getIdToken(true);
      if (!refreshed) {
        return firstRes;
      }
      const retryRes = await fetch(resolvedInput, { ...init, headers: buildHeaders(refreshed) });
      if (retryRes.status === 401 && firstRes.status === 401) {
        await signOutUser('Your session expired or is invalid. Please sign in again.');
      }
      return retryRes;
    },
    [getIdToken, signOutUser]
  );

  // Load verified customer profile from local cache first; only hit server/Firestore
  // when uncached or when server's zero-DB-read userVersion indicates an update.
  useEffect(() => {
    if (!authReady || !user || !emailVerified) return;

    const profileCacheKey = `phantom_profile_cache_v1:${user.uid}`;
    const cached = readLocalCache<{ profile: CustomerProfile; userVersion: number }>(
      profileCacheKey
    );
    let cancelled = false;

    if (cached?.profile && cached.profile.uid === user.uid) {
      setProfile(cached.profile);
      setProfileLoading(false);
    } else {
      setProfileLoading(true);
    }
    setProfileError(null);

    void (async () => {
      let remoteUserVersion = cached?.userVersion ?? 0;
      if (cached?.profile && cached.profile.accountStatus !== 'pending_verification') {
        try {
          const verRes = await authFetch('/api/sync-version', { cache: 'no-store' });
          if (verRes.ok) {
            const verPayload = (await verRes.json()) as { userVersion?: number };
            remoteUserVersion =
              typeof verPayload.userVersion === 'number' ? verPayload.userVersion : 0;
            if (remoteUserVersion === cached.userVersion) {
              return;
            }
          } else {
            return;
          }
        } catch {
          return;
        }
      }

      if (cancelled) return;

      // First ask trusted server /api/auth/me to promote pending_verification -> active when applicable
      let serverProfile: CustomerProfile | null = null;
      try {
        const res = await authFetch('/api/auth/me', { cache: 'no-store' });
        if (res.ok) {
          const payload = (await res.json()) as {
            profile?: CustomerProfile | null;
          };
          if (payload.profile) {
            serverProfile = payload.profile;
          }
        }
      } catch {
        // Continue to direct Firestore read below
      }

      if (cancelled) return;
      if (serverProfile) {
        setProfile(serverProfile);
        writeLocalCache(profileCacheKey, {
          profile: serverProfile,
          userVersion: remoteUserVersion || 1,
        });
        setProfileLoading(false);
        return;
      }

      const profilePath = `users/${user.uid}`;
      try {
        const tokenResult = user.emailVerified ? await user.getIdTokenResult() : null;
        if (!user.emailVerified || tokenResult?.claims.email_verified !== true) {
          const fallbackProfile: CustomerProfile = {
            uid: user.uid,
            fullName: user.displayName || user.email?.split('@')[0] || 'PHANTOM Customer',
            email: user.email || '',
            phoneNumber: '',
            phoneNumberNormalized: '',
            role: 'customer',
            accountStatus: 'active',
          };
          setProfile(fallbackProfile);
          writeLocalCache(profileCacheKey, {
            profile: fallbackProfile,
            userVersion: remoteUserVersion || 1,
          });
          setProfileLoading(false);
          return;
        }
        const snap = await getDoc(doc(db, 'users', user.uid));
        if (cancelled) return;
        if (snap.exists()) {
          const data = snap.data() as Partial<CustomerProfile>;
          const loadedProfile: CustomerProfile = {
            uid: user.uid,
            fullName: typeof data.fullName === 'string' ? data.fullName : user.displayName || '',
            email: typeof data.email === 'string' ? data.email : user.email || '',
            phoneNumber: typeof data.phoneNumber === 'string' ? data.phoneNumber : '',
            phoneNumberNormalized:
              typeof data.phoneNumberNormalized === 'string' ? data.phoneNumberNormalized : '',
            role: data.role === 'admin' ? 'admin' : 'customer',
            accountStatus:
              data.accountStatus === 'suspended' || data.accountStatus === 'pending_verification'
                ? data.accountStatus
                : 'active',
            createdAt: data.createdAt,
            updatedAt: data.updatedAt,
          };
          setProfile(loadedProfile);
          writeLocalCache(profileCacheKey, {
            profile: loadedProfile,
            userVersion: remoteUserVersion || 1,
          });
        } else {
          // Graceful fallback if the profile document has not yet been provisioned in Firestore
          const fallbackProfile: CustomerProfile = {
            uid: user.uid,
            fullName: user.displayName || user.email?.split('@')[0] || 'PHANTOM Customer',
            email: user.email || '',
            phoneNumber: '',
            phoneNumberNormalized: '',
            role: 'customer',
            accountStatus: 'active',
          };
          setProfile(fallbackProfile);
          writeLocalCache(profileCacheKey, {
            profile: fallbackProfile,
            userVersion: remoteUserVersion || 1,
          });
        }
      } catch (err) {
        if (cancelled) return;
        const friendly = mapFirebaseAuthError(err);
        setProfileError(friendly);
        showErrorPopup(friendly, 'Profile Load Error');
        try {
          handleFirestoreError(err, OperationType.GET, profilePath);
        } catch {
          // Logged with structured context; keep UI usable
        }
      } finally {
        if (!cancelled) {
          setProfileLoading(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [authReady, user, emailVerified, authFetch]);

  const signIn = useCallback(async (email: string, password: string) => {
    setSessionNotice(null);
    const normalizedEmail = email.trim().toLowerCase();
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      try {
        const cred = await signInWithEmailAndPassword(auth, normalizedEmail, password);
        if (mountedRef.current) {
          setUser(cred.user);
          setEmailVerified(Boolean(cred.user.emailVerified));
        }
        return;
      } catch (err) {
        const code =
          typeof err === 'object' && err !== null && 'code' in err
            ? String((err as { code?: unknown }).code ?? '')
            : '';
        const msg = err instanceof Error ? err.message : String(err ?? '');
        const isTransientAuthDbTimeout =
          code === 'auth/internal-error' || /DB_TIMEOUT|internal-error/i.test(msg);
        if (attempt === 1 && isTransientAuthDbTimeout) {
          await new Promise((r) => setTimeout(r, 1200));
          continue;
        }
        throw new Error(mapFirebaseAuthError(err));
      }
    }
  }, []);

  const register = useCallback(async (input: RegistrationInput) => {
    const validated = validateRegistrationInput(input);
    if (!validated.valid) {
      throw new Error(validated.error);
    }

    setSessionNotice(null);

    // 1. Create account through trusted backend so E.164 phone uniqueness is enforced atomically
    const res = await fetch(apiUrl('/api/auth/register'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    });

    const data = (await res.json().catch(() => ({}))) as {
      error?: string;
      profile?: CustomerProfile;
    };

    if (!res.ok) {
      throw new Error(data.error || 'Could not complete registration. Please try again.');
    }

    // 2. Sign in with Firebase Auth client SDK and immediately send email verification link
    try {
      const cred = await signInWithEmailAndPassword(
        auth,
        validated.data.email,
        validated.data.password
      );
      await sendEmailVerification(cred.user);
      if (mountedRef.current) {
        setUser(cred.user);
        setEmailVerified(Boolean(cred.user.emailVerified));
        if (data.profile) {
          setProfile(data.profile);
        }
      }
    } catch (err) {
      throw new Error(mapFirebaseAuthError(err));
    }
  }, []);

  const sendPasswordReset = useCallback(async (email: string) => {
    try {
      await sendPasswordResetEmail(auth, email.trim().toLowerCase());
    } catch (err) {
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code?: unknown }).code ?? '')
          : '';
      // Avoid enumerating whether an email exists in Firebase Auth
      if (code === 'auth/user-not-found') {
        return;
      }
      throw new Error(mapFirebaseAuthError(err));
    }
  }, []);

  const resendVerification = useCallback(async () => {
    const current = auth.currentUser;
    if (!current) {
      throw new Error('Please sign in first to resend a verification email.');
    }
    try {
      await sendEmailVerification(current);
    } catch (err) {
      throw new Error(mapFirebaseAuthError(err));
    }
  }, []);

  const refreshVerification = useCallback(async (): Promise<boolean> => {
    const current = auth.currentUser;
    if (!current) return false;
    try {
      await reload(current);
      const fresh = auth.currentUser;
      const verified = Boolean(fresh?.emailVerified);
      if (verified && fresh) {
        // Force a fresh ID token so email_verified=true claim is present for API & Firestore rules
        await fresh.getIdToken(true);
      }
      if (mountedRef.current) {
        setUser(fresh);
        setEmailVerified(verified);
      }
      return verified;
    } catch (err) {
      throw new Error(mapFirebaseAuthError(err));
    }
  }, []);

  const clearSessionNotice = useCallback(() => {
    setSessionNotice(null);
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      authReady,
      user,
      profile,
      emailVerified,
      profileLoading,
      profileError,
      sessionNotice,
      authHealth,
      clearSessionNotice,
      signIn,
      register,
      sendPasswordReset,
      resendVerification,
      refreshVerification,
      signOutUser,
      getIdToken,
      authFetch,
    }),
    [
      authReady,
      user,
      profile,
      emailVerified,
      profileLoading,
      profileError,
      sessionNotice,
      authHealth,
      clearSessionNotice,
      signIn,
      register,
      sendPasswordReset,
      resendVerification,
      refreshVerification,
      signOutUser,
      getIdToken,
      authFetch,
    ]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside an AuthProvider.');
  }
  return ctx;
}
