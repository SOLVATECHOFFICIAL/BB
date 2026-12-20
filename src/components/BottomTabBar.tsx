import { FolderLock, Link2, SlidersHorizontal, Users } from 'lucide-react';
import { type AppTabId } from '../types/whatsapp';

interface BottomTabBarProps {
  activeTab: AppTabId;
  onChangeTab: (tab: AppTabId) => void;
  connected: boolean;
  groupsCount: number;
  vaultCount: number;
}

export function BottomTabBar({
  activeTab,
  onChangeTab,
  connected,
  groupsCount,
  vaultCount,
}: BottomTabBarProps) {
  const tabs: Array<{
    id: AppTabId;
    label: string;
    icon: typeof Link2;
    meta?: string;
    showLiveDot?: boolean;
  }> = [
    {
      id: 'pair',
      label: 'Pair',
      icon: Link2,
      showLiveDot: true,
    },
    {
      id: 'groups',
      label: 'Groups',
      icon: Users,
      meta: groupsCount > 0 ? String(groupsCount) : undefined,
    },
    {
      id: 'automation',
      label: 'Automation',
      icon: SlidersHorizontal,
    },
    {
      id: 'vault',
      label: 'Vault',
      icon: FolderLock,
      meta: vaultCount > 0 ? String(vaultCount) : undefined,
    },
  ];

  return (
    <nav
      aria-label="Primary navigation"
      data-testid="bottom-tab-bar"
      className="fixed bottom-0 left-0 right-0 z-40 bg-[#0D131B]/95 backdrop-blur-xl border-t border-slate-800/90 pb-safe"
    >
      <div className="max-w-3xl mx-auto grid grid-cols-4 h-16 px-1 sm:px-4">
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              data-testid={`tab-${tab.id}`}
              aria-current={isActive ? 'page' : undefined}
              onClick={() => onChangeTab(tab.id)}
              className={`relative flex flex-col items-center justify-center gap-1 min-h-[48px] transition-colors focus-visible:outline-2 focus-visible:outline-emerald-400 ${
                isActive
                  ? 'text-emerald-400'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {/* Subtle top active bar */}
              {isActive && (
                <span
                  aria-hidden="true"
                  className="absolute top-0 left-1/2 -translate-x-1/2 w-10 h-0.5 rounded-full bg-emerald-400"
                />
              )}

              <span className="relative inline-flex items-center justify-center">
                <Icon
                  className={`w-[21px] h-[21px] ${isActive ? 'stroke-[2.25]' : 'stroke-[1.75]'}`}
                  aria-hidden="true"
                />
                {tab.showLiveDot && (
                  <span
                    aria-hidden="true"
                    className={`absolute -top-0.5 -right-1.5 w-2 h-2 rounded-full ring-2 ring-[#0D131B] ${
                      connected ? 'bg-emerald-400' : 'bg-amber-400'
                    }`}
                  />
                )}
              </span>

              <span className="flex items-center gap-1 text-[11px] font-medium leading-none tracking-tight">
                <span>{tab.label}</span>
                {tab.meta && (
                  <span
                    className={`font-mono text-[10px] tabular-nums ${
                      isActive ? 'text-emerald-300/90' : 'text-slate-500'
                    }`}
                  >
                    {tab.meta}
                  </span>
                )}
              </span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}
