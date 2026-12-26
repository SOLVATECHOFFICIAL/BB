import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Bell,
  BellOff,
  CheckCheck,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Loader2,
  Megaphone,
  Send,
  Share,
  Smartphone,
  Trash2,
  Users,
  Wallet,
  XCircle,
} from 'lucide-react';
import type { AppTabId } from '../types/whatsapp';
import type { CustomerNotification } from '../utils/subscription';
import {
  enablePushNotifications,
  useNotificationSupport,
} from '../utils/pwa';
import { ToggleSwitch } from './ToggleSwitch';
import { showErrorPopup } from '../utils/errorPopup';
import { readLocalCache, writeLocalCache } from '../utils/localSyncCache';
import { PageRefChip } from './PageRefChip';
import { SoundSettingsSection } from './SoundSettingsSection';
import { VideoGuideChip } from './VideoGuideChip';

interface NotificationsViewProps {
  uid?: string | null;
  isAdmin?: boolean;
  notifications: CustomerNotification[];
  unreadCount: number;
  authFetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
  onMarkRead: (id: string) => void;
  onMarkAllRead: () => void;
  onDismiss: (id: string) => void;
  onNavigateTab: (tab: AppTabId) => void;
}

interface SwipeableNotificationRowProps {
  notification: CustomerNotification;
  onOpen: () => void;
  onDismiss: () => void;
}

