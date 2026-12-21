import { useCallback, useEffect, useState } from 'react';
import { getMessaging, getToken, isSupported, onMessage, type MessagePayload } from 'firebase/messaging';
import { app } from '../lib/firebase';

export interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

const INSTALL_DISMISSED_KEY = 'phantom_install_prompt_dismissed_at';
const SYNCED_PUSH_TOKEN_KEY = 'phantom_push_token_synced_v1';
// Gentle re-prompt cooldown (4 hours) until installed as an app
export const INSTALL_REPROMPT_COOLDOWN_MS = 4 * 60 * 60 * 1000;

export type DevicePlatform = 'android' | 'ios' | 'desktop' | 'unknown';
export type InstallOutcome = 'accepted' | 'dismissed' | 'unavailable';

export function detectDeviceEnvironment(
  uaOverride?: string,
  standaloneOverride?: boolean
) {
  if (
    uaOverride === undefined &&
    (typeof window === 'undefined' || typeof navigator === 'undefined')
  ) {
    return { isIOS: false, isIOSSafari: false, isAndroid: false, isStandalone: false };
  }
  const ua = uaOverride ?? (navigator.userAgent || '');
  const maxTouch =
    uaOverride === undefined && typeof navigator !== 'undefined'
      ? navigator.maxTouchPoints || 0
      : 0;
  const platform =
    uaOverride === undefined && typeof navigator !== 'undefined'
      ? navigator.platform || ''
      : '';
  const isIOS =
    /iPad|iPhone|iPod/.test(ua) || (platform === 'MacIntel' && maxTouch > 1);
  const isIOSSafari =
    isIOS && /Safari/i.test(ua) && !/CriOS|FxiOS|OPiOS|EdgiOS/i.test(ua);
  const isAndroid = /Android/i.test(ua);
  const navWithStandalone =
    typeof navigator !== 'undefined'
      ? (navigator as Navigator & { standalone?: boolean })
      : null;
  const isStandalone =
    standaloneOverride !== undefined
      ? standaloneOverride
      : Boolean(
          typeof window !== 'undefined' &&
            window.matchMedia &&
            window.matchMedia('(display-mode: standalone)').matches
        ) || Boolean(navWithStandalone?.standalone === true);
  return { isIOS, isIOSSafari, isAndroid, isStandalone };
}

export function resolveDevicePlatform(): DevicePlatform {
  const env = detectDeviceEnvironment();
  if (env.isAndroid) return 'android';
  if (env.isIOS) return 'ios';
  if (typeof navigator !== 'undefined' && navigator.userAgent) return 'desktop';
  return 'unknown';
}

export function isInstallPromptCoolingDown(nowMs = Date.now()): boolean {
  try {
    const raw = window.localStorage.getItem(INSTALL_DISMISSED_KEY);
    if (!raw) return false;
    const dismissedAt = Number(raw);
    if (!Number.isFinite(dismissedAt) || dismissedAt <= 0) return false;
    return nowMs - dismissedAt < INSTALL_REPROMPT_COOLDOWN_MS;
  } catch {
    return false;
  }
}

export function markInstallPromptDismissed(nowMs = Date.now()): void {
  try {
    window.localStorage.setItem(INSTALL_DISMISSED_KEY, String(nowMs));
  } catch {
    // Ignore storage quota / privacy errors
  }
}

// --- Shared module-level singleton store for native beforeinstallprompt / appinstalled ---
// Ensures SettingsHubView, InstallPromptBanner, and any other view never miss an event
// that fired before that tab mounted.
export interface InstallStoreSnapshot {
  deferredPrompt: BeforeInstallPromptEvent | null;
  isStandalone: boolean;
  installAcceptedPending: boolean;
  lastOutcome: InstallOutcome | null;
}

let installStoreInitialized = false;
let installSnapshot: InstallStoreSnapshot = {
  deferredPrompt: null,
  isStandalone: false,
  installAcceptedPending: false,
  lastOutcome: null,
};
const installListeners = new Set<() => void>();

function notifyInstallListeners() {
  for (const listener of installListeners) {
    listener();
  }
}

export function resetInstallStoreForTest() {
  installStoreInitialized = false;
  installSnapshot = {
    deferredPrompt: null,
    isStandalone: false,
    installAcceptedPending: false,
    lastOutcome: null,
  };
  installListeners.clear();
}

export function getInstallStoreSnapshot(): InstallStoreSnapshot {
  return installSnapshot;
}

