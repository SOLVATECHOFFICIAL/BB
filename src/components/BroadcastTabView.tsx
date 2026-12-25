import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CalendarClock,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  Edit3,
  Loader2,
  MessageSquare,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Search,
  Send,
  Shuffle,
  Sparkles,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { ModalPortal } from './ModalPortal';
import type { WhatsAppGroupSummary } from '../utils/autoReact';
import {
  BROADCAST_AVATAR_BATCH_SIZE,
  BROADCAST_CHAT_PAGE_SIZE,
  BROADCAST_LOCK_BEFORE_MS,
  BROADCAST_MAX_MESSAGE_LEN,
  BROADCAST_MAX_RECIPIENTS,
  BROADCAST_MAX_TITLE_LEN,
  BROADCAST_MAX_VARIANTS,
  BROADCAST_OFFLINE_EXPIRE_MS,
  canResumeBroadcast,
  canSendBroadcastNow,
  estimateBroadcastDurationMs,
  findNextAvailableBroadcastSlot,
  formatBroadcastCountdown,
  formatBroadcastDurationLabel,
  formatWatShortTime,
  getBestRescheduleSlot,
  getBroadcastInitials,
  getEffectiveTemplates,
  isBroadcastLockedForEdit,
  isoToWatDateTimeInput,
  normalizeBroadcastKey,
  renderBroadcastMessage,
  sanitizeBroadcastTemplates,
  splitBroadcastRecipients,
  validateBroadcastScheduleTime,
  watDateTimeInputToIso,
  type BroadcastAudienceDirect,
  type BroadcastAudienceGroup,
  type BroadcastAvatarsResponse,
  type BroadcastDirectChatsPage,
  type BroadcastListResponse,
  type BroadcastRecipientItem,
  type BroadcastRecord,
} from '../utils/broadcast';

interface BroadcastTabViewProps {
  connected: boolean;
  groups: WhatsAppGroupSummary[];
  groupsLoading?: boolean;
  onRefreshGroups?: () => void;
  authFetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
  onGoToPair: () => void;
}

type WizardStep = 1 | 2 | 3 | 4;

interface PendingBatch2Draft {
  title: string;
  message: string;
  directTemplates?: string[];
  groupTemplates?: string[];
  directRecipients: BroadcastRecipientItem[];
  groupRecipients: BroadcastRecipientItem[];
  suggestedIso: string;
}

const AI_TONES = ['Warm', 'Professional', 'Festive', 'Short'] as const;

function pauseReasonLabel(reason: BroadcastRecord['pauseReason']): string {
  switch (reason) {
    case 'disconnected':
      return 'Paused — WhatsApp disconnected';
    case 'yielded':
      return 'Paused for next scheduled broadcast';
    case 'missed_window':
      return 'Paused — WhatsApp was offline at start time';
    case 'server_restart':
      return 'Paused after system restart';
    case 'manual':
    default:
      return 'Paused';
  }
}

function parseBroadcastSubRoute(): { mode: 'list' | 'create' | 'edit'; editId: string | null } {
  try {
    const clean = window.location.pathname.replace(/\/+$/, '').toLowerCase();
    if (clean === '/broadcast/new' || clean === '/broadcasts/new' || clean === '/b/new') {
      return { mode: 'create', editId: null };
    }
    const editMatch = clean.match(/^\/(?:broadcast|broadcasts|b)\/edit\/([a-z0-9_-]{3,80})$/i);
    if (editMatch) {
      return { mode: 'edit', editId: editMatch[1] };
    }
  } catch {
    // Ignore window errors
  }
  return { mode: 'list', editId: null };
}

function pushBroadcastRoute(path: string, replace = false): void {
  try {
    if (window.location.pathname === path) return;
    if (replace) {
      window.history.replaceState({}, '', path);
    } else {
      window.history.pushState({}, '', path);
    }
  } catch {
    // Ignore history API errors
  }
}

function formatRelativeChatTime(ts?: number): string {
  if (!ts || !Number.isFinite(ts) || ts <= 0) return '';
  const diffMs = Date.now() - ts;
  if (diffMs < 60_000) return 'Just now';
  if (diffMs < 3_600_000) return `${Math.floor(diffMs / 60_000)}m ago`;
  if (diffMs < 86_400_000) return `${Math.floor(diffMs / 3_600_000)}h ago`;
  if (diffMs < 7 * 86_400_000) return `${Math.floor(diffMs / 86_400_000)}d ago`;
  try {
    return new Intl.DateTimeFormat('en-NG', {
      month: 'short',
      day: 'numeric',
    }).format(new Date(ts));
  } catch {
    return '';
  }
}

