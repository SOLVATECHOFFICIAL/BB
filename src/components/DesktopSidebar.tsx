import {
  Bell,
  Building2,
  CreditCard,
  FolderLock,
  Link2,
  MessageSquareReply,
  PlaySquare,
  Settings,
  Shield,
  ShieldCheck,
  SlidersHorizontal,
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

/** 6 primary navigation tabs: Pair, Groups, Alerts, Controls, Auto-Reply, Settings. */
export const PHANTOM_PRIMARY_TABS: NavItemConfig[] = [
  {
    id: 'pair',
    label: 'Pair',
    shortLabel: 'Pair',
    description: 'Link and reconnect WhatsApp',
    icon: Link2,
  },
  {
    id: 'groups',
    label: 'Groups',
    shortLabel: 'Groups',
    description: 'Per-group mini controls & details',
    icon: Users,
  },
  {
    id: 'notifications',
    label: 'Notifications',
    shortLabel: 'Alerts',
    description: 'Updates, device alerts & broadcasts',
    icon: Bell,
  },
  {
    id: 'automation',
    label: 'Controls',
    shortLabel: 'Controls',
    description: 'All universal switches & bot controls',
    icon: SlidersHorizontal,
  },
  {
    id: 'autoreply',
    label: 'Auto-Reply',
    shortLabel: 'Reply',
    description: 'Keyword rules, matching & reply logs',
    icon: MessageSquareReply,
  },
  {
    id: 'settings',
    label: 'Settings',
    shortLabel: 'Settings',
    description: 'Account, tools & app preferences',
    icon: Settings,
  },
];

/** Secondary tools accessed via Settings on mobile or quiet desktop sidebar list. */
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
    label: 'Subscription',
    shortLabel: 'Plan',
    description: 'Plan status, payments & licence',
    icon: CreditCard,
  },
];