export function initPWAInstallListener(): void {
  if (installStoreInitialized || typeof window === 'undefined') return;
  installStoreInitialized = true;

  const env = detectDeviceEnvironment();
  installSnapshot = {
    ...installSnapshot,
    isStandalone: env.isStandalone,
  };

  window.addEventListener('beforeinstallprompt', (e: Event) => {
    e.preventDefault();
    installSnapshot = {
      ...installSnapshot,
      deferredPrompt: e as BeforeInstallPromptEvent,
      installAcceptedPending: false,
    };
    notifyInstallListeners();
  });

  window.addEventListener('appinstalled', () => {
    // Only mark confirmed installed when Chromium/browser fires appinstalled
    installSnapshot = {
      deferredPrompt: null,
      isStandalone: true,
      installAcceptedPending: false,
      lastOutcome: 'accepted',
    };
    notifyInstallListeners();
  });

  const mq = window.matchMedia ? window.matchMedia('(display-mode: standalone)') : null;
  const onModeChange = () => {
    const nextEnv = detectDeviceEnvironment();
    installSnapshot = {
      ...installSnapshot,
      isStandalone: nextEnv.isStandalone,
      installAcceptedPending: nextEnv.isStandalone
        ? false
        : installSnapshot.installAcceptedPending,
    };
    notifyInstallListeners();
  };
  mq?.addEventListener?.('change', onModeChange);
}

// Initialize immediately in browser so beforeinstallprompt is captured on first load
if (typeof window !== 'undefined') {
  initPWAInstallListener();
}

export async function triggerDeferredInstall(): Promise<InstallOutcome> {
  const promptEvent = installSnapshot.deferredPrompt;
  if (!promptEvent) {
    installSnapshot = { ...installSnapshot, lastOutcome: 'unavailable' };
    notifyInstallListeners();
    return 'unavailable';
  }
  try {
    await promptEvent.prompt();
    const choice = await promptEvent.userChoice;
    // Clear one-time deferred event after use; wait for actual appinstalled event
    // before marking isStandalone = true so we never fake installation success.
    installSnapshot = {
      ...installSnapshot,
      deferredPrompt: null,
      installAcceptedPending:
        choice.outcome === 'accepted' && !installSnapshot.isStandalone,
      lastOutcome: choice.outcome,
    };
    notifyInstallListeners();
    return choice.outcome;
  } catch {
    installSnapshot = {
      ...installSnapshot,
      deferredPrompt: null,
      lastOutcome: 'unavailable',
    };
    notifyInstallListeners();
    return 'unavailable';
  }
}

export function usePWAInstall() {
  const [snap, setSnap] = useState<InstallStoreSnapshot>(() => {
    initPWAInstallListener();
    return installSnapshot;
  });
  const [env, setEnv] = useState(() => detectDeviceEnvironment());

  useEffect(() => {
    initPWAInstallListener();
    const sync = () => {
      setSnap(installSnapshot);
      setEnv(detectDeviceEnvironment());
    };
    sync();
    installListeners.add(sync);
    return () => {
      installListeners.delete(sync);
    };
  }, []);

  const install = useCallback(async (): Promise<InstallOutcome> => {
    return triggerDeferredInstall();
  }, []);

  return {
    isInstalled: snap.isStandalone || env.isStandalone,
    installAcceptedPending: snap.installAcceptedPending,
    isIOS: env.isIOS,
    isIOSSafari: env.isIOSSafari,
    isAndroid: env.isAndroid,
    canInstallPrompt: Boolean(snap.deferredPrompt),
    lastOutcome: snap.lastOutcome,
    install,
  };
}

export type BrowserNotificationPermission = NotificationPermission | 'unsupported';

export function readNotificationPermission(): BrowserNotificationPermission {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  return Notification.permission;
}

export function detectPushSupport(
  uaOverride?: string,
  standaloneOverride?: boolean
): {
  notificationApi: boolean;
  serviceWorkerApi: boolean;
  pushManagerApi: boolean;
  canReceiveWebPush: boolean;
  needsIOSInstallFirst: boolean;
} {
  const env = detectDeviceEnvironment(uaOverride, standaloneOverride);
  const notificationApi = typeof window !== 'undefined' && 'Notification' in window;
  const serviceWorkerApi =
    typeof navigator !== 'undefined' && 'serviceWorker' in navigator;
  const pushManagerApi = typeof window !== 'undefined' && 'PushManager' in window;
  const needsIOSInstallFirst = env.isIOS && !env.isStandalone;
  return {
    notificationApi,
    serviceWorkerApi,
    pushManagerApi,
    canReceiveWebPush:
      notificationApi && serviceWorkerApi && pushManagerApi && !needsIOSInstallFirst,
    needsIOSInstallFirst,
  };
}

