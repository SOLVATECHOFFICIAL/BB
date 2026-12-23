import { Building2 } from 'lucide-react';
import { type AppTabId } from '../types/whatsapp';
import { PHANTOM_PRIMARY_TABS } from './DesktopSidebar';

interface BottomTabBarProps {
  activeTab: AppTabId;
  onChangeTab: (tab: AppTabId) => void;
  connected: boolean;
  groupsCount: number;
  unreadNotificationCount?: number;
  isAdmin?: boolean;
  companyAttentionCount?: number;
}

const SETTINGS_SUB_TABS = new Set<AppTabId>([
  'settings',
  'security',
  'vault',
  'channel_check',
  'subscription',
  'admin',
  'dashboard',
]);

export function BottomTabBar({
  activeTab,
  onChangeTab,
  connected,
  groupsCount,
  unreadNotificationCount = 0,
  isAdmin = false,
  companyAttentionCount = 0,
}: BottomTabBarProps) {
  return (
    <nav
      aria-label="Primary navigation"
      data-testid="bottom-tab-bar"
      className="lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-[#0D0D14]/96 backdrop-blur-md border-t border-zinc-800/85 pb-safe overflow-x-clip"
    >
      <div
        className={`w-full max-w-xl mx-auto grid ${
          isAdmin ? 'grid-cols-7' : 'grid-cols-6'
        } h-16 px-0.5`}
      >
        {PHANTOM_PRIMARY_TABS.map((tab) => {
          const Icon = tab.icon;
          const isActive =
            tab.id === 'settings'
              ? SETTINGS_SUB_TABS.has(activeTab)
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
                {tab.id === 'notifications' && unreadNotificationCount > 0 && (
                  <span
                    aria-label={`${unreadNotificationCount} unread`}
                    className="absolute -top-1.5 -right-2.5 min-w-[15px] h-[15px] px-1 rounded-full bg-[#8B5CF6] text-[9px] font-bold text-white flex items-center justify-center tabular-nums ring-2 ring-[#0D0D14]"
                  >
                    {unreadNotificationCount > 99 ? '99+' : unreadNotificationCount}
                  </span>
                )}
              </span>

              <span className="flex items-center justify-center gap-0.5 max-w-full px-0.5 text-[9px] min-[390px]:text-[10px] font-medium leading-none tracking-tight">
                <span className="sm:hidden truncate max-w-full">{tab.shortLabel}</span>
                <span className="hidden sm:inline truncate max-w-full">{tab.label}</span>
                {meta && (
                  <span
                    className={`hidden md:inline font-mono text-[10px] tabular-nums ${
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
        {isAdmin && (
          <button
            key="company"
            type="button"
            data-testid="tab-company"
            aria-current={activeTab === 'company' ? 'page' : undefined}
            onClick={() => onChangeTab('company')}
            className={`relative flex flex-col items-center justify-center gap-1 min-w-0 w-full overflow-hidden min-h-[48px] px-0.5 transition-colors ${
              activeTab === 'company' ? 'text-[#A78BFA]' : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            {activeTab === 'company' && (
              <span
                aria-hidden="true"
                className="absolute top-0 left-1/2 -translate-x-1/2 w-8 h-0.5 rounded-full bg-[#8B5CF6]"
              />
            )}
            <span className="relative inline-flex items-center justify-center">
              <Building2
                className={`w-[19px] h-[19px] ${
                  activeTab === 'company' ? 'stroke-[2.25]' : 'stroke-[1.75]'
                }`}
                aria-hidden="true"
              />
              {companyAttentionCount > 0 && (
                <span
                  aria-label={`${companyAttentionCount} recovery alerts`}
                  className="absolute -top-1.5 -right-2.5 min-w-[15px] h-[15px] px-1 rounded-full bg-amber-500 text-[9px] font-bold text-zinc-950 flex items-center justify-center tabular-nums ring-2 ring-[#0D0D14]"
                >
                  {companyAttentionCount > 99 ? '99+' : companyAttentionCount}
                </span>
              )}
            </span>
            <span className="flex items-center justify-center gap-0.5 max-w-full px-0.5 text-[9px] min-[390px]:text-[10px] font-medium leading-none tracking-tight">
              <span className="truncate max-w-full">Company</span>
            </span>
          </button>
        )}
      </div>
    </nav>
  );
}
