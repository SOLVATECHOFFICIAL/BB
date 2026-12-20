import { type AppTabId } from '../types/whatsapp';
import { PHANTOM_NAV_ITEMS } from './DesktopSidebar';

interface BottomTabBarProps {
  activeTab: AppTabId;
  onChangeTab: (tab: AppTabId) => void;
  connected: boolean;
  groupsCount: number;
}

export function BottomTabBar({
  activeTab,
  onChangeTab,
  connected,
  groupsCount,
}: BottomTabBarProps) {
  return (
    <nav
      aria-label="Primary navigation"
      data-testid="bottom-tab-bar"
      className="lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-[#0D0D14]/96 backdrop-blur-md border-t border-zinc-800/85 pb-safe"
    >
      <div className="max-w-3xl mx-auto grid grid-cols-7 h-16 px-0.5">
        {PHANTOM_NAV_ITEMS.map((tab) => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.id;
          const meta =
            tab.id === 'groups' && groupsCount > 0 ? String(groupsCount) : undefined;
          return (
            <button
              key={tab.id}
              type="button"
              data-testid={`tab-${tab.id}`}
              aria-current={isActive ? 'page' : undefined}
              onClick={() => onChangeTab(tab.id)}
              className={`relative flex flex-col items-center justify-center gap-1 min-h-[48px] transition-colors ${
                isActive ? 'text-[#A78BFA]' : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              {isActive && (
                <span
                  aria-hidden="true"
                  className="absolute top-0 left-1/2 -translate-x-1/2 w-7 h-0.5 rounded-full bg-[#8B5CF6]"
                />
              )}

              <span className="relative inline-flex items-center justify-center">
                <Icon
                  className={`w-[19px] h-[19px] ${
                    isActive ? 'stroke-[2.25]' : 'stroke-[1.75]'
                  }`}
                  aria-hidden="true"
                />
                {tab.id === 'pair' && (
                  <span
                    aria-hidden="true"
                    className={`absolute -top-0.5 -right-1.5 w-2 h-2 rounded-full ring-2 ring-[#0D0D14] ${
                      connected ? 'bg-emerald-400' : 'bg-zinc-500'
                    }`}
                  />
                )}
              </span>

              <span className="flex items-center gap-0.5 text-[10px] sm:text-[11px] font-medium leading-none tracking-tight whitespace-nowrap">
                <span>{tab.id === 'security' ? 'Shield' : tab.shortLabel}</span>
                {meta && (
                  <span
                    className={`hidden sm:inline font-mono text-[10px] tabular-nums ${
                      isActive ? 'text-[#A78BFA]' : 'text-zinc-500'
                    }`}
                  >
                    {meta}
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
