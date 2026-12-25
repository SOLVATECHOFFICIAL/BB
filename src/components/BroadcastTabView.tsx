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
  Sparkles,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { ModalPortal } from './ModalPortal';
import {
  BROADCAST_LOCK_BEFORE_MS,
  BROADCAST_MAX_MESSAGE_LEN,
  BROADCAST_MAX_RECIPIENTS,
  BROADCAST_MAX_TITLE_LEN,
  BROADCAST_OFFLINE_EXPIRE_MS,
  canResumeBroadcast,
  canSendBroadcastNow,
  estimateBroadcastDurationMs,
  findNextAvailableBroadcastSlot,
  formatBroadcastCountdown,
  formatBroadcastDurationLabel,
  formatWatShortTime,
  getBestRescheduleSlot,
  isBroadcastLockedForEdit,
  isoToWatDateTimeInput,
  normalizeBroadcastKey,
  renderBroadcastMessage,
  splitBroadcastRecipients,
  validateBroadcastScheduleTime,
  watDateTimeInputToIso,
  type BroadcastAudienceDirect,
  type BroadcastAudienceGroup,
  type BroadcastAudienceSnapshot,
  type BroadcastListResponse,
  type BroadcastRecipientItem,
  type BroadcastRecord,
} from '../utils/broadcast';

interface BroadcastTabViewProps {
  connected: boolean;
  authFetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
  onGoToPair: () => void;
}

type WizardStep = 1 | 2 | 3 | 4;

