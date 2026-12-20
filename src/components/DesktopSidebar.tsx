import {
  Binary,
  CloudRain,
  CreditCard,
  FolderLock,
  LayoutDashboard,
  Link2,
  Lock,
  Settings,
  SlidersHorizontal,
  Terminal,
  Users,
} from 'lucide-react';
import { type AppTabId } from '../types/whatsapp';
import { PhantomLogo } from './PhantomBrand';

export interface NavItemConfig {
  id: AppTabId;
  label: string;
  shortLabel: string;
  description: string;
  icon: typeof LayoutDashboard;
  group: 'operations' | 'tools' | 'account';
  previewOnly?: boolean;
}

export const PHANTOM_NAV_ITEMS: NavItemConfig[] = [
  {
    id: 'dashboard',
    label: 'Dashboard',
    shortLabel: 'Home',
    description: 'Overview & quick actions',
    icon: LayoutDashboard,
    group: 'operations',
  },
  {
    id: 'pair',
    label: 'Pairing',
    shortLabel: 'Pair',
    description: 'QR code, phone link & recovery',
    icon: Link2,
    group: 'operations',
  },
  {
    id: 'groups',
    label: 'Groups',
    shortLabel: 'Groups',
    description: 'Moderation, roles & auto-react',
    icon: Users,
    group: 'operations',
  },
  {
    id: 'automation',
    label: 'Automation',
    shortLabel: 'Auto',
    description: 'Anti-protections, replies & queue',
    icon: SlidersHorizontal,
    group: 'operations',
  },
  {
    id: 'vault',
    label: 'Vault',
    shortLabel: 'Vault',
    description: 'View-Once media & event log',
    icon: FolderLock,
    group: 'operations',
  },
  {
    id: 'terminal',
    label: 'Bot Terminal',
    shortLabel: 'Terminal',
    description: 'Sandbox CLI & custom macros',
    icon: Terminal,
    group: 'tools',
  },
  {
    id: 'rain',
    label: 'Rain Studio',
    shortLabel: 'Rain',
    description: 'Live Matrix canvas tuner',
    icon: CloudRain,
    group: 'tools',
  },
  {
    id: 'crypto',
    label: 'Crypto Lab',
    shortLabel: 'Crypto',
    description: 'SHA-256, Base64, Hex & JWT',
    icon: Binary,
    group: 'tools',
  },
  {
    id: 'subscription',
    label: 'Subscription',
    shortLabel: 'Plans',
    description: 'Planned licensing & billing',
    icon: CreditCard,
    group: 'account',
    previewOnly: true,
  },
  {
    id: 'account',
    label: 'Account Settings',
    shortLabel: 'Account',
    description: 'Preferences & workspace profile',
    icon: Settings,
    group: 'account',
  },
];

export const NAV_GROUP_LABELS: Record<NavItemConfig['group'], string> = {
  operations: 'Operations',
  tools: 'Developer Tools',
  account: 'Account',
};

interface DesktopSidebarProps {
  activeTab: AppTabId;
  onChangeTab: (tab: AppTabId) => void;
  connected: boolean;
  groupsCount: number;
  vaultCount: number;
  pendingCount: number;
}

