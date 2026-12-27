import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Database,
  Loader2,
  PauseCircle,
  Play,
  RefreshCw,
  ShieldOff,
  Unlink,
  UserX,
  Wifi,
  Clock,
} from 'lucide-react';
import type {
  ConnectingEntryStatus,
  ConnectingQueueSnapshot,
} from '../utils/connectingQueue';

interface ConnectingApiResponse extends ConnectingQueueSnapshot {
  running?: boolean;
  freeAccessActive?: boolean;
  freeAccessTitle?: string | null;
  syncedAt?: string;
}

interface ConnectingTabViewProps {
  authFetch: (input: string, init?: RequestInit) => Promise<Response>;
}

type FilterKey =
  | 'all'
  | 'active_queue'
  | 'connected'
  | 'paused'
  | 'needs_attention'
  | 'logged_out'
  | 'eliminated_no_license'
  | 'eliminated_suspended'
  | 'eliminated_never_linked';

function buildSnapshotSignature(snap: ConnectingApiResponse): string {
  const c = snap.counts;
  const userKey = snap.users
    .map(
      (u) =>
        `${u.uid}:${u.status}:${u.attemptsInPass}:${u.totalAttempts}:${u.lastError ?? ''}:${u.connectedAt ?? ''}:${u.providerMismatch ?? ''}:${u.priority ? 1 : 0}`
    )
    .join('|');
  return `${snap.running ? 1 : 0}|${snap.phase}|${snap.passNumber}|${snap.totalUsers}|${snap.processedCount}|${snap.freeAccessActive ? 1 : 0}|${c.connected},${c.waiting},${c.connecting},${c.paused},${c.needsAttention},${c.loggedOut},${c.eliminatedNoLicense},${c.eliminatedSuspended},${c.eliminatedNeverLinked}|${userKey}`;
}

function statusMeta(status: ConnectingEntryStatus): {
  label: string;
  color: string;
  dot: string;
} {
  switch (status) {
    case 'connected':
      return {
        label: 'Connected',
        color: 'text-emerald-300 bg-emerald-500/12 border-emerald-500/25',
        dot: 'bg-emerald-400',
      };
    case 'connecting':
      return {
        label: 'Connecting…',
        color: 'text-[#C4B5FD] bg-[#8B5CF6]/15 border-[#8B5CF6]/35',
        dot: 'bg-[#A78BFA] animate-pulse',
      };
    case 'waiting':
      return {
        label: 'Waiting',
        color: 'text-sky-300 bg-sky-500/12 border-sky-500/25',
        dot: 'bg-sky-400',
      };
    case 'paused':
      return {
        label: 'Paused · Will retry',
        color: 'text-amber-300 bg-amber-500/12 border-amber-500/25',
        dot: 'bg-amber-400',
      };
    case 'needs_attention':
      return {
        label: 'Needs attention · Stopped',
        color: 'text-rose-300 bg-rose-500/15 border-rose-500/35',
        dot: 'bg-rose-400',
      };
    case 'logged_out':
      return {
        label: 'Logged out on WhatsApp',
        color: 'text-rose-300 bg-rose-500/12 border-rose-500/25',
        dot: 'bg-rose-400',
      };
    case 'eliminated_no_license':
      return {
        label: 'No license',
        color: 'text-zinc-400 bg-zinc-800/70 border-zinc-700',
        dot: 'bg-zinc-500',
      };
    case 'eliminated_suspended':
      return {
        label: 'Suspended',
        color: 'text-orange-300/90 bg-orange-500/10 border-orange-500/25',
        dot: 'bg-orange-400',
      };
    case 'eliminated_never_linked':
      return {
        label: 'Never linked',
        color: 'text-zinc-400 bg-zinc-800/70 border-zinc-700',
        dot: 'bg-zinc-500',
      };
  }
}