interface PendingBatch2Draft {
  title: string;
  message: string;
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

export const BroadcastTabView = memo(function BroadcastTabView({
  connected,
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

  // Server clock offset so countdowns & T-10s guard align accurately
  const serverOffsetRef = useRef(0);
  const [nowMs, setNowMs] = useState(() => Date.now());

  // Delete caution modal
  const [deleteTarget, setDeleteTarget] = useState<BroadcastRecord | null>(null);
  const [deleting, setDeleting] = useState(false);

  // Pending Batch 2 overflow kept strictly client-side until Batch 1 saves cleanly
  const [pendingBatch2, setPendingBatch2] = useState<PendingBatch2Draft | null>(null);
  const pendingSplitForWizardRef = useRef<PendingBatch2Draft | null>(null);

  // 4-step wizard state
  const [wizardOpen, setWizardOpen] = useState(false);
  const [wizardStep, setWizardStep] = useState<WizardStep>(1);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [audienceLoading, setAudienceLoading] = useState(false);
  const [audienceError, setAudienceError] = useState<string | null>(null);
  const [directList, setDirectList] = useState<BroadcastAudienceDirect[]>([]);
  const [groupList, setGroupList] = useState<BroadcastAudienceGroup[]>([]);

  const [directSearch, setDirectSearch] = useState('');
  const [directFilter, setDirectFilter] = useState<'all' | 'chatted' | 'selected'>('all');
  const [groupSearch, setGroupSearch] = useState('');
  const [groupFilter, setGroupFilter] = useState<'all' | 'open' | 'selected'>('all');

  const [selectedDirectMap, setSelectedDirectMap] = useState<Map<string, BroadcastRecipientItem>>(
    () => new Map()
  );
  const [selectedGroupMap, setSelectedGroupMap] = useState<Map<string, BroadcastRecipientItem>>(
    () => new Map()
  );

  const [title, setTitle] = useState('');
  const [message, setMessage] = useState('');
  const [scheduleMode, setScheduleMode] = useState<'schedule' | 'now'>('schedule');
  const [dateTimeInput, setDateTimeInput] = useState(() => isoToWatDateTimeInput(null));
  const [saving, setSaving] = useState(false);
  const [wizardError, setWizardError] = useState<string | null>(null);

  // AI template helper
  const [aiOpen, setAiOpen] = useState(false);
  const [aiPrompt, setAiPrompt] = useState('');
  const [aiTone, setAiTone] = useState<(typeof AI_TONES)[number]>('Warm');
  const [aiGenerating, setAiGenerating] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);

  // Test send to self
  const [testSending, setTestSending] = useState(false);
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

  // Gate 1s visual clock tick strictly on active countdowns / open edit or delete guard
  const needsSecondTick =
    hasTimedItems || Boolean(wizardOpen && editingId) || Boolean(deleteTarget);

  useEffect(() => {
    if (!needsSecondTick) return;
    const id = window.setInterval(() => {
      if (document.hidden) return;
      setNowMs(Date.now() + serverOffsetRef.current);
    }, 1_000);
    return () => window.clearInterval(id);
  }, [needsSecondTick]);

  // Enforce T-10s guard inside Edit mode — NEVER auto-save; discard draft and keep saved version
  useEffect(() => {
    if (!wizardOpen || !editingId) return;
    const target = broadcasts.find((b) => b.id === editingId);
    if (!target) return;
    if (isBroadcastLockedForEdit(target, nowMs)) {
      pendingSplitForWizardRef.current = null;
      setWizardOpen(false);
      setEditingId(null);
      setWizardError(null);
      setNoticeMsg(
        `"${target.title}" reached the 10-second pre-send window. Unsaved changes were discarded and the last saved version was kept.`
      );
    }
  }, [wizardOpen, editingId, broadcasts, nowMs]);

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

  const loadAudience = useCallback(async () => {
    setAudienceLoading(true);
    setAudienceError(null);
    try {
      const res = await authFetch('/api/broadcasts/audience?refresh=1');
      const body = (await res.json().catch(() => ({}))) as Partial<BroadcastAudienceSnapshot> & {
        error?: string;
      };
      if (!res.ok) {
        throw new Error(body.error || 'Could not load your WhatsApp chats and groups.');
      }
      setDirectList(Array.isArray(body.directChats) ? body.directChats : []);
      setGroupList(Array.isArray(body.groups) ? body.groups : []);
    } catch (err) {
      setAudienceError(
        err instanceof Error ? err.message : 'Could not load your WhatsApp chats and groups.'
      );
    } finally {
      setAudienceLoading(false);
    }
  }, [authFetch]);

  const openCreateWizard = useCallback(
    (prefill?: PendingBatch2Draft | { title?: string; message?: string; direct?: BroadcastRecipientItem[]; groups?: BroadcastRecipientItem[] }) => {
      pendingSplitForWizardRef.current = null;
      setEditingId(null);
      setWizardStep(1);
      setWizardError(null);
      setTestFeedback(null);
      setAiError(null);
      setAiOpen(false);
      setAiPrompt('');
      setDirectSearch('');
      setGroupSearch('');
      setDirectFilter('all');
      setGroupFilter('all');
      setScheduleMode('schedule');

      const nextDirect = new Map<string, BroadcastRecipientItem>();
      const nextGroup = new Map<string, BroadcastRecipientItem>();

      if (prefill) {
        setTitle(prefill.title || '');
        setMessage(prefill.message || '');
        const dArr = 'directRecipients' in prefill ? prefill.directRecipients : prefill.direct || [];
        const gArr = 'groupRecipients' in prefill ? prefill.groupRecipients : prefill.groups || [];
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
        setMessage('');
        const suggested = findNextAvailableBroadcastSlot({
          afterMs: nowMs + 5 * 60_000,
          existing: broadcasts,
          nowMs,
        });
        setDateTimeInput(isoToWatDateTimeInput(suggested));
      }

      setSelectedDirectMap(nextDirect);
      setSelectedGroupMap(nextGroup);
      setWizardOpen(true);
      void loadAudience();
    },
    [broadcasts, loadAudience, nowMs]
  );

  const openEditWizard = useCallback(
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
      setGroupSearch('');
      setDirectFilter('all');
      setGroupFilter('all');
      setScheduleMode('schedule');
      setTitle(record.title);
      setMessage(record.message);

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
      setWizardOpen(true);
      void loadAudience();
    },
    [broadcasts, loadAudience, nowMs]
  );

  const closeWizard = useCallback(() => {
    pendingSplitForWizardRef.current = null;
    setWizardOpen(false);
    setEditingId(null);
    setWizardError(null);
  }, []);

  // Merge live audience with any previously selected items so editing never silently drops selections
  const mergedDirectContacts = useMemo(() => {
    const map = new Map<string, BroadcastAudienceDirect>();
    for (const item of directList) {
      const k = normalizeBroadcastKey(item.jid);
      if (k) map.set(k, item);
    }
    for (const [k, saved] of selectedDirectMap.entries()) {
      if (!map.has(k)) {
        map.set(k, {
          jid: saved.jid,
          name: saved.name || saved.jid,
          phone: saved.subtitle || '',
          hasChatted: true,
        });
      }
    }
    return Array.from(map.values());
  }, [directList, selectedDirectMap]);

  const mergedGroups = useMemo(() => {
    const map = new Map<string, BroadcastAudienceGroup>();
    for (const g of groupList) {
      const k = normalizeBroadcastKey(g.jid);
      if (k) map.set(k, g);
    }
    for (const [k, saved] of selectedGroupMap.entries()) {
      if (!map.has(k)) {
        map.set(k, {
          jid: saved.jid,
          subject: saved.name || saved.jid,
          participantCount: 0,
          isAdmin: true,
          announce: false,
        });
      }
    }
    return Array.from(map.values());
  }, [groupList, selectedGroupMap]);

  const filteredDirectContacts = useMemo(() => {
    const q = directSearch.trim().toLowerCase();
    return mergedDirectContacts.filter((c) => {
      const key = normalizeBroadcastKey(c.jid);
      if (directFilter === 'chatted' && !c.hasChatted) return false;
      if (directFilter === 'selected' && !selectedDirectMap.has(key)) return false;
      if (!q) return true;
      return (
        c.name.toLowerCase().includes(q) ||
        c.phone.toLowerCase().includes(q) ||
        c.jid.toLowerCase().includes(q)
      );
    });
  }, [mergedDirectContacts, directSearch, directFilter, selectedDirectMap]);

  const filteredGroups = useMemo(() => {
    const q = groupSearch.trim().toLowerCase();
    return mergedGroups.filter((g) => {
      const key = normalizeBroadcastKey(g.jid);
      if (groupFilter === 'open' && g.announce && !g.isAdmin) return false;
      if (groupFilter === 'selected' && !selectedGroupMap.has(key)) return false;
      if (!q) return true;
      return g.subject.toLowerCase().includes(q) || g.jid.toLowerCase().includes(q);
    });
  }, [mergedGroups, groupSearch, groupFilter, selectedGroupMap]);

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

  const handleSelectAllDirect = useCallback(() => {
    setSelectedDirectMap((prev) => {
      const next = new Map(prev);
      for (const c of filteredDirectContacts) {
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
  }, [filteredDirectContacts]);

  const handleClearDirect = useCallback(() => {
    setSelectedDirectMap((prev) => {
      if (directSearch.trim() || directFilter !== 'all') {
        const next = new Map(prev);
        for (const c of filteredDirectContacts) {
          next.delete(normalizeBroadcastKey(c.jid));
        }
        return next;
      }
      return new Map();
    });
  }, [directSearch, directFilter, filteredDirectContacts]);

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
      pendingSplitForWizardRef.current = {
        title: title.trim() ? `${title.trim().slice(0, 68)} (Batch 2)` : 'Broadcast (Batch 2)',
        message,
        directRecipients: split.batch2Direct,
        groupRecipients: split.batch2Groups,
        suggestedIso,
      };
      setWizardError(null);
      setNoticeMsg(
        `Moved ${overflowCount} extra recipients to a Batch 2 draft. Finish saving this batch to schedule Batch 2.`
      );
    }
  }, [broadcasts, dateTimeInput, message, nowMs, selectedDirectMap, selectedGroupMap, title]);

  const handleGenerateAi = useCallback(async () => {
    const cleanPrompt = aiPrompt.trim();
    if (!cleanPrompt) {
      setAiError('Describe what you want to say first.');
      return;
    }
    setAiGenerating(true);
    setAiError(null);
    try {
      const res = await authFetch('/api/broadcasts/generate-template', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: cleanPrompt,
          tone: aiTone,
          directCount: directSelectedCount,
          groupCount: groupSelectedCount,
        }),
      });
      const body = (await res.json().catch(() => ({}))) as { message?: string; error?: string };
      if (!res.ok || !body.message) {
        throw new Error(body.error || 'Could not generate a message right now.');
      }
      setMessage(body.message.slice(0, BROADCAST_MAX_MESSAGE_LEN));
      setTestFeedback(null);
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'Could not generate a message right now.');
    } finally {
      setAiGenerating(false);
    }
  }, [aiPrompt, aiTone, authFetch, directSelectedCount, groupSelectedCount]);

  const handleSendTest = useCallback(async () => {
    if (!message.trim()) {
      setTestFeedback({ kind: 'err', text: 'Write a message first before sending a test.' });
      return;
    }
    setTestSending(true);
    setTestFeedback(null);
    try {
      const res = await authFetch('/api/broadcasts/test-send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message }),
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
      setTestSending(false);
    }
  }, [authFetch, message]);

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
  }, [scheduleMode, scheduleIso, broadcasts, editingId, nowMs]);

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
    if (!message.trim()) {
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
        message: message.trim(),
        directRecipients: Array.from(selectedDirectMap.values()),
        groupRecipients: Array.from(selectedGroupMap.values()),
        ...(scheduleMode === 'now'
          ? { sendNow: true }
          : { scheduledAt: scheduleIso }),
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
          setWizardOpen(false);
          setEditingId(null);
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

      // Only promote the Batch 2 draft AFTER Batch 1 has saved successfully on the server
      const splitDraft = pendingSplitForWizardRef.current;
      pendingSplitForWizardRef.current = null;
      if (splitDraft) {
        const nextSuggested = findNextAvailableBroadcastSlot({
          afterMs: (scheduleIso ? Date.parse(scheduleIso) : nowMs) + 30 * 60_000,
          existing: (body.broadcasts ?? []) as BroadcastRecord[],
          nowMs,
        });
        setPendingBatch2({
          ...splitDraft,
          title: title.trim() ? `${title.trim().slice(0, 68)} (Batch 2)` : splitDraft.title,
          message: message.trim() || splitDraft.message,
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

      setWizardOpen(false);
      setEditingId(null);
    } catch (err) {
      setWizardError(err instanceof Error ? err.message : 'Could not save broadcast.');
    } finally {
      setSaving(false);
    }
  }, [
    applyListResponse,
    authFetch,
    editingId,
    fetchBroadcasts,
    isOverCap,
    message,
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

  const canGoNextFromStep1 = !isOverCap;
  const canGoNextFromStep2 = totalSelected > 0 && !isOverCap;
  const canGoNextFromStep3 = message.trim().length > 0;

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="rounded-2xl border border-zinc-800/85 bg-[#101018] p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <h2 className="text-lg font-semibold tracking-tight text-zinc-100">Broadcast</h2>
            <p className="text-xs text-zinc-400">
              Schedule messages to your chats &amp; groups — up to {BROADCAST_MAX_RECIPIENTS}{' '}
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
              onClick={() => openCreateWizard()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-violet-600 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-violet-500"
            >
              <Plus className="h-3.5 w-3.5" />
              New Broadcast
            </button>
          </div>
        </div>

        {!connected && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2.5 text-xs text-amber-200">
            <span>Connect your WhatsApp bot to send broadcasts and load live chats/groups.</span>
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

      {/* Notices & errors */}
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

      {/* Pending Batch 2 draft */}
      {pendingBatch2 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-indigo-500/35 bg-indigo-500/10 p-4">
          <div className="space-y-0.5">
            <p className="text-sm font-semibold text-indigo-100">
              {pendingBatch2.title} ready to schedule
            </p>
            <p className="text-xs text-indigo-200/80">
              {pendingBatch2.directRecipients.length} 1v1 chats ·{' '}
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
                openCreateWizard(draft);
              }}
              className="rounded-xl bg-indigo-500 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-400"
            >
              Schedule Batch 2
            </button>
          </div>
        </div>
      )}

      {/* List */}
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
            Select your 1v1 chats and groups, write your message or draft it with AI, and schedule
            it up to 30 days ahead.
          </p>
          <button
            type="button"
            onClick={() => openCreateWizard()}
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
              queueTotal > 0 ? Math.min(100, Math.round(((sentCount + failedCount) / queueTotal) * 100)) : 0;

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
                      {b.directRecipients.length} 1v1 · {b.groupRecipients.length} groups
                      {b.scheduledAt && b.status === 'scheduled'
                        ? ` · ${formatWatShortTime(schedMs)}`
                        : ''}
                      {b.status === 'scheduled'
                        ? ` · ${formatBroadcastDurationLabel(estimateBroadcastDurationMs(b.totalSelected))} est.`
                        : ''}
                      {offlineExpiresInMs !== null && offlineExpiresInMs > 0
                        ? ` · Reconnect within ${Math.max(1, Math.ceil(offlineExpiresInMs / 3_600_000))}h`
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
                          title={!connected ? 'Connect WhatsApp first' : !sendNowCheck.ok ? sendNowCheck.error : 'Start sending immediately'}
                          onClick={() => void handleAction(b.id, 'send-now')}
                          className="inline-flex items-center gap-1 rounded-xl bg-violet-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-violet-500 disabled:cursor-not-allowed disabled:opacity-45"
                        >
                          <Send className="h-3 w-3" />
                          Send Now
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => openEditWizard(b)}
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
                            title={!connected ? 'Reconnect WhatsApp to resume' : 'Continue sending remaining recipients'}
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
                                  openEditWizard(b, {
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
                            openCreateWizard({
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

                {/* Progress bar for active, paused, completed */}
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

      {/* 4-Step Broadcast Wizard Modal */}
      {wizardOpen && (
        <ModalPortal>
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-3 sm:p-5 backdrop-blur-xs">
            <div className="flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-zinc-800 bg-[#0F0F17] shadow-2xl">
              {/* Wizard header */}
              <div className="flex items-center justify-between border-b border-zinc-800/85 px-4 py-3.5 sm:px-5">
                <div>
                  <h3 className="text-sm font-semibold text-zinc-100">
                    {editingId ? 'Edit Broadcast' : 'New Broadcast'}
                  </h3>
                  <p className="text-[11px] text-zinc-400">
                    Step {wizardStep} of 4 ·{' '}
                    {wizardStep === 1
                      ? 'Select 1v1 chats'
                      : wizardStep === 2
                      ? 'Select groups'
                      : wizardStep === 3
                      ? 'Write or generate message'
                      : 'Title & schedule time'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={closeWizard}
                  className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
                  aria-label="Close wizard"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              {/* Step indicator */}
              <div className="grid grid-cols-4 border-b border-zinc-800/75 bg-[#0C0C13] text-[11px]">
                {(
                  [
                    { n: 1, label: '1v1 Chats' },
                    { n: 2, label: 'Groups' },
                    { n: 3, label: 'Message' },
                    { n: 4, label: 'Schedule' },
                  ] as const
                ).map((s) => (
                  <button
                    key={s.n}
                    type="button"
                    disabled={s.n > wizardStep && isOverCap}
                    onClick={() => {
                      if (s.n <= wizardStep) setWizardStep(s.n);
                    }}
                    className={`flex items-center justify-center gap-1.5 py-2.5 font-medium transition ${
                      wizardStep === s.n
                        ? 'border-b-2 border-violet-500 text-violet-200'
                        : wizardStep > s.n
                        ? 'text-emerald-300/90 hover:text-emerald-200'
                        : 'text-zinc-500'
                    }`}
                  >
                    {wizardStep > s.n ? (
                      <Check className="h-3 w-3" />
                    ) : (
                      <span>{s.n}.</span>
                    )}
                    <span className="truncate">{s.label}</span>
                  </button>
                ))}
              </div>

              {/* Wizard body */}
              <div className="flex-1 overflow-y-auto px-4 py-4 sm:px-5">
                {/* Persistent recipient capacity meter on steps 1 & 2 */}
                {(wizardStep === 1 || wizardStep === 2) && (
                  <div
                    className={`mb-3 rounded-xl border px-3 py-2.5 text-xs ${
                      isOverCap
                        ? 'border-rose-500/40 bg-rose-500/10 text-rose-200'
                        : 'border-zinc-800 bg-[#14141F] text-zinc-300'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span>
                        <strong className={isOverCap ? 'text-rose-100' : 'text-zinc-100'}>
                          {totalSelected}
                        </strong>{' '}
                        / {BROADCAST_MAX_RECIPIENTS} selected ({directSelectedCount} 1v1 ·{' '}
                        {groupSelectedCount} groups)
                      </span>
                      <span className="text-[11px] opacity-80">
                        {formatBroadcastDurationLabel(estDurationMs)} est.
                      </span>
                    </div>
                    {isOverCap && (
                      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-rose-500/25 pt-2">
                        <span className="text-[11px]">
                          Over the {BROADCAST_MAX_RECIPIENTS}-recipient batch cap by{' '}
                          {totalSelected - BROADCAST_MAX_RECIPIENTS}. Uncheck extras or split into
                          Batch 2.
                        </span>
                        <button
                          type="button"
                          onClick={handleSplitOverflow}
                          className="rounded-lg bg-rose-500 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-rose-400"
                        >
                          Split into Batch 2
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {wizardStep === 1 && (
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <div className="relative flex-1 min-w-[180px]">
                        <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
                        <input
                          type="text"
                          value={directSearch}
                          onChange={(e) => setDirectSearch(e.target.value)}
                          placeholder="Search name or phone..."
                          className="w-full rounded-xl border border-zinc-800 bg-[#14141F] py-2 pl-8 pr-3 text-xs text-zinc-100 placeholder:text-zinc-500"
                        />
                      </div>
                      <button
                        type="button"
                        onClick={handleSelectAllDirect}
                        className="rounded-xl border border-zinc-700 bg-[#161622] px-2.5 py-2 text-[11px] font-medium text-zinc-200 hover:border-zinc-600"
                      >
                        Select All
                      </button>
                      <button
                        type="button"
                        onClick={handleClearDirect}
                        className="rounded-xl border border-zinc-800 px-2.5 py-2 text-[11px] font-medium text-zinc-400 hover:text-zinc-200"
                      >
                        Clear
                      </button>
                    </div>

                    <div className="flex items-center gap-1.5 text-[11px]">
                      {(['all', 'chatted', 'selected'] as const).map((f) => (
                        <button
                          key={f}
                          type="button"
                          onClick={() => setDirectFilter(f)}
                          className={`rounded-lg px-2.5 py-1 capitalize transition ${
                            directFilter === f
                              ? 'bg-violet-600/25 text-violet-200'
                              : 'bg-zinc-900 text-zinc-400 hover:text-zinc-200'
                          }`}
                        >
                          {f}
                        </button>
                      ))}
                      <button
                        type="button"
                        onClick={() => void loadAudience()}
                        className="ml-auto inline-flex items-center gap-1 text-zinc-400 hover:text-zinc-200"
                      >
                        <RefreshCw className={`h-3 w-3 ${audienceLoading ? 'animate-spin' : ''}`} />
                        Reload
                      </button>
                    </div>

                    {audienceError && (
                      <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
                        {audienceError}
                      </div>
                    )}

                    {audienceLoading && mergedDirectContacts.length === 0 ? (
                      <div className="flex items-center justify-center py-10 text-xs text-zinc-400">
                        <Loader2 className="mr-2 h-4 w-4 animate-spin text-violet-400" />
                        Loading your chats...
                      </div>
                    ) : filteredDirectContacts.length === 0 ? (
                      <div className="rounded-xl border border-zinc-800/80 bg-[#12121B] py-10 text-center text-xs text-zinc-400">
                        <MessageSquare className="mx-auto mb-2 h-5 w-5 text-zinc-500" />
                        No 1v1 chats found yet. You can skip ahead and select groups.
                      </div>
                    ) : (
                      <div className="max-h-72 divide-y divide-zinc-800/70 overflow-y-auto rounded-xl border border-zinc-800/85 bg-[#12121B]">
                        {filteredDirectContacts.map((c) => {
                          const key = normalizeBroadcastKey(c.jid);
                          const checked = selectedDirectMap.has(key);
                          return (
                            <label
                              key={key}
                              className="flex cursor-pointer items-center justify-between gap-3 px-3 py-2.5 text-xs transition hover:bg-zinc-800/40"
                            >
                              <div className="flex min-w-0 items-center gap-2.5">
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() => toggleDirect(c)}
                                  className="h-4 w-4 rounded border-zinc-600 bg-zinc-900 text-violet-600 accent-violet-600"
                                />
                                <div className="min-w-0">
                                  <p className="truncate font-medium text-zinc-100">
                                    {c.name || c.phone || c.jid}
                                  </p>
                                  {c.phone && c.name && c.name !== c.phone && (
                                    <p className="truncate text-[11px] text-zinc-500">{c.phone}</p>
                                  )}
                                </div>
                              </div>
                              {c.hasChatted && (
                                <span className="shrink-0 text-[10px] font-medium text-emerald-300/85">
                                  Chatted
                                </span>
                              )}
                            </label>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}

                {wizardStep === 2 && (
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <div className="relative flex-1 min-w-[180px]">
                        <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
                        <input
                          type="text"
                          value={groupSearch}
                          onChange={(e) => setGroupSearch(e.target.value)}
                          placeholder="Search groups..."
                          className="w-full rounded-xl border border-zinc-800 bg-[#14141F] py-2 pl-8 pr-3 text-xs text-zinc-100 placeholder:text-zinc-500"
                        />
                      </div>
                      <button
                        type="button"
                        onClick={handleSelectAllGroups}
                        className="rounded-xl border border-zinc-700 bg-[#161622] px-2.5 py-2 text-[11px] font-medium text-zinc-200 hover:border-zinc-600"
                      >
                        Select All
                      </button>
                      <button
                        type="button"
                        onClick={handleClearGroups}
                        className="rounded-xl border border-zinc-800 px-2.5 py-2 text-[11px] font-medium text-zinc-400 hover:text-zinc-200"
                      >
                        Clear
                      </button>
                    </div>

                    <div className="flex items-center gap-1.5 text-[11px]">
                      {(['all', 'open', 'selected'] as const).map((f) => (
                        <button
                          key={f}
                          type="button"
                          onClick={() => setGroupFilter(f)}
                          className={`rounded-lg px-2.5 py-1 capitalize transition ${
                            groupFilter === f
                              ? 'bg-violet-600/25 text-violet-200'
                              : 'bg-zinc-900 text-zinc-400 hover:text-zinc-200'
                          }`}
                        >
                          {f === 'open' ? 'Can Send' : f}
                        </button>
                      ))}
                      <span className="ml-auto text-[10px] text-zinc-500">
                        Restricted groups auto-skip at send time
                      </span>
                    </div>

                    {filteredGroups.length === 0 ? (
                      <div className="rounded-xl border border-zinc-800/80 bg-[#12121B] py-10 text-center text-xs text-zinc-400">
                        <Users className="mx-auto mb-2 h-5 w-5 text-zinc-500" />
                        No groups found. Make sure WhatsApp is connected.
                      </div>
                    ) : (
                      <div className="max-h-72 divide-y divide-zinc-800/70 overflow-y-auto rounded-xl border border-zinc-800/85 bg-[#12121B]">
                        {filteredGroups.map((g) => {
                          const key = normalizeBroadcastKey(g.jid);
                          const checked = selectedGroupMap.has(key);
                          const locked = g.announce && !g.isAdmin;
                          return (
                            <label
                              key={key}
                              className="flex cursor-pointer items-center justify-between gap-3 px-3 py-2.5 text-xs transition hover:bg-zinc-800/40"
                            >
                              <div className="flex min-w-0 items-center gap-2.5">
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() => toggleGroup(g)}
                                  className="h-4 w-4 rounded border-zinc-600 bg-zinc-900 text-violet-600 accent-violet-600"
                                />
                                <div className="min-w-0">
                                  <p className="truncate font-medium text-zinc-100">{g.subject}</p>
                                  <p className="text-[11px] text-zinc-500">
                                    {g.participantCount} members
                                    {locked ? ' · Admins only' : g.isAdmin ? ' · Admin' : ''}
                                  </p>
                                </div>
                              </div>
                              {locked && (
                                <span className="shrink-0 text-[10px] font-medium text-amber-300/85">
                                  Auto-skip
                                </span>
                              )}
                            </label>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}

                {wizardStep === 3 && (
                  <div className="space-y-3">
                    {/* Optional AI helper */}
                    <div className="rounded-xl border border-violet-500/25 bg-violet-500/5 p-3">
                      <button
                        type="button"
                        onClick={() => setAiOpen((v) => !v)}
                        className="flex w-full items-center justify-between text-xs font-medium text-violet-200"
                      >
                        <span className="inline-flex items-center gap-1.5">
                          <Sparkles className="h-3.5 w-3.5" />
                          Write with AI (optional)
                        </span>
                        {aiOpen ? (
                          <ChevronUp className="h-3.5 w-3.5" />
                        ) : (
                          <ChevronDown className="h-3.5 w-3.5" />
                        )}
                      </button>

                      {aiOpen && (
                        <div className="mt-3 space-y-2.5 border-t border-violet-500/20 pt-3">
                          <input
                            type="text"
                            value={aiPrompt}
                            onChange={(e) => setAiPrompt(e.target.value)}
                            placeholder="e.g. Happy New Year greeting thanking everyone for a great year"
                            className="w-full rounded-xl border border-zinc-800 bg-[#12121B] px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-500"
                          />
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-1">
                              {AI_TONES.map((tone) => (
                                <button
                                  key={tone}
                                  type="button"
                                  onClick={() => setAiTone(tone)}
                                  className={`rounded-lg px-2 py-1 text-[11px] transition ${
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
                              className="inline-flex items-center gap-1.5 rounded-xl bg-violet-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-violet-500 disabled:opacity-60"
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

                    {/* Message editor */}
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <label className="text-xs font-medium text-zinc-200">
                          Message Template
                        </label>
                        <div className="flex items-center gap-1.5 text-[11px]">
                          <button
                            type="button"
                            onClick={() => setMessage((m) => `${m}${m && !m.endsWith(' ') ? ' ' : ''}{name}`)}
                            className="rounded-md border border-zinc-700 bg-zinc-900 px-1.5 py-0.5 text-zinc-300 hover:text-white"
                          >
                            + {'{name}'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setMessage((m) => `${m}${m && !m.endsWith(' ') ? ' ' : ''}{group}`)}
                            className="rounded-md border border-zinc-700 bg-zinc-900 px-1.5 py-0.5 text-zinc-300 hover:text-white"
                          >
                            + {'{group}'}
                          </button>
                        </div>
                      </div>
                      <textarea
                        rows={6}
                        maxLength={BROADCAST_MAX_MESSAGE_LEN}
                        value={message}
                        onChange={(e) => {
                          setMessage(e.target.value);
                          setTestFeedback(null);
                        }}
                        placeholder="Type your broadcast message here, or use Write with AI above and edit it to your style..."
                        className="w-full rounded-xl border border-zinc-800 bg-[#12121B] p-3 text-xs leading-relaxed text-zinc-100 placeholder:text-zinc-500"
                      />
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-zinc-500">
                        <span>
                          {message.length} / {BROADCAST_MAX_MESSAGE_LEN}
                        </span>
                        <button
                          type="button"
                          disabled={testSending || !connected || !message.trim()}
                          onClick={() => void handleSendTest()}
                          className="inline-flex items-center gap-1 rounded-lg border border-zinc-700 bg-[#161622] px-2.5 py-1 text-[11px] font-medium text-zinc-200 hover:border-zinc-600 disabled:opacity-45"
                        >
                          {testSending ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : (
                            <Send className="h-3 w-3" />
                          )}
                          Send Test to Me
                        </button>
                      </div>
                      {testFeedback && (
                        <p
                          className={`text-[11px] ${
                            testFeedback.kind === 'ok' ? 'text-emerald-300' : 'text-rose-300'
                          }`}
                        >
                          {testFeedback.text}
                        </p>
                      )}
                    </div>

                    {/* Preview */}
                    {message.trim() && (
                      <div className="space-y-2 rounded-xl border border-zinc-800/80 bg-[#12121B] p-3">
                        <p className="text-[11px] font-medium text-zinc-400">Preview</p>
                        {directSelectedCount > 0 && (
                          <div className="rounded-lg bg-zinc-900/90 px-3 py-2 text-xs whitespace-pre-wrap text-zinc-200">
                            <span className="mb-1 block text-[10px] font-medium text-violet-300">
                              1v1 · {sampleDirectName}
                            </span>
                            {renderBroadcastMessage(message, {
                              kind: 'direct',
                              name: sampleDirectName,
                            })}
                          </div>
                        )}
                        {groupSelectedCount > 0 && (
                          <div className="rounded-lg bg-zinc-900/90 px-3 py-2 text-xs whitespace-pre-wrap text-zinc-200">
                            <span className="mb-1 block text-[10px] font-medium text-indigo-300">
                              Group · {sampleGroupName}
                            </span>
                            {renderBroadcastMessage(message, {
                              kind: 'group',
                              name: sampleGroupName,
                            })}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {wizardStep === 4 && (
                  <div className="space-y-4">
                    <div className="space-y-1.5">
                      <label className="text-xs font-medium text-zinc-200">Broadcast Title</label>
                      <input
                        type="text"
                        maxLength={BROADCAST_MAX_TITLE_LEN}
                        value={title}
                        onChange={(e) => setTitle(e.target.value)}
                        placeholder="e.g. New Year Greeting"
                        className="w-full rounded-xl border border-zinc-800 bg-[#12121B] px-3 py-2.5 text-xs text-zinc-100 placeholder:text-zinc-500"
                      />
                    </div>

                    {!editingId && (
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => setScheduleMode('schedule')}
                          className={`flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2.5 text-xs font-medium transition ${
                            scheduleMode === 'schedule'
                              ? 'border-violet-500/60 bg-violet-500/15 text-violet-100'
                              : 'border-zinc-800 bg-[#12121B] text-zinc-400 hover:text-zinc-200'
                          }`}
                        >
                          <CalendarClock className="h-3.5 w-3.5" />
                          Schedule for later
                        </button>
                        <button
                          type="button"
                          onClick={() => setScheduleMode('now')}
                          className={`flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2.5 text-xs font-medium transition ${
                            scheduleMode === 'now'
                              ? 'border-violet-500/60 bg-violet-500/15 text-violet-100'
                              : 'border-zinc-800 bg-[#12121B] text-zinc-400 hover:text-zinc-200'
                          }`}
                        >
                          <Send className="h-3.5 w-3.5" />
                          Send Now
                        </button>
                      </div>
                    )}

                    {scheduleMode === 'schedule' && (
                      <div className="space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <label className="text-xs font-medium text-zinc-200">
                            Date &amp; Time (WAT · UTC+1)
                          </label>
                          <button
                            type="button"
                            onClick={handleUseNextOpenSlot}
                            className="text-[11px] font-medium text-violet-300 hover:text-violet-200"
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
                          className="w-full rounded-xl border border-zinc-800 bg-[#12121B] px-3 py-2.5 text-xs text-zinc-100"
                        />
                        <p className="text-[11px] text-zinc-500">
                          Up to 30 days ahead · Minimum 30 minutes apart from other schedules.
                        </p>
                      </div>
                    )}

                    {!scheduleValidation.ok && (
                      <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
                        {scheduleValidation.error}
                      </div>
                    )}

                    <div className="space-y-1.5 rounded-xl border border-zinc-800/85 bg-[#12121B] p-3.5 text-xs">
                      <p className="font-semibold text-zinc-200">Summary</p>
                      <div className="flex justify-between text-zinc-400">
                        <span>Recipients</span>
                        <span className="text-zinc-200">
                          {totalSelected} total ({directSelectedCount} 1v1 · {groupSelectedCount}{' '}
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
                  <div className="mt-3 rounded-xl border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
                    {wizardError}
                  </div>
                )}
              </div>

              {/* Wizard footer */}
              <div className="flex items-center justify-between border-t border-zinc-800/85 bg-[#0C0C13] px-4 py-3 sm:px-5">
                <button
                  type="button"
                  onClick={() => {
                    if (wizardStep === 1) {
                      closeWizard();
                    } else {
                      setWizardError(null);
                      setWizardStep((s) => (s - 1) as WizardStep);
                    }
                  }}
                  className="inline-flex items-center gap-1 rounded-xl border border-zinc-700/80 px-3.5 py-2 text-xs font-medium text-zinc-200 hover:bg-zinc-800/70"
                >
                  {wizardStep === 1 ? (
                    'Cancel'
                  ) : (
                    <>
                      <ArrowLeft className="h-3.5 w-3.5" />
                      Back
                    </>
                  )}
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
                    }}
                    className="inline-flex items-center gap-1 rounded-xl bg-violet-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-violet-500 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    Next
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
                    className="inline-flex items-center gap-1.5 rounded-xl bg-violet-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-violet-500 disabled:cursor-not-allowed disabled:opacity-45"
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
          </div>
        </ModalPortal>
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
                    <span className="font-medium text-zinc-200">&ldquo;{deleteTarget.title}&rdquo;</span>{' '}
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
