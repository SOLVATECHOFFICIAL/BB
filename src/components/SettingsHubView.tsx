import React, { useState } from 'react';
import {
  Activity,
  Bell,
  Bot,
  CheckCircle2,
  ChevronRight,
  CreditCard,
  Download,
  Eye,
  Infinity as InfinityIcon,
  Lock,
  LogOut,
  MessageSquareReply,
  Radio,
  Share,
  Shield,
  ShieldCheck,
  Sliders,
} from 'lucide-react';
import type { AppTabId } from '../types/whatsapp';
import { useNotificationSupport, usePWAInstall } from '../utils/pwa';
import type { CustomerSubscription } from '../utils/subscription';
import { PageRefChip } from './PageRefChip';
import { ConnectingTabView } from './ConnectingTabView';
import { SwapToMongoCard } from './SwapToMongoCard';
import { SoundSettingsSection } from './SoundSettingsSection';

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
  authFetch,
}) => {
  const { isInstalled, installAcceptedPending, canInstallPrompt, isIOS, isAndroid, install } =
    usePWAInstall();
  const { permission, needsIOSInstallFirst } = useNotificationSupport();
  const [installNotice, setInstallNotice] = useState<string | null>(null);
  const [settingsSubTab, setSettingsSubTab] = useState<'settings' | 'connecting'>('settings');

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

  const tools: Array<{
    id: AppTabId;
    title: string;
    subtitle: string;
    icon: React.ReactNode;
    accent: string;
    onClick?: () => void;
  }> = [
    {
      id: 'automation',
      title: 'Controls',
      subtitle: 'All universal switches, status, channels, groups & anti-protections',
      icon: <Bot className="w-5 h-5" />,
      accent: 'text-[#A78BFA] bg-[#8B5CF6]/15',
    },
    {
      id: 'autoreply',
      title: 'Auto-Reply',
      subtitle: 'Custom auto-reply rules, matching modes & tester',
      icon: <MessageSquareReply className="w-5 h-5" />,
      accent: 'text-emerald-400 bg-emerald-500/15',
    },
    {
      id: 'security',
      title: 'Security & Moderation',
      subtitle: 'Anti-delete, anti-edit, and group protection',
      icon: <Shield className="w-5 h-5" />,
      accent: 'text-sky-400 bg-sky-500/15',
    },
    {
      id: 'vault',
      title: 'View-Once Vault',
      subtitle: 'Captured view-once images and videos',
      icon: <Eye className="w-5 h-5" />,
      accent: 'text-amber-400 bg-amber-500/15',
    },
    isAdmin
      ? {
          id: 'admin',
          title: 'Generate Licence Codes',
          subtitle: 'Admin Unlimited — generate timed or ∞ codes',
          icon: <InfinityIcon className="w-5 h-5" />,
          accent: 'text-[#A78BFA] bg-[#8B5CF6]/15',
          onClick: onOpenAdminLicenses || (() => onNavigateTab('admin')),
        }
      : {
          id: 'subscription',
          title: 'Subscription & Plans',
          subtitle: planSummary,
          icon: <CreditCard className="w-5 h-5" />,
          accent: 'text-[#A78BFA] bg-[#8B5CF6]/15',
        },
  ];

  if (isAdmin) {
    tools.push({
      id: 'admin',
      title: 'Admin Console',
      subtitle: 'Payments, users, broadcasts, and plans',
      icon: <Sliders className="w-5 h-5" />,
      accent: 'text-[#A78BFA] bg-[#8B5CF6]/15',
    });
  }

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
    <div className="max-w-[1520px] w-full min-w-0 mx-auto py-1 sm:py-2 space-y-6">
      <div className="sticky top-[var(--phantom-sticky-top,56px)] lg:top-[var(--phantom-sticky-top-lg,64px)] z-20 w-full max-w-full min-w-0 pt-2 pb-2 bg-[#09090F]/95 backdrop-blur-md border-b border-white/[0.06] flex items-start justify-between gap-2.5">
        <div className="min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <h2 className="text-[22px] sm:text-[24px] font-semibold tracking-tight text-zinc-100">
              Settings &amp; Bot Tools
            </h2>
            <PageRefChip tab="settings" refTag="settings_page" label="Link" className="!min-h-[26px] !py-0.5 !px-2 !text-[10px]" />
          </div>
          <p className="text-[12.5px] sm:text-[13px] text-zinc-400 mt-0.5">
            {isAdmin && settingsSubTab === 'connecting'
              ? 'Live sequential reconnection progress for all registered users.'
              : 'Open your 4 main bot tools quickly, then manage your account, install, and alerts below.'}
          </p>
        </div>
      </div>

      {/* Admin-only top switcher: Connecting tab right at the top of Settings */}
      {isAdmin && authFetch && (
        <div className="inline-flex items-center gap-1 rounded-xl border border-zinc-800 bg-[#11111A] p-1">
          <button
            type="button"
            onClick={() => setSettingsSubTab('settings')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-[13px] font-medium transition cursor-pointer ${
              settingsSubTab === 'settings'
                ? 'bg-[#8B5CF6]/20 text-white border border-[#8B5CF6]/40'
                : 'text-zinc-400 hover:text-zinc-200 border border-transparent'
            }`}
          >
            <Sliders className="w-3.5 h-3.5" />
            Settings
          </button>
          <button
            type="button"
            onClick={() => setSettingsSubTab('connecting')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-[13px] font-medium transition cursor-pointer ${
              settingsSubTab === 'connecting'
                ? 'bg-[#8B5CF6]/20 text-white border border-[#8B5CF6]/40'
                : 'text-zinc-400 hover:text-zinc-200 border border-transparent'
            }`}
          >
            <Activity className="w-3.5 h-3.5" />
            Connecting
          </button>
        </div>
      )}

      {isAdmin && authFetch && settingsSubTab === 'connecting' ? (
        <ConnectingTabView authFetch={authFetch} />
      ) : (
      <>
      {isAdmin && authFetch && <SwapToMongoCard authFetch={authFetch} />}

      {/* Primary Quick-Access 4 Core Tools */}
      <section className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-[13px] font-semibold uppercase tracking-[0.08em] text-[#C4B5FD]">
            Core Bot Tools
          </h3>
          <span className="text-[11px] text-zinc-500">Tap any card to open</span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
          {tools.map((tool) => (
            <button
              key={tool.title}
              type="button"
              onClick={tool.onClick || (() => onNavigateTab(tool.id))}
              className="group text-left rounded-2xl border border-zinc-800 bg-[#11111A] hover:bg-[#19142B] hover:border-[#8B5CF6]/55 p-4 sm:p-5 transition-all flex flex-col justify-between gap-4 cursor-pointer hover:-translate-y-0.5 shadow-sm hover:shadow-[0_12px_30px_-18px_rgba(139,92,246,0.75)]"
            >
              <div className="flex items-start justify-between gap-3">
                <div
                  className={`w-11 h-11 rounded-xl flex items-center justify-center shrink-0 ${tool.accent}`}
                >
                  {tool.icon}
                </div>
                <ChevronRight className="w-4 h-4 text-zinc-500 group-hover:text-[#C4B5FD] group-hover:translate-x-0.5 shrink-0 transition" />
              </div>
              <div className="min-w-0">
                <p className="text-[15px] font-semibold text-zinc-100 leading-tight group-hover:text-white">
                  {tool.title}
                </p>
                <p className="text-[12.5px] text-zinc-400 mt-1 leading-snug">
                  {tool.subtitle}
                </p>
              </div>
            </button>
          ))}
        </div>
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
              {isAdmin ? 'Never expires' : 'Tap Subscription to manage'}
            </p>
          </div>
        </div>
      </section>

      {/* App & Alerts */}
      <section className="space-y-2.5">
        <h3 className="text-[13px] font-semibold text-zinc-300">App & Alerts</h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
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
            onClick={() => onNavigateTab('notifications')}
            className="group text-left rounded-xl border border-zinc-800 bg-[#11111A] hover:bg-[#19142B] hover:border-[#8B5CF6]/40 p-4 transition flex items-center gap-3.5 cursor-pointer"
          >
            <div className="w-10 h-10 rounded-lg bg-[#8B5CF6]/15 text-[#A78BFA] flex items-center justify-center shrink-0">
              <Bell className="w-5 h-5" />
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-[14px] font-semibold text-zinc-100 leading-tight">
                Notifications
                {unreadNotificationCount > 0 ? ` (${unreadNotificationCount})` : ''}
              </p>
              <p className="text-[12px] text-zinc-400 mt-0.5 truncate">
                {permission === 'granted'
                  ? 'Push permission granted'
                  : needsIOSInstallFirst
                  ? 'Install app to unlock iPhone alerts'
                  : permission === 'denied'
                  ? 'Blocked in browser settings'
                  : 'Tap Enable Notifications'}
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
                  ? 'Installed'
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

      {/* Sounds & Alerts */}
      <SoundSettingsSection isAdmin={isAdmin} />

      {/* Sign Out */}
      <section className="pt-2 border-t border-zinc-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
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
      </>
      )}
    </div>
  );
};
