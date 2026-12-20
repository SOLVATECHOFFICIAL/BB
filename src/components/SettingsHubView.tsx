import React from 'react';
import {
  Bell,
  Bot,
  ChevronRight,
  CreditCard,
  Download,
  Eye,
  Infinity as InfinityIcon,
  Lock,
  LogOut,
  Shield,
  ShieldCheck,
  Sliders,
} from 'lucide-react';
import type { AppTabId } from '../types/whatsapp';
import { useNotificationSupport, usePWAInstall } from '../utils/pwa';
import type { CustomerSubscription } from '../utils/subscription';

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
  const { isInstalled, canInstallPrompt, isIOS, isAndroid, install } = usePWAInstall();
  const { permission, needsIOSInstallFirst } = useNotificationSupport();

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
      title: 'Automation',
      subtitle: 'Auto-react, status view/like, and auto-reply rules',
      icon: <Bot className="w-5 h-5" />,
      accent: 'text-[#25d366] bg-[#00a884]/15',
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
          accent: 'text-[#25d366] bg-[#00a884]/15',
          onClick: onOpenAdminLicenses || (() => onNavigateTab('admin')),
        }
      : {
          id: 'subscription',
          title: 'Subscription & Plans',
          subtitle: planSummary,
          icon: <CreditCard className="w-5 h-5" />,
          accent: 'text-emerald-400 bg-emerald-500/15',
        },
  ];

  if (isAdmin) {
    tools.push({
      id: 'admin',
      title: 'Admin Console',
      subtitle: 'Payments, users, broadcasts, and plans',
      icon: <Sliders className="w-5 h-5" />,
      accent: 'text-[#25d366] bg-[#00a884]/15',
    });
  }

  const handleInstallClick = async () => {
    if (canInstallPrompt) {
      await install();
      return;
    }
    onOpenInstallPrompt();
  };

  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 py-5 sm:py-6 space-y-6">
      <div>
        <h2 className="text-[20px] sm:text-[22px] font-semibold tracking-tight text-[#e9edef]">
          Settings
        </h2>
        <p className="text-[13px] text-[#8696a0] mt-0.5">
          Your account, bot tools, app install, and notification controls in one place.
        </p>
      </div>

      {/* Account Summary */}
      <section className="rounded-xl border border-[#222d34] bg-[#0e1513] p-4 sm:p-5">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="min-w-0">
            <p className="text-[11px] text-[#667781]">Account</p>
            <p className="text-[14px] font-semibold text-[#e9edef] truncate mt-0.5">
              {userName || 'PHANTOM User'}
            </p>
            <p className="text-[12px] text-[#8696a0] truncate">{userEmail || '—'}</p>
          </div>

          <div className="min-w-0">
            <p className="text-[11px] text-[#667781] inline-flex items-center gap-1">
              <Lock className="w-3 h-3" />
              Permanent Phone
            </p>
            <p className="text-[14px] font-mono text-[#e9edef] truncate mt-0.5">
              {permanentPhone || 'Not set'}
            </p>
            <p className="text-[11px] text-[#667781]">Read-only identity</p>
          </div>

          <div className="min-w-0">
            <p className="text-[11px] text-[#667781]">Status</p>
            <p className="text-[14px] font-medium text-[#e9edef] inline-flex items-center gap-1.5 mt-0.5">
              <ShieldCheck className="w-4 h-4 text-[#00a884]" />
              {emailVerified ? 'Verified' : 'Unverified'}
            </p>
            {isAdmin && (
              <p className="text-[11px] text-[#25d366]">Administrator</p>
            )}
          </div>

          <div className="min-w-0">
            <p className="text-[11px] text-[#667781]">Licence</p>
            <p className="text-[14px] font-semibold text-[#25d366] truncate mt-0.5">
              {planSummary}
            </p>
            <p className="text-[11px] text-[#667781]">
              {isAdmin ? 'Never expires' : 'Tap Subscription to manage'}
            </p>
          </div>
        </div>
      </section>

      {/* Secondary Tools Grid */}
      <section className="space-y-2.5">
        <h3 className="text-[13px] font-semibold text-[#aebac1]">Tools & Controls</h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {tools.map((tool) => (
            <button
              key={tool.title}
              type="button"
              onClick={tool.onClick || (() => onNavigateTab(tool.id))}
              className="group text-left rounded-xl border border-[#222d34] bg-[#0e1513] hover:bg-[#131e1a] hover:border-[#2d3d35] p-4 transition flex items-center gap-3.5 cursor-pointer"
            >
              <div
                className={`w-10 h-10 rounded-lg flex items-center justify-center shrink-0 ${tool.accent}`}
              >
                {tool.icon}
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-[14px] font-semibold text-[#e9edef] leading-tight">
                  {tool.title}
                </p>
                <p className="text-[12px] text-[#8696a0] mt-0.5 leading-snug truncate">
                  {tool.subtitle}
                </p>
              </div>
              <ChevronRight className="w-4 h-4 text-[#667781] group-hover:text-[#e9edef] shrink-0 transition" />
            </button>
          ))}
        </div>
      </section>

      {/* App & Alerts */}
      <section className="space-y-2.5">
        <h3 className="text-[13px] font-semibold text-[#aebac1]">App & Alerts</h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <button
            type="button"
            onClick={() => onNavigateTab('notifications')}
            className="group text-left rounded-xl border border-[#222d34] bg-[#0e1513] hover:bg-[#131e1a] hover:border-[#2d3d35] p-4 transition flex items-center gap-3.5 cursor-pointer"
          >
            <div className="w-10 h-10 rounded-lg bg-[#00a884]/15 text-[#25d366] flex items-center justify-center shrink-0">
              <Bell className="w-5 h-5" />
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-[14px] font-semibold text-[#e9edef] leading-tight">
                Notifications
                {unreadNotificationCount > 0 ? ` (${unreadNotificationCount})` : ''}
              </p>
              <p className="text-[12px] text-[#8696a0] mt-0.5 truncate">
                {permission === 'granted'
                  ? 'Device alerts enabled'
                  : needsIOSInstallFirst
                  ? 'Install app to unlock iPhone alerts'
                  : permission === 'denied'
                  ? 'Blocked in browser settings'
                  : 'Tap to allow device alerts'}
              </p>
            </div>
            <ChevronRight className="w-4 h-4 text-[#667781] group-hover:text-[#e9edef] shrink-0 transition" />
          </button>

          <button
            type="button"
            onClick={handleInstallClick}
            disabled={isInstalled}
            className={`group text-left rounded-xl border border-[#222d34] bg-[#0e1513] p-4 transition flex items-center gap-3.5 ${
              isInstalled
                ? 'opacity-75 cursor-default'
                : 'hover:bg-[#131e1a] hover:border-[#2d3d35] cursor-pointer'
            }`}
          >
            <div className="w-10 h-10 rounded-lg bg-[#1a262c] text-[#e9edef] flex items-center justify-center shrink-0">
              <Download className="w-5 h-5" />
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-[14px] font-semibold text-[#e9edef] leading-tight">
                {isInstalled ? 'App Installed' : 'Install PHANTOM App'}
              </p>
              <p className="text-[12px] text-[#8696a0] mt-0.5 truncate">
                {isInstalled
                  ? 'Running in standalone app mode'
                  : isIOS
                  ? 'Add to Home Screen via Safari Share'
                  : isAndroid
                  ? 'Install for faster launch and alerts'
                  : 'Install as desktop or mobile app'}
              </p>
            </div>
            {!isInstalled && (
              <ChevronRight className="w-4 h-4 text-[#667781] group-hover:text-[#e9edef] shrink-0 transition" />
            )}
          </button>
        </div>
      </section>

      {/* Sign Out */}
      <section className="pt-2 border-t border-[#1f2c33] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <p className="text-[12px] text-[#8696a0]">
          Signing out closes only this browser session. A connected WhatsApp bot keeps running.
        </p>
        <button
          type="button"
          onClick={onSignOut}
          className="inline-flex items-center justify-center gap-2 rounded-lg border border-red-500/30 bg-red-500/10 hover:bg-red-500/20 text-red-300 text-[13px] font-medium px-4 py-2 transition cursor-pointer shrink-0"
        >
          <LogOut className="w-4 h-4" />
          Sign out
        </button>
      </section>
    </div>
  );
};