export const PHANTOM_NAV_ITEMS: NavItemConfig[] = [
  ...PHANTOM_PRIMARY_TABS,
  ...PHANTOM_SECONDARY_TOOLS,
];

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
  hasPublishedGuides = false,
  companyAttentionCount = 0,
}: DesktopSidebarProps) {
  const getCounter = (id: AppTabId): string | null => {
    if (id === 'groups' && groupsCount > 0) return String(groupsCount);
    if (id === 'notifications' && unreadNotificationCount > 0) {
      return unreadNotificationCount > 99 ? '99+' : String(unreadNotificationCount);
    }
    if (id === 'vault' && vaultCount > 0) return String(vaultCount);
    if (id === 'automation' && pendingCount > 0) return String(pendingCount);
    return null;
  };

  const getToolTint = (id: AppTabId): string => {
    if (id === 'automation') return 'bg-[#8B5CF6]/15 text-[#A78BFA]';
    if (id === 'security') return 'bg-sky-500/15 text-sky-400';
    if (id === 'vault') return 'bg-amber-500/15 text-amber-400';
    if (id === 'subscription') return 'bg-emerald-500/15 text-emerald-400';
    return 'bg-zinc-800/80 text-zinc-400';
  };

  const renderItem = (item: NavItemConfig, isTool = false) => {
    const Icon = item.icon;
    const isActive = activeTab === item.id;
    const counter = getCounter(item.id);
    const displayLabel =
      item.id === 'subscription' && isAdmin ? 'Licences' : item.label;
    return (
      <button
        key={item.id}
        type="button"
        data-testid={`sidebar-tab-${item.id}`}
        aria-current={isActive ? 'page' : undefined}
        onClick={() => onChangeTab(item.id === 'subscription' && isAdmin ? 'admin' : item.id)}
        className={`w-full ${
          isTool ? 'min-h-[42px] py-2 text-[13px]' : 'min-h-[42px] py-2 text-[13px]'
        } flex items-center justify-between gap-2.5 px-3 rounded-xl font-medium transition-all ${
          isActive
            ? 'bg-[#8B5CF6]/18 text-white border border-[#8B5CF6]/45 shadow-[0_0_20px_-10px_rgba(139,92,246,0.65)]'
            : 'text-zinc-200 hover:text-white hover:bg-[#181826] border border-transparent hover:border-zinc-700/60'
        }`}
      >
        <span className="flex items-center gap-2.5 min-w-0">
          {isTool ? (
            <span
              className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 transition-transform ${getToolTint(
                item.id
              )}`}
            >
              <Icon className="w-3.5 h-3.5" aria-hidden="true" />
            </span>
          ) : (
            <Icon
              className={`w-4 h-4 shrink-0 ${
                isActive ? 'text-[#A78BFA]' : 'text-zinc-400'
              }`}
              aria-hidden="true"
            />
          )}
          <span className="truncate whitespace-nowrap">{displayLabel}</span>
        </span>

        <span className="flex items-center gap-1.5 shrink-0">
          {item.id === 'pair' && (
            <span
              aria-label={connected ? 'Connected' : 'Disconnected'}
              className={`w-2 h-2 rounded-full ${
                connected ? 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.7)]' : 'bg-zinc-500'
              }`}
            />
          )}
          {counter && (
            <span
              className={`font-mono text-[11px] tabular-nums ${
                item.id === 'notifications' && unreadNotificationCount > 0
                  ? 'px-1.5 py-0.5 rounded-full bg-[#8B5CF6] text-white text-[10px] font-bold leading-none'
                  : isActive
                  ? 'text-[#C4B5FD]'
                  : 'text-zinc-400'
              }`}
            >
              {counter}
            </span>
          )}
        </span>
      </button>
    );
  };

  return (
    <aside
      aria-label="PHANTOM sidebar navigation"
      className="hidden lg:flex lg:flex-col lg:w-[256px] lg:shrink-0 lg:sticky lg:top-0 lg:h-screen bg-[#0D0D14] border-r border-zinc-800/80 z-30"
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

      {/* 4 Compulsory Primary Tabs */}
      <nav className="flex-1 overflow-y-auto terminal-scroll px-3 py-4 space-y-5">
        <div className="space-y-1">
          {PHANTOM_PRIMARY_TABS.map((item) => (
            <div key={item.id} className="space-y-1">
              {renderItem(item, false)}
              {item.id === 'pair' && hasPublishedGuides && (
                <button
                  type="button"
                  data-testid="sidebar-tab-guides"
                  aria-current={activeTab === 'guides' ? 'page' : undefined}
                  onClick={() => onChangeTab('guides')}
                  className={`w-full min-h-[42px] py-2 text-[13px] flex items-center justify-between gap-2.5 px-3 rounded-xl font-medium transition-all ${
                    activeTab === 'guides'
                      ? 'bg-[#8B5CF6]/18 text-white border border-[#8B5CF6]/45 shadow-[0_0_20px_-10px_rgba(139,92,246,0.65)]'
                      : 'text-zinc-200 hover:text-white hover:bg-[#181826] border border-transparent hover:border-zinc-700/60'
                  }`}
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <PlaySquare
                      className={`w-4 h-4 shrink-0 ${
                        activeTab === 'guides' ? 'text-[#A78BFA]' : 'text-[#A78BFA]/85'
                      }`}
                      aria-hidden="true"
                    />
                    <span className="truncate whitespace-nowrap">Guides</span>
                  </span>
                </button>
              )}
            </div>
          ))}
          {isAdmin && (
            <button
              type="button"
              data-testid="sidebar-tab-company"
              aria-current={activeTab === 'company' ? 'page' : undefined}
              onClick={() => onChangeTab('company')}
              className={`w-full min-h-[42px] py-2 text-[13px] flex items-center justify-between gap-2.5 px-3 rounded-xl font-medium transition-all ${
                activeTab === 'company'
                  ? 'bg-[#8B5CF6]/18 text-white border border-[#8B5CF6]/45 shadow-[0_0_20px_-10px_rgba(139,92,246,0.65)]'
                  : 'text-zinc-200 hover:text-white hover:bg-[#181826] border border-transparent hover:border-zinc-700/60'
              }`}
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <Building2
                  className={`w-4 h-4 shrink-0 ${
                    activeTab === 'company' ? 'text-[#A78BFA]' : 'text-zinc-400'
                  }`}
                  aria-hidden="true"
                />
                <span className="truncate whitespace-nowrap">Company</span>
              </span>
              {companyAttentionCount > 0 && (
                <span className="px-1.5 py-0.5 rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/35 font-mono text-[10px] font-bold leading-none tabular-nums">
                  {companyAttentionCount > 99 ? '99+' : companyAttentionCount}
                </span>
              )}
            </button>
          )}
        </div>

        {/* Prominent Desktop Quick Tools */}
        <div className="pt-4 border-t border-zinc-800/80 space-y-1.5">
          <p className="px-3 pb-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-zinc-400">
            Bot Tools
          </p>
          {PHANTOM_SECONDARY_TOOLS.filter((t) => !(isAdmin && t.id === 'subscription')).map(
            (item) => renderItem(item, true)
          )}
          {isAdmin && (
            <button
              type="button"
              data-testid="sidebar-tab-admin"
              aria-current={activeTab === 'admin' ? 'page' : undefined}
              onClick={() => onChangeTab('admin')}
              className={`w-full min-h-[42px] flex items-center gap-2.5 px-3 py-2 rounded-xl text-[13px] font-medium transition-all ${
                activeTab === 'admin'
                  ? 'bg-[#8B5CF6]/18 text-white border border-[#8B5CF6]/45 shadow-[0_0_20px_-10px_rgba(139,92,246,0.65)]'
                  : 'text-zinc-200 hover:text-white hover:bg-[#181826] border border-transparent hover:border-zinc-700/60'
              }`}
            >
              <span className="w-7 h-7 rounded-lg bg-[#8B5CF6]/15 text-[#A78BFA] flex items-center justify-center shrink-0">
                <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
              </span>
              <span className="truncate whitespace-nowrap">Admin Console</span>
            </button>
          )}
        </div>
      </nav>
    </aside>
  );
}
