import { memo, useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  BellOff,
  CalendarClock,
  Check,
  ChevronDown,
  Copy,
  Eye,
  EyeOff,
  Heart,
  Info,
  Keyboard,
  MessageSquareReply,
  Pencil,
  Play,
  Plus,
  Radio,
  RefreshCw,
  Save,
  Search,
  Shield,
  ShieldAlert,
  Shuffle,
  Sparkles,
  Square,
  Sticker,
  Terminal,
  Trash2,
  Undo2,
  UserPlus,
  Wifi,
  Zap,
} from 'lucide-react';
import { useSeason } from '../context/SeasonContext';
import {
  type AntiDeleteConfig,
  type AntiDeleteLogEntry,
} from '../utils/antiDelete';
import { sanitizeUserErrorMessage, showErrorPopup } from '../utils/errorPopup';
import {
  type AntiEditConfig,
  type AntiEditLogEntry,
} from '../utils/antiEdit';
import {
  MAX_AUTO_REACT_EMOJIS,
  type AutoReactConfig,
  type AutoReactMode,
  parseEmojiPool,
  pickRandomEmojis,
} from '../utils/autoReact';
import {
  DEFAULT_CHANNEL_AUTO_REACT_CONFIG,
  countChannelReactStats,
  isChannelAutoReactActive,
  type ChannelAutoReactConfig,
  type ChannelAutoReactLogEntry,
  type FollowedChannelSummary,
} from '../utils/channelAutoReact';
import {
  DEFAULT_HIDDEN_STATUS_STATE,
  type HiddenStatusState,
  type PendingStatusItem,
  type PendingStatusProgress,
  type StatusAutomationConfig,
  type StatusAutomationLogEntry,
} from '../utils/statusAutomation';
import {
  formatFakeTypingSummary,
  sanitizeFakeTypingConfig,
  type FakeTypingConfig,
} from '../utils/fakeTyping';
import {
  sanitizeNewYearWishConfig,
  type NewYearWishConfig,
} from '../utils/newYearWish';
import {
  DEFAULT_AUTO_REPLY_COOLDOWN_SECONDS,
  DEFAULT_SIMILARITY_PERCENT,
  type AutoReplyConfig,
  type AutoReplyGroupMode,
  type AutoReplyLogEntry,
  type AutoReplyMatchMode,
  type AutoReplyRule,
  type AutoReplyScope,
  clampSimilarityPercent,
  findAutoReplyRuleConflict,
  previewAutoReplyMatch,
  resolveGroupReplyMode,
  sanitizeAutoReplyRule,
} from '../utils/autoReply';
import { type SendStatusLogEntry } from '../utils/sendStatus';
import { type StickerLogEntry } from '../utils/stickers';
import { type TagAllLogEntry } from '../utils/tagAll';
import {
  type GreetingLogEntry,
  type GroupGreetingsConfig,
} from '../utils/groupGreetings';
import { type OfflineBackupSummary } from '../utils/offlineBackup';
import {
  DEFAULT_UNIFIED_MODERATION_POLICY,
  type GroupSecurityConfig,
  type GroupSecurityLogEntry,
  type UnifiedModerationPolicy,
  normalizeWarningHistory,
} from '../utils/groupSecurity';
import {
  MAX_SCHEDULE_WINDOW_MS,
  type ScheduledStatusItem,
  formatCountdown,
  isScheduleLocked,
  validateScheduleTimestamp,
} from '../utils/statusScheduler';
import {
  MAX_SPAM_DELAY_MS,
  MIN_SPAM_DELAY_MS,
  type LicenseConfig,
  type SpamSettings,
  type SpamStatusSnapshot,
  clampSpamDelayMs,
} from '../utils/licenseConfig';
import { formatShortTime } from '../types/whatsapp';
import { ModalPortal } from './ModalPortal';
import { ToggleSwitch } from './ToggleSwitch';
import { PageRefChip } from './PageRefChip';
import { VideoGuideChip } from './VideoGuideChip';
import { AutoReplyHudPanel } from './AutoReplyHudPanel';
import {
  areAutoReplyConfigsEqual,
  getAutoReplyDraftStorageKey,
  getAutoReplyLiveCacheKey,
  LEGACY_AUTOREPLY_DRAFT_KEY,
  type AutoReplyHudSnapshot,
  type HudImportMode,
} from '../utils/autoReplyHud';

export type AutomationSubTab = 'controls' | 'protections' | 'autoreply' | 'logs';

function formatFollowerCount(count?: number | null): string | null {
  if (count == null || !Number.isFinite(count) || count < 0) return null;
  if (count >= 1_000_000) {
    const val = count / 1_000_000;
    return `${val >= 10 ? val.toFixed(0) : val.toFixed(1).replace(/\.0$/, '')}M followers`;
  }
  if (count >= 1_000) {
    const val = count / 1_000;
    return `${val >= 100 ? val.toFixed(0) : val.toFixed(1).replace(/\.0$/, '')}K followers`;
  }
  return `${count.toLocaleString()} followers`;
}

interface BulkActionOutcome {
  ok: boolean;
  requested: number;
  updated: number;
  failedJids: string[];
  warning?: string;
  error?: string;
}

interface AutomationTabViewProps {
  section?: 'automation' | 'security' | 'autoreply';
  activeSubTab?: AutomationSubTab;
  onSubTabChange?: (tab: AutomationSubTab) => void;
  connected: boolean;
  totalGroups: number;
  allGroupJids?: string[];
  antiDeleteGroupCount: number;
  antiEditGroupCount: number;
  greetingEnabledGroupCount: number;
  antiDeleteConfig: AntiDeleteConfig;
  antiDeleteLogs: AntiDeleteLogEntry[];
  antiEditConfig: AntiEditConfig;
  antiEditLogs: AntiEditLogEntry[];
  statusAutomationConfig: StatusAutomationConfig;
  statusAutomationLogs: StatusAutomationLogEntry[];
  statusHiddenState: HiddenStatusState;
  channels: FollowedChannelSummary[];
  channelsLoading: boolean;
  channelsLastError?: string | null;
  channelsLastUpdatedAt?: string | null;
  vivAutoSendToDm?: boolean;
  autoReactConfig: AutoReactConfig;
  channelAutoReactConfig: ChannelAutoReactConfig;
  channelAutoReactLogs: ChannelAutoReactLogEntry[];
  pendingStatuses: PendingStatusItem[];
  pendingStatusProcessing: PendingStatusProgress;
  autoReplyConfig: AutoReplyConfig;
  autoReplyLogs: AutoReplyLogEntry[];
  groupGreetingsConfig: GroupGreetingsConfig;
  greetingLogs: GreetingLogEntry[];
  groupSecurityConfig: GroupSecurityConfig;
  groupSecurityLogs: GroupSecurityLogEntry[];
  scheduledStatuses: ScheduledStatusItem[];
  spamSettings: SpamSettings;
  spamStatus: SpamStatusSnapshot;
  licenseConfig: LicenseConfig;
  offlineBackup: OfflineBackupSummary;
  sendStatusLogs: SendStatusLogEntry[];
  stickerLogs: StickerLogEntry[];
  tagAllLogs: TagAllLogEntry[];
  onToggleVivAutoSend?: (enabled: boolean) => void;
  onUpdateAntiDeleteDirect: (enabled: boolean) => void;
  onUpdateAntiEditDirect: (enabled: boolean) => void;
  onUpdateStatusAutomation: (patch: Partial<StatusAutomationConfig>) => void;
  fakeTypingConfig?: FakeTypingConfig;
  onUpdateFakeTyping?: (patch: Partial<FakeTypingConfig>) => void;
  newYearWishConfig?: NewYearWishConfig;
  onUpdateNewYearWish?: (patch: Partial<NewYearWishConfig>) => void;
  onRefreshHiddenStatuses: () => Promise<void>;
  onSetHiddenStatusExemption: (jid: string, exempted: boolean) => Promise<string | null>;
  onUpdateAutoReactGlobal: (enabled: boolean) => void;
  onUpdateAutoReactEmojis?: (emojis: string[]) => void;
  onBulkUpdateGroups?: (params: {
    jids: string[];
    enabled?: boolean;
    mode?: AutoReactMode;
  }) => Promise<BulkActionOutcome> | void;
  onBulkUpdateAntiDeleteGroups?: (params: {
    jids: string[];
    enabled: boolean;
  }) => Promise<BulkActionOutcome> | void;
  onBulkUpdateAntiEditGroups?: (params: {
    jids: string[];
    enabled: boolean;
  }) => Promise<BulkActionOutcome> | void;
  onUpdateChannelAutoReact: (
    patch: Partial<Pick<ChannelAutoReactConfig, 'enabled' | 'reactToAllByDefault' | 'emojis'>>
  ) => void;
  onUpdateChannelAutoReactChannel: (jid: string, enabled: boolean) => Promise<string | null>;
  onBulkUpdateChannelAutoReact: (params: {
    enabled: boolean;
    clearOverrides?: boolean;
  }) => Promise<string | null>;
  onRefreshChannels: () => Promise<void>;
  onProcessPendingStatuses: (autoLike: boolean) => Promise<void>;
  onStopPendingStatuses: () => Promise<void>;
  onClearPendingStatuses: () => Promise<void>;
  onUpdateModerationPolicy: (patch: Partial<UnifiedModerationPolicy>) => Promise<void>;
  onUpdateAutoReplyEnabled: (enabled: boolean) => void;
  onAddAutoReplyRule: (rule: Partial<AutoReplyRule>) => Promise<boolean>;
  onUpdateAutoReplyRule: (ruleId: string, patch: Partial<AutoReplyRule>) => Promise<boolean>;
  onDeleteAutoReplyRule: (ruleId: string) => void;
  onUpdateGreetingsMaster: (enabled: boolean) => void;
  onUpdateOfflineBackupEnabled: (enabled: boolean) => void;
  onRunOfflineBackupCatchUp: () => Promise<void>;
  onUpdateSpamDelay: (delayMs: number) => Promise<void>;
  onStopSpam: () => Promise<void>;
  onUpdateLicenseConfig: (patch: Partial<LicenseConfig>) => Promise<boolean>;
  onSetScheduledStatusTime: (id: string, scheduledFor: string) => Promise<boolean>;
  onTriggerScheduledStatusNow: (id: string) => Promise<void>;
  onCancelScheduledStatus: (id: string) => Promise<void>;
  onDeleteScheduledStatus: (id: string) => Promise<void>;
  onOpenAutoReplyTab?: () => void;
  vaultCount?: number;
  onOpenVaultTab?: () => void;
  apiFetch?: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
  pendingHudCode?: string | null;
  onClearPendingHudCode?: () => void;
  onAutoReplyDirtyChange?: (isDirty: boolean, saveNow: () => Promise<boolean>) => void;
  uid?: string;
  onApplyAutoReplySnapshot?: (state: unknown) => void;
}

const COMMANDS = [
  { cmd: '.menu / .help', desc: 'Command menu with bot profile photo' },
  { cmd: '.ping / .uptime', desc: 'Live latency & account uptime' },
  { cmd: '.ai [prompt]', desc: 'Smart AI text & image assistant' },
  { cmd: '.read', desc: 'Extract text from image or sticker' },
  { cmd: '.post [text]', desc: 'Post replied media/text to Status now' },
  { cmd: 'schedule / .schedule', desc: 'Queue post → set time on site' },
  { cmd: '.schedules / .cancelstatus [id]', desc: 'List or cancel queued Status posts' },
  { cmd: 'send [text]', desc: 'Reply to status/msg → send to DM (no dot)' },
  { cmd: '.sticker / .antisticker', desc: 'Convert media ↔ stickers' },
  { cmd: 'open', desc: 'Reveal View-Once privately (no dot)' },
  { cmd: '.fake online / .fakeonline on|off|status', desc: 'Fake Online parent switch (stays Online)' },
  { cmd: '.typing / .faketyping on|off|status', desc: 'Toggle Fake Typing (requires Fake Online)' },
  { cmd: '.autoreact / .react on|off', desc: 'Group auto-react (global: .globalreact)' },
  { cmd: '.channelreact on|off', desc: 'Toggle Channel Auto-React' },
  { cmd: '.autoreply on|off', desc: 'Toggle Keyword Auto-Reply' },
  { cmd: '.autostatus / .statusview / .statuslike', desc: 'Toggle Status Auto-View & Like' },
  { cmd: '.autoviewonce / .autovv on|off', desc: 'Toggle Auto-Capture View-Once' },
  { cmd: '.greetings / .autogreetings on|off', desc: 'Toggle Global Group Greetings' },
  { cmd: '.yes / .no', desc: 'Approve or skip catch-up alerts' },
  { cmd: '.tagall [msg]', desc: 'Numbered vertical mention list' },
  { cmd: '.hidetag / .hide [msg]', desc: 'Silent hidden mention of all' },
  { cmd: '.admins / .link / .groupinfo', desc: 'Admins, invite link & group audit' },
  { cmd: '.profile [@user] / .add <phone>', desc: 'Inspect profile & add member' },
  { cmd: '.anti', desc: 'View active group protections & limit' },
  { cmd: '.pin [24h|7d|30d] / .del [n]', desc: 'Pin message or bulk delete' },
  { cmd: '.kick / .promote / .demote', desc: 'Admin member role controls' },
  { cmd: '.lock / .close / .unlock / .open', desc: 'Restrict or open group chat' },
  { cmd: '.mute / .unmute / .muted', desc: 'Mute members, unmute & list (.mutelist)' },
  { cmd: '.antilink / .antibot on|off', desc: 'Link & rogue bot shields' },
  { cmd: '.antistatus / .antispam on|off', desc: 'Status mention & spam shields' },
  { cmd: '.antidelete / .antiedit on|off', desc: 'Silent private recovery toggles' },
  { cmd: '.warnlimit <1-20>', desc: 'Set shared max warning limit' },
  { cmd: '.autowelcome / .autogoodbye on|off', desc: 'Toggle welcome or goodbye' },
  { cmd: '.autoon on|off', desc: 'Toggle welcome & goodbye together' },
  { cmd: '.warn / .warns / .clearwarns / .resetwarns', desc: 'Warning system controls' },
  { cmd: '.spam [msg] [count] / .stop', desc: 'Fast burst (1–100 ms) & stop' },
  { cmd: '.plan / .plans / .buy / .expire', desc: 'Packages, checkout & expiry' },
  { cmd: '.owner / .share / .website / .signature', desc: 'Owner info, share & edition card' },
];

const MODE_LABELS: Record<AutoReplyMatchMode, string> = {
  contains: 'contains',
  exact: 'exact',
  starts_with: 'starts',
  similar: 'similar',
};