export async function registerServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
    return null;
  }
  try {
    const registration = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
    const readyWithTimeout = Promise.race<ServiceWorkerRegistration>([
      navigator.serviceWorker.ready,
      new Promise<ServiceWorkerRegistration>((resolve) => {
        window.setTimeout(() => resolve(registration), 10_000);
      }),
    ]);
    return await readyWithTimeout;
  } catch {
    return null;
  }
}

export interface PushPublicConfig {
  vapidKeyConfigured: boolean;
  vapidPublicKey: string | null;
  fcmConfigured: boolean;
  publicSiteUrl?: string;
}

export async function fetchPushPublicConfig(
  fetchImpl: typeof fetch = fetch
): Promise<PushPublicConfig> {
  const buildTimeVapid = (
    (import.meta as { env?: Record<string, string | undefined> }).env
      ?.VITE_FIREBASE_VAPID_KEY || ''
  ).trim();
  try {
    const res = await fetchImpl('/api/notifications/push/config', {
      cache: 'no-store',
    });
    if (res.ok) {
      const data = (await res.json()) as Partial<PushPublicConfig>;
      const vapidPublicKey =
        buildTimeVapid || (typeof data.vapidPublicKey === 'string' ? data.vapidPublicKey.trim() : '');
      return {
        vapidKeyConfigured: Boolean(vapidPublicKey),
        vapidPublicKey: vapidPublicKey || null,
        fcmConfigured: Boolean(data.fcmConfigured),
        publicSiteUrl: data.publicSiteUrl,
      };
    }
  } catch {
    // Fall back to build-time VAPID key check below
  }
  return {
    vapidKeyConfigured: Boolean(buildTimeVapid),
    vapidPublicKey: buildTimeVapid || null,
    fcmConfigured: false,
  };
}

interface StoredSyncedToken {
  uid: string | null;
  token: string;
}

function readSyncedPushToken(): StoredSyncedToken | null {
  try {
    const raw = window.localStorage.getItem(SYNCED_PUSH_TOKEN_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredSyncedToken>;
    if (typeof parsed?.token === 'string' && parsed.token.length >= 32) {
      return {
        uid: typeof parsed.uid === 'string' ? parsed.uid : null,
        token: parsed.token,
      };
    }
  } catch {
    // Ignore storage issues
  }
  return null;
}

function saveSyncedPushToken(uid: string | null, token: string): void {
  try {
    window.localStorage.setItem(
      SYNCED_PUSH_TOKEN_KEY,
      JSON.stringify({ uid, token })
    );
  } catch {
    // Ignore storage issues
  }
}

export function clearSyncedPushToken(): void {
  try {
    window.localStorage.removeItem(SYNCED_PUSH_TOKEN_KEY);
  } catch {
    // Ignore storage issues
  }
}

export type EnablePushStatus =
  | 'registered'
  | 'ios_install_required'
  | 'unsupported'
  | 'denied'
  | 'dismissed'
  | 'missing_vapid'
  | 'sw_failed'
  | 'fcm_unavailable'
  | 'token_failed'
  | 'server_failed';

export interface EnablePushResult {
  status: EnablePushStatus;
  permission: BrowserNotificationPermission;
  message: string;
  deviceCount?: number;
  rotated?: boolean;
}

async function registerTokenWithBackend(params: {
  authFetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
  uid?: string | null;
  token: string;
  previousToken?: string | null;
  isStandalone: boolean;
}): Promise<EnablePushResult> {
  try {
    const res = await params.authFetch('/api/notifications/push/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        token: params.token,
        previousToken: params.previousToken || undefined,
        platform: resolveDevicePlatform(),
        isStandalone: params.isStandalone,
      }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      error?: string;
      deviceCount?: number;
      rotatedFromPrevious?: boolean;
    };
    if (!res.ok || !data.ok) {
      return {
        status: res.status === 503 ? 'fcm_unavailable' : 'server_failed',
        permission: 'granted',
        message:
          data.error ||
          'Push token was generated, but the server could not save this device right now.',
      };
    }
    saveSyncedPushToken(params.uid ?? null, params.token);
    return {
      status: 'registered',
      permission: 'granted',
      deviceCount: typeof data.deviceCount === 'number' ? data.deviceCount : 1,
      rotated: Boolean(data.rotatedFromPrevious),
      message: 'Push notifications are enabled and this device is registered with PHANTOM.',
    };
  } catch {
    return {
      status: 'server_failed',
      permission: 'granted',
      message: 'Could not reach the server to save your push notification registration.',
    };
  }
}

