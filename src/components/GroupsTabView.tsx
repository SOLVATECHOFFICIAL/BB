import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowUpDown,
  AtSign,
  ChevronRight,
  Clock,
  Crown,
  EyeOff,
  FilePenLine,
  Info,
  Link2,
  Lock,
  MessageSquare,
  RefreshCw,
  RotateCcw,
  Search,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  User,
  UserPlus,
  Users,
  VolumeX,
} from 'lucide-react';
import {
  type AutoReactConfig,
  type AutoReactLogEntry,
  type AutoReactMode,
  type WhatsAppGroupSummary,
} from '../utils/autoReact';
import { type AntiDeleteConfig } from '../utils/antiDelete';
import { type AntiEditConfig } from '../utils/antiEdit';
import {
  type GreetingAction,
  type GreetingLogEntry,
  type GroupGreetingSettings,
  type GroupGreetingsConfig,
  createDefaultGroupGreetingSettings,
  isGroupGreetingFullyEnabled,
  normalizeAdminJid,
} from '../utils/groupGreetings';
import {
  DEFAULT_GROUP_SECURITY_SETTINGS,
  DEFAULT_UNIFIED_MODERATION_POLICY,
  type GroupSecurityConfig,
  type GroupSecuritySettings,
  type UnifiedModerationPolicy,
  formatGroupAge,
  normalizeWarningHistory,
} from '../utils/groupSecurity';
import {
  type MutedMemberRecord,
  formatMuteRemainingMs,
  getMuteRemainingMs,
} from '../utils/groupMute';
import { formatReadablePhone, formatShortTime, getUserInitials } from '../types/whatsapp';
import { ToggleSwitch } from './ToggleSwitch';
import { PageRefChip } from './PageRefChip';
import { VideoGuideChip } from './VideoGuideChip';


type GroupFilter = 'all' | 'admin' | 'member' | 'active';
type GroupSort = 'smart' | 'admin' | 'members' | 'active' | 'name';

export interface BulkGroupUpdateOutcome {
  ok: boolean;
  requested: number;
  updated: number;
  failedJids: string[];
  warning?: string;
  error?: string;
}

interface GroupsTabViewProps {
  connected: boolean;
  connectedAdminJid: string;
  config: AutoReactConfig;
  groups: WhatsAppGroupSummary[];
  groupsLoading: boolean;
  groupsLastUpdatedAt: string | null;
  logs: AutoReactLogEntry[];
  antiDeleteConfig: AntiDeleteConfig;
  antiEditConfig: AntiEditConfig;
  groupGreetingsConfig: GroupGreetingsConfig;
  greetingLogs?: GreetingLogEntry[];
  groupSecurityConfig: GroupSecurityConfig;
  groupMutedMembers?: Record<string, MutedMemberRecord[]>;
  autoReplyEnabled?: boolean;
  autoReplyRuleCount?: number;
  actionError: string | null;
  onRefreshGroups: () => void;
  onFetchGroupDetails: (jid: string, forceRefresh?: boolean) => Promise<WhatsAppGroupSummary | null>;
  onUpdateEmojis: (emojis: string[]) => void;
  onUpdateGroup: (jid: string, patch: { enabled?: boolean; mode?: AutoReactMode }) => void;
  onBulkUpdateGroups: (params: {
    jids: string[];
    enabled?: boolean;
    mode?: AutoReactMode;
  }) => Promise<BulkGroupUpdateOutcome> | void;
  onUpdateAntiDeleteGroup: (jid: string, enabled: boolean) => void;
  onBulkUpdateAntiDeleteGroups: (params: {
    jids: string[];
    enabled: boolean;
  }) => Promise<BulkGroupUpdateOutcome> | void;
  onUpdateAntiEditGroup: (jid: string, enabled: boolean) => void;
  onBulkUpdateAntiEditGroups: (params: {
    jids: string[];
    enabled: boolean;
  }) => Promise<BulkGroupUpdateOutcome> | void;
  onUpdateGroupGreeting: (jid: string, patch: Partial<GroupGreetingSettings>) => Promise<boolean>;
  onTestGroupGreeting?: (
    jid: string,
    action: GreetingAction
  ) => Promise<{ ok: boolean; error?: string }>;
  onUpdateGroupSecurity: (jid: string, patch: Partial<GroupSecuritySettings>) => Promise<boolean>;
  onUpdateModerationPolicy: (patch: Partial<UnifiedModerationPolicy>) => Promise<void>;
  onClearGroupWarnings: (jid: string, member?: string) => Promise<void>;
  onUnmuteGroupMembers?: (jid: string, canonicalKeys?: string[]) => Promise<boolean>;
  onGoToPair: () => void;
  selectedJid?: string | null;
  onSelectJid?: (jid: string | null) => void;
}

function GroupAvatar({
  group,
  size = 'md',
}: {
  group: WhatsAppGroupSummary;
  size?: 'md' | 'lg';
}) {
  const [imgFailed, setImgFailed] = useState(false);
  useEffect(() => {
    setImgFailed(false);
  }, [group.pictureUrl]);

  const dim = size === 'lg' ? 'w-16 h-16 rounded-2xl text-lg' : 'w-12 h-12 rounded-2xl text-sm';

  if (group.pictureUrl && !imgFailed) {
    return (
      <img
        src={group.pictureUrl}
        alt={group.subject}
        onError={() => setImgFailed(true)}
        className={`${dim} object-cover shrink-0 border border-white/[0.12] bg-[#0E0E15]`}
      />
    );
  }

  return (
    <div
      className={`${dim} shrink-0 flex items-center justify-center font-semibold tracking-tight border ${
        group.isSuperAdmin
          ? 'bg-amber-500/15 text-amber-200 border-amber-500/30'
          : group.isAdmin
          ? 'bg-[#8B5CF6]/15 text-[#C4B5FD] border-[#8B5CF6]/30'
          : 'bg-[#181824] text-zinc-300 border-white/[0.12]/70'
      }`}
    >
      {getUserInitials(group.subject)}
    </div>
  );
}

