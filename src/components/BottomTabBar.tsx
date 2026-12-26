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
  unreadNotificationCount = 0,
  isAdmin = false,
  companyAttentionCount = 0,
}: BottomTabBarProps) {
  const isAccountActive =
    ACCOUNT_HUB_TABS.has(activeTab) || activeTab === 'admin' || activeTab === 'company';

  return (
    <nav
      aria-label="Primary navigation"
      data-testid="bottom-tab-bar"
      className="lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-[#0D0D14]/94 backdrop-blur-xl border-t border-zinc-800/90 shadow-[0_-8px_30px_rgba(0,0,0,0.45)] pb-safe overflow-x-clip"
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
          const badgeCount =
            tab.id === 'settings'
              ? isAdmin && companyAttentionCount > 0
                ? companyAttentionCount
                : unreadNotificationCount
              : 0;
          const badgeIsAdmin = tab.id === 'settings' && isAdmin && companyAttentionCount > 0;
          return (
            <button
              key={tab.id}
              type="button"
              data-testid={`tab-${tab.id}`}
              aria-current={isActive ? 'page' : undefined}
              onClick={() => onChangeTab(tab.id)}
              className={`relative flex flex-col items-center justify-center gap-1 min-w-0 w-full overflow-hidden min-h-[48px] px-0.5 rounded-xl transition-all active:scale-95 cursor-pointer ${
                isActive ? 'text-[#C4B5FD]' : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              {isActive && (
                <span
                  aria-hidden="true"
                  className="absolute top-0 left-1/2 -translate-x-1/2 w-9 h-[2.5px] rounded-full bg-[#A78BFA] shadow-[0_0_12px_rgba(167,139,250,0.9)]"
                />
              )}

              <span className="relative inline-flex items-center justify-center">
                <Icon
                  className={`w-[20px] h-[20px] transition-transform ${
                    isActive ? 'stroke-[2.25] scale-105' : 'stroke-[1.75]'
                  }`}
                  aria-hidden="true"
                />
                {tab.id === 'pair' && (
                  <span
                    aria-hidden="true"
                    className={`absolute -top-0.5 -right-1.5 w-2 h-2 rounded-full ring-2 ring-[#0D0D14] ${
                      connected
                        ? 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.8)]'
                        : 'bg-zinc-500'
                    }`}
                  />
                )}
                {badgeCount > 0 && (
                  <span
                    aria-label={badgeIsAdmin ? `${badgeCount} admin alerts` : `${badgeCount} unread notifications`}
                    className={`absolute -top-1 -right-2.5 min-w-[15px] h-[15px] px-1 rounded-full text-[9px] font-bold flex items-center justify-center tabular-nums ring-2 ring-[#0D0D14] ${
                      badgeIsAdmin
                        ? 'bg-amber-500 text-zinc-950'
                        : 'bg-[#8B5CF6] text-white'
                    }`}
                  >
                    {badgeCount > 99 ? '99+' : badgeCount}
                  </span>
                )}
              </span>

              <span className="flex items-center justify-center gap-0.5 max-w-full px-0.5 text-[10px] font-semibold leading-none tracking-tight">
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
