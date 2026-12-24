import { type AppTabId } from '../types/whatsapp';
import { ACCOUNT_HUB_TABS, BOT_HUB_TABS, PHANTOM_PRIMARY_TABS } from './DesktopSidebar';

interface BottomTabBarProps {
  activeTab: AppTabId;
  onChangeTab: (tab: AppTabId) => void;
  connected: boolean;
  groupsCount: number;
  unreadNotificationCount?: number;
  isAdmin?: boolean;
  companyAttentionCount?: number;
}

export function BottomTabBar({
  activeTab,
  onChangeTab,
  connected,
  groupsCount,
  isAdmin = false,
  companyAttentionCount = 0,
}: BottomTabBarProps) {
  const isAccountActive =
    ACCOUNT_HUB_TABS.has(activeTab) || activeTab === 'admin' || activeTab === 'company';

  return (
    <nav
      aria-label="Primary navigation"
      data-testid="bottom-tab-bar"
      className="lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-[#0D0D14]/96 backdrop-blur-md border-t border-zinc-800/85 pb-safe overflow-x-clip"
    >
      <div className="w-full max-w-xl mx-auto grid grid-cols-5 h-16 px-1">
        {PHANTOM_PRIMARY_TABS.map((tab) => {
          const Icon = tab.icon;
          const isActive =
            tab.id === 'automation'
              ? BOT_HUB_TABS.has(activeTab)
              : tab.id === 'settings'
              ? isAccountActive
              : activeTab === tab.id;
          const meta =
            tab.id === 'groups' && groupsCount > 0 ? String(groupsCount) : undefined;
          return (
            <button
              key={tab.id}
              type="button"
              data-testid={`tab-${tab.id}`}
              aria-current={isActive ? 'page' : undefined}
              onClick={() => onChangeTab(tab.id)}
              className={`relative flex flex-col items-center justify-center gap-1 min-w-0 w-full overflow-hidden min-h-[48px] px-0.5 transition-colors ${
                isActive ? 'text-[#A78BFA]' : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              {isActive && (
                <span
                  aria-hidden="true"
                  className="absolute top-0 left-1/2 -translate-x-1/2 w-8 h-0.5 rounded-full bg-[#8B5CF6]"
                />
              )}

              <span className="relative inline-flex items-center justify-center">
                <Icon
                  className={`w-[20px] h-[20px] ${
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
                {tab.id === 'settings' && isAdmin && companyAttentionCount > 0 && (
                  <span
                    aria-label={`${companyAttentionCount} admin alerts`}
                    className="absolute -top-1 -right-2 min-w-[15px] h-[15px] px-1 rounded-full bg-amber-500 text-[9px] font-bold text-zinc-950 flex items-center justify-center tabular-nums ring-2 ring-[#0D0D14]"
                  >
                    {companyAttentionCount > 99 ? '99+' : companyAttentionCount}
                  </span>
                )}
              </span>

              <span className="flex items-center justify-center gap-0.5 max-w-full px-0.5 text-[10px] font-medium leading-none tracking-tight">
                <span className="truncate max-w-full">{tab.shortLabel}</span>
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
