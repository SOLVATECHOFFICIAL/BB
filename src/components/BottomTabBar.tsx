import { useEffect, useState } from 'react';
import {
  LayoutDashboard,
  Link2,
  Lock,
  Menu,
  SlidersHorizontal,
  Users,
  X,
} from 'lucide-react';
import { type AppTabId } from '../types/whatsapp';
import { NAV_GROUP_LABELS, PHANTOM_NAV_ITEMS } from './DesktopSidebar';
import { PhantomLogo } from './PhantomBrand';

interface BottomTabBarProps {
  activeTab: AppTabId;
  onChangeTab: (tab: AppTabId) => void;
  connected: boolean;
  groupsCount: number;
  vaultCount: number;
}

const PRIMARY_TABS: Array<{
  id: AppTabId;
  label: string;
  icon: typeof LayoutDashboard;
  showLiveDot?: boolean;
}> = [
  { id: 'dashboard', label: 'Home', icon: LayoutDashboard },
  { id: 'pair', label: 'Pair', icon: Link2, showLiveDot: true },
  { id: 'groups', label: 'Groups', icon: Users },
  { id: 'automation', label: 'Auto', icon: SlidersHorizontal },
];

export function BottomTabBar({
  activeTab,
  onChangeTab,
  connected,
  groupsCount,
  vaultCount,
}: BottomTabBarProps) {
  const [moreOpen, setMoreOpen] = useState(false);

  const isSecondaryActive = !PRIMARY_TABS.some((t) => t.id === activeTab);

  useEffect(() => {
    if (!moreOpen) return;
    const handleEsc = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMoreOpen(false);
    };
    document.addEventListener('keydown', handleEsc);
    return () => document.removeEventListener('keydown', handleEsc);
  }, [moreOpen]);

  const drawerItems = PHANTOM_NAV_ITEMS.filter(
    (item) => !PRIMARY_TABS.some((primary) => primary.id === item.id)
  );

  const handleSelect = (tab: AppTabId) => {
    onChangeTab(tab);
    setMoreOpen(false);
  };

  return (
    <>
      {/* Slide-up Navigation Sheet for Mobile & Tablet */}
      {moreOpen && (
        <div
          className="lg:hidden fixed inset-0 z-50 flex items-end bg-black/70 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-label="All PHANTOM sections"
          onClick={() => setMoreOpen(false)}
        >
          <div
            className="w-full max-h-[82vh] overflow-y-auto rounded-t-3xl phantom-panel-glow border-b-0 px-4 pt-4 pb-6 pb-safe space-y-4 phantom-sheet-enter"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3 pb-3 border-b border-slate-800/80">
              <div className="flex items-center gap-2.5 min-w-0">
                <PhantomLogo size="sm" />
                <div className="leading-tight">
                  <p className="text-sm font-bold tracking-[0.08em] text-slate-100">
                    PHANTOM
                  </p>
                  <p className="text-[11px] font-mono text-emerald-400">by PSYCHO</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setMoreOpen(false)}
                aria-label="Close navigation menu"
                className="w-10 h-10 inline-flex items-center justify-center rounded-xl bg-[#111822] border border-slate-800 text-slate-300 hover:text-white"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            {(['operations', 'tools', 'account'] as const).map((groupKey) => {
              const items = drawerItems.filter((item) => item.group === groupKey);
              if (items.length === 0) return null;
              return (
                <div key={groupKey} className="space-y-1.5">
                  <p className="px-1 text-[11px] font-medium text-slate-500">
                    {NAV_GROUP_LABELS[groupKey]}
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {items.map((item) => {
                      const Icon = item.icon;
                      const isActive = activeTab === item.id;
                      const count =
                        item.id === 'vault' && vaultCount > 0 ? String(vaultCount) : null;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          data-testid={`drawer-tab-${item.id}`}
                          onClick={() => handleSelect(item.id)}
                          className={`min-h-[54px] flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-2xl border text-left transition-colors ${
                            isActive
                              ? 'bg-emerald-500/12 border-emerald-500/35 text-emerald-200'
                              : 'bg-[#090D13]/90 border-slate-800/80 text-slate-200 hover:bg-[#111822]'
                          }`}
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <span
                              className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 border ${
                                isActive
                                  ? 'bg-emerald-500/18 border-emerald-500/35 text-emerald-400'
                                  : 'bg-[#10161E] border-slate-800 text-slate-400'
                              }`}
                            >
                              <Icon className="w-4 h-4" aria-hidden="true" />
                            </span>
                            <div className="min-w-0">
                              <p className="text-sm font-medium truncate">{item.label}</p>
                              <p className="text-[11px] text-slate-400 truncate">
                                {item.description}
                              </p>
                            </div>
                          </div>
                          {count && (
                            <span className="font-mono text-xs text-emerald-400 tabular-nums shrink-0">
                              {count}
                            </span>
                          )}
                          {item.previewOnly && (
                            <span className="text-[11px] font-mono text-slate-500 shrink-0">
                              Soon
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}

            <div className="rounded-2xl bg-[#090D13] border border-slate-800/80 px-3.5 py-3 flex items-center gap-2.5 text-xs text-slate-400">
              <Lock className="w-4 h-4 text-slate-500 shrink-0" aria-hidden="true" />
              <span>Admin Console is restricted to authorized administrators.</span>
            </div>
          </div>
        </div>
      )}

      {/* Fixed Bottom Navigation Bar (Mobile & Tablet) */}
      <nav
        aria-label="Primary navigation"
        data-testid="bottom-tab-bar"
        className="lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-[#070A0F]/94 backdrop-blur-xl border-t border-slate-800/85 pb-safe"
      >
        <div className="max-w-3xl mx-auto grid grid-cols-5 h-16 px-1">
          {PRIMARY_TABS.map((tab) => {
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
                onClick={() => handleSelect(tab.id)}
                className={`relative flex flex-col items-center justify-center gap-1 min-h-[48px] transition-colors focus-visible:outline-2 focus-visible:outline-emerald-400 ${
                  isActive
                    ? 'text-emerald-400'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {isActive && (
                  <span
                    aria-hidden="true"
                    className="absolute top-0 left-1/2 -translate-x-1/2 w-8 h-0.5 rounded-full bg-emerald-400 shadow-[0_0_10px_rgba(52,211,153,0.8)]"
                  />
                )}

                <span className="relative inline-flex items-center justify-center">
                  <Icon
                    className={`w-[20px] h-[20px] ${isActive ? 'stroke-[2.25]' : 'stroke-[1.75]'}`}
                    aria-hidden="true"
                  />
                  {tab.showLiveDot && (
                    <span
                      aria-hidden="true"
                      className={`absolute -top-0.5 -right-1.5 w-2 h-2 rounded-full ring-2 ring-[#070A0F] ${
                        connected ? 'bg-emerald-400' : 'bg-amber-400'
                      }`}
                    />
                  )}
                </span>

                <span className="flex items-center gap-0.5 text-[11px] font-medium leading-none tracking-tight whitespace-nowrap">
                  <span>{tab.label}</span>
                  {meta && (
                    <span
                      className={`font-mono text-[10px] tabular-nums ${
                        isActive ? 'text-emerald-300' : 'text-slate-500'
                      }`}
                    >
                      {meta}
                    </span>
                  )}
                </span>
              </button>
            );
          })}

          <button
            type="button"
            data-testid="tab-more"
            aria-expanded={moreOpen}
            aria-haspopup="dialog"
            onClick={() => setMoreOpen((v) => !v)}
            className={`relative flex flex-col items-center justify-center gap-1 min-h-[48px] transition-colors focus-visible:outline-2 focus-visible:outline-emerald-400 ${
              isSecondaryActive || moreOpen
                ? 'text-emerald-400'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            {isSecondaryActive && (
              <span
                aria-hidden="true"
                className="absolute top-0 left-1/2 -translate-x-1/2 w-8 h-0.5 rounded-full bg-emerald-400 shadow-[0_0_10px_rgba(52,211,153,0.8)]"
              />
            )}
            <Menu className="w-[20px] h-[20px] stroke-[1.9]" aria-hidden="true" />
            <span className="text-[11px] font-medium leading-none tracking-tight whitespace-nowrap">
              More
            </span>
          </button>
        </div>
      </nav>
    </>
  );
}
