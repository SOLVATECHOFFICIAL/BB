import React, { useRef, useState } from 'react';
import {
  Bell,
  BellOff,
  CheckCheck,
  ChevronRight,
  Megaphone,
  Share,
  Smartphone,
  Trash2,
} from 'lucide-react';
import type { AppTabId } from '../types/whatsapp';
import type { CustomerNotification } from '../utils/subscription';
import { useNotificationSupport } from '../utils/pwa';

interface NotificationsViewProps {
  notifications: CustomerNotification[];
  unreadCount: number;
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
  const opacity = dismissing ? 0 : Math.max(0.25, 1 - Math.abs(dragX) / 240);

  return (
    <div className="relative overflow-hidden rounded-xl border border-[#222d34] bg-[#0b1216]">
      {/* Subtle swipe reveal background */}
      <div className="absolute inset-0 flex items-center justify-between px-4 bg-[#2a1517] text-[#f87171] text-[12px] font-medium pointer-events-none">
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
            ? 'bg-[#0e1513] hover:bg-[#131c19]'
            : 'bg-[#12201b] hover:bg-[#162721]'
        }`}
      >
        <div className="flex items-start gap-3">
          <div
            className={`mt-1 w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
              isGlobal
                ? 'bg-[#00a884]/15 text-[#25d366]'
                : isImportant
                ? 'bg-amber-500/15 text-amber-400'
                : 'bg-[#1a262c] text-[#8696a0]'
            }`}
          >
            {isGlobal ? (
              <Megaphone className="w-4 h-4" />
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
                      className="w-2 h-2 rounded-full bg-[#25d366] shrink-0"
                      aria-label="Unread"
                    />
                  )}
                  <h3 className="text-[14px] font-semibold text-[#e9edef] leading-snug">
                    {n.title}
                  </h3>
                  {isGlobal && (
                    <span className="text-[11px] font-medium text-[#25d366]">
                      Announcement
                    </span>
                  )}
                </div>
                <p className="text-[13px] text-[#aebac1] mt-1 leading-relaxed break-words">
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
                className="p-1.5 rounded-lg text-[#667781] hover:text-[#f87171] hover:bg-red-500/10 transition shrink-0 cursor-pointer"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </div>

            <div className="mt-2 flex items-center justify-between gap-2 text-[11px] text-[#667781]">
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
                <span className="inline-flex items-center gap-0.5 text-[#00a884] font-medium">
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

export const NotificationsView: React.FC<NotificationsViewProps> = ({
  notifications,
  unreadCount,
  onMarkRead,
  onMarkAllRead,
  onDismiss,
  onNavigateTab,
}) => {
  const [filter, setFilter] = useState<'all' | 'unread'>('all');
  const [statusFeedback, setStatusFeedback] = useState<string | null>(null);
  const {
    supported,
    permission,
    isIOS,
    isAndroid,
    isStandalone,
    needsIOSInstallFirst,
    canPromptNow,
    requestPermission,
    sendTestAlert,
  } = useNotificationSupport();

  const visibleItems =
    filter === 'unread' ? notifications.filter((n) => !n.read) : notifications;

  const handleEnableAlerts = async () => {
    setStatusFeedback(null);
    const result = await requestPermission();
    if (result === 'granted') {
      const sent = await sendTestAlert();
      setStatusFeedback(
        sent
          ? 'Alerts enabled! A test alert was sent to your device.'
          : 'Alerts enabled for PHANTOM.'
      );
    } else if (result === 'denied') {
      setStatusFeedback(
        'Alerts are blocked in your browser settings. Allow notifications for this site to receive alerts.'
      );
    } else if (result === 'unsupported') {
      setStatusFeedback(
        'Your current browser does not support device notifications.'
      );
    }
  };

  const handleTestAlert = async () => {
    const sent = await sendTestAlert();
    setStatusFeedback(
      sent
        ? 'Test alert delivered.'
        : 'Could not display a device alert right now. Check notification permissions.'
    );
  };

  return (
    <div className="max-w-3xl mx-auto px-4 sm:px-6 py-5 sm:py-6 space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-[20px] sm:text-[22px] font-semibold tracking-tight text-[#e9edef]">
            Notifications
          </h2>
          <p className="text-[13px] text-[#8696a0] mt-0.5">
            Alerts, payment updates, and announcements. Swipe any card away to dismiss it.
          </p>
        </div>

        {unreadCount > 0 && (
          <button
            type="button"
            onClick={onMarkAllRead}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#2d3d35] bg-[#111917] hover:bg-[#172320] text-[#e9edef] text-[12px] font-medium px-3 py-2 transition cursor-pointer"
          >
            <CheckCheck className="w-4 h-4 text-[#00a884]" />
            Mark all read
          </button>
        )}
      </div>

      {/* Cross-platform Device Alerts Prompt Card */}
      <section className="rounded-xl border border-[#222d34] bg-[#0e1513] p-4 sm:p-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3 min-w-0">
            <div
              className={`w-10 h-10 rounded-lg flex items-center justify-center shrink-0 ${
                permission === 'granted'
                  ? 'bg-[#00a884]/15 text-[#25d366]'
                  : permission === 'denied'
                  ? 'bg-red-500/15 text-red-400'
                  : 'bg-[#1a262c] text-[#aebac1]'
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
              <h3 className="text-[14px] font-semibold text-[#e9edef]">
                {permission === 'granted'
                  ? 'Device alerts are enabled'
                  : needsIOSInstallFirst
                  ? 'Install app to enable iPhone alerts'
                  : permission === 'denied'
                  ? 'Device alerts are blocked'
                  : 'Allow device notifications'}
              </h3>
              <p className="text-[12px] text-[#8696a0] mt-0.5 leading-relaxed">
                {permission === 'granted'
                  ? isIOS && isStandalone
                    ? 'Active inside your installed iPhone app.'
                    : isAndroid
                    ? isStandalone
                      ? 'Active inside your installed Android app.'
                      : 'Active on Android web (and automatically works when installed as an app).'
                    : 'Active on this device.'
                  : needsIOSInstallFirst
                  ? 'On iPhone, tap Share in Safari then Add to Home Screen, open PHANTOM from your Home Screen, and tap Allow alerts here.'
                  : permission === 'denied'
                  ? 'Enable notifications in your device or browser site settings, then refresh.'
                  : supported
                  ? isIOS && isStandalone
                    ? 'Get instant licence, payment, and admin announcements right on your iPhone.'
                    : 'Get instant licence, payment, and admin announcements on web and installed app.'
                  : 'This browser does not support pop-up notifications. In-app alerts still appear below.'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {needsIOSInstallFirst ? (
              <span className="inline-flex items-center gap-1.5 text-[12px] font-medium text-[#25d366]">
                <Share className="w-4 h-4" />
                Add to Home Screen
              </span>
            ) : canPromptNow && permission === 'default' ? (
              <button
                type="button"
                onClick={handleEnableAlerts}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#00a884] hover:bg-[#029475] text-[#0b141a] text-[13px] font-semibold px-3.5 py-2 transition cursor-pointer"
              >
                <Bell className="w-4 h-4" />
                Allow Alerts
              </button>
            ) : permission === 'granted' ? (
              <button
                type="button"
                onClick={handleTestAlert}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#2d3d35] bg-[#14201c] hover:bg-[#1a2a24] text-[#e9edef] text-[12px] font-medium px-3 py-2 transition cursor-pointer"
              >
                Send Test Alert
              </button>
            ) : null}
          </div>
        </div>

        {statusFeedback && (
          <p className="mt-3 pt-3 border-t border-[#1f2c33] text-[12px] text-[#aebac1]">
            {statusFeedback}
          </p>
        )}
      </section>

      {/* Filter Bar */}
      <div className="flex items-center gap-2 border-b border-[#1f2c33] pb-2">
        <button
          type="button"
          onClick={() => setFilter('all')}
          className={`px-3 py-1.5 rounded-lg text-[13px] font-medium transition cursor-pointer ${
            filter === 'all'
              ? 'bg-[#00a884]/15 text-[#25d366]'
              : 'text-[#8696a0] hover:text-[#e9edef]'
          }`}
        >
          All ({notifications.length})
        </button>
        <button
          type="button"
          onClick={() => setFilter('unread')}
          className={`px-3 py-1.5 rounded-lg text-[13px] font-medium transition cursor-pointer ${
            filter === 'unread'
              ? 'bg-[#00a884]/15 text-[#25d366]'
              : 'text-[#8696a0] hover:text-[#e9edef]'
          }`}
        >
          Unread ({unreadCount})
        </button>
      </div>

      {/* Notification Feed */}
      {visibleItems.length === 0 ? (
        <div className="rounded-xl border border-dashed border-[#222d34] bg-[#0c1316] px-6 py-12 text-center">
          <Bell className="w-8 h-8 text-[#4e5d66] mx-auto mb-2.5" />
          <p className="text-[14px] font-medium text-[#e9edef]">
            {filter === 'unread' ? 'You are all caught up' : 'No notifications yet'}
          </p>
          <p className="text-[12px] text-[#8696a0] mt-1">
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