function RoleBadge({ group }: { group: WhatsAppGroupSummary }) {
  if (group.isSuperAdmin) {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-semibold bg-amber-500/15 text-amber-200 border border-amber-500/30">
        <Crown className="w-3 h-3" aria-hidden="true" />
        Owner
      </span>
    );
  }
  if (group.isAdmin) {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-semibold bg-[#8B5CF6]/15 text-[#C4B5FD] border border-[#8B5CF6]/30">
        <ShieldCheck className="w-3 h-3" aria-hidden="true" />
        Admin
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-medium bg-[#181824] text-zinc-400 border border-white/[0.12]/70">
      <User className="w-3 h-3" aria-hidden="true" />
      Member
    </span>
  );
}

export const GroupsTabView = memo(function GroupsTabView({
  connected,
  connectedAdminJid,
  config,
  groups,
  groupsLoading,
  groupsLastUpdatedAt,
  antiDeleteConfig,
  antiEditConfig,
  groupGreetingsConfig,
  greetingLogs = [],
  groupSecurityConfig,
  groupMutedMembers,
  autoReplyEnabled = false,
  autoReplyRuleCount = 0,
  actionError,
  onRefreshGroups,
  onFetchGroupDetails,
  onUpdateGroup,
  onUpdateAntiDeleteGroup,
  onUpdateAntiEditGroup,
  onUpdateGroupGreeting,
  onTestGroupGreeting,
  onUpdateGroupSecurity,
  onUpdateModerationPolicy,
  onClearGroupWarnings,
  onUnmuteGroupMembers,
  onGoToPair,
  selectedJid: controlledSelectedJid,
  onSelectJid,
}: GroupsTabViewProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [groupFilter, setGroupFilter] = useState<GroupFilter>(() => {
    try {
      const saved = localStorage.getItem('phantom_groups_filter_v1');
      if (saved === 'all' || saved === 'admin' || saved === 'member' || saved === 'active') {
        return saved;
      }
    } catch {
      // Ignore storage access errors
    }
    return 'all';
  });
  const [groupSort, setGroupSort] = useState<GroupSort>(() => {
    try {
      const saved = localStorage.getItem('phantom_groups_sort_v1');
      if (
        saved === 'smart' ||
        saved === 'admin' ||
        saved === 'members' ||
        saved === 'active' ||
        saved === 'name'
      ) {
        return saved;
      }
    } catch {
      // Ignore storage access errors
    }
    return 'smart';
  });
  useEffect(() => {
    try {
      localStorage.setItem('phantom_groups_filter_v1', groupFilter);
    } catch {
      // Ignore storage access errors
    }
  }, [groupFilter]);
  useEffect(() => {
    try {
      localStorage.setItem('phantom_groups_sort_v1', groupSort);
    } catch {
      // Ignore storage access errors
    }
  }, [groupSort]);
  const [internalSelectedJid, setInternalSelectedJid] = useState<string | null>(null);
  const selectedJid =
    controlledSelectedJid !== undefined ? controlledSelectedJid : internalSelectedJid;
  const setSelectedJid = (jid: string | null) => {
    setInternalSelectedJid(jid);
    onSelectJid?.(jid);
  };
  const [detailsLoading, setDetailsLoading] = useState(false);
  const [liveDetails, setLiveDetails] = useState<WhatsAppGroupSummary | null>(null);
  const [detailsError, setDetailsError] = useState<string | null>(null);
  const GROUPS_PAGE_SIZE = 20;
  const [visibleCount, setVisibleCount] = useState(GROUPS_PAGE_SIZE);

  useEffect(() => {
    setVisibleCount(GROUPS_PAGE_SIZE);
  }, [searchQuery, groupFilter, groupSort]);

  useEffect(() => {
    if (!selectedJid) {
      setLiveDetails(null);
      setDetailsError(null);
      return;
    }
    let cancelled = false;
    setDetailsLoading(true);
    setDetailsError(null);
    void onFetchGroupDetails(selectedJid, false)
      .then((res) => {
        if (!cancelled && res) setLiveDetails(res);
      })
      .catch(() => {
        if (!cancelled) setDetailsError('Could not load fresh group details. Showing cached info.');
      })
      .finally(() => {
        if (!cancelled) setDetailsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedJid, onFetchGroupDetails]);

  const groupsByJid = useMemo(() => {
    const map = new Map<string, WhatsAppGroupSummary>();
    for (const g of groups) map.set(g.jid, g);
    return map;
  }, [groups]);

  const isGroupActive = useCallback(
    (jid: string) => {
      const sec = groupSecurityConfig.groups[jid];
      const grp = groupsByJid.get(jid);
      return (
        Boolean(config.groups[jid]?.enabled) ||
        Boolean(antiDeleteConfig.groups[jid]) ||
        Boolean(antiEditConfig.groups[jid]) ||
        isGroupGreetingFullyEnabled({
          masterEnabled: groupGreetingsConfig.masterEnabled,
          isAdmin: Boolean(grp?.isAdmin),
          settings: groupGreetingsConfig.groups[jid],
        }) ||
        Boolean(sec?.antiLinkEnabled) ||
        Boolean(sec?.antiSpamEnabled) ||
        Boolean(sec?.antiBotEnabled) ||
        Boolean(sec?.antiStatusEnabled)
      );
    },
    [
      groupsByJid,
      config.groups,
      antiDeleteConfig.groups,
      antiEditConfig.groups,
      groupGreetingsConfig.masterEnabled,
      groupGreetingsConfig.groups,
      groupSecurityConfig.groups,
    ]
  );

  const stats = useMemo(() => {
    const adminCount = groups.filter((g) => g.isAdmin).length;
    const memberCount = groups.length - adminCount;
    const activeCount = groups.filter((g) => isGroupActive(g.jid)).length;
    return { adminCount, memberCount, activeCount };
  }, [groups, isGroupActive]);

  const sortedFilteredGroups = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    const list = groups.filter((g) => {
      if (groupFilter === 'admin' && !g.isAdmin) return false;
      if (groupFilter === 'member' && g.isAdmin) return false;
      if (groupFilter === 'active' && !isGroupActive(g.jid)) return false;
      if (query && !g.subject.toLowerCase().includes(query) && !g.jid.toLowerCase().includes(query)) {
        return false;
      }
      return true;
    });

    const roleRank = (g: WhatsAppGroupSummary) => (g.isSuperAdmin ? 2 : g.isAdmin ? 1 : 0);

    return [...list].sort((a, b) => {
      if (groupSort === 'name') {
        return a.subject.localeCompare(b.subject);
      }
      if (groupSort === 'members') {
        return b.participantCount - a.participantCount || a.subject.localeCompare(b.subject);
      }
      if (groupSort === 'active') {
        return (
          (b.activityScore ?? 0) - (a.activityScore ?? 0) ||
          Number(isGroupActive(b.jid)) - Number(isGroupActive(a.jid)) ||
          a.subject.localeCompare(b.subject)
        );
      }
      if (groupSort === 'admin') {
        return roleRank(b) - roleRank(a) || a.subject.localeCompare(b.subject);
      }
      // Smart: Active -> Owner/Admin -> Activity -> Name
      const activeDiff = Number(isGroupActive(b.jid)) - Number(isGroupActive(a.jid));
      if (activeDiff !== 0) return activeDiff;
      const roleDiff = roleRank(b) - roleRank(a);
      if (roleDiff !== 0) return roleDiff;
      const actDiff = (b.activityScore ?? 0) - (a.activityScore ?? 0);
      if (actDiff !== 0) return actDiff;
      return a.subject.localeCompare(b.subject);
    });
  }, [groups, groupFilter, groupSort, searchQuery, isGroupActive]);

  // Dedicated Group Details Page (NO dropdown expanding inside list!)
  if (selectedJid) {
    const baseGroup = groups.find((g) => g.jid === selectedJid);
    const group = liveDetails && liveDetails.jid === selectedJid ? liveDetails : baseGroup;
    if (!group) {
      return (
        <div className="max-w-md mx-auto mt-10 rounded-2xl bg-[#12121A] border border-white/[0.08] p-6 text-center space-y-3" data-testid="group-not-available">
          <div className="w-11 h-11 rounded-2xl bg-rose-500/15 border border-rose-500/30 flex items-center justify-center mx-auto">
            <Lock className="w-5 h-5 text-rose-300" aria-hidden="true" />
          </div>
          <h2 className="text-base font-semibold text-white">This group is not available</h2>
          <p className="text-xs text-zinc-400 leading-relaxed">
            You don&apos;t have access to this group, or the link is no longer valid.
          </p>
          <button
            type="button"
            onClick={() => setSelectedJid(null)}
            className="min-h-[40px] inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] text-white transition-colors"
          >
            <ArrowLeft className="w-4 h-4" aria-hidden="true" />
            Back to Groups
          </button>
        </div>
      );
    }

    return (
      <GroupDetailsPage
        group={group}
        connected={connected}
        detailsLoading={detailsLoading}
        connectedAdminJid={connectedAdminJid}
        globalAutoReactEnabled={config.enabled !== false}
        autoReactConfig={config.groups[group.jid] ?? { enabled: false, mode: 'all' }}
        antiDeleteOn={Boolean(antiDeleteConfig.groups[group.jid])}
        antiEditOn={Boolean(antiEditConfig.groups[group.jid])}
        groupGreetingsConfig={groupGreetingsConfig}
        greetingLogs={greetingLogs}
        groupSecurityConfig={groupSecurityConfig}
        mutedMembers={groupMutedMembers?.[group.jid] ?? []}
        actionError={detailsError || actionError}
        onBack={() => setSelectedJid(null)}
        onRefreshDetails={async () => {
          setDetailsLoading(true);
          setDetailsError(null);
          try {
            const fresh = await onFetchGroupDetails(group.jid, true);
            if (fresh) {
              setLiveDetails(fresh);
            } else {
              setDetailsError('Could not fetch live details right now. Showing last cached info.');
            }
          } catch {
            setDetailsError('Network error while refreshing group details.');
          } finally {
            setDetailsLoading(false);
          }
        }}
        onUpdateAutoReact={(patch) => onUpdateGroup(group.jid, patch)}
        onUpdateAntiDelete={(enabled) => onUpdateAntiDeleteGroup(group.jid, enabled)}
        onUpdateAntiEdit={(enabled) => onUpdateAntiEditGroup(group.jid, enabled)}
        onUpdateGreeting={(patch) => onUpdateGroupGreeting(group.jid, patch)}
        onTestGreeting={
          onTestGroupGreeting
            ? (action) => onTestGroupGreeting(group.jid, action)
            : undefined
        }
        onUpdateSecurity={(patch) => onUpdateGroupSecurity(group.jid, patch)}
        onUpdateModerationPolicy={onUpdateModerationPolicy}
        onClearWarnings={(member) => onClearGroupWarnings(group.jid, member)}
        onUnmuteMembers={(canonicalKeys) =>
          onUnmuteGroupMembers ? onUnmuteGroupMembers(group.jid, canonicalKeys) : Promise.resolve(false)
        }
      />
    );
  }

  return (
    <div className="space-y-4 phantom-view-enter">
      {/* Compact Single-Row Sticky Header */}
      <div className="sticky top-[var(--phantom-sticky-top,56px)] lg:top-[var(--phantom-sticky-top-lg,64px)] z-20 w-full max-w-full min-w-0 py-1.5 bg-[#09090F]/95 backdrop-blur-md border-b border-white/[0.06] flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <h1 className="text-base sm:text-lg font-semibold tracking-tight text-zinc-100 shrink-0">
            Groups
          </h1>
          <span className="text-[11px] font-mono text-zinc-400 tabular-nums truncate">
            {groups.length} total · {stats.activeCount} active
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <VideoGuideChip placement="groups" />
          <PageRefChip tab="groups" refTag="groups_page" />
          <button
            type="button"
            disabled={!connected || groupsLoading}
            onClick={onRefreshGroups}
            className="min-h-[32px] inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-semibold rounded-lg bg-[#8B5CF6] hover:bg-[#7C3AED] disabled:opacity-50 text-white transition-colors whitespace-nowrap shrink-0"
          >
            <RefreshCw
              className={`w-3 h-3 ${groupsLoading ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            {groupsLoading ? 'Syncing' : 'Sync'}
          </button>
        </div>
      </div>

      {/* Scrollable Search + Sort + Filter Toolbar (never steals vertical space while scrolling) */}
      <section className="space-y-2">
        <div className="flex flex-col min-[380px]:flex-row items-stretch min-[380px]:items-center gap-2 min-w-0">
          <div className="relative flex-1 min-w-0">
            <Search
              className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search groups by name..."
              aria-label="Search WhatsApp groups"
              className="w-full min-h-[38px] pl-9 pr-3 py-1.5 text-sm rounded-xl bg-[#12121A] border border-white/[0.08] text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-[#8B5CF6]"
            />
          </div>

          <div className="relative shrink-0">
            <ArrowUpDown
              className="w-3.5 h-3.5 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <select
              value={groupSort}
              onChange={(e) => setGroupSort(e.target.value as GroupSort)}
              aria-label="Sort groups"
              className="w-full min-[380px]:w-auto min-h-[38px] pl-8 pr-7 py-1.5 text-xs font-medium rounded-xl bg-[#12121A] border border-white/[0.08] text-zinc-200 focus:outline-none focus:border-[#8B5CF6] appearance-none"
            >
              <option value="smart">Smart</option>
              <option value="admin">Admin First</option>
              <option value="members">Most Members</option>
              <option value="active">Most Active</option>
              <option value="name">Name A–Z</option>
            </select>
          </div>
        </div>

        <div className="flex items-center gap-1.5 max-w-full overflow-x-auto pb-0.5">
          {(
            [
              { id: 'all', label: `All (${groups.length})` },
              { id: 'admin', label: `Admin (${stats.adminCount})` },
              { id: 'member', label: `Member (${stats.memberCount})` },
              { id: 'active', label: `Active (${stats.activeCount})` },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setGroupFilter(tab.id)}
              className={`min-h-[30px] px-2.5 py-1 text-xs font-medium rounded-lg transition-colors whitespace-nowrap tabular-nums ${
                groupFilter === tab.id
                  ? 'bg-[#8B5CF6] text-white font-semibold'
                  : 'bg-[#12121A] text-zinc-400 border border-white/[0.08] hover:text-zinc-200'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </section>

      {actionError && (
        <div
          role="alert"
          className="rounded-xl bg-rose-500/10 border border-rose-500/30 px-3.5 py-2.5 flex items-start gap-2 text-xs text-rose-200"
        >
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" aria-hidden="true" />
          <span>{actionError}</span>
        </div>
      )}

      <p className="text-[11px] text-zinc-500 px-0.5">
        Universal &amp; bulk switches (Auto-React pool, Bulk Anti-Delete, Bulk Anti-Edit) live in the <span className="text-zinc-300 font-medium">Bot</span> tab. Tap any group below for its individual controls.
      </p>

      {/* Large Scrollable Group Cards */}
      {groups.length === 0 ? (
        <div className="rounded-2xl bg-[#12121A] border border-white/[0.08] transition-colors px-5 py-14 text-center space-y-3">
          <Users className="w-8 h-8 text-zinc-500 mx-auto" aria-hidden="true" />
          <p className="text-base font-medium text-zinc-200">
            {!connected
              ? 'Pair WhatsApp to load your groups'
              : groupsLoading
              ? 'Fetching live WhatsApp groups...'
              : 'No groups found yet'}
          </p>
          <p className="text-xs text-zinc-400 max-w-sm mx-auto">
            Live group pictures, member counts, admin roles, and moderation controls appear here once linked.
          </p>
          {!connected && (
            <button
              type="button"
              onClick={onGoToPair}
              className="min-h-[40px] inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] text-white"
            >
              <Link2 className="w-3.5 h-3.5" aria-hidden="true" />
              Open Pair
            </button>
          )}
        </div>
      ) : sortedFilteredGroups.length === 0 ? (
        <div className="rounded-2xl bg-[#12121A] border border-white/[0.08] transition-colors px-5 py-10 text-center">
          <p className="text-sm text-zinc-400">No groups match your current search or filter.</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3">
          {sortedFilteredGroups.slice(0, visibleCount).map((group) => {
            const sec =
              groupSecurityConfig.groups[group.jid] ?? DEFAULT_GROUP_SECURITY_SETTINGS;
            const reactSavedOn = Boolean(config.groups[group.jid]?.enabled);
            const reactUniversalOff = config.enabled === false;
            const reactOn = reactSavedOn && !reactUniversalOff;
            const delOn = Boolean(antiDeleteConfig.groups[group.jid]);
            const editOn = Boolean(antiEditConfig.groups[group.jid]);
            const greetCfg = groupGreetingsConfig.groups[group.jid];
            const greetUniversalOff = !groupGreetingsConfig.masterEnabled;
            const welcomeSavedOn = isGroupGreetingFullyEnabled({
              masterEnabled: true,
              isAdmin: group.isAdmin,
              settings: greetCfg,
              action: 'join',
            });
            const goodbyeSavedOn = isGroupGreetingFullyEnabled({
              masterEnabled: true,
              isAdmin: group.isAdmin,
              settings: greetCfg,
              action: 'leave',
            });
            const welcomeOn = welcomeSavedOn && !greetUniversalOff;
            const goodbyeOn = goodbyeSavedOn && !greetUniversalOff;
            const autoReplyOn = Boolean(autoReplyEnabled && autoReplyRuleCount > 0);
            const warnCount = Object.values(
              groupSecurityConfig.warnings[group.jid] ?? {}
            ).reduce((s, n) => s + n, 0);

            const indicators: Array<{ label: string; on: boolean; paused?: boolean }> = [
              { label: 'Anti-Link', on: Boolean(sec.antiLinkEnabled) },
              { label: 'Anti-Spam', on: Boolean(sec.antiSpamEnabled) },
              { label: 'Anti-Edit', on: editOn },
              { label: 'Anti-Delete', on: delOn },
              { label: 'Anti-Bot', on: Boolean(sec.antiBotEnabled) },
              { label: 'Anti-Status', on: Boolean(sec.antiStatusEnabled) },
              {
                label: 'Welcome',
                on: welcomeOn,
                paused: welcomeSavedOn && greetUniversalOff,
              },
              {
                label: 'Goodbye',
                on: goodbyeOn,
                paused: goodbyeSavedOn && greetUniversalOff,
              },
              {
                label: 'Auto-React',
                on: reactOn,
                paused: reactSavedOn && reactUniversalOff,
              },
              { label: 'Auto-Reply', on: autoReplyOn },
            ];

            return (
              <button
                key={group.jid}
                type="button"
                data-testid={`group-card-${group.jid}`}
                onClick={() => setSelectedJid(group.jid)}
                className="w-full text-left rounded-2xl bg-[#12121A] hover:bg-[#181824] border border-white/[0.08]/75 hover:border-[#8B5CF6]/35 p-4 transition-all flex items-start gap-4 group"
              >
                <div className="relative shrink-0">
                  <GroupAvatar group={group} size="md" />
                  <span
                    aria-hidden="true"
                    title={connected ? 'Live' : 'Offline'}
                    className={`absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full border-2 border-[#12121A] ${
                      connected ? 'bg-emerald-400' : 'bg-rose-500'
                    }`}
                  />
                </div>

                <div className="min-w-0 flex-1 space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <h2 className="text-[15px] font-semibold text-zinc-100 truncate leading-snug">
                      {group.subject}
                    </h2>
                    <ChevronRight
                      className="w-4 h-4 text-zinc-500 group-hover:text-[#A78BFA] shrink-0 mt-0.5 transition-colors"
                      aria-hidden="true"
                    />
                  </div>

                  <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-400 tabular-nums">
                    <span className="inline-flex items-center gap-1">
                      <Users className="w-3.5 h-3.5 text-zinc-500" aria-hidden="true" />
                      {group.participantCount} members
                    </span>
                    <RoleBadge group={group} />
                    <span className="font-mono text-[10px] text-zinc-500">
                      Max {sec.warnLimit} warn{sec.warnLimit === 1 ? '' : 's'}
                    </span>
                    {warnCount > 0 && (
                      <span className="font-mono text-[10px] text-amber-300">
                        {warnCount} active
                      </span>
                    )}
                  </div>

                  <div
                    className="grid grid-cols-2 sm:grid-cols-5 gap-1.5 pt-1"
                    data-testid={`group-card-indicators-${group.jid}`}
                  >
                    {indicators.map((item) => (
                      <span
                        key={item.label}
                        title={item.paused ? 'Universal switch is OFF in Bot — saved as ON' : undefined}
                        className={`inline-flex items-center justify-between gap-1 px-2 py-0.5 rounded-md text-[10px] font-mono leading-tight ${
                          item.paused
                            ? 'bg-zinc-800/75 text-zinc-400 opacity-75'
                            : item.on
                            ? 'bg-emerald-500/15 text-emerald-300'
                            : 'bg-white/[0.04] text-zinc-500'
                        }`}
                      >
                        <span className="truncate">{item.label}</span>
                        <span className="font-bold shrink-0">
                          {item.paused || item.on ? 'ON' : 'OFF'}
                        </span>
                      </span>
                    ))}
                  </div>
                </div>
              </button>
            );
          })}

          {sortedFilteredGroups.length > visibleCount && (
            <div className="pt-1 flex justify-center">
              <button
                type="button"
                onClick={() => setVisibleCount((prev) => prev + GROUPS_PAGE_SIZE)}
                className="min-h-[40px] px-5 py-2 text-xs font-semibold rounded-xl bg-[#12121A] hover:bg-[#181824] border border-white/[0.12] hover:border-[#8B5CF6]/45 text-[#C4B5FD] transition-colors tabular-nums"
              >
                Show more groups ({sortedFilteredGroups.length - visibleCount} remaining)
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
});

interface GroupDetailsPageProps {
  group: WhatsAppGroupSummary;
  connected: boolean;
  detailsLoading: boolean;
  connectedAdminJid: string;
  globalAutoReactEnabled: boolean;
  autoReactConfig: { enabled: boolean; mode: AutoReactMode };
  antiDeleteOn: boolean;
  antiEditOn: boolean;
  groupGreetingsConfig: GroupGreetingsConfig;
  greetingLogs: GreetingLogEntry[];
  groupSecurityConfig: GroupSecurityConfig;
  mutedMembers: MutedMemberRecord[];
  actionError: string | null;
  onBack: () => void;
  onRefreshDetails: () => Promise<void>;
  onUpdateAutoReact: (patch: { enabled?: boolean; mode?: AutoReactMode }) => void;
  onUpdateAntiDelete: (enabled: boolean) => void;
  onUpdateAntiEdit: (enabled: boolean) => void;
  onUpdateGreeting: (patch: Partial<GroupGreetingSettings>) => Promise<boolean>;
  onTestGreeting?: (action: GreetingAction) => Promise<{ ok: boolean; error?: string }>;
  onUpdateSecurity: (patch: Partial<GroupSecuritySettings>) => Promise<boolean>;
  onUpdateModerationPolicy: (patch: Partial<UnifiedModerationPolicy>) => Promise<void>;
  onClearWarnings: (member?: string) => Promise<void>;
  onUnmuteMembers: (canonicalKeys?: string[]) => Promise<boolean>;
}

function GroupDetailsPage({
  group,
  connected,
  detailsLoading,
  connectedAdminJid,
  globalAutoReactEnabled,
  autoReactConfig,
  antiDeleteOn,
  antiEditOn,
  groupGreetingsConfig,
  greetingLogs,
  groupSecurityConfig,
  mutedMembers,
  actionError,
  onBack,
  onRefreshDetails,
  onUpdateAutoReact,
  onUpdateAntiDelete,
  onUpdateAntiEdit,
  onUpdateGreeting,
  onTestGreeting,
  onUpdateSecurity,
  onUpdateModerationPolicy,
  onClearWarnings,
  onUnmuteMembers,
}: GroupDetailsPageProps) {
  const sec = groupSecurityConfig.groups[group.jid] ?? DEFAULT_GROUP_SECURITY_SETTINGS;
  const policy = groupSecurityConfig.policy ?? DEFAULT_UNIFIED_MODERATION_POLICY;
  const greetingSettings =
    groupGreetingsConfig.groups[group.jid] ?? createDefaultGroupGreetingSettings();
  const claim = groupGreetingsConfig.claims[group.jid];
  const claimedByOther = Boolean(
    claim &&
      connectedAdminJid &&
      normalizeAdminJid(claim.adminJid) !== normalizeAdminJid(connectedAdminJid)
  );
  const warnMap = groupSecurityConfig.warnings?.[group.jid] ?? {};
  const warnEntries = Object.entries(warnMap);
  const groupHistory = normalizeWarningHistory(
    groupSecurityConfig.warningHistory,
    group.jid
  ).filter((h) => h.groupJid === group.jid);
  const allowedDomains = Array.isArray(sec.allowedDomains) ? sec.allowedDomains : [];

  const [domainsInput, setDomainsInput] = useState(allowedDomains.join(', '));
  const [savingDomains, setSavingDomains] = useState(false);
  const [domainsFeedback, setDomainsFeedback] = useState<{ ok: boolean; message: string } | null>(null);
  const [warnLimitDraft, setWarnLimitDraft] = useState(
    Math.max(2, Math.min(20, sec.warnLimit ?? 3))
  );
  const [savingWarnLimit, setSavingWarnLimit] = useState(false);
  const [warnLimitSaved, setWarnLimitSaved] = useState(false);
  const warnSyncTimerRef = useRef<number | null>(null);
  const [unmutingKey, setUnmutingKey] = useState<string | null>(null);
  const [inlineError, setInlineError] = useState<string | null>(null);
  const [welcomeDraft, setWelcomeDraft] = useState(greetingSettings.welcomeTemplate);
  const [goodbyeDraft, setGoodbyeDraft] = useState(greetingSettings.goodbyeTemplate);
  const [welcomeOnDraft, setWelcomeOnDraft] = useState(
    Boolean(greetingSettings.enabled && greetingSettings.welcomeEnabled)
  );
  const [goodbyeOnDraft, setGoodbyeOnDraft] = useState(
    Boolean(greetingSettings.enabled && greetingSettings.goodbyeEnabled)
  );
  const [batchDraftText, setBatchDraftText] = useState(String(greetingSettings.batchWindowSeconds ?? 10));
  const [savingGreeting, setSavingGreeting] = useState(false);
  const [testingGreeting, setTestingGreeting] = useState<GreetingAction | null>(null);
  const [greetingTestStatus, setGreetingTestStatus] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);
  const domainsDirtyRef = useRef(false);
  const greetingsDirtyRef = useRef(false);
  const lastGroupJidRef = useRef(group.jid);
  const latestGroupGreetingLog = useMemo(
    () => greetingLogs.find((entry) => entry.groupJid === group.jid) ?? null,
    [greetingLogs, group.jid]
  );

  // Reset all drafts when switching to a different group
  useEffect(() => {
    if (lastGroupJidRef.current !== group.jid) {
      lastGroupJidRef.current = group.jid;
      domainsDirtyRef.current = false;
      greetingsDirtyRef.current = false;
      setInlineError(null);
      setDomainsFeedback(null);
      setGreetingTestStatus(null);
      setDomainsInput((Array.isArray(sec.allowedDomains) ? sec.allowedDomains : []).join(', '));
      setWarnLimitDraft(Math.max(2, Math.min(20, sec.warnLimit ?? 3)));
      setWelcomeDraft(greetingSettings.welcomeTemplate);
      setGoodbyeDraft(greetingSettings.goodbyeTemplate);
      setWelcomeOnDraft(Boolean(greetingSettings.enabled && greetingSettings.welcomeEnabled));
      setGoodbyeOnDraft(Boolean(greetingSettings.enabled && greetingSettings.goodbyeEnabled));
      setBatchDraftText(String(greetingSettings.batchWindowSeconds ?? 10));
    }
  }, [
    group.jid,
    sec.allowedDomains,
    sec.warnLimit,
    greetingSettings.enabled,
    greetingSettings.welcomeTemplate,
    greetingSettings.goodbyeTemplate,
    greetingSettings.welcomeEnabled,
    greetingSettings.goodbyeEnabled,
    greetingSettings.batchWindowSeconds,
  ]);

  useEffect(() => {
    if (domainsDirtyRef.current) return;
    setDomainsInput((Array.isArray(sec.allowedDomains) ? sec.allowedDomains : []).join(', '));
  }, [group.jid, sec.allowedDomains]);

  useEffect(() => {
    setWarnLimitDraft(Math.max(2, Math.min(20, sec.warnLimit ?? 3)));
  }, [group.jid, sec.warnLimit]);

  useEffect(() => {
    return () => {
      if (warnSyncTimerRef.current !== null) {
        window.clearTimeout(warnSyncTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (greetingsDirtyRef.current) return;
    setWelcomeDraft(greetingSettings.welcomeTemplate);
    setGoodbyeDraft(greetingSettings.goodbyeTemplate);
    setWelcomeOnDraft(Boolean(greetingSettings.enabled && greetingSettings.welcomeEnabled));
    setGoodbyeOnDraft(Boolean(greetingSettings.enabled && greetingSettings.goodbyeEnabled));
    setBatchDraftText(String(greetingSettings.batchWindowSeconds ?? 10));
  }, [
    group.jid,
    greetingSettings.enabled,
    greetingSettings.welcomeTemplate,
    greetingSettings.goodbyeTemplate,
    greetingSettings.welcomeEnabled,
    greetingSettings.goodbyeEnabled,
    greetingSettings.batchWindowSeconds,
  ]);

  const createdDate = group.creation
    ? new Date(group.creation * 1000).toLocaleDateString()
    : 'Unknown';
  const groupAge = formatGroupAge(group.creation);
  const disappearingLabel =
    group.ephemeralDuration && group.ephemeralDuration > 0
      ? `${Math.round(group.ephemeralDuration / 86400)} days`
      : 'Off';

  return (
    <div className="space-y-4">
      {/* Back Header */}
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={onBack}
          className="min-h-[40px] inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold rounded-xl bg-[#12121A] hover:bg-[#181824] border border-white/[0.08] text-zinc-100 transition-colors"
        >
          <ArrowLeft className="w-4 h-4" aria-hidden="true" />
          Back to Groups
        </button>

        <button
          type="button"
          disabled={!connected || detailsLoading}
          onClick={() => void onRefreshDetails()}
          className="min-h-[40px] inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-xl bg-[#12121A] hover:bg-[#181824] border border-white/[0.08] text-[#A78BFA] disabled:opacity-50"
        >
          <RefreshCw
            className={`w-3.5 h-3.5 ${detailsLoading ? 'animate-spin' : ''}`}
            aria-hidden="true"
          />
          Refresh Live
        </button>
      </div>

      {(inlineError || actionError) && (
        <div
          role="alert"
          className="rounded-xl bg-rose-500/10 border border-rose-500/30 px-3.5 py-2.5 flex items-start gap-2 text-xs text-rose-200"
        >
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" aria-hidden="true" />
          <span>{inlineError || actionError}</span>
        </div>
      )}

      {/* Hero Group Information Card */}
      <section className="rounded-2xl bg-[#12121A] border border-white/[0.08] transition-colors p-5 space-y-4">
        <div className="flex items-start gap-4">
          <GroupAvatar group={group} size="lg" />
          <div className="min-w-0 flex-1 space-y-1.5">
            <h1 className="text-lg font-semibold text-zinc-100 leading-tight break-words">
              {group.subject}
            </h1>
            <p className="text-[11px] font-mono text-zinc-500 break-all">{group.jid}</p>
            <div className="flex flex-wrap items-center gap-2 pt-0.5">
              <RoleBadge group={group} />
              <span className="text-xs text-zinc-400 tabular-nums">
                {group.participantCount} members · {group.adminCount ?? group.admins?.length ?? 0} admins
              </span>
            </div>
          </div>
        </div>

        {group.description && (
          <div className="rounded-xl bg-[#0E0E15] border border-white/[0.07] p-3 text-xs text-zinc-300 leading-relaxed whitespace-pre-wrap">
            {group.description}
          </div>
        )}

        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 text-xs">
          <div className="rounded-xl bg-[#0E0E15] border border-white/[0.07] p-3">
            <p className="text-[10px] font-mono uppercase text-zinc-500">Creator / Owner</p>
            <p className="mt-1 font-medium text-zinc-200 truncate">
              {group.ownerName || formatReadablePhone(group.owner)}
            </p>
          </div>
          <div className="rounded-xl bg-[#0E0E15] border border-white/[0.07] p-3">
            <p className="text-[10px] font-mono uppercase text-zinc-500">Created &amp; Age</p>
            <p className="mt-1 font-medium text-zinc-200 tabular-nums">
              {createdDate} · {groupAge}
            </p>
          </div>
          <div className="rounded-xl bg-[#0E0E15] border border-white/[0.07] p-3">
            <p className="text-[10px] font-mono uppercase text-zinc-500">Messaging</p>
            <p className="mt-1 font-medium text-zinc-200">
              {group.announce ? 'Admins only' : 'All members'}
            </p>
          </div>
          <div className="rounded-xl bg-[#0E0E15] border border-white/[0.07] p-3">
            <p className="text-[10px] font-mono uppercase text-zinc-500">Edit Group Info</p>
            <p className="mt-1 font-medium text-zinc-200">
              {group.restrict ? 'Admins only' : 'All members'}
            </p>
          </div>
          <div className="rounded-xl bg-[#0E0E15] border border-white/[0.07] p-3">
            <p className="text-[10px] font-mono uppercase text-zinc-500">Join Approval</p>
            <p className="mt-1 font-medium text-zinc-200">
              {group.joinApprovalMode ? 'Required' : 'Off'}
            </p>
          </div>
          <div className="rounded-xl bg-[#0E0E15] border border-white/[0.07] p-3">
            <p className="text-[10px] font-mono uppercase text-zinc-500">Disappearing Timer</p>
            <p className="mt-1 font-medium text-zinc-200 inline-flex items-center gap-1">
              <Clock className="w-3 h-3 text-zinc-500" aria-hidden="true" />
              {disappearingLabel}
            </p>
          </div>
        </div>

        {group.admins && group.admins.length > 0 && (
          <div className="space-y-1.5">
            <p className="text-[11px] font-semibold text-zinc-300">
              Administrators ({group.admins.length})
            </p>
            <div className="flex flex-wrap gap-1.5">
              {group.admins.map((admin) => (
                <span
                  key={admin.jid}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] bg-[#0E0E15] border border-white/[0.08] text-zinc-300"
                >
                  {admin.role === 'owner' && (
                    <Crown className="w-3 h-3 text-amber-300" aria-hidden="true" />
                  )}
                  <span className="truncate max-w-[160px]">{admin.name}</span>
                </span>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* Permission Banner for Non-Admins */}
      {!group.isAdmin && (
        <div className="rounded-xl bg-amber-500/10 border border-amber-500/30 px-4 py-3 flex items-start gap-2.5 text-xs text-amber-200">
          <Lock className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
          <div className="space-y-0.5">
            <p className="font-semibold">Ordinary Member — Moderation Unavailable</p>
            <p className="text-amber-200/80">
              Your linked WhatsApp account is not an administrator in this group. Anti-Link, Anti-Spam, Anti-Bot, Anti-Status, and Welcome/Goodbye require admin permissions. Silent Anti-Delete and Anti-Edit remain available for your own private recovery.
            </p>
          </div>
        </div>
      )}

      {/* Group Automation */}
      <section className="rounded-2xl bg-[#12121A] border border-white/[0.08] transition-colors p-4 space-y-4">
        <div className="flex items-center gap-2">
          <Sparkles className="w-4 h-4 text-[#A78BFA]" aria-hidden="true" />
          <h2 className="text-sm font-semibold text-zinc-100">Group Automation</h2>
        </div>

        {/* Auto-React */}
        <div
          className={`rounded-xl bg-[#0E0E15] border border-white/[0.07] p-3.5 space-y-2.5 transition-opacity ${
            !globalAutoReactEnabled ? 'opacity-55' : ''
          }`}
        >
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-xs font-semibold text-zinc-200">Auto-React</p>
              <p className="text-[11px] text-zinc-400">
                {globalAutoReactEnabled
                  ? autoReactConfig.enabled
                    ? 'Active in this group. Choose which messages get a random emoji from your pool.'
                    : 'Turn ON to enable Auto-React for this group, then choose All or Reply/@.'
                  : 'Universal Group Auto-React is OFF in Bot — your saved setting is locked until you turn it back ON.'}
              </p>
            </div>
            <ToggleSwitch
              checked={autoReactConfig.enabled}
              disabled={!globalAutoReactEnabled}
              onChange={(next) => onUpdateAutoReact({ enabled: next })}
              label="Auto-React"
              size="md"
              testId="toggle-auto-react"
            />
          </div>

          {!globalAutoReactEnabled && (
            <p className="text-[11px] text-amber-300">
              Universal is OFF — cannot toggle right now. Saved state: {autoReactConfig.enabled ? 'ON' : 'OFF'}.
            </p>
          )}

          {globalAutoReactEnabled && autoReactConfig.enabled && (
            <div className="pt-2 border-t border-white/[0.07] flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] text-zinc-400">React to:</span>
              <div className="inline-flex rounded-lg p-0.5 bg-[#12121A] border border-white/[0.08]">
                <button
                  type="button"
                  onClick={() => onUpdateAutoReact({ mode: 'all' })}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded-md ${
                    autoReactConfig.mode === 'all'
                      ? 'bg-[#181824] text-[#A78BFA]'
                      : 'text-zinc-500'
                  }`}
                >
                  <MessageSquare className="w-3 h-3" aria-hidden="true" />
                  All Messages
                </button>
                <button
                  type="button"
                  onClick={() => onUpdateAutoReact({ mode: 'reply_or_mention' })}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded-md ${
                    autoReactConfig.mode === 'reply_or_mention'
                      ? 'bg-[#181824] text-[#A78BFA]'
                      : 'text-zinc-500'
                  }`}
                >
                  <AtSign className="w-3 h-3" aria-hidden="true" />
                  Reply / @Mention
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Auto Welcome / Goodbye */}
        <div className="rounded-xl bg-[#0E0E15] border border-white/[0.07] p-3.5 space-y-3">
          <div className="flex items-center gap-2 min-w-0">
            <UserPlus className="w-4 h-4 text-[#A78BFA] shrink-0" aria-hidden="true" />
            <div>
              <p className="text-xs font-semibold text-zinc-200">
                Welcome &amp; Goodbye
              </p>
              <p className="text-[11px] text-zinc-400">
                Supports <span className="font-mono text-zinc-300">{'{mentions}'}</span> and{' '}
                <span className="font-mono text-zinc-300">{'{group}'}</span> placeholders.
              </p>
            </div>
          </div>

          {!groupGreetingsConfig.masterEnabled && (
            <p className="text-[11px] text-amber-300">
              Universal Group Greetings is OFF in Bot — your saved settings remain visible below, greyed out and locked until you turn it back ON.
            </p>
          )}
          {claimedByOther && claim && (
            <p className="text-[11px] text-amber-300">
              Already managed by admin {claim.adminName}.
            </p>
          )}

          {group.isAdmin && !claimedByOther && (
            <div
              className={`space-y-2.5 pt-1 border-t border-white/[0.07] transition-opacity ${
                !groupGreetingsConfig.masterEnabled ? 'opacity-55' : ''
              }`}
            >
              <div className="flex flex-wrap items-center gap-3">
                <div className="inline-flex items-center gap-2 rounded-lg bg-[#12121A] border border-white/[0.08] px-2.5 py-1.5">
                  <span className="text-[11px] font-medium text-zinc-300">Welcome</span>
                  <ToggleSwitch
                    checked={welcomeOnDraft}
                    size="sm"
                    disabled={!groupGreetingsConfig.masterEnabled}
                    label="Welcome message"
                    testId="toggle-welcome"
                    onChange={(next) => {
                      const prev = welcomeOnDraft;
                      setWelcomeOnDraft(next);
                      setInlineError(null);
                      void onUpdateGreeting({
                        enabled: next || goodbyeOnDraft,
                        welcomeEnabled: next,
                        goodbyeEnabled: goodbyeOnDraft,
                      })
                        .then((ok) => {
                          if (!ok) {
                            setWelcomeOnDraft(prev);
                            setInlineError('Could not update Welcome message. Please try again.');
                          }
                        })
                        .catch(() => {
                          setWelcomeOnDraft(prev);
                          setInlineError('Network error while updating Welcome message.');
                        });
                    }}
                  />
                </div>
                <div className="inline-flex items-center gap-2 rounded-lg bg-[#12121A] border border-white/[0.08] px-2.5 py-1.5">
                  <span className="text-[11px] font-medium text-zinc-300">Goodbye</span>
                  <ToggleSwitch
                    checked={goodbyeOnDraft}
                    size="sm"
                    disabled={!groupGreetingsConfig.masterEnabled}
                    label="Goodbye message"
                    testId="toggle-goodbye"
                    onChange={(next) => {
                      const prev = goodbyeOnDraft;
                      setGoodbyeOnDraft(next);
                      setInlineError(null);
                      void onUpdateGreeting({
                        enabled: welcomeOnDraft || next,
                        welcomeEnabled: welcomeOnDraft,
                        goodbyeEnabled: next,
                      })
                        .then((ok) => {
                          if (!ok) {
                            setGoodbyeOnDraft(prev);
                            setInlineError('Could not update Goodbye message. Please try again.');
                          }
                        })
                        .catch(() => {
                          setGoodbyeOnDraft(prev);
                          setInlineError('Network error while updating Goodbye message.');
                        });
                    }}
                  />
                </div>
                <label className="ml-auto inline-flex items-center gap-1.5 text-[11px] font-mono text-zinc-400">
                  <span>Batch</span>
                  <input
                    type="number"
                    min={5}
                    max={600}
                    value={batchDraftText}
                    onChange={(e) => {
                      greetingsDirtyRef.current = true;
                      setBatchDraftText(e.target.value);
                    }}
                    onBlur={() => {
                      const n = Math.floor(Number(batchDraftText));
                      const clamped = Number.isFinite(n) && n > 0 ? Math.max(5, Math.min(600, n)) : 10;
                      setBatchDraftText(String(clamped));
                    }}
                    className="w-16 px-2 py-1 rounded-lg bg-[#12121A] border border-white/[0.08] text-zinc-200 tabular-nums"
                  />
                  <span>s</span>
                </label>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <label className="space-y-1">
                  <span className="text-[10px] font-mono uppercase text-zinc-500">
                    Welcome Message
                  </span>
                  <input
                    type="text"
                    value={welcomeDraft}
                    onChange={(e) => {
                      greetingsDirtyRef.current = true;
                      setWelcomeDraft(e.target.value);
                    }}
                    className="w-full min-h-[38px] px-3 py-1.5 text-xs rounded-lg bg-[#12121A] border border-white/[0.08] text-zinc-100 focus:outline-none focus:border-[#8B5CF6]"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[10px] font-mono uppercase text-zinc-500">
                    Goodbye Message
                  </span>
                  <input
                    type="text"
                    value={goodbyeDraft}
                    onChange={(e) => {
                      greetingsDirtyRef.current = true;
                      setGoodbyeDraft(e.target.value);
                    }}
                    className="w-full min-h-[38px] px-3 py-1.5 text-xs rounded-lg bg-[#12121A] border border-white/[0.08] text-zinc-100 focus:outline-none focus:border-[#8B5CF6]"
                  />
                </label>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  {onTestGreeting && (
                    <>
                      <button
                        type="button"
                        disabled={!connected || testingGreeting !== null}
                        onClick={async () => {
                          setTestingGreeting('join');
                          setGreetingTestStatus(null);
                          try {
                            const res = await onTestGreeting('join');
                            setGreetingTestStatus(
                              res.ok
                                ? { ok: true, message: 'Test Welcome sent to group.' }
                                : { ok: false, message: res.error || 'Test Welcome failed.' }
                            );
                          } finally {
                            setTestingGreeting(null);
                          }
                        }}
                        className="min-h-[34px] px-3 py-1 text-[11px] font-medium rounded-lg bg-[#181824] hover:bg-[#232336] border border-white/[0.10] disabled:opacity-45 text-zinc-200 transition-colors"
                      >
                        {testingGreeting === 'join' ? 'Sending...' : 'Test Welcome'}
                      </button>
                      <button
                        type="button"
                        disabled={!connected || testingGreeting !== null}
                        onClick={async () => {
                          setTestingGreeting('leave');
                          setGreetingTestStatus(null);
                          try {
                            const res = await onTestGreeting('leave');
                            setGreetingTestStatus(
                              res.ok
                                ? { ok: true, message: 'Test Goodbye sent to group.' }
                                : { ok: false, message: res.error || 'Test Goodbye failed.' }
                            );
                          } finally {
                            setTestingGreeting(null);
                          }
                        }}
                        className="min-h-[34px] px-3 py-1 text-[11px] font-medium rounded-lg bg-[#181824] hover:bg-[#232336] border border-white/[0.10] disabled:opacity-45 text-zinc-200 transition-colors"
                      >
                        {testingGreeting === 'leave' ? 'Sending...' : 'Test Goodbye'}
                      </button>
                    </>
                  )}
                </div>
                <button
                  type="button"
                  disabled={savingGreeting || !groupGreetingsConfig.masterEnabled}
                  onClick={async () => {
                    const parsedBatch = Math.floor(Number(batchDraftText));
                    const clampedBatch =
                      Number.isFinite(parsedBatch) && parsedBatch > 0
                        ? Math.max(5, Math.min(600, parsedBatch))
                        : 10;
                    setBatchDraftText(String(clampedBatch));
                    setSavingGreeting(true);
                    setGreetingTestStatus(null);
                    setInlineError(null);
                    try {
                      const ok = await onUpdateGreeting({
                        enabled: welcomeOnDraft || goodbyeOnDraft,
                        welcomeEnabled: welcomeOnDraft,
                        goodbyeEnabled: goodbyeOnDraft,
                        batchWindowSeconds: clampedBatch,
                        welcomeTemplate: welcomeDraft,
                        goodbyeTemplate: goodbyeDraft,
                      });
                      if (ok) {
                        greetingsDirtyRef.current = false;
                        setGreetingTestStatus({ ok: true, message: 'Greeting templates saved.' });
                      } else {
                        setGreetingTestStatus({ ok: false, message: 'Could not save templates.' });
                      }
                    } catch {
                      setGreetingTestStatus({ ok: false, message: 'Network error saving templates.' });
                    } finally {
                      setSavingGreeting(false);
                    }
                  }}
                  className="min-h-[36px] px-4 py-1.5 text-xs font-semibold rounded-lg bg-[#8B5CF6] hover:bg-[#7C3AED] disabled:opacity-50 text-white transition-colors"
                >
                  {savingGreeting ? 'Saving...' : 'Save Templates'}
                </button>
              </div>
              {greetingTestStatus && (
                <p
                  className={`text-[11px] font-mono ${
                    greetingTestStatus.ok ? 'text-emerald-400' : 'text-rose-400'
                  }`}
                >
                  {greetingTestStatus.message}
                </p>
              )}
              {latestGroupGreetingLog && (
                <div className="rounded-lg bg-[#0E0E15] border border-white/[0.06] px-2.5 py-1.5 text-[11px] text-zinc-400 flex items-center justify-between gap-2">
                  <span className="truncate">
                    Last {latestGroupGreetingLog.action === 'join' ? 'Welcome' : 'Goodbye'}:{' '}
                    <span
                      className={
                        latestGroupGreetingLog.status === 'sent'
                          ? 'text-emerald-400'
                          : latestGroupGreetingLog.status === 'error'
                          ? 'text-rose-400'
                          : 'text-amber-300'
                      }
                    >
                      {latestGroupGreetingLog.status}
                    </span>
                    {latestGroupGreetingLog.detail ? ` — ${latestGroupGreetingLog.detail}` : ''}
                  </span>
                  <span className="text-[10px] font-mono text-zinc-500 shrink-0">
                    {formatShortTime(latestGroupGreetingLog.timestamp)}
                  </span>
                </div>
              )}
            </div>
          )}
        </div>
      </section>

      {/* Group Protections (Moderation Shields + Silent Recovery) */}
      <section className="rounded-2xl bg-[#12121A] border border-white/[0.08] transition-colors p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Shield className="w-4 h-4 text-rose-400" aria-hidden="true" />
            <h2 className="text-sm font-semibold text-zinc-100">Anti Protections</h2>
          </div>
          <span className="text-[10px] font-mono text-zinc-400">
            Group max: {sec.warnLimit} warns
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          {(
            [
              {
                key: 'antiLinkEnabled' as const,
                title: 'Anti-Link',
                desc: 'Deletes prohibited links without reposting them and adds 1 shared warning.',
                on: sec.antiLinkEnabled,
                adminOnly: true,
              },
              {
                key: 'antiSpamEnabled' as const,
                title: 'Anti-Spam',
                desc: 'Fixed 10s rule: deletes repeated or rapid spam and adds 1 shared warning (removed if spam continues during cleanup).',
                on: sec.antiSpamEnabled,
                adminOnly: true,
              },
              {
                key: 'antiBotEnabled' as const,
                title: 'Anti-Bot',
                desc: 'Deletes .bot / .command messages, quoted bot commands, automated bot IDs, and bot-like messages, then adds 1 shared warning.',
                on: sec.antiBotEnabled,
                adminOnly: true,
              },
              {
                key: 'antiStatusEnabled' as const,
                title: 'Anti-Status',
                desc: 'Detects group status mentions and adds 1 shared warning privately.',
                on: sec.antiStatusEnabled,
                adminOnly: true,
              },
              {
                key: 'muteEnabled' as const,
                title: 'Mute System',
                desc: 'Pauses or resumes .mute enforcement without clearing the saved muted list.',
                on: sec.muteEnabled !== false,
                adminOnly: true,
              },
            ]
          ).map((item) => (
            <div
              key={item.key}
              className="rounded-xl bg-[#0E0E15] border border-white/[0.07] p-3 flex items-start justify-between gap-3"
            >
              <div className="space-y-0.5 min-w-0">
                <p className="text-xs font-semibold text-zinc-100">{item.title}</p>
                <p className="text-[11px] text-zinc-400 leading-snug">{item.desc}</p>
              </div>
              <ToggleSwitch
                checked={item.on}
                disabled={item.adminOnly && !group.isAdmin}
                onChange={(next) => void onUpdateSecurity({ [item.key]: next })}
                label={item.title}
                size="md"
                testId={`toggle-${item.key}`}
              />
            </div>
          ))}
        </div>

        {/* Allowed Domains for Anti-Link */}
        <div className="rounded-xl bg-[#0E0E15] border border-white/[0.07] p-3 space-y-2">
          <p className="text-xs font-semibold text-zinc-200">
            Anti-Link Allowed Domains
          </p>
          <div className="flex gap-2">
            <input
              type="text"
              disabled={!group.isAdmin}
              value={domainsInput}
              onChange={(e) => {
                domainsDirtyRef.current = true;
                setDomainsFeedback(null);
                setDomainsInput(e.target.value);
              }}
              placeholder="e.g. youtube.com, github.com"
              className="flex-1 min-w-0 min-h-[36px] px-3 py-1.5 text-xs rounded-lg bg-[#12121A] border border-white/[0.08] text-zinc-100 placeholder:text-zinc-600 disabled:opacity-50"
            />
            <button
              type="button"
              disabled={!group.isAdmin || savingDomains}
              onClick={async () => {
                const parsed = domainsInput
                  .split(',')
                  .map((s) => s.trim())
                  .filter(Boolean);
                setSavingDomains(true);
                setDomainsFeedback(null);
                try {
                  const ok = await onUpdateSecurity({ allowedDomains: parsed });
                  if (ok) {
                    domainsDirtyRef.current = false;
                    setDomainsFeedback({ ok: true, message: 'Allowed domains saved.' });
                  } else {
                    setDomainsFeedback({ ok: false, message: 'Could not save allowed domains.' });
                  }
                } catch {
                  setDomainsFeedback({ ok: false, message: 'Network error saving domains.' });
                } finally {
                  setSavingDomains(false);
                }
              }}
              className="min-h-[36px] px-3 py-1.5 text-xs font-semibold rounded-lg bg-[#181824] hover:bg-[#222233] text-[#A78BFA] border border-white/[0.12] disabled:opacity-40"
            >
              {savingDomains ? 'Saving...' : 'Save'}
            </button>
          </div>
          {domainsFeedback && (
            <p className={`text-[11px] font-mono ${domainsFeedback.ok ? 'text-emerald-400' : 'text-rose-400'}`}>
              {domainsFeedback.message}
            </p>
          )}
        </div>

        {/* Silent Recovery Features (Separate from moderation shields) */}
        <div className="pt-2 border-t border-white/[0.07] grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <div className="rounded-xl bg-[#0E0E15] border border-[#8B5CF6]/20 p-3 flex items-start justify-between gap-3">
            <div className="space-y-0.5 min-w-0">
              <p className="text-xs font-semibold text-[#C4B5FD] inline-flex items-center gap-1.5">
                <EyeOff className="w-3.5 h-3.5" aria-hidden="true" />
                Anti-Delete (Private)
              </p>
              <p className="text-[11px] text-zinc-400">
                Silently preserves deleted messages for your account only. Never warns or reposts.
              </p>
            </div>
            <ToggleSwitch
              checked={antiDeleteOn}
              onChange={(next) => onUpdateAntiDelete(next)}
              label="Anti-Delete"
              size="md"
              testId="toggle-anti-delete"
            />
          </div>

          <div className="rounded-xl bg-[#0E0E15] border border-amber-500/20 p-3 flex items-start justify-between gap-3">
            <div className="space-y-0.5 min-w-0">
              <p className="text-xs font-semibold text-amber-300 inline-flex items-center gap-1.5">
                <FilePenLine className="w-3.5 h-3.5" aria-hidden="true" />
                Anti-Edit (Private)
              </p>
              <p className="text-[11px] text-zinc-400">
                Silently saves original text before edits for owner inspection. Never warns or reposts.
              </p>
            </div>
            <ToggleSwitch
              checked={antiEditOn}
              onChange={(next) => onUpdateAntiEdit(next)}
              label="Anti-Edit"
              size="md"
              testId="toggle-anti-edit"
            />
          </div>
        </div>
      </section>

      {/* Unified Warning Management */}
      <section className="rounded-2xl bg-[#12121A] border border-white/[0.08] transition-colors p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-amber-400" aria-hidden="true" />
            <div>
              <h2 className="text-sm font-semibold text-zinc-100">
                Unified Warning Management
              </h2>
              <p className="text-[11px] text-zinc-400">
                One shared counter for Anti-Link, Anti-Spam, Anti-Bot, Anti-Status &amp; .warn.
              </p>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 w-full sm:w-auto sm:min-w-[260px]">
            <div className="flex items-center justify-between gap-2 text-xs font-mono text-zinc-300">
              <span>Max Warns</span>
              <span className="inline-flex items-center gap-1.5">
                <strong className="text-sm text-[#C4B5FD] tabular-nums">{warnLimitDraft}</strong>
                {savingWarnLimit && (
                  <span className="text-[10px] text-zinc-400">Syncing…</span>
                )}
                {!savingWarnLimit && warnLimitSaved && (
                  <span className="text-[10px] text-emerald-400">Synced</span>
                )}
              </span>
            </div>
            <input
              type="range"
              min={2}
              max={20}
              step={1}
              aria-label="Max warnings limit (2 to 20)"
              disabled={!group.isAdmin}
              value={warnLimitDraft}
              onChange={(e) => {
                const next = Math.max(2, Math.min(20, Math.floor(Number(e.target.value) || 3)));
                setWarnLimitDraft(next);
                setWarnLimitSaved(false);
                if (!group.isAdmin) return;
                if (warnSyncTimerRef.current !== null) {
                  window.clearTimeout(warnSyncTimerRef.current);
                }
                warnSyncTimerRef.current = window.setTimeout(() => {
                  setSavingWarnLimit(true);
                  void onUpdateSecurity({ warnLimit: next })
                    .then((ok) => {
                      if (ok) {
                        setWarnLimitSaved(true);
                        window.setTimeout(() => setWarnLimitSaved(false), 1800);
                      }
                    })
                    .finally(() => setSavingWarnLimit(false));
                }, 260);
              }}
              className="w-full sm:w-44 h-2 rounded-full bg-zinc-800 accent-[#8B5CF6] cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
            />
            <div className="flex justify-between text-[10px] font-mono text-zinc-500 sm:hidden">
              <span>2</span>
              <span>20</span>
            </div>
          </div>
        </div>

        {!group.isAdmin && (
          <p className="text-[11px] text-amber-300/90 flex items-center gap-1.5">
            <Lock className="w-3 h-3 shrink-0" aria-hidden="true" />
            Admin permission is required to change max warnings or clear warnings for this group.
          </p>
        )}

        <div className="rounded-xl bg-[#0E0E15] border border-white/[0.07] p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="text-zinc-300">
            Active warned members: <strong className="font-mono text-amber-300">{warnEntries.length}</strong>
          </span>
          {warnEntries.length > 0 && (
            <button
              type="button"
              disabled={!group.isAdmin}
              onClick={() => void onClearWarnings()}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded-lg bg-amber-500/15 text-amber-200 border border-amber-500/35 hover:bg-amber-500/25 disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <RotateCcw className="w-3 h-3" aria-hidden="true" />
              Reset All Group Warnings
            </button>
          )}
        </div>

        {warnEntries.length > 0 ? (
          <div className="divide-y divide-white/[0.06] rounded-xl bg-[#0E0E15] border border-white/[0.07] overflow-hidden">
            {warnEntries.map(([memberJid, count]) => (
              <div
                key={memberJid}
                className="px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs"
              >
                <div className="min-w-0">
                  <p className="font-medium text-zinc-200 truncate">
                    {formatReadablePhone(memberJid)}
                  </p>
                  <p className="text-[11px] font-mono text-amber-300 tabular-nums">
                    {count} / {sec.warnLimit} warnings
                  </p>
                </div>
                {group.isAdmin ? (
                  <button
                    type="button"
                    onClick={() => void onClearWarnings(memberJid)}
                    className="px-2.5 py-1 text-[11px] font-medium rounded-lg bg-[#181824] hover:bg-[#222233] text-zinc-300 border border-white/[0.12] cursor-pointer"
                  >
                    Clear
                  </button>
                ) : (
                  <span className="inline-flex items-center gap-1 text-[10.5px] text-zinc-500">
                    <Lock className="w-3 h-3" aria-hidden="true" />
                    Admin only
                  </span>
                )}
              </div>
            ))}
          </div>
        ) : (
          <p className="text-xs text-zinc-500 flex items-center gap-1.5">
            <Info className="w-3.5 h-3.5" aria-hidden="true" />
            No active member warnings in this group.
          </p>
        )}

        {groupHistory.length > 0 && (
          <div className="space-y-1.5 pt-1">
            <p className="text-[11px] font-semibold text-zinc-300">Recent Moderation History</p>
            <div className="max-h-48 overflow-y-auto divide-y divide-white/[0.06] rounded-xl bg-[#0E0E15] border border-white/[0.07]">
              {groupHistory.slice(0, 15).map((entry) => (
                <div key={entry.id} className="px-3 py-2 text-[11px] flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <span className="font-mono text-amber-300 uppercase">{entry.source}</span>{' '}
                    <span className="text-zinc-200">{entry.memberName || formatReadablePhone(entry.memberJid)}</span>
                    <span className="text-zinc-500"> · {entry.totalWarnings}/{entry.maxWarnings} · {entry.reason}</span>
                  </div>
                  <span className="font-mono text-[10px] text-zinc-500 shrink-0">
                    {formatShortTime(entry.timestamp)}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* Group Mute Controls */}
      <section className="rounded-2xl bg-[#12121A] border border-white/[0.08] transition-colors p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <VolumeX className="w-4 h-4 text-[#A78BFA]" aria-hidden="true" />
            <div>
              <h2 className="text-sm font-semibold text-zinc-100">
                Group Mute Controls
              </h2>
              <p className="text-[11px] text-zinc-400">
                Timer-only mute (.mute @user 1–1000 min or indefinite). Messages are deleted instantly with no warning limit until unmuted or anti-spam steps in. Admins are never muted.
              </p>
            </div>
          </div>
        </div>

        <div className="rounded-xl bg-[#0E0E15] border border-white/[0.07] p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="text-zinc-300">
            Muted members: <strong className="font-mono text-[#C4B5FD]">{mutedMembers.length}</strong>
            {sec.muteEnabled === false && (
              <span className="ml-2 text-amber-300 font-medium">(Paused)</span>
            )}
          </span>
          {mutedMembers.length > 0 && group.isAdmin && (
            <button
              type="button"
              disabled={unmutingKey !== null}
              onClick={() => {
                setUnmutingKey('__all__');
                void onUnmuteMembers().finally(() => setUnmutingKey(null));
              }}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded-lg bg-[#8B5CF6]/15 text-[#C4B5FD] border border-[#8B5CF6]/35 hover:bg-[#8B5CF6]/25 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" aria-hidden="true" />
              {unmutingKey === '__all__' ? 'Unmuting…' : 'Unmute All'}
            </button>
          )}
        </div>

        {mutedMembers.length > 0 ? (
          <div className="divide-y divide-white/[0.06] rounded-xl bg-[#0E0E15] border border-white/[0.07] overflow-hidden">
            {mutedMembers.map((member) => {
              const remMs = getMuteRemainingMs(member);
              const durationText =
                member.durationMinutes === null
                  ? 'Indefinite'
                  : remMs !== null
                  ? member.frozenAsAdmin
                    ? `${formatMuteRemainingMs(remMs)} left (paused)`
                    : `${formatMuteRemainingMs(remMs)} left`
                  : `${member.durationMinutes} min`;
              const statusLabel = member.frozenAsAdmin
                ? 'Frozen (Admin)'
                : member.removedAt
                ? 'Removed'
                : 'In group';
              const statusClass = member.frozenAsAdmin
                ? 'text-sky-300 bg-sky-500/10 border-sky-500/25'
                : member.removedAt
                ? 'text-rose-300 bg-rose-500/10 border-rose-500/25'
                : 'text-emerald-300 bg-emerald-500/10 border-emerald-500/25';
              const label = member.displayName || formatReadablePhone(member.pnJid || member.lidJid);
              const phoneSub = member.pnJid ? formatReadablePhone(member.pnJid) : member.lidJid || member.canonicalKey;

              return (
                <div
                  key={member.canonicalKey}
                  className="px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="font-medium text-zinc-200 truncate">{label}</p>
                      <span className={`px-1.5 py-0.5 text-[10px] font-medium rounded border ${statusClass}`}>
                        {statusLabel}
                      </span>
                    </div>
                    <p className="text-[11px] font-mono text-zinc-400 tabular-nums truncate">
                      {phoneSub} · {durationText}
                    </p>
                  </div>
                  {group.isAdmin ? (
                    <button
                      type="button"
                      disabled={unmutingKey !== null}
                      onClick={() => {
                        setUnmutingKey(member.canonicalKey);
                        void onUnmuteMembers([member.canonicalKey]).finally(() => setUnmutingKey(null));
                      }}
                      className="px-2.5 py-1 text-[11px] font-medium rounded-lg bg-[#181824] hover:bg-[#222233] text-[#C4B5FD] border border-white/[0.12] disabled:opacity-40 cursor-pointer shrink-0"
                    >
                      {unmutingKey === member.canonicalKey ? 'Unmuting…' : 'Unmute'}
                    </button>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-[10.5px] text-zinc-500 shrink-0">
                      <Lock className="w-3 h-3" aria-hidden="true" />
                      Admin only
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <p className="text-xs text-zinc-500 flex items-center gap-1.5">
            <Info className="w-3.5 h-3.5" aria-hidden="true" />
            No muted members in this group. Use .mute @user or .mute 30 @user in WhatsApp.
          </p>
        )}
      </section>
    </div>
  );
}
