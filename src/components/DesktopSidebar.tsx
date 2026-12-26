import {
  Bell,
  Bot,
  CreditCard,
  FolderLock,
  Headset,
  Home,
  PlaySquare,
  Shield,
  ShieldCheck,
  UserRound,
  Users,
} from 'lucide-react';
import { type AppTabId } from '../types/whatsapp';
import { PhantomLogo } from './PhantomBrand';

export interface NavItemConfig {
  id: AppTabId;
  label: string;
  shortLabel: string;
  description: string;
  icon: typeof Users;
}

/** 5 primary navigation tabs: Home, Bot, Groups, Guides, Account. */
export const PHANTOM_PRIMARY_TABS: NavItemConfig[] = [
  {
    id: 'pair',
    label: 'Home',
    shortLabel: 'Home',
    description: 'Link and reconnect WhatsApp',
    icon: Home,
  },
  {
    id: 'automation',
    label: 'Bot',
    shortLabel: 'Bot',
    description: 'Status, Auto-Reply, Security, Vault & Logs',
    icon: Bot,
  },
  {
    id: 'groups',
    label: 'Groups',
    shortLabel: 'Groups',
    description: 'Per-group mini controls & details',
    icon: Users,
  },
  {
    id: 'guides',
    label: 'Guides',
    shortLabel: 'Guides',
    description: 'Watch and rewatch step-by-step videos',
    icon: PlaySquare,
  },
  {
    id: 'settings',
    label: 'Account',
    shortLabel: 'Account',
    description: 'Plan, Channel Check, Alerts & Install',
    icon: UserRound,
  },
];

/** Sub-routes grouped under Bot and Account (kept for title/icon lookups). */
export const PHANTOM_SECONDARY_TOOLS: NavItemConfig[] = [
  {
    id: 'security',
    label: 'Security',
    shortLabel: 'Security',
    description: 'Anti-link, spam, delete & edit',
    icon: Shield,
  },
  {
    id: 'vault',
    label: 'Vault',
    shortLabel: 'Vault',
    description: 'View-Once media & event log',
    icon: FolderLock,
  },
  {
    id: 'subscription',
    label: 'My Plan',
    shortLabel: 'Plan',
    description: 'Plan status, payments & licence',
    icon: CreditCard,
  },
];

export const PHANTOM_NAV_ITEMS: NavItemConfig[] = [
  ...PHANTOM_PRIMARY_TABS,
  ...PHANTOM_SECONDARY_TOOLS,
];

export const BOT_HUB_TABS = new Set<AppTabId>([
  'automation',
  'autoreply',
  'broadcast',
  'users',
  'security',
  'vault',
]);

export const ACCOUNT_HUB_TABS = new Set<AppTabId>([
  'settings',
  'subscription',
  'affiliate',
  'channel_check',
  'dashboard',
]);

interface DesktopSidebarProps {
  activeTab: AppTabId;
  onChangeTab: (tab: AppTabId) => void;
  connected: boolean;
  groupsCount: number;
  vaultCount: number;
  pendingCount: number;
  unreadNotificationCount?: number;
  isAdmin?: boolean;
  hasPublishedGuides?: boolean;
  companyAttentionCount?: number;
}

