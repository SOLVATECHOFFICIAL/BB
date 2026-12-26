import { useEffect, useRef, useState } from 'react';
import {
  Bell,
  CalendarClock,
  ChevronDown,
  CreditCard,
  LogOut,
  ShieldCheck,
  UserRound,
  Users,
} from 'lucide-react';
import {
  type AppTabId,
  type WhatsAppStateSnapshot,
  getConnectionSummary,
  getUserInitials,
} from '../types/whatsapp';
import { type CustomerProfile } from '../contexts/AuthContext';
import {
  formatCountdownMMSS,
  formatRemainingTime,
  getSubscriptionStatusLabel,
  type CustomerSubscription,
  type SubscriptionStatus,
} from '../utils/subscription';
import { PhantomLogo } from './PhantomBrand';
import { PHANTOM_NAV_ITEMS } from './DesktopSidebar';

interface AppHeaderProps {
  activeTab: AppTabId;
  state: WhatsAppStateSnapshot;
  serverOnline: boolean;
  customerProfile: CustomerProfile | null;
  customerEmail: string | null;
  emailVerified: boolean;
  isAdmin?: boolean;
  hasPublishedGuides?: boolean;
  unreadNotificationCount?: number;
  subscription?: CustomerSubscription | null;
  subscriptionStatus?: SubscriptionStatus;
  serverNowMs?: number;
  serverOffsetMs?: number;
  onSignOut: () => void;
  onNavigateTab: (tab: AppTabId) => void;
  onOpenProfileMenu?: () => void;
}

