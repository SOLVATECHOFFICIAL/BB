import React, { useCallback, useEffect, useRef, useState } from 'react';
import { RefreshCw, Search, Users } from 'lucide-react';
import { PageRefChip } from './PageRefChip';
import {
  BROADCAST_AVATAR_BATCH_SIZE,
  BROADCAST_CHAT_PAGE_SIZE,
  getBroadcastInitials,
  getDirectUserKey,
  type BroadcastAudienceDirect,
  type BroadcastAvatarsResponse,
  type BroadcastDirectChatsPage,
} from '../utils/broadcast';

interface UsersTabViewProps {
  connected: boolean;
  authFetch: (input: string, init?: RequestInit) => Promise<Response>;
}

function formatLastSeen(tsMs?: number): string {
  if (!tsMs || tsMs <= 0) return '';
  const diffMs = Date.now() - tsMs;
  if (diffMs < 60_000) return 'Just now';
  if (diffMs < 3_600_000) return `${Math.floor(diffMs / 60_000)}m ago`;
  if (diffMs < 86_400_000) return `${Math.floor(diffMs / 3_600_000)}h ago`;
  const d = new Date(tsMs);
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

export function UsersTabView({ connected, authFetch }: UsersTabViewProps) {
  const [users, setUsers] = useState<BroadcastAudienceDirect[]>([]);
  const [total, setTotal] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [avatarMap, setAvatarMap] = useState<Record<string, string | null>>({});
  const avatarRequestedRef = useRef<Set<string>>(new Set());
  const requestIdRef = useRef(0);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
    }, 280);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const fetchAvatarsInBatches = useCallback(
    async (items: BroadcastAudienceDirect[]) => {
      if (!connected) return;
      const needed = items
        .filter(
          (item) =>
            item.avatarUrl === undefined &&
            !avatarRequestedRef.current.has(item.jid)
        )
        .map((item) => item.jid);
      if (needed.length === 0) return;

      for (let i = 0; i < needed.length; i += BROADCAST_AVATAR_BATCH_SIZE) {
        const batch = needed.slice(i, i + BROADCAST_AVATAR_BATCH_SIZE);
        for (const jid of batch) avatarRequestedRef.current.add(jid);
        try {
          const res = await authFetch('/api/broadcasts/avatars', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ jids: batch }),
          });
          if (!res.ok) continue;
          const data = (await res.json()) as BroadcastAvatarsResponse;
          if (data?.avatars && typeof data.avatars === 'object') {
            setAvatarMap((prev) => ({ ...prev, ...data.avatars }));
          }
        } catch {
          // Non-blocking thumbnail fetch
        }
      }
    },
    [authFetch, connected]
  );

  const fetchUsersPage = useCallback(
    async (opts: { offset: number; search: string; append: boolean }) => {
      const reqId = ++requestIdRef.current;
      if (opts.append) {
        setLoadingMore(true);
      } else {
        setLoading(true);
      }
      setError(null);
      try {
        const params = new URLSearchParams({
          offset: String(opts.offset),
          limit: String(BROADCAST_CHAT_PAGE_SIZE),
        });
        if (opts.search) params.set('search', opts.search);

        const res = await authFetch(`/api/users?${params.toString()}`);
        if (!res.ok) {
          const body = (await res.json().catch(() => null)) as { error?: string } | null;
          throw new Error(body?.error || 'Could not load users right now.');
        }
        const data = (await res.json()) as BroadcastDirectChatsPage;
        if (reqId !== requestIdRef.current) return;

        const nextRows = Array.isArray(data.directChats) ? data.directChats : [];
        setTotal(typeof data.total === 'number' ? data.total : nextRows.length);
        setHasMore(Boolean(data.hasMore));
        const dedupeList = (rows: BroadcastAudienceDirect[]): BroadcastAudienceDirect[] => {
          const map = new Map<string, BroadcastAudienceDirect>();
          for (const row of rows) {
            const key = getDirectUserKey(row.jid, row.phone);
            if (!key) continue;
            const prev = map.get(key);
            if (!prev) {
              map.set(key, row);
              continue;
            }
            const preferNext =
              (row.jid.endsWith('@s.whatsapp.net') && !prev.jid.endsWith('@s.whatsapp.net')) ||
              (row.lastChatAt || 0) > (prev.lastChatAt || 0);
            map.set(key, {
              ...(preferNext ? row : prev),
              name:
                row.name && row.name !== row.phone
                  ? row.name
                  : prev.name || row.phone || row.jid,
              phone: row.phone || prev.phone,
              lastChatAt: Math.max(prev.lastChatAt || 0, row.lastChatAt || 0) || undefined,
              avatarUrl: row.avatarUrl || prev.avatarUrl || (row.avatarUrl === null || prev.avatarUrl === null ? null : undefined),
            });
          }
          return Array.from(map.values());
        };
        setUsers((prev) =>
          opts.append ? dedupeList([...prev, ...nextRows]) : dedupeList(nextRows)
        );
        void fetchAvatarsInBatches(nextRows);
      } catch (err) {
        if (reqId !== requestIdRef.current) return;
        setError(err instanceof Error ? err.message : 'Could not load users right now.');
      } finally {
        if (reqId === requestIdRef.current) {
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    [authFetch, fetchAvatarsInBatches]
  );

  useEffect(() => {
    void fetchUsersPage({ offset: 0, search: debouncedSearch, append: false });
  }, [debouncedSearch, fetchUsersPage]);

  const handleRefresh = () => {
    avatarRequestedRef.current.clear();
    void fetchUsersPage({ offset: 0, search: debouncedSearch, append: false });
  };

  const handleLoadMore = () => {
    if (loadingMore || !hasMore) return;
    void fetchUsersPage({ offset: users.length, search: debouncedSearch, append: true });
  };

  const progressPct = total > 0 ? Math.min(100, Math.round((users.length / total) * 100)) : 0;

  return (
    <div className="space-y-4" data-testid="users-tab-view">
      <div className="rounded-2xl border border-zinc-800/80 bg-[#11111a] p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Users className="h-5 w-5 text-[#8B5CF6] shrink-0" />
              <h2 className="text-base sm:text-lg font-semibold text-white">
                Users
              </h2>
              <PageRefChip
                tab="users"
                refTag="users_page"
                label="Link"
                className="!min-h-[24px] !py-0.5 !px-2 !text-[10px]"
              />
              <span className="text-xs font-medium text-zinc-400">
                ({total.toLocaleString()})
              </span>
            </div>
            <p className="mt-1 text-xs text-zinc-400 max-w-xl">
              Only syncs 1-on-1 chats seen while connected or during initial link. Saved permanently — never deleted.
            </p>
          </div>
          <button
            type="button"
            onClick={handleRefresh}
            disabled={loading}
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-zinc-700/80 bg-[#181825] px-3 py-1.5 text-xs font-medium text-zinc-200 hover:bg-[#222233] disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>

        <div className="mt-4 flex flex-col sm:flex-row sm:items-center gap-3">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-zinc-500" />
            <input
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search by name, username, or number..."
              className="w-full min-h-[40px] rounded-xl border border-zinc-800 bg-[#0b0b12] pl-9 pr-3 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-[#8B5CF6] focus:outline-none"
            />
          </div>
          {total > 0 && (
            <div className="shrink-0 text-xs text-zinc-400 tabular-nums">
              Showing {users.length.toLocaleString()} of {total.toLocaleString()}
            </div>
          )}
        </div>

        {total > 0 && users.length < total && (
          <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-zinc-800/80">
            <div
              className="h-full rounded-full bg-[#8B5CF6] transition-all duration-300"
              style={{ width: `${progressPct}%` }}
            />
          </div>
        )}
      </div>

      {error && (
        <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-xs text-red-200">
          {error}
        </div>
      )}

      <div className="rounded-2xl border border-zinc-800/80 bg-[#11111a] overflow-hidden">
        {loading && users.length === 0 ? (
          <div className="px-4 py-12 text-center text-sm text-zinc-400">
            Loading users...
          </div>
        ) : users.length === 0 ? (
          <div className="px-4 py-12 text-center">
            <Users className="mx-auto h-8 w-8 text-zinc-600" />
            <p className="mt-3 text-sm font-medium text-zinc-200">
              {debouncedSearch ? 'No matching users found' : 'No saved 1-on-1 chats yet'}
            </p>
            <p className="mt-1 text-xs text-zinc-400 max-w-sm mx-auto">
              {debouncedSearch
                ? 'Try another name, username, or phone number.'
                : 'Once your bot receives or sends 1-on-1 chats (or syncs during initial link), they stay saved here permanently.'}
            </p>
          </div>
        ) : (
          <ul className="divide-y divide-zinc-800/70" aria-label="Saved 1-on-1 users">
            {users.map((user) => {
              const avatarUrl =
                user.avatarUrl !== undefined ? user.avatarUrl : avatarMap[user.jid];
              const displayName = user.name || user.phone || user.jid;
              const showPhoneSub = Boolean(user.phone && user.phone !== displayName);
              const lastSeen = formatLastSeen(user.lastChatAt);
              const initials = getBroadcastInitials(displayName, user.phone);

              return (
                <li
                  key={getDirectUserKey(user.jid, user.phone) || user.jid}
                  className="flex items-center gap-3 px-4 py-3 select-text"
                >
                  <div className="relative h-10 w-10 shrink-0 overflow-hidden rounded-full border border-zinc-700/80 bg-[#1b1b29] flex items-center justify-center text-xs font-semibold text-zinc-200">
                    {avatarUrl ? (
                      <img
                        src={avatarUrl}
                        alt=""
                        loading="lazy"
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <span>{initials}</span>
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-medium text-zinc-100">
                      {displayName}
                    </div>
                    {showPhoneSub && (
                      <div className="truncate text-xs text-zinc-400 tabular-nums">
                        {user.phone}
                      </div>
                    )}
                  </div>
                  {lastSeen && (
                    <div className="shrink-0 text-[11px] text-zinc-500 tabular-nums">
                      {lastSeen}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}

        {hasMore && (
          <div className="border-t border-zinc-800/80 px-4 py-3 text-center">
            <button
              type="button"
              onClick={handleLoadMore}
              disabled={loadingMore}
              className="inline-flex min-h-[38px] items-center justify-center rounded-xl border border-zinc-700/80 bg-[#181825] px-5 py-2 text-xs font-semibold text-zinc-100 hover:bg-[#222233] disabled:opacity-50 cursor-pointer"
            >
              {loadingMore
                ? 'Loading more...'
                : `Load More (${users.length.toLocaleString()} / ${total.toLocaleString()})`}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