export const ConnectingTabView: React.FC<ConnectingTabViewProps> = ({ authFetch }) => {
  const [data, setData] = useState<ConnectingApiResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [restarting, setRestarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<FilterKey>('all');
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [syncPulse, setSyncPulse] = useState(false);
  const [diagLoadingUid, setDiagLoadingUid] = useState<string | null>(null);
  const [diagByUid, setDiagByUid] = useState<
    Record<
      string,
      {
        ok: boolean;
        summary: string;
      }
    >
  >({});

  const checkBackupDiagnostic = useCallback(
    async (uid: string) => {
      setDiagLoadingUid(uid);
      try {
        const res = await authFetch(`/api/admin/workers/backup-diagnostic/${encodeURIComponent(uid)}`);
        const json = (await res.json().catch(() => ({}))) as {
          error?: string;
          provider?: string;
          objectCount?: number;
          totalSizeMb?: number;
          latestSizeMb?: number | null;
          newestVersion?: number | null;
          hasLatestObject?: boolean;
          metadata?: {
            backupStatus?: string | null;
            backupVersion?: number;
            sessionRevoked?: boolean;
          } | null;
        };
        if (!res.ok) {
          setDiagByUid((prev) => ({
            ...prev,
            [uid]: { ok: false, summary: json.error || 'Backup check failed.' },
          }));
          return;
        }
        const count = Number(json.objectCount ?? 0);
        if (count === 0) {
          setDiagByUid((prev) => ({
            ...prev,
            [uid]: {
              ok: false,
              summary: `No backup files found in ${json.provider || 'storage'}. User needs to pair fresh once.`,
            },
          }));
          return;
        }
        const parts = [
          `${count} file${count === 1 ? '' : 's'}`,
          `${json.totalSizeMb ?? 0} MB total`,
        ];
        if (json.latestSizeMb !== null && json.latestSizeMb !== undefined) {
          parts.push(`latest ${json.latestSizeMb} MB`);
        }
        if (json.newestVersion) {
          parts.push(`v${json.newestVersion}`);
        }
        parts.push(json.hasLatestObject ? 'latest ptr OK' : 'latest ptr missing');
        if (json.metadata?.sessionRevoked) {
          parts.push('revoked');
        }
        setDiagByUid((prev) => ({
          ...prev,
          [uid]: { ok: true, summary: parts.join(' · ') },
        }));
      } catch (err) {
        setDiagByUid((prev) => ({
          ...prev,
          [uid]: {
            ok: false,
            summary: err instanceof Error ? err.message : 'Backup check failed.',
          },
        }));
      } finally {
        setDiagLoadingUid((cur) => (cur === uid ? null : cur));
      }
    },
    [authFetch]
  );

  const applySnapshotIfChanged = useCallback((next: ConnectingApiResponse) => {
    setData((prev) => {
      if (prev && buildSnapshotSignature(prev) === buildSnapshotSignature(next)) {
        return prev;
      }
      return next;
    });
    setError(null);
    setLoading(false);
  }, []);

  const fetchStatus = useCallback(
    async (silent = false) => {
      if (!silent) {
        setLoading((prev) => prev);
      }
      try {
        const res = await authFetch(`/api/admin/connecting-status?t=${Date.now()}`, {
          cache: 'no-store',
        });
        if (!res.ok) {
          const errBody = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(errBody.error || 'Could not load connecting queue.');
        }
        const json = (await res.json()) as ConnectingApiResponse;
        applySnapshotIfChanged(json);
        setLastSyncedAt(json.syncedAt || new Date().toISOString());
        setSyncPulse((p) => !p);
      } catch (err) {
        if (!silent) {
          const raw = err instanceof Error ? err.message : 'Failed to load queue status.';
          const friendly = /failed to fetch|load failed|networkerror/i.test(raw)
            ? 'Unable to reach the server right now. Check your connection and tap Refresh.'
            : raw;
          setError(friendly);
        }
        setLoading(false);
      }
    },
    [authFetch, applySnapshotIfChanged]
  );

  useEffect(() => {
    // Purge any legacy cached queue snapshot immediately
    try {
      sessionStorage.removeItem('phantom_admin_connecting_queue_v1');
      localStorage.removeItem('phantom_admin_connecting_queue_v1');
    } catch {
      // Ignore storage access errors
    }
    let cancelled = false;
    let inFlight = false;

    const tick = async (silent: boolean) => {
      if (cancelled || inFlight) return;
      inFlight = true;
      try {
        await fetchStatus(silent);
      } finally {
        inFlight = false;
      }
    };

    void tick(false);

    const onLiveQueue = (event: Event) => {
      const detail = (event as CustomEvent<ConnectingApiResponse>).detail;
      if (detail && Array.isArray(detail.users)) {
        applySnapshotIfChanged(detail);
      }
    };
    window.addEventListener('phantom:connecting-queue', onLiveQueue);

    const timer = setInterval(() => {
      if (!document.hidden) void tick(true);
    }, 1000);

    return () => {
      cancelled = true;
      window.removeEventListener('phantom:connecting-queue', onLiveQueue);
      clearInterval(timer);
    };
  }, [fetchStatus, applySnapshotIfChanged]);

  const handleRestartQueue = async () => {
    setRestarting(true);
    setError(null);
    try {
      const res = await authFetch('/api/admin/connecting-queue/restart', {
        method: 'POST',
      });
      if (!res.ok) {
        const errBody = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(errBody.error || 'Could not restart queue.');
      }
      const json = (await res.json()) as ConnectingApiResponse;
      applySnapshotIfChanged(json);
    } catch (err) {
      const raw = err instanceof Error ? err.message : 'Failed to restart queue.';
      setError(
        /failed to fetch|load failed|networkerror/i.test(raw)
          ? 'Unable to reach the server right now. Check your connection and try again.'
          : raw
      );
    } finally {
      setRestarting(false);
    }
  };

  const activeUsers = useMemo(() => {
    if (!data) return [];
    const activeIds =
      Array.isArray(data.activeUids) && data.activeUids.length > 0
        ? new Set(data.activeUids)
        : data.currentUid
          ? new Set([data.currentUid])
          : null;
    if (activeIds) {
      return data.users.filter((u) => activeIds.has(u.uid) || u.status === 'connecting');
    }
    return data.users.filter((u) => u.status === 'connecting');
  }, [data]);

  const filteredUsers = useMemo(() => {
    if (!data) return [];
    const list = data.users.filter((u) => {
      if (filter === 'all') return true;
      if (filter === 'active_queue') return u.status === 'connecting' || u.status === 'waiting';
      return u.status === filter;
    });
    const priority: Record<ConnectingEntryStatus, number> = {
      connecting: 0,
      waiting: 1,
      paused: 2,
      needs_attention: 3,
      logged_out: 4,
      connected: 5,
      eliminated_suspended: 6,
      eliminated_no_license: 7,
      eliminated_never_linked: 8,
    };
    return [...list].sort((a, b) => priority[a.status] - priority[b.status]);
  }, [data, filter]);

  const total = data?.totalUsers ?? 0;
  const processed = data?.processedCount ?? 0;
  const pct = total > 0 ? Math.min(100, Math.round((processed / total) * 100)) : 0;

  const concurrency = data?.concurrency ?? 3;
  const maxPasses = data?.maxPasses ?? 3;
  const passTimeoutText = (data?.passNumber ?? 1) <= 1 ? '75s wait' : '2m wait';
  const phaseLabel =
    data?.phase === 'eliminating'
      ? 'Checking licenses & eliminating inactive accounts…'
      : data?.phase === 'connecting'
      ? `Connecting up to ${concurrency} at a time · Pass ${data.passNumber} of ${maxPasses} (${passTimeoutText})`
      : data?.phase === 'cooling_down'
      ? `Waiting briefly before retry Pass ${data.passNumber + 1} of ${maxPasses}`
      : data?.phase === 'completed'
      ? 'Queue finished — zero background retries running'
      : 'Waiting to start';

  const counts = data?.counts ?? {
    connected: 0,
    waiting: 0,
    connecting: 0,
    paused: 0,
    needsAttention: 0,
    loggedOut: 0,
    eliminatedNoLicense: 0,
    eliminatedSuspended: 0,
    eliminatedNeverLinked: 0,
  };

  return (
    <div className="space-y-5">
      {/* Main Progress Card */}
      <section className="rounded-2xl border border-zinc-800 bg-[#11111A] p-4 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              {data?.phase === 'connecting' || data?.phase === 'eliminating' ? (
                <Loader2 className="w-4 h-4 text-[#A78BFA] animate-spin shrink-0" />
              ) : data?.phase === 'completed' ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              ) : (
                <Clock className="w-4 h-4 text-zinc-400 shrink-0" />
              )}
              <h3 className="text-[16px] font-semibold text-zinc-100">
                Reconnect Queue
              </h3>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/35 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-mono font-semibold text-emerald-300 shrink-0">
                <span
                  className={`w-1.5 h-1.5 rounded-full bg-emerald-400 transition-opacity duration-300 ${
                    syncPulse ? 'opacity-100' : 'opacity-30'
                  }`}
                />
                LIVE 1s
              </span>
            </div>
            <p className="text-[12.5px] text-zinc-400 mt-1">{phaseLabel}</p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void fetchStatus(false)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 hover:bg-zinc-800 text-zinc-200 text-[12.5px] font-medium px-3 py-2 transition cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
            <button
              type="button"
              onClick={() => void handleRestartQueue()}
              disabled={restarting}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#8B5CF6] hover:bg-[#7C3AED] disabled:opacity-60 text-white text-[12.5px] font-medium px-3.5 py-2 transition cursor-pointer"
            >
              {restarting ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Play className="w-3.5 h-3.5" />
              )}
              Run Queue
            </button>
          </div>
        </div>

        {data?.freeAccessActive && (
          <div className="rounded-xl border border-emerald-400/40 bg-emerald-500/10 px-3.5 py-2.5 text-[12px] text-emerald-100">
            <strong className="font-semibold text-emerald-300">
              Free Access Active ({data.freeAccessTitle || 'Live'}):
            </strong>{' '}
            All non-suspended users are treated as license active and queued to reconnect automatically — turning Free Access OFF will drop unlicensed users right away.
          </div>
        )}

        {/* Progress bar */}
        <div className="space-y-2">
          <div className="flex items-center justify-between text-[12px]">
            <span className="text-zinc-300 font-medium">
              {processed} of {total} users processed
            </span>
            <span className="font-mono text-[#C4B5FD] font-semibold">{pct}%</span>
          </div>
          <div className="h-2.5 w-full rounded-full bg-zinc-800/90 overflow-hidden">
            <div
              className="h-full rounded-full bg-gradient-to-r from-[#8B5CF6] to-emerald-400 transition-all duration-500"
              style={{ width: `${pct}%` }}
            />
          </div>
          <p className="text-[11.5px] text-zinc-500">
            Connects up to {concurrency} users at a time with staggered starts — even if this page is closed or your phone is off. Progress is saved automatically.
          </p>
        </div>

        {activeUsers.length > 0 && (
          <div className="rounded-xl border border-[#8B5CF6]/35 bg-[#8B5CF6]/10 px-4 py-3 space-y-2">
            <p className="text-[11px] uppercase tracking-[0.08em] text-[#C4B5FD] font-semibold">
              Connecting Now ({activeUsers.length})
            </p>
            <div className="space-y-1.5">
              {activeUsers.map((u) => (
                <div key={u.uid} className="flex items-center justify-between gap-3">
                  <p className="text-[13.5px] font-semibold text-white truncate min-w-0">
                    {u.name}
                    {u.phone ? (
                      <span className="text-zinc-300 font-mono font-normal text-[12px] ml-2">
                        {u.phone}
                      </span>
                    ) : null}
                    {u.priority ? (
                      <span className="ml-2 text-[10.5px] uppercase tracking-wider text-emerald-300 font-semibold">
                        Priority
                      </span>
                    ) : null}
                  </p>
                  <span className="text-[12px] font-mono text-[#C4B5FD] shrink-0">
                    Try {u.attemptsInPass}/{data?.maxAttemptsPerPass ?? 3}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        {error && (
          <p className="text-[12px] text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-lg px-3 py-2">
            {error}
          </p>
        )}
      </section>

      {/* Breakdown Stat Cards (tap to filter) */}
      <section className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2.5">
        {[
          {
            key: 'connected' as FilterKey,
            label: 'Connected',
            count: counts.connected,
            icon: <Wifi className="w-4 h-4 text-emerald-400" />,
            activeClass: 'border-emerald-500/60 bg-emerald-500/10',
          },
          {
            key: 'active_queue' as FilterKey,
            label: 'Waiting / Connecting',
            count: counts.waiting + counts.connecting,
            icon: <Clock className="w-4 h-4 text-[#A78BFA]" />,
            activeClass: 'border-[#8B5CF6]/60 bg-[#8B5CF6]/12',
          },
          {
            key: 'paused' as FilterKey,
            label: 'Paused (Will Retry)',
            count: counts.paused,
            icon: <PauseCircle className="w-4 h-4 text-amber-400" />,
            activeClass: 'border-amber-500/60 bg-amber-500/10',
          },
          {
            key: 'needs_attention' as FilterKey,
            label: 'Needs Attention',
            count: counts.needsAttention,
            icon: <AlertTriangle className="w-4 h-4 text-rose-400" />,
            activeClass: 'border-rose-500/60 bg-rose-500/12',
          },
          {
            key: 'logged_out' as FilterKey,
            label: 'Logged Out (WhatsApp)',
            count: counts.loggedOut,
            icon: <Unlink className="w-4 h-4 text-rose-400" />,
            activeClass: 'border-rose-500/60 bg-rose-500/10',
          },
          {
            key: 'eliminated_no_license' as FilterKey,
            label: 'No License',
            count: counts.eliminatedNoLicense,
            icon: <ShieldOff className="w-4 h-4 text-zinc-400" />,
            activeClass: 'border-zinc-500 bg-zinc-800/80',
          },
          {
            key: 'eliminated_suspended' as FilterKey,
            label: 'Suspended',
            count: counts.eliminatedSuspended,
            icon: <UserX className="w-4 h-4 text-orange-400" />,
            activeClass: 'border-orange-500/60 bg-orange-500/10',
          },
          {
            key: 'eliminated_never_linked' as FilterKey,
            label: 'Never Linked',
            count: counts.eliminatedNeverLinked,
            icon: <UserX className="w-4 h-4 text-zinc-500" />,
            activeClass: 'border-zinc-500 bg-zinc-800/80',
          },
          {
            key: 'all' as FilterKey,
            label: 'All Users',
            count: total,
            icon: <CheckCircle2 className="w-4 h-4 text-[#C4B5FD]" />,
            activeClass: 'border-[#8B5CF6]/60 bg-[#8B5CF6]/10',
          },
        ].map((card) => {
          const isActive = filter === card.key;
          return (
            <button
              key={card.key}
              type="button"
              onClick={() => setFilter(card.key)}
              className={`text-left rounded-xl border p-3 transition cursor-pointer ${
                isActive
                  ? card.activeClass
                  : 'border-zinc-800 bg-[#11111A] hover:border-zinc-700'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                {card.icon}
                <span className="text-[18px] font-semibold font-mono text-zinc-100">
                  {card.count}
                </span>
              </div>
              <p className="text-[11.5px] text-zinc-400 mt-1.5 truncate">{card.label}</p>
            </button>
          );
        })}
      </section>

      {/* Filtered User List */}
      <section className="rounded-2xl border border-zinc-800 bg-[#11111A] overflow-hidden">
        <div className="px-4 py-3 border-b border-zinc-800 flex items-center justify-between gap-2">
          <h4 className="text-[13px] font-semibold text-zinc-200">
            Users ({filteredUsers.length})
          </h4>
          {(lastSyncedAt || data?.updatedAt) && (
            <span className="text-[11px] text-zinc-400 font-mono">
              Live sync {new Date(lastSyncedAt || data!.updatedAt).toLocaleTimeString()}
            </span>
          )}
        </div>
        {loading && !data ? (
          <div className="p-8 text-center text-[13px] text-zinc-400 flex items-center justify-center gap-2">
            <Loader2 className="w-4 h-4 animate-spin text-[#A78BFA]" />
            Loading queue status…
          </div>
        ) : filteredUsers.length === 0 ? (
          <div className="p-8 text-center text-[13px] text-zinc-500">
            No users in this category yet.
          </div>
        ) : (
          <div className="divide-y divide-zinc-800/80 max-h-[420px] overflow-y-auto">
            {filteredUsers.map((user) => {
              const meta = statusMeta(user.status);
              return (
                <div
                  key={user.uid}
                  className="px-4 py-3 flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <p className="text-[13.5px] font-medium text-zinc-100 truncate">
                      {user.name}
                      {user.priority && (user.status === 'waiting' || user.status === 'connecting') ? (
                        <span className="ml-2 text-[10.5px] uppercase tracking-wider text-emerald-300 font-semibold">
                          Priority
                        </span>
                      ) : null}
                    </p>
                    <p className="text-[11.5px] text-zinc-400 truncate font-mono">
                      {user.phone || user.email || user.uid}
                    </p>
                    {user.lastError &&
                      (user.status === 'paused' ||
                        user.status === 'needs_attention' ||
                        user.status === 'logged_out' ||
                        user.status === 'waiting' ||
                        user.status === 'connecting') && (
                        <p className="text-[11px] text-amber-300/90 mt-0.5 break-words leading-snug">
                          {user.lastError}
                        </p>
                      )}
                    {user.status === 'needs_attention' &&
                      user.delayedRetryAt &&
                      Date.parse(user.delayedRetryAt) > Date.now() && (
                        <p className="text-[10.5px] text-sky-300/90 mt-0.5">
                          1 quiet auto-retry scheduled for{' '}
                          {new Date(user.delayedRetryAt).toLocaleTimeString([], {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </p>
                      )}
                    {user.status === 'needs_attention' &&
                      (user.delayedRetryUsed ||
                        /180s|restoring saved session/i.test(user.lastError || '')) && (
                        <p className="text-[10.5px] text-rose-300/90 mt-0.5">
                          Re-link WhatsApp recommended (fresh code/QR).
                        </p>
                      )}
                    {diagByUid[user.uid] && (
                      <p
                        className={`text-[11px] font-mono mt-1 break-words ${
                          diagByUid[user.uid].ok ? 'text-emerald-300' : 'text-rose-300'
                        }`}
                      >
                        Backup: {diagByUid[user.uid].summary}
                      </p>
                    )}
                  </div>
                  <div className="flex flex-col items-end gap-1 shrink-0">
                    <span
                      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${meta.color}`}
                    >
                      <span className={`w-1.5 h-1.5 rounded-full ${meta.dot}`} />
                      {meta.label}
                    </span>
                    {user.totalAttempts > 0 && (
                      <span className="text-[10.5px] text-zinc-500 font-mono">
                        {user.totalAttempts} {user.totalAttempts === 1 ? 'try' : 'tries'}
                      </span>
                    )}
                    {(user.status === 'needs_attention' || user.status === 'paused') && (
                      <button
                        type="button"
                        onClick={() => void checkBackupDiagnostic(user.uid)}
                        disabled={diagLoadingUid === user.uid}
                        className="inline-flex items-center gap-1 rounded-md border border-zinc-700 bg-zinc-900 hover:bg-zinc-800 px-2 py-0.5 text-[10.5px] font-medium text-zinc-200 disabled:opacity-60 cursor-pointer"
                      >
                        {diagLoadingUid === user.uid ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <Database className="w-3 h-3 text-[#A78BFA]" />
                        )}
                        Check backup
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
};
