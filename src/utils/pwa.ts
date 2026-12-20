import { useCallback, useEffect, useState } from 'react';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

const INSTALL_DISMISSED_KEY = 'phantom_install_prompt_dismissed_at';
// Gentle re-prompt cooldown (4 hours) until installed as an app
export const INSTALL_REPROMPT_COOLDOWN_MS = 4 * 60 * 60 * 1000;

export function detectDeviceEnvironment() {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return { isIOS: false, isAndroid: false, isStandalone: false };
  }
  const ua = navigator.userAgent || '';
  const isIOS =
    /iPad|iPhone|iPod/.test(ua) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const isAndroid = /Android/i.test(ua);
  const navWithStandalone = navigator as Navigator & { standalone?: boolean };
  const isStandalone =
    Boolean(window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) ||
    Boolean(navWithStandalone.standalone === true);
  return { isIOS, isAndroid, isStandalone };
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

export function usePWAInstall() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [env, setEnv] = useState(() => detectDeviceEnvironment());

  useEffect(() => {
    const updateEnv = () => setEnv(detectDeviceEnvironment());
    updateEnv();

    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };
    const onInstalled = () => {
      setDeferredPrompt(null);
      setEnv((prev) => ({ ...prev, isStandalone: true }));
    };

    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onInstalled);
    const mq = window.matchMedia ? window.matchMedia('(display-mode: standalone)') : null;
    mq?.addEventListener?.('change', updateEnv);

    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onInstalled);
      mq?.removeEventListener?.('change', updateEnv);
    };
  }, []);

  const install = useCallback(async (): Promise<'accepted' | 'dismissed' | 'unavailable'> => {
    if (!deferredPrompt) return 'unavailable';
    try {
      await deferredPrompt.prompt();
      const choice = await deferredPrompt.userChoice;
      if (choice.outcome === 'accepted') {
        setDeferredPrompt(null);
        setEnv((prev) => ({ ...prev, isStandalone: true }));
      }
      return choice.outcome;
    } catch {
      return 'unavailable';
    }
  }, [deferredPrompt]);

  return {
    isInstalled: env.isStandalone,
    isIOS: env.isIOS,
    isAndroid: env.isAndroid,
    canInstallPrompt: Boolean(deferredPrompt),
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
    icon: '/favicon.ico',
    badge: '/favicon.ico',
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
    // Fallback for desktop browsers without an active SW registration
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
    setEnv(detectDeviceEnvironment());
    setPermission(readNotificationPermission());
    const onFocus = () => {
      setEnv(detectDeviceEnvironment());
      setPermission(readNotificationPermission());
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onFocus);
    return () => {
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onFocus);
    };
  }, []);

  const supported = permission !== 'unsupported';
  // On iOS, Web Push / Notifications are unlocked inside Home Screen standalone apps (iOS 16.4+)
  const needsIOSInstallFirst = env.isIOS && !env.isStandalone;
  const canPromptNow = supported && !needsIOSInstallFirst;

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
      { tag: 'phantom-test-alert', url: '/' }
    );
  }, []);

  return {
    supported,
    permission,
    isIOS: env.isIOS,
    isAndroid: env.isAndroid,
    isStandalone: env.isStandalone,
    needsIOSInstallFirst,
    canPromptNow,
    requestPermission,
    sendTestAlert,
  };
}