export function AppHeader({
  activeTab,
  state,
  serverOnline,
  customerProfile,
  customerEmail,
  emailVerified,
  isAdmin = false,
  unreadNotificationCount = 0,
  subscription = null,
  subscriptionStatus,
  serverNowMs,
  serverOffsetMs = 0,
  onSignOut,
  onNavigateTab,
  onOpenProfileMenu,
}: AppHeaderProps) {
  const [profileOpen, setProfileOpen] = useState(false);
  const [menuNowMs, setMenuNowMs] = useState(() => serverNowMs ?? Date.now() + serverOffsetMs);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!profileOpen) return;
    setMenuNowMs(Date.now() + serverOffsetMs);
    const id = window.setInterval(() => {
      setMenuNowMs(Date.now() + serverOffsetMs);
    }, 1_000);
    return () => window.clearInterval(id);
  }, [profileOpen, serverOffsetMs]);

  useEffect(() => {
    if (!profileOpen) return;
    const handleClickOutside = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setProfileOpen(false);
      }
    };
    const handleEsc = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setProfileOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [profileOpen]);

  const connection = getConnectionSummary(state, serverOnline);
  const activeMeta = PHANTOM_NAV_ITEMS.find((item) => item.id === activeTab);
  const headerTitle =
    activeTab === 'admin' || activeTab === 'company'
      ? 'Admin Hub'
      : activeTab === 'notifications'
      ? 'Notifications & Sounds'
      : activeTab === 'settings'
      ? 'Account'
      : activeTab === 'subscription'
      ? 'My Plan & Payments'
      : activeTab === 'affiliate'
      ? 'Affiliate Program'
      : activeTab === 'guides'
      ? 'Guides'
      : activeTab === 'channel_check'
      ? 'Channel Check'
      : activeTab === 'automation' ||
        activeTab === 'autoreply' ||
        activeTab === 'broadcast' ||
        activeTab === 'users' ||
        activeTab === 'security' ||
        activeTab === 'vault'
      ? 'Bot'
      : activeMeta?.label ?? 'Home';
  const customerName =
    customerProfile?.fullName ||
    state.connectedUser?.name ||
    customerEmail?.split('@')[0] ||
    'PHANTOM Customer';
  const accountEmail = customerProfile?.email || customerEmail || '';
  const accountPhone =
    customerProfile?.phoneNumberNormalized || customerProfile?.phoneNumber || '';
  const accountStatus = customerProfile?.accountStatus || 'active';
  const effectiveStatus: SubscriptionStatus =
    subscription?.status ?? subscriptionStatus ?? 'none';
  const nowMs = profileOpen ? menuNowMs : serverNowMs ?? Date.now() + serverOffsetMs;
  const initials = getUserInitials(customerName);

  const statusDotClass =
    connection.tone === 'connected'
      ? 'bg-emerald-400'
      : connection.tone === 'error'
      ? 'bg-rose-400'
      : connection.tone === 'pending'
      ? 'bg-amber-400'
      : 'bg-zinc-500';

  const statusTextClass =
    connection.tone === 'connected'
      ? 'text-emerald-400'
      : connection.tone === 'error'
      ? 'text-rose-400'
      : connection.tone === 'pending'
      ? 'text-amber-300'
      : 'text-zinc-400';

  const licenceToneClass =
    effectiveStatus === 'active'
      ? 'text-emerald-400'
      : effectiveStatus === 'trial_active'
      ? 'text-[#C4B5FD]'
      : effectiveStatus === 'pending_payment'
      ? 'text-amber-300'
      : effectiveStatus === 'trial_expired' ||
        effectiveStatus === 'expired' ||
        effectiveStatus === 'suspended'
      ? 'text-rose-400'
      : 'text-zinc-400';

  const remainingLabel =
    effectiveStatus === 'trial_active'
      ? formatCountdownMMSS(
          subscription?.trialExpiresAt || subscription?.expiresAt || null,
          nowMs
        )
      : effectiveStatus === 'active'
      ? formatRemainingTime(subscription?.expiresAt ?? null, nowMs)
      : effectiveStatus === 'trial_expired'
      ? 'Trial expired — licence required'
      : effectiveStatus === 'expired'
      ? 'Expired — renewal required'
      : effectiveStatus === 'suspended'
      ? 'Account suspended'
      : '—';

  return (
    <header className="relative h-14 lg:h-16 bg-[#0D0D14]/95 backdrop-blur-md border-b border-zinc-800/80 pt-safe">
      <div className="w-full max-w-[1600px] mx-auto h-full px-3 sm:px-6 lg:px-8 xl:px-10 flex items-center justify-between gap-2 sm:gap-4 min-w-0">
        {/* Mobile/Tablet Brand + Desktop Contextual Title */}
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={() => onNavigateTab('pair')}
            className="flex lg:hidden items-center gap-2.5 shrink-0 rounded-lg"
          >
            <PhantomLogo size="sm" />
            <div className="leading-none text-left">
              <span className="block text-sm font-bold tracking-[0.08em] text-white whitespace-nowrap">
                PHANTOM
              </span>
              <span className="block text-[10px] font-mono text-[#A78BFA] mt-0.5 whitespace-nowrap">
                PSYCHO
              </span>
            </div>
          </button>

          <span
            aria-hidden="true"
            className="hidden sm:inline-block lg:hidden w-px h-4 bg-zinc-800"
          />

          <div className="hidden sm:flex items-center gap-2 text-sm min-w-0">
            <span className="hidden lg:inline text-zinc-500 whitespace-nowrap">
              PHANTOM
            </span>
            <span aria-hidden="true" className="hidden lg:inline text-zinc-700">
              /
            </span>
            <span className="font-semibold text-white truncate whitespace-nowrap">
              {headerTitle}
            </span>
          </div>

        </div>

        {/* Right: Notifications Bell + Account Profile Trigger */}
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            data-testid="header-notifications-button"
            aria-label={
              unreadNotificationCount > 0
                ? `Notifications and sounds (${unreadNotificationCount} unread)`
                : 'Notifications and sounds'
            }
            aria-current={activeTab === 'notifications' ? 'page' : undefined}
            onClick={() => onNavigateTab('notifications')}
            className={`relative w-10 h-10 rounded-full flex items-center justify-center border transition-colors shrink-0 cursor-pointer ${
              activeTab === 'notifications'
                ? 'bg-[#8B5CF6]/22 border-[#8B5CF6]/55 text-[#C4B5FD]'
                : 'bg-[#12121A] hover:bg-[#181824] border-zinc-800 hover:border-[#8B5CF6]/45 text-zinc-200'
            }`}
          >
            <Bell className="w-[18px] h-[18px]" aria-hidden="true" />
            {unreadNotificationCount > 0 && (
              <span
                aria-hidden="true"
                className="absolute -top-0.5 -right-0.5 min-w-[17px] h-[17px] px-1 rounded-full bg-[#8B5CF6] text-[9px] font-bold text-white flex items-center justify-center tabular-nums ring-2 ring-[#0D0D14]"
              >
                {unreadNotificationCount > 99 ? '99+' : unreadNotificationCount}
              </span>
            )}
          </button>

          <div className="relative shrink-0" ref={menuRef}>
          <button
            type="button"
            data-testid="profile-menu-trigger"
            aria-expanded={profileOpen}
            aria-haspopup="dialog"
            onClick={() =>
              setProfileOpen((open) => {
                const next = !open;
                if (next) onOpenProfileMenu?.();
                return next;
              })
            }
            className="flex items-center gap-2.5 pl-1.5 pr-2.5 py-1 min-h-[40px] rounded-full bg-[#12121A] hover:bg-[#181824] border border-zinc-800 hover:border-[#8B5CF6]/45 transition-colors"
          >
            <span className="relative w-7 h-7 rounded-full bg-[#8B5CF6]/20 border border-[#8B5CF6]/40 flex items-center justify-center text-[11px] font-semibold text-[#C4B5FD] shrink-0">
              {initials ? initials : <UserRound className="w-3.5 h-3.5" aria-hidden="true" />}
              <span
                className={`absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full ring-2 ring-[#12121A] ${statusDotClass}`}
                aria-hidden="true"
              />
            </span>
            <span className="hidden sm:block text-left leading-tight max-w-[155px]">
              <span className="block text-xs font-medium text-zinc-100 truncate">
                {customerName}
              </span>
              <span className={`block text-[11px] font-medium truncate ${statusTextClass}`}>
                {connection.label}
              </span>
            </span>
            <ChevronDown
              className={`w-3.5 h-3.5 text-zinc-400 transition-transform ${
                profileOpen ? 'rotate-180' : ''
              }`}
              aria-hidden="true"
            />
          </button>

          {profileOpen && (
            <div
              role="dialog"
              aria-label="Account profile"
              data-testid="profile-menu-popover"
              className="absolute right-0 mt-2 w-[min(316px,calc(100vw-1.5rem))] max-w-[calc(100vw-1.5rem)] rounded-2xl phantom-panel-accent p-3.5 sm:p-4 space-y-3.5 z-50 phantom-view-enter"
            >
              {/* Authenticated Customer Identity */}
              <div className="flex items-start gap-3 pb-3.5 border-b border-zinc-800">
                <div className="relative w-10 h-10 rounded-full bg-[#8B5CF6]/20 border border-[#8B5CF6]/40 flex items-center justify-center text-sm font-bold text-[#C4B5FD] shrink-0">
                  {initials ? initials : <UserRound className="w-5 h-5" aria-hidden="true" />}
                  <span
                    className={`absolute bottom-0 right-0 w-2.5 h-2.5 rounded-full ring-2 ring-[#12121A] ${statusDotClass}`}
                    aria-hidden="true"
                  />
                </div>
                <div className="min-w-0 flex-1 space-y-0.5">
                  <p className="text-sm font-semibold text-white truncate">
                    {customerName}
                  </p>
                  {accountEmail && (
                    <p className="text-xs text-zinc-400 truncate">{accountEmail}</p>
                  )}
                  {accountPhone && (
                    <p className="text-[11px] font-mono text-zinc-400 truncate tabular-nums">
                      {accountPhone}
                    </p>
                  )}
                </div>
              </div>

              {/* Account Verification & Status */}
              <div className="grid grid-cols-2 gap-2 text-xs">
                <div className="rounded-xl bg-[#181824] border border-zinc-800/80 px-3 py-2">
                  <p className="text-[10px] text-zinc-500">Email</p>
                  <p
                    className={`font-semibold mt-0.5 ${
                      emailVerified ? 'text-emerald-400' : 'text-amber-300'
                    }`}
                  >
                    {emailVerified ? 'Verified' : 'Unverified'}
                  </p>
                </div>
                <div className="rounded-xl bg-[#181824] border border-zinc-800/80 px-3 py-2">
                  <p className="text-[10px] text-zinc-500">Account</p>
                  <p className="font-semibold text-zinc-200 capitalize mt-0.5 truncate">
                    {accountStatus}
                  </p>
                </div>
              </div>

              {/* Current Licence / Trial & Remaining Time */}
              <div className="rounded-xl bg-[#151324] border border-[#8B5CF6]/30 px-3.5 py-3 space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                  <span className="text-[11px] text-zinc-400 flex items-center gap-1.5 min-w-0">
                    <CalendarClock className="w-3.5 h-3.5 text-[#A78BFA] shrink-0" aria-hidden="true" />
                    <span className="truncate">
                      {isAdmin
                        ? 'Admin Unlimited'
                        : subscription?.planName || 'No active plan'}
                    </span>
                  </span>
                  <span
                    className={`text-[11px] font-semibold shrink-0 ${
                      isAdmin ? 'text-emerald-400' : licenceToneClass
                    }`}
                  >
                    {isAdmin ? '∞ Unlimited' : getSubscriptionStatusLabel(effectiveStatus)}
                  </span>
                </div>
                <p
                  data-testid="profile-remaining-time"
                  className={`text-sm font-semibold tabular-nums ${
                    isAdmin
                      ? 'text-[#C4B5FD]'
                      : effectiveStatus === 'trial_active'
                      ? 'font-mono text-[#C4B5FD] text-base tracking-wide'
                      : effectiveStatus === 'trial_expired' || effectiveStatus === 'expired'
                      ? 'text-rose-300 text-xs'
                      : 'text-white'
                  }`}
                >
                  {isAdmin
                    ? 'Never expires'
                    : effectiveStatus === 'trial_active'
                    ? `${remainingLabel} remaining`
                    : remainingLabel}
                </p>
              </div>

              {/* Focused Account Actions */}
              <div className="space-y-2 pt-0.5">
                <button
                  type="button"
                  data-testid="popover-subscription-button"
                  onClick={() => {
                    onNavigateTab('subscription');
                    setProfileOpen(false);
                  }}
                  className="w-full min-h-[42px] flex items-center justify-between gap-2 px-3.5 py-2 text-xs font-semibold rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] text-white transition-colors"
                >
                  <span className="inline-flex items-center gap-2">
                    <CreditCard className="w-3.5 h-3.5" aria-hidden="true" />
                    Subscription & Licence
                  </span>
                  <span className="text-[11px] text-white/85">
                    {effectiveStatus === 'trial_active' ? 'Upgrade' : 'Manage'}
                  </span>
                </button>

                <button
                  type="button"
                  data-testid="popover-affiliate-button"
                  onClick={() => {
                    onNavigateTab('affiliate');
                    setProfileOpen(false);
                  }}
                  className="w-full min-h-[40px] flex items-center justify-center gap-2 px-3.5 py-2 text-xs font-medium rounded-xl bg-[#181826] hover:bg-[#222236] text-zinc-100 border border-zinc-800 hover:border-[#8B5CF6]/45 transition-colors cursor-pointer"
                >
                  <Users className="w-3.5 h-3.5 text-[#A78BFA]" aria-hidden="true" />
                  Affiliate Program
                </button>

                {isAdmin && (
                  <button
                    type="button"
                    data-testid="popover-admin-button"
                    onClick={() => {
                      onNavigateTab('admin');
                      setProfileOpen(false);
                    }}
                    className="w-full min-h-[40px] flex items-center justify-center gap-2 px-3.5 py-2 text-xs font-medium rounded-xl bg-[#8B5CF6]/15 hover:bg-[#8B5CF6]/25 text-[#C4B5FD] border border-[#8B5CF6]/35 transition-colors cursor-pointer"
                  >
                    <ShieldCheck className="w-3.5 h-3.5 text-[#A78BFA]" aria-hidden="true" />
                    Open Admin Hub
                  </button>
                )}

                <button
                  type="button"
                  data-testid="sign-out-button"
                  onClick={() => {
                    setProfileOpen(false);
                    onSignOut();
                  }}
                  className="w-full min-h-[40px] flex items-center justify-center gap-2 px-3.5 py-2 text-xs font-medium rounded-xl bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 border border-rose-500/25 transition-colors"
                >
                  <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
                  Sign out
                </button>
              </div>
            </div>
          )}
          </div>
        </div>
      </div>
    </header>
  );
}