export const AutomationTabView = memo(function AutomationTabView({
  section = 'automation',
  activeSubTab,
  onSubTabChange,
  connected,
  totalGroups,
  allGroupJids = [],
  antiDeleteGroupCount,
  antiEditGroupCount,
  greetingEnabledGroupCount,
  antiDeleteConfig,
  antiDeleteLogs,
  antiEditConfig,
  antiEditLogs,
  statusAutomationConfig,
  statusAutomationLogs,
  statusHiddenState,
  channels,
  channelsLoading,
  channelsLastError,
  channelsLastUpdatedAt,
  vivAutoSendToDm = true,
  autoReactConfig,
  channelAutoReactConfig,
  channelAutoReactLogs,
  pendingStatuses,
  pendingStatusProcessing,
  autoReplyConfig,
  autoReplyLogs,
  groupGreetingsConfig,
  greetingLogs,
  groupSecurityConfig,
  groupSecurityLogs,
  scheduledStatuses,
  spamSettings,
  spamStatus,
  sendStatusLogs,
  stickerLogs,
  tagAllLogs,
  onToggleVivAutoSend,
  onUpdateAntiDeleteDirect,
  onUpdateAntiEditDirect,
  onUpdateStatusAutomation,
  fakeTypingConfig,
  onUpdateFakeTyping,
  newYearWishConfig,
  onUpdateNewYearWish,
  onRefreshHiddenStatuses,
  onSetHiddenStatusExemption,
  onUpdateAutoReactGlobal,
  onUpdateAutoReactEmojis,
  onBulkUpdateAntiDeleteGroups,
  onBulkUpdateAntiEditGroups,
  onUpdateChannelAutoReact,
  onUpdateChannelAutoReactChannel,
  onBulkUpdateChannelAutoReact,
  onRefreshChannels,
  onProcessPendingStatuses,
  onStopPendingStatuses,
  onClearPendingStatuses,
  onUpdateModerationPolicy,
  onUpdateAutoReplyEnabled,
  onAddAutoReplyRule,
  onUpdateAutoReplyRule,
  onDeleteAutoReplyRule,
  onUpdateGreetingsMaster,
  onUpdateSpamDelay,
  onStopSpam,
  onSetScheduledStatusTime,
  onTriggerScheduledStatusNow,
  onCancelScheduledStatus,
  onDeleteScheduledStatus,
  onOpenAutoReplyTab,
  vaultCount = 0,
  onOpenVaultTab,
  apiFetch,
  pendingHudCode,
  onClearPendingHudCode,
  onAutoReplyDirtyChange,
  uid,
  onApplyAutoReplySnapshot,
}: AutomationTabViewProps) {
  const [internalSubTab, setInternalSubTab] = useState<AutomationSubTab>(
    section === 'security'
      ? 'protections'
      : section === 'autoreply'
      ? 'autoreply'
      : 'controls'
  );
  const subTab = activeSubTab ?? internalSubTab;
  const setSubTab = (next: AutomationSubTab) => {
    setInternalSubTab(next);
    onSubTabChange?.(next);
  };
  const [groupEmojiInput, setGroupEmojiInput] = useState('');
  const [groupEmojiNotice, setGroupEmojiNotice] = useState<string | null>(null);
  const [bulkBusyKey, setBulkBusyKey] = useState<
    'antiDelete' | 'antiEdit' | 'channels' | null
  >(null);
  const [bulkFeedback, setBulkFeedback] = useState<{
    tone: 'success' | 'warning' | 'error';
    text: string;
  } | null>(null);
  const [expandedCards, setExpandedCards] = useState<
    Record<'fakeTyping' | 'statusView' | 'channels' | 'groupReact' | 'antiDelEdit', boolean>
  >({
    fakeTyping: false,
    statusView: false,
    channels: false,
    groupReact: false,
    antiDelEdit: false,
  });
  const toggleCardExpanded = (
    key: 'fakeTyping' | 'statusView' | 'channels' | 'groupReact' | 'antiDelEdit'
  ) => {
    setExpandedCards((prev) => ({ ...prev, [key]: !prev[key] }));
  };
  const effectiveFakeTyping = sanitizeFakeTypingConfig(fakeTypingConfig);
  const effectiveNewYearWish = sanitizeNewYearWishConfig(newYearWishConfig);
  const season = useSeason();
  const isNewYearSeasonActive =
    season.enabled && season.activeUpdate.style === 'newyear';
  const [resettingNewYearWish, setResettingNewYearWish] = useState(false);
  const [newYearResetNotice, setNewYearResetNotice] = useState<string | null>(null);
  const fakeTypingActive = effectiveFakeTyping.onlineEnabled && effectiveFakeTyping.enabled;
  const [pendingModalOpen, setPendingModalOpen] = useState(false);
  const [pendingSessionAutoLike, setPendingSessionAutoLike] = useState(false);
  const [hiddenModalOpen, setHiddenModalOpen] = useState(false);
  const [hiddenSearch, setHiddenSearch] = useState('');
  const [hiddenBusyJid, setHiddenBusyJid] = useState<string | null>(null);
  const [hiddenActionError, setHiddenActionError] = useState<string | null>(null);
  const [hiddenLogsOpen, setHiddenLogsOpen] = useState(false);
  const [hiddenLogsCopied, setHiddenLogsCopied] = useState(false);
  useEffect(() => {
    if (!hiddenActionError) return;
    showErrorPopup(hiddenActionError, 'Hidden Status Error');
    setHiddenActionError(null);
  }, [hiddenActionError]);
  const hiddenState = statusHiddenState ?? DEFAULT_HIDDEN_STATUS_STATE;
  const filteredHiddenContacts = useMemo(() => {
    const q = hiddenSearch.trim().toLowerCase();
    if (!q) return hiddenState.contacts;
    return hiddenState.contacts.filter(
      (c) =>
        c.displayName.toLowerCase().includes(q) ||
        c.jid.toLowerCase().includes(q) ||
        (c.phoneDisplay ?? '').toLowerCase().includes(q)
    );
  }, [hiddenState.contacts, hiddenSearch]);
  const [channelsModalOpen, setChannelsModalOpen] = useState(false);
  const [channelSearch, setChannelSearch] = useState('');
  const [channelBusyJid, setChannelBusyJid] = useState<string | null>(null);
  const [channelEmojiInput, setChannelEmojiInput] = useState('');
  const [channelEmojiNotice, setChannelEmojiNotice] = useState<string | null>(null);
  const effectiveChannelConfig = channelAutoReactConfig ?? DEFAULT_CHANNEL_AUTO_REACT_CONFIG;
  const channelStats = useMemo(
    () => countChannelReactStats(channels, effectiveChannelConfig),
    [channels, effectiveChannelConfig]
  );
  const filteredChannels = useMemo(() => {
    const q = channelSearch.trim().toLowerCase();
    if (!q) return channels;
    return channels.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.jid.toLowerCase().includes(q)
    );
  }, [channels, channelSearch]);
  const policy = groupSecurityConfig.policy ?? DEFAULT_UNIFIED_MODERATION_POLICY;
  const warningHistory = useMemo(
    () => normalizeWarningHistory(groupSecurityConfig.warningHistory),
    [groupSecurityConfig.warningHistory]
  );
  const [policyDraft, setPolicyDraft] = useState<UnifiedModerationPolicy>(policy);
  const [policySaving, setPolicySaving] = useState(false);
  const [policySavedNotice, setPolicySavedNotice] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [showInfo, setShowInfo] = useState(false);
  const [editingRuleId, setEditingRuleId] = useState<string | null>(null);
  const [trigger, setTrigger] = useState('');
  const [reply, setReply] = useState('');
  const [matchMode, setMatchMode] = useState<AutoReplyMatchMode>('contains');
  const [similarityPercent, setSimilarityPercent] = useState(DEFAULT_SIMILARITY_PERCENT);
  const [scope, setScope] = useState<AutoReplyScope>('all');
  const [groupReplyMode, setGroupReplyMode] = useState<AutoReplyGroupMode>('everyone');
  const [groupOnlyWhenReplied, setGroupOnlyWhenReplied] = useState(false);
  const [cooldownSeconds, setCooldownSeconds] = useState(DEFAULT_AUTO_REPLY_COOLDOWN_SECONDS);
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [formBusy, setFormBusy] = useState(false);
  const [testSample, setTestSample] = useState('');
  const [testScope, setTestScope] = useState<'direct' | 'groups'>('direct');
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [spamDelayDraft, setSpamDelayDraft] = useState(() =>
    clampSpamDelayMs(spamSettings.delayMs)
  );
  const [spamSaving, setSpamSaving] = useState(false);

  useEffect(() => {
    setPolicyDraft(policy);
  }, [policy.maxWarnings]);

  useEffect(() => {
    setSpamDelayDraft(clampSpamDelayMs(spamSettings.delayMs));
  }, [spamSettings.delayMs]);

  useEffect(() => {
    const hasActive = scheduledStatuses.some(
      (s) => s.status === 'pending' || s.status === 'awaiting_time'
    );
    if (!hasActive) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'hidden') return;
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, [scheduledStatuses]);

  // --- Auto-Reply Per-Account Live Cache + Local Draft + 2-Key HUD Save / Revert / Safety Net ---
  const liveCacheKey = uid ? getAutoReplyLiveCacheKey(uid) : null;
  const draftStorageKey = uid ? getAutoReplyDraftStorageKey(uid) : null;
  const [draftEnabled, setDraftEnabled] = useState<boolean>(autoReplyConfig.enabled);
  const [draftRules, setDraftRules] = useState<AutoReplyRule[]>(autoReplyConfig.rules);
  const [hudSnapshot, setHudSnapshot] = useState<AutoReplyHudSnapshot | null>(null);
  const [hudLoading, setHudLoading] = useState(false);
  const [hudHydrated, setHudHydrated] = useState(false);
  const [hudSaving, setHudSaving] = useState(false);
  const [hudReverting, setHudReverting] = useState(false);
  const [hudNotice, setHudNotice] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const [undoBackup, setUndoBackup] = useState<{ enabled: boolean; rules: AutoReplyRule[] } | null>(null);
  const draftDirtyRef = useRef(false);
  const userTouchedDraftRef = useRef(false);
  const hudHydratedRef = useRef(false);
  const liveBaselineRef = useRef<{ enabled: boolean; rules: AutoReplyRule[] }>({
    enabled: autoReplyConfig.enabled,
    rules: autoReplyConfig.rules,
  });
  const idleSaveTimerRef = useRef<number | null>(null);

  const isDraftMode = Boolean(apiFetch);

  const writePerAccountLiveCache = useCallback(
    (enabled: boolean, rules: AutoReplyRule[]) => {
      if (!liveCacheKey) return;
      try {
        localStorage.setItem(
          liveCacheKey,
          JSON.stringify({ enabled: Boolean(enabled), rules, updatedAt: Date.now() })
        );
      } catch {
        // Ignore storage quota errors
      }
    },
    [liveCacheKey]
  );

  const clearPerAccountDraft = useCallback(() => {
    if (!draftStorageKey) return;
    try {
      localStorage.removeItem(draftStorageKey);
    } catch {
      // Ignore storage errors
    }
  }, [draftStorageKey]);

  const computeIsDirty = useCallback(
    (enabledVal: boolean, rulesVal: AutoReplyRule[]) => {
      if (!isDraftMode) return false;
      if (!userTouchedDraftRef.current) return false;
      return !areAutoReplyConfigsEqual(
        { enabled: enabledVal, rules: rulesVal },
        liveBaselineRef.current
      );
    },
    [isDraftMode]
  );

  const hasUnsavedAutoReplyChanges = useMemo(
    () => computeIsDirty(draftEnabled, draftRules),
    [computeIsDirty, draftEnabled, draftRules]
  );
  draftDirtyRef.current = hasUnsavedAutoReplyChanges;
  hudHydratedRef.current = hudHydrated;

  const effectiveAutoReplyEnabled = isDraftMode ? draftEnabled : autoReplyConfig.enabled;
  const effectiveAutoReplyRules = isDraftMode ? draftRules : autoReplyConfig.rules;

  // Always remove the old broken global key once so accounts can never leak into each other
  useEffect(() => {
    try {
      localStorage.removeItem(LEGACY_AUTOREPLY_DRAFT_KEY);
    } catch {
      // Ignore
    }
  }, []);

  // Load authoritative Auto-Reply + HUD snapshot from MongoDB/server on entering Auto-Reply.
  // Reconciles live server state BEFORE ever checking any per-account unsaved local draft,
  // so stale/empty state on mount can NEVER overwrite real saved rules.
  useEffect(() => {
    if (!apiFetch || subTab !== 'autoreply') return;
    let cancelled = false;
    setHudLoading(true);

    // Helper: decide whether to apply a saved per-account user draft on top of server baseline
    const applyBaselineAndOptionalDraft = (
      serverCfg: { enabled: boolean; rules: AutoReplyRule[] },
      serverUpdatedAtIso?: string
    ) => {
      liveBaselineRef.current = {
        enabled: Boolean(serverCfg.enabled),
        rules: Array.isArray(serverCfg.rules) ? serverCfg.rules : [],
      };
      writePerAccountLiveCache(liveBaselineRef.current.enabled, liveBaselineRef.current.rules);
      onApplyAutoReplySnapshot?.({
        autoReplyConfig: {
          enabled: liveBaselineRef.current.enabled,
          rules: liveBaselineRef.current.rules,
        },
      });

      // Check per-account local draft ONLY if it was explicitly edited by the user
      if (draftStorageKey) {
        try {
          const raw = localStorage.getItem(draftStorageKey);
          if (raw) {
            const parsed = JSON.parse(raw) as {
              enabled?: unknown;
              rules?: unknown;
              updatedAt?: unknown;
              userEdited?: unknown;
            };
            const draftUpdatedMs = typeof parsed.updatedAt === 'number' ? parsed.updatedAt : 0;
            const serverUpdatedMs = serverUpdatedAtIso ? Date.parse(serverUpdatedAtIso) : 0;
            const isValidUserDraft =
              parsed.userEdited === true &&
              typeof parsed.enabled === 'boolean' &&
              Array.isArray(parsed.rules) &&
              (!Number.isFinite(serverUpdatedMs) || serverUpdatedMs === 0 || draftUpdatedMs > serverUpdatedMs);

            if (isValidUserDraft && Array.isArray(parsed.rules)) {
              const restoredRules = parsed.rules
                .map((r) => sanitizeAutoReplyRule(r))
                .filter((r): r is AutoReplyRule => Boolean(r));
              const differsFromServer = !areAutoReplyConfigsEqual(
                { enabled: parsed.enabled as boolean, rules: restoredRules },
                liveBaselineRef.current
              );
              const wouldSilentlyWipeRealRules =
                restoredRules.length === 0 &&
                parsed.enabled === false &&
                (liveBaselineRef.current.rules.length > 0 || liveBaselineRef.current.enabled);
              if (differsFromServer && !wouldSilentlyWipeRealRules) {
                userTouchedDraftRef.current = true;
                setDraftEnabled(parsed.enabled as boolean);
                setDraftRules(restoredRules);
                setHudNotice({
                  tone: 'ok',
                  text: 'Restored your unsaved Auto-Reply draft for this account. Tap Save to apply or Discard to keep live rules.',
                });
                return;
              }
            }
            // Stale, duplicate, or unsafe empty draft — clear it cleanly
            localStorage.removeItem(draftStorageKey);
          }
        } catch {
          clearPerAccountDraft();
        }
      }

      userTouchedDraftRef.current = false;
      setDraftEnabled(liveBaselineRef.current.enabled);
      setDraftRules(liveBaselineRef.current.rules);
    };

    void apiFetch('/api/whatsapp/auto-reply/hud', { cache: 'no-store' })
      .then((res) => res.json().catch(() => ({})))
      .then((data) => {
        if (cancelled) return;
        const hud = data.hud as AutoReplyHudSnapshot | undefined;
        if (hud) {
          setHudSnapshot(hud);
        }
        const rawCfg = data.autoReplyConfig as
          | { enabled?: unknown; rules?: unknown }
          | undefined;
        if (rawCfg && typeof rawCfg.enabled === 'boolean' && Array.isArray(rawCfg.rules)) {
          const cleanRules = rawCfg.rules
            .map((r) => sanitizeAutoReplyRule(r))
            .filter((r): r is AutoReplyRule => Boolean(r));
          applyBaselineAndOptionalDraft(
            { enabled: rawCfg.enabled, rules: cleanRules },
            hud?.updatedAt
          );
        } else {
          // Fallback to active HUD slot if server response omitted autoReplyConfig
          const activeVersion =
            hud?.activeSlot === 'previous' && hud.previous
              ? hud.previous
              : hud?.current ?? hud?.previous ?? null;
          if (activeVersion) {
            applyBaselineAndOptionalDraft(
              { enabled: activeVersion.enabled, rules: activeVersion.rules },
              hud?.updatedAt || activeVersion.savedAt
            );
          }
        }
      })
      .catch(() => {
        // Offline fallback: stay on this account's own live cache / current prop without marking dirty
        if (!cancelled) {
          liveBaselineRef.current = {
            enabled: autoReplyConfig.enabled,
            rules: autoReplyConfig.rules,
          };
          userTouchedDraftRef.current = false;
          setDraftEnabled(autoReplyConfig.enabled);
          setDraftRules(autoReplyConfig.rules);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setHudLoading(false);
          setHudHydrated(true);
        }
      });
    return () => {
      cancelled = true;
    };
    // Intentionally run on tab/account mount rather than on every autoReplyConfig prop tick
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [apiFetch, subTab, uid]);

  // Keep draft aligned with live server updates whenever the user has NOT touched the draft
  useEffect(() => {
    if (userTouchedDraftRef.current) return;
    liveBaselineRef.current = {
      enabled: autoReplyConfig.enabled,
      rules: autoReplyConfig.rules,
    };
    setDraftEnabled(autoReplyConfig.enabled);
    setDraftRules(autoReplyConfig.rules);
  }, [autoReplyConfig.enabled, autoReplyConfig.rules]);

  // Persist local draft immediately ONLY when the user genuinely made unsaved edits
  useEffect(() => {
    if (!isDraftMode || !draftStorageKey || !hudHydrated) return;
    try {
      if (userTouchedDraftRef.current && hasUnsavedAutoReplyChanges) {
        localStorage.setItem(
          draftStorageKey,
          JSON.stringify({
            enabled: draftEnabled,
            rules: draftRules,
            updatedAt: Date.now(),
            userEdited: true,
          })
        );
      } else if (!hasUnsavedAutoReplyChanges) {
        localStorage.removeItem(draftStorageKey);
      }
    } catch {
      // Ignore storage quota errors
    }
  }, [isDraftMode, draftStorageKey, hudHydrated, hasUnsavedAutoReplyChanges, draftEnabled, draftRules]);

  const handleDiscardAutoReplyDraft = useCallback(() => {
    userTouchedDraftRef.current = false;
    clearPerAccountDraft();
    setDraftEnabled(liveBaselineRef.current.enabled);
    setDraftRules(liveBaselineRef.current.rules);
    setHudNotice({ tone: 'ok', text: 'Discarded unsaved edits — showing your live saved Auto-Reply.' });
    window.setTimeout(() => setHudNotice((curr) => (curr?.tone === 'ok' ? null : curr)), 3500);
  }, [clearPerAccountDraft]);

  const handleSaveAutoReplyHud = useCallback(async (): Promise<boolean> => {
    if (!apiFetch || hudSaving) return false;
    setHudSaving(true);
    setHudNotice(null);
    try {
      const res = await apiFetch('/api/whatsapp/auto-reply/hud/save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          enabled: draftEnabled,
          rules: draftRules,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setHudNotice({ tone: 'error', text: data.error || 'Could not save Auto-Reply HUD.' });
        return false;
      }
      if (data.hud) {
        setHudSnapshot(data.hud as AutoReplyHudSnapshot);
      }
      const savedCfg = data.state?.autoReplyConfig ?? {
        enabled: draftEnabled,
        rules: draftRules,
      };
      liveBaselineRef.current = {
        enabled: Boolean(savedCfg.enabled),
        rules: Array.isArray(savedCfg.rules) ? savedCfg.rules : [],
      };
      userTouchedDraftRef.current = false;
      setDraftEnabled(liveBaselineRef.current.enabled);
      setDraftRules(liveBaselineRef.current.rules);
      writePerAccountLiveCache(liveBaselineRef.current.enabled, liveBaselineRef.current.rules);
      clearPerAccountDraft();
      if (data.state) {
        onApplyAutoReplySnapshot?.(data.state);
      }
      const newCode = data.hud?.current?.code ? ` · New HUD: ${data.hud.current.code}` : '';
      setHudNotice({ tone: 'ok', text: `Saved all Auto-Reply changes${newCode}` });
      window.setTimeout(() => setHudNotice((curr) => (curr?.tone === 'ok' ? null : curr)), 4500);
      return true;
    } catch {
      setHudNotice({ tone: 'error', text: 'Network error while saving — draft kept safely on this device.' });
      return false;
    } finally {
      setHudSaving(false);
    }
  }, [apiFetch, hudSaving, draftEnabled, draftRules, onApplyAutoReplySnapshot, writePerAccountLiveCache, clearPerAccountDraft]);

  const handleRevertAutoReplyHud = useCallback(async () => {
    if (!apiFetch || hudReverting || !hudSnapshot?.previous) return;
    setHudReverting(true);
    setHudNotice(null);
    try {
      const res = await apiFetch('/api/whatsapp/auto-reply/hud/revert', { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setHudNotice({ tone: 'error', text: data.error || 'Could not revert HUD.' });
        return;
      }
      if (data.hud) setHudSnapshot(data.hud as AutoReplyHudSnapshot);
      if (data.state?.autoReplyConfig) {
        const nextEnabled = Boolean(data.state.autoReplyConfig.enabled);
        const nextRules = data.state.autoReplyConfig.rules as AutoReplyRule[];
        liveBaselineRef.current = { enabled: nextEnabled, rules: nextRules };
        userTouchedDraftRef.current = false;
        setDraftEnabled(nextEnabled);
        setDraftRules(nextRules);
        writePerAccountLiveCache(nextEnabled, nextRules);
        clearPerAccountDraft();
        onApplyAutoReplySnapshot?.(data.state);
      }
      setHudNotice({
        tone: 'ok',
        text: data.hud?.activeSlot === 'previous'
          ? `Reverted to previous HUD (${data.hud.previous?.code || ''})`
          : `Switched back to latest HUD (${data.hud.current?.code || ''})`,
      });
    } catch {
      setHudNotice({ tone: 'error', text: 'Network error while reverting.' });
    } finally {
      setHudReverting(false);
    }
  }, [apiFetch, hudReverting, hudSnapshot, onApplyAutoReplySnapshot, writePerAccountLiveCache, clearPerAccountDraft]);

  // Notify App.tsx so switching away from Auto-Reply warns the user ONLY on real user edits
  useEffect(() => {
    onAutoReplyDirtyChange?.(hasUnsavedAutoReplyChanges, handleSaveAutoReplyHud);
  }, [hasUnsavedAutoReplyChanges, handleSaveAutoReplyHud, onAutoReplyDirtyChange]);

  // 5-minute idle auto-save + browser leave warning.
  // Strictly gated behind userTouchedDraftRef + hudHydratedRef, and NEVER auto-saves an empty wipe
  // when the account currently has live saved rules/enabled state.
  useEffect(() => {
    if (!isDraftMode || !hudHydrated || !hasUnsavedAutoReplyChanges || !userTouchedDraftRef.current) {
      if (idleSaveTimerRef.current !== null) {
        window.clearTimeout(idleSaveTimerRef.current);
        idleSaveTimerRef.current = null;
      }
      return;
    }

    const wouldWipeLiveRules =
      draftRules.length === 0 &&
      !draftEnabled &&
      (liveBaselineRef.current.rules.length > 0 || liveBaselineRef.current.enabled);

    if (!wouldWipeLiveRules) {
      idleSaveTimerRef.current = window.setTimeout(() => {
        if (userTouchedDraftRef.current && draftDirtyRef.current && hudHydratedRef.current) {
          void handleSaveAutoReplyHud();
        }
      }, 5 * 60_000);
    }

    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = 'You have unsaved Auto-Reply changes. Save first or they will stay in your draft.';
    };

    const onPageHide = () => {
      if (
        !userTouchedDraftRef.current ||
        !draftDirtyRef.current ||
        !hudHydratedRef.current ||
        wouldWipeLiveRules ||
        !apiFetch
      ) {
        return;
      }
      void apiFetch('/api/whatsapp/auto-reply/hud/save', {
        method: 'POST',
        keepalive: true,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: draftEnabled, rules: draftRules }),
      }).catch(() => undefined);
    };

    window.addEventListener('beforeunload', onBeforeUnload);
    window.addEventListener('pagehide', onPageHide);
    return () => {
      if (idleSaveTimerRef.current !== null) {
        window.clearTimeout(idleSaveTimerRef.current);
        idleSaveTimerRef.current = null;
      }
      window.removeEventListener('beforeunload', onBeforeUnload);
      window.removeEventListener('pagehide', onPageHide);
    };
  }, [isDraftMode, hudHydrated, hasUnsavedAutoReplyChanges, draftEnabled, draftRules, handleSaveAutoReplyHud, apiFetch]);

  const activeRuleCount = effectiveAutoReplyRules.filter((r) => r.enabled).length;
  const pendingSchedulesCount = scheduledStatuses.filter(
    (s) => s.status === 'awaiting_time' || s.status === 'pending'
  ).length;
  const totalLogsCount =
    autoReplyLogs.length +
    greetingLogs.length +
    groupSecurityLogs.length +
    antiDeleteLogs.length +
    antiEditLogs.length +
    statusAutomationLogs.length +
    channelAutoReactLogs.length +
    stickerLogs.length +
    sendStatusLogs.length +
    tagAllLogs.length;

  const handleSaveSpamDelay = async (nextVal: number) => {
    const clamped = clampSpamDelayMs(nextVal);
    setSpamDelayDraft(clamped);
    setSpamSaving(true);
    try {
      await onUpdateSpamDelay(clamped);
    } finally {
      setSpamSaving(false);
    }
  };

  const resetForm = () => {
    setEditingRuleId(null);
    setTrigger('');
    setReply('');
    setMatchMode('contains');
    setSimilarityPercent(DEFAULT_SIMILARITY_PERCENT);
    setScope('all');
    setGroupReplyMode('everyone');
    setGroupOnlyWhenReplied(false);
    setCooldownSeconds(DEFAULT_AUTO_REPLY_COOLDOWN_SECONDS);
    setCaseSensitive(false);
    setShowForm(false);
  };

  const openNewRuleForm = () => {
    if (showForm && !editingRuleId) {
      resetForm();
      return;
    }
    setEditingRuleId(null);
    setTrigger('');
    setReply('');
    setMatchMode('contains');
    setSimilarityPercent(DEFAULT_SIMILARITY_PERCENT);
    setScope('all');
    setGroupReplyMode('everyone');
    setGroupOnlyWhenReplied(false);
    setCooldownSeconds(DEFAULT_AUTO_REPLY_COOLDOWN_SECONDS);
    setCaseSensitive(false);
    setShowForm(true);
  };

  const openEditRule = (rule: AutoReplyRule) => {
    setEditingRuleId(rule.id);
    setTrigger(rule.trigger);
    setReply(rule.reply);
    setMatchMode(rule.matchMode);
    setSimilarityPercent(clampSimilarityPercent(rule.similarityPercent));
    setScope(rule.scope);
    setGroupReplyMode(resolveGroupReplyMode(rule));
    setGroupOnlyWhenReplied(Boolean(rule.groupOnlyWhenReplied));
    setCooldownSeconds(rule.cooldownSeconds);
    setCaseSensitive(rule.caseSensitive);
    setShowForm(true);
  };

  // Live clash check prevents creating or editing a duplicate/conflicting answer
  const liveConflict = useMemo(() => {
    if (!showForm || !trigger.trim()) return null;
    const candidate = sanitizeAutoReplyRule({
      id: editingRuleId || '__draft__',
      trigger: trigger.trim(),
      reply: reply.trim() || '__placeholder__',
      matchMode,
      similarityPercent,
      scope,
      cooldownSeconds,
      caseSensitive,
      enabled: true,
    });
    if (!candidate) return null;
    return findAutoReplyRuleConflict(
      candidate,
      effectiveAutoReplyRules,
      editingRuleId || undefined
    );
  }, [
    showForm,
    editingRuleId,
    trigger,
    reply,
    matchMode,
    similarityPercent,
    scope,
    cooldownSeconds,
    caseSensitive,
    effectiveAutoReplyRules,
  ]);

  const liveTestMatch = useMemo(() => {
    if (!showInfo || !testSample.trim()) return null;
    return previewAutoReplyMatch(effectiveAutoReplyRules, testSample, testScope);
  }, [showInfo, testSample, testScope, effectiveAutoReplyRules]);

  const handleSubmitRule = async (e: FormEvent) => {
    e.preventDefault();
    if (!trigger.trim() || !reply.trim() || liveConflict) return;
    setFormBusy(true);
    try {
      const payload = {
        trigger: trigger.trim(),
        reply: reply.trim(),
        matchMode,
        similarityPercent: clampSimilarityPercent(similarityPercent),
        scope,
        groupReplyMode: scope === 'direct' ? undefined : groupReplyMode,
        groupOnlyWhenTagged: scope === 'direct' ? false : groupReplyMode === 'mentioned_only',
        groupOnlyWhenReplied: scope === 'direct' ? false : groupOnlyWhenReplied,
        cooldownSeconds,
        caseSensitive,
      };
      if (isDraftMode) {
        const nextCandidate = sanitizeAutoReplyRule({
          id: editingRuleId || `draft_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          ...payload,
          enabled: editingRuleId
            ? draftRules.find((r) => r.id === editingRuleId)?.enabled ?? true
            : true,
        });
        if (nextCandidate) {
          userTouchedDraftRef.current = true;
          setDraftRules((prev) =>
            editingRuleId
              ? prev.map((r) => (r.id === editingRuleId ? nextCandidate : r))
              : [nextCandidate, ...prev]
          );
          resetForm();
        }
        return;
      }
      const ok = editingRuleId
        ? await onUpdateAutoReplyRule(editingRuleId, payload)
        : await onAddAutoReplyRule({ ...payload, enabled: true });
      if (ok) resetForm();
    } finally {
      setFormBusy(false);
    }
  };

  return (
    <div className="space-y-4 phantom-view-enter">
      {/* Compact Title + Inner Segmented Switcher */}
      <div
        className={`flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 ${
          section !== 'autoreply'
            ? 'sticky top-[var(--phantom-sticky-top,56px)] lg:top-[var(--phantom-sticky-top-lg,64px)] z-20 w-full max-w-full min-w-0 pt-2 pb-2 bg-[#09090F]/95 backdrop-blur-md border-b border-white/[0.06]'
            : ''
        }`}
      >
        <div className="min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <h1 className="text-xl font-semibold tracking-tight text-zinc-100">
              {section === 'security'
                ? 'Security & Protections'
                : section === 'autoreply'
                ? 'Auto-Reply'
                : 'Controls'}
            </h1>
            {section !== 'autoreply' && (
              <>
                <PageRefChip
                  tab={section === 'security' ? 'security' : 'automation'}
                  refTag={section === 'security' ? 'security_page' : 'automation_page'}
                  label="Link"
                  className="!min-h-[26px] !py-0.5 !px-2 !text-[10px]"
                />
                {section !== 'security' && (
                  <>
                    <VideoGuideChip placement="controls" />
                    <VideoGuideChip placement="automation" />
                  </>
                )}
              </>
            )}
          </div>
          {section === 'security' ? (
            <p className="text-xs text-zinc-400 mt-0.5">
              Anti-Link, Anti-Spam, Anti-Bot, Anti-Status, Anti-Delete, and Anti-Edit overview.
            </p>
          ) : section === 'autoreply' ? (
            <p className="text-xs text-zinc-400 mt-0.5">
              Create keyword reply rules for direct chats and groups with smart matching and cooldowns.
            </p>
          ) : (
            <p className="text-xs text-zinc-400 mt-0.5">
              All universal switches in one place. Individual group overrides live inside each group.
            </p>
          )}
        </div>

        {section !== 'autoreply' && (
          <div className="grid grid-cols-4 gap-1 p-1 rounded-xl bg-[#12121A] border border-white/[0.08] sm:w-auto">
            {(
              [
                { id: 'controls', label: 'Controls', onClick: () => setSubTab('controls'), active: subTab === 'controls' },
                { id: 'protections', label: 'Security', onClick: () => setSubTab('protections'), active: subTab === 'protections' },
                ...(onOpenVaultTab
                  ? [
                      {
                        id: 'vault' as const,
                        label: `Vault${vaultCount > 0 ? ` (${vaultCount})` : ''}`,
                        onClick: onOpenVaultTab,
                        active: false,
                      },
                    ]
                  : []),
                {
                  id: 'logs',
                  label: `Logs${totalLogsCount > 0 ? ` (${totalLogsCount})` : ''}`,
                  onClick: () => setSubTab('logs'),
                  active: subTab === 'logs',
                },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                data-testid={`automation-subtab-${item.id}`}
                onClick={item.onClick}
                className={`min-h-[34px] min-w-0 px-1.5 sm:px-3 py-1 text-[11px] sm:text-xs font-medium rounded-lg transition-colors truncate tabular-nums cursor-pointer ${
                  item.active
                    ? 'bg-[#8B5CF6] text-white font-semibold'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Pending Status Modal */}
      {pendingModalOpen && (
        <ModalPortal>
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Pending Status Queue"
            onClick={(e) => {
              if (e.target === e.currentTarget) setPendingModalOpen(false);
            }}
            className="fixed inset-0 z-[70] flex items-center justify-center bg-black/75 backdrop-blur-sm p-4 overscroll-contain touch-none"
          >
            <div className="w-full max-w-md max-h-[88dvh] overflow-y-auto touch-auto rounded-2xl bg-[#12121A] border border-white/[0.12] p-5 space-y-4 shadow-2xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-zinc-100">Pending Statuses</h2>
                <p className="text-xs text-zinc-400 mt-0.5">
                  Previously received statuses saved while Auto View was OFF.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPendingModalOpen(false)}
                className="px-2.5 py-1 text-xs rounded-lg bg-[#181824] text-zinc-300 hover:text-white"
              >
                Close
              </button>
            </div>

            <div className="grid grid-cols-3 gap-2 text-center">
              <div className="rounded-xl bg-[#0E0E15] border border-white/[0.08] p-2.5">
                <p className="text-[10px] font-mono text-zinc-500 uppercase">Queued</p>
                <p className="text-lg font-semibold text-zinc-100 tabular-nums">
                  {pendingStatuses.length}
                </p>
              </div>
              <div className="rounded-xl bg-[#0E0E15] border border-white/[0.08] p-2.5">
                <p className="text-[10px] font-mono text-zinc-500 uppercase">Viewed</p>
                <p className="text-lg font-semibold text-[#A78BFA] tabular-nums">
                  {pendingStatusProcessing.viewed}
                </p>
              </div>
              <div className="rounded-xl bg-[#0E0E15] border border-white/[0.08] p-2.5">
                <p className="text-[10px] font-mono text-zinc-500 uppercase">Remaining</p>
                <p className="text-lg font-semibold text-amber-300 tabular-nums">
                  {pendingStatusProcessing.running
                    ? pendingStatusProcessing.remaining
                    : pendingStatuses.length}
                </p>
              </div>
            </div>

            {(statusAutomationConfig.autoViewEnabled ||
              statusAutomationConfig.autoLikeEnabled) && (
              <div className="rounded-xl bg-amber-500/10 border border-amber-500/30 px-3.5 py-2.5 text-xs text-amber-200 space-y-2">
                <p>
                  Switch OFF <strong>Auto View</strong> (which also turns OFF Auto Like) before processing Pending Statuses.
                </p>
                <button
                  type="button"
                  onClick={() =>
                    onUpdateStatusAutomation({
                      autoViewEnabled: false,
                      autoLikeEnabled: false,
                    })
                  }
                  className="px-3 py-1.5 text-[11px] font-semibold rounded-lg bg-amber-400 text-[#1F1402]"
                >
                  Turn Auto View OFF
                </button>
              </div>
            )}

            <label className="rounded-xl bg-[#0E0E15] border border-white/[0.08] px-3.5 py-2.5 flex items-center justify-between gap-3 cursor-pointer">
              <div>
                <p className="text-xs font-medium text-zinc-200">
                  Auto Like for this session (💚)
                </p>
                <p className="text-[11px] text-zinc-500">
                  Applies only while processing these pending statuses.
                </p>
              </div>
              <input
                type="checkbox"
                checked={pendingSessionAutoLike}
                onChange={(e) => setPendingSessionAutoLike(e.target.checked)}
                disabled={pendingStatusProcessing.running}
                className="accent-[#8B5CF6] w-4 h-4"
              />
            </label>

            {pendingStatusProcessing.total > 0 && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px] font-mono text-zinc-400 tabular-nums">
                  <span>
                    {pendingStatusProcessing.running
                      ? `Viewing ${pendingStatusProcessing.currentPosterName || '...'}`
                      : 'Last session'}
                  </span>
                  <span>
                    {pendingStatusProcessing.processed}/{pendingStatusProcessing.total}
                  </span>
                </div>
                <div className="h-2 rounded-full bg-[#0E0E15] overflow-hidden border border-white/[0.08]">
                  <div
                    className="h-full bg-[#8B5CF6] transition-all"
                    style={{
                      width: `${Math.min(
                        100,
                        Math.round(
                          (pendingStatusProcessing.processed /
                            Math.max(1, pendingStatusProcessing.total)) *
                            100
                        )
                      )}%`,
                    }}
                  />
                </div>
                <p className="text-[10px] font-mono text-zinc-500 tabular-nums">
                  Liked: {pendingStatusProcessing.liked} · Expired: {pendingStatusProcessing.expired} · Failed: {pendingStatusProcessing.failed}
                </p>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              {pendingStatusProcessing.running ? (
                <button
                  type="button"
                  onClick={() => void onStopPendingStatuses()}
                  className="flex-1 min-h-[40px] inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-xl bg-rose-500 hover:bg-rose-400 text-white"
                >
                  <Square className="w-3.5 h-3.5 fill-current" aria-hidden="true" />
                  Stop Processing
                </button>
              ) : (
                <button
                  type="button"
                  disabled={
                    !connected ||
                    pendingStatuses.length === 0 ||
                    statusAutomationConfig.autoViewEnabled ||
                    statusAutomationConfig.autoLikeEnabled
                  }
                  onClick={() => void onProcessPendingStatuses(pendingSessionAutoLike)}
                  className="flex-1 min-h-[40px] inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] disabled:opacity-45 disabled:cursor-not-allowed text-white"
                >
                  <Play className="w-3.5 h-3.5 fill-current" aria-hidden="true" />
                  Start Auto View ({pendingStatuses.length})
                </button>
              )}

              {pendingStatuses.length > 0 && !pendingStatusProcessing.running && (
                <button
                  type="button"
                  onClick={() => void onClearPendingStatuses()}
                  className="min-h-[40px] px-3 py-2 text-xs font-medium rounded-xl bg-[#181824] hover:bg-[#222233] text-zinc-300 border border-white/[0.12]"
                >
                  Clear
                </button>
              )}
            </div>
            </div>
          </div>
        </ModalPortal>
      )}

      {/* Hidden (Muted) WhatsApp Statuses Modal */}
      {hiddenModalOpen && (
        <ModalPortal>
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Hidden WhatsApp Statuses"
            onClick={(e) => {
              if (e.target === e.currentTarget) {
                setHiddenActionError(null);
                setHiddenModalOpen(false);
              }
            }}
            className="fixed inset-0 z-[70] flex items-center justify-center bg-black/75 backdrop-blur-sm p-4 overscroll-contain touch-none"
          >
            <div className="w-full max-w-lg touch-auto rounded-2xl bg-[#12121A] border border-white/[0.12] p-5 space-y-4 shadow-2xl max-h-[88dvh] flex flex-col">
            <div className="flex items-start justify-between gap-3 shrink-0">
              <div className="min-w-0">
                <h2 className="text-base font-semibold text-zinc-100 flex items-center gap-2">
                  <EyeOff className="w-4 h-4 text-[#A78BFA]" aria-hidden="true" />
                  Hidden Statuses
                </h2>
                <p className="text-xs text-zinc-400 mt-0.5">
                  Contacts muted/hidden inside WhatsApp. PHANTOM skips them unless exempted here.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setHiddenActionError(null);
                  setHiddenModalOpen(false);
                }}
                className="px-2.5 py-1 text-xs rounded-lg bg-[#181824] text-zinc-300 hover:text-white shrink-0"
              >
                Close
              </button>
            </div>

            <div className="grid grid-cols-3 gap-2 text-center shrink-0">
              <div className="rounded-xl bg-[#0E0E15] border border-white/[0.08] p-2.5">
                <p className="text-[10px] font-mono text-zinc-500 uppercase">Hidden on WA</p>
                <p className="text-lg font-semibold text-zinc-100 tabular-nums">
                  {hiddenState.totalHiddenCount}
                </p>
              </div>
              <div className="rounded-xl bg-[#0E0E15] border border-white/[0.08] p-2.5">
                <p className="text-[10px] font-mono text-zinc-500 uppercase">Skipped</p>
                <p className="text-lg font-semibold text-rose-300 tabular-nums">
                  {hiddenState.blockedCount}
                </p>
              </div>
              <div className="rounded-xl bg-[#0E0E15] border border-white/[0.08] p-2.5">
                <p className="text-[10px] font-mono text-zinc-500 uppercase">Exempted</p>
                <p className="text-lg font-semibold text-[#A78BFA] tabular-nums">
                  {hiddenState.exemptedCount}
                </p>
              </div>
            </div>

            <div className="rounded-xl bg-[#0E0E15] border border-white/[0.08] px-3 py-2 text-[11px] text-zinc-400 leading-relaxed shrink-0">
              Exempted contacts remain muted on WhatsApp while PHANTOM continues to view and react to their updates automatically.
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <div className="relative flex-1">
                <Search
                  className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                />
                <input
                  type="text"
                  value={hiddenSearch}
                  onChange={(e) => setHiddenSearch(e.target.value)}
                  placeholder="Search hidden contacts..."
                  className="w-full min-h-[36px] pl-8 pr-3 py-1.5 text-xs rounded-lg bg-[#0E0E15] border border-white/[0.08] text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-[#8B5CF6]"
                />
              </div>
              <button
                type="button"
                disabled={!connected || hiddenState.scanning}
                onClick={() => {
                  setHiddenActionError(null);
                  void onRefreshHiddenStatuses();
                }}
                className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-[#181824] hover:bg-[#222233] disabled:opacity-45 disabled:cursor-not-allowed text-[#C4B5FD] border border-white/[0.12] shrink-0"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${hiddenState.scanning ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
                {hiddenState.scanning ? 'Scanning' : 'Refresh'}
              </button>
            </div>

            {hiddenState.scanError && (
              <div className="rounded-xl bg-amber-500/10 border border-amber-500/30 px-3 py-2 flex items-center justify-between gap-2 text-xs text-amber-200 shrink-0">
                <span className="leading-snug">
                  {sanitizeUserErrorMessage(hiddenState.scanError)}
                </span>
                <button
                  type="button"
                  onClick={() => setHiddenLogsOpen(true)}
                  className="text-amber-300 hover:text-white underline font-semibold shrink-0"
                >
                  Raw Logs
                </button>
              </div>
            )}

            <div className="flex-1 min-h-[140px] max-h-72 overflow-y-auto divide-y divide-white/[0.06] rounded-xl bg-[#0E0E15] border border-white/[0.08]">
              {filteredHiddenContacts.length === 0 ? (
                <div className="px-4 py-8 text-center text-xs text-zinc-500 space-y-1">
                  <p>
                    {hiddenState.scanning
                      ? 'Scanning your real WhatsApp hidden status list...'
                      : hiddenState.totalHiddenCount === 0
                        ? connected
                          ? 'No hidden/muted WhatsApp statuses found yet. Tap Refresh to re-scan.'
                          : 'Connect WhatsApp to scan your hidden statuses.'
                        : 'No hidden contacts match your search.'}
                  </p>
                </div>
              ) : (
                filteredHiddenContacts.map((contact) => {
                  const busy = hiddenBusyJid === contact.jid;
                  const showPhone =
                    Boolean(contact.phoneDisplay) &&
                    contact.phoneDisplay !== contact.displayName;
                  return (
                    <div
                      key={contact.jid}
                      className="px-3.5 py-2.5 flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 min-w-0 flex-wrap">
                          <p className="text-xs font-medium text-zinc-100 truncate">
                            {contact.displayName}
                          </p>
                          {contact.hasActiveStatus && (
                            <span className="px-1.5 py-0.5 rounded text-[10px] font-mono shrink-0 bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                              Active
                            </span>
                          )}
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-mono shrink-0 ${
                              contact.exempted
                                ? 'bg-[#8B5CF6]/20 text-[#C4B5FD] border border-[#8B5CF6]/35'
                                : 'bg-zinc-800 text-zinc-400 border border-white/[0.08]'
                            }`}
                          >
                            {contact.exempted ? 'Exempted' : 'Skipped'}
                          </span>
                        </div>
                        {showPhone && (
                          <p className="text-[11px] font-mono text-zinc-500 truncate mt-0.5">
                            {contact.phoneDisplay}
                          </p>
                        )}
                      </div>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={async () => {
                          setHiddenActionError(null);
                          setHiddenBusyJid(contact.jid);
                          try {
                            const err = await onSetHiddenStatusExemption(
                              contact.jid,
                              !contact.exempted
                            );
                            if (err) setHiddenActionError(err);
                          } finally {
                            setHiddenBusyJid(null);
                          }
                        }}
                        className={`min-h-[32px] px-2.5 py-1 text-[11px] font-semibold rounded-lg transition-colors disabled:opacity-50 shrink-0 ${
                          contact.exempted
                            ? 'bg-[#181824] hover:bg-[#222233] text-zinc-300 border border-white/[0.12]'
                            : 'bg-[#8B5CF6] hover:bg-[#7C3AED] text-white'
                        }`}
                      >
                        {busy
                          ? 'Saving...'
                          : contact.exempted
                            ? 'Return to Hidden'
                            : 'Exempt'}
                      </button>
                    </div>
                  );
                })
              )}
            </div>

            <div className="space-y-2 shrink-0">
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setHiddenLogsOpen((prev) => !prev)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-mono rounded-lg bg-[#181824] hover:bg-[#222233] text-zinc-300 border border-white/[0.1]"
                >
                  <Terminal className="w-3.5 h-3.5 text-[#A78BFA]" aria-hidden="true" />
                  {hiddenLogsOpen ? 'Hide Raw Logs' : 'Raw Logs'}
                  {hiddenState.diagnostics?.rawLogLines?.length ? (
                    <span className="text-[10px] text-zinc-500">
                      ({hiddenState.diagnostics.rawLogLines.length})
                    </span>
                  ) : null}
                </button>
                {hiddenState.lastScannedAt && (
                  <p className="text-[10px] font-mono text-zinc-500 text-right">
                    Last scanned: {formatShortTime(hiddenState.lastScannedAt)}
                  </p>
                )}
              </div>

              {hiddenLogsOpen && (
                <div className="rounded-xl bg-[#09090F] border border-white/[0.1] p-2.5 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] font-mono uppercase tracking-wider text-zinc-400">
                      Raw Hidden Status Sync & Decision Logs
                    </span>
                    <button
                      type="button"
                      disabled={!hiddenState.diagnostics?.rawLogLines?.length}
                      onClick={() => {
                        const text = (hiddenState.diagnostics?.rawLogLines ?? []).join('\n');
                        if (!text) return;
                        void navigator.clipboard?.writeText(text).then(() => {
                          setHiddenLogsCopied(true);
                          setTimeout(() => setHiddenLogsCopied(false), 1800);
                        });
                      }}
                      className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-mono rounded bg-[#181824] hover:bg-[#222233] disabled:opacity-40 text-[#C4B5FD] border border-white/[0.1]"
                    >
                      {hiddenLogsCopied ? (
                        <>
                          <Check className="w-3 h-3" aria-hidden="true" />
                          Copied
                        </>
                      ) : (
                        <>
                          <Copy className="w-3 h-3" aria-hidden="true" />
                          Copy
                        </>
                      )}
                    </button>
                  </div>
                  <pre className="max-h-40 overflow-auto text-[10px] leading-relaxed font-mono text-zinc-300 whitespace-pre-wrap break-all select-text">
                    {hiddenState.diagnostics?.rawLogLines?.length
                      ? hiddenState.diagnostics.rawLogLines.join('\n')
                      : 'No scan logs yet. Connect WhatsApp and tap Refresh.'}
                  </pre>
                </div>
              )}
            </div>
            </div>
          </div>
        </ModalPortal>
      )}

      {/* All Channels Auto-React Modal */}
      {channelsModalOpen && (
        <ModalPortal>
          <div
            role="dialog"
            aria-modal="true"
            aria-label="All Channels"
            onClick={(e) => {
              if (e.target === e.currentTarget) setChannelsModalOpen(false);
            }}
            className="fixed inset-0 z-[70] flex items-center justify-center bg-black/75 backdrop-blur-sm p-4 overscroll-contain touch-none"
          >
            <div className="w-full max-w-md max-h-[88dvh] touch-auto flex flex-col rounded-2xl bg-[#12121A] border border-white/[0.12] p-5 gap-3.5 shadow-2xl">
              <div className="flex items-start justify-between gap-3 shrink-0">
                <div>
                  <h2 className="text-base font-semibold text-zinc-100">All Channels</h2>
                  <p className="text-xs text-zinc-400 mt-0.5 tabular-nums">
                    {channelStats.total > 0
                      ? `${channelStats.active} of ${channelStats.total} channels ON${
                          channelsLastUpdatedAt ? ` · ${formatShortTime(channelsLastUpdatedAt)}` : ''
                        }`
                      : 'Switch auto-react ON or OFF for each channel.'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setChannelsModalOpen(false)}
                  className="px-2.5 py-1 text-xs rounded-lg bg-[#181824] text-zinc-300 hover:text-white shrink-0"
                >
                  Close
                </button>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <div className="relative flex-1">
                  <Search
                    className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                    aria-hidden="true"
                  />
                  <input
                    type="text"
                    value={channelSearch}
                    onChange={(e) => setChannelSearch(e.target.value)}
                    placeholder="Search channels..."
                    className="w-full min-h-[36px] pl-8 pr-3 py-1.5 text-xs rounded-lg bg-[#0E0E15] border border-white/[0.08] text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-[#8B5CF6]"
                  />
                </div>
                <button
                  type="button"
                  disabled={!connected || channelsLoading}
                  onClick={() => void onRefreshChannels()}
                  className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-[#181824] hover:bg-[#222233] disabled:opacity-45 disabled:cursor-not-allowed text-[#C4B5FD] border border-white/[0.12] shrink-0"
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 ${channelsLoading ? 'animate-spin' : ''}`}
                    aria-hidden="true"
                  />
                  {channelsLoading ? 'Syncing' : 'Refresh'}
                </button>
              </div>

              {channelsLastError && (
                <div className="rounded-lg bg-amber-500/10 border border-amber-500/30 px-3 py-2 text-[11px] text-amber-200 shrink-0">
                  {sanitizeUserErrorMessage(channelsLastError)}
                </div>
              )}

              {channels.length > 0 && (
                <div className="flex items-center justify-end gap-1.5 text-[11px] shrink-0">
                  <button
                    type="button"
                    disabled={bulkBusyKey === 'channels'}
                    onClick={async () => {
                      setBulkBusyKey('channels');
                      try {
                        await onBulkUpdateChannelAutoReact({ enabled: true, clearOverrides: true });
                      } finally {
                        setBulkBusyKey(null);
                      }
                    }}
                    className="px-2.5 py-1 rounded-md bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border border-emerald-500/30 font-semibold disabled:opacity-50"
                  >
                    All ON
                  </button>
                  <button
                    type="button"
                    disabled={bulkBusyKey === 'channels'}
                    onClick={async () => {
                      setBulkBusyKey('channels');
                      try {
                        await onBulkUpdateChannelAutoReact({ enabled: false, clearOverrides: true });
                      } finally {
                        setBulkBusyKey(null);
                      }
                    }}
                    className="px-2.5 py-1 rounded-md bg-zinc-800 hover:bg-zinc-700 text-zinc-300 border border-white/[0.1] font-semibold disabled:opacity-50"
                  >
                    All OFF
                  </button>
                </div>
              )}

              <div className="flex-1 min-h-[140px] max-h-[55dvh] overflow-y-auto divide-y divide-white/[0.06] rounded-xl bg-[#0E0E15] border border-white/[0.08]">
                {filteredChannels.length === 0 ? (
                  <div className="px-4 py-8 text-center text-xs text-zinc-500">
                    {channelsLoading
                      ? 'Refreshing channels...'
                      : channels.length === 0
                        ? connected
                          ? 'No channels found yet. Tap Refresh to sync followed channels from WhatsApp.'
                          : 'Connect WhatsApp to load your channels.'
                        : 'No channels match your search.'}
                  </div>
                ) : (
                  filteredChannels.map((ch) => {
                    const active = isChannelAutoReactActive(effectiveChannelConfig, ch.jid);
                    const busy = channelBusyJid === ch.jid;
                    const followersLabel = formatFollowerCount(ch.subscribers);
                    return (
                      <div
                        key={ch.jid}
                        className="px-3.5 py-3 flex items-center justify-between gap-3"
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-medium text-zinc-100 truncate">
                            {ch.name}
                          </p>
                          {followersLabel && (
                            <p className="text-[10px] font-mono text-zinc-500 tabular-nums">
                              {followersLabel}
                            </p>
                          )}
                        </div>
                        <ToggleSwitch
                          checked={active}
                          disabled={busy}
                          label={`Auto-react to ${ch.name}`}
                          size="sm"
                          onChange={async (next) => {
                            setChannelBusyJid(ch.jid);
                            try {
                              await onUpdateChannelAutoReactChannel(ch.jid, next);
                            } finally {
                              setChannelBusyJid(null);
                            }
                          }}
                        />
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          </div>
        </ModalPortal>
      )}

      {/* Sub-Tab: Anti Protection & Unified Moderation */}
      {subTab === 'protections' && (
        <div className="space-y-4">
          <section className="rounded-2xl bg-[#12121A] border border-white/[0.08] transition-colors p-4 space-y-2.5">
            <div className="flex items-center gap-2">
              <Shield className="w-4 h-4 text-rose-400" aria-hidden="true" />
              <div>
                <h2 className="text-sm font-semibold text-zinc-100">
                  Per-Group Max Warnings &amp; Fixed Anti-Spam
                </h2>
                <p className="text-[11px] text-zinc-400">
                  Each group has its own Max Warnings limit (default 3) shared across Anti-Link, Anti-Spam, Anti-Bot, Anti-Status, and manual <span className="font-mono text-[#A78BFA]">.warn</span>. Set it inside <strong className="text-zinc-200">Groups → Group Details</strong> and tap <strong className="text-zinc-200">Save</strong> (or send <span className="font-mono text-[#A78BFA]">.warnlimit &lt;1-20&gt;</span> inside that group). Only group admins can change it.
                </p>
              </div>
            </div>

            <p className="text-[11px] text-zinc-400 rounded-xl bg-[#0E0E15] border border-white/[0.07] px-3 py-2.5">
              Anti-Spam is locked with fixed rules for everyone: detects repeated messages (3x) or rapid bursts (5x) within 10 seconds, deletes spam, and adds 1 warning to that user&apos;s counter in that group. Members are removed when their warnings reach that group&apos;s max limit or if they keep spamming while the bot is deleting their spam.
            </p>
          </section>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {[
              {
                name: 'Anti-Link',
                desc: 'Deletes prohibited links without reposting them and adds 1 shared warning. Honors allowed domains.',
                count: Object.values(groupSecurityConfig.groups).filter((g) => g.antiLinkEnabled).length,
                kind: 'Moderation (Admin)',
              },
              {
                name: 'Anti-Spam',
                desc: 'Fixed 10s rule (ON/OFF only). Deletes repeated or rapid spam and adds 1 shared warning. Removes immediately if spam continues during cleanup.',
                count: Object.values(groupSecurityConfig.groups).filter((g) => g.antiSpamEnabled).length,
                kind: 'Moderation (Admin)',
              },
              {
                name: 'Anti-Bot',
                desc: 'Removes suspected automated bot messages in groups and adds 1 shared warning.',
                count: Object.values(groupSecurityConfig.groups).filter((g) => g.antiBotEnabled).length,
                kind: 'Moderation (Admin)',
              },
              {
                name: 'Anti-Status',
                desc: 'Detects members mentioning the group in WhatsApp statuses without reproducing the status.',
                count: Object.values(groupSecurityConfig.groups).filter((g) => g.antiStatusEnabled).length,
                kind: 'Moderation (Admin)',
              },
              {
                name: 'Anti-Delete',
                desc: 'Silently saves deleted messages privately for the owner. Never warns or reposts publicly.',
                count: antiDeleteGroupCount,
                kind: 'Silent Recovery',
              },
              {
                name: 'Anti-Edit',
                desc: 'Silently keeps original message text before edits for owner inspection. Never warns or reposts.',
                count: antiEditGroupCount,
                kind: 'Silent Recovery',
              },
            ].map((card) => (
              <div
                key={card.name}
                className="rounded-xl bg-[#12121A] border border-white/[0.08] transition-colors p-4 space-y-1.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-zinc-100">{card.name}</h3>
                  <span className="text-[10px] font-mono text-[#A78BFA] tabular-nums">
                    {card.count}/{totalGroups} groups
                  </span>
                </div>
                <p className="text-[11px] text-zinc-400 leading-snug">{card.desc}</p>
                <p className="text-[10px] font-mono text-zinc-500 pt-1">{card.kind}</p>
              </div>
            ))}
          </div>

          <section className="rounded-2xl bg-[#12121A] border border-white/[0.08] transition-colors p-4 space-y-2.5">
            <h2 className="text-sm font-semibold text-zinc-100">
              Shared Warning History ({warningHistory.length})
            </h2>
            {warningHistory.length === 0 ? (
              <p className="text-xs text-zinc-500">
                No moderation warnings recorded yet. Configure per-group toggles inside Groups → Group Details.
              </p>
            ) : (
              <div className="max-h-72 overflow-y-auto divide-y divide-white/[0.06] rounded-xl bg-[#0E0E15] border border-white/[0.07]">
                {warningHistory.slice(0, 40).map((entry) => (
                  <div
                    key={entry.id}
                    className="px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="text-zinc-200 truncate">
                        <span className="font-mono text-[10px] text-amber-300 uppercase mr-1.5">
                          {entry.source}
                        </span>
                        <strong>{entry.memberName || entry.memberJid.split('@')[0]}</strong>{' '}
                        <span className="text-zinc-400">in {entry.groupName}</span>
                      </p>
                      <p className="text-[11px] text-zinc-500 truncate">
                        {entry.totalWarnings}/{entry.maxWarnings} · {entry.reason} · by {entry.actorLabel}
                      </p>
                    </div>
                    <span className="text-[10px] font-mono text-zinc-500 shrink-0">
                      {formatShortTime(entry.timestamp)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {/* Sub-Tab 1: Universal Controls */}
      {subTab === 'controls' && (() => {
        const runBulk = async (
          key: 'antiDelete' | 'antiEdit',
          label: string,
          nextEnabled: boolean,
          action?: () => Promise<BulkActionOutcome> | void
        ) => {
          if (!action || allGroupJids.length === 0) return;
          setBulkBusyKey(key);
          setBulkFeedback(null);
          try {
            const outcome = await action();
            if (!outcome) {
              setBulkFeedback({
                tone: 'success',
                text: `${label} turned ${nextEnabled ? 'ON' : 'OFF'} for all ${allGroupJids.length} group${allGroupJids.length === 1 ? '' : 's'}.`,
              });
              return;
            }
            if (!outcome.ok) {
              setBulkFeedback({
                tone: 'error',
                text: outcome.error || `Failed to update ${label} for all groups.`,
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

        const groupReactOnCount = allGroupJids.filter((j) => Boolean(autoReactConfig.groups?.[j]?.enabled)).length;
        const allGroupDelOn = allGroupJids.length > 0 && allGroupJids.every((j) => Boolean(antiDeleteConfig.groups?.[j]));
        const allGroupEditOn = allGroupJids.length > 0 && allGroupJids.every((j) => Boolean(antiEditConfig.groups?.[j]));

        return (
        <div className="space-y-4">
          {bulkFeedback && (
            <div
              data-testid="controls-bulk-feedback"
              className={`text-xs rounded-xl px-3.5 py-2.5 border ${
                bulkFeedback.tone === 'success'
                  ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                  : bulkFeedback.tone === 'warning'
                  ? 'bg-amber-500/10 border-amber-500/30 text-amber-300'
                  : 'bg-rose-500/10 border-rose-500/30 text-rose-300'
              }`}
            >
              {bulkFeedback.text}
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Auto-Capture View-Once (Universal) */}
            <section
              data-testid="controls-viv-auto-send-card"
              className="rounded-xl bg-[#12121A] border border-[#8B5CF6]/25 transition-colors p-4 space-y-2.5"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-2.5 min-w-0">
                  <Eye className="w-4 h-4 text-[#A78BFA] shrink-0 mt-0.5" aria-hidden="true" />
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h2 className="text-sm font-semibold text-zinc-100">
                        Auto-Capture View-Once
                      </h2>
                      <span
                        className={`text-[10px] font-mono font-semibold ${
                          vivAutoSendToDm ? 'text-emerald-400' : 'text-amber-300'
                        }`}
                      >
                        {vivAutoSendToDm ? 'Auto-Deliver ON' : 'Manual Reveal'}
                      </span>
                    </div>
                    <p className="text-[11px] text-zinc-400 mt-0.5 leading-relaxed">
                      {vivAutoSendToDm
                        ? 'Automatically saves and forwards every incoming View-Once photo, video, or voice note straight to your WhatsApp DM.'
                        : 'Keeps View-Once media ready silently — reply "open" in any chat when you want it delivered privately.'}
                    </p>
                  </div>
                </div>
                <ToggleSwitch
                  checked={vivAutoSendToDm}
                  label="Auto-Capture View-Once"
                  testId="viv-auto-send-toggle"
                  size="sm"
                  onChange={(next) => onToggleVivAutoSend?.(next)}
                />
              </div>
            </section>

            {/* Auto-Reply Universal Master Switch */}
            <section className="rounded-xl bg-[#12121A] border border-white/[0.08] transition-colors p-4 space-y-2.5">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-2.5 min-w-0">
                  <MessageSquareReply className="w-4 h-4 text-[#A78BFA] shrink-0 mt-0.5" aria-hidden="true" />
                  <div className="min-w-0">
                    <h2 className="text-sm font-semibold text-zinc-100">Auto-Reply</h2>
                    <p className="text-[11px] text-zinc-400 mt-0.5 leading-relaxed">
                      Universal switch for keyword auto-replies in direct chats and groups. Turns all {activeRuleCount} active rule{activeRuleCount === 1 ? '' : 's'} ON or paused at once.
                    </p>
                  </div>
                </div>
                <ToggleSwitch
                  checked={autoReplyConfig.enabled}
                  label="Auto-Reply Universal"
                  size="sm"
                  onChange={(next) => onUpdateAutoReplyEnabled(next)}
                />
              </div>
              <div className="flex items-center justify-between gap-2 pt-0.5">
                <span className="text-[11px] font-mono text-zinc-500 tabular-nums">
                  {activeRuleCount}/{autoReplyConfig.rules.length} rules active
                </span>
                {onOpenAutoReplyTab && (
                  <button
                    type="button"
                    onClick={onOpenAutoReplyTab}
                    className="min-h-[30px] px-2.5 py-1 text-[11px] font-semibold rounded-lg bg-[#181824] hover:bg-[#222233] text-[#C4B5FD] border border-white/[0.12] transition-colors"
                  >
                    Manage Rules →
                  </button>
                )}
              </div>
            </section>

            {/* New Year 2027 Auto-Wish (shown while New Year season is ON; default ON for everyone) */}
            {isNewYearSeasonActive && (
              <section
                data-testid="controls-newyear-wish-card"
                className="rounded-xl bg-[#14111D] border border-amber-400/30 transition-colors p-4"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex flex-1 items-start gap-2.5 min-w-0">
                    <Sparkles
                      className={`w-4 h-4 shrink-0 mt-0.5 ${
                        effectiveNewYearWish.enabled ? 'text-amber-300' : 'text-zinc-500'
                      }`}
                      aria-hidden="true"
                    />
                    <div className="min-w-0 flex-1">
                      <h2 className="text-sm font-semibold text-amber-100">
                        New Year 2027 Auto-Wish
                      </h2>
                      <p className="text-[11px] text-zinc-300/85 mt-0.5 leading-relaxed">
                        Replies instantly right beneath any 1-on-1 message starting with or containing &ldquo;Happy New Year&rdquo; (including long wishes, typos, and fast AI checks for creative phrasing). Sends the fast 2027 animation card and updates the caption over 8 seconds — handles 25 contacts at once. Use <code className="text-amber-200">.newyear off</code> / <code className="text-amber-200">.newyear on</code> / <code className="text-amber-200">.newyear reset</code> anytime.
                      </p>
                      {apiFetch && (
                        <div className="mt-2.5 flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            data-testid="newyear-wish-reset-btn"
                            disabled={resettingNewYearWish}
                            onClick={() => {
                              setResettingNewYearWish(true);
                              setNewYearResetNotice(null);
                              void apiFetch('/api/whatsapp/new-year-wish/reset', {
                                method: 'POST',
                              })
                                .then(async (res) => {
                                  const data = (await res.json().catch(() => ({}))) as {
                                    cleared?: number;
                                    error?: string;
                                  };
                                  if (res.ok) {
                                    const n = typeof data.cleared === 'number' ? data.cleared : 0;
                                    setNewYearResetNotice(
                                      `Cleared ${n} sent contact${n === 1 ? '' : 's'} — ready fresh for midnight.`
                                    );
                                  } else {
                                    setNewYearResetNotice(
                                      data.error || 'Could not reset right now.'
                                    );
                                  }
                                })
                                .catch(() => {
                                  setNewYearResetNotice('Network error while resetting.');
                                })
                                .finally(() => {
                                  setResettingNewYearWish(false);
                                });
                            }}
                            className="min-h-[30px] px-2.5 py-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-amber-300/30 text-[11px] font-semibold text-amber-200 transition-colors cursor-pointer disabled:opacity-60"
                          >
                            {resettingNewYearWish ? 'Resetting…' : 'Reset Sent List'}
                          </button>
                          {newYearResetNotice && (
                            <span className="text-[11px] text-emerald-300">
                              {newYearResetNotice}
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                  <ToggleSwitch
                    checked={effectiveNewYearWish.enabled}
                    label="New Year 2027 Auto-Wish"
                    testId="newyear-wish-toggle"
                    size="sm"
                    onChange={(next) => {
                      onUpdateNewYearWish?.({ enabled: next });
                    }}
                  />
                </div>
              </section>
            )}

            {/* Fake Online & Typing (Universal, OFF by default for new users & users who never toggled it; preserved if already ON) */}
            <section
              data-testid="controls-fake-typing-card"
              className="rounded-xl bg-[#12121A] border border-white/[0.08] transition-colors p-4 space-y-2.5"
            >
              <div className="flex items-start justify-between gap-3">
                <button
                  type="button"
                  onClick={() => toggleCardExpanded('fakeTyping')}
                  aria-expanded={expandedCards.fakeTyping}
                  className="flex flex-1 items-start gap-2.5 min-w-0 text-left cursor-pointer"
                >
                  <Wifi
                    className={`w-4 h-4 shrink-0 mt-0.5 ${
                      effectiveFakeTyping.onlineEnabled ? 'text-emerald-400' : 'text-zinc-500'
                    }`}
                    aria-hidden="true"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <h2 className="text-sm font-semibold text-zinc-100">Fake Online &amp; Typing</h2>
                      <ChevronDown
                        className={`w-3.5 h-3.5 text-zinc-400 transition-transform duration-200 ${
                          expandedCards.fakeTyping ? 'rotate-180' : ''
                        }`}
                        aria-hidden="true"
                      />
                    </div>
                    <p className="text-[11px] text-zinc-400 mt-0.5 truncate">
                      {formatFakeTypingSummary(effectiveFakeTyping)} · .fake online on/off
                    </p>
                  </div>
                </button>
                <ToggleSwitch
                  checked={effectiveFakeTyping.onlineEnabled}
                  label="Fake Online"
                  testId="fake-online-master-toggle"
                  size="sm"
                  onChange={(next) => {
                    onUpdateFakeTyping?.({ onlineEnabled: next });
                    if (next) {
                      setExpandedCards((prev) => ({ ...prev, fakeTyping: true }));
                    }
                  }}
                />
              </div>

              {expandedCards.fakeTyping && (
                <div className="pt-1 space-y-2.5">
                  <p className="text-[11px] text-zinc-400 leading-relaxed">
                    Keeps your WhatsApp account showing <strong className="text-zinc-200">Online</strong> everywhere continuously (aggressive 8s presence heartbeat + instant reconnect &amp; offline counter-refresh) until you turn it off with <strong className="text-zinc-200">.fake online off</strong> (alias <strong className="text-zinc-200">.fakeonline</strong>). Phone notifications may pause while Fake Online is ON.
                  </p>

                  {/* Child panel: Fake Typing (locked when Fake Online is OFF; can be turned OFF independently while Fake Online stays ON) */}
                  <div
                    className={`rounded-lg p-3 ml-3 bg-[#0E0E15] border-l-2 space-y-2.5 transition-opacity ${
                      effectiveFakeTyping.onlineEnabled
                        ? 'border border-white/[0.07] border-l-[#8B5CF6]/70'
                        : 'border border-white/[0.05] border-l-zinc-700 opacity-65'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex items-center gap-2 min-w-0">
                        <Keyboard
                          className={`w-3.5 h-3.5 shrink-0 ${
                            fakeTypingActive ? 'text-[#A78BFA]' : 'text-zinc-500'
                          }`}
                          aria-hidden="true"
                        />
                        <div className="min-w-0">
                          <span className="block text-xs font-semibold text-zinc-200 truncate">
                            Fake Typing (.typing on/off)
                          </span>
                          <span className="block text-[10px] text-zinc-500 truncate">
                            {effectiveFakeTyping.onlineEnabled
                              ? '10–15s typing pulse (30ms break) · 1-on-1 runs automatically in background'
                              : 'Turn Fake Online ON first to enable Fake Typing'}
                          </span>
                        </div>
                      </div>
                      <ToggleSwitch
                        checked={fakeTypingActive}
                        disabled={!effectiveFakeTyping.onlineEnabled}
                        label="Fake Typing"
                        testId="fake-typing-master-toggle"
                        size="sm"
                        onChange={(next) => onUpdateFakeTyping?.({ enabled: next })}
                      />
                    </div>

                    {/* Sub-menu strictly under Fake Typing: Groups (4 mutually exclusive switches) */}
                    <div
                      className={`pt-2.5 border-t border-white/[0.06] pl-2.5 border-l border-l-white/[0.08] space-y-2 transition-opacity ${
                        fakeTypingActive ? '' : 'opacity-55'
                      }`}
                    >
                      <p className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
                        Fake Typing · Groups
                      </p>

                      <div className="flex items-center justify-between gap-3 rounded-lg bg-[#14141F] border border-white/[0.06] px-3 py-2">
                        <div className="min-w-0">
                          <span className="block text-xs font-semibold text-zinc-200">Everyone</span>
                          <span className="block text-[10px] text-zinc-500">
                            5s gap per group · skips stickers · turns off the 3 below
                          </span>
                        </div>
                        <ToggleSwitch
                          checked={fakeTypingActive && effectiveFakeTyping.groupEveryone}
                          disabled={!fakeTypingActive}
                          label="Fake Typing Group Everyone"
                          testId="fake-typing-group-everyone-toggle"
                          size="sm"
                          onChange={(next) => onUpdateFakeTyping?.({ groupEveryone: next })}
                        />
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        <div className="flex items-center justify-between gap-2 rounded-lg bg-[#14141F] border border-white/[0.06] px-2.5 py-2">
                          <div className="min-w-0">
                            <span className="block text-[11px] font-semibold text-zinc-200 truncate">Reply To</span>
                            <span className="block text-[10px] text-zinc-500">Instant</span>
                          </div>
                          <ToggleSwitch
                            checked={fakeTypingActive && effectiveFakeTyping.groupReplyTo}
                            disabled={!fakeTypingActive}
                            label="Fake Typing Group Reply To"
                            testId="fake-typing-group-reply-toggle"
                            size="sm"
                            onChange={(next) => onUpdateFakeTyping?.({ groupReplyTo: next })}
                          />
                        </div>

                        <div className="flex items-center justify-between gap-2 rounded-lg bg-[#14141F] border border-white/[0.06] px-2.5 py-2">
                          <div className="min-w-0">
                            <span className="block text-[11px] font-semibold text-zinc-200 truncate">TagAll</span>
                            <span className="block text-[10px] text-zinc-500">Instant</span>
                          </div>
                          <ToggleSwitch
                            checked={fakeTypingActive && effectiveFakeTyping.groupTagAll}
                            disabled={!fakeTypingActive}
                            label="Fake Typing Group TagAll"
                            testId="fake-typing-group-tagall-toggle"
                            size="sm"
                            onChange={(next) => onUpdateFakeTyping?.({ groupTagAll: next })}
                          />
                        </div>

                        <div className="flex items-center justify-between gap-2 rounded-lg bg-[#14141F] border border-white/[0.06] px-2.5 py-2">
                          <div className="min-w-0">
                            <span className="block text-[11px] font-semibold text-zinc-200 truncate">Mention</span>
                            <span className="block text-[10px] text-zinc-500">Instant</span>
                          </div>
                          <ToggleSwitch
                            checked={fakeTypingActive && effectiveFakeTyping.groupMention}
                            disabled={!fakeTypingActive}
                            label="Fake Typing Group Mention"
                            testId="fake-typing-group-mention-toggle"
                            size="sm"
                            onChange={(next) => onUpdateFakeTyping?.({ groupMention: next })}
                          />
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </section>

            {/* Status Automation (collapsible) */}
            <section className="rounded-xl bg-[#12121A] border border-white/[0.08] transition-colors p-4 space-y-2.5">
              <div className="flex items-start justify-between gap-3">
                <button
                  type="button"
                  onClick={() => toggleCardExpanded('statusView')}
                  aria-expanded={expandedCards.statusView}
                  className="flex flex-1 items-start gap-2 min-w-0 text-left cursor-pointer"
                >
                  <Eye className="w-4 h-4 text-[#A78BFA] shrink-0 mt-0.5" aria-hidden="true" />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <h2 className="text-sm font-semibold text-zinc-100">Status Auto-View</h2>
                      <ChevronDown
                        className={`w-3.5 h-3.5 text-zinc-400 transition-transform duration-200 ${
                          expandedCards.statusView ? 'rotate-180' : ''
                        }`}
                        aria-hidden="true"
                      />
                    </div>
                    <p className="text-[11px] text-zinc-400 mt-0.5 truncate">
                      {statusAutomationConfig.autoViewEnabled
                        ? `Auto-View ON${statusAutomationConfig.autoLikeEnabled ? ' · Auto-Like ON' : ''}`
                        : 'Auto-View OFF'}
                      {pendingStatuses.length > 0 ? ` · ${pendingStatuses.length} pending` : ''}
                    </p>
                  </div>
                </button>
                <ToggleSwitch
                  checked={statusAutomationConfig.autoViewEnabled}
                  label="Status Auto-View"
                  size="sm"
                  onChange={(next) => {
                    onUpdateStatusAutomation({ autoViewEnabled: next });
                    if (next) {
                      setExpandedCards((prev) => ({ ...prev, statusView: true }));
                    }
                  }}
                />
              </div>

              {expandedCards.statusView && (
                <div className="space-y-2.5 pt-1">
                  <div
                    className={`rounded-lg px-3 py-2.5 ml-3 flex items-center justify-between gap-3 bg-[#0E0E15] border-l-2 transition-opacity ${
                      statusAutomationConfig.autoViewEnabled
                        ? 'border border-white/[0.07] border-l-[#8B5CF6]/70'
                        : 'border border-white/[0.05] border-l-zinc-700 opacity-65'
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <Heart
                        className={`w-3.5 h-3.5 shrink-0 ${
                          statusAutomationConfig.autoViewEnabled &&
                          statusAutomationConfig.autoLikeEnabled
                            ? 'text-[#A78BFA] fill-violet-400'
                            : 'text-zinc-500'
                        }`}
                        aria-hidden="true"
                      />
                      <div className="min-w-0">
                        <span className="block text-xs text-zinc-200 truncate">
                          Status Auto-Like (💚)
                        </span>
                        <span className="block text-[10px] text-zinc-500 truncate">
                          {statusAutomationConfig.autoViewEnabled
                            ? 'Reacts with 💚 automatically after viewing a status'
                            : 'Turn Status Auto-View ON first to enable Auto-Like'}
                        </span>
                      </div>
                    </div>
                    <ToggleSwitch
                      checked={
                        statusAutomationConfig.autoViewEnabled &&
                        statusAutomationConfig.autoLikeEnabled
                      }
                      disabled={!statusAutomationConfig.autoViewEnabled}
                      label="Status Auto-Like"
                      size="sm"
                      onChange={(next) =>
                        onUpdateStatusAutomation({ autoLikeEnabled: next })
                      }
                    />
                  </div>

                  <button
                    type="button"
                    onClick={() => setPendingModalOpen(true)}
                    className="w-full rounded-lg px-3 py-2.5 flex items-center justify-between gap-3 bg-[#0E0E15] hover:bg-[#181824] border border-white/[0.07] transition-colors text-left"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-zinc-200">
                        Pending Statuses
                      </p>
                      <p className="text-[11px] text-zinc-500">
                        {pendingStatusProcessing.running
                          ? `Processing ${pendingStatusProcessing.processed}/${pendingStatusProcessing.total}`
                          : 'Tap to process unviewed statuses sequentially'}
                      </p>
                    </div>
                    <span className="px-2.5 py-1 rounded-md text-xs font-mono font-semibold bg-amber-500/15 text-amber-300 border border-amber-500/30 tabular-nums shrink-0">
                      {pendingStatuses.length}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setHiddenActionError(null);
                      setHiddenModalOpen(true);
                    }}
                    className="w-full rounded-lg px-3 py-2.5 flex items-center justify-between gap-3 bg-[#0E0E15] hover:bg-[#181824] border border-white/[0.07] transition-colors text-left"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <EyeOff className="w-3.5 h-3.5 text-[#A78BFA] shrink-0" aria-hidden="true" />
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-zinc-200">
                          Hidden Statuses
                        </p>
                        <p className="text-[11px] text-zinc-500 truncate">
                          {hiddenState.scanning
                            ? 'Scanning WhatsApp hidden status list...'
                            : hiddenState.scanError
                              ? 'Scan error — tap to inspect or retry'
                              : hiddenState.totalHiddenCount > 0
                                ? `${hiddenState.blockedCount} skipped · ${hiddenState.exemptedCount} exempted`
                                : 'Protected muted statuses synced from WhatsApp'}
                        </p>
                      </div>
                    </div>
                    <span
                      className={`px-2.5 py-1 rounded-md text-xs font-mono font-semibold tabular-nums shrink-0 ${
                        hiddenState.blockedCount > 0
                          ? 'bg-[#8B5CF6]/20 text-[#C4B5FD] border border-[#8B5CF6]/35'
                          : 'bg-zinc-800/80 text-zinc-300 border border-white/[0.1]'
                      }`}
                    >
                      {hiddenState.exemptedCount > 0
                        ? `${hiddenState.blockedCount} · ${hiddenState.exemptedCount} ex`
                        : hiddenState.totalHiddenCount}
                    </span>
                  </button>
                </div>
              )}
            </section>

            {/* Channel Auto-React (collapsible) */}
            {(() => {
              const allChannelsOn =
                channelStats.total > 0
                  ? effectiveChannelConfig.enabled &&
                    channelStats.active === channelStats.total
                  : effectiveChannelConfig.enabled;
              const statusText =
                channelStats.total === 0
                  ? allChannelsOn
                    ? 'All channels ON'
                    : 'All channels OFF'
                  : allChannelsOn
                  ? `All ${channelStats.total} channels ON`
                  : effectiveChannelConfig.enabled && channelStats.active > 0
                  ? `${channelStats.active}/${channelStats.total} channels ON`
                  : `All ${channelStats.total} channels OFF`;
              return (
                <section className="rounded-xl bg-[#12121A] border border-white/[0.08] transition-colors p-4 space-y-2.5">
                  <div className="flex items-start justify-between gap-3">
                    <button
                      type="button"
                      onClick={() => toggleCardExpanded('channels')}
                      aria-expanded={expandedCards.channels}
                      className="flex flex-1 items-start gap-2 min-w-0 text-left cursor-pointer"
                    >
                      <Radio className="w-4 h-4 text-[#A78BFA] shrink-0 mt-0.5" aria-hidden="true" />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <h2 className="text-sm font-semibold text-zinc-100">Channels</h2>
                          <ChevronDown
                            className={`w-3.5 h-3.5 text-zinc-400 transition-transform duration-200 ${
                              expandedCards.channels ? 'rotate-180' : ''
                            }`}
                            aria-hidden="true"
                          />
                        </div>
                        <p className="text-[11px] text-zinc-400 mt-0.5 tabular-nums truncate">
                          {statusText}
                        </p>
                      </div>
                    </button>
                    <ToggleSwitch
                      checked={allChannelsOn}
                      disabled={bulkBusyKey === 'channels'}
                      label="Auto-React"
                      size="sm"
                      testId="universal-toggle-channel-react"
                      onChange={async (next) => {
                        setBulkBusyKey('channels');
                        if (next) {
                          setExpandedCards((prev) => ({ ...prev, channels: true }));
                        }
                        try {
                          await onBulkUpdateChannelAutoReact({
                            enabled: next,
                            clearOverrides: true,
                          });
                        } finally {
                          setBulkBusyKey(null);
                        }
                      }}
                    />
                  </div>

                  {expandedCards.channels && (
                    <div className="space-y-2.5 pt-1">
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          data-testid="open-all-channels-btn"
                          onClick={() => {
                            setChannelsModalOpen(true);
                            if (connected && !channelsLoading) {
                              void onRefreshChannels();
                            }
                          }}
                          className="inline-flex items-center gap-2 rounded-lg px-3 py-1.5 bg-[#0E0E15] hover:bg-[#181824] border border-white/[0.1] hover:border-[#8B5CF6]/45 transition-colors text-xs font-semibold text-zinc-200"
                        >
                          <span>All Channels</span>
                          <span className="px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold bg-[#8B5CF6]/20 text-[#C4B5FD] border border-[#8B5CF6]/35 tabular-nums">
                            {channelStats.total > 0
                              ? `${channelStats.active}/${channelStats.total}`
                              : '0'}
                          </span>
                        </button>
                        {channelsLastError && (
                          <span className="text-[10px] text-amber-300 truncate">
                            Sync issue — tap All Channels
                          </span>
                        )}
                      </div>

                      <div className="rounded-lg px-3 py-2.5 bg-[#0E0E15] border border-white/[0.07] space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] font-medium text-zinc-300">
                            Channel Emojis ({effectiveChannelConfig.emojis.length}/{MAX_AUTO_REACT_EMOJIS})
                          </span>
                          <button
                            type="button"
                            data-testid="randomize-channel-emojis"
                            onClick={() => {
                              const next = pickRandomEmojis(
                                effectiveChannelConfig.emojis,
                                MAX_AUTO_REACT_EMOJIS
                              );
                              onUpdateChannelAutoReact({ emojis: next });
                              setChannelEmojiNotice(null);
                            }}
                            title={
                              effectiveChannelConfig.emojis.length < MAX_AUTO_REACT_EMOJIS
                                ? `Auto-fill ${MAX_AUTO_REACT_EMOJIS - effectiveChannelConfig.emojis.length} random emojis to reach ${MAX_AUTO_REACT_EMOJIS}`
                                : `Replace with ${MAX_AUTO_REACT_EMOJIS} fresh random emojis`
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[10px] font-semibold bg-[#181824] hover:bg-[#8B5CF6]/20 text-[#C4B5FD] border border-[#8B5CF6]/35 transition-colors shrink-0"
                          >
                            <Shuffle className="w-3 h-3" aria-hidden="true" />
                            Randomize
                          </button>
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {effectiveChannelConfig.emojis.map((emoji) => (
                            <button
                              key={emoji}
                              type="button"
                              title={`Remove ${emoji}`}
                              onClick={() => {
                                const next = effectiveChannelConfig.emojis.filter((e) => e !== emoji);
                                if (next.length > 0) {
                                  onUpdateChannelAutoReact({ emojis: next });
                                }
                              }}
                              className="px-2 py-0.5 text-sm rounded-md bg-[#181824] hover:bg-rose-500/20 border border-white/[0.08] transition-colors"
                            >
                              {emoji}
                            </button>
                          ))}
                        </div>
                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            const incoming = parseEmojiPool(channelEmojiInput, MAX_AUTO_REACT_EMOJIS);
                            if (incoming.length === 0) {
                              setChannelEmojiNotice('Paste emojis first (e.g. ❤️ 🔥 👍).');
                              return;
                            }
                            const merged = parseEmojiPool(
                              [...effectiveChannelConfig.emojis, ...incoming],
                              MAX_AUTO_REACT_EMOJIS
                            );
                            onUpdateChannelAutoReact({ emojis: merged });
                            setChannelEmojiInput('');
                            setChannelEmojiNotice(null);
                          }}
                          className="flex gap-2"
                        >
                          <input
                            type="text"
                            value={channelEmojiInput}
                            onChange={(e) => setChannelEmojiInput(e.target.value)}
                            placeholder="Add emojis (e.g. 😍 💯)"
                            className="flex-1 min-w-0 min-h-[32px] px-2.5 py-1 text-xs rounded-lg bg-[#12121A] border border-white/[0.08] text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-[#8B5CF6]"
                          />
                          <button
                            type="submit"
                            className="min-h-[32px] px-2.5 py-1 text-[11px] font-semibold rounded-lg bg-[#8B5CF6] hover:bg-[#7C3AED] text-white shrink-0"
                          >
                            Add
                          </button>
                        </form>
                        {channelEmojiNotice && (
                          <p className="text-[10px] text-amber-300">{channelEmojiNotice}</p>
                        )}
                      </div>
                    </div>
                  )}
                </section>
              );
            })()}

            {/* Group Auto-React (collapsible) */}
            <section className="rounded-xl bg-[#12121A] border border-white/[0.08] transition-colors p-4 space-y-2.5">
              <div className="flex items-start justify-between gap-3">
                <button
                  type="button"
                  onClick={() => toggleCardExpanded('groupReact')}
                  aria-expanded={expandedCards.groupReact}
                  className="flex flex-1 items-start gap-2 min-w-0 text-left cursor-pointer"
                >
                  <Heart className="w-4 h-4 text-[#A78BFA] shrink-0 mt-0.5" aria-hidden="true" />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <h2 className="text-sm font-semibold text-zinc-100">Group Auto-React</h2>
                      <ChevronDown
                        className={`w-3.5 h-3.5 text-zinc-400 transition-transform duration-200 ${
                          expandedCards.groupReact ? 'rotate-180' : ''
                        }`}
                        aria-hidden="true"
                      />
                    </div>
                    <p className="text-[11px] text-zinc-400 mt-0.5 tabular-nums truncate">
                      {autoReactConfig.enabled !== false
                        ? `ON · ${groupReactOnCount}/${totalGroups} groups`
                        : 'OFF globally'}
                    </p>
                  </div>
                </button>
                <ToggleSwitch
                  checked={autoReactConfig.enabled !== false}
                  label="Group Auto-React"
                  testId="universal-toggle-group-react"
                  size="sm"
                  onChange={(next) => {
                    onUpdateAutoReactGlobal(next);
                    if (next) {
                      setExpandedCards((prev) => ({ ...prev, groupReact: true }));
                    }
                  }}
                />
              </div>

              {expandedCards.groupReact && (
                <div className="space-y-2.5 pt-1">
                  <div className="rounded-lg px-3 py-2 flex items-center justify-between gap-3 bg-[#0E0E15] border border-white/[0.07]">
                    <p className="text-[11px] font-mono text-zinc-400 tabular-nums">
                      {groupReactOnCount}/{totalGroups} group{totalGroups === 1 ? '' : 's'} switched ON individually
                    </p>
                    <span className="text-[10px] text-zinc-500 whitespace-nowrap">
                      Configure per group in Groups
                    </span>
                  </div>

                  <div className="rounded-lg px-3 py-2.5 bg-[#0E0E15] border border-white/[0.07] space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-medium text-zinc-300">
                        Group Emoji Pool ({autoReactConfig.emojis.length}/{MAX_AUTO_REACT_EMOJIS})
                      </span>
                      <button
                        type="button"
                        data-testid="randomize-group-emojis"
                        onClick={() => {
                          const next = pickRandomEmojis(
                            autoReactConfig.emojis,
                            MAX_AUTO_REACT_EMOJIS
                          );
                          onUpdateAutoReactEmojis?.(next);
                          setGroupEmojiNotice(null);
                        }}
                        title={
                          autoReactConfig.emojis.length < MAX_AUTO_REACT_EMOJIS
                            ? `Auto-fill ${MAX_AUTO_REACT_EMOJIS - autoReactConfig.emojis.length} random emojis to reach ${MAX_AUTO_REACT_EMOJIS}`
                            : `Replace with ${MAX_AUTO_REACT_EMOJIS} fresh random emojis`
                        }
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[10px] font-semibold bg-[#181824] hover:bg-[#8B5CF6]/20 text-[#C4B5FD] border border-[#8B5CF6]/35 transition-colors shrink-0"
                      >
                        <Shuffle className="w-3 h-3" aria-hidden="true" />
                        Randomize
                      </button>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {autoReactConfig.emojis.map((emoji) => (
                        <button
                          key={emoji}
                          type="button"
                          title={`Remove ${emoji}`}
                          onClick={() =>
                            onUpdateAutoReactEmojis?.(
                              autoReactConfig.emojis.filter((e) => e !== emoji)
                            )
                          }
                          className="px-2 py-0.5 text-sm rounded-md bg-[#181824] hover:bg-rose-500/20 border border-white/[0.08] transition-colors"
                        >
                          {emoji}
                        </button>
                      ))}
                      {autoReactConfig.emojis.length === 0 && (
                        <span className="text-[11px] text-zinc-500">No emojis added yet.</span>
                      )}
                    </div>
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        const incoming = parseEmojiPool(groupEmojiInput, MAX_AUTO_REACT_EMOJIS);
                        if (incoming.length === 0) {
                          setGroupEmojiNotice('Paste emojis first (e.g. 🔥 😂 ❤️).');
                          return;
                        }
                        const merged = parseEmojiPool(
                          [...autoReactConfig.emojis, ...incoming],
                          MAX_AUTO_REACT_EMOJIS
                        );
                        onUpdateAutoReactEmojis?.(merged);
                        setGroupEmojiInput('');
                        setGroupEmojiNotice(null);
                      }}
                      className="flex gap-2"
                    >
                      <input
                        type="text"
                        value={groupEmojiInput}
                        onChange={(e) => setGroupEmojiInput(e.target.value)}
                        placeholder="Add emojis (e.g. 🔥 😂 ❤️)"
                        className="flex-1 min-w-0 min-h-[32px] px-2.5 py-1 text-xs rounded-lg bg-[#12121A] border border-white/[0.08] text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-[#8B5CF6]"
                      />
                      <button
                        type="submit"
                        className="min-h-[32px] px-2.5 py-1 text-[11px] font-semibold rounded-lg bg-[#8B5CF6] hover:bg-[#7C3AED] text-white shrink-0"
                      >
                        Add
                      </button>
                    </form>
                    {groupEmojiNotice && (
                      <p className="text-[10px] text-amber-300">{groupEmojiNotice}</p>
                    )}
                  </div>
                </div>
              )}
            </section>

            {/* Universal Anti-Delete & Anti-Edit (collapsible) */}
            <section className="rounded-xl bg-[#12121A] border border-white/[0.08] transition-colors p-4 space-y-2.5">
              <button
                type="button"
                onClick={() => toggleCardExpanded('antiDelEdit')}
                aria-expanded={expandedCards.antiDelEdit}
                className="flex w-full items-start justify-between gap-3 text-left cursor-pointer"
              >
                <div className="flex items-start gap-2 min-w-0">
                  <ShieldAlert className="w-4 h-4 text-[#A78BFA] shrink-0 mt-0.5" aria-hidden="true" />
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <h2 className="text-sm font-semibold text-zinc-100">
                        Anti-Delete &amp; Anti-Edit
                      </h2>
                      <ChevronDown
                        className={`w-3.5 h-3.5 text-zinc-400 transition-transform duration-200 ${
                          expandedCards.antiDelEdit ? 'rotate-180' : ''
                        }`}
                        aria-hidden="true"
                      />
                    </div>
                    <p className="text-[11px] text-zinc-400 mt-0.5 tabular-nums truncate">
                      1v1: {antiDeleteConfig.directChatsEnabled ? 'Del ON' : 'Del OFF'} · {antiEditConfig.directChatsEnabled ? 'Edit ON' : 'Edit OFF'} · Groups: {antiDeleteGroupCount}/{antiEditGroupCount}
                    </p>
                  </div>
                </div>
                <span className="shrink-0 text-[10px] font-mono text-zinc-500 mt-0.5">
                  {expandedCards.antiDelEdit ? 'Hide' : 'Open'}
                </span>
              </button>

              {expandedCards.antiDelEdit && (
                <div className="space-y-2.5 pt-1">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <div className="rounded-lg px-3 py-2.5 flex items-center justify-between gap-2 bg-[#0E0E15] border border-white/[0.08]">
                      <div className="min-w-0">
                        <span className="block text-xs font-semibold text-zinc-200">1v1 Anti-Delete</span>
                        <span className="block text-[10px] text-zinc-500">Direct chats</span>
                      </div>
                      <ToggleSwitch
                        checked={antiDeleteConfig.directChatsEnabled}
                        label="1v1 Anti-Delete"
                        size="sm"
                        onChange={(next) => onUpdateAntiDeleteDirect(next)}
                      />
                    </div>

                    <div className="rounded-lg px-3 py-2.5 flex items-center justify-between gap-2 bg-[#0E0E15] border border-white/[0.08]">
                      <div className="min-w-0">
                        <span className="block text-xs font-semibold text-zinc-200">1v1 Anti-Edit</span>
                        <span className="block text-[10px] text-zinc-500">Direct chats</span>
                      </div>
                      <ToggleSwitch
                        checked={antiEditConfig.directChatsEnabled}
                        label="1v1 Anti-Edit"
                        size="sm"
                        onChange={(next) => onUpdateAntiEditDirect(next)}
                      />
                    </div>

                    <div className="rounded-lg px-3 py-2.5 flex items-center justify-between gap-2 bg-[#0E0E15] border border-white/[0.08]">
                      <div className="min-w-0">
                        <span className="block text-xs font-semibold text-zinc-200">All Groups Anti-Delete</span>
                        <span className="block text-[10px] font-mono text-zinc-500 tabular-nums">
                          {antiDeleteGroupCount}/{totalGroups} ON
                        </span>
                      </div>
                      <ToggleSwitch
                        checked={allGroupDelOn}
                        disabled={bulkBusyKey !== null || allGroupJids.length === 0}
                        label="Bulk Anti-Delete"
                        testId="bulk-toggle-anti-delete"
                        size="sm"
                        onChange={(next) =>
                          void runBulk('antiDelete', 'Anti-Delete', next, () =>
                            onBulkUpdateAntiDeleteGroups?.({ jids: allGroupJids, enabled: next })
                          )
                        }
                      />
                    </div>

                    <div className="rounded-lg px-3 py-2.5 flex items-center justify-between gap-2 bg-[#0E0E15] border border-white/[0.08]">
                      <div className="min-w-0">
                        <span className="block text-xs font-semibold text-zinc-200">All Groups Anti-Edit</span>
                        <span className="block text-[10px] font-mono text-zinc-500 tabular-nums">
                          {antiEditGroupCount}/{totalGroups} ON
                        </span>
                      </div>
                      <ToggleSwitch
                        checked={allGroupEditOn}
                        disabled={bulkBusyKey !== null || allGroupJids.length === 0}
                        label="Bulk Anti-Edit"
                        testId="bulk-toggle-anti-edit"
                        size="sm"
                        onChange={(next) =>
                          void runBulk('antiEdit', 'Anti-Edit', next, () =>
                            onBulkUpdateAntiEditGroups?.({ jids: allGroupJids, enabled: next })
                          )
                        }
                      />
                    </div>
                  </div>
                  <p className="text-[10px] text-zinc-500">
                    To customize a single group, open that group under <strong>Groups</strong>.
                  </p>
                </div>
              )}
            </section>

            {/* Group Greetings Master */}
            <section className="rounded-xl bg-[#12121A] border border-white/[0.08] transition-colors p-4 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <UserPlus className="w-4 h-4 text-[#A78BFA] shrink-0" aria-hidden="true" />
                  <h2 className="text-sm font-semibold text-zinc-100 truncate">
                    Group Greetings (Master)
                  </h2>
                </div>
                <ToggleSwitch
                  checked={groupGreetingsConfig.masterEnabled}
                  label="Group Greetings"
                  size="sm"
                  onChange={(next) => onUpdateGreetingsMaster(next)}
                />
              </div>
              <p className="text-[11px] text-zinc-400">
                {groupGreetingsConfig.masterEnabled
                  ? 'Admin groups only. Default 10s sliding batch window — resets whenever another person joins/leaves so bulk events combine cleanly. One admin per group.'
                  : 'Global switch is OFF — all group Welcome & Goodbye switches are paused until you turn this ON.'}
              </p>
              <p className="text-[11px] font-mono text-zinc-500 tabular-nums">
                {greetingEnabledGroupCount} admin group{greetingEnabledGroupCount === 1 ? '' : 's'} configured · Toggle Welcome/Goodbye directly inside each group
              </p>
            </section>
          </div>

          {/* Scheduled Statuses (Queue-first — time set exclusively on website, max 7 days, locked ≤10s) */}
          <section className="rounded-xl bg-[#12121A] border border-white/[0.08] transition-colors p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <CalendarClock
                  className="w-4 h-4 text-[#A78BFA] shrink-0"
                  aria-hidden="true"
                />
                <div className="min-w-0">
                  <h2 className="text-sm font-semibold text-zinc-100">
                    Scheduled Statuses
                  </h2>
                  <p className="text-[11px] text-zinc-400">
                    Reply <span className="font-mono text-[#A78BFA]">schedule</span> in WhatsApp to queue any video/photo/text (zero media saved on site). Set or edit exact date, year &amp; time here (max 7 days · locked at 10s left).
                  </p>
                </div>
              </div>
              <span className="text-[11px] font-mono text-zinc-400 tabular-nums shrink-0">
                {pendingSchedulesCount} active
              </span>
            </div>

            {scheduledStatuses.length === 0 ? (
              <div className="rounded-lg bg-[#0E0E15] border border-white/[0.07] px-3.5 py-4 text-xs text-zinc-500">
                Queue is empty. In any WhatsApp chat, send a video, photo, audio, or text (with caption), reply{' '}
                <span className="font-mono text-zinc-300">schedule</span>, and it will appear here ready for you to roll &amp; set the exact time.
              </div>
            ) : (
              <div className="divide-y divide-white/[0.06] rounded-lg bg-[#0E0E15] border border-white/[0.07] overflow-hidden">
                {[...scheduledStatuses]
                  .sort((a, b) => {
                    const rank = (s: ScheduledStatusItem['status']) =>
                      s === 'awaiting_time'
                        ? 0
                        : s === 'pending' || s === 'posting'
                        ? 1
                        : s === 'failed'
                        ? 2
                        : 3;
                    return rank(a.status) - rank(b.status);
                  })
                  .map((item) => (
                    <ScheduledStatusRow
                      key={item.id}
                      item={item}
                      nowMs={nowMs}
                      connected={connected}
                      onSetTime={onSetScheduledStatusTime}
                      onPostNow={onTriggerScheduledStatusNow}
                      onCancel={onCancelScheduledStatus}
                      onDelete={onDeleteScheduledStatus}
                    />
                  ))}
              </div>
            )}
          </section>

          {/* Burst Spam Speed */}
          <div className="grid grid-cols-1 gap-4">
            {/* Fast Burst Spam Control (1ms - 100ms) */}
            <section className="rounded-xl bg-[#12121A] border border-white/[0.08] transition-colors p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <Zap className="w-4 h-4 text-amber-400 shrink-0" aria-hidden="true" />
                  <h2 className="text-sm font-semibold text-zinc-100">
                    Burst Spam Speed
                  </h2>
                </div>
                <span className="text-[11px] font-mono text-amber-300 tabular-nums">
                  {MIN_SPAM_DELAY_MS}–{MAX_SPAM_DELAY_MS} ms
                </span>
              </div>

              <div className="space-y-2">
                <div className="flex items-center gap-2.5">
                  <input
                    type="range"
                    min={MIN_SPAM_DELAY_MS}
                    max={MAX_SPAM_DELAY_MS}
                    value={spamDelayDraft}
                    onChange={(e) => setSpamDelayDraft(clampSpamDelayMs(Number(e.target.value)))}
                    onMouseUp={() => void handleSaveSpamDelay(spamDelayDraft)}
                    onTouchEnd={() => void handleSaveSpamDelay(spamDelayDraft)}
                    aria-label="Burst spam delay in milliseconds"
                    className="flex-1 accent-amber-400"
                  />
                  <div className="relative flex items-center w-20 shrink-0">
                    <input
                      type="number"
                      min={MIN_SPAM_DELAY_MS}
                      max={MAX_SPAM_DELAY_MS}
                      value={spamDelayDraft}
                      onChange={(e) =>
                        setSpamDelayDraft(clampSpamDelayMs(Number(e.target.value)))
                      }
                      aria-label="Delay in milliseconds"
                      className="w-full min-h-[34px] pl-2.5 pr-7 py-1 text-xs font-mono rounded-lg bg-[#0E0E15] border border-white/[0.08] text-zinc-100 tabular-nums focus:outline-none focus:border-amber-400"
                    />
                    <span className="pointer-events-none absolute right-2 text-[10px] font-mono text-zinc-500">
                      ms
                    </span>
                  </div>
                  <button
                    type="button"
                    disabled={spamSaving}
                    onClick={() => void handleSaveSpamDelay(spamDelayDraft)}
                    className="min-h-[34px] px-3 py-1 text-xs font-semibold rounded-lg bg-amber-400 hover:bg-amber-300 disabled:opacity-50 text-[#1F1402] shrink-0"
                  >
                    {spamSaving ? '...' : 'Save'}
                  </button>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
                  <span className="text-zinc-400 tabular-nums">
                    {spamStatus.running
                      ? `Running: ${spamStatus.sent}/${spamStatus.total} sent (${spamStatus.delayMs} ms)`
                      : `Idle · .spam [msg] [count] · ${spamSettings.delayMs} ms`}
                  </span>
                  {spamStatus.running && (
                    <button
                      type="button"
                      onClick={() => void onStopSpam()}
                      className="min-h-[28px] inline-flex items-center gap-1 px-2.5 py-0.5 text-[11px] font-semibold rounded-md bg-rose-500 hover:bg-rose-400 text-white"
                    >
                      <Square className="w-2.5 h-2.5 fill-current" aria-hidden="true" />
                      Stop
                    </button>
                  )}
                </div>
              </div>
            </section>

          </div>

          {/* Compact Commands Grid */}
          <section className="rounded-xl bg-[#12121A] border border-white/[0.08] transition-colors p-4 space-y-2.5">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-zinc-100">
                Commands (<span className="font-mono text-[#A78BFA]">.menu</span>)
              </h2>
              <span className="text-[11px] font-mono text-zinc-500 tabular-nums">
                {COMMANDS.length} groups
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
              {COMMANDS.map((item) => (
                <div
                  key={item.cmd}
                  className="rounded-lg bg-[#0E0E15] border border-white/[0.07] px-3 py-2 flex items-center justify-between gap-2"
                >
                  <span className="font-mono text-xs font-semibold text-[#A78BFA] shrink-0">
                    {item.cmd}
                  </span>
                  <span className="text-[11px] text-zinc-400 truncate text-right">
                    {item.desc}
                  </span>
                </div>
              ))}
            </div>
          </section>
        </div>
        );
      })()}

      {/* Sub-Tab 2: Auto-Reply */}
      {subTab === 'autoreply' && (
        <div className="space-y-3.5">
          {/* Pinned Sticky Master Bar (Switch + Add Rule + Gray/Green Save + Revert) */}
          <div className="sticky top-[var(--phantom-sticky-top,56px)] lg:top-[var(--phantom-sticky-top-lg,64px)] z-20 w-full max-w-full min-w-0 pt-2 pb-2 bg-[#09090F]/95 backdrop-blur-md border-b border-white/[0.06] space-y-2.5">
            <section className="rounded-xl bg-[#12121A] border border-white/[0.08] transition-colors px-3 sm:px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 min-w-0">
              <div className="flex items-center gap-2 min-w-0">
                <MessageSquareReply
                  className="w-4 h-4 text-[#A78BFA] shrink-0"
                  aria-hidden="true"
                />
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-zinc-100 flex items-center gap-2 flex-wrap">
                    Auto-Reply
                    <PageRefChip tab="autoreply" refTag="autoreply_page" label="Link" className="!min-h-[24px] !py-0.5 !px-2 !text-[10px]" />
                    <VideoGuideChip placement="autoreply" />
                  </p>
                  <p className="text-[11px] font-mono text-zinc-500 tabular-nums">
                    {activeRuleCount}/{effectiveAutoReplyRules.length} active
                    {hasUnsavedAutoReplyChanges ? ' · Unsaved draft' : ' · Saved'}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5 max-w-full min-w-0">
                <button
                  type="button"
                  data-testid="autoreply-info-toggle"
                  onClick={() => setShowInfo((v) => !v)}
                  aria-expanded={showInfo}
                  className={`min-h-[34px] inline-flex items-center gap-1 px-2 sm:px-2.5 py-1 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
                    showInfo
                      ? 'bg-[#8B5CF6]/15 text-[#C4B5FD] border-[#8B5CF6]/35'
                      : 'bg-[#181824] text-zinc-300 border-white/[0.12] hover:text-zinc-100'
                  }`}
                >
                  <Info className="w-3.5 h-3.5" aria-hidden="true" />
                  Info
                </button>
                <button
                  type="button"
                  onClick={openNewRuleForm}
                  className="min-h-[34px] inline-flex items-center gap-1 px-2 sm:px-2.5 py-1 text-xs font-semibold rounded-lg bg-[#181824] hover:bg-[#222233] text-[#A78BFA] border border-white/[0.12] whitespace-nowrap"
                >
                  <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                  Rule
                </button>
                {isDraftMode && (
                  <>
                    <button
                      type="button"
                      data-testid="autoreply-revert-button"
                      disabled={hudReverting || !hudSnapshot?.previous}
                      onClick={() => void handleRevertAutoReplyHud()}
                      title={
                        hudSnapshot?.previous
                          ? 'Toggle between your 2 latest saved HUD versions'
                          : 'No previous saved version yet'
                      }
                      className="min-h-[34px] inline-flex items-center gap-1 px-2 sm:px-2.5 py-1 text-xs font-semibold rounded-lg bg-[#181824] hover:bg-[#222233] disabled:opacity-40 text-zinc-200 border border-white/[0.12] whitespace-nowrap"
                    >
                      <Undo2 className="w-3.5 h-3.5" aria-hidden="true" />
                      {hudReverting
                        ? '...'
                        : hudSnapshot?.activeSlot === 'previous'
                        ? 'Latest'
                        : 'Revert'}
                    </button>
                    {isDraftMode && hasUnsavedAutoReplyChanges && (
                      <button
                        type="button"
                        data-testid="autoreply-discard-draft-button"
                        onClick={handleDiscardAutoReplyDraft}
                        className="min-h-[34px] inline-flex items-center gap-1 px-2 sm:px-2.5 py-1 text-xs font-semibold rounded-lg bg-[#181824] hover:bg-[#222233] text-amber-200 border border-amber-500/30 whitespace-nowrap"
                      >
                        Discard
                      </button>
                    )}
                    <button
                      type="button"
                      data-testid="autoreply-save-hud-button"
                      disabled={!hasUnsavedAutoReplyChanges || hudSaving}
                      onClick={() => void handleSaveAutoReplyHud()}
                      className={`min-h-[34px] inline-flex items-center gap-1.5 px-3 py-1 text-xs font-bold rounded-lg border transition-colors whitespace-nowrap ${
                        hasUnsavedAutoReplyChanges
                          ? 'bg-emerald-600 hover:bg-emerald-500 border-emerald-400 text-white shadow-sm'
                          : 'bg-zinc-800/80 border-white/[0.08] text-zinc-500 cursor-not-allowed'
                      }`}
                    >
                      <Save className="w-3.5 h-3.5" aria-hidden="true" />
                      {hudSaving ? 'Saving...' : 'Save'}
                    </button>
                  </>
                )}
                <ToggleSwitch
                  checked={effectiveAutoReplyEnabled}
                  label="Auto-Reply Master"
                  testId="autoreply-master-toggle"
                  size="sm"
                  debounceMs={isDraftMode ? 0 : 420}
                  onChange={(next) => {
                    if (isDraftMode) {
                      userTouchedDraftRef.current = true;
                      setDraftEnabled(next);
                    } else {
                      onUpdateAutoReplyEnabled(next);
                    }
                  }}
                />
              </div>
            </section>

            {hudNotice && (
              <div
                className={`rounded-xl px-3 py-2 text-[11px] font-medium border ${
                  hudNotice.tone === 'ok'
                    ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-200'
                    : 'bg-rose-500/15 border-rose-500/35 text-rose-200'
                }`}
              >
                {hudNotice.text}
              </div>
            )}
          </div>

          {isDraftMode && apiFetch && (
            <AutoReplyHudPanel
              hud={hudSnapshot}
              loading={hudLoading}
              existingRuleCount={effectiveAutoReplyRules.length}
              pendingHudCode={pendingHudCode}
              onClearPendingHudCode={onClearPendingHudCode}
              apiFetch={apiFetch}
              onVisibilityChanged={(nextHud) => setHudSnapshot(nextHud)}
              canUndoImport={Boolean(undoBackup)}
              onUndoLastImport={() => {
                if (!undoBackup) return;
                userTouchedDraftRef.current = true;
                setDraftEnabled(undoBackup.enabled);
                setDraftRules(undoBackup.rules);
                setUndoBackup(null);
                setHudNotice({ tone: 'ok', text: 'Restored rules from before your last import — tap Save to commit.' });
              }}
              onImportComplete={({ hud, enabled, rules, importedCount, mode }: {
                hud: AutoReplyHudSnapshot;
                enabled: boolean;
                rules: AutoReplyRule[];
                importedCount: number;
                mode: HudImportMode;
              }) => {
                setUndoBackup({ enabled: draftEnabled, rules: draftRules });
                setHudSnapshot(hud);
                liveBaselineRef.current = { enabled, rules };
                userTouchedDraftRef.current = false;
                setDraftEnabled(enabled);
                setDraftRules(rules);
                writePerAccountLiveCache(enabled, rules);
                clearPerAccountDraft();
                onApplyAutoReplySnapshot?.({
                  autoReplyConfig: {
                    enabled,
                    rules,
                    updatedAt: new Date().toISOString(),
                  },
                });
                setHudNotice({
                  tone: 'ok',
                  text: `Imported ${importedCount} rule${importedCount === 1 ? '' : 's'} (${mode}) · Your new unique HUD code: ${hud.current?.code || ''}`,
                });
              }}
            />
          )}

          {/* Compact More Info Guide + Live Tester */}
          {showInfo && (
            <section
              data-testid="autoreply-info-panel"
              className="rounded-xl bg-[#12121A] border border-[#8B5CF6]/25 p-4 space-y-3 text-xs"
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-semibold text-[#C4B5FD]">
                  How Matching &amp; Smart Similarity Work
                </h3>
                <button
                  type="button"
                  onClick={() => setShowInfo(false)}
                  className="text-[11px] text-zinc-500 hover:text-zinc-300"
                >
                  Close
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
                <div className="rounded-lg bg-[#0E0E15] border border-white/[0.08] p-2.5 space-y-0.5">
                  <p className="font-semibold text-zinc-200">Contains</p>
                  <p className="text-zinc-400">
                    Matches anywhere in the message. e.g. <span className="font-mono text-[#A78BFA]">price</span> matches &ldquo;what is the price?&rdquo;
                  </p>
                </div>
                <div className="rounded-lg bg-[#0E0E15] border border-white/[0.08] p-2.5 space-y-0.5">
                  <p className="font-semibold text-zinc-200">Exact</p>
                  <p className="text-zinc-400">
                    Matches only the exact word/phrase. e.g. <span className="font-mono text-[#A78BFA]">okay</span> matches &ldquo;okay&rdquo;, not &ldquo;okay thanks&rdquo;.
                  </p>
                </div>
                <div className="rounded-lg bg-[#0E0E15] border border-white/[0.08] p-2.5 space-y-0.5">
                  <p className="font-semibold text-zinc-200">Starts With</p>
                  <p className="text-zinc-400">
                    Matches messages beginning with your word. e.g. <span className="font-mono text-[#A78BFA]">ok</span> catches &ldquo;ok&rdquo;, &ldquo;okay&rdquo;, &ldquo;ok bro&rdquo;.
                  </p>
                </div>
                <div className="rounded-lg bg-[#0E0E15] border border-[#8B5CF6]/20 p-2.5 space-y-0.5">
                  <p className="font-semibold text-[#C4B5FD]">Similar (1% – 100%)</p>
                  <p className="text-zinc-400">
                    Smart fuzzy match for typos &amp; slang. For <span className="font-mono text-[#A78BFA]">okay</span> → 👍: <strong>50%</strong> catches &ldquo;ok&rdquo;, &ldquo;oky&rdquo;, &ldquo;okaaay&rdquo;; <strong>80%</strong> stays strict; <strong>1%</strong> matches almost anything close.
                  </p>
                </div>
                <div className="rounded-lg bg-[#0E0E15] border border-white/[0.08] p-2.5 space-y-0.5">
                  <p className="font-semibold text-zinc-200">Match Case (Aa)</p>
                  <p className="text-zinc-400">
                    <strong>OFF (recommended):</strong> ignores capital vs small letters (<span className="font-mono">ok</span>, <span className="font-mono">Ok</span>, <span className="font-mono">OK</span> all match). <strong>ON:</strong> only matches the exact capitalization you typed.
                  </p>
                </div>
                <div className="rounded-lg bg-[#0E0E15] border border-white/[0.08] p-2.5 space-y-0.5">
                  <p className="font-semibold text-zinc-200">Wait Time / Cooldown (default 10s)</p>
                  <p className="text-zinc-400">
                    After this rule replies in a chat, it waits that many seconds before replying to the same rule in that same chat again (prevents spam). Set <strong>0</strong> to reply every time; <strong>10</strong> = max once per 10 seconds per chat. <strong>All (Everyone)</strong> applies to both old and new contacts.
                  </p>
                </div>
              </div>

              <p className="text-[11px] text-zinc-400">
                <strong>No clashes allowed:</strong> If a new or edited rule overlaps an existing one (like <span className="font-mono">ok</span> vs <span className="font-mono">okay</span> in the same chat type), PHANTOM asks you to delete or edit the old rule first so one command never gives two different answers.
              </p>

              {/* Mini Live Tester */}
              <div className="pt-2 border-t border-white/[0.07] space-y-2">
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={testSample}
                    onChange={(e) => setTestSample(e.target.value)}
                    placeholder="Test a message (e.g. ok, okaaay, price)..."
                    aria-label="Test auto-reply message"
                    className="flex-1 min-w-0 min-h-[36px] px-3 py-1 text-xs rounded-lg bg-[#0E0E15] border border-white/[0.08] text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-[#8B5CF6]"
                  />
                  <select
                    value={testScope}
                    onChange={(e) => setTestScope(e.target.value as 'direct' | 'groups')}
                    aria-label="Test chat type"
                    className="min-h-[36px] px-2.5 text-[11px] rounded-lg bg-[#0E0E15] border border-white/[0.08] text-zinc-200"
                  >
                    <option value="direct">1v1</option>
                    <option value="groups">Group</option>
                  </select>
                </div>
                {testSample.trim() && (
                  <p className="text-[11px] font-mono">
                    {liveTestMatch ? (
                      <span className="text-[#A78BFA]">
                        Matches &ldquo;{liveTestMatch.matchedKeyword}&rdquo; (
                        {liveTestMatch.similarityPercent}%) → {liveTestMatch.rule.reply}
                      </span>
                    ) : (
                      <span className="text-zinc-500">No enabled rule matches that message.</span>
                    )}
                  </p>
                )}
              </div>
            </section>
          )}

          {/* Add / Edit Rule Form (Popup Modal — no scrolling needed) */}
          {showForm && (
            <ModalPortal>
              <div
                className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4"
                role="dialog"
                aria-modal="true"
                aria-label={editingRuleId ? 'Edit Auto-Reply Rule' : 'New Auto-Reply Rule'}
                onClick={(e) => {
                  if (e.target === e.currentTarget) resetForm();
                }}
              >
                <form
                  onSubmit={handleSubmitRule}
                  data-testid="autoreply-rule-form"
                  className="w-full max-w-xl max-h-[88vh] overflow-y-auto rounded-2xl bg-[#12121A] border border-[#8B5CF6]/45 shadow-2xl p-4 sm:p-5 space-y-3"
                >
                  <div className="flex items-center justify-between pb-2 border-b border-white/[0.08]">
                    <p className="text-sm font-semibold text-[#C4B5FD]">
                      {editingRuleId ? 'Edit Auto-Reply Rule' : 'New Auto-Reply Rule'}
                    </p>
                    <button
                      type="button"
                      onClick={resetForm}
                      className="px-2.5 py-1 rounded-lg text-xs text-zinc-400 hover:text-white hover:bg-white/[0.06] cursor-pointer"
                    >
                      Close
                    </button>
                  </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <input
                  type="text"
                  required
                  value={trigger}
                  onChange={(e) => setTrigger(e.target.value)}
                  placeholder="Keywords (e.g. okay, price, hi)"
                  aria-label="Trigger keywords"
                  className="min-h-[40px] px-3 py-2 text-xs rounded-lg bg-[#0E0E15] border border-white/[0.08] text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-[#8B5CF6]"
                />
                <div className="grid grid-cols-3 gap-1.5">
                  <select
                    value={matchMode}
                    onChange={(e) => setMatchMode(e.target.value as AutoReplyMatchMode)}
                    aria-label="Match mode"
                    className="min-h-[40px] px-2 py-1 text-[11px] rounded-lg bg-[#0E0E15] border border-white/[0.08] text-zinc-200 focus:outline-none focus:border-[#8B5CF6]"
                  >
                    <option value="contains">Contains</option>
                    <option value="exact">Exact</option>
                    <option value="starts_with">Starts</option>
                    <option value="similar">Similar %</option>
                  </select>
                  <select
                    value={scope}
                    onChange={(e) => setScope(e.target.value as AutoReplyScope)}
                    aria-label="Chat scope"
                    className="min-h-[40px] px-2 py-1 text-[11px] rounded-lg bg-[#0E0E15] border border-white/[0.08] text-zinc-200 focus:outline-none focus:border-[#8B5CF6]"
                  >
                    <option value="all">All (Everyone)</option>
                    <option value="direct">1v1 Only</option>
                    <option value="groups">Groups</option>
                  </select>
                  <div className="relative flex items-center">
                    <input
                      type="number"
                      min={0}
                      max={86400}
                      value={cooldownSeconds}
                      onChange={(e) => setCooldownSeconds(Number(e.target.value) || 0)}
                      aria-label="Wait cooldown in seconds per chat"
                      title="Wait time in seconds before this rule can reply again in the same chat (default 10s, 0 = every time)"
                      placeholder="10"
                      className="w-full min-h-[40px] pl-2 pr-6 py-1 text-[11px] font-mono rounded-lg bg-[#0E0E15] border border-white/[0.08] text-zinc-200 focus:outline-none focus:border-[#8B5CF6] tabular-nums"
                    />
                    <span className="pointer-events-none absolute right-2 text-[10px] font-mono text-zinc-500">
                      s
                    </span>
                  </div>
                </div>
              </div>

              {/* Group Reply Trigger Options (shown ONLY for Everyone or Groups scope) */}
              {(scope === 'all' || scope === 'groups') && (() => {
                const mentionedOn = groupReplyMode === 'mentioned_only';
                const replyOnlyOn = groupOnlyWhenReplied;
                const everyoneOn = !mentionedOn && !replyOnlyOn;
                return (
                  <div className="rounded-lg bg-[#0E0E15] border border-white/[0.08] px-3 py-2.5 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[11px] font-medium text-zinc-300">
                        In groups, reply when:
                      </span>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          data-testid="autoreply-group-everyone"
                          aria-pressed={everyoneOn}
                          onClick={() => {
                            setGroupReplyMode('everyone');
                            setGroupOnlyWhenReplied(false);
                          }}
                          className={`min-h-[30px] px-2.5 py-1 text-[11px] font-medium rounded-md border transition-colors ${
                            everyoneOn
                              ? 'bg-[#8B5CF6] text-white border-[#A78BFA] font-semibold'
                              : 'bg-[#12121A] text-zinc-400 border-white/[0.08] hover:text-zinc-200'
                          }`}
                        >
                          Everyone
                        </button>
                        <button
                          type="button"
                          data-testid="autoreply-group-mentioned"
                          aria-pressed={mentionedOn}
                          onClick={() => {
                            if (mentionedOn) {
                              setGroupReplyMode('everyone');
                            } else {
                              setGroupReplyMode('mentioned_only');
                            }
                          }}
                          className={`min-h-[30px] px-2.5 py-1 text-[11px] font-medium rounded-md border transition-colors ${
                            mentionedOn
                              ? 'bg-[#8B5CF6] text-white border-[#A78BFA] font-semibold'
                              : 'bg-[#12121A] text-zinc-400 border-white/[0.08] hover:text-zinc-200'
                          }`}
                        >
                          Mentioned Only
                        </button>
                        <button
                          type="button"
                          data-testid="autoreply-group-reply-only"
                          aria-pressed={replyOnlyOn}
                          onClick={() => {
                            setGroupOnlyWhenReplied((v) => !v);
                          }}
                          className={`min-h-[30px] px-2.5 py-1 text-[11px] font-medium rounded-md border transition-colors ${
                            replyOnlyOn
                              ? 'bg-emerald-600 text-white border-emerald-400 font-semibold'
                              : 'bg-[#12121A] text-zinc-400 border-white/[0.08] hover:text-zinc-200'
                          }`}
                        >
                          Only Reply to Me
                        </button>
                      </div>
                    </div>
                    <p className="text-[10px] text-zinc-500">
                      {mentionedOn && replyOnlyOn
                        ? 'Replies in groups when your account is @mentioned OR when someone replies to your message.'
                        : mentionedOn
                        ? 'Replies in groups only when WhatsApp participant metadata explicitly mentions your account (ignores plain @text or mentions of other users).'
                        : replyOnlyOn
                        ? 'Replies in groups only when someone replies directly to your message.'
                        : 'Replies to anyone in the group who sends this trigger. Turning on Mentioned Only or Only Reply to Me switches Everyone off automatically.'}
                      {scope === 'all' ? ' Private 1v1 chats still reply normally.' : ''}
                    </p>
                  </div>
                );
              })()}

              {/* Similarity Percent Control (shown only for Similar mode) */}
              {matchMode === 'similar' && (
                <div className="rounded-lg bg-[#0E0E15] border border-white/[0.08] px-3 py-2.5 flex flex-wrap items-center justify-between gap-2.5">
                  <div className="flex items-center gap-2.5 flex-1 min-w-0 basis-40">
                    <span className="text-[11px] font-mono text-[#A78BFA] tabular-nums whitespace-nowrap">
                      Match ≥ {similarityPercent}%
                    </span>
                    <input
                      type="range"
                      min={1}
                      max={100}
                      value={similarityPercent}
                      onChange={(e) => setSimilarityPercent(Number(e.target.value))}
                      aria-label="Similarity percentage threshold"
                      className="flex-1 accent-[#8B5CF6]"
                    />
                  </div>
                  <div className="flex items-center gap-1">
                    {[1, 50, 80].map((pct) => (
                      <button
                        key={pct}
                        type="button"
                        onClick={() => setSimilarityPercent(pct)}
                        className={`px-2 py-1 text-[10px] font-mono rounded-md border ${
                          similarityPercent === pct
                            ? 'bg-[#8B5CF6] text-white border-[#A78BFA] font-bold'
                            : 'bg-[#12121A] text-zinc-400 border-white/[0.08]'
                        }`}
                      >
                        {pct}%
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <textarea
                required
                rows={2}
                value={reply}
                onChange={(e) => setReply(e.target.value)}
                placeholder="Reply message (e.g. 👍 or Thanks for reaching out!)"
                aria-label="Auto-reply message"
                className="w-full px-3 py-2 text-xs rounded-lg bg-[#0E0E15] border border-white/[0.08] text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-[#8B5CF6] resize-none"
              />

              {/* Live Clash Warning */}
              {liveConflict && (
                <div
                  role="alert"
                  className="rounded-lg bg-amber-500/10 border border-amber-500/35 p-3 space-y-2"
                >
                  <div className="flex items-start gap-2 text-xs text-amber-200">
                    <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
                    <div className="min-w-0 space-y-0.5">
                      <p className="font-semibold">
                        Clashes with existing rule: &ldquo;{liveConflict.existingRule.trigger}&rdquo;
                      </p>
                      <p className="text-[11px] text-amber-100/80">
                        {liveConflict.reason} (currently replies: &ldquo;
                        {liveConflict.existingRule.reply.slice(0, 60)}&rdquo;). Delete or edit the old rule first so this trigger has one answer.
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => openEditRule(liveConflict.existingRule)}
                      className="px-2.5 py-1 text-[11px] font-medium rounded-md bg-[#181824] text-zinc-100 border border-white/[0.12]"
                    >
                      Edit Old Rule
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (isDraftMode) {
                          userTouchedDraftRef.current = true;
                          setDraftRules((prev) =>
                            prev.filter((r) => r.id !== liveConflict.existingRule.id)
                          );
                        } else {
                          onDeleteAutoReplyRule(liveConflict.existingRule.id);
                        }
                      }}
                      className="px-2.5 py-1 text-[11px] font-semibold rounded-md bg-rose-500/20 text-rose-200 border border-rose-500/35 hover:bg-rose-500/30"
                    >
                      Delete Old Rule
                    </button>
                  </div>
                </div>
              )}

              <div className="flex items-center justify-between gap-2">
                <label
                  title="ON = exact capital/small letters must match (OK ≠ ok). OFF = ignores letter case."
                  className="inline-flex items-center gap-2 text-[11px] text-zinc-400 cursor-pointer select-none"
                >
                  <input
                    type="checkbox"
                    checked={caseSensitive}
                    onChange={(e) => setCaseSensitive(e.target.checked)}
                    className="accent-[#8B5CF6]"
                  />
                  <span>Match case (Aa)</span>
                </label>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={resetForm}
                    className="min-h-[34px] px-3 py-1 text-xs rounded-lg text-zinc-400 hover:text-zinc-200"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={formBusy || Boolean(liveConflict)}
                    className="min-h-[34px] px-3.5 py-1 text-xs font-semibold rounded-lg bg-[#8B5CF6] hover:bg-[#7C3AED] disabled:opacity-45 text-white"
                  >
                    {formBusy
                      ? 'Saving...'
                      : editingRuleId
                      ? 'Save Changes'
                      : 'Save Rule'}
                  </button>
                </div>
              </div>
                </form>
              </div>
            </ModalPortal>
          )}

          {/* Master OFF Frozen Notice */}
          {!effectiveAutoReplyEnabled && (
            <div
              data-testid="autoreply-frozen-banner"
              className="rounded-xl bg-amber-500/10 border border-amber-500/30 px-3.5 py-2.5 flex items-center gap-2 text-xs text-amber-200"
            >
              <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" aria-hidden="true" />
              <span>
                Universal Auto-Reply is <strong>OFF</strong> — your saved rule states remain visible below, greyed out and locked until you turn it ON.
              </span>
            </div>
          )}

          {/* Rules List */}
          <section
            className={`rounded-xl bg-[#12121A] border border-white/[0.08] transition-colors overflow-hidden transition-opacity ${
              !effectiveAutoReplyEnabled ? 'opacity-55' : ''
            }`}
          >
            {effectiveAutoReplyRules.length === 0 ? (
              <div className="px-5 py-10 text-center space-y-1.5">
                <p className="text-sm font-medium text-zinc-200">No auto-reply rules yet</p>
                <p className="text-xs text-zinc-500">
                  Tap <strong>+ Rule</strong> to add one, or <strong>Info</strong> to test how matching works.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-white/[0.06]">
                {effectiveAutoReplyRules.map((rule) => (
                  <div
                    key={rule.id}
                    className="px-4 py-3 flex items-start justify-between gap-3 hover:bg-[#181824]/50 transition-colors"
                  >
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-mono text-xs font-semibold text-[#A78BFA] truncate">
                          {rule.trigger}
                        </span>
                        <span className="text-[10px] font-mono text-zinc-500 tabular-nums">
                          {MODE_LABELS[rule.matchMode]}
                          {rule.matchMode === 'similar' ? ` ≥${rule.similarityPercent}%` : ''} ·{' '}
                          {rule.scope === 'direct'
                            ? '1v1'
                            : rule.scope === 'groups'
                            ? 'groups'
                            : 'everyone'}
                          {rule.scope !== 'direct' && (() => {
                            const gMode = resolveGroupReplyMode(rule);
                            const modeText =
                              gMode === 'mentioned_only'
                                ? rule.groupOnlyWhenReplied
                                  ? 'mentioned or reply'
                                  : 'mentioned only'
                                : gMode === 'both'
                                ? rule.groupOnlyWhenReplied
                                  ? 'both / reply'
                                  : 'both'
                                : rule.groupOnlyWhenReplied
                                ? 'reply only'
                                : 'everyone';
                            return ` (${modeText})`;
                          })()}{' '}
                          · {rule.cooldownSeconds}s
                        </span>
                      </div>
                      <p className="text-xs text-zinc-300 break-words line-clamp-2">
                        {rule.reply}
                      </p>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        aria-label={`Edit rule ${rule.trigger}`}
                        onClick={() => openEditRule(rule)}
                        className="min-h-[30px] w-7 inline-flex items-center justify-center rounded-md text-zinc-400 hover:text-[#A78BFA] hover:bg-[#8B5CF6]/10"
                      >
                        <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                      <ToggleSwitch
                        checked={rule.enabled}
                        disabled={!effectiveAutoReplyEnabled}
                        label={`Rule ${rule.trigger}`}
                        size="sm"
                        showText={false}
                        debounceMs={isDraftMode ? 0 : 420}
                        onChange={(next) => {
                          if (isDraftMode) {
                            userTouchedDraftRef.current = true;
                            setDraftRules((prev) =>
                              prev.map((r) => (r.id === rule.id ? { ...r, enabled: next } : r))
                            );
                          } else {
                            void onUpdateAutoReplyRule(rule.id, { enabled: next });
                          }
                        }}
                      />
                      <button
                        type="button"
                        aria-label={`Delete rule ${rule.trigger}`}
                        onClick={() => {
                          if (isDraftMode) {
                            userTouchedDraftRef.current = true;
                            setDraftRules((prev) => prev.filter((r) => r.id !== rule.id));
                          } else {
                            onDeleteAutoReplyRule(rule.id);
                          }
                        }}
                        className="min-h-[30px] w-7 inline-flex items-center justify-center rounded-md text-zinc-500 hover:text-rose-400 hover:bg-rose-500/10"
                      >
                        <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {/* Sub-Tab 3: Activity Logs */}
      {subTab === 'logs' && (
        <div className="space-y-3">
          {totalLogsCount === 0 ? (
            <div className="rounded-xl bg-[#12121A] border border-white/[0.08] transition-colors px-5 py-10 text-center text-xs text-zinc-400">
              No automation logs yet.
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5 items-start">
              {groupSecurityLogs.length > 0 && (
                <section className="rounded-xl bg-[#12121A] border border-white/[0.08] transition-colors overflow-hidden">
                  <div className="px-4 py-2.5 border-b border-white/[0.08] flex items-center gap-2">
                    <Shield className="w-3.5 h-3.5 text-rose-400" aria-hidden="true" />
                    <h3 className="text-xs font-semibold text-zinc-100">Group Security</h3>
                  </div>
                  <div className="terminal-scroll max-h-48 overflow-y-auto divide-y divide-white/[0.06]">
                    {groupSecurityLogs.slice(0, 20).map((entry) => (
                      <div key={entry.id} className="px-4 py-2 text-[11px] font-mono space-y-0.5">
                        <div className="flex justify-between gap-2">
                          <span className="text-rose-300 truncate">
                            {entry.action.toUpperCase()} · {entry.groupName}
                          </span>
                          <span className="text-zinc-500 tabular-nums shrink-0">
                            {formatShortTime(entry.timestamp)}
                          </span>
                        </div>
                        <p className="text-zinc-400 truncate">{entry.detail}</p>
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {greetingLogs.length > 0 && (
                <section className="rounded-xl bg-[#12121A] border border-white/[0.08] transition-colors overflow-hidden">
                  <div className="px-4 py-2.5 border-b border-white/[0.08] flex items-center gap-2">
                    <UserPlus className="w-3.5 h-3.5 text-[#A78BFA]" aria-hidden="true" />
                    <h3 className="text-xs font-semibold text-zinc-100">Greetings</h3>
                  </div>
                  <div className="terminal-scroll max-h-48 overflow-y-auto divide-y divide-white/[0.06]">
                    {greetingLogs.slice(0, 15).map((entry) => (
                      <div key={entry.id} className="px-4 py-2 text-[11px] font-mono space-y-0.5">
                        <div className="flex justify-between gap-2">
                          <span
                            className={
                              entry.status === 'error'
                                ? 'text-rose-400'
                                : entry.status === 'skipped'
                                ? 'text-amber-300'
                                : 'text-emerald-400'
                            }
                          >
                            {entry.action === 'join' ? 'JOIN' : 'LEAVE'} · {entry.mode.toUpperCase()}
                            {entry.source === 'catchup_24h' ? ' · 24H' : ''} · {entry.groupName}
                          </span>
                          <span className="text-zinc-500 tabular-nums shrink-0">
                            {formatShortTime(entry.timestamp)}
                          </span>
                        </div>
                        <p className="text-zinc-400 truncate">{entry.messagePreview}</p>
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {autoReplyLogs.length > 0 && (
                <section className="rounded-xl bg-[#12121A] border border-white/[0.08] transition-colors overflow-hidden">
                  <div className="px-4 py-2.5 border-b border-white/[0.08] flex items-center gap-2">
                    <MessageSquareReply className="w-3.5 h-3.5 text-[#A78BFA]" aria-hidden="true" />
                    <h3 className="text-xs font-semibold text-zinc-100">Auto-Reply</h3>
                  </div>
                  <div className="terminal-scroll max-h-48 overflow-y-auto divide-y divide-white/[0.06]">
                    {autoReplyLogs.slice(0, 15).map((entry) => (
                      <div key={entry.id} className="px-4 py-2 text-[11px] font-mono space-y-0.5">
                        <div className="flex justify-between gap-2">
                          <span className={entry.status === 'error' ? 'text-rose-400' : 'text-emerald-400'}>
                            {entry.matchedKeyword} · {entry.chatLabel}
                          </span>
                          <span className="text-zinc-500 tabular-nums shrink-0">
                            {formatShortTime(entry.timestamp)}
                          </span>
                        </div>
                        <p className="text-zinc-400 truncate">→ {entry.replyPreview}</p>
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {statusAutomationLogs.length > 0 && (
                <section className="rounded-xl bg-[#12121A] border border-white/[0.08] transition-colors overflow-hidden">
                  <div className="px-4 py-2.5 border-b border-white/[0.08] flex items-center gap-2">
                    <Eye className="w-3.5 h-3.5 text-[#A78BFA]" aria-hidden="true" />
                    <h3 className="text-xs font-semibold text-zinc-100">Status</h3>
                  </div>
                  <div className="terminal-scroll max-h-48 overflow-y-auto divide-y divide-white/[0.06]">
                    {statusAutomationLogs.slice(0, 12).map((entry) => (
                      <div key={entry.id} className="px-4 py-2 flex justify-between gap-2 text-[11px] font-mono">
                        <span className="truncate text-zinc-200">
                          <span className="text-[#A78BFA] mr-1.5">
                            {entry.liked ? '💚' : 'VIEW'}
                          </span>
                          {entry.posterName}
                        </span>
                        <span className="text-zinc-500 tabular-nums shrink-0">
                          {formatShortTime(entry.timestamp)}
                        </span>
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {channelAutoReactLogs.length > 0 && (
                <section className="rounded-xl bg-[#12121A] border border-white/[0.08] transition-colors overflow-hidden">
                  <div className="px-4 py-2.5 border-b border-white/[0.08] flex items-center gap-2">
                    <Radio className="w-3.5 h-3.5 text-[#A78BFA]" aria-hidden="true" />
                    <h3 className="text-xs font-semibold text-zinc-100">Channels</h3>
                  </div>
                  <div className="terminal-scroll max-h-48 overflow-y-auto divide-y divide-white/[0.06]">
                    {channelAutoReactLogs.slice(0, 12).map((entry) => (
                      <div key={entry.id} className="px-4 py-2 flex justify-between gap-2 text-[11px] font-mono">
                        <span className="truncate text-zinc-200">
                          <span className={entry.status === 'reacted' ? 'text-[#A78BFA] mr-1.5' : 'text-rose-400 mr-1.5'}>
                            {entry.status === 'reacted' ? entry.emoji : 'ERR'}
                          </span>
                          {entry.channelName}
                          {entry.error ? ` — ${entry.error}` : ''}
                        </span>
                        <span className="text-zinc-500 tabular-nums shrink-0">
                          {formatShortTime(entry.timestamp)}
                        </span>
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {antiDeleteLogs.length > 0 && (
                <section className="rounded-xl bg-[#12121A] border border-white/[0.08] transition-colors overflow-hidden">
                  <div className="px-4 py-2.5 border-b border-white/[0.08] flex items-center gap-2">
                    <ShieldAlert className="w-3.5 h-3.5 text-[#A78BFA]" aria-hidden="true" />
                    <h3 className="text-xs font-semibold text-zinc-100">Anti-Delete</h3>
                  </div>
                  <div className="terminal-scroll max-h-48 overflow-y-auto divide-y divide-white/[0.06]">
                    {antiDeleteLogs.slice(0, 12).map((entry) => (
                      <div key={entry.id} className="px-4 py-2 text-[11px] font-mono space-y-0.5">
                        <div className="flex justify-between gap-2">
                          <span className="text-[#C4B5FD] truncate">
                            {entry.senderName} · {entry.isGroup ? entry.chatLabel : '1v1'}
                          </span>
                          <span className="text-zinc-500 tabular-nums shrink-0">
                            {formatShortTime(entry.timestamp)}
                          </span>
                        </div>
                        {(entry.textPreview || entry.caption) && (
                          <p className="text-zinc-300 truncate">{entry.textPreview || entry.caption}</p>
                        )}
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {antiEditLogs.length > 0 && (
                <section className="rounded-xl bg-[#12121A] border border-white/[0.08] transition-colors overflow-hidden">
                  <div className="px-4 py-2.5 border-b border-white/[0.08] flex items-center gap-2">
                    <Pencil className="w-3.5 h-3.5 text-amber-400" aria-hidden="true" />
                    <h3 className="text-xs font-semibold text-zinc-100">Anti-Edit</h3>
                  </div>
                  <div className="terminal-scroll max-h-48 overflow-y-auto divide-y divide-white/[0.06]">
                    {antiEditLogs.slice(0, 10).map((entry) => (
                      <div key={entry.id} className="px-4 py-2 text-[11px] font-mono space-y-0.5">
                        <div className="flex justify-between gap-2">
                          <span className="text-amber-300 truncate">{entry.senderName}</span>
                          <span className="text-zinc-500 tabular-nums shrink-0">
                            {formatShortTime(entry.timestamp)}
                          </span>
                        </div>
                        <p className="text-rose-300/80 truncate">- {entry.beforeText}</p>
                        <p className="text-[#C4B5FD] truncate">+ {entry.afterText}</p>
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {stickerLogs.length > 0 && (
                <section className="rounded-xl bg-[#12121A] border border-white/[0.08] transition-colors overflow-hidden">
                  <div className="px-4 py-2.5 border-b border-white/[0.08] flex items-center gap-2">
                    <Sticker className="w-3.5 h-3.5 text-[#A78BFA]" aria-hidden="true" />
                    <h3 className="text-xs font-semibold text-zinc-100">Stickers</h3>
                  </div>
                  <div className="terminal-scroll max-h-48 overflow-y-auto divide-y divide-white/[0.06]">
                    {stickerLogs.slice(0, 10).map((entry) => (
                      <div key={entry.id} className="px-4 py-2 flex justify-between gap-2 text-[11px] font-mono">
                        <span className="truncate text-zinc-300">
                          <span className={entry.status === 'error' ? 'text-rose-400 mr-1.5' : 'text-emerald-400 mr-1.5'}>
                            {entry.command}
                          </span>
                          {entry.sourceType}→{entry.outputType}
                        </span>
                        <span className="text-zinc-500 tabular-nums shrink-0">
                          {formatShortTime(entry.timestamp)}
                        </span>
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {(sendStatusLogs.length > 0 || tagAllLogs.length > 0) && (
                <section className="rounded-xl bg-[#12121A] border border-white/[0.08] transition-colors overflow-hidden">
                  <div className="px-4 py-2.5 border-b border-white/[0.08] flex items-center gap-2">
                    <BellOff className="w-3.5 h-3.5 text-[#A78BFA]" aria-hidden="true" />
                    <h3 className="text-xs font-semibold text-zinc-100">.send, .tagall &amp; .hidetag</h3>
                  </div>
                  <div className="terminal-scroll max-h-48 overflow-y-auto divide-y divide-white/[0.06]">
                    {sendStatusLogs.slice(0, 8).map((entry) => (
                      <div key={entry.id} className="px-4 py-2 flex justify-between gap-2 text-[11px] font-mono">
                        <span className="truncate text-zinc-300">
                          <span className="text-[#A78BFA] mr-1.5">.send</span>
                          {entry.targetLabel}
                        </span>
                        <span className="text-zinc-500 tabular-nums shrink-0">
                          {formatShortTime(entry.timestamp)}
                        </span>
                      </div>
                    ))}
                    {tagAllLogs.slice(0, 8).map((entry) => (
                      <div key={entry.id} className="px-4 py-2 flex justify-between gap-2 text-[11px] font-mono">
                        <span className="truncate text-zinc-300">
                          <span className="text-[#A78BFA] mr-1.5">
                            {entry.command === 'hidetag' ? '.hidetag' : '.tagall'}
                          </span>
                          {entry.chatLabel} ({entry.taggedCount}
                          {entry.triggerEdited ? ' · edited' : ''})
                        </span>
                        <span className="text-zinc-500 tabular-nums shrink-0">
                          {formatShortTime(entry.timestamp)}
                        </span>
                      </div>
                    ))}
                  </div>
                </section>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
});

const QUICK_SCHEDULE_PRESETS: { label: string; offsetMs: number }[] = [
  { label: '+30s', offsetMs: 30_000 },
  { label: '+1m', offsetMs: 60_000 },
  { label: '+5m', offsetMs: 5 * 60_000 },
  { label: '+15m', offsetMs: 15 * 60_000 },
  { label: '+1h', offsetMs: 60 * 60_000 },
  { label: '+1d', offsetMs: 24 * 60 * 60_000 },
  { label: '+7d', offsetMs: MAX_SCHEDULE_WINDOW_MS },
];

function toDateTimeLocalWithSeconds(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(
    d.getHours()
  )}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function ScheduledStatusRow({
  item,
  nowMs,
  connected,
  onSetTime,
  onPostNow,
  onCancel,
  onDelete,
}: {
  item: ScheduledStatusItem;
  nowMs: number;
  connected: boolean;
  onSetTime: (id: string, scheduledFor: string) => Promise<boolean>;
  onPostNow: (id: string) => Promise<void>;
  onCancel: (id: string) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
}) {
  const locked = isScheduleLocked(item, nowMs);
  const canEditTime =
    item.status === 'awaiting_time' ||
    item.status === 'pending' ||
    item.status === 'failed' ||
    item.status === 'cancelled';

  const [editing, setEditing] = useState(item.status === 'awaiting_time');
  const [draftValue, setDraftValue] = useState(() =>
    item.scheduledFor
      ? toDateTimeLocalWithSeconds(Date.parse(item.scheduledFor))
      : toDateTimeLocalWithSeconds(Date.now() + 60_000)
  );
  const [saving, setSaving] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
    if (!localError) return;
    showErrorPopup(localError, 'Schedule Error');
    setLocalError(null);
  }, [localError]);

  useEffect(() => {
    if (item.scheduledFor && !editing) {
      setDraftValue(toDateTimeLocalWithSeconds(Date.parse(item.scheduledFor)));
    }
  }, [item.scheduledFor, editing]);

  useEffect(() => {
    if (locked && editing) {
      setEditing(false);
    }
  }, [locked, editing]);

  const statusTone =
    item.status === 'posted'
      ? 'text-emerald-400'
      : item.status === 'failed'
      ? 'text-rose-400'
      : item.status === 'cancelled'
      ? 'text-zinc-500'
      : item.status === 'posting'
      ? 'text-amber-300'
      : item.status === 'awaiting_time'
      ? 'text-amber-300'
      : 'text-[#C4B5FD]';

  const statusLabel =
    item.status === 'awaiting_time'
      ? 'NEEDS TIME'
      : item.status.toUpperCase();

  const applyTime = async (targetMs: number) => {
    setLocalError(null);
    const check = validateScheduleTimestamp(targetMs);
    if (!check.ok) {
      setLocalError(check.error);
      return;
    }
    setSaving(true);
    try {
      const ok = await onSetTime(item.id, new Date(targetMs).toISOString());
      if (ok) {
        setEditing(false);
      }
    } finally {
      setSaving(false);
    }
  };

  const minAttr = toDateTimeLocalWithSeconds(nowMs + 1000);
  const maxAttr = toDateTimeLocalWithSeconds(nowMs + MAX_SCHEDULE_WINDOW_MS);

  return (
    <div className="px-3.5 py-3 space-y-2.5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div className="min-w-0 space-y-0.5">
          <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono">
            <span className="uppercase font-semibold text-[#A78BFA]">
              {item.mediaType}
            </span>
            <span className={`uppercase font-semibold ${statusTone}`}>
              {statusLabel}
            </span>
            <span className="text-zinc-500">#{item.id}</span>
            {item.scheduledFor && (
              <span className="text-zinc-400 tabular-nums">
                {new Date(item.scheduledFor).toLocaleString()}
              </span>
            )}
          </div>
          <p className="text-xs text-zinc-200 truncate">
            {item.captionPreview || '(no caption)'}
          </p>
          {item.error && (
            <p className="text-[11px] font-mono text-rose-400 break-words leading-snug">
              {item.error}
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
          {item.status === 'pending' && item.scheduledFor && (
            <span
              className={`px-2 py-1 rounded-md border font-mono text-xs font-semibold tabular-nums ${
                locked
                  ? 'bg-rose-500/15 border-rose-500/35 text-rose-300'
                  : 'bg-[#12121A] border-[#8B5CF6]/30 text-[#C4B5FD]'
              }`}
            >
              {locked ? `Locked · ${formatCountdown(item.scheduledFor, nowMs)}` : formatCountdown(item.scheduledFor, nowMs)}
            </span>
          )}
          {canEditTime && !locked && (
            <button
              type="button"
              onClick={() => {
                setLocalError(null);
                setDraftValue(
                  item.scheduledFor
                    ? toDateTimeLocalWithSeconds(Date.parse(item.scheduledFor))
                    : toDateTimeLocalWithSeconds(Date.now() + 60_000)
                );
                setEditing((v) => !v);
              }}
              className="min-h-[30px] inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded-md bg-[#181824] hover:bg-[#222233] text-amber-300 border border-white/[0.12]"
            >
              <Pencil className="w-3 h-3" aria-hidden="true" />
              {item.status === 'awaiting_time' ? 'Set Time' : editing ? 'Close' : 'Edit Time'}
            </button>
          )}
          {(item.status === 'awaiting_time' ||
            item.status === 'pending' ||
            item.status === 'failed') && (
            <button
              type="button"
              disabled={!connected}
              onClick={() => void onPostNow(item.id)}
              className="min-h-[30px] inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded-md bg-[#8B5CF6] hover:bg-[#7C3AED] disabled:opacity-45 text-white"
            >
              <Play className="w-3 h-3" aria-hidden="true" />
              Post Now
            </button>
          )}
          {(item.status === 'pending' || item.status === 'awaiting_time') && (
            <button
              type="button"
              disabled={locked}
              title={locked ? 'Disabled when 10 seconds or less remain' : 'Cancel schedule'}
              onClick={() => void onCancel(item.id)}
              className="min-h-[30px] px-2 py-1 text-[11px] font-medium rounded-md bg-[#181824] hover:bg-[#222233] disabled:opacity-40 disabled:cursor-not-allowed text-zinc-300 border border-white/[0.12]"
            >
              Cancel
            </button>
          )}
          <button
            type="button"
            disabled={locked}
            aria-label="Delete scheduled status"
            title={locked ? 'Disabled when 10 seconds or less remain' : 'Remove schedule'}
            onClick={() => void onDelete(item.id)}
            className="min-h-[30px] w-7 inline-flex items-center justify-center rounded-md text-zinc-500 hover:text-rose-400 hover:bg-rose-500/10 disabled:opacity-35 disabled:cursor-not-allowed"
          >
            <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Rolling Exact Date, Time (with seconds) & Year Editor */}
      {editing && !locked && (
        <div className="rounded-lg bg-[#12121A] border border-amber-500/25 p-2.5 space-y-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {QUICK_SCHEDULE_PRESETS.map((preset) => (
              <button
                key={preset.label}
                type="button"
                disabled={saving}
                onClick={() => {
                  const target = Date.now() + preset.offsetMs;
                  setDraftValue(toDateTimeLocalWithSeconds(target));
                  setLocalError(null);
                }}
                className="px-2 py-1 text-[11px] font-mono rounded-md bg-[#0E0E15] hover:bg-[#8B5CF6]/15 text-[#C4B5FD] border border-white/[0.08] hover:border-[#8B5CF6]/40"
              >
                {preset.label}
              </button>
            ))}
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center gap-2">
            <input
              type="datetime-local"
              step={1}
              min={minAttr}
              max={maxAttr}
              value={draftValue}
              onChange={(e) => {
                setDraftValue(e.target.value);
                setLocalError(null);
              }}
              aria-label="Exact schedule date, time, and year"
              className="flex-1 min-h-[36px] px-2.5 py-1 text-xs font-mono rounded-lg bg-[#0E0E15] border border-white/[0.08] text-zinc-100 focus:outline-none focus:border-[#8B5CF6]"
            />
            <button
              type="button"
              disabled={saving}
              onClick={() => void applyTime(new Date(draftValue).getTime())}
              className="min-h-[36px] px-3.5 py-1 text-xs font-semibold rounded-lg bg-[#8B5CF6] hover:bg-[#7C3AED] disabled:opacity-50 text-white shrink-0"
            >
              {saving ? 'Saving...' : 'Save Schedule'}
            </button>
          </div>

          <p className="text-[10px] font-mono text-zinc-500">
            Roll exact year, date, hour, minute &amp; second · Max 7 days · Locks at 10s left
          </p>
        </div>
      )}
    </div>
  );
}