export function DesktopSidebar({
  activeTab,
  onChangeTab,
  connected,
  groupsCount,
  vaultCount,
  pendingCount,
  unreadNotificationCount = 0,
  isAdmin = false,
  companyAttentionCount = 0,
}: DesktopSidebarProps) {
  const getCounter = (id: AppTabId): string | null => {
    if (id === 'groups' && groupsCount > 0) return String(groupsCount);
    if (id === 'automation' && pendingCount + vaultCount > 0) {
      return String(pendingCount + vaultCount);
    }
    return null;
  };

  const isNavItemActive = (id: AppTabId): boolean => {
    if (id === 'automation') return BOT_HUB_TABS.has(activeTab);
    if (id === 'settings') return ACCOUNT_HUB_TABS.has(activeTab);
    return activeTab === id;
  };

  const isAdminHubActive = activeTab === 'admin' || activeTab === 'company';

  return (
    <aside
      aria-label="PHANTOM sidebar navigation"
      className="hidden lg:flex lg:flex-col lg:w-[248px] lg:shrink-0 lg:sticky lg:top-0 lg:h-screen bg-[#0D0D14] border-r border-zinc-800/80 z-30"
    >
      {/* Brand Lockup */}
      <div className="h-16 px-5 flex items-center gap-3 border-b border-zinc-800/80">
        <button
          type="button"
          onClick={() => onChangeTab('pair')}
          className="flex items-center gap-3 min-w-0 text-left group rounded-lg"
        >
          <PhantomLogo size="md" />
          <div className="min-w-0 leading-tight">
            <span className="block text-[15px] font-bold tracking-[0.08em] text-white group-hover:text-[#A78BFA] transition-colors">
              PHANTOM
            </span>
            <span className="block text-[11px] font-mono text-[#A78BFA] mt-0.5 truncate">
              by PSYCHO
            </span>
          </div>
        </button>
      </div>

      {/* 5 Always-Visible Primary Tabs */}
      <nav className="flex-1 overflow-y-auto terminal-scroll px-3 py-4 space-y-5">
        <div className="space-y-1">
          {PHANTOM_PRIMARY_TABS.map((item) => {
            const Icon = item.icon;
            const isActive = isNavItemActive(item.id);
            const counter = getCounter(item.id);
            return (
              <button
                key={item.id}
                type="button"
                data-testid={`sidebar-tab-${item.id}`}
                aria-current={isActive ? 'page' : undefined}
                onClick={() => onChangeTab(item.id)}
                className={`relative w-full min-h-[44px] py-2 text-[13.5px] flex items-center justify-between gap-2.5 px-3 rounded-xl font-medium transition-all cursor-pointer ${
                  isActive
                    ? 'bg-gradient-to-r from-[#8B5CF6]/22 to-[#8B5CF6]/10 text-white border border-[#8B5CF6]/45 shadow-[0_0_24px_-12px_rgba(139,92,246,0.75)]'
                    : 'text-zinc-200 hover:text-white hover:bg-[#181826] border border-transparent hover:border-zinc-700/60'
                }`}
              >
                {isActive && (
                  <span
                    aria-hidden="true"
                    className="absolute left-0 top-2.5 bottom-2.5 w-[3px] rounded-full bg-[#A78BFA] shadow-[0_0_10px_rgba(167,139,250,0.85)]"
                  />
                )}
                <span className="flex items-center gap-3 min-w-0">
                  <Icon
                    className={`w-4 h-4 shrink-0 transition-colors ${
                      isActive ? 'text-[#A78BFA]' : 'text-zinc-400'
                    }`}
                    aria-hidden="true"
                  />
                  <span className="truncate whitespace-nowrap">{item.label}</span>
                </span>

                <span className="flex items-center gap-1.5 shrink-0">
                  {item.id === 'pair' && (
                    <span
                      aria-label={connected ? 'Connected' : 'Disconnected'}
                      className={`w-2 h-2 rounded-full ${
                        connected
                          ? 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.7)]'
                          : 'bg-zinc-500'
                      }`}
                    />
                  )}
                  {counter && (
                    <span
                      className={`px-1.5 py-0.5 rounded-md font-mono text-[10px] font-semibold tabular-nums ${
                        isActive
                          ? 'bg-[#8B5CF6]/25 text-[#E9D5FF]'
                          : 'bg-zinc-800/90 text-zinc-300'
                      }`}
                    >
                      {counter}
                    </span>
                  )}
                </span>
              </button>
            );
          })}
        </div>

        {/* Quick Alerts Shortcut */}
        <div className="pt-3 border-t border-zinc-800/80 space-y-1">
          <p className="px-3 pb-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-zinc-500">
            Shortcuts
          </p>
          <button
            type="button"
            data-testid="sidebar-tab-notifications"
            aria-current={activeTab === 'notifications' ? 'page' : undefined}
            onClick={() => onChangeTab('notifications')}
            className={`relative w-full min-h-[42px] py-2 text-[13px] flex items-center justify-between gap-2.5 px-3 rounded-xl font-medium transition-all cursor-pointer ${
              activeTab === 'notifications'
                ? 'bg-[#8B5CF6]/18 text-white border border-[#8B5CF6]/45'
                : 'text-zinc-300 hover:text-white hover:bg-[#181826] border border-transparent hover:border-zinc-700/60'
            }`}
          >
            <span className="flex items-center gap-3 min-w-0">
              <Bell
                className={`w-4 h-4 shrink-0 ${
                  activeTab === 'notifications' ? 'text-[#A78BFA]' : 'text-zinc-400'
                }`}
                aria-hidden="true"
              />
              <span className="truncate whitespace-nowrap">Alerts &amp; Sounds</span>
            </span>
            {unreadNotificationCount > 0 && (
              <span className="px-1.5 py-0.5 rounded-full bg-[#8B5CF6] text-white font-mono text-[10px] font-bold leading-none tabular-nums shadow-[0_0_12px_rgba(139,92,246,0.5)]">
                {unreadNotificationCount > 99 ? '99+' : unreadNotificationCount}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => window.dispatchEvent(new CustomEvent('phantom:open-ai-chat'))}
            className="w-full min-h-[42px] py-2 text-[13px] flex items-center gap-3 px-3 rounded-xl font-medium text-zinc-300 hover:text-white hover:bg-[#181826] border border-transparent hover:border-zinc-700/60 transition-all cursor-pointer"
          >
            <Headset className="w-4 h-4 shrink-0 text-[#A78BFA]" aria-hidden="true" />
            <span className="truncate whitespace-nowrap">Live Support</span>
          </button>
        </div>

        {/* Single Unified Admin Hub Entry */}
        {isAdmin && (
          <div className="pt-3 border-t border-zinc-800/80 space-y-1.5">
            <p className="px-3 pb-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-zinc-500">
              Admin
            </p>
            <button
              type="button"
              data-testid="sidebar-tab-admin"
              aria-current={isAdminHubActive ? 'page' : undefined}
              onClick={() => onChangeTab('admin')}
              className={`w-full min-h-[44px] flex items-center justify-between gap-2.5 px-3 py-2 rounded-xl text-[13.5px] font-medium transition-all cursor-pointer ${
                isAdminHubActive
                  ? 'bg-gradient-to-r from-[#8B5CF6]/22 to-[#8B5CF6]/10 text-white border border-[#8B5CF6]/45 shadow-[0_0_24px_-12px_rgba(139,92,246,0.75)]'
                  : 'text-zinc-200 hover:text-white hover:bg-[#181826] border border-transparent hover:border-zinc-700/60'
              }`}
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <span className="w-7 h-7 rounded-lg bg-[#8B5CF6]/15 text-[#A78BFA] flex items-center justify-center shrink-0">
                  <ShieldCheck className="w-4 h-4" aria-hidden="true" />
                </span>
                <span className="truncate whitespace-nowrap">Admin Hub</span>
              </span>
              {companyAttentionCount > 0 && (
                <span className="px-1.5 py-0.5 rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/35 font-mono text-[10px] font-bold leading-none tabular-nums">
                  {companyAttentionCount > 99 ? '99+' : companyAttentionCount}
                </span>
              )}
            </button>
          </div>
        )}
      </nav>

      {/* Live Bot Status Footer */}
      <div className="shrink-0 p-3 border-t border-zinc-800/80 bg-[#0A0A11]">
        <button
          type="button"
          onClick={() => onChangeTab('pair')}
          className="w-full rounded-xl bg-[#13131F] hover:bg-[#19192A] border border-zinc-800/90 px-3 py-2.5 flex items-center gap-2.5 transition-colors cursor-pointer text-left"
        >
          <span
            className={`w-2.5 h-2.5 rounded-full shrink-0 ${
              connected
                ? 'bg-emerald-400 shadow-[0_0_10px_rgba(52,211,153,0.8)]'
                : 'bg-zinc-500'
            }`}
            aria-hidden="true"
          />
          <span className="min-w-0 flex-1 leading-tight">
            <span className="block text-[12px] font-semibold text-zinc-100 truncate">
              {connected ? 'WhatsApp Connected' : 'WhatsApp Offline'}
            </span>
            <span className="block text-[10px] text-zinc-400 truncate mt-0.5">
              {connected ? 'Real-time live sync on' : 'Tap to pair or reconnect'}
            </span>
          </span>
        </button>
      </div>
    </aside>
  );
}