const SwipeableNotificationRow: React.FC<SwipeableNotificationRowProps> = ({
  notification: n,
  onOpen,
  onDismiss,
}) => {
  const [dragX, setDragX] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [dismissing, setDismissing] = useState(false);
  const startXRef = useRef<number | null>(null);
  const movedRef = useRef(false);

  const triggerDismiss = () => {
    setDismissing(true);
    window.setTimeout(() => {
      onDismiss();
    }, 180);
  };

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('button')) return;
    startXRef.current = e.clientX;
    movedRef.current = false;
    setDragging(true);
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (startXRef.current === null) return;
    const dx = e.clientX - startXRef.current;
    if (Math.abs(dx) > 6) movedRef.current = true;
    setDragX(dx);
  };

  const onPointerUp = () => {
    if (startXRef.current === null) return;
    if (Math.abs(dragX) > 96) {
      setDragX(dragX > 0 ? 360 : -360);
      triggerDismiss();
    } else {
      setDragX(0);
      setDragging(false);
    }
    startXRef.current = null;
  };

  const handleRowClick = () => {
    if (movedRef.current) {
      movedRef.current = false;
      return;
    }
    onOpen();
  };

  const isGlobal = Boolean(n.isGlobal || n.recipientRole === 'all');
  const isImportant = n.severity === 'important';
  const isAffiliate = n.type.startsWith('affiliate_');
  const isAffiliateGood =
    n.type === 'affiliate_approved' ||
    n.type === 'affiliate_withdrawal_paid' ||
    n.type === 'affiliate_commission_credited' ||
    n.type === 'affiliate_withdrawal_reinstated';
  const isAffiliateBad =
    n.type === 'affiliate_rejected' ||
    n.type === 'affiliate_withdrawal_rejected' ||
    n.type === 'affiliate_withdrawal_suspended';
  const isAffiliateMoney =
    n.type === 'affiliate_withdrawal_requested' ||
    n.type === 'affiliate_withdrawal_processing' ||
    n.type === 'affiliate_commission_review';
  const opacity = dismissing ? 0 : Math.max(0.25, 1 - Math.abs(dragX) / 240);

  return (
    <div className="relative overflow-hidden rounded-xl border border-zinc-800 bg-[#0A0A0F]">
      {/* Subtle swipe reveal background */}
      <div className="absolute inset-0 flex items-center justify-between px-4 bg-rose-950/70 text-rose-300 text-[12px] font-medium pointer-events-none">
        <span>Dismiss</span>
        <span>Dismiss</span>
      </div>

      <div
        role="button"
        tabIndex={0}
        onClick={handleRowClick}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onOpen();
          }
        }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        style={{
          transform: `translateX(${dragX}px)`,
          opacity,
          transition: dragging ? 'none' : 'transform 200ms ease-out, opacity 180ms ease-out',
        }}
        className={`relative p-4 touch-pan-y select-none cursor-pointer transition-colors ${
          n.read
            ? 'bg-[#11111A] hover:bg-[#161622]'
            : 'bg-[#19142B] hover:bg-[#211A38]'
        }`}
      >
        <div className="flex items-start gap-3">
          <div
            className={`mt-0.5 w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
              isGlobal
                ? 'bg-[#8B5CF6]/20 text-[#A78BFA]'
                : isAffiliateGood
                ? 'bg-emerald-500/15 text-emerald-300'
                : isAffiliateBad
                ? 'bg-rose-500/15 text-rose-300'
                : isAffiliate
                ? 'bg-[#8B5CF6]/15 text-[#C4B5FD]'
                : isImportant
                ? 'bg-amber-500/15 text-amber-300'
                : 'bg-zinc-800 text-zinc-400'
            }`}
          >
            {isGlobal ? (
              <Megaphone className="w-4 h-4" />
            ) : isAffiliateGood ? (
              <CheckCircle2 className="w-4 h-4" />
            ) : isAffiliateBad ? (
              <XCircle className="w-4 h-4" />
            ) : isAffiliateMoney ? (
              <Wallet className="w-4 h-4" />
            ) : isAffiliate ? (
              <Users className="w-4 h-4" />
            ) : (
              <Bell className="w-4 h-4" />
            )}
          </div>

          <div className="flex-1 min-w-0">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  {!n.read && (
                    <span
                      className="w-2 h-2 rounded-full bg-[#8B5CF6] shrink-0"
                      aria-label="Unread"
                    />
                  )}
                  <h3 className="text-[14px] font-semibold text-zinc-100 leading-snug">
                    {n.title}
                  </h3>
                  {isGlobal && (
                    <span className="text-[11px] font-medium text-[#A78BFA]">
                      Announcement
                    </span>
                  )}
                </div>
                <p className="text-[13px] text-zinc-300 mt-1 leading-relaxed break-words">
                  {n.message}
                </p>
              </div>

              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  triggerDismiss();
                }}
                aria-label="Dismiss notification"
                title="Dismiss"
                className="p-1.5 rounded-lg text-zinc-500 hover:text-rose-400 hover:bg-rose-500/10 transition shrink-0 cursor-pointer"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </div>

            <div className="mt-2 flex items-center justify-between gap-2 text-[11px] text-zinc-500">
              <span>
                {n.createdAt
                  ? new Date(n.createdAt).toLocaleString(undefined, {
                      month: 'short',
                      day: 'numeric',
                      hour: '2-digit',
                      minute: '2-digit',
                    })
                  : 'Just now'}
              </span>
              {n.linkTab && (
                <span className="inline-flex items-center gap-0.5 text-[#A78BFA] font-medium">
                  Open
                  <ChevronRight className="w-3.5 h-3.5" />
                </span>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

interface PushStatusState {
  loaded: boolean;
  deviceCount: number;
  vapidKeyConfigured: boolean;
  fcmConfigured: boolean;
}

interface NotificationPrefsState {
  disconnects: boolean;
  reconnects: boolean;
  licenceExpiry: boolean;
  payments: boolean;
  groupEvents: boolean;
  announcements: boolean;
  securityAlerts: boolean;
}

const DEFAULT_PREFS: NotificationPrefsState = {
  disconnects: true,
  reconnects: true,
  licenceExpiry: true,
  payments: true,
  groupEvents: true,
  announcements: true,
  securityAlerts: true,
};

const PREF_ITEMS: Array<{
  key: keyof NotificationPrefsState;
  label: string;
  desc: string;
}> = [
  { key: 'disconnects', label: 'Disconnects', desc: 'Alert when WhatsApp disconnects or is unlinked' },
  { key: 'reconnects', label: 'Reconnects', desc: 'Confirm when your session recovers automatically' },
  { key: 'licenceExpiry', label: 'Licence Expiry', desc: 'Trial and subscription renewal reminders' },
  { key: 'payments', label: 'Payments', desc: 'Order approvals, rejections, and billing updates' },
  { key: 'groupEvents', label: 'Group Events', desc: 'Important group moderation and greeting alerts' },
  { key: 'announcements', label: 'Announcements', desc: 'Global notices from PHANTOM admins' },
  { key: 'securityAlerts', label: 'Security Alerts', desc: 'Account access and suspension notifications' },
];

export const NotificationsView: React.FC<NotificationsViewProps> = ({
  uid,
  isAdmin = false,
  notifications,
  unreadCount,
  authFetch,
  onMarkRead,
  onMarkAllRead,
  onDismiss,
  onNavigateTab,
}) => {
  const [filter, setFilter] = useState<'all' | 'unread'>('all');
  const [busyPush, setBusyPush] = useState(false);
  const [busyTest, setBusyTest] = useState(false);
  const [statusFeedback, setStatusFeedback] = useState<{
    tone: 'ok' | 'warn' | 'error';
    text: string;
  } | null>(null);
  const [pushStatus, setPushStatus] = useState<PushStatusState>({
    loaded: false,
    deviceCount: 0,
    vapidKeyConfigured: false,
    fcmConfigured: false,
  });
  const [prefsOpen, setPrefsOpen] = useState(false);
  const [soundsOpen, setSoundsOpen] = useState(false);
  const [prefs, setPrefs] = useState<NotificationPrefsState>(DEFAULT_PREFS);
  const [prefsLoaded, setPrefsLoaded] = useState(false);
  const [savingPrefKey, setSavingPrefKey] = useState<string | null>(null);
  const [prefsError, setPrefsError] = useState<string | null>(null);

  useEffect(() => {
    if (!prefsError) return;
    showErrorPopup(prefsError, 'Notification Error');
    setPrefsError(null);
  }, [prefsError]);

  const {
    supported,
    permission,
    isIOS,
    isAndroid,
    isStandalone,
    needsIOSInstallFirst,
    canPromptNow,
    refreshPermission,
  } = useNotificationSupport();

  const pushCacheKey = `phantom_push_status_v1:${uid || 'default'}`;
  const prefsCacheKey = `phantom_notif_prefs_v1:${uid || 'default'}`;

  const loadPushStatus = useCallback(async () => {
    const cached = readLocalCache<{
      deviceCount: number;
      vapidKeyConfigured: boolean;
      fcmConfigured: boolean;
    }>(pushCacheKey);
    if (cached) {
      setPushStatus({
        loaded: true,
        deviceCount: cached.deviceCount,
        vapidKeyConfigured: cached.vapidKeyConfigured,
        fcmConfigured: cached.fcmConfigured,
      });
      return;
    }
    try {
      const res = await authFetch('/api/notifications/push/status', {
        cache: 'no-store',
      });
      if (!res.ok) return;
      const data = (await res.json()) as {
        deviceCount?: number;
        vapidKeyConfigured?: boolean;
        fcmConfigured?: boolean;
      };
      const next = {
        deviceCount: typeof data.deviceCount === 'number' ? data.deviceCount : 0,
        vapidKeyConfigured: Boolean(data.vapidKeyConfigured),
        fcmConfigured: Boolean(data.fcmConfigured),
      };
      writeLocalCache(pushCacheKey, next);
      setPushStatus({
        loaded: true,
        ...next,
      });
    } catch {
      // Non-fatal — user can still tap Enable Notifications
    }
  }, [authFetch, pushCacheKey]);

  const loadPrefs = useCallback(async () => {
    const cached = readLocalCache<Partial<NotificationPrefsState>>(prefsCacheKey);
    if (cached) {
      setPrefs((prev) => ({ ...prev, ...cached }));
      setPrefsLoaded(true);
      return;
    }
    try {
      const res = await authFetch('/api/notifications/preferences', {
        cache: 'no-store',
      });
      if (!res.ok) return;
      const data = (await res.json()) as { preferences?: Partial<NotificationPrefsState> };
      if (data.preferences) {
        writeLocalCache(prefsCacheKey, data.preferences);
        setPrefs((prev) => ({ ...prev, ...data.preferences }));
      }
      setPrefsLoaded(true);
    } catch {
      // Non-fatal
    }
  }, [authFetch, prefsCacheKey]);

  useEffect(() => {
    void loadPushStatus();
    void loadPrefs();
  }, [loadPushStatus, loadPrefs]);

  const handleTogglePref = async (key: keyof NotificationPrefsState, nextVal: boolean) => {
    const prev = prefs;
    const updated = { ...prefs, [key]: nextVal };
    setPrefs(updated);
    writeLocalCache(prefsCacheKey, updated);
    setSavingPrefKey(key);
    setPrefsError(null);
    try {
      const res = await authFetch('/api/notifications/preferences', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ [key]: nextVal }),
      });
      if (!res.ok) {
        setPrefs(prev);
        writeLocalCache(prefsCacheKey, prev);
        setPrefsError('Could not save notification preference.');
        return;
      }
      const data = (await res.json().catch(() => ({}))) as {
        preferences?: Partial<NotificationPrefsState>;
      };
      if (data.preferences) {
        setPrefs((curr) => {
          const merged = { ...curr, ...data.preferences };
          writeLocalCache(prefsCacheKey, merged);
          return merged;
        });
      }
    } catch {
      setPrefs(prev);
      writeLocalCache(prefsCacheKey, prev);
      setPrefsError('Network error while saving preference.');
    } finally {
      setSavingPrefKey(null);
    }
  };

  const visibleItems =
    filter === 'unread' ? notifications.filter((n) => !n.read) : notifications;

  const handleEnableNotifications = async () => {
    setBusyPush(true);
    setStatusFeedback(null);
    try {
      const result = await enablePushNotifications({ authFetch, uid });
      refreshPermission();
      if (result.status === 'registered') {
        setPushStatus((prev) => ({
          ...prev,
          loaded: true,
          deviceCount: result.deviceCount ?? Math.max(1, prev.deviceCount),
        }));
        setStatusFeedback({ tone: 'ok', text: result.message });
        void loadPushStatus();
      } else if (result.status === 'denied' || result.status === 'server_failed' || result.status === 'token_failed' || result.status === 'sw_failed') {
        setStatusFeedback({ tone: 'error', text: result.message });
      } else {
        setStatusFeedback({ tone: 'warn', text: result.message });
      }
    } finally {
      setBusyPush(false);
    }
  };

  const handleSendTestPush = async () => {
    setBusyTest(true);
    setStatusFeedback(null);
    try {
      const res = await authFetch('/api/notifications/push/test', {
        method: 'POST',
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        sent?: number;
        failed?: number;
        removedInvalid?: number;
        skippedReason?: string;
        error?: string;
      };
      if (!res.ok) {
        setStatusFeedback({
          tone: 'error',
          text: data.error || 'Could not send test push notification.',
        });
        return;
      }
      if (data.ok && (data.sent ?? 0) > 0) {
        setStatusFeedback({
          tone: 'ok',
          text: `Test push delivered to ${data.sent} registered ${
            data.sent === 1 ? 'device' : 'devices'
          }.`,
        });
      } else if (data.skippedReason === 'FCM_NOT_CONFIGURED') {
        setStatusFeedback({
          tone: 'warn',
          text: 'Push delivery is temporarily unavailable right now.',
        });
      } else if (data.skippedReason === 'NO_REGISTERED_DEVICES') {
        setStatusFeedback({
          tone: 'warn',
          text: 'No push device is registered yet. Tap Enable Notifications first.',
        });
      } else {
        setStatusFeedback({
          tone: 'error',
          text: `Push delivery failed (${data.failed ?? 0} failed${
            data.removedInvalid ? `, ${data.removedInvalid} expired token removed` : ''
          }). Tap Enable Notifications to refresh this device.`,
        });
        void loadPushStatus();
      }
    } catch {
      setStatusFeedback({
        tone: 'error',
        text: 'Network error while sending test push notification.',
      });
    } finally {
      setBusyTest(false);
    }
  };

  const isRegisteredOnServer = permission === 'granted' && pushStatus.deviceCount > 0;
  const needsResync = permission === 'granted' && pushStatus.loaded && pushStatus.deviceCount === 0;

  return (
    <div className="max-w-[1280px] w-full min-w-0 mx-auto py-1 sm:py-2 space-y-5">
      {/* Header */}
      <div className="sticky top-[var(--phantom-sticky-top,56px)] lg:top-[var(--phantom-sticky-top-lg,64px)] z-20 w-full max-w-full min-w-0 pt-2 pb-2 bg-[#09090F]/95 backdrop-blur-md border-b border-white/[0.06] flex flex-wrap items-center justify-between gap-2.5">
        <div className="min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <h2 className="text-[20px] sm:text-[22px] font-semibold tracking-tight text-zinc-100">
              Notifications
            </h2>
            <PageRefChip tab="notifications" refTag="notifications_page" label="Link" className="!min-h-[26px] !py-0.5 !px-2 !text-[10px]" />
            <VideoGuideChip placement="notifications" />
          </div>
          <p className="text-xs sm:text-[13px] text-zinc-400 mt-0.5">
            Alerts, custom sounds, payment updates, and announcements. Swipe any card away to dismiss it.
          </p>
        </div>

        {unreadCount > 0 && (
          <button
            type="button"
            onClick={onMarkAllRead}
            className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-[#11111A] hover:bg-[#19142B] text-zinc-100 text-[12px] font-medium px-3 py-1.5 transition cursor-pointer shrink-0"
          >
            <CheckCheck className="w-4 h-4 text-[#A78BFA]" />
            Mark all read
          </button>
        )}
      </div>

      {/* Real FCM Push Notifications Control Card */}
      <section className="rounded-xl border border-zinc-800 bg-[#11111A] p-4 sm:p-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3 min-w-0">
            <div
              className={`w-10 h-10 rounded-lg flex items-center justify-center shrink-0 ${
                isRegisteredOnServer
                  ? 'bg-[#8B5CF6]/20 text-[#A78BFA]'
                  : permission === 'denied'
                  ? 'bg-rose-500/15 text-rose-400'
                  : 'bg-zinc-800 text-zinc-300'
              }`}
            >
              {permission === 'denied' ? (
                <BellOff className="w-5 h-5" />
              ) : needsIOSInstallFirst ? (
                <Smartphone className="w-5 h-5" />
              ) : (
                <Bell className="w-5 h-5" />
              )}
            </div>

            <div className="min-w-0">
              <h3 className="text-[14px] font-semibold text-zinc-100">
                {isRegisteredOnServer
                  ? `Push alerts enabled (${pushStatus.deviceCount} ${
                      pushStatus.deviceCount === 1 ? 'device' : 'devices'
                    })`
                  : needsIOSInstallFirst
                  ? 'Install PHANTOM for iPhone push alerts'
                  : permission === 'denied'
                  ? 'Push notifications are blocked'
                  : needsResync
                  ? 'Finish push registration on this device'
                  : 'Enable push notifications'}
              </h3>
              <p className="text-[12px] text-zinc-400 mt-0.5 leading-relaxed">
                {isRegisteredOnServer
                  ? isIOS && isStandalone
                    ? 'Registered inside your installed iPhone Home Screen app.'
                    : isAndroid
                    ? isStandalone
                      ? 'Registered inside your installed Android app.'
                      : 'Registered on Android web for real-time push alerts.'
                    : 'Registered on this account for real-time push alerts.'
                  : needsIOSInstallFirst
                  ? 'On iPhone, tap Share in Safari then Add to Home Screen, open PHANTOM from your Home Screen, and tap Enable Notifications.'
                  : permission === 'denied'
                  ? 'Allow notifications in your browser or device site settings, then refresh this page.'
                  : !supported
                  ? 'This browser does not support Web Push notifications. In-app alerts still appear below.'
                  : needsResync
                  ? 'Browser permission is granted — tap Enable Notifications to finish activating alerts on this device.'
                  : pushStatus.loaded && !pushStatus.vapidKeyConfigured
                  ? 'Browser alerts are allowed. Remote push delivery will activate automatically once enabled.'
                  : 'Get real-time licence, payment, disconnect, and account alerts even when PHANTOM is closed.'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {needsIOSInstallFirst ? (
              <span className="inline-flex items-center gap-1.5 text-[12px] font-medium text-[#A78BFA]">
                <Share className="w-4 h-4" />
                Add to Home Screen
              </span>
            ) : (
              <>
                {canPromptNow && !isRegisteredOnServer && permission !== 'denied' && (
                  <button
                    type="button"
                    disabled={busyPush}
                    onClick={() => void handleEnableNotifications()}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#8B5CF6] hover:bg-[#7C3AED] disabled:opacity-60 text-white text-[13px] font-semibold px-3.5 py-2 transition cursor-pointer"
                  >
                    {busyPush ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Bell className="w-4 h-4" />
                    )}
                    {busyPush
                      ? needsResync
                        ? 'Registering...'
                        : 'Enabling...'
                      : needsResync
                      ? 'Finish Registration'
                      : 'Enable Notifications'}
                  </button>
                )}

                {isRegisteredOnServer && (
                  <>
                    <button
                      type="button"
                      disabled={busyTest}
                      onClick={() => void handleSendTestPush()}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#8B5CF6]/40 bg-[#19142B] hover:bg-[#231B3E] disabled:opacity-60 text-zinc-100 text-[12px] font-medium px-3 py-2 transition cursor-pointer"
                    >
                      {busyTest ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Send className="w-3.5 h-3.5 text-[#A78BFA]" />
                      )}
                      {busyTest ? 'Sending...' : 'Send Test Push'}
                    </button>
                    <button
                      type="button"
                      disabled={busyPush}
                      onClick={() => void handleEnableNotifications()}
                      className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 bg-[#0A0A0F] hover:bg-zinc-800/80 disabled:opacity-60 text-zinc-300 text-[12px] font-medium px-3 py-2 transition cursor-pointer"
                    >
                      {busyPush ? 'Syncing...' : 'Refresh'}
                    </button>
                  </>
                )}
              </>
            )}
          </div>
        </div>

        {statusFeedback && (
          <p
            role="status"
            className={`mt-3 pt-3 border-t border-zinc-800 text-[12px] ${
              statusFeedback.tone === 'ok'
                ? 'text-[#C4B5FD]'
                : statusFeedback.tone === 'error'
                ? 'text-rose-300'
                : 'text-amber-200'
            }`}
          >
            {statusFeedback.text}
          </p>
        )}
      </section>

      {/* Collapsible Push Notification Preferences */}
      <section className="rounded-xl border border-zinc-800 bg-[#11111A] overflow-hidden">
        <button
          type="button"
          onClick={() => setPrefsOpen((v) => !v)}
          className="w-full px-4 sm:px-5 py-3 flex items-center justify-between gap-3 text-left hover:bg-[#161622] transition cursor-pointer"
        >
          <div>
            <h3 className="text-[13px] font-semibold text-zinc-100">
              Notification Preferences
            </h3>
            <p className="text-[11px] text-zinc-400">
              Choose which real-time alerts are delivered as push notifications.
            </p>
          </div>
          <ChevronDown
            className={`w-4 h-4 text-zinc-400 shrink-0 transition-transform ${
              prefsOpen ? 'rotate-180' : ''
            }`}
            aria-hidden="true"
          />
        </button>
        {prefsOpen && (
          <div className="border-t border-zinc-800 divide-y divide-zinc-800/80 px-4 sm:px-5">
            {PREF_ITEMS.map((item) => (
              <div
                key={item.key}
                className="py-3 flex items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <p className="text-[12px] font-medium text-zinc-100">{item.label}</p>
                  <p className="text-[11px] text-zinc-400">{item.desc}</p>
                </div>
                <ToggleSwitch
                  checked={prefs[item.key]}
                  disabled={savingPrefKey === item.key || !prefsLoaded}
                  label={item.label}
                  size="sm"
                  testId={`notif-pref-${item.key}`}
                  onChange={(next) => void handleTogglePref(item.key, next)}
                />
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Collapsible Custom Notification Sounds */}
      <section className="rounded-xl border border-zinc-800 bg-[#11111A] overflow-hidden">
        <button
          type="button"
          onClick={() => setSoundsOpen((v) => !v)}
          aria-expanded={soundsOpen}
          className="w-full px-4 sm:px-5 py-3 flex items-center justify-between gap-3 text-left hover:bg-[#161622] transition cursor-pointer"
        >
          <div>
            <h3 className="text-[13px] font-semibold text-zinc-100">
              Sounds &amp; Alerts
            </h3>
            <p className="text-[11px] text-zinc-400">
              Switch tones, upload custom audio, adjust volume, or preview alert sounds.
            </p>
          </div>
          <ChevronDown
            className={`w-4 h-4 text-zinc-400 shrink-0 transition-transform ${
              soundsOpen ? 'rotate-180' : ''
            }`}
            aria-hidden="true"
          />
        </button>
        {soundsOpen && (
          <div className="border-t border-zinc-800 p-4 sm:p-5 bg-[#0D0D15]">
            <SoundSettingsSection isAdmin={isAdmin} hideHeader />
          </div>
        )}
      </section>

      {/* Filter Bar */}
      <div className="flex items-center gap-2 border-b border-zinc-800 pb-2">
        <button
          type="button"
          onClick={() => setFilter('all')}
          className={`px-3 py-1.5 rounded-lg text-[13px] font-medium transition cursor-pointer ${
            filter === 'all'
              ? 'bg-[#8B5CF6]/20 text-[#C4B5FD]'
              : 'text-zinc-400 hover:text-zinc-100'
          }`}
        >
          All ({notifications.length})
        </button>
        <button
          type="button"
          onClick={() => setFilter('unread')}
          className={`px-3 py-1.5 rounded-lg text-[13px] font-medium transition cursor-pointer ${
            filter === 'unread'
              ? 'bg-[#8B5CF6]/20 text-[#C4B5FD]'
              : 'text-zinc-400 hover:text-zinc-100'
          }`}
        >
          Unread ({unreadCount})
        </button>
      </div>

      {/* Notification Feed */}
      {visibleItems.length === 0 ? (
        <div className="rounded-xl border border-dashed border-zinc-800 bg-[#11111A] px-6 py-12 text-center">
          <Bell className="w-8 h-8 text-zinc-600 mx-auto mb-2.5" />
          <p className="text-[14px] font-medium text-zinc-100">
            {filter === 'unread' ? 'You are all caught up' : 'No notifications yet'}
          </p>
          <p className="text-[12px] text-zinc-400 mt-1">
            {filter === 'unread'
              ? 'Unread alerts and announcements will show up here.'
              : 'Payment updates, expiry reminders, and announcements appear here.'}
          </p>
        </div>
      ) : (
        <div className="space-y-2.5">
          {visibleItems.map((n) => (
            <SwipeableNotificationRow
              key={n.id}
              notification={n}
              onDismiss={() => onDismiss(n.id)}
              onOpen={() => {
                if (!n.read) onMarkRead(n.id);
                if (n.linkTab) onNavigateTab(n.linkTab as AppTabId);
              }}
            />
          ))}
        </div>
      )}
    </div>
  );
};
