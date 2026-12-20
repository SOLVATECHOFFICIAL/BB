import {
  CreditCard,
  FolderLock,
  LayoutDashboard,
  Link2,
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
  icon: typeof LayoutDashboard;
}

export const PHANTOM_NAV_ITEMS: NavItemConfig[] = [
  {
    id: 'dashboard',
    label: 'Dashboard',
    shortLabel: 'Home',
    description: 'Overview & quick actions',
    icon: LayoutDashboard,
  },
  {
    id: 'pair',
    label: 'Pairing',
    shortLabel: 'Pair',
    description: 'QR code, phone link & recovery',
    icon: Link2,
  },
  {
    id: 'groups',
    label: 'Groups',
    shortLabel: 'Groups',
    description: 'Group management & auto-react',
    icon: Users,
  },
  {
    id: 'automation',
    label: 'Automation',
    shortLabel: 'Auto',
    description: 'Statuses, auto-reply & schedules',
    icon: SlidersHorizontal,
  },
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

interface DesktopSidebarProps {
  activeTab: AppTabId;
  onChangeTab: (tab: AppTabId) => void;
  connected: boolean;
  groupsCount: number;
  vaultCount: number;
  pendingCount: number;
  isAdmin?: boolean;
}

export function DesktopSidebar({
  activeTab,
  onChangeTab,
  connected,
  groupsCount,
  vaultCount,
  pendingCount,
  isAdmin = false,
}: DesktopSidebarProps) {
  const getCounter = (id: AppTabId): string | null => {
    if (id === 'groups' && groupsCount > 0) return String(groupsCount);
    if (id === 'vault' && vaultCount > 0) return String(vaultCount);
    if (id === 'automation' && pendingCount > 0) return String(pendingCount);
    return null;
  };

  return (
    <aside
      aria-label="PHANTOM sidebar navigation"
      className="hidden lg:flex lg:flex-col lg:w-[244px] lg:shrink-0 lg:sticky lg:top-0 lg:h-screen bg-[#0D0D14] border-r border-zinc-800/80 z-30"
    >
      {/* Brand Lockup */}
      <div className="h-16 px-5 flex items-center gap-3 border-b border-zinc-800/80">
        <button
          type="button"
          onClick={() => onChangeTab('dashboard')}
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

      {/* Focused Navigation */}
      <nav className="flex-1 overflow-y-auto terminal-scroll px-3 py-4 space-y-1">
        {PHANTOM_NAV_ITEMS.map((item) => {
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
              className={`w-full min-h-[42px] flex items-center justify-between gap-2.5 px-3 py-2 rounded-xl text-[13px] font-medium transition-colors ${
                isActive
                  ? 'bg-[#8B5CF6]/15 text-white border border-[#8B5CF6]/40'
                  : 'text-zinc-400 hover:text-zinc-100 hover:bg-[#181824] border border-transparent'
              }`}
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <Icon
                  className={`w-4 h-4 shrink-0 ${
                    isActive ? 'text-[#A78BFA]' : 'text-zinc-500'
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
                      connected ? 'bg-emerald-400' : 'bg-zinc-500'
                    }`}
                  />
                )}
                {counter && (
                  <span
                    className={`font-mono text-[11px] tabular-nums ${
                      isActive ? 'text-[#A78BFA]' : 'text-zinc-500'
                    }`}
                  >
                    {counter}
                  </span>
                )}
              </span>
            </button>
          );
        })}
        {/* Shown strictly as a UX hint from server-verified /api/subscriptions/me; backend enforces real authorization */}
        {isAdmin && (
          <div className="pt-3 mt-3 border-t border-zinc-800/80">
            <button
              type="button"
              data-testid="sidebar-tab-admin"
              aria-current={activeTab === 'admin' ? 'page' : undefined}
              onClick={() => onChangeTab('admin')}
              className={`w-full min-h-[42px] flex items-center gap-2.5 px-3 py-2 rounded-xl text-[13px] font-medium transition-colors ${
                activeTab === 'admin'
                  ? 'bg-[#8B5CF6]/15 text-white border border-[#8B5CF6]/40'
                  : 'text-zinc-400 hover:text-zinc-100 hover:bg-[#181824] border border-transparent'
              }`}
            >
              <ShieldCheck
                className={`w-4 h-4 shrink-0 ${
                  activeTab === 'admin' ? 'text-[#A78BFA]' : 'text-zinc-500'
                }`}
                aria-hidden="true"
              />
              <span className="truncate whitespace-nowrap">Admin Console</span>
            </button>
          </div>
        )}
      </nav>
    </aside>
  );
}
