import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ChevronRight,
  Clock,
  CreditCard,
  Infinity as InfinityIcon,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';
import {
  formatCountdownMMSS,
  formatRemainingTime,
  type CustomerSubscription,
  type SubscriptionStatus,
} from '../utils/subscription';
import type { FreeAccessPublicStatus } from '../utils/freeAccess';

interface LiveSubscriptionBannerProps {
  subscription: CustomerSubscription | null;
  status: SubscriptionStatus;
  accountSuspended: boolean;
  suspensionReason?: string | null;
  serverNowMs?: number;
  serverOffsetMs?: number;
  isAdmin: boolean;
  freeAccess?: FreeAccessPublicStatus | null;
  onOpenSubscription: () => void;
}

/**
 * Colorful, full-width clickable rectangle bar shown above page content on ALL tabs.
 * Counts down live second-by-second for active licences/trials and jumps straight
 * to Subscription when tapped (especially useful when expired, revoked, or suspended).
 */
export function LiveSubscriptionBanner({
  subscription,
  status,
  accountSuspended,
  suspensionReason,
  serverNowMs,
  serverOffsetMs = 0,
  isAdmin,
  freeAccess,
  onOpenSubscription,
}: LiveSubscriptionBannerProps) {
  const effectiveStatus: SubscriptionStatus = accountSuspended
    ? 'suspended'
    : subscription?.status ?? status ?? 'none';

  const isLifetime = Boolean(subscription?.isLifetime);
  const needsLiveTick =
    !isAdmin &&
    !isLifetime &&
    (effectiveStatus === 'trial_active' || effectiveStatus === 'active');

  const [liveNowMs, setLiveNowMs] = useState(() => serverNowMs ?? Date.now() + serverOffsetMs);

  useEffect(() => {
    if (!needsLiveTick) return;
    setLiveNowMs(Date.now() + serverOffsetMs);
    const id = window.setInterval(() => {
      setLiveNowMs(Date.now() + serverOffsetMs);
    }, 1_000);
    return () => window.clearInterval(id);
  }, [needsLiveTick, serverOffsetMs]);

  if (isAdmin) return null;

  const nowMs = needsLiveTick ? liveNowMs : serverNowMs ?? Date.now() + serverOffsetMs;

  const expiryIso =
    effectiveStatus === 'trial_active'
      ? subscription?.trialExpiresAt || subscription?.expiresAt || null
      : effectiveStatus === 'active' && !isLifetime
      ? subscription?.expiresAt || null
      : null;

  const expiryMs = expiryIso ? Date.parse(expiryIso) : null;
  const remainingMs = expiryMs !== null && Number.isFinite(expiryMs) ? expiryMs - nowMs : null;
  const isActuallyExpiredByClock =
    (effectiveStatus === 'active' || effectiveStatus === 'trial_active') &&
    !isLifetime &&
    remainingMs !== null &&
    remainingMs <= 0;

  const displayStatus: SubscriptionStatus = isActuallyExpiredByClock
    ? effectiveStatus === 'trial_active'
      ? 'trial_expired'
      : 'expired'
    : effectiveStatus;

  const isExpiringSoon =
    displayStatus === 'active' &&
    !isLifetime &&
    remainingMs !== null &&
    remainingMs > 0 &&
    remainingMs < 24 * 60 * 60_000;

  let containerClass =
    'bg-gradient-to-r from-rose-700 via-red-700 to-rose-800 border-rose-400/70 text-white shadow-[0_6px_26px_rgba(225,29,72,0.38)]';
  let dotClass = 'bg-rose-200';
  let pingClass = 'bg-white/75';
  let icon = <AlertTriangle className="w-4.5 h-4.5 text-rose-100 shrink-0" aria-hidden="true" />;
  let title = 'No Active Licence';
  let subtitle = 'Tap here to buy or redeem a licence code';
  let rightText = 'Get Licence';
  let countdownText: string | null = null;
  let animateDot = false;

  if (displayStatus === 'suspended') {
    containerClass =
      'bg-gradient-to-r from-red-900 via-rose-800 to-red-900 border-red-400/80 text-white shadow-[0_6px_28px_rgba(220,38,38,0.45)]';
    dotClass = 'bg-red-200';
    pingClass = 'bg-red-200/75';
    icon = <ShieldAlert className="w-4.5 h-4.5 text-red-100 shrink-0" aria-hidden="true" />;
    title = 'Account Suspended';
    subtitle = suspensionReason || 'Tap for subscription & support details';
    rightText = 'Details';
  } else if (freeAccess?.active) {
    containerClass =
      'license-bar-slowmo-active border-emerald-200/60 text-white shadow-[0_6px_28px_rgba(16,185,129,0.38)]';
    dotClass = 'bg-white';
    pingClass = 'bg-emerald-100';
    animateDot = true;
    icon = <Sparkles className="w-4.5 h-4.5 text-white shrink-0 drop-shadow" aria-hidden="true" />;
    title = freeAccess.title || 'Global Free Access Live';
    const hasPausedPlan =
      (displayStatus === 'active' || displayStatus === 'trial_active') &&
      (isLifetime || (remainingMs !== null && remainingMs > 0));
    subtitle = hasPausedPlan
      ? isLifetime
        ? `${freeAccess.message || 'Enjoy free access!'} · Lifetime active`
        : `${freeAccess.message || 'Enjoy free access!'} · Plan paused & safe`
      : freeAccess.message || 'Everyone has free access right now!';
    countdownText =
      hasPausedPlan && !isLifetime && expiryIso
        ? `PAUSED · ${
            displayStatus === 'trial_active'
              ? formatCountdownMMSS(expiryIso, nowMs)
              : formatRemainingTime(expiryIso, nowMs).replace(' remaining', '')
          }`
        : 'FREE';
    rightText = 'Details';
  } else if (displayStatus === 'active' && isLifetime) {
    containerClass =
      'license-bar-slowmo-active border-white/35 text-white shadow-[0_6px_28px_rgba(16,185,129,0.32)]';
    dotClass = 'bg-white';
    pingClass = 'bg-white/80';
    animateDot = true;
    icon = <InfinityIcon className="w-4.5 h-4.5 text-white shrink-0 drop-shadow" aria-hidden="true" />;
    title = subscription?.planName || 'Lifetime Licence';
    subtitle = 'Active · Never expires';
    rightText = 'Manage';
  } else if (displayStatus === 'active' && isExpiringSoon) {
    containerClass =
      'license-bar-slowmo-expiring border-amber-200/60 text-white shadow-[0_6px_28px_rgba(245,158,11,0.38)]';
    dotClass = 'bg-amber-100';
    pingClass = 'bg-white/85';
    animateDot = true;
    icon = <Clock className="w-4.5 h-4.5 text-white shrink-0 drop-shadow license-blink-soft" aria-hidden="true" />;
    title = subscription?.planName || 'Active Licence';
    subtitle = 'Expiring soon — tap to renew';
    countdownText = formatRemainingTime(expiryIso, nowMs).replace(' remaining', '');
    rightText = 'Renew';
  } else if (displayStatus === 'active') {
    containerClass =
      'license-bar-slowmo-active border-white/30 text-white shadow-[0_6px_28px_rgba(139,92,246,0.3)]';
    dotClass = 'bg-white';
    pingClass = 'bg-white/80';
    animateDot = true;
    icon = <Sparkles className="w-4.5 h-4.5 text-white shrink-0 drop-shadow" aria-hidden="true" />;
    title = subscription?.planName || 'Active Licence';
    subtitle = 'Bot licence active';
    countdownText = formatRemainingTime(expiryIso, nowMs).replace(' remaining', '');
    rightText = 'Manage';
  } else if (displayStatus === 'trial_active') {
    containerClass =
      'license-bar-slowmo-trial border-white/35 text-white shadow-[0_6px_28px_rgba(139,92,246,0.35)]';
    dotClass = 'bg-white';
    pingClass = 'bg-white/85';
    animateDot = true;
    icon = <Clock className="w-4.5 h-4.5 text-white shrink-0 drop-shadow" aria-hidden="true" />;
    title = 'Free Trial Active';
    subtitle = 'Tap to upgrade anytime';
    countdownText = formatCountdownMMSS(expiryIso, nowMs);
    rightText = 'Upgrade';
  } else if (displayStatus === 'pending_payment') {
    containerClass =
      'bg-gradient-to-r from-amber-600 via-orange-600 to-amber-700 border-amber-300/70 text-white shadow-[0_6px_24px_rgba(245,158,11,0.3)]';
    dotClass = 'bg-amber-100';
    pingClass = 'bg-white/80';
    animateDot = true;
    icon = <CreditCard className="w-4.5 h-4.5 text-amber-50 shrink-0" aria-hidden="true" />;
    title = 'Payment Pending Review';
    subtitle = 'Tap to check your payment status';
    rightText = 'View';
  } else if (displayStatus === 'expired' || displayStatus === 'trial_expired') {
    containerClass =
      'bg-gradient-to-r from-rose-700 via-red-700 to-rose-800 border-rose-300/75 text-white shadow-[0_6px_28px_rgba(225,29,72,0.42)]';
    dotClass = 'bg-rose-200';
    pingClass = 'bg-white/75';
    icon = <AlertTriangle className="w-4.5 h-4.5 text-white shrink-0" aria-hidden="true" />;
    title = displayStatus === 'trial_expired' ? 'Free Trial Expired' : 'Licence Expired';
    subtitle = 'Bot paused — tap here to renew now';
    rightText = 'Renew Now';
  }

  return (
    <button
      type="button"
      onClick={onOpenSubscription}
      data-testid="live-subscription-banner"
      className={`w-full border-b-2 px-3 sm:px-6 lg:px-8 xl:px-10 py-2.5 sm:py-3 flex items-center justify-between gap-2.5 text-left transition-all hover:brightness-110 active:brightness-95 cursor-pointer ${containerClass}`}
    >
      <div className="w-full max-w-[1600px] mx-auto flex items-center justify-between gap-2.5 min-w-0">
        <div className="flex items-center gap-2 sm:gap-2.5 min-w-0">
          <span className="relative flex h-2.5 w-2.5 shrink-0" aria-hidden="true">
            {animateDot && (
              <span
                className={`animate-ping absolute inline-flex h-full w-full rounded-full opacity-90 ${pingClass}`}
              />
            )}
            <span className={`relative inline-flex rounded-full h-2.5 w-2.5 ${dotClass}`} />
          </span>
          <span className="hidden sm:inline-flex">{icon}</span>
          <div className="flex items-center gap-2 min-w-0 leading-tight drop-shadow-[0_1px_2px_rgba(0,0,0,0.45)]">
            <p className="text-xs sm:text-[13px] font-extrabold tracking-wide truncate">{title}</p>
            <span className="hidden md:inline text-[11px] font-semibold opacity-95 truncate">
              · {subtitle}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {countdownText && (
            <span
              data-testid="live-subscription-countdown"
              className={`font-mono text-xs sm:text-[13px] font-extrabold tracking-wide tabular-nums px-2.5 py-1 rounded-lg bg-black/45 border border-white/30 text-white shadow-sm ${
                isExpiringSoon ? 'license-blink-soft' : ''
              }`}
            >
              {countdownText}
            </span>
          )}
          <span className="hidden sm:inline-flex items-center gap-0.5 text-[11px] font-extrabold px-2.5 py-1 rounded-lg bg-black/30 border border-white/25 drop-shadow-[0_1px_1px_rgba(0,0,0,0.35)]">
            {rightText}
            <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
          </span>
          <ChevronRight className="w-4 h-4 sm:hidden opacity-95 shrink-0" aria-hidden="true" />
        </div>
      </div>
    </button>
  );
}