/**
 * Explicitly triggered by the user tapping "Enable Notifications".
 * Never called automatically on page load.
 */
export async function enablePushNotifications(params: {
  authFetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
  uid?: string | null;
}): Promise<EnablePushResult> {
  const env = detectDeviceEnvironment();
  if (env.isIOS && !env.isStandalone) {
    return {
      status: 'ios_install_required',
      permission: readNotificationPermission(),
      message:
        'On iPhone, tap Share in Safari then Add to Home Screen, open PHANTOM from your Home Screen, and tap Enable Notifications again.',
    };
  }

  if (typeof window === 'undefined' || !('Notification' in window)) {
    return {
      status: 'unsupported',
      permission: 'unsupported',
      message: 'This browser does not support device notifications.',
    };
  }

  const fcmSupported = await isSupported().catch(() => false);
  if (!fcmSupported || !('serviceWorker' in navigator) || !('PushManager' in window)) {
    return {
      status: 'unsupported',
      permission: readNotificationPermission(),
      message:
        'This browser does not support background Web Push notifications. Use Chrome, Edge, or Safari on an installed Home Screen app.',
    };
  }

  let permission: NotificationPermission = Notification.permission;
  if (permission !== 'granted') {
    try {
      permission = await Notification.requestPermission();
    } catch {
      permission = Notification.permission;
    }
  }

  if (permission === 'denied') {
    return {
      status: 'denied',
      permission: 'denied',
      message:
        'Notifications are blocked in your browser settings. Allow notifications for this site and try again.',
    };
  }
  if (permission !== 'granted') {
    return {
      status: 'dismissed',
      permission,
      message:
        'Notification permission prompt was dismissed. Tap Enable Notifications whenever you are ready.',
    };
  }

  const swReg = await registerServiceWorker();
  if (!swReg) {
    return {
      status: 'sw_failed',
      permission: 'granted',
      message:
        'Permission was granted, but the PHANTOM service worker could not be registered on this browser.',
    };
  }

  const pushConfig = await fetchPushPublicConfig(fetch);
  if (!pushConfig.vapidPublicKey) {
    return {
      status: 'missing_vapid',
      permission: 'granted',
      message:
        'Browser permission is granted, but push registration requires FIREBASE_VAPID_KEY to be set on the server.',
    };
  }

  let token = '';
  try {
    const messaging = getMessaging(app);
    token = await getToken(messaging, {
      vapidKey: pushConfig.vapidPublicKey,
      serviceWorkerRegistration: swReg,
    });
  } catch (err) {
    const detail = err instanceof Error ? err.message : 'Unable to obtain push token.';
    return {
      status: 'token_failed',
      permission: 'granted',
      message: `Permission granted, but Firebase Cloud Messaging failed to create a device token: ${detail.slice(0, 140)}`,
    };
  }

  if (!token) {
    return {
      status: 'token_failed',
      permission: 'granted',
      message: 'Firebase Cloud Messaging returned an empty registration token.',
    };
  }

  const prev = readSyncedPushToken();
  const previousToken =
    prev && (!params.uid || !prev.uid || prev.uid === params.uid) && prev.token !== token
      ? prev.token
      : null;

  return registerTokenWithBackend({
    authFetch: params.authFetch,
    uid: params.uid,
    token,
    previousToken,
    isStandalone: env.isStandalone,
  });
}

/**
 * Silent FCM token refresh & sync on login — runs ONLY if permission is
 * ALREADY 'granted'. Never prompts the user for permission.
 */
