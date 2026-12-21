import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  ArrowLeft,
  ArrowUpDown,
  AtSign,
  ChevronDown,
  ChevronRight,
  Clock,
  Crown,
  EyeOff,
  FilePenLine,
  Info,
  Link2,
  Lock,
  MessageSquare,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  User,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import {
  MAX_AUTO_REACT_EMOJIS,
  type AutoReactConfig,
  type AutoReactLogEntry,
  type AutoReactMode,
  type WhatsAppGroupSummary,
  parseEmojiPool,
} from '../utils/autoReact';
import { type AntiDeleteConfig } from '../utils/antiDelete';
import { type AntiEditConfig } from '../utils/antiEdit';
import {
  type GroupGreetingSettings,
  type GroupGreetingsConfig,
  createDefaultGroupGreetingSettings,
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
import { formatReadablePhone, formatShortTime, getUserInitials } from '../types/whatsapp';
import { ToggleSwitch } from './ToggleSwitch';

const STARTER_EMOJIS = [
  '🔥', '😂', '❤️', '👍', '😍',
  '💯', '🙌', '👏', '✨', '🤩',
  '😎', '🥳', '💪', '🙏', '🎉',
  '⚡', '💎', '👑', '🚀', '🤝',
];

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
  groupSecurityConfig: GroupSecurityConfig;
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
  onUpdateGroupSecurity: (jid: string, patch: Partial<GroupSecuritySettings>) => Promise<boolean>;
  onUpdateModerationPolicy: (patch: Partial<UnifiedModerationPolicy>) => Promise<void>;
  onClearGroupWarnings: (jid: string, member?: string) => Promise<void>;
  onGoToPair: () => void;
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

export function GroupsTabView({
  connected,
  connectedAdminJid,
  config,
  groups,
  groupsLoading,
  groupsLastUpdatedAt,
  antiDeleteConfig,
  antiEditConfig,
  groupGreetingsConfig,
  groupSecurityConfig,
  autoReplyEnabled = false,
  autoReplyRuleCount = 0,
  actionError,
  onRefreshGroups,
  onFetchGroupDetails,
  onUpdateEmojis,
  onUpdateGroup,
  onBulkUpdateGroups,
  onUpdateAntiDeleteGroup,
  onBulkUpdateAntiDeleteGroups,
  onUpdateAntiEditGroup,
  onBulkUpdateAntiEditGroups,
  onUpdateGroupGreeting,
  onUpdateGroupSecurity,
  onUpdateModerationPolicy,
  onClearGroupWarnings,
  onGoToPair,
}: GroupsTabViewProps) {
  const [poolOpen, setPoolOpen] = useState(false);
  const [emojiInput, setEmojiInput] = useState('');
  const [emojiNotice, setEmojiNotice] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [groupFilter, setGroupFilter] = useState<GroupFilter>('all');
  const [groupSort, setGroupSort] = useState<GroupSort>('smart');
  const [selectedJid, setSelectedJid] = useState<string | null>(null);
  const [detailsLoading, setDetailsLoading] = useState(false);
  const [liveDetails, setLiveDetails] = useState<WhatsAppGroupSummary | null>(null);
  const [showBulk, setShowBulk] = useState(false);
  const [bulkBusyKey, setBulkBusyKey] = useState<'react' | 'antiDelete' | 'antiEdit' | null>(null);
  const [bulkFeedback, setBulkFeedback] = useState<{
    tone: 'success' | 'warning' | 'error';
    text: string;
  } | null>(null);
  const GROUPS_PAGE_SIZE = 20;
  const [visibleCount, setVisibleCount] = useState(GROUPS_PAGE_SIZE);

  useEffect(() => {
    setVisibleCount(GROUPS_PAGE_SIZE);
  }, [searchQuery, groupFilter, groupSort]);

  const policy = groupSecurityConfig.policy ?? DEFAULT_UNIFIED_MODERATION_POLICY;

  useEffect(() => {
    if (!selectedJid) {
      setLiveDetails(null);
      return;
    }
    let cancelled = false;
    setDetailsLoading(true);
    void onFetchGroupDetails(selectedJid, false)
      .then((res) => {
        if (!cancelled && res) setLiveDetails(res);
      })
      .finally(() => {
        if (!cancelled) setDetailsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedJid, onFetchGroupDetails]);

  const isGroupActive = (jid: string) => {
    const sec = groupSecurityConfig.groups[jid];
    return (
      Boolean(config.groups[jid]?.enabled) ||
      Boolean(antiDeleteConfig.groups[jid]) ||
      Boolean(antiEditConfig.groups[jid]) ||
      Boolean(groupGreetingsConfig.groups[jid]?.enabled) ||
      Boolean(sec?.antiLinkEnabled) ||
      Boolean(sec?.antiSpamEnabled) ||
      Boolean(sec?.antiBotEnabled) ||
      Boolean(sec?.antiStatusEnabled)
    );
  };

  const stats = useMemo(() => {
    const adminCount = groups.filter((g) => g.isAdmin).length;
    const memberCount = groups.length - adminCount;
    const activeCount = groups.filter((g) => isGroupActive(g.jid)).length;
    return { adminCount, memberCount, activeCount };
  }, [
    groups,
    config.groups,
    antiDeleteConfig.groups,
    antiEditConfig.groups,
    groupGreetingsConfig.groups,
    groupSecurityConfig.groups,
  ]);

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
  }, [
    groups,
    groupFilter,
    groupSort,
    searchQuery,
    config.groups,
    antiDeleteConfig.groups,
    antiEditConfig.groups,
    groupGreetingsConfig.groups,
    groupSecurityConfig.groups,
  ]);

  const handleAddEmojis = (e: FormEvent) => {
    e.preventDefault();
    const incoming = parseEmojiPool(emojiInput, MAX_AUTO_REACT_EMOJIS);
    if (incoming.length === 0) {
      setEmojiNotice('Paste emojis first (e.g. 🔥 😂 ❤️).');
      return;
    }
    const merged = parseEmojiPool([...config.emojis, ...incoming], MAX_AUTO_REACT_EMOJIS);
    if (merged.length === config.emojis.length) {
      setEmojiNotice(
        config.emojis.length >= MAX_AUTO_REACT_EMOJIS
          ? `Max ${MAX_AUTO_REACT_EMOJIS} emojis.`
          : 'Already in pool.'
      );
      return;
    }
    onUpdateEmojis(merged);
    setEmojiInput('');
    setEmojiNotice(null);
  };

  // Dedicated Group Details Page (NO dropdown expanding inside list!)
  if (selectedJid) {
    const baseGroup = groups.find((g) => g.jid === selectedJid);
    const group = liveDetails && liveDetails.jid === selectedJid ? liveDetails : baseGroup;
    if (!group) {
      return (
        <div className="space-y-4">
          <button
            type="button"
            onClick={() => setSelectedJid(null)}
            className="min-h-[40px] inline-flex items-center gap-2 px-3.5 py-2 text-sm font-medium rounded-xl bg-[#12121A] border border-white/[0.08] text-zinc-200 hover:bg-[#181824]"
          >
            <ArrowLeft className="w-4 h-4" aria-hidden="true" />
            Back to Groups
          </button>
          <p className="text-sm text-zinc-400">Group not found.</p>
        </div>
      );
    }

    return (
      <GroupDetailsPage
        group={group}
        connected={connected}
        detailsLoading={detailsLoading}
        connectedAdminJid={connectedAdminJid}
        autoReactConfig={config.groups[group.jid] ?? { enabled: false, mode: 'all' }}
        antiDeleteOn={Boolean(antiDeleteConfig.groups[group.jid])}
        antiEditOn={Boolean(antiEditConfig.groups[group.jid])}
        groupGreetingsConfig={groupGreetingsConfig}
        groupSecurityConfig={groupSecurityConfig}
        actionError={actionError}
        onBack={() => setSelectedJid(null)}
        onRefreshDetails={async () => {
          setDetailsLoading(true);
          try {
            const fresh = await onFetchGroupDetails(group.jid, true);
            if (fresh) setLiveDetails(fresh);
          } finally {
            setDetailsLoading(false);
          }
        }}
        onUpdateAutoReact={(patch) => onUpdateGroup(group.jid, patch)}
        onUpdateAntiDelete={(enabled) => onUpdateAntiDeleteGroup(group.jid, enabled)}
        onUpdateAntiEdit={(enabled) => onUpdateAntiEditGroup(group.jid, enabled)}
        onUpdateGreeting={(patch) => onUpdateGroupGreeting(group.jid, patch)}
        onUpdateSecurity={(patch) => onUpdateGroupSecurity(group.jid, patch)}
        onUpdateModerationPolicy={onUpdateModerationPolicy}
        onClearWarnings={(member) => onClearGroupWarnings(group.jid, member)}
      />
    );
  }

  const shownJids = sortedFilteredGroups.map((g) => g.jid);

  return (
    <div className="space-y-4 phantom-view-enter">
      {/* Header */}
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <h1 className="text-xl font-semibold tracking-tight text-zinc-100">
            Groups
          </h1>
          <p className="text-xs font-mono text-zinc-400 tabular-nums truncate">
            {groups.length} groups · {stats.activeCount} active · Warn limit {policy.maxWarnings}
            {groupsLastUpdatedAt ? ` · ${formatShortTime(groupsLastUpdatedAt)}` : ''}
          </p>
        </div>

        <button
          type="button"
          disabled={!connected || groupsLoading}
          onClick={onRefreshGroups}
          className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] disabled:opacity-50 text-white transition-colors whitespace-nowrap shrink-0"
        >
          <RefreshCw
            className={`w-3.5 h-3.5 ${groupsLoading ? 'animate-spin' : ''}`}
            aria-hidden="true"
          />
          {groupsLoading ? 'Syncing' : 'Sync Groups'}
        </button>
      </div>

      {actionError && (
        <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 px-3.5 py-2.5 text-xs text-rose-200">
          {actionError}
        </div>
      )}

      {/* Search + Sort + Filter Toolbar */}
      <section className="space-y-2.5">
        <div className="flex items-center gap-2">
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
              className="w-full min-h-[42px] pl-9 pr-3 py-2 text-sm rounded-xl bg-[#12121A] border border-white/[0.08] text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-[#8B5CF6]"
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
              className="min-h-[42px] pl-8 pr-7 py-2 text-xs font-medium rounded-xl bg-[#12121A] border border-white/[0.08] text-zinc-200 focus:outline-none focus:border-[#8B5CF6] appearance-none"
            >
              <option value="smart">Smart</option>
              <option value="admin">Admin First</option>
              <option value="members">Most Members</option>
              <option value="active">Most Active</option>
              <option value="name">Name A–Z</option>
            </select>
          </div>
        </div>

        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
            {(
              [
                { id: 'all', label: `All Groups (${groups.length})` },
                { id: 'admin', label: `Admin (${stats.adminCount})` },
                { id: 'member', label: `Member (${stats.memberCount})` },
                { id: 'active', label: `Active (${stats.activeCount})` },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setGroupFilter(tab.id)}
                className={`min-h-[34px] px-3 py-1.5 text-xs font-medium rounded-xl transition-colors whitespace-nowrap tabular-nums ${
                  groupFilter === tab.id
                    ? 'bg-[#8B5CF6] text-white font-semibold'
                    : 'bg-[#12121A] text-zinc-400 border border-white/[0.08] hover:text-zinc-200'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {shownJids.length > 0 && (
            <button
              type="button"
              onClick={() => setShowBulk((v) => !v)}
              className="min-h-[34px] px-2.5 py-1 text-xs font-medium rounded-xl bg-[#12121A] text-zinc-300 border border-white/[0.08] hover:border-zinc-600 whitespace-nowrap shrink-0"
            >
              {showBulk ? 'Hide Bulk' : 'Bulk'}
            </button>
          )}
        </div>

        {showBulk && shownJids.length > 0 && (() => {
          const reactOnCount = shownJids.filter((jid) => Boolean(config.groups[jid]?.enabled)).length;
          const delOnCount = shownJids.filter((jid) => Boolean(antiDeleteConfig.groups[jid])).length;
          const editOnCount = shownJids.filter((jid) => Boolean(antiEditConfig.groups[jid])).length;
          const allReactOn = reactOnCount === shownJids.length;
          const allDelOn = delOnCount === shownJids.length;
          const allEditOn = editOnCount === shownJids.length;

          const runBulk = async (
            key: 'react' | 'antiDelete' | 'antiEdit',
            label: string,
            nextEnabled: boolean,
            action: () => Promise<BulkGroupUpdateOutcome> | void
          ) => {
            setBulkBusyKey(key);
            setBulkFeedback(null);
            try {
              const outcome = await action();
              if (!outcome) {
                setBulkFeedback({
                  tone: 'success',
                  text: `${label} turned ${nextEnabled ? 'ON' : 'OFF'} for ${shownJids.length} group${shownJids.length === 1 ? '' : 's'}.`,
                });
                return;
              }
              if (!outcome.ok) {
                setBulkFeedback({
                  tone: 'error',
                  text: outcome.error || `Failed to update ${label} for shown groups.`,
                });
              } else if (outcome.failedJids.length > 0) {
                setBulkFeedback({
                  tone: 'warning',
                  text:
                    outcome.warning ||
                    `${label}: ${outcome.updated}/${outcome.requested} synced (${outcome.failedJids.length} failed).`,
                });
              } else {
                setBulkFeedback({
                  tone: 'success',
                  text: `${label} turned ${nextEnabled ? 'ON' : 'OFF'} for ${outcome.updated}/${outcome.requested} group${outcome.requested === 1 ? '' : 's'}.`,
                });
              }
            } finally {
              setBulkBusyKey(null);
            }
          };

          return (
            <div
              data-testid="bulk-controls-panel"
              className="rounded-xl bg-[#12121A] border border-white/[0.08] p-3 space-y-2.5"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-mono text-zinc-400">
                  Bulk Controls · {shownJids.length} shown group{shownJids.length === 1 ? '' : 's'}
                </span>
                {bulkBusyKey && (
                  <span className="text-[11px] font-mono text-[#C4B5FD]">Saving...</span>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <div className="flex items-center justify-between gap-3 rounded-lg bg-[#0E0E15] border border-white/[0.07] px-3 py-2.5">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-zinc-100 leading-tight">React</p>
                    <p className="text-[10px] font-mono text-zinc-500 tabular-nums mt-0.5">
                      {reactOnCount}/{shownJids.length} ON
                    </p>
                  </div>
                  <ToggleSwitch
                    checked={allReactOn}
                    disabled={bulkBusyKey !== null}
                    label="Bulk Auto-React"
                    testId="bulk-toggle-react"
                    size="sm"
                    onChange={(next) =>
                      void runBulk('react', 'React', next, () =>
                        onBulkUpdateGroups({ jids: shownJids, enabled: next })
                      )
                    }
                  />
                </div>

                <div className="flex items-center justify-between gap-3 rounded-lg bg-[#0E0E15] border border-white/[0.07] px-3 py-2.5">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-zinc-100 leading-tight">Anti-Delete</p>
                    <p className="text-[10px] font-mono text-zinc-500 tabular-nums mt-0.5">
                      {delOnCount}/{shownJids.length} ON
                    </p>
                  </div>
                  <ToggleSwitch
                    checked={allDelOn}
                    disabled={bulkBusyKey !== null}
                    label="Bulk Anti-Delete"
                    testId="bulk-toggle-anti-delete"
                    size="sm"
                    onChange={(next) =>
                      void runBulk('antiDelete', 'Anti-Delete', next, () =>
                        onBulkUpdateAntiDeleteGroups({ jids: shownJids, enabled: next })
                      )
                    }
                  />
                </div>

                <div className="flex items-center justify-between gap-3 rounded-lg bg-[#0E0E15] border border-white/[0.07] px-3 py-2.5">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-zinc-100 leading-tight">Anti-Edit</p>
                    <p className="text-[10px] font-mono text-zinc-500 tabular-nums mt-0.5">
                      {editOnCount}/{shownJids.length} ON
                    </p>
                  </div>
                  <ToggleSwitch
                    checked={allEditOn}
                    disabled={bulkBusyKey !== null}
                    label="Bulk Anti-Edit"
                    testId="bulk-toggle-anti-edit"
                    size="sm"
                    onChange={(next) =>
                      void runBulk('antiEdit', 'Anti-Edit', next, () =>
                        onBulkUpdateAntiEditGroups({ jids: shownJids, enabled: next })
                      )
                    }
                  />
                </div>
              </div>

              {bulkFeedback && (
                <p
                  data-testid="bulk-feedback"
                  className={`text-[11px] rounded-lg px-2.5 py-1.5 border ${
                    bulkFeedback.tone === 'success'
                      ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                      : bulkFeedback.tone === 'warning'
                      ? 'bg-amber-500/10 border-amber-500/30 text-amber-300'
                      : 'bg-rose-500/10 border-rose-500/30 text-rose-300'
                  }`}
                >
                  {bulkFeedback.text}
                </p>
              )}
            </div>
          );
        })()}
      </section>

      {/* Collapsible Auto-React Emoji Pool Strip */}
      <section className="rounded-xl bg-[#12121A] border border-white/[0.08] transition-colors overflow-hidden">
        <button
          type="button"
          onClick={() => setPoolOpen((v) => !v)}
          className="w-full px-3.5 py-2.5 flex items-center justify-between gap-3 hover:bg-[#181824]/60 transition-colors text-left"
        >
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-xs font-semibold text-zinc-200 whitespace-nowrap tabular-nums">
              Auto-React Pool ({config.emojis.length}/{MAX_AUTO_REACT_EMOJIS})
            </span>
            <span className="text-sm leading-none truncate">
              {config.emojis.length > 0 ? config.emojis.slice(0, 8).join(' ') : 'Empty'}
            </span>
          </div>
          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#A78BFA] shrink-0">
            {poolOpen ? 'Done' : 'Edit'}
            <ChevronDown
              className={`w-3.5 h-3.5 transition-transform ${poolOpen ? 'rotate-180' : ''}`}
              aria-hidden="true"
            />
          </span>
        </button>

        {poolOpen && (
          <div className="px-3.5 pb-3.5 pt-1 space-y-2.5 border-t border-white/[0.07]">
            <form onSubmit={handleAddEmojis} className="flex gap-2">
              <input
                type="text"
                value={emojiInput}
                onChange={(e) => setEmojiInput(e.target.value)}
                placeholder="Paste emojis..."
                aria-label="Add emojis"
                className="flex-1 min-w-0 min-h-[38px] px-3 py-1.5 text-sm rounded-lg bg-[#0E0E15] border border-white/[0.08] text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-[#8B5CF6]"
              />
              <button
                type="submit"
                disabled={config.emojis.length >= MAX_AUTO_REACT_EMOJIS}
                className="min-h-[38px] inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold rounded-lg bg-[#181824] hover:bg-[#222233] disabled:opacity-50 text-[#A78BFA] border border-white/[0.12] whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                Add
              </button>
              <button
                type="button"
                onClick={() => {
                  setEmojiNotice(null);
                  onUpdateEmojis(STARTER_EMOJIS.slice(0, MAX_AUTO_REACT_EMOJIS));
                }}
                className="min-h-[38px] px-2.5 py-1.5 text-xs font-medium rounded-lg bg-[#181824] hover:bg-[#222233] text-zinc-300 border border-white/[0.12] whitespace-nowrap"
              >
                Preset
              </button>
              {config.emojis.length > 0 && (
                <button
                  type="button"
                  aria-label="Clear emoji pool"
                  onClick={() => {
                    setEmojiNotice(null);
                    onUpdateEmojis([]);
                  }}
                  className="min-h-[38px] px-2.5 py-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 border border-rose-500/25"
                >
                  <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              )}
            </form>

            {emojiNotice && <p className="text-[11px] font-mono text-amber-300">{emojiNotice}</p>}

            {config.emojis.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {config.emojis.map((emoji) => (
                  <span
                    key={emoji}
                    className="inline-flex items-center gap-0.5 pl-2 pr-1 py-0.5 rounded-md bg-[#0E0E15] border border-white/[0.08] text-sm"
                  >
                    <span>{emoji}</span>
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateEmojis(config.emojis.filter((item) => item !== emoji))
                      }
                      aria-label={`Remove ${emoji}`}
                      className="p-0.5 text-zinc-500 hover:text-rose-400"
                    >
                      <X className="w-3 h-3" aria-hidden="true" />
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>
        )}
      </section>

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
            const reactOn = Boolean(config.groups[group.jid]?.enabled);
            const delOn = Boolean(antiDeleteConfig.groups[group.jid]);
            const editOn = Boolean(antiEditConfig.groups[group.jid]);
            const greetCfg = groupGreetingsConfig.groups[group.jid];
            const welcomeOn = Boolean(
              group.isAdmin &&
                groupGreetingsConfig.masterEnabled &&
                greetCfg?.enabled &&
                greetCfg?.welcomeEnabled !== false
            );
            const goodbyeOn = Boolean(
              group.isAdmin &&
                groupGreetingsConfig.masterEnabled &&
                greetCfg?.enabled &&
                greetCfg?.goodbyeEnabled !== false
            );
            const autoReplyOn = Boolean(autoReplyEnabled && autoReplyRuleCount > 0);
            const warnCount = Object.values(
              groupSecurityConfig.warnings[group.jid] ?? {}
            ).reduce((s, n) => s + n, 0);

            const indicators: Array<{ label: string; on: boolean }> = [
              { label: 'Anti-Link', on: Boolean(sec.antiLinkEnabled) },
              { label: 'Anti-Spam', on: Boolean(sec.antiSpamEnabled) },
              { label: 'Anti-Edit', on: editOn },
              { label: 'Anti-Delete', on: delOn },
              { label: 'Anti-Bot', on: Boolean(sec.antiBotEnabled) },
              { label: 'Anti-Status', on: Boolean(sec.antiStatusEnabled) },
              { label: 'Welcome', on: welcomeOn },
              { label: 'Goodbye', on: goodbyeOn },
              { label: 'Auto-React', on: reactOn },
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
                        className={`inline-flex items-center justify-between gap-1 px-1.5 py-0.5 rounded-md border text-[10px] font-mono leading-tight ${
                          item.on
                            ? 'bg-emerald-500/12 border-emerald-500/35 text-emerald-300'
                            : 'bg-rose-500/10 border-rose-500/25 text-rose-300/90'
                        }`}
                      >
                        <span className="truncate">{item.label}</span>
                        <span className="font-bold shrink-0">{item.on ? 'ON' : 'OFF'}</span>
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
}

interface GroupDetailsPageProps {
  group: WhatsAppGroupSummary;
  connected: boolean;
  detailsLoading: boolean;
  connectedAdminJid: string;
  autoReactConfig: { enabled: boolean; mode: AutoReactMode };
  antiDeleteOn: boolean;
  antiEditOn: boolean;
  groupGreetingsConfig: GroupGreetingsConfig;
  groupSecurityConfig: GroupSecurityConfig;
  actionError: string | null;
  onBack: () => void;
  onRefreshDetails: () => Promise<void>;
  onUpdateAutoReact: (patch: { enabled?: boolean; mode?: AutoReactMode }) => void;
  onUpdateAntiDelete: (enabled: boolean) => void;
  onUpdateAntiEdit: (enabled: boolean) => void;
  onUpdateGreeting: (patch: Partial<GroupGreetingSettings>) => Promise<boolean>;
  onUpdateSecurity: (patch: Partial<GroupSecuritySettings>) => Promise<boolean>;
  onUpdateModerationPolicy: (patch: Partial<UnifiedModerationPolicy>) => Promise<void>;
  onClearWarnings: (member?: string) => Promise<void>;
}

function GroupDetailsPage({
  group,
  connected,
  detailsLoading,
  connectedAdminJid,
  autoReactConfig,
  antiDeleteOn,
  antiEditOn,
  groupGreetingsConfig,
  groupSecurityConfig,
  actionError,
  onBack,
  onRefreshDetails,
  onUpdateAutoReact,
  onUpdateAntiDelete,
  onUpdateAntiEdit,
  onUpdateGreeting,
  onUpdateSecurity,
  onUpdateModerationPolicy,
  onClearWarnings,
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
  const [warnLimitDraft, setWarnLimitDraft] = useState(sec.warnLimit ?? 3);
  const [savingWarnLimit, setSavingWarnLimit] = useState(false);
  const [warnLimitSaved, setWarnLimitSaved] = useState(false);
  const [welcomeDraft, setWelcomeDraft] = useState(greetingSettings.welcomeTemplate);
  const [goodbyeDraft, setGoodbyeDraft] = useState(greetingSettings.goodbyeTemplate);
  const [welcomeOnDraft, setWelcomeOnDraft] = useState(greetingSettings.welcomeEnabled);
  const [goodbyeOnDraft, setGoodbyeOnDraft] = useState(greetingSettings.goodbyeEnabled);
  const [batchDraft, setBatchDraft] = useState(greetingSettings.batchWindowSeconds);
  const [savingGreeting, setSavingGreeting] = useState(false);

  useEffect(() => {
    setDomainsInput((Array.isArray(sec.allowedDomains) ? sec.allowedDomains : []).join(', '));
  }, [sec.allowedDomains]);

  useEffect(() => {
    setWarnLimitDraft(sec.warnLimit ?? 3);
  }, [group.jid, sec.warnLimit]);

  useEffect(() => {
    setWelcomeDraft(greetingSettings.welcomeTemplate);
    setGoodbyeDraft(greetingSettings.goodbyeTemplate);
    setWelcomeOnDraft(greetingSettings.welcomeEnabled);
    setGoodbyeOnDraft(greetingSettings.goodbyeEnabled);
    setBatchDraft(greetingSettings.batchWindowSeconds);
  }, [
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

      {actionError && (
        <div className="rounded-xl bg-rose-500/10 border border-rose-500/35 px-4 py-2.5 text-xs text-rose-200">
          {actionError}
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
        <div className="rounded-xl bg-[#0E0E15] border border-white/[0.07] p-3.5 flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs font-semibold text-zinc-200">Auto-React</p>
            <p className="text-[11px] text-zinc-400">
              React automatically with random emojis from your pool.
            </p>
          </div>
          <div className="flex items-center gap-2">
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
                All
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
                Reply/@
              </button>
            </div>
            <ToggleSwitch
              checked={autoReactConfig.enabled}
              onChange={(next) => onUpdateAutoReact({ enabled: next })}
              label="Auto-React"
              size="md"
              testId="toggle-auto-react"
            />
          </div>
        </div>

        {/* Auto Welcome / Goodbye */}
        <div className="rounded-xl bg-[#0E0E15] border border-white/[0.07] p-3.5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <UserPlus className="w-4 h-4 text-[#A78BFA] shrink-0" aria-hidden="true" />
              <div>
                <p className="text-xs font-semibold text-zinc-200">
                  Auto Welcome &amp; Goodbye
                </p>
                <p className="text-[11px] text-zinc-400">
                  Supports <span className="font-mono text-zinc-300">{'{mentions}'}</span> and{' '}
                  <span className="font-mono text-zinc-300">{'{group}'}</span> placeholders.
                </p>
              </div>
            </div>
            <ToggleSwitch
              checked={greetingSettings.enabled && group.isAdmin && !claimedByOther}
              disabled={!group.isAdmin || claimedByOther || !groupGreetingsConfig.masterEnabled}
              onChange={(next) => void onUpdateGreeting({ enabled: next })}
              label="Auto Welcome and Goodbye"
              size="md"
              testId="toggle-greetings-master"
            />
          </div>

          {!groupGreetingsConfig.masterEnabled && (
            <p className="text-[11px] text-amber-300">
              Global Group Greetings master switch is OFF in Automation.
            </p>
          )}
          {claimedByOther && claim && (
            <p className="text-[11px] text-amber-300">
              Already managed by admin {claim.adminName}.
            </p>
          )}

          {group.isAdmin && !claimedByOther && (
            <div className="space-y-2.5 pt-1 border-t border-white/[0.07]">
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
                      setWelcomeOnDraft(next);
                      void onUpdateGreeting({ welcomeEnabled: next });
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
                      setGoodbyeOnDraft(next);
                      void onUpdateGreeting({ goodbyeEnabled: next });
                    }}
                  />
                </div>
                <label className="ml-auto inline-flex items-center gap-1.5 text-[11px] font-mono text-zinc-400">
                  <span>Batch</span>
                  <input
                    type="number"
                    min={5}
                    max={600}
                    value={batchDraft}
                    onChange={(e) => setBatchDraft(Number(e.target.value) || 10)}
                    className="w-14 px-2 py-1 rounded-lg bg-[#12121A] border border-white/[0.08] text-zinc-200 tabular-nums"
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
                    onChange={(e) => setWelcomeDraft(e.target.value)}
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
                    onChange={(e) => setGoodbyeDraft(e.target.value)}
                    className="w-full min-h-[38px] px-3 py-1.5 text-xs rounded-lg bg-[#12121A] border border-white/[0.08] text-zinc-100 focus:outline-none focus:border-[#8B5CF6]"
                  />
                </label>
              </div>
              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={savingGreeting || !groupGreetingsConfig.masterEnabled}
                  onClick={async () => {
                    setSavingGreeting(true);
                    try {
                      await onUpdateGreeting({
                        welcomeEnabled: welcomeOnDraft,
                        goodbyeEnabled: goodbyeOnDraft,
                        batchWindowSeconds: batchDraft,
                        welcomeTemplate: welcomeDraft,
                        goodbyeTemplate: goodbyeDraft,
                      });
                    } finally {
                      setSavingGreeting(false);
                    }
                  }}
                  className="min-h-[36px] px-4 py-1.5 text-xs font-semibold rounded-lg bg-[#8B5CF6] hover:bg-[#7C3AED] disabled:opacity-50 text-white transition-colors"
                >
                  {savingGreeting ? 'Saving...' : 'Save Templates'}
                </button>
              </div>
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
              onChange={(e) => setDomainsInput(e.target.value)}
              placeholder="e.g. youtube.com, github.com"
              className="flex-1 min-w-0 min-h-[36px] px-3 py-1.5 text-xs rounded-lg bg-[#12121A] border border-white/[0.08] text-zinc-100 placeholder:text-zinc-600 disabled:opacity-50"
            />
            <button
              type="button"
              disabled={!group.isAdmin}
              onClick={() => {
                const parsed = domainsInput
                  .split(',')
                  .map((s) => s.trim())
                  .filter(Boolean);
                void onUpdateSecurity({ allowedDomains: parsed });
              }}
              className="min-h-[36px] px-3 py-1.5 text-xs font-semibold rounded-lg bg-[#181824] hover:bg-[#222233] text-[#A78BFA] border border-white/[0.12] disabled:opacity-40"
            >
              Save
            </button>
          </div>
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

          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex items-center gap-2 text-xs font-mono text-zinc-300">
              <span>Max Warns</span>
              <input
                type="number"
                min={1}
                max={20}
                disabled={!group.isAdmin || savingWarnLimit}
                value={warnLimitDraft}
                onChange={(e) => {
                  const n = Math.max(1, Math.min(20, Math.floor(Number(e.target.value) || 3)));
                  setWarnLimitDraft(n);
                  setWarnLimitSaved(false);
                }}
                className="w-16 px-2 py-1.5 rounded-lg bg-[#0E0E15] border border-white/[0.08] text-zinc-100 tabular-nums disabled:opacity-40 disabled:cursor-not-allowed"
              />
            </label>
            <button
              type="button"
              disabled={!group.isAdmin || savingWarnLimit}
              onClick={async () => {
                setSavingWarnLimit(true);
                setWarnLimitSaved(false);
                try {
                  const ok = await onUpdateSecurity({ warnLimit: warnLimitDraft });
                  if (ok) {
                    setWarnLimitSaved(true);
                    window.setTimeout(() => setWarnLimitSaved(false), 2000);
                  }
                } finally {
                  setSavingWarnLimit(false);
                }
              }}
              className="min-h-[34px] px-3.5 py-1 text-xs font-semibold rounded-lg bg-[#8B5CF6] hover:bg-[#7C3AED] text-white disabled:opacity-40 disabled:cursor-not-allowed"
            >
              {savingWarnLimit ? 'Saving...' : warnLimitSaved ? 'Saved' : 'Save'}
            </button>
          </div>
        </div>

        {!group.isAdmin && (
          <p className="text-[11px] text-amber-300/90 flex items-center gap-1.5">
            <Lock className="w-3 h-3 shrink-0" aria-hidden="true" />
            Admin permission is required to set max warnings for this group.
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
                <button
                  type="button"
                  onClick={() => void onClearWarnings(memberJid)}
                  className="px-2.5 py-1 text-[11px] font-medium rounded-lg bg-[#181824] hover:bg-[#222233] text-zinc-300 border border-white/[0.12]"
                >
                  Clear
                </button>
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
    </div>
  );
}