export const BroadcastTabView = memo(function BroadcastTabView({
  connected,
  groups,
  groupsLoading = false,
  onRefreshGroups,
  authFetch,
  onGoToPair,
}: BroadcastTabViewProps) {
  const [broadcasts, setBroadcasts] = useState<BroadcastRecord[]>([]);
  const [activeBroadcastId, setActiveBroadcastId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [expandedDetailsId, setExpandedDetailsId] = useState<string | null>(null);

  const serverOffsetRef = useRef(0);
  const [nowMs, setNowMs] = useState(() => Date.now());

  // Delete caution modal (kept compact since it's a confirmation prompt)
  const [deleteTarget, setDeleteTarget] = useState<BroadcastRecord | null>(null);
  const [deleting, setDeleting] = useState(false);

  // Pending Batch 2 overflow kept client-side until Batch 1 saves cleanly
  const [pendingBatch2, setPendingBatch2] = useState<PendingBatch2Draft | null>(null);
  const pendingSplitForWizardRef = useRef<PendingBatch2Draft | null>(null);

  // Full-page Broadcast Builder state (synced to /broadcast, /broadcast/new, /broadcast/edit/:id)
  const [builderOpen, setBuilderOpen] = useState(false);
  const [wizardStep, setWizardStep] = useState<WizardStep>(1);
  const [editingId, setEditingId] = useState<string | null>(null);
  const initialRouteHandledRef = useRef(false);

  // Chunked 1v1 chats state (loaded 25 at a time — never freezes)
  const [directList, setDirectList] = useState<BroadcastAudienceDirect[]>([]);
  const [directTotal, setDirectTotal] = useState(0);
  const [directHasMore, setDirectHasMore] = useState(false);
  const [directLoading, setDirectLoading] = useState(false);
  const [directLoadingMore, setDirectLoadingMore] = useState(false);
  const [directSyncing, setDirectSyncing] = useState(false);
  const [savedContactsCount, setSavedContactsCount] = useState(0);
  const [includeSavedContacts, setIncludeSavedContacts] = useState(false);
  const [directLastSyncedAt, setDirectLastSyncedAt] = useState<string | null>(null);
  const syncPollTimerRef = useRef<number | null>(null);
  const syncPollAttemptsRef = useRef(0);
  const [directError, setDirectError] = useState<string | null>(null);
  const [directSearch, setDirectSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [directFilter, setDirectFilter] = useState<'all' | 'selected'>('all');

  // 5-by-5 profile picture preview loader state
  const [avatarMap, setAvatarMap] = useState<Record<string, string | null>>({});
  const avatarMapRef = useRef<Record<string, string | null>>({});
  avatarMapRef.current = avatarMap;
  const avatarFetchingRef = useRef<Set<string>>(new Set());
  const [avatarLoadingKeys, setAvatarLoadingKeys] = useState<Set<string>>(() => new Set());
  const avatarQueueTimerRef = useRef<number | null>(null);

  // Groups search/filter (copies directly from existing Groups tab prop — instant!)
  const [groupSearch, setGroupSearch] = useState('');
  const [groupFilter, setGroupFilter] = useState<'all' | 'open' | 'selected'>('all');

  const [selectedDirectMap, setSelectedDirectMap] = useState<Map<string, BroadcastRecipientItem>>(
    () => new Map()
  );
  const [selectedGroupMap, setSelectedGroupMap] = useState<Map<string, BroadcastRecipientItem>>(
    () => new Map()
  );

  const [title, setTitle] = useState('');
  const [directTemplates, setDirectTemplates] = useState<string[]>(['', '']);
  const [groupTemplates, setGroupTemplates] = useState<string[]>(['', '']);
  const [scheduleMode, setScheduleMode] = useState<'schedule' | 'now'>('schedule');
  const [dateTimeInput, setDateTimeInput] = useState(() => isoToWatDateTimeInput(null));
  const [saving, setSaving] = useState(false);
  const [wizardError, setWizardError] = useState<string | null>(null);

  // AI template helper
  const [aiOpen, setAiOpen] = useState(false);
  const [aiPrompt, setAiPrompt] = useState('');
  const [aiTone, setAiTone] = useState<(typeof AI_TONES)[number]>('Warm');
  const [aiTarget, setAiTarget] = useState<'both' | 'direct' | 'group'>('both');
  const [aiGenerating, setAiGenerating] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);

  // Test send to self
  const [testSendingKey, setTestSendingKey] = useState<string | null>(null);
  const [testFeedback, setTestFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(
    null
  );

  const applyListResponse = useCallback((data: BroadcastListResponse) => {
    setBroadcasts(Array.isArray(data.broadcasts) ? data.broadcasts : []);
    setActiveBroadcastId(data.activeBroadcastId ?? null);
    if (typeof data.serverNowMs === 'number' && Number.isFinite(data.serverNowMs)) {
      serverOffsetRef.current = data.serverNowMs - Date.now();
      setNowMs(data.serverNowMs);
    }
  }, []);

  const fetchBroadcasts = useCallback(
    async (silent = false) => {
      if (silent) {
        setRefreshing(true);
      }
      try {
        const res = await authFetch('/api/broadcasts');
        const body = (await res.json().catch(() => ({}))) as Partial<BroadcastListResponse> & {
          error?: string;
        };
        if (!res.ok) {
          throw new Error(body.error || 'Could not load broadcasts.');
        }
        applyListResponse(body as BroadcastListResponse);
        setErrorMsg(null);
      } catch (err) {
        if (!silent) {
          setErrorMsg(err instanceof Error ? err.message : 'Could not load broadcasts.');
        }
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [authFetch, applyListResponse]
  );

  useEffect(() => {
    void fetchBroadcasts(false);
  }, [fetchBroadcasts]);

  // Debounce 1v1 chat search for crisp chunked queries
  useEffect(() => {
    const id = window.setTimeout(() => {
      setDebouncedSearch(directSearch.trim());
    }, 240);
    return () => window.clearTimeout(id);
  }, [directSearch]);

  useEffect(() => {
    return () => {
      if (syncPollTimerRef.current !== null) {
        window.clearTimeout(syncPollTimerRef.current);
      }
    };
  }, []);

  const fetchChatsPage = useCallback(
    async (opts: {
      offset: number;
      search: string;
      append: boolean;
      sync?: boolean;
      includeSaved?: boolean;
    }) => {
      if (syncPollTimerRef.current !== null) {
        window.clearTimeout(syncPollTimerRef.current);
        syncPollTimerRef.current = null;
      }
      if (opts.append) {
        setDirectLoadingMore(true);
      } else {
        setDirectLoading(true);
      }
      if (opts.sync) {
        setDirectSyncing(true);
        syncPollAttemptsRef.current = 0;
      }
      setDirectError(null);
      const useSaved = opts.includeSaved ?? includeSavedContacts;
      try {
        const qs = new URLSearchParams({
          offset: String(opts.offset),
          limit: String(BROADCAST_CHAT_PAGE_SIZE),
          ...(opts.search ? { search: opts.search } : {}),
          ...(opts.sync ? { sync: '1' } : {}),
          ...(useSaved ? { includeSaved: '1' } : {}),
        });
        const res = await authFetch(`/api/broadcasts/chats?${qs.toString()}`);
        const body = (await res.json().catch(() => ({}))) as Partial<BroadcastDirectChatsPage> & {
          error?: string;
        };
        if (!res.ok) {
          throw new Error(body.error || 'Could not load your 1v1 chats.');
        }
        const incoming = Array.isArray(body.directChats) ? body.directChats : [];
        setAvatarMap((prev) => {
          let changed = false;
          const next = { ...prev };
          for (const c of incoming) {
            const key = normalizeBroadcastKey(c.jid);
            if (key && c.avatarUrl !== undefined && !(key in next)) {
              next[key] = c.avatarUrl;
              changed = true;
            }
          }
          return changed ? next : prev;
        });

        setDirectList((prev) => {
          if (!opts.append) return incoming;
          const seen = new Set(prev.map((p) => normalizeBroadcastKey(p.jid)));
          const merged = [...prev];
          for (const c of incoming) {
            const k = normalizeBroadcastKey(c.jid);
            if (k && !seen.has(k)) {
              seen.add(k);
              merged.push(c);
            }
          }
          return merged;
        });
        const total = Number(body.total ?? incoming.length) || 0;
        const serverSyncing = Boolean(body.syncing);
        setDirectTotal(total);
        setDirectHasMore(Boolean(body.hasMore));
        setDirectSyncing(serverSyncing);
        setSavedContactsCount(Number(body.savedContactsCount ?? 0) || 0);
        setDirectLastSyncedAt(body.lastSyncedAt ?? null);

        // If server kicked off an automatic WhatsApp App-State sync, poll gently until it finishes
        if (serverSyncing && !opts.append && syncPollAttemptsRef.current < 6) {
          syncPollAttemptsRef.current += 1;
          syncPollTimerRef.current = window.setTimeout(() => {
            void fetchChatsPage({
              offset: 0,
              search: opts.search,
              append: false,
              includeSaved: useSaved,
            });
          }, 2500);
        } else if (!serverSyncing) {
          syncPollAttemptsRef.current = 0;
        }
      } catch (err) {
        setDirectError(
          err instanceof Error ? err.message : 'Could not load your 1v1 chats.'
        );
        setDirectSyncing(false);
      } finally {
        setDirectLoading(false);
        setDirectLoadingMore(false);
      }
    },
    [authFetch, includeSavedContacts]
  );

  // Fetch initial/search chunk when full-page builder opens on Step 1
  useEffect(() => {
    if (!builderOpen || wizardStep !== 1) return;
    void fetchChatsPage({ offset: 0, search: debouncedSearch, append: false });
  }, [builderOpen, wizardStep, debouncedSearch, fetchChatsPage]);

  // Smooth 5-by-5 background profile picture loader for visible 1v1 chats
  useEffect(() => {
    if (!builderOpen || wizardStep !== 1 || !connected) return;
    const missing = directList
      .map((c) => c.jid)
      .filter((jid) => {
        const key = normalizeBroadcastKey(jid);
        return key && !(key in avatarMapRef.current) && !avatarFetchingRef.current.has(key);
      });

    if (missing.length === 0) return;

    const batch = missing.slice(0, BROADCAST_AVATAR_BATCH_SIZE);
    const batchKeys = batch.map((j) => normalizeBroadcastKey(j));
    for (const k of batchKeys) avatarFetchingRef.current.add(k);
    setAvatarLoadingKeys((prev) => {
      const next = new Set(prev);
      for (const k of batchKeys) next.add(k);
      return next;
    });

    let cancelled = false;
    avatarQueueTimerRef.current = window.setTimeout(async () => {
      try {
        const res = await authFetch('/api/broadcasts/avatars', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ jids: batch }),
        });
        const body = (await res.json().catch(() => ({}))) as Partial<BroadcastAvatarsResponse>;
        if (!cancelled && res.ok && body.avatars && typeof body.avatars === 'object') {
          setAvatarMap((prev) => {
            const next = { ...prev };
            for (const jid of batch) {
              const key = normalizeBroadcastKey(jid);
              const val = body.avatars![jid];
              next[key] = typeof val === 'string' && val.trim() ? val.trim() : null;
            }
            return next;
          });
        } else if (!cancelled) {
          // Mark batch as null to prevent infinite retries on transient error
          setAvatarMap((prev) => {
            const next = { ...prev };
            for (const k of batchKeys) {
              if (!(k in next)) next[k] = null;
            }
            return next;
          });
        }
      } catch {
        if (!cancelled) {
          setAvatarMap((prev) => {
            const next = { ...prev };
            for (const k of batchKeys) {
              if (!(k in next)) next[k] = null;
            }
            return next;
          });
        }
      } finally {
        for (const k of batchKeys) avatarFetchingRef.current.delete(k);
        if (!cancelled) {
          setAvatarLoadingKeys((prev) => {
            const next = new Set(prev);
            for (const k of batchKeys) next.delete(k);
            return next;
          });
        }
      }
    }, 320);

    return () => {
      cancelled = true;
      if (avatarQueueTimerRef.current !== null) {
        window.clearTimeout(avatarQueueTimerRef.current);
        avatarQueueTimerRef.current = null;
      }
    };
  }, [authFetch, avatarMap, builderOpen, connected, directList, wizardStep]);

  // Poll live progress quickly when active or preparing, gently when scheduled items exist
  const hasActiveRun = useMemo(
    () => broadcasts.some((b) => b.status === 'sending' || b.status === 'preparing'),
    [broadcasts]
  );
  const hasTimedItems = useMemo(
    () =>
      broadcasts.some(
        (b) =>
          b.status === 'scheduled' ||
          b.status === 'preparing' ||
          b.status === 'sending' ||
          (b.status === 'paused' && Boolean(b.offlineSinceAt))
      ),
    [broadcasts]
  );

  useEffect(() => {
    if (!hasActiveRun && !hasTimedItems) return;
    const intervalMs = hasActiveRun ? 2_500 : 10_000;
    const id = window.setInterval(() => {
      if (document.hidden) return;
      void fetchBroadcasts(true);
    }, intervalMs);
    return () => window.clearInterval(id);
  }, [hasActiveRun, hasTimedItems, fetchBroadcasts]);

  const needsSecondTick =
    hasTimedItems || Boolean(builderOpen && editingId) || Boolean(deleteTarget);

  useEffect(() => {
    if (!needsSecondTick) return;
    const id = window.setInterval(() => {
      if (document.hidden) return;
      setNowMs(Date.now() + serverOffsetRef.current);
    }, 1_000);
    return () => window.clearInterval(id);
  }, [needsSecondTick]);

  // Enforce T-10s guard inside Edit mode — NEVER auto-save; discard draft and return to /broadcast
  useEffect(() => {
    if (!builderOpen || !editingId) return;
    const target = broadcasts.find((b) => b.id === editingId);
    if (!target) return;
    if (isBroadcastLockedForEdit(target, nowMs)) {
      pendingSplitForWizardRef.current = null;
      setBuilderOpen(false);
      setEditingId(null);
      setWizardError(null);
      pushBroadcastRoute('/broadcast', true);
      setNoticeMsg(
        `"${target.title}" reached the 10-second pre-send window. Unsaved changes were discarded and the last saved version was kept.`
      );
    }
  }, [builderOpen, editingId, broadcasts, nowMs]);

  // Auto-close Delete caution popup if a scheduled broadcast enters T-10s lock while open
  useEffect(() => {
    if (!deleteTarget) return;
    const latest = broadcasts.find((b) => b.id === deleteTarget.id);
    if (!latest) {
      setDeleteTarget(null);
      return;
    }
    if (
      latest.status === 'preparing' ||
      latest.status === 'sending' ||
      (latest.status === 'scheduled' &&
        latest.scheduledAt &&
        Date.parse(latest.scheduledAt) - nowMs <= BROADCAST_LOCK_BEFORE_MS)
    ) {
      setDeleteTarget(null);
      setNoticeMsg(
        `"${latest.title}" has entered pre-send preparation. You can pause it once sending begins if you want to remove it.`
      );
    }
  }, [deleteTarget, broadcasts, nowMs]);

  const openCreateBuilder = useCallback(
    (
      prefill?:
        | PendingBatch2Draft
        | {
            title?: string;
            message?: string;
            direct?: BroadcastRecipientItem[];
            groups?: BroadcastRecipientItem[];
          }
    ) => {
      pendingSplitForWizardRef.current = null;
      setEditingId(null);
      setWizardStep(1);
      setWizardError(null);
      setTestFeedback(null);
      setAiError(null);
      setAiOpen(false);
      setAiPrompt('');
      setDirectSearch('');
      setDebouncedSearch('');
      setGroupSearch('');
      setDirectFilter('all');
      setGroupFilter('all');
      setScheduleMode('schedule');

      const nextDirect = new Map<string, BroadcastRecipientItem>();
      const nextGroup = new Map<string, BroadcastRecipientItem>();

      if (prefill) {
        setTitle(prefill.title || '');
        const dArr = 'directRecipients' in prefill ? prefill.directRecipients : prefill.direct || [];
        const gArr = 'groupRecipients' in prefill ? prefill.groupRecipients : prefill.groups || [];
        const preDirectTpls =
          'directTemplates' in prefill ? sanitizeBroadcastTemplates(prefill.directTemplates) : [];
        const preGroupTpls =
          'groupTemplates' in prefill ? sanitizeBroadcastTemplates(prefill.groupTemplates) : [];
        const fallbackMsg = prefill.message || '';
        setDirectTemplates(
          preDirectTpls.length >= 2
            ? preDirectTpls
            : preDirectTpls.length === 1
            ? [preDirectTpls[0], '']
            : [fallbackMsg, '']
        );
        setGroupTemplates(
          preGroupTpls.length >= 2
            ? preGroupTpls
            : preGroupTpls.length === 1
            ? [preGroupTpls[0], '']
            : [fallbackMsg, '']
        );
        for (const d of dArr) {
          const k = normalizeBroadcastKey(d.jid);
          if (k) nextDirect.set(k, d);
        }
        for (const g of gArr) {
          const k = normalizeBroadcastKey(g.jid);
          if (k) nextGroup.set(k, g);
        }
        const suggested =
          'suggestedIso' in prefill
            ? prefill.suggestedIso
            : findNextAvailableBroadcastSlot({
                afterMs: nowMs + 5 * 60_000,
                existing: broadcasts,
                nowMs,
              });
        setDateTimeInput(isoToWatDateTimeInput(suggested));
      } else {
        setTitle('');
        setDirectTemplates(['', '']);
        setGroupTemplates(['', '']);
        const suggested = findNextAvailableBroadcastSlot({
          afterMs: nowMs + 5 * 60_000,
          existing: broadcasts,
          nowMs,
        });
        setDateTimeInput(isoToWatDateTimeInput(suggested));
      }

      setSelectedDirectMap(nextDirect);
      setSelectedGroupMap(nextGroup);
      setBuilderOpen(true);
      pushBroadcastRoute('/broadcast/new');
      try {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      } catch {
        // Ignore scroll errors
      }
    },
    [broadcasts, nowMs]
  );

  const openEditBuilder = useCallback(
    (record: BroadcastRecord, options?: { step?: WizardStep; overrideIso?: string }) => {
      if (isBroadcastLockedForEdit(record, Date.now() + serverOffsetRef.current)) {
        setNoticeMsg('This broadcast is locked and preparing to send.');
        return;
      }
      pendingSplitForWizardRef.current = null;
      setEditingId(record.id);
      setWizardStep(options?.step ?? 1);
      setWizardError(null);
      setTestFeedback(null);
      setAiError(null);
      setAiOpen(false);
      setAiPrompt('');
      setDirectSearch('');
      setDebouncedSearch('');
      setGroupSearch('');
      setDirectFilter('all');
      setGroupFilter('all');
      setScheduleMode('schedule');
      setTitle(record.title);
      const savedDirectTpls = getEffectiveTemplates(record, 'direct');
      const savedGroupTpls = getEffectiveTemplates(record, 'group');
      setDirectTemplates(
        savedDirectTpls.length >= 2
          ? savedDirectTpls
          : [savedDirectTpls[0] || '', '']
      );
      setGroupTemplates(
        savedGroupTpls.length >= 2
          ? savedGroupTpls
          : [savedGroupTpls[0] || '', '']
      );

      const nextDirect = new Map<string, BroadcastRecipientItem>();
      for (const d of record.directRecipients) {
        const k = normalizeBroadcastKey(d.jid);
        if (k) nextDirect.set(k, d);
      }
      const nextGroup = new Map<string, BroadcastRecipientItem>();
      for (const g of record.groupRecipients) {
        const k = normalizeBroadcastKey(g.jid);
        if (k) nextGroup.set(k, g);
      }
      setSelectedDirectMap(nextDirect);
      setSelectedGroupMap(nextGroup);

      const fallbackIso =
        options?.overrideIso ||
        (record.status === 'paused'
          ? findNextAvailableBroadcastSlot({
              afterMs: nowMs + 5 * 60_000,
              existing: broadcasts,
              excludeId: record.id,
              nowMs,
            })
          : record.scheduledAt);
      setDateTimeInput(isoToWatDateTimeInput(fallbackIso));
      setBuilderOpen(true);
      pushBroadcastRoute(`/broadcast/edit/${encodeURIComponent(record.id)}`);
      try {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      } catch {
        // Ignore scroll errors
      }
    },
    [broadcasts, nowMs]
  );

  const closeBuilder = useCallback((replaceUrl = false) => {
    pendingSplitForWizardRef.current = null;
    setBuilderOpen(false);
    setEditingId(null);
    setWizardError(null);
    pushBroadcastRoute('/broadcast', replaceUrl);
  }, []);

  // Support direct page reload on /broadcast/new or /broadcast/edit/:id
  useEffect(() => {
    if (loading || initialRouteHandledRef.current) return;
    initialRouteHandledRef.current = true;
    const sub = parseBroadcastSubRoute();
    if (sub.mode === 'create') {
      openCreateBuilder();
    } else if (sub.mode === 'edit' && sub.editId) {
      const target = broadcasts.find((b) => b.id === sub.editId);
      if (target && !isBroadcastLockedForEdit(target, nowMs)) {
        openEditBuilder(target);
      } else {
        pushBroadcastRoute('/broadcast', true);
      }
    }
  }, [broadcasts, loading, nowMs, openCreateBuilder, openEditBuilder]);

  // Keep browser Back/Forward synced cleanly
  useEffect(() => {
    const onPopState = () => {
      const sub = parseBroadcastSubRoute();
      if (sub.mode === 'list') {
        pendingSplitForWizardRef.current = null;
        setBuilderOpen(false);
        setEditingId(null);
        setWizardError(null);
      } else if (sub.mode === 'create') {
        setEditingId(null);
        setBuilderOpen(true);
      } else if (sub.mode === 'edit' && sub.editId) {
        const target = broadcasts.find((b) => b.id === sub.editId);
        if (target) {
          openEditBuilder(target);
        }
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [broadcasts, openEditBuilder]);

  // Copy Groups straight from the existing Groups tab prop (zero extra fetch!)
  const copiedGroups = useMemo<BroadcastAudienceGroup[]>(() => {
    const map = new Map<string, BroadcastAudienceGroup>();
    for (const g of groups) {
      if (!g?.jid || !g.jid.endsWith('@g.us')) continue;
      const k = normalizeBroadcastKey(g.jid);
      if (!k) continue;
      map.set(k, {
        jid: g.jid,
        subject: g.subject || g.jid,
        participantCount: g.participantCount || 0,
        isAdmin: Boolean(g.isAdmin),
        announce: Boolean(g.announce),
        pictureUrl: g.pictureUrl ?? null,
      });
    }
    // Preserve any previously selected groups when editing even if not in live snapshot
    for (const [k, saved] of selectedGroupMap.entries()) {
      if (!map.has(k)) {
        map.set(k, {
          jid: saved.jid,
          subject: saved.name || saved.jid,
          participantCount: 0,
          isAdmin: true,
          announce: false,
          pictureUrl: null,
        });
      }
    }
    return Array.from(map.values()).sort((a, b) => a.subject.localeCompare(b.subject));
  }, [groups, selectedGroupMap]);

  // Combine loaded chunked chats with any already-selected chats when viewing "Selected" filter
  const visibleDirectContacts = useMemo(() => {
    if (directFilter === 'selected') {
      const q = directSearch.trim().toLowerCase();
      const loadedByKey = new Map<string, BroadcastAudienceDirect>();
      for (const c of directList) loadedByKey.set(normalizeBroadcastKey(c.jid), c);
      return Array.from(selectedDirectMap.values())
        .map((saved): BroadcastAudienceDirect => {
          const found = loadedByKey.get(normalizeBroadcastKey(saved.jid));
          return (
            found ?? {
              jid: saved.jid,
              name: saved.name || saved.jid,
              phone: saved.subtitle || '',
              hasChatted: true,
            }
          );
        })
        .filter((c) => {
          if (!q) return true;
          return (
            c.name.toLowerCase().includes(q) ||
            c.phone.toLowerCase().includes(q) ||
            c.jid.toLowerCase().includes(q)
          );
        });
    }
    return directList;
  }, [directFilter, directList, directSearch, selectedDirectMap]);

  const filteredGroups = useMemo(() => {
    const q = groupSearch.trim().toLowerCase();
    return copiedGroups.filter((g) => {
      const key = normalizeBroadcastKey(g.jid);
      if (groupFilter === 'open' && g.announce && !g.isAdmin) return false;
      if (groupFilter === 'selected' && !selectedGroupMap.has(key)) return false;
      if (!q) return true;
      return g.subject.toLowerCase().includes(q) || g.jid.toLowerCase().includes(q);
    });
  }, [copiedGroups, groupSearch, groupFilter, selectedGroupMap]);

  const directSelectedCount = selectedDirectMap.size;
  const groupSelectedCount = selectedGroupMap.size;
  const totalSelected = directSelectedCount + groupSelectedCount;
  const isOverCap = totalSelected > BROADCAST_MAX_RECIPIENTS;
  const estDurationMs = estimateBroadcastDurationMs(
    Math.min(totalSelected, BROADCAST_MAX_RECIPIENTS)
  );

  const toggleDirect = useCallback((contact: BroadcastAudienceDirect) => {
    const key = normalizeBroadcastKey(contact.jid);
    if (!key) return;
    setSelectedDirectMap((prev) => {
      const next = new Map(prev);
      if (next.has(key)) {
        next.delete(key);
      } else {
        next.set(key, {
          jid: contact.jid,
          kind: 'direct',
          name: contact.name || contact.phone || contact.jid,
          ...(contact.phone ? { subtitle: contact.phone } : {}),
        });
      }
      return next;
    });
  }, []);

  const toggleGroup = useCallback((group: BroadcastAudienceGroup) => {
    const key = normalizeBroadcastKey(group.jid);
    if (!key) return;
    setSelectedGroupMap((prev) => {
      const next = new Map(prev);
      if (next.has(key)) {
        next.delete(key);
      } else {
        next.set(key, {
          jid: group.jid,
          kind: 'group',
          name: group.subject || group.jid,
          subtitle: `${group.participantCount} members`,
        });
      }
      return next;
    });
  }, []);

  const handleSelectAllVisibleDirect = useCallback(() => {
    setSelectedDirectMap((prev) => {
      const next = new Map(prev);
      for (const c of visibleDirectContacts) {
        const key = normalizeBroadcastKey(c.jid);
        if (!key) continue;
        next.set(key, {
          jid: c.jid,
          kind: 'direct',
          name: c.name || c.phone || c.jid,
          ...(c.phone ? { subtitle: c.phone } : {}),
        });
      }
      return next;
    });
  }, [visibleDirectContacts]);

  const handleClearDirect = useCallback(() => {
    setSelectedDirectMap((prev) => {
      if (directSearch.trim() || directFilter !== 'all') {
        const next = new Map(prev);
        for (const c of visibleDirectContacts) {
          next.delete(normalizeBroadcastKey(c.jid));
        }
        return next;
      }
      return new Map();
    });
  }, [directSearch, directFilter, visibleDirectContacts]);

  const handleSelectAllGroups = useCallback(() => {
    setSelectedGroupMap((prev) => {
      const next = new Map(prev);
      for (const g of filteredGroups) {
        const key = normalizeBroadcastKey(g.jid);
        if (!key) continue;
        next.set(key, {
          jid: g.jid,
          kind: 'group',
          name: g.subject || g.jid,
          subtitle: `${g.participantCount} members`,
        });
      }
      return next;
    });
  }, [filteredGroups]);

  const handleClearGroups = useCallback(() => {
    setSelectedGroupMap((prev) => {
      if (groupSearch.trim() || groupFilter !== 'all') {
        const next = new Map(prev);
        for (const g of filteredGroups) {
          next.delete(normalizeBroadcastKey(g.jid));
        }
        return next;
      }
      return new Map();
    });
  }, [groupSearch, groupFilter, filteredGroups]);

  const handleSplitOverflow = useCallback(() => {
    const split = splitBroadcastRecipients({
      direct: Array.from(selectedDirectMap.values()),
      groups: Array.from(selectedGroupMap.values()),
      maxPerBatch: BROADCAST_MAX_RECIPIENTS,
    });

    const nextDirect = new Map<string, BroadcastRecipientItem>();
    for (const d of split.batch1Direct) nextDirect.set(normalizeBroadcastKey(d.jid), d);
    const nextGroup = new Map<string, BroadcastRecipientItem>();
    for (const g of split.batch1Groups) nextGroup.set(normalizeBroadcastKey(g.jid), g);

    setSelectedDirectMap(nextDirect);
    setSelectedGroupMap(nextGroup);

    const overflowCount = split.batch2Direct.length + split.batch2Groups.length;
    if (overflowCount > 0) {
      const baseMs = Date.parse(watDateTimeInputToIso(dateTimeInput) || '') || nowMs + 5 * 60_000;
      const suggestedIso = findNextAvailableBroadcastSlot({
        afterMs: baseMs + 30 * 60_000,
        existing: broadcasts,
        nowMs,
      });
      const cleanDirectTpls = sanitizeBroadcastTemplates(directTemplates);
      const cleanGroupTpls = sanitizeBroadcastTemplates(groupTemplates);
      pendingSplitForWizardRef.current = {
        title: title.trim() ? `${title.trim().slice(0, 68)} (Batch 2)` : 'Broadcast (Batch 2)',
        message: cleanDirectTpls[0] || cleanGroupTpls[0] || '',
        directTemplates: cleanDirectTpls,
        groupTemplates: cleanGroupTpls,
        directRecipients: split.batch2Direct,
        groupRecipients: split.batch2Groups,
        suggestedIso,
      };
      setWizardError(null);
      setNoticeMsg(
        `Moved ${overflowCount} extra recipients to a Batch 2 draft. Finish saving this batch to schedule Batch 2.`
      );
    }
  }, [broadcasts, dateTimeInput, directTemplates, groupTemplates, nowMs, selectedDirectMap, selectedGroupMap, title]);

  // Keep AI target default aligned with whichever audiences the user selected
  useEffect(() => {
    if (directSelectedCount > 0 && groupSelectedCount > 0) {
      setAiTarget('both');
    } else if (groupSelectedCount > 0) {
      setAiTarget('group');
    } else {
      setAiTarget('direct');
    }
  }, [directSelectedCount, groupSelectedCount]);

  const handleGenerateAi = useCallback(
    async (overrideTarget?: 'both' | 'direct' | 'group') => {
      const cleanPrompt = aiPrompt.trim();
      if (!cleanPrompt) {
        setAiError('Describe what you want to say first.');
        setAiOpen(true);
        return;
      }
      const chosenTarget = overrideTarget ?? aiTarget;
      setAiGenerating(true);
      setAiError(null);
      try {
        const res = await authFetch('/api/broadcasts/generate-template', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            prompt: cleanPrompt,
            tone: aiTone,
            target: chosenTarget,
            variantCount: 2,
            directCount: directSelectedCount,
            groupCount: groupSelectedCount,
          }),
        });
        const body = (await res.json().catch(() => ({}))) as {
          directTemplates?: string[];
          groupTemplates?: string[];
          message?: string;
          error?: string;
        };
        if (!res.ok) {
          throw new Error(body.error || 'Could not generate messages right now.');
        }
        const nextDirect = sanitizeBroadcastTemplates(body.directTemplates);
        const nextGroup = sanitizeBroadcastTemplates(body.groupTemplates);
        if (nextDirect.length === 0 && nextGroup.length === 0 && !body.message) {
          throw new Error('Could not generate messages right now.');
        }
        if (chosenTarget === 'direct' || chosenTarget === 'both') {
          const filled = nextDirect.length > 0 ? nextDirect : body.message ? [body.message] : [];
          if (filled.length > 0) {
            setDirectTemplates(filled.length >= 2 ? filled : [filled[0], '']);
          }
        }
        if (chosenTarget === 'group' || chosenTarget === 'both') {
          const filled = nextGroup.length > 0 ? nextGroup : body.message ? [body.message] : [];
          if (filled.length > 0) {
            setGroupTemplates(filled.length >= 2 ? filled : [filled[0], '']);
          }
        }
        setTestFeedback(null);
      } catch (err) {
        setAiError(err instanceof Error ? err.message : 'Could not generate messages right now.');
      } finally {
        setAiGenerating(false);
      }
    },
    [aiPrompt, aiTarget, aiTone, authFetch, directSelectedCount, groupSelectedCount]
  );

  const handleSendTest = useCallback(
    async (rawText: string, testKey: string) => {
      if (!rawText.trim()) {
        setTestFeedback({ kind: 'err', text: 'Write a message first before sending a test.' });
        return;
      }
      setTestSendingKey(testKey);
      setTestFeedback(null);
      try {
        const res = await authFetch('/api/broadcasts/test-send', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ message: rawText }),
        });
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        if (!res.ok) {
          throw new Error(body.error || 'Could not send test message.');
        }
        setTestFeedback({ kind: 'ok', text: 'Test message sent to your WhatsApp.' });
      } catch (err) {
        setTestFeedback({
          kind: 'err',
          text: err instanceof Error ? err.message : 'Could not send test message.',
        });
      } finally {
        setTestSendingKey(null);
      }
    },
    [authFetch]
  );

  const scheduleIso = useMemo(() => watDateTimeInputToIso(dateTimeInput), [dateTimeInput]);

  const scheduleValidation = useMemo(() => {
    if (scheduleMode === 'now') {
      return canSendBroadcastNow({
        existing: broadcasts,
        excludeId: editingId,
        estimatedDurationMs: estimateBroadcastDurationMs(totalSelected),
        nowMs,
      });
    }
    return validateBroadcastScheduleTime({
      scheduledAtIso: scheduleIso,
      existing: broadcasts,
      excludeId: editingId,
      nowMs,
    });
  }, [scheduleMode, scheduleIso, broadcasts, editingId, totalSelected, nowMs]);

  const handleUseNextOpenSlot = useCallback(() => {
    const baseMs = scheduleIso ? Date.parse(scheduleIso) : nowMs + 5 * 60_000;
    const nextIso = findNextAvailableBroadcastSlot({
      afterMs: Math.max(baseMs, nowMs + 2 * 60_000),
      existing: broadcasts,
      excludeId: editingId,
      nowMs,
    });
    setDateTimeInput(isoToWatDateTimeInput(nextIso));
    setWizardError(null);
  }, [broadcasts, editingId, nowMs, scheduleIso]);

  const handleSaveBroadcast = useCallback(async () => {
    setWizardError(null);
    if (totalSelected === 0) {
      setWizardError('Select at least 1 chat or group.');
      return;
    }
    if (isOverCap) {
      setWizardError(`Keep total recipients at ${BROADCAST_MAX_RECIPIENTS} or fewer per batch.`);
      return;
    }
    const cleanDirectTpls = sanitizeBroadcastTemplates(directTemplates);
    const cleanGroupTpls = sanitizeBroadcastTemplates(groupTemplates);
    if (directSelectedCount > 0 && cleanDirectTpls.length === 0) {
      setWizardError('Write or generate at least 1 message for your 1-on-1 chats.');
      return;
    }
    if (groupSelectedCount > 0 && cleanGroupTpls.length === 0) {
      setWizardError('Write or generate at least 1 message for your groups.');
      return;
    }
    const primaryMessage = cleanDirectTpls[0] || cleanGroupTpls[0] || '';
    if (!primaryMessage) {
      setWizardError('Write or generate a message first.');
      return;
    }
    if (!title.trim()) {
      setWizardError('Enter a short title for this broadcast.');
      return;
    }
    if (!scheduleValidation.ok) {
      setWizardError(scheduleValidation.error);
      return;
    }

    setSaving(true);
    try {
      const payload = {
        title: title.trim(),
        message: primaryMessage,
        directTemplates: cleanDirectTpls,
        groupTemplates: cleanGroupTpls,
        directRecipients: Array.from(selectedDirectMap.values()),
        groupRecipients: Array.from(selectedGroupMap.values()),
        ...(scheduleMode === 'now' ? { sendNow: true } : { scheduledAt: scheduleIso }),
      };

      const url = editingId ? `/api/broadcasts/${editingId}` : '/api/broadcasts';
      const method = editingId ? 'PUT' : 'POST';
      const res = await authFetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const body = (await res.json().catch(() => ({}))) as Partial<BroadcastListResponse> & {
        error?: string;
        code?: string;
      };
      if (!res.ok) {
        if (body.code === 'LOCKED_FOR_SEND') {
          pendingSplitForWizardRef.current = null;
          setBuilderOpen(false);
          setEditingId(null);
          pushBroadcastRoute('/broadcast', true);
          setNoticeMsg(
            body.error ||
              'This broadcast entered pre-send preparation. Unsaved edits were discarded and the last saved version was kept.'
          );
          void fetchBroadcasts(true);
          return;
        }
        throw new Error(body.error || 'Could not save broadcast.');
      }

      applyListResponse(body as BroadcastListResponse);

      const splitDraft = pendingSplitForWizardRef.current;
      pendingSplitForWizardRef.current = null;
      if (splitDraft) {
        const nextSuggested = findNextAvailableBroadcastSlot({
          afterMs: (scheduleIso ? Date.parse(scheduleIso) : nowMs) + 30 * 60_000,
          existing: (body.broadcasts ?? []) as BroadcastRecord[],
          nowMs,
        });
        const cleanDirectTpls = sanitizeBroadcastTemplates(directTemplates);
        const cleanGroupTpls = sanitizeBroadcastTemplates(groupTemplates);
        setPendingBatch2({
          ...splitDraft,
          title: title.trim() ? `${title.trim().slice(0, 68)} (Batch 2)` : splitDraft.title,
          message: cleanDirectTpls[0] || cleanGroupTpls[0] || splitDraft.message,
          directTemplates: cleanDirectTpls,
          groupTemplates: cleanGroupTpls,
          suggestedIso: nextSuggested,
        });
        setNoticeMsg(
          `Saved "${title.trim()}". Your Batch 2 draft (${
            splitDraft.directRecipients.length + splitDraft.groupRecipients.length
          } recipients) is ready above.`
        );
      } else {
        setNoticeMsg(
          scheduleMode === 'now'
            ? `"${title.trim()}" is starting now.`
            : editingId
            ? `Updated "${title.trim()}".`
            : `Scheduled "${title.trim()}".`
        );
      }

      setBuilderOpen(false);
      setEditingId(null);
      pushBroadcastRoute('/broadcast', true);
    } catch (err) {
      setWizardError(err instanceof Error ? err.message : 'Could not save broadcast.');
    } finally {
      setSaving(false);
    }
  }, [
    applyListResponse,
    authFetch,
    directSelectedCount,
    directTemplates,
    editingId,
    fetchBroadcasts,
    groupSelectedCount,
    groupTemplates,
    isOverCap,
    nowMs,
    scheduleIso,
    scheduleMode,
    scheduleValidation,
    selectedDirectMap,
    selectedGroupMap,
    title,
    totalSelected,
  ]);

  const handleAction = useCallback(
    async (id: string, action: 'send-now' | 'pause' | 'resume') => {
      setBusyId(id);
      setErrorMsg(null);
      try {
        const res = await authFetch(`/api/broadcasts/${id}/${action}`, { method: 'POST' });
        const body = (await res.json().catch(() => ({}))) as Partial<BroadcastListResponse> & {
          error?: string;
        };
        if (!res.ok) {
          throw new Error(body.error || 'Action failed.');
        }
        applyListResponse(body as BroadcastListResponse);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Action failed.');
      } finally {
        setBusyId(null);
      }
    },
    [applyListResponse, authFetch]
  );

  const handleConfirmDelete = useCallback(async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    setErrorMsg(null);
    try {
      const res = await authFetch(`/api/broadcasts/${deleteTarget.id}`, { method: 'DELETE' });
      const body = (await res.json().catch(() => ({}))) as Partial<BroadcastListResponse> & {
        error?: string;
      };
      if (!res.ok) {
        throw new Error(body.error || 'Could not delete broadcast.');
      }
      applyListResponse(body as BroadcastListResponse);
      setNoticeMsg(`Deleted "${deleteTarget.title}".`);
      setDeleteTarget(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not delete broadcast.');
    } finally {
      setDeleting(false);
    }
  }, [applyListResponse, authFetch, deleteTarget]);

  const sampleDirectName = useMemo(() => {
    const first = selectedDirectMap.values().next().value as BroadcastRecipientItem | undefined;
    return first?.name || 'David';
  }, [selectedDirectMap]);

  const sampleGroupName = useMemo(() => {
    const first = selectedGroupMap.values().next().value as BroadcastRecipientItem | undefined;
    return first?.name || 'Community Updates';
  }, [selectedGroupMap]);

  const cleanDirectTplsCount = useMemo(
    () => sanitizeBroadcastTemplates(directTemplates).length,
    [directTemplates]
  );
  const cleanGroupTplsCount = useMemo(
    () => sanitizeBroadcastTemplates(groupTemplates).length,
    [groupTemplates]
  );
  const messagesReady =
    (directSelectedCount === 0 || cleanDirectTplsCount > 0) &&
    (groupSelectedCount === 0 || cleanGroupTplsCount > 0) &&
    (cleanDirectTplsCount > 0 || cleanGroupTplsCount > 0);

  const canGoNextFromStep1 = !isOverCap;
  const canGoNextFromStep2 = totalSelected > 0 && !isOverCap;
  const canGoNextFromStep3 = messagesReady;
  const loadedSyncPct =
    directTotal > 0 ? Math.min(100, Math.round((directList.length / directTotal) * 100)) : 0;

  // =========================================================================
  // FULL-PAGE BROADCAST BUILDER (/broadcast/new & /broadcast/edit/:id)
  // =========================================================================
  if (builderOpen) {
    return (
      <div className="space-y-4 pb-8">
        {/* Top page header */}
        <div className="rounded-2xl border border-zinc-800/85 bg-[#101018] p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => closeBuilder(false)}
                className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-zinc-800 bg-[#161622] text-zinc-300 transition hover:border-zinc-700 hover:text-white"
                aria-label="Back to broadcasts"
              >
                <ArrowLeft className="h-4 w-4" />
              </button>
              <div>
                <h2 className="text-lg font-semibold tracking-tight text-zinc-100">
                  {editingId ? 'Edit Broadcast' : 'New Broadcast'}
                </h2>
                <p className="text-xs text-zinc-400">
                  Step {wizardStep} of 4 ·{' '}
                  {wizardStep === 1
                    ? 'Pick your 1-on-1 chats'
                    : wizardStep === 2
                    ? 'Pick your groups'
                    : wizardStep === 3
                    ? 'Write or generate your message'
                    : 'Set title & schedule time'}
                </p>
              </div>
            </div>

            <div
              className={`rounded-xl border px-3 py-1.5 text-xs ${
                isOverCap
                  ? 'border-rose-500/40 bg-rose-500/10 text-rose-200'
                  : 'border-zinc-800 bg-[#14141F] text-zinc-300'
              }`}
            >
              <strong className={isOverCap ? 'text-rose-100' : 'text-zinc-100'}>
                {totalSelected}
              </strong>{' '}
              / {BROADCAST_MAX_RECIPIENTS} selected ·{' '}
              <span className="text-zinc-400">{formatBroadcastDurationLabel(estDurationMs)}</span>
            </div>
          </div>

          {/* Spacious 4-step bar */}
          <div className="mt-4 grid grid-cols-2 gap-1.5 sm:grid-cols-4">
            {(
              [
                { n: 1, label: '1v1 Chats', sub: `${directSelectedCount} picked` },
                { n: 2, label: 'Groups', sub: `${groupSelectedCount} picked` },
                { n: 3, label: 'Message', sub: messagesReady ? 'Ready' : 'Write or AI' },
                { n: 4, label: 'Schedule', sub: scheduleMode === 'now' ? 'Send Now' : 'Set time' },
              ] as const
            ).map((s) => (
              <button
                key={s.n}
                type="button"
                disabled={s.n > wizardStep && isOverCap}
                onClick={() => {
                  if (s.n <= wizardStep || (s.n === 2 && canGoNextFromStep1)) {
                    setWizardError(null);
                    setWizardStep(s.n);
                  }
                }}
                className={`flex items-center gap-2.5 rounded-xl border px-3 py-2.5 text-left transition ${
                  wizardStep === s.n
                    ? 'border-violet-500/60 bg-violet-500/15 text-violet-100'
                    : wizardStep > s.n
                    ? 'border-zinc-800 bg-[#141420] text-emerald-200 hover:border-zinc-700'
                    : 'border-zinc-800/75 bg-[#0C0C13] text-zinc-500'
                }`}
              >
                <span
                  className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-lg text-[11px] font-semibold ${
                    wizardStep === s.n
                      ? 'bg-violet-600 text-white'
                      : wizardStep > s.n
                      ? 'bg-emerald-500/20 text-emerald-300'
                      : 'bg-zinc-800 text-zinc-400'
                  }`}
                >
                  {wizardStep > s.n ? <Check className="h-3.5 w-3.5" /> : s.n}
                </span>
                <div className="min-w-0">
                  <p className="truncate text-xs font-semibold">{s.label}</p>
                  <p className="truncate text-[10px] opacity-75">{s.sub}</p>
                </div>
              </button>
            ))}
          </div>

          {isOverCap && (
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-500/40 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200">
              <span>
                You selected <strong>{totalSelected}</strong> recipients — max{' '}
                {BROADCAST_MAX_RECIPIENTS} per batch ({totalSelected - BROADCAST_MAX_RECIPIENTS}{' '}
                over). Uncheck extras or split them into Batch 2.
              </span>
              <button
                type="button"
                onClick={handleSplitOverflow}
                className="rounded-lg bg-rose-500 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-400"
              >
                Split into Batch 2
              </button>
            </div>
          )}
        </div>

        {/* Notices inside builder */}
        {noticeMsg && (
          <div className="flex items-start justify-between gap-3 rounded-xl border border-violet-500/30 bg-violet-500/10 px-3.5 py-2.5 text-xs text-violet-100">
            <span>{noticeMsg}</span>
            <button
              type="button"
              onClick={() => setNoticeMsg(null)}
              className="text-violet-300 hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* Full-width Step Content */}
        <div className="rounded-2xl border border-zinc-800/85 bg-[#101018] p-4 sm:p-5">
          {wizardStep === 1 && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-semibold text-zinc-100">1-on-1 Chats</h3>
                  <p className="text-xs text-zinc-400">
                    Only people you’ve chatted with 1-on-1 (replied or not). Newest first, photos
                    sync 5 at a time.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleSelectAllVisibleDirect}
                    disabled={visibleDirectContacts.length === 0}
                    className="rounded-xl border border-zinc-700 bg-[#161622] px-3 py-1.5 text-xs font-medium text-zinc-200 hover:border-zinc-600 disabled:opacity-45"
                  >
                    Select Loaded
                  </button>
                  <button
                    type="button"
                    onClick={handleClearDirect}
                    disabled={directSelectedCount === 0}
                    className="rounded-xl border border-zinc-800 px-3 py-1.5 text-xs font-medium text-zinc-400 hover:text-zinc-200 disabled:opacity-45"
                  >
                    Clear
                  </button>
                </div>
              </div>

              {/* Search + filter row */}
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative flex-1 min-w-[220px]">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" />
                  <input
                    type="text"
                    value={directSearch}
                    onChange={(e) => setDirectSearch(e.target.value)}
                    placeholder="Search saved name, username, or phone number..."
                    className="w-full rounded-xl border border-zinc-800 bg-[#14141F] py-2.5 pl-9 pr-3 text-xs text-zinc-100 placeholder:text-zinc-500"
                  />
                </div>
                <div className="flex items-center gap-1 rounded-xl border border-zinc-800 bg-[#0C0C13] p-1 text-xs">
                  <button
                    type="button"
                    onClick={() => setDirectFilter('all')}
                    className={`rounded-lg px-3 py-1.5 font-medium transition ${
                      directFilter === 'all'
                        ? 'bg-violet-600/25 text-violet-200'
                        : 'text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    All ({directTotal})
                  </button>
                  <button
                    type="button"
                    onClick={() => setDirectFilter('selected')}
                    className={`rounded-lg px-3 py-1.5 font-medium transition ${
                      directFilter === 'selected'
                        ? 'bg-violet-600/25 text-violet-200'
                        : 'text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    Selected ({directSelectedCount})
                  </button>
                  {savedContactsCount > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        const next = !includeSavedContacts;
                        setIncludeSavedContacts(next);
                        void fetchChatsPage({
                          offset: 0,
                          search: debouncedSearch,
                          append: false,
                          includeSaved: next,
                        });
                      }}
                      className={`rounded-lg px-3 py-1.5 font-medium transition ${
                        includeSavedContacts
                          ? 'bg-emerald-500/20 text-emerald-200'
                          : 'text-zinc-400 hover:text-zinc-200'
                      }`}
                    >
                      + Saved ({savedContactsCount})
                    </button>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() =>
                    void fetchChatsPage({
                      offset: 0,
                      search: debouncedSearch,
                      append: false,
                      sync: true,
                    })
                  }
                  disabled={directLoading || directSyncing}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-700/80 bg-[#161622] px-3 py-2.5 text-xs font-medium text-zinc-200 hover:border-zinc-600 disabled:opacity-50"
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 ${directLoading || directSyncing ? 'animate-spin' : ''}`}
                  />
                  {directSyncing ? 'Syncing...' : 'Refresh'}
                </button>
              </div>

              {/* Sync progress meter */}
              {directFilter === 'all' && directTotal > 0 && (
                <div className="space-y-1.5 rounded-xl border border-zinc-800/80 bg-[#0C0C13] px-3.5 py-2.5 text-[11px] text-zinc-400">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span>
                      <strong className="text-zinc-200">{directList.length}</strong> / {directTotal}{' '}
                      chats loaded
                      {avatarLoadingKeys.size > 0
                        ? ` · Syncing ${avatarLoadingKeys.size} photos...`
                        : ''}
                    </span>
                    <span>{loadedSyncPct}%</span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-800">
                    <div
                      className="h-full rounded-full bg-violet-500 transition-all duration-300"
                      style={{ width: `${loadedSyncPct}%` }}
                    />
                  </div>
                </div>
              )}

              {directError && (
                <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200">
                  {directError}
                </div>
              )}

              {!connected && (
                <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-200">
                  Connect WhatsApp to fetch live profile pictures. Saved chat names are still shown.
                </div>
              )}

              {(directLoading || (directSyncing && visibleDirectContacts.length === 0)) ? (
                <div className="flex flex-col items-center justify-center py-16 text-center text-xs text-zinc-400">
                  <Loader2 className="mb-2.5 h-5 w-5 animate-spin text-violet-400" />
                  <p className="font-medium text-zinc-200">
                    {directSyncing
                      ? 'Syncing your 1-on-1 chats from WhatsApp...'
                      : 'Loading your 1-on-1 chats...'}
                  </p>
                  {directSyncing && (
                    <p className="mt-1 text-[11px] text-zinc-500">
                      Checking your active, pinned, archived, and recent private chats.
                    </p>
                  )}
                </div>
              ) : visibleDirectContacts.length === 0 ? (
                <div className="rounded-xl border border-zinc-800/80 bg-[#0C0C13] py-14 px-4 text-center text-xs text-zinc-400">
                  <MessageSquare className="mx-auto mb-2.5 h-6 w-6 text-zinc-500" />
                  <p className="font-medium text-zinc-200">
                    {directFilter === 'selected'
                      ? 'No selected 1-on-1 chats match'
                      : 'No 1-on-1 chats synced yet'}
                  </p>
                  <p className="mx-auto mt-1 max-w-md text-[11px] text-zinc-500">
                    {connected
                      ? 'Tap Sync Chats to pull your WhatsApp chat state now. New 1-on-1 messages also appear here automatically.'
                      : 'Connect your WhatsApp bot first to sync your 1-on-1 chats.'}
                  </p>
                  <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                    {connected && (
                      <button
                        type="button"
                        onClick={() =>
                          void fetchChatsPage({
                            offset: 0,
                            search: debouncedSearch,
                            append: false,
                            sync: true,
                          })
                        }
                        className="inline-flex items-center gap-1.5 rounded-xl bg-violet-600 px-4 py-2 text-xs font-semibold text-white hover:bg-violet-500"
                      >
                        <RefreshCw className="h-3.5 w-3.5" />
                        Sync Chats from WhatsApp
                      </button>
                    )}
                    {savedContactsCount > 0 && !includeSavedContacts && (
                      <button
                        type="button"
                        onClick={() => {
                          setIncludeSavedContacts(true);
                          void fetchChatsPage({
                            offset: 0,
                            search: debouncedSearch,
                            append: false,
                            includeSaved: true,
                          });
                        }}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-700 bg-[#161622] px-4 py-2 text-xs font-medium text-zinc-200 hover:border-zinc-600"
                      >
                        Show {savedContactsCount} Saved Contacts
                      </button>
                    )}
                  </div>
                  {directLastSyncedAt && (
                    <p className="mt-3 text-[10px] text-zinc-600">
                      Last checked {formatRelativeChatTime(Date.parse(directLastSyncedAt)) || 'just now'}
                    </p>
                  )}
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {visibleDirectContacts.map((c) => {
                    const key = normalizeBroadcastKey(c.jid);
                    const checked = selectedDirectMap.has(key);
                    const avatarUrl = avatarMap[key];
                    const isAvatarLoading = avatarLoadingKeys.has(key);
                    const timeLabel = formatRelativeChatTime(c.lastChatAt);

                    return (
                      <label
                        key={key}
                        className={`flex cursor-pointer items-center gap-3 rounded-xl border p-3 transition ${
                          checked
                            ? 'border-violet-500/55 bg-violet-500/10'
                            : 'border-zinc-800/85 bg-[#13131E] hover:border-zinc-700'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleDirect(c)}
                          className="h-4 w-4 shrink-0 rounded border-zinc-600 bg-zinc-900 accent-violet-600"
                        />

                        {/* Avatar preview thumbnail (or shimmer while loading, or crisp initials) */}
                        <div className="relative h-10 w-10 shrink-0 overflow-hidden rounded-full bg-zinc-800">
                          {avatarUrl ? (
                            <img
                              src={avatarUrl}
                              alt={c.name || c.phone}
                              loading="lazy"
                              className="h-full w-full object-cover"
                            />
                          ) : isAvatarLoading ? (
                            <div className="h-full w-full animate-pulse bg-zinc-700/70" />
                          ) : (
                            <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-violet-600/35 to-indigo-600/30 text-xs font-semibold text-violet-100">
                              {getBroadcastInitials(c.name, c.phone)}
                            </div>
                          )}
                        </div>

                        <div className="min-w-0 flex-1">
                          <p className="truncate text-xs font-semibold text-zinc-100">
                            {c.name || c.phone || c.jid}
                          </p>
                          <div className="mt-0.5 flex items-center justify-between gap-2 text-[11px] text-zinc-500">
                            <span className="truncate">
                              {c.phone && c.name && c.name !== c.phone
                                ? c.phone
                                : c.hasChatted
                                ? '1-on-1 chat'
                                : 'Saved contact'}
                            </span>
                            {timeLabel && <span className="shrink-0 text-[10px]">{timeLabel}</span>}
                          </div>
                        </div>
                      </label>
                    );
                  })}
                </div>
              )}

              {/* Chunked Load More */}
              {directFilter === 'all' && directHasMore && (
                <div className="flex justify-center pt-2">
                  <button
                    type="button"
                    disabled={directLoadingMore}
                    onClick={() =>
                      void fetchChatsPage({
                        offset: directList.length,
                        search: debouncedSearch,
                        append: true,
                      })
                    }
                    className="inline-flex items-center gap-2 rounded-xl border border-zinc-700 bg-[#161622] px-5 py-2.5 text-xs font-semibold text-zinc-100 transition hover:border-violet-500/60 hover:bg-[#1b1b2b] disabled:opacity-60"
                  >
                    {directLoadingMore && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    Load next {Math.min(BROADCAST_CHAT_PAGE_SIZE, directTotal - directList.length)}{' '}
                    chats ({directList.length} / {directTotal})
                  </button>
                </div>
              )}
            </div>
          )}

          {wizardStep === 2 && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-semibold text-zinc-100">Groups</h3>
                  <p className="text-xs text-zinc-400">
                    Synced instantly from your Groups tab. Restricted groups are skipped
                    automatically at send time.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {onRefreshGroups && (
                    <button
                      type="button"
                      onClick={onRefreshGroups}
                      disabled={groupsLoading || !connected}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-700/80 bg-[#161622] px-3 py-1.5 text-xs font-medium text-zinc-200 hover:border-zinc-600 disabled:opacity-45"
                    >
                      <RefreshCw className={`h-3.5 w-3.5 ${groupsLoading ? 'animate-spin' : ''}`} />
                      Sync Groups
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleSelectAllGroups}
                    disabled={filteredGroups.length === 0}
                    className="rounded-xl border border-zinc-700 bg-[#161622] px-3 py-1.5 text-xs font-medium text-zinc-200 hover:border-zinc-600 disabled:opacity-45"
                  >
                    Select All
                  </button>
                  <button
                    type="button"
                    onClick={handleClearGroups}
                    disabled={groupSelectedCount === 0}
                    className="rounded-xl border border-zinc-800 px-3 py-1.5 text-xs font-medium text-zinc-400 hover:text-zinc-200 disabled:opacity-45"
                  >
                    Clear
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="relative flex-1 min-w-[220px]">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" />
                  <input
                    type="text"
                    value={groupSearch}
                    onChange={(e) => setGroupSearch(e.target.value)}
                    placeholder="Search groups..."
                    className="w-full rounded-xl border border-zinc-800 bg-[#14141F] py-2.5 pl-9 pr-3 text-xs text-zinc-100 placeholder:text-zinc-500"
                  />
                </div>
                <div className="flex items-center gap-1 rounded-xl border border-zinc-800 bg-[#0C0C13] p-1 text-xs">
                  {(['all', 'open', 'selected'] as const).map((f) => (
                    <button
                      key={f}
                      type="button"
                      onClick={() => setGroupFilter(f)}
                      className={`rounded-lg px-3 py-1.5 font-medium capitalize transition ${
                        groupFilter === f
                          ? 'bg-violet-600/25 text-violet-200'
                          : 'text-zinc-400 hover:text-zinc-200'
                      }`}
                    >
                      {f === 'open' ? 'Can Send' : f}
                    </button>
                  ))}
                </div>
              </div>

              {filteredGroups.length === 0 ? (
                <div className="rounded-xl border border-zinc-800/80 bg-[#0C0C13] py-14 text-center text-xs text-zinc-400">
                  <Users className="mx-auto mb-2.5 h-6 w-6 text-zinc-500" />
                  <p className="font-medium text-zinc-200">No groups available</p>
                  <p className="mt-1 text-[11px] text-zinc-500">
                    Open the Groups tab or tap Sync Groups to update your group list.
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {filteredGroups.map((g) => {
                    const key = normalizeBroadcastKey(g.jid);
                    const checked = selectedGroupMap.has(key);
                    const locked = g.announce && !g.isAdmin;

                    return (
                      <label
                        key={key}
                        className={`flex cursor-pointer items-center gap-3 rounded-xl border p-3 transition ${
                          checked
                            ? 'border-violet-500/55 bg-violet-500/10'
                            : 'border-zinc-800/85 bg-[#13131E] hover:border-zinc-700'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleGroup(g)}
                          className="h-4 w-4 shrink-0 rounded border-zinc-600 bg-zinc-900 accent-violet-600"
                        />

                        <div className="h-10 w-10 shrink-0 overflow-hidden rounded-full bg-zinc-800">
                          {g.pictureUrl ? (
                            <img
                              src={g.pictureUrl}
                              alt={g.subject}
                              loading="lazy"
                              className="h-full w-full object-cover"
                            />
                          ) : (
                            <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-indigo-600/35 to-violet-600/30 text-xs font-semibold text-indigo-100">
                              {getBroadcastInitials(g.subject)}
                            </div>
                          )}
                        </div>

                        <div className="min-w-0 flex-1">
                          <p className="truncate text-xs font-semibold text-zinc-100">
                            {g.subject}
                          </p>
                          <div className="mt-0.5 flex items-center justify-between gap-2 text-[11px] text-zinc-500">
                            <span>
                              {g.participantCount} members
                              {g.isAdmin ? ' · Admin' : ''}
                            </span>
                            {locked && (
                              <span className="shrink-0 text-[10px] font-medium text-amber-300/85">
                                Auto-skip
                              </span>
                            )}
                          </div>
                        </div>
                      </label>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {wizardStep === 3 && (
            <div className="mx-auto max-w-4xl space-y-5">
              {/* Smart shuffle explainer */}
              <div className="flex flex-wrap items-center gap-2.5 rounded-xl border border-zinc-800 bg-[#0C0C13] px-3.5 py-2.5 text-xs text-zinc-400">
                <Shuffle className="h-4 w-4 shrink-0 text-violet-400" />
                <span>
                  Keep <strong className="text-zinc-200">1-on-1 chat</strong> messages and{' '}
                  <strong className="text-zinc-200">group</strong> messages separate so nobody reads
                  the exact same wording in both places. Add 2 or more variations per section to
                  shuffle automatically as your broadcast sends.
                </span>
              </div>

              {/* Optional AI helper */}
              <div className="rounded-xl border border-violet-500/25 bg-violet-500/5 p-3.5">
                <button
                  type="button"
                  onClick={() => setAiOpen((v) => !v)}
                  className="flex w-full items-center justify-between text-xs font-semibold text-violet-200"
                >
                  <span className="inline-flex items-center gap-1.5">
                    <Sparkles className="h-3.5 w-3.5" />
                    Write variations with AI (optional)
                  </span>
                  {aiOpen ? (
                    <ChevronUp className="h-4 w-4" />
                  ) : (
                    <ChevronDown className="h-4 w-4" />
                  )}
                </button>

                {aiOpen && (
                  <div className="mt-3 space-y-3 border-t border-violet-500/20 pt-3">
                    <input
                      type="text"
                      value={aiPrompt}
                      onChange={(e) => setAiPrompt(e.target.value)}
                      placeholder="e.g. Happy New Year greeting thanking everyone for a great year"
                      className="w-full rounded-xl border border-zinc-800 bg-[#12121B] px-3 py-2.5 text-xs text-zinc-100 placeholder:text-zinc-500"
                    />
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                      <span className="mr-1 text-zinc-400">Write for:</span>
                      {(
                        [
                          { id: 'both', label: 'Both (2 Chat + 2 Group)' },
                          { id: 'direct', label: '1-on-1 Chats only (2)' },
                          { id: 'group', label: 'Groups only (2)' },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setAiTarget(opt.id)}
                          className={`rounded-lg px-2.5 py-1 font-medium transition ${
                            aiTarget === opt.id
                              ? 'bg-violet-600/30 text-violet-100 border border-violet-500/50'
                              : 'bg-zinc-900 text-zinc-400 border border-zinc-800 hover:text-zinc-200'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1">
                        {AI_TONES.map((tone) => (
                          <button
                            key={tone}
                            type="button"
                            onClick={() => setAiTone(tone)}
                            className={`rounded-lg px-2.5 py-1 text-[11px] font-medium transition ${
                              aiTone === tone
                                ? 'bg-violet-600 text-white'
                                : 'bg-zinc-900 text-zinc-400 hover:text-zinc-200'
                            }`}
                          >
                            {tone}
                          </button>
                        ))}
                      </div>
                      <button
                        type="button"
                        disabled={aiGenerating}
                        onClick={() => void handleGenerateAi()}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-violet-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-violet-500 disabled:opacity-60"
                      >
                        {aiGenerating ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <Sparkles className="h-3 w-3" />
                        )}
                        Generate
                      </button>
                    </div>
                    {aiError && <p className="text-[11px] text-rose-300">{aiError}</p>}
                  </div>
                )}
              </div>

              {testFeedback && (
                <p
                  className={`rounded-xl border px-3 py-2 text-xs ${
                    testFeedback.kind === 'ok'
                      ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                      : 'border-rose-500/30 bg-rose-500/10 text-rose-300'
                  }`}
                >
                  {testFeedback.text}
                </p>
              )}

              {/* 1-on-1 Chat Messages */}
              {directSelectedCount > 0 && (
                <div className="space-y-3 rounded-2xl border border-violet-500/25 bg-[#12121B] p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h4 className="text-sm font-semibold text-zinc-100">
                        1-on-1 Chat Messages ({directSelectedCount} selected)
                      </h4>
                      <p className="text-[11px] text-zinc-400">
                        Sent only to private chats — shuffled across filled variations.
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      {aiPrompt.trim() && (
                        <button
                          type="button"
                          disabled={aiGenerating}
                          onClick={() => void handleGenerateAi('direct')}
                          className="inline-flex items-center gap-1 rounded-lg border border-violet-500/40 bg-violet-500/10 px-2.5 py-1 text-[11px] font-medium text-violet-200 hover:bg-violet-500/20 disabled:opacity-50"
                        >
                          <Sparkles className="h-3 w-3" />
                          AI 2 Chat Styles
                        </button>
                      )}
                      {directTemplates.length < BROADCAST_MAX_VARIANTS && (
                        <button
                          type="button"
                          onClick={() => setDirectTemplates((prev) => [...prev, ''])}
                          className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1 text-[11px] font-medium text-zinc-200 hover:border-zinc-600"
                        >
                          <Plus className="h-3 w-3" />
                          Add variation
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                    {directTemplates.map((tpl, idx) => {
                      const testKey = `direct-${idx}`;
                      return (
                        <div
                          key={testKey}
                          className="space-y-1.5 rounded-xl border border-zinc-800 bg-[#0D0D15] p-3"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[11px] font-semibold text-violet-300">
                              Chat Message {idx + 1}
                            </span>
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() =>
                                  setDirectTemplates((prev) =>
                                    prev.map((item, i) =>
                                      i === idx
                                        ? `${item}${item && !item.endsWith(' ') ? ' ' : ''}{name}`
                                        : item
                                    )
                                  )
                                }
                                className="rounded-md border border-zinc-700 bg-zinc-900 px-1.5 py-0.5 text-[10px] text-zinc-300 hover:text-white"
                              >
                                + {'{name}'}
                              </button>
                              {directTemplates.length > 1 && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setDirectTemplates((prev) => prev.filter((_, i) => i !== idx))
                                  }
                                  className="text-zinc-500 hover:text-rose-300"
                                  aria-label={`Remove chat message ${idx + 1}`}
                                >
                                  <X className="h-3.5 w-3.5" />
                                </button>
                              )}
                            </div>
                          </div>
                          <textarea
                            rows={5}
                            maxLength={BROADCAST_MAX_MESSAGE_LEN}
                            value={tpl}
                            onChange={(e) => {
                              const next = e.target.value;
                              setDirectTemplates((prev) =>
                                prev.map((item, i) => (i === idx ? next : item))
                              );
                              setTestFeedback(null);
                            }}
                            placeholder={
                              idx === 0
                                ? 'e.g. Hey {name}, wishing you a wonderful evening!'
                                : 'e.g. Hi {name}, hope your day is going great — sending warm wishes!'
                            }
                            className="w-full rounded-lg border border-zinc-800 bg-[#12121B] p-2.5 text-xs leading-relaxed text-zinc-100 placeholder:text-zinc-500"
                          />
                          <div className="flex items-center justify-between text-[10px] text-zinc-500">
                            <span>
                              {tpl.length} / {BROADCAST_MAX_MESSAGE_LEN}
                            </span>
                            <button
                              type="button"
                              disabled={testSendingKey === testKey || !connected || !tpl.trim()}
                              onClick={() => void handleSendTest(tpl, testKey)}
                              className="inline-flex items-center gap-1 rounded-md border border-zinc-700 bg-[#161622] px-2 py-0.5 text-[10px] font-medium text-zinc-200 hover:border-zinc-600 disabled:opacity-45"
                            >
                              {testSendingKey === testKey ? (
                                <Loader2 className="h-2.5 w-2.5 animate-spin" />
                              ) : (
                                <Send className="h-2.5 w-2.5" />
                              )}
                              Test
                            </button>
                          </div>
                          {tpl.trim() && (
                            <div className="rounded-lg bg-zinc-900/90 px-2.5 py-2 text-[11px] whitespace-pre-wrap text-zinc-300">
                              <span className="mb-0.5 block text-[9px] font-semibold uppercase tracking-wide text-violet-300/80">
                                Preview · {sampleDirectName}
                              </span>
                              {renderBroadcastMessage(tpl, {
                                kind: 'direct',
                                name: sampleDirectName,
                              })}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Group Messages */}
              {groupSelectedCount > 0 && (
                <div className="space-y-3 rounded-2xl border border-indigo-500/25 bg-[#12121B] p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h4 className="text-sm font-semibold text-zinc-100">
                        Group Messages ({groupSelectedCount} selected)
                      </h4>
                      <p className="text-[11px] text-zinc-400">
                        Sent only to groups — kept distinct from your 1-on-1 chat messages.
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      {aiPrompt.trim() && (
                        <button
                          type="button"
                          disabled={aiGenerating}
                          onClick={() => void handleGenerateAi('group')}
                          className="inline-flex items-center gap-1 rounded-lg border border-indigo-500/40 bg-indigo-500/10 px-2.5 py-1 text-[11px] font-medium text-indigo-200 hover:bg-indigo-500/20 disabled:opacity-50"
                        >
                          <Sparkles className="h-3 w-3" />
                          AI 2 Group Styles
                        </button>
                      )}
                      {groupTemplates.length < BROADCAST_MAX_VARIANTS && (
                        <button
                          type="button"
                          onClick={() => setGroupTemplates((prev) => [...prev, ''])}
                          className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1 text-[11px] font-medium text-zinc-200 hover:border-zinc-600"
                        >
                          <Plus className="h-3 w-3" />
                          Add variation
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                    {groupTemplates.map((tpl, idx) => {
                      const testKey = `group-${idx}`;
                      return (
                        <div
                          key={testKey}
                          className="space-y-1.5 rounded-xl border border-zinc-800 bg-[#0D0D15] p-3"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[11px] font-semibold text-indigo-300">
                              Group Message {idx + 1}
                            </span>
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() =>
                                  setGroupTemplates((prev) =>
                                    prev.map((item, i) =>
                                      i === idx
                                        ? `${item}${item && !item.endsWith(' ') ? ' ' : ''}{group}`
                                        : item
                                    )
                                  )
                                }
                                className="rounded-md border border-zinc-700 bg-zinc-900 px-1.5 py-0.5 text-[10px] text-zinc-300 hover:text-white"
                              >
                                + {'{group}'}
                              </button>
                              {groupTemplates.length > 1 && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setGroupTemplates((prev) => prev.filter((_, i) => i !== idx))
                                  }
                                  className="text-zinc-500 hover:text-rose-300"
                                  aria-label={`Remove group message ${idx + 1}`}
                                >
                                  <X className="h-3.5 w-3.5" />
                                </button>
                              )}
                            </div>
                          </div>
                          <textarea
                            rows={5}
                            maxLength={BROADCAST_MAX_MESSAGE_LEN}
                            value={tpl}
                            onChange={(e) => {
                              const next = e.target.value;
                              setGroupTemplates((prev) =>
                                prev.map((item, i) => (i === idx ? next : item))
                              );
                              setTestFeedback(null);
                            }}
                            placeholder={
                              idx === 0
                                ? 'e.g. Good evening {group}! Wishing everyone a blessed and peaceful season.'
                                : 'e.g. Warm greetings to the whole {group} family — grateful for you all!'
                            }
                            className="w-full rounded-lg border border-zinc-800 bg-[#12121B] p-2.5 text-xs leading-relaxed text-zinc-100 placeholder:text-zinc-500"
                          />
                          <div className="flex items-center justify-between text-[10px] text-zinc-500">
                            <span>
                              {tpl.length} / {BROADCAST_MAX_MESSAGE_LEN}
                            </span>
                            <button
                              type="button"
                              disabled={testSendingKey === testKey || !connected || !tpl.trim()}
                              onClick={() => void handleSendTest(tpl, testKey)}
                              className="inline-flex items-center gap-1 rounded-md border border-zinc-700 bg-[#161622] px-2 py-0.5 text-[10px] font-medium text-zinc-200 hover:border-zinc-600 disabled:opacity-45"
                            >
                              {testSendingKey === testKey ? (
                                <Loader2 className="h-2.5 w-2.5 animate-spin" />
                              ) : (
                                <Send className="h-2.5 w-2.5" />
                              )}
                              Test
                            </button>
                          </div>
                          {tpl.trim() && (
                            <div className="rounded-lg bg-zinc-900/90 px-2.5 py-2 text-[11px] whitespace-pre-wrap text-zinc-300">
                              <span className="mb-0.5 block text-[9px] font-semibold uppercase tracking-wide text-indigo-300/80">
                                Preview · {sampleGroupName}
                              </span>
                              {renderBroadcastMessage(tpl, {
                                kind: 'group',
                                name: sampleGroupName,
                              })}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}

          {wizardStep === 4 && (
            <div className="mx-auto max-w-2xl space-y-5">
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-zinc-200">Broadcast Title</label>
                <input
                  type="text"
                  maxLength={BROADCAST_MAX_TITLE_LEN}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g. New Year Greeting"
                  className="w-full rounded-xl border border-zinc-800 bg-[#12121B] px-3.5 py-2.5 text-sm text-zinc-100 placeholder:text-zinc-500"
                />
              </div>

              {!editingId && (
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => setScheduleMode('schedule')}
                    className={`flex items-center justify-center gap-2 rounded-xl border px-4 py-3 text-xs font-semibold transition ${
                      scheduleMode === 'schedule'
                        ? 'border-violet-500/60 bg-violet-500/15 text-violet-100'
                        : 'border-zinc-800 bg-[#12121B] text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    <CalendarClock className="h-4 w-4" />
                    Schedule for later
                  </button>
                  <button
                    type="button"
                    onClick={() => setScheduleMode('now')}
                    className={`flex items-center justify-center gap-2 rounded-xl border px-4 py-3 text-xs font-semibold transition ${
                      scheduleMode === 'now'
                        ? 'border-violet-500/60 bg-violet-500/15 text-violet-100'
                        : 'border-zinc-800 bg-[#12121B] text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    <Send className="h-4 w-4" />
                    Send Now
                  </button>
                </div>
              )}

              {scheduleMode === 'schedule' && (
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="text-xs font-semibold text-zinc-200">
                      Date &amp; Time (WAT · UTC+1)
                    </label>
                    <button
                      type="button"
                      onClick={handleUseNextOpenSlot}
                      className="text-xs font-medium text-violet-300 hover:text-violet-200"
                    >
                      Use next open slot
                    </button>
                  </div>
                  <input
                    type="datetime-local"
                    value={dateTimeInput}
                    onChange={(e) => {
                      setDateTimeInput(e.target.value);
                      setWizardError(null);
                    }}
                    className="w-full rounded-xl border border-zinc-800 bg-[#12121B] px-3.5 py-2.5 text-sm text-zinc-100"
                  />
                  <p className="text-[11px] text-zinc-500">
                    Up to 30 days ahead · Minimum 30 minutes apart from other schedules.
                  </p>
                </div>
              )}

              {!scheduleValidation.ok && (
                <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-200">
                  {scheduleValidation.error}
                </div>
              )}

              <div className="space-y-2 rounded-xl border border-zinc-800/85 bg-[#12121B] p-4 text-xs">
                <p className="font-semibold text-zinc-100">Summary</p>
                <div className="flex justify-between text-zinc-400">
                  <span>Recipients</span>
                  <span className="text-zinc-200">
                    {totalSelected} total ({directSelectedCount} 1-on-1 · {groupSelectedCount}{' '}
                    groups)
                  </span>
                </div>
                <div className="flex justify-between text-zinc-400">
                  <span>Estimated duration</span>
                  <span className="text-zinc-200">
                    {formatBroadcastDurationLabel(estDurationMs)}
                  </span>
                </div>
                <div className="flex justify-between text-zinc-400">
                  <span>Final list check</span>
                  <span className="text-zinc-200">10s before start</span>
                </div>
              </div>
            </div>
          )}

          {wizardError && (
            <div className="mt-4 rounded-xl border border-rose-500/35 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200">
              {wizardError}
            </div>
          )}
        </div>

        {/* Sticky Bottom Navigation Bar inside the Full Page */}
        <div className="sticky bottom-3 z-20 flex items-center justify-between gap-3 rounded-2xl border border-zinc-800 bg-[#0E0E16]/95 px-4 py-3 shadow-xl backdrop-blur-md">
          <button
            type="button"
            onClick={() => {
              if (wizardStep === 1) {
                closeBuilder(false);
              } else {
                setWizardError(null);
                setWizardStep((s) => (s - 1) as WizardStep);
              }
            }}
            className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-700/80 px-4 py-2 text-xs font-medium text-zinc-200 hover:bg-zinc-800/70"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            {wizardStep === 1 ? 'Cancel' : 'Back'}
          </button>

          {wizardStep < 4 ? (
            <button
              type="button"
              disabled={
                (wizardStep === 1 && !canGoNextFromStep1) ||
                (wizardStep === 2 && !canGoNextFromStep2) ||
                (wizardStep === 3 && !canGoNextFromStep3)
              }
              onClick={() => {
                setWizardError(null);
                setWizardStep((s) => (s + 1) as WizardStep);
                try {
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                } catch {
                  // Ignore
                }
              }}
              className="inline-flex items-center gap-1.5 rounded-xl bg-violet-600 px-5 py-2 text-xs font-semibold text-white transition hover:bg-violet-500 disabled:cursor-not-allowed disabled:opacity-40"
            >
              Next: {wizardStep === 1 ? 'Groups' : wizardStep === 2 ? 'Message' : 'Schedule'}
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          ) : (
            <button
              type="button"
              disabled={
                saving ||
                !title.trim() ||
                !scheduleValidation.ok ||
                (scheduleMode === 'now' && !connected)
              }
              onClick={() => void handleSaveBroadcast()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-violet-600 px-5 py-2 text-xs font-semibold text-white transition hover:bg-violet-500 disabled:cursor-not-allowed disabled:opacity-45"
            >
              {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              {editingId
                ? 'Save Changes'
                : scheduleMode === 'now'
                ? 'Start Broadcast'
                : 'Save Schedule'}
            </button>
          )}
        </div>
      </div>
    );
  }

  // =========================================================================
  // BROADCAST LIST VIEW (/broadcast)
  // =========================================================================
  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-zinc-800/85 bg-[#101018] p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <h2 className="text-lg font-semibold tracking-tight text-zinc-100">Broadcast</h2>
            <p className="text-xs text-zinc-400">
              Schedule messages to your 1-on-1 chats &amp; groups — up to {BROADCAST_MAX_RECIPIENTS}{' '}
              recipients per batch, spaced 30 min apart.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void fetchBroadcasts(true)}
              disabled={refreshing}
              className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-700/80 bg-[#161622] px-3 py-2 text-xs font-medium text-zinc-200 transition hover:border-zinc-600 hover:bg-[#1b1b29] disabled:opacity-60"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              Refresh
            </button>
            <button
              type="button"
              onClick={() => openCreateBuilder()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-violet-600 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-violet-500"
            >
              <Plus className="h-3.5 w-3.5" />
              New Broadcast
            </button>
          </div>
        </div>

        {!connected && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2.5 text-xs text-amber-200">
            <span>Connect your WhatsApp bot to send broadcasts and sync profile photos.</span>
            <button
              type="button"
              onClick={onGoToPair}
              className="rounded-lg bg-amber-500/20 px-2.5 py-1 text-xs font-semibold text-amber-100 hover:bg-amber-500/30"
            >
              Connect WhatsApp
            </button>
          </div>
        )}
      </div>

      {noticeMsg && (
        <div className="flex items-start justify-between gap-3 rounded-xl border border-violet-500/30 bg-violet-500/10 px-3.5 py-2.5 text-xs text-violet-100">
          <span>{noticeMsg}</span>
          <button
            type="button"
            onClick={() => setNoticeMsg(null)}
            className="text-violet-300 hover:text-white"
            aria-label="Dismiss notice"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {errorMsg && (
        <div className="flex items-start justify-between gap-3 rounded-xl border border-rose-500/35 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200">
          <span>{errorMsg}</span>
          <button
            type="button"
            onClick={() => setErrorMsg(null)}
            className="text-rose-300 hover:text-white"
            aria-label="Dismiss error"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {pendingBatch2 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-indigo-500/35 bg-indigo-500/10 p-4">
          <div className="space-y-0.5">
            <p className="text-sm font-semibold text-indigo-100">
              {pendingBatch2.title} ready to schedule
            </p>
            <p className="text-xs text-indigo-200/80">
              {pendingBatch2.directRecipients.length} 1-on-1 chats ·{' '}
              {pendingBatch2.groupRecipients.length} groups carried over from your split.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setPendingBatch2(null)}
              className="rounded-xl border border-indigo-400/30 px-3 py-1.5 text-xs font-medium text-indigo-200 hover:bg-indigo-500/20"
            >
              Discard
            </button>
            <button
              type="button"
              onClick={() => {
                const draft = pendingBatch2;
                setPendingBatch2(null);
                openCreateBuilder(draft);
              }}
              className="rounded-xl bg-indigo-500 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-400"
            >
              Schedule Batch 2
            </button>
          </div>
        </div>
      )}

      {loading ? (
        <div className="flex items-center justify-center rounded-2xl border border-zinc-800/85 bg-[#101018] py-16 text-xs text-zinc-400">
          <Loader2 className="mr-2 h-4 w-4 animate-spin text-violet-400" />
          Loading broadcasts...
        </div>
      ) : broadcasts.length === 0 ? (
        <div className="rounded-2xl border border-zinc-800/85 bg-[#101018] px-6 py-14 text-center">
          <div className="mx-auto mb-3 flex h-11 w-11 items-center justify-center rounded-xl bg-violet-500/15 text-violet-300">
            <Send className="h-5 w-5" />
          </div>
          <p className="text-sm font-semibold text-zinc-100">No broadcasts yet</p>
          <p className="mx-auto mt-1 max-w-sm text-xs text-zinc-400">
            Select your 1-on-1 chats and groups, write your message or draft it with AI, and
            schedule it up to 30 days ahead.
          </p>
          <button
            type="button"
            onClick={() => openCreateBuilder()}
            className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-violet-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-violet-500"
          >
            <Plus className="h-3.5 w-3.5" />
            Create First Broadcast
          </button>
        </div>
      ) : (
        <div className="space-y-3">
          {broadcasts.map((b) => {
            const sentCount = b.sentKeys.length;
            const failedCount = b.failedItems.length;
            const skippedCount = b.skippedItems.length;
            const queueTotal =
              b.preparedQueue.length > 0 ? b.preparedQueue.length : b.totalSelected;
            const remainingCount = Math.max(0, queueTotal - sentCount - failedCount);
            const progressPct =
              queueTotal > 0
                ? Math.min(100, Math.round(((sentCount + failedCount) / queueTotal) * 100))
                : 0;

            const schedMs = b.scheduledAt ? Date.parse(b.scheduledAt) : 0;
            const insideLock =
              b.status === 'scheduled' &&
              Boolean(b.scheduledAt) &&
              schedMs - nowMs <= BROADCAST_LOCK_BEFORE_MS;

            const sendNowCheck =
              b.status === 'scheduled'
                ? canSendBroadcastNow({
                    existing: broadcasts,
                    excludeId: b.id,
                    estimatedDurationMs: estimateBroadcastDurationMs(b.totalSelected),
                    nowMs,
                  })
                : { ok: false as const, error: '' };
            const resumeCheck =
              b.status === 'paused'
                ? canResumeBroadcast({ target: b, existing: broadcasts, nowMs })
                : { ok: false as const, error: '' };

            const offlineExpiresInMs =
              b.status === 'paused' &&
              (b.pauseReason === 'disconnected' ||
                b.pauseReason === 'missed_window' ||
                b.pauseReason === 'server_restart') &&
              b.offlineSinceAt
                ? Math.max(0, Date.parse(b.offlineSinceAt) + BROADCAST_OFFLINE_EXPIRE_MS - nowMs)
                : null;
            const nextSlotForPaused =
              b.status === 'paused' && (activeBroadcastId || !resumeCheck.ok)
                ? getBestRescheduleSlot({ target: b, existing: broadcasts, nowMs })
                : null;

            const isBusy = busyId === b.id;
            const isExpanded = expandedDetailsId === b.id;

            return (
              <div
                key={b.id}
                className="rounded-2xl border border-zinc-800/85 bg-[#101018] p-4 transition hover:border-zinc-700/85"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="truncate text-sm font-semibold text-zinc-100">{b.title}</h3>
                      {b.status === 'sending' && (
                        <span className="inline-flex items-center gap-1 rounded-md bg-emerald-500/15 px-2 py-0.5 text-[11px] font-medium text-emerald-300">
                          <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" />
                          Sending
                        </span>
                      )}
                      {(b.status === 'preparing' || insideLock) && (
                        <span className="inline-flex items-center gap-1 rounded-md bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-200">
                          <Loader2 className="h-3 w-3 animate-spin" />
                          Preparing...
                        </span>
                      )}
                      {b.status === 'scheduled' && !insideLock && (
                        <span className="inline-flex items-center gap-1 rounded-md bg-violet-500/15 px-2 py-0.5 text-[11px] font-medium text-violet-200">
                          <Clock className="h-3 w-3" />
                          In {formatBroadcastCountdown(b.scheduledAt, nowMs)}
                        </span>
                      )}
                      {b.status === 'paused' && (
                        <span className="inline-flex items-center gap-1 rounded-md bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-200">
                          {pauseReasonLabel(b.pauseReason)}
                        </span>
                      )}
                      {b.status === 'completed' && (
                        <span className="inline-flex items-center gap-1 rounded-md bg-zinc-800 px-2 py-0.5 text-[11px] font-medium text-zinc-300">
                          <CheckCircle2 className="h-3 w-3 text-emerald-400" />
                          Completed
                        </span>
                      )}
                      {b.status === 'expired' && (
                        <span className="inline-flex items-center gap-1 rounded-md bg-rose-500/15 px-2 py-0.5 text-[11px] font-medium text-rose-200">
                          Expired
                        </span>
                      )}
                    </div>

                    <p className="text-xs text-zinc-400">
                      {b.directRecipients.length} 1-on-1 · {b.groupRecipients.length} groups
                      {b.scheduledAt && b.status === 'scheduled'
                        ? ` · ${formatWatShortTime(schedMs)}`
                        : ''}
                      {b.status === 'scheduled'
                        ? ` · ${formatBroadcastDurationLabel(estimateBroadcastDurationMs(b.totalSelected))} est.`
                        : ''}
                      {offlineExpiresInMs !== null && offlineExpiresInMs > 0
                        ? ` · Expires in ${Math.max(1, Math.ceil(offlineExpiresInMs / 3_600_000))}h`
                        : ''}
                    </p>

                    <p className="line-clamp-2 pt-0.5 text-xs text-zinc-300/90">{b.message}</p>
                  </div>

                  {/* Status-strict action buttons */}
                  <div className="flex flex-wrap items-center gap-2">
                    {b.status === 'sending' && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleAction(b.id, 'pause')}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/15 px-3.5 py-2 text-xs font-semibold text-amber-100 transition hover:bg-amber-500/25 disabled:opacity-60"
                      >
                        {isBusy ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Pause className="h-3.5 w-3.5" />
                        )}
                        Pause
                      </button>
                    )}

                    {b.status === 'scheduled' && !insideLock && (
                      <>
                        <button
                          type="button"
                          disabled={isBusy || !connected || !sendNowCheck.ok}
                          title={
                            !connected
                              ? 'Connect WhatsApp first'
                              : !sendNowCheck.ok
                              ? sendNowCheck.error
                              : 'Start sending immediately'
                          }
                          onClick={() => void handleAction(b.id, 'send-now')}
                          className="inline-flex items-center gap-1 rounded-xl bg-violet-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-violet-500 disabled:cursor-not-allowed disabled:opacity-45"
                        >
                          <Send className="h-3 w-3" />
                          Send Now
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => openEditBuilder(b)}
                          className="inline-flex items-center gap-1 rounded-xl border border-zinc-700/80 bg-[#161622] px-3 py-1.5 text-xs font-medium text-zinc-200 transition hover:border-zinc-600"
                        >
                          <Edit3 className="h-3 w-3" />
                          Edit
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => setDeleteTarget(b)}
                          className="inline-flex items-center gap-1 rounded-xl border border-rose-500/30 bg-rose-500/10 px-2.5 py-1.5 text-xs font-medium text-rose-200 transition hover:bg-rose-500/20"
                          aria-label={`Delete ${b.title}`}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </>
                    )}

                    {b.status === 'paused' && (
                      <>
                        {!activeBroadcastId && resumeCheck.ok ? (
                          <button
                            type="button"
                            disabled={isBusy || !connected}
                            title={
                              !connected
                                ? 'Reconnect WhatsApp to resume'
                                : 'Continue sending remaining recipients'
                            }
                            onClick={() => void handleAction(b.id, 'resume')}
                            className="inline-flex items-center gap-1 rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-emerald-500 disabled:opacity-45"
                          >
                            <Play className="h-3 w-3" />
                            Resume
                          </button>
                        ) : (
                          <div className="flex flex-wrap items-center justify-end gap-2">
                            <div className="max-w-[230px] text-right text-[11px] leading-snug text-zinc-400">
                              <p>
                                {resumeCheck.ok
                                  ? 'Resume unlocks after current broadcast'
                                  : resumeCheck.error}
                              </p>
                              {nextSlotForPaused && (
                                <p className="text-[10px] text-violet-300/90">
                                  Next open slot: {nextSlotForPaused.label}
                                </p>
                              )}
                            </div>
                            {nextSlotForPaused && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() =>
                                  openEditBuilder(b, {
                                    step: 4,
                                    overrideIso: nextSlotForPaused.iso,
                                  })
                                }
                                className="inline-flex items-center gap-1 rounded-xl border border-violet-500/35 bg-violet-500/10 px-2.5 py-1.5 text-xs font-medium text-violet-200 transition hover:bg-violet-500/20"
                              >
                                <CalendarClock className="h-3 w-3" />
                                Reschedule
                              </button>
                            )}
                          </div>
                        )}
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => setDeleteTarget(b)}
                          className="inline-flex items-center gap-1 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-xs font-medium text-rose-200 transition hover:bg-rose-500/20"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          Delete
                        </button>
                      </>
                    )}

                    {(b.status === 'completed' || b.status === 'expired') && (
                      <>
                        <button
                          type="button"
                          onClick={() =>
                            openCreateBuilder({
                              title: `${b.title.slice(0, 68)} (Copy)`,
                              message: b.message,
                              direct: b.directRecipients,
                              groups: b.groupRecipients,
                            })
                          }
                          className="inline-flex items-center gap-1 rounded-xl border border-zinc-700/80 bg-[#161622] px-3 py-1.5 text-xs font-medium text-zinc-200 transition hover:border-zinc-600"
                        >
                          <Copy className="h-3 w-3" />
                          {b.status === 'expired' ? 'Reschedule' : 'Duplicate'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleteTarget(b)}
                          className="inline-flex items-center gap-1 rounded-xl border border-rose-500/30 bg-rose-500/10 px-2.5 py-1.5 text-xs font-medium text-rose-200 transition hover:bg-rose-500/20"
                          aria-label={`Delete ${b.title}`}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </>
                    )}
                  </div>
                </div>

                {(b.status === 'sending' ||
                  b.status === 'paused' ||
                  b.status === 'completed') && (
                  <div className="mt-3 space-y-2 border-t border-zinc-800/75 pt-3">
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-800">
                      <div
                        className={`h-full rounded-full transition-all duration-500 ${
                          b.status === 'sending'
                            ? 'bg-emerald-500'
                            : b.status === 'paused'
                            ? 'bg-amber-500'
                            : 'bg-violet-500'
                        }`}
                        style={{ width: `${progressPct}%` }}
                      />
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-zinc-400">
                      <div className="flex flex-wrap items-center gap-3">
                        <span className="text-emerald-300">{sentCount} sent</span>
                        {skippedCount > 0 && (
                          <span className="text-zinc-300">{skippedCount} skipped</span>
                        )}
                        {failedCount > 0 && (
                          <span className="text-rose-300">{failedCount} failed</span>
                        )}
                        {(b.status === 'sending' || b.status === 'paused') && (
                          <span>{remainingCount} remaining</span>
                        )}
                      </div>

                      {(skippedCount > 0 || failedCount > 0) && (
                        <button
                          type="button"
                          onClick={() => setExpandedDetailsId(isExpanded ? null : b.id)}
                          className="inline-flex items-center gap-1 text-zinc-300 hover:text-white"
                        >
                          {isExpanded ? 'Hide details' : 'View details'}
                          {isExpanded ? (
                            <ChevronUp className="h-3 w-3" />
                          ) : (
                            <ChevronDown className="h-3 w-3" />
                          )}
                        </button>
                      )}
                    </div>

                    {isExpanded && (
                      <div className="max-h-40 space-y-1 overflow-y-auto rounded-xl border border-zinc-800/80 bg-[#0B0B12] p-2.5 text-[11px]">
                        {b.skippedItems.map((item, idx) => (
                          <div
                            key={`skip-${item.jid}-${idx}`}
                            className="flex items-center justify-between gap-2 text-zinc-400"
                          >
                            <span className="truncate">{item.name || item.jid}</span>
                            <span className="shrink-0 text-amber-200/85">{item.reason}</span>
                          </div>
                        ))}
                        {b.failedItems.map((item, idx) => (
                          <div
                            key={`fail-${item.jid}-${idx}`}
                            className="flex items-center justify-between gap-2 text-zinc-400"
                          >
                            <span className="truncate">{item.name || item.jid}</span>
                            <span className="shrink-0 text-rose-300">{item.reason}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Delete Caution Modal */}
      {deleteTarget && (
        <ModalPortal>
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-xs">
            <div className="w-full max-w-sm rounded-2xl border border-rose-500/35 bg-[#11111A] p-5 shadow-2xl">
              <div className="flex items-start gap-3">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-rose-500/15 text-rose-300">
                  <AlertTriangle className="h-5 w-5" />
                </div>
                <div className="space-y-1">
                  <h3 className="text-sm font-semibold text-zinc-100">Delete broadcast?</h3>
                  <p className="text-xs leading-relaxed text-zinc-400">
                    Are you sure you want to permanently remove{' '}
                    <span className="font-medium text-zinc-200">
                      &ldquo;{deleteTarget.title}&rdquo;
                    </span>{' '}
                    ({deleteTarget.totalSelected} recipients)? This cannot be undone.
                  </p>
                </div>
              </div>
              <div className="mt-5 flex items-center justify-end gap-2">
                <button
                  type="button"
                  disabled={deleting}
                  onClick={() => setDeleteTarget(null)}
                  className="rounded-xl border border-zinc-700 px-3.5 py-2 text-xs font-medium text-zinc-200 hover:bg-zinc-800/70"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={deleting}
                  onClick={() => void handleConfirmDelete()}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-rose-500 disabled:opacity-60"
                >
                  {deleting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  Delete Broadcast
                </button>
              </div>
            </div>
          </div>
        </ModalPortal>
      )}
    </div>
  );
});