export async function syncExistingPushToken(params: {
  authFetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
  uid: string;
}): Promise<void> {
  if (typeof window === 'undefined' || !('Notification' in window)) return;
  if (Notification.permission !== 'granted') return;

  const env = detectDeviceEnvironment();
  if (env.isIOS && !env.isStandalone) return;

  try {
    const supported = await isSupported();
    if (!supported || !('serviceWorker' in navigator) || !('PushManager' in window)) return;
    const swReg = await registerServiceWorker();
    if (!swReg) return;
    const pushConfig = await fetchPushPublicConfig(fetch);
    if (!pushConfig.vapidPublicKey) return;

    const messaging = getMessaging(app);
    const token = await getToken(messaging, {
      vapidKey: pushConfig.vapidPublicKey,
      serviceWorkerRegistration: swReg,
    });
    if (!token) return;

    const prev = readSyncedPushToken();
    if (prev && prev.uid === params.uid && prev.token === token) {
      return;
    }

    const previousToken =
      prev && prev.uid === params.uid && prev.token !== token ? prev.token : null;

    await registerTokenWithBackend({
      authFetch: params.authFetch,
      uid: params.uid,
      token,
      previousToken,
      isStandalone: env.isStandalone,
    });
  } catch {
    // Silent background sync — never interrupt session startup
  }
}

/**
 * Unregisters this browser's FCM token from the current user on explicit sign-out
 * so another account logging into the same shared browser never receives private alerts.
 */
export async function unregisterCurrentPushToken(params: {
  bearerToken: string | null;
}): Promise<void> {
  const prev = readSyncedPushToken();
  clearSyncedPushToken();
  if (!prev?.token || !params.bearerToken) return;
  try {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 2500);
    await fetch('/api/notifications/push/unregister', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${params.bearerToken}`,
      },
      body: JSON.stringify({ token: prev.token }),
      signal: controller.signal,
    });
    window.clearTimeout(timer);
  } catch {
    // Never block sign-out on network failure
  }
}

export async function subscribeForegroundPush(
  onPayload: (payload: MessagePayload) => void
): Promise<() => void> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return () => {};
  }
  if (Notification.permission !== 'granted') {
    return () => {};
  }
  try {
    const supported = await isSupported();
    if (!supported) return () => {};
    const messaging = getMessaging(app);
    return onMessage(messaging, onPayload);
  } catch {
    return () => {};
  }
}

export async function showDeviceNotification(
  title: string,
  body: string,
  options?: { tag?: string; url?: string }
): Promise<boolean> {
  if (typeof window === 'undefined' || !('Notification' in window)) return false;
  if (Notification.permission !== 'granted') return false;

  const payload: NotificationOptions = {
    body,
    tag: options?.tag || 'phantom-alert',
    icon: '/icons/phantom-192.png',
    badge: '/icons/phantom-192.png',
    data: { url: options?.url || '/' },
  };

  try {
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg && typeof reg.showNotification === 'function') {
        await reg.showNotification(title, payload);
        return true;
      }
    }
    new Notification(title, payload);
    return true;
  } catch {
    return false;
  }
}

export function useNotificationSupport() {
  const [env, setEnv] = useState(() => detectDeviceEnvironment());
  const [permission, setPermission] = useState<BrowserNotificationPermission>(() =>
    readNotificationPermission()
  );

  useEffect(() => {
    const sync = () => {
      setEnv(detectDeviceEnvironment());
      setPermission(readNotificationPermission());
    };
    sync();
    window.addEventListener('focus', sync);
    document.addEventListener('visibilitychange', sync);
    return () => {
      window.removeEventListener('focus', sync);
      document.removeEventListener('visibilitychange', sync);
    };
  }, []);

  const supported = permission !== 'unsupported';
  const needsIOSInstallFirst = env.isIOS && !env.isStandalone;
  const canPromptNow = supported && !needsIOSInstallFirst;

  const refreshPermission = useCallback(() => {
    setEnv(detectDeviceEnvironment());
    setPermission(readNotificationPermission());
  }, []);

  const requestPermission = useCallback(async (): Promise<BrowserNotificationPermission> => {
    if (typeof window === 'undefined' || !('Notification' in window)) {
      return 'unsupported';
    }
    try {
      const next = await Notification.requestPermission();
      setPermission(next);
      return next;
    } catch {
      const fallback = readNotificationPermission();
      setPermission(fallback);
      return fallback;
    }
  }, []);

  const sendTestAlert = useCallback(async () => {
    return showDeviceNotification(
      'PHANTOM Alerts Active',
      'You will receive important licence, payment, and admin announcements here.',
      { tag: 'phantom-test-alert', url: '/?tab=notifications' }
    );
  }, []);

  return {
    supported,
    permission,
    isIOS: env.isIOS,
    isIOSSafari: env.isIOSSafari,
    isAndroid: env.isAndroid,
    isStandalone: env.isStandalone,
    needsIOSInstallFirst,
    canPromptNow,
    refreshPermission,
    requestPermission,
    sendTestAlert,
  };
}