export function DesktopSidebar({
  activeTab,
  onChangeTab,
  connected,
  groupsCount,
  vaultCount,
  pendingCount,
}: DesktopSidebarProps) {
  const groups: NavItemConfig['group'][] = ['operations', 'tools', 'account'];

  const getCounter = (id: AppTabId): string | null => {
    if (id === 'groups' && groupsCount > 0) return String(groupsCount);
    if (id === 'vault' && vaultCount > 0) return String(vaultCount);
    if (id === 'automation' && pendingCount > 0) return String(pendingCount);
    return null;
  };

  return (
    <aside
      aria-label="PHANTOM sidebar navigation"
      className="hidden lg:flex lg:flex-col lg:w-[252px] lg:shrink-0 lg:sticky lg:top-0 lg:h-screen bg-[#070A0E]/92 backdrop-blur-xl border-r border-slate-800/75 z-30"
    >
      {/* Brand Lockup */}
      <div className="h-16 px-5 flex items-center gap-3 border-b border-slate-800/70">
        <button
          type="button"
          onClick={() => onChangeTab('dashboard')}
          className="flex items-center gap-3 min-w-0 text-left group focus-visible:outline-2 focus-visible:outline-emerald-400 rounded-lg"
        >
          <PhantomLogo size="md" />
          <div className="min-w-0 leading-tight">
            <span className="block text-[15px] font-bold tracking-[0.08em] text-slate-100 group-hover:text-emerald-300 transition-colors">
              PHANTOM
            </span>
            <span className="block text-[11px] font-mono text-emerald-400/90 mt-0.5 truncate">
              by PSYCHO
            </span>
          </div>
        </button>
      </div>

      {/* Navigation Groups */}
      <nav className="flex-1 overflow-y-auto terminal-scroll px-3 py-4 space-y-5">
        {groups.map((groupKey) => {
          const items = PHANTOM_NAV_ITEMS.filter((item) => item.group === groupKey);
          return (
            <div key={groupKey} className="space-y-1">
              <p className="px-3 pb-1 text-[11px] font-medium tracking-wide text-slate-500">
                {NAV_GROUP_LABELS[groupKey]}
              </p>
              {items.map((item) => {
                const Icon = item.icon;
                const isActive = activeTab === item.id;
                const counter = getCounter(item.id);
                return (
                  <button
                    key={item.id}
                    type="button"
                    data-testid={`sidebar-tab-${item.id}`}
                    aria-current={isActive ? 'page' : undefined}
                    onClick={() => onChangeTab(item.id)}
                    className={`w-full min-h-[40px] flex items-center justify-between gap-2.5 px-3 py-2 rounded-xl text-[13px] font-medium transition-all focus-visible:outline-2 focus-visible:outline-emerald-400 ${
                      isActive
                        ? 'bg-emerald-500/12 text-emerald-300 border border-emerald-500/30 shadow-[0_0_20px_rgba(16,185,129,0.09)]'
                        : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/45 border border-transparent'
                    }`}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <Icon
                        className={`w-4 h-4 shrink-0 ${
                          isActive ? 'text-emerald-400' : 'text-slate-500'
                        }`}
                        aria-hidden="true"
                      />
                      <span className="truncate whitespace-nowrap">{item.label}</span>
                    </span>

                    <span className="flex items-center gap-1.5 shrink-0">
                      {item.id === 'pair' && (
                        <span
                          aria-label={connected ? 'Connected' : 'Disconnected'}
                          className={`w-1.5 h-1.5 rounded-full ${
                            connected ? 'bg-emerald-400' : 'bg-amber-400/90'
                          }`}
                        />
                      )}
                      {item.previewOnly && (
                        <span className="text-[10px] font-mono text-slate-500">Soon</span>
                      )}
                      {counter && (
                        <span
                          className={`font-mono text-[11px] tabular-nums ${
                            isActive ? 'text-emerald-300' : 'text-slate-500'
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
          );
        })}
      </nav>

      {/* Restricted Admin Footnote */}
      <div className="p-3 border-t border-slate-800/70">
        <div className="rounded-xl bg-[#0B0F14]/90 border border-slate-800/80 px-3 py-2.5 flex items-start gap-2.5">
          <Lock className="w-3.5 h-3.5 text-slate-500 shrink-0 mt-0.5" aria-hidden="true" />
          <div className="min-w-0 leading-snug">
            <p className="text-[11px] font-medium text-slate-300">Admin Console</p>
            <p className="text-[11px] text-slate-500">
              Restricted to authorized admins.
            </p>
          </div>
        </div>
      </div>
    </aside>
  );
}
