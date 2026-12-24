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

interface LiveSubscriptionBannerProps {
  subscription: CustomerSubscription | null;
  status: SubscriptionStatus;
  accountSuspended: boolean;
  suspensionReason?: string | null;
  serverNowMs: number;
  isAdmin: boolean;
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
  isAdmin,
  onOpenSubscription,
}: LiveSubscriptionBannerProps) {
  if (isAdmin) return null;

  const effectiveStatus: SubscriptionStatus = accountSuspended
    ? 'suspended'
    : subscription?.status ?? status ?? 'none';

  const isLifetime = Boolean(subscription?.isLifetime);
  const expiryIso =
    effectiveStatus === 'trial_active'
      ? subscription?.trialExpiresAt || subscription?.expiresAt || null
      : effectiveStatus === 'active' && !isLifetime
      ? subscription?.expiresAt || null
      : null;

  const expiryMs = expiryIso ? Date.parse(expiryIso) : null;
  const remainingMs = expiryMs !== null && Number.isFinite(expiryMs) ? expiryMs - serverNowMs : null;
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
    'from-rose-600/25 via-rose-500/20 to-pink-600/25 border-rose-500/50 text-rose-50 shadow-[0_0_24px_rgba(244,63,94,0.18)]';
  let dotClass = 'bg-rose-400';
  let pingClass = 'bg-rose-400/75';
  let icon = <AlertTriangle className="w-4 h-4 text-rose-300 shrink-0" aria-hidden="true" />;
  let title = 'No Active Licence';
  let subtitle = 'Tap here to buy or redeem a licence code';
  let rightText = 'Get Licence';
  let countdownText: string | null = null;

  if (displayStatus === 'suspended') {
    containerClass =
      'from-red-700/35 via-orange-600/25 to-rose-700/30 border-red-500/60 text-red-50 shadow-[0_0_24px_rgba(239,68,68,0.22)]';
    dotClass = 'bg-red-400';
    pingClass = 'bg-red-400/75';
    icon = <ShieldAlert className="w-4 h-4 text-red-300 shrink-0" aria-hidden="true" />;
    title = 'Account Suspended';
    subtitle = suspensionReason || 'Tap for subscription & support details';
    rightText = 'Details';
  } else if (displayStatus === 'active' && isLifetime) {
    containerClass =
      'from-emerald-600/25 via-indigo-600/20 to-violet-600/25 border-emerald-400/45 text-emerald-50 shadow-[0_0_24px_rgba(16,185,129,0.16)]';
    dotClass = 'bg-emerald-400';
    pingClass = 'bg-emerald-400/75';
    icon = <InfinityIcon className="w-4 h-4 text-emerald-300 shrink-0" aria-hidden="true" />;
    title = subscription?.planName || 'Lifetime Licence';
    subtitle = 'Active · Never expires';
    rightText = 'Manage';
  } else if (displayStatus === 'active' && isExpiringSoon) {
    containerClass =
      'from-amber-500/28 via-orange-500/22 to-rose-500/22 border-amber-400/55 text-amber-50 shadow-[0_0_24px_rgba(245,158,11,0.2)]';
    dotClass = 'bg-amber-400';
    pingClass = 'bg-amber-400/75';
    icon = <Clock className="w-4 h-4 text-amber-300 shrink-0" aria-hidden="true" />;
    title = subscription?.planName || 'Active Licence';
    subtitle = 'Expiring soon — tap to renew';
    countdownText = formatRemainingTime(expiryIso, serverNowMs).replace(' remaining', '');
    rightText = 'Renew';
  } else if (displayStatus === 'active') {
    containerClass =
      'from-emerald-600/25 via-teal-600/20 to-cyan-600/20 border-emerald-400/45 text-emerald-50 shadow-[0_0_22px_rgba(16,185,129,0.15)]';
    dotClass = 'bg-emerald-400';
    pingClass = 'bg-emerald-400/75';
    icon = <Sparkles className="w-4 h-4 text-emerald-300 shrink-0" aria-hidden="true" />;
    title = subscription?.planName || 'Active Licence';
    subtitle = 'Bot licence active';
    countdownText = formatRemainingTime(expiryIso, serverNowMs).replace(' remaining', '');
    rightText = 'Manage';
  } else if (displayStatus === 'trial_active') {
    containerClass =
      'from-violet-600/30 via-fuchsia-600/20 to-cyan-600/25 border-violet-400/55 text-violet-50 shadow-[0_0_24px_rgba(139,92,246,0.22)]';
    dotClass = 'bg-cyan-300';
    pingClass = 'bg-cyan-300/75';
    icon = <Clock className="w-4 h-4 text-violet-200 shrink-0" aria-hidden="true" />;
    title = 'Free Trial Active';
    subtitle = 'Tap to upgrade anytime';
    countdownText = formatCountdownMMSS(expiryIso, serverNowMs);
    rightText = 'Upgrade';
  } else if (displayStatus === 'pending_payment') {
    containerClass =
      'from-amber-500/25 via-yellow-500/18 to-orange-500/22 border-amber-400/50 text-amber-50';
    dotClass = 'bg-amber-300';
    pingClass = 'bg-amber-300/75';
    icon = <CreditCard className="w-4 h-4 text-amber-300 shrink-0" aria-hidden="true" />;
    title = 'Payment Pending Review';
    subtitle = 'Tap to check your payment status';
    rightText = 'View';
  } else if (displayStatus === 'expired' || displayStatus === 'trial_expired') {
    containerClass =
      'from-rose-600/30 via-red-600/24 to-orange-600/22 border-rose-400/60 text-rose-50 shadow-[0_0_26px_rgba(244,63,94,0.24)]';
    dotClass = 'bg-rose-400';
    pingClass = 'bg-rose-400/80';
    icon = <AlertTriangle className="w-4 h-4 text-rose-300 shrink-0" aria-hidden="true" />;
    title = displayStatus === 'trial_expired' ? 'Free Trial Expired' : 'Licence Expired';
    subtitle = 'Bot paused — tap here to renew now';
    rightText = 'Renew Now';
  }

  return (
    <button
      type="button"
      onClick={onOpenSubscription}
      data-testid="live-subscription-banner"
      className={`w-full border-b bg-gradient-to-r px-3 sm:px-6 lg:px-8 xl:px-10 py-1.5 sm:py-2 flex items-center justify-between gap-2.5 text-left transition-all hover:brightness-110 active:brightness-95 cursor-pointer backdrop-blur-md ${containerClass}`}
    >
      <div className="w-full max-w-[1600px] mx-auto flex items-center justify-between gap-2.5 min-w-0">
        <div className="flex items-center gap-2 sm:gap-2.5 min-w-0">
          <span className="relative flex h-2 w-2 shrink-0" aria-hidden="true">
            <span
              className={`animate-ping absolute inline-flex h-full w-full rounded-full opacity-80 ${pingClass}`}
            />
            <span className={`relative inline-flex rounded-full h-2 w-2 ${dotClass}`} />
          </span>
          <span className="hidden sm:inline-flex">{icon}</span>
          <div className="flex items-center gap-2 min-w-0 leading-tight">
            <p className="text-[11px] sm:text-xs font-bold truncate">{title}</p>
            <span className="hidden md:inline text-[11px] opacity-80 truncate">
              · {subtitle}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {countdownText && (
            <span
              data-testid="live-subscription-countdown"
              className="font-mono text-[11px] sm:text-xs font-bold tracking-wide tabular-nums px-2 py-0.5 rounded-lg bg-black/30 border border-white/15"
            >
              {countdownText}
            </span>
          )}
          <span className="hidden sm:inline-flex items-center gap-0.5 text-[11px] font-semibold opacity-95">
            {rightText}
            <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
          </span>
          <ChevronRight className="w-3.5 h-3.5 sm:hidden opacity-85 shrink-0" aria-hidden="true" />
        </div>
      </div>
    </button>
  );
}
