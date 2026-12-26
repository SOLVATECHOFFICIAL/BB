import React, { useState } from 'react';
import {
  Bell,
  CheckCircle2,
  ChevronRight,
  CreditCard,
  Download,
  Infinity as InfinityIcon,
  Lock,
  LogOut,
  Radio,
  Share,
  ShieldCheck,
  Users,
} from 'lucide-react';
import type { AppTabId } from '../types/whatsapp';
import { useNotificationSupport, usePWAInstall } from '../utils/pwa';
import type { CustomerSubscription } from '../utils/subscription';
import { PageRefChip } from './PageRefChip';
import { VideoGuideChip } from './VideoGuideChip';

interface SettingsHubViewProps {
  userName?: string | null;
  userEmail?: string | null;
  emailVerified?: boolean;
  permanentPhone?: string | null;
  isAdmin: boolean;
  subscription: CustomerSubscription | null;
  unreadNotificationCount: number;
  onNavigateTab: (tab: AppTabId) => void;
  onOpenInstallPrompt: () => void;
  onOpenAdminLicenses?: () => void;
  onSignOut: () => void;
  authFetch?: (input: string, init?: RequestInit) => Promise<Response>;
}

export const SettingsHubView: React.FC<SettingsHubViewProps> = ({
  userName,
  userEmail,
  emailVerified,
  permanentPhone,
  isAdmin,
  subscription,
  unreadNotificationCount,
  onNavigateTab,
  onOpenInstallPrompt,
  onOpenAdminLicenses,
  onSignOut,
}) => {
  const { isInstalled, installAcceptedPending, canInstallPrompt, isIOS, isAndroid, install } =
    usePWAInstall();
  const { permission, needsIOSInstallFirst } = useNotificationSupport();
  const [installNotice, setInstallNotice] = useState<string | null>(null);

  const planSummary = isAdmin
    ? '∞ Admin Unlimited'
    : subscription?.isLifetime
    ? '∞ Lifetime'
    : subscription?.status === 'active'
    ? subscription.planName || 'Active Plan'
    : subscription?.status === 'trial_active'
    ? '30-Minute Free Trial'
    : subscription?.status === 'expired' || subscription?.status === 'trial_expired'
    ? 'Expired'
    : 'No active plan';

  const handleInstallClick = async () => {
    setInstallNotice(null);
    if (isInstalled) return;
    if (canInstallPrompt) {
      const outcome = await install();
      if (outcome === 'accepted') {
        setInstallNotice('Install prompt accepted. Waiting for your device to finish installing PHANTOM.');
      } else if (outcome === 'dismissed') {
        setInstallNotice('Install prompt dismissed. You can install PHANTOM anytime.');
      } else {
        onOpenInstallPrompt();
      }
      return;
    }
    if (isIOS) {
      setInstallNotice(
        'On iPhone or iPad, tap Share in Safari, then choose Add to Home Screen.'
      );
      onOpenInstallPrompt();
      return;
    }
    onOpenInstallPrompt();
  };

  return (
    <div className="max-w-[1120px] w-full min-w-0 mx-auto py-1 sm:py-2 space-y-6 phantom-view-enter">
      <div className="sticky top-[var(--phantom-sticky-top,56px)] lg:top-[var(--phantom-sticky-top-lg,64px)] z-20 w-full max-w-full min-w-0 pt-2 pb-2 bg-[#09090F]/95 backdrop-blur-md border-b border-white/[0.06] flex items-start justify-between gap-2.5">
        <div className="min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <h2 className="text-[22px] sm:text-[24px] font-semibold tracking-tight text-zinc-100">
              Account
            </h2>
            <PageRefChip tab="settings" refTag="settings_page" label="Link" className="!min-h-[26px] !py-0.5 !px-2 !text-[10px]" />
            <VideoGuideChip placement="settings" />
          </div>
          <p className="text-[12.5px] sm:text-[13px] text-zinc-400 mt-0.5">
            {isAdmin
              ? 'Open the Admin Hub, manage alerts, check channels, or install PHANTOM.'
              : 'Manage your plan, payments, alerts, channel check, and app install.'}
          </p>
        </div>
      </div>

      {/* Primary Action Card: My Plan & Payments (Customers) or Admin Hub (Admins) */}
      <section className={`grid grid-cols-1 ${isAdmin ? 'sm:grid-cols-2' : ''} gap-3.5`}>
        {isAdmin ? (
          <>
            <button
              type="button"
              data-testid="account-admin-hub-card"
              onClick={() => onNavigateTab('admin')}
              className="group text-left rounded-2xl border border-[#8B5CF6]/45 bg-gradient-to-br from-[#1B1433] to-[#11111A] hover:border-[#A78BFA]/70 p-5 transition-all flex items-center justify-between gap-4 cursor-pointer shadow-sm hover:shadow-[0_12px_30px_-18px_rgba(139,92,246,0.75)]"
            >
              <div className="flex items-start gap-3.5 min-w-0">
                <div className="w-11 h-11 rounded-xl bg-[#8B5CF6]/20 text-[#C4B5FD] flex items-center justify-center shrink-0">
                  <ShieldCheck className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <p className="text-[15px] font-semibold text-white leading-tight">
                    Open Admin Hub
                  </p>
                  <p className="text-[12.5px] text-zinc-300/85 mt-1 leading-snug">
                    Customers, Live Queue, Orders, Licences, Video Guides, Promo &amp; System Health.
                  </p>
                </div>
              </div>
              <ChevronRight className="w-5 h-5 text-[#C4B5FD] group-hover:translate-x-0.5 shrink-0 transition" />
            </button>

            <button
              type="button"
              onClick={onOpenAdminLicenses || (() => onNavigateTab('admin'))}
              className="group text-left rounded-2xl border border-zinc-800 bg-[#11111A] hover:bg-[#19142B] hover:border-[#8B5CF6]/55 p-5 transition-all flex items-center justify-between gap-4 cursor-pointer"
            >
              <div className="flex items-start gap-3.5 min-w-0">
                <div className="w-11 h-11 rounded-xl bg-emerald-500/15 text-emerald-300 flex items-center justify-center shrink-0">
                  <InfinityIcon className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <p className="text-[15px] font-semibold text-zinc-100 leading-tight group-hover:text-white">
                    Generate Licence Codes
                  </p>
                  <p className="text-[12.5px] text-zinc-400 mt-1 leading-snug">
                    Admin Unlimited — create timed or lifetime codes fast.
                  </p>
                </div>
              </div>
              <ChevronRight className="w-5 h-5 text-zinc-500 group-hover:text-[#C4B5FD] group-hover:translate-x-0.5 shrink-0 transition" />
            </button>
          </>
        ) : (
          <button
            type="button"
            data-testid="account-plan-card"
            onClick={() => onNavigateTab('subscription')}
            className="group text-left rounded-2xl border border-[#8B5CF6]/45 bg-gradient-to-br from-[#1B1433] to-[#11111A] hover:border-[#A78BFA]/70 p-5 transition-all flex items-center justify-between gap-4 cursor-pointer shadow-sm hover:shadow-[0_12px_30px_-18px_rgba(139,92,246,0.75)]"
          >
            <div className="flex items-start gap-3.5 min-w-0">
              <div className="w-11 h-11 rounded-xl bg-[#8B5CF6]/20 text-[#C4B5FD] flex items-center justify-center shrink-0">
                <CreditCard className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <p className="text-[16px] font-semibold text-white leading-tight">
                  My Plan &amp; Payments
                </p>
                <p className="text-[13px] text-[#C4B5FD] font-medium mt-1">
                  {planSummary}
                </p>
                <p className="text-[12px] text-zinc-400 mt-0.5 leading-snug">
                  Buy or renew a plan, track pending transfers, or redeem a licence code.
                </p>
              </div>
            </div>
            <ChevronRight className="w-5 h-5 text-[#C4B5FD] group-hover:translate-x-0.5 shrink-0 transition" />
          </button>
        )}
      </section>

      {/* Account Summary */}
      <section className="rounded-2xl border border-zinc-800 bg-[#11111A] p-4 sm:p-5">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="min-w-0">
            <p className="text-[11px] text-zinc-500">Account</p>
            <p className="text-[14px] font-semibold text-zinc-100 truncate mt-0.5">
              {userName || 'PHANTOM User'}
            </p>
            <p className="text-[12px] text-zinc-400 truncate">{userEmail || '—'}</p>
          </div>

          <div className="min-w-0">
            <p className="text-[11px] text-zinc-500 inline-flex items-center gap-1">
              <Lock className="w-3 h-3" />
              Permanent Phone
            </p>
            <p className="text-[14px] font-mono text-zinc-100 truncate mt-0.5">
              {permanentPhone || 'Not set'}
            </p>
            <p className="text-[11px] text-zinc-500">Read-only identity</p>
          </div>

          <div className="min-w-0">
            <p className="text-[11px] text-zinc-500">Status</p>
            <p className="text-[14px] font-medium text-zinc-100 inline-flex items-center gap-1.5 mt-0.5">
              <ShieldCheck className="w-4 h-4 text-[#A78BFA]" />
              {emailVerified ? 'Verified' : 'Unverified'}
            </p>
            {isAdmin && (
              <p className="text-[11px] text-[#A78BFA]">Administrator</p>
            )}
          </div>

          <div className="min-w-0">
            <p className="text-[11px] text-zinc-500">Licence</p>
            <p className="text-[14px] font-semibold text-[#C4B5FD] truncate mt-0.5">
              {planSummary}
            </p>
            <p className="text-[11px] text-zinc-500">
              {isAdmin ? 'Never expires' : 'Tap My Plan above to manage'}
            </p>
          </div>
        </div>
      </section>

      {/* Utilities & App */}
      <section className="space-y-2.5">
        <h3 className="text-[13px] font-semibold text-zinc-300">App &amp; Utilities</h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          <button
            type="button"
            onClick={() => onNavigateTab('notifications')}
            className="group text-left rounded-xl border border-zinc-800 bg-[#11111A] hover:bg-[#19142B] hover:border-[#8B5CF6]/40 p-4 transition flex items-center gap-3.5 cursor-pointer"
          >
            <div className="w-10 h-10 rounded-lg bg-[#8B5CF6]/15 text-[#A78BFA] flex items-center justify-center shrink-0">
              <Bell className="w-5 h-5" />
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-[14px] font-semibold text-zinc-100 leading-tight">
                Alerts &amp; Sounds
                {unreadNotificationCount > 0 ? ` (${unreadNotificationCount})` : ''}
              </p>
              <p className="text-[12px] text-zinc-400 mt-0.5 truncate">
                {permission === 'granted'
                  ? 'Push alerts on · Manage sounds'
                  : needsIOSInstallFirst
                  ? 'Install app to unlock iPhone alerts'
                  : permission === 'denied'
                  ? 'Blocked in browser settings'
                  : 'Turn on alerts & customize sounds'}
              </p>
            </div>
            <ChevronRight className="w-4 h-4 text-zinc-500 group-hover:text-zinc-100 shrink-0 transition" />
          </button>

          <button
            type="button"
            onClick={() => onNavigateTab('channel_check')}
            className="group text-left rounded-xl border border-zinc-800 bg-[#11111A] hover:bg-[#19142B] hover:border-[#8B5CF6]/40 p-4 transition flex items-center gap-3.5 cursor-pointer"
          >
            <div className="w-10 h-10 rounded-lg bg-[#8B5CF6]/15 text-[#A78BFA] flex items-center justify-center shrink-0">
              <Radio className="w-5 h-5" />
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-[14px] font-semibold text-zinc-100 leading-tight">
                Channel Check
              </p>
              <p className="text-[12px] text-zinc-400 mt-0.5 truncate">
                Inspect WhatsApp channel info, creator &amp; admins
              </p>
            </div>
            <ChevronRight className="w-4 h-4 text-zinc-500 group-hover:text-zinc-100 shrink-0 transition" />
          </button>

          <button
            type="button"
            data-testid="settings-open-affiliate"
            onClick={() => onNavigateTab('affiliate')}
            className="group text-left rounded-xl border border-zinc-800 bg-[#11111A] hover:bg-[#19142B] hover:border-[#8B5CF6]/40 p-4 transition flex items-center gap-3.5 cursor-pointer"
          >
            <div className="w-10 h-10 rounded-lg bg-[#8B5CF6]/15 text-[#A78BFA] flex items-center justify-center shrink-0">
              <Users className="w-5 h-5" />
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-[14px] font-semibold text-zinc-100 leading-tight">
                Affiliate Program
              </p>
              <p className="text-[12px] text-zinc-400 mt-0.5 truncate">
                Share referrals, track commissions &amp; withdraw
              </p>
            </div>
            <ChevronRight className="w-4 h-4 text-zinc-500 group-hover:text-zinc-100 shrink-0 transition" />
          </button>

          <button
            type="button"
            onClick={() => void handleInstallClick()}
            disabled={isInstalled}
            className={`group text-left rounded-xl border border-zinc-800 bg-[#11111A] p-4 transition flex items-center gap-3.5 ${
              isInstalled
                ? 'border-[#8B5CF6]/40 bg-[#19142B]/70 cursor-default'
                : 'hover:bg-[#19142B] hover:border-[#8B5CF6]/40 cursor-pointer'
            }`}
          >
            <div
              className={`w-10 h-10 rounded-lg flex items-center justify-center shrink-0 ${
                isInstalled
                  ? 'bg-[#8B5CF6]/20 text-[#A78BFA]'
                  : 'bg-zinc-800 text-zinc-100'
              }`}
            >
              {isInstalled ? (
                <CheckCircle2 className="w-5 h-5" />
              ) : isIOS && !canInstallPrompt ? (
                <Share className="w-5 h-5" />
              ) : (
                <Download className="w-5 h-5" />
              )}
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-[14px] font-semibold text-zinc-100 leading-tight">
                {isInstalled
                  ? 'App Installed'
                  : installAcceptedPending
                  ? 'Installing...'
                  : 'Install PHANTOM'}
              </p>
              <p className="text-[12px] text-zinc-400 mt-0.5 truncate">
                {isInstalled
                  ? 'Running in standalone app mode'
                  : installAcceptedPending
                  ? 'Waiting for browser installation confirmation'
                  : canInstallPrompt
                  ? 'Ready to install on this device'
                  : isIOS
                  ? 'Tap Share → Add to Home Screen (Safari recommended)'
                  : isAndroid
                  ? 'Install for faster launch and alerts'
                  : 'Install as desktop or mobile app'}
              </p>
            </div>
            {!isInstalled && (
              <ChevronRight className="w-4 h-4 text-zinc-500 group-hover:text-zinc-100 shrink-0 transition" />
            )}
          </button>
        </div>

        {installNotice && (
          <p className="text-[12px] text-[#C4B5FD] px-1">{installNotice}</p>
        )}
      </section>

      {/* Sign Out */}
      <section className="pt-3 border-t border-zinc-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <p className="text-[12px] text-zinc-400">
          Signing out closes only this browser session. A connected WhatsApp bot keeps running.
        </p>
        <button
          type="button"
          onClick={onSignOut}
          className="inline-flex items-center justify-center gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 text-[13px] font-medium px-4 py-2 transition cursor-pointer shrink-0"
        >
          <LogOut className="w-4 h-4" />
          Sign out
        </button>
      </section>
    </div>
  );
};
