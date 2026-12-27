import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Loader2, RefreshCw, Trash2 } from 'lucide-react';

interface RecycleBinCategory {
  key: string;
  label: string;
  count: number;
  detail: string;
}

interface RecycleBinPreview {
  checkedAt: string;
  mongoConfigured: boolean;
  dbName: string | null;
  usedBytes: number;
  limitBytes: number;
  totalCleanableCount: number;
  categories: RecycleBinCategory[];
  collections: Array<{ name: string; count: number; storageBytes: number }>;
}

interface RecycleBinResult {
  cleanedAt: string;
  deletedCount: number;
  usedBytesAfter: number;
  limitBytes: number;
  message: string;
}

interface MongoRecycleBinCardProps {
  authFetch: (input: string, init?: RequestInit) => Promise<Response>;
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export const MongoRecycleBinCard: React.FC<MongoRecycleBinCardProps> = ({ authFetch }) => {
  const [preview, setPreview] = useState<RecycleBinPreview | null>(null);
  const [loading, setLoading] = useState(true);
  const [cleaning, setCleaning] = useState(false);
  const [result, setResult] = useState<RecycleBinResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadPreview = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await authFetch('/api/admin/mongo-recycle-bin/preview', { cache: 'no-store' });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error || 'Could not scan database storage.');
      }
      setPreview((await res.json()) as RecycleBinPreview);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not scan database storage.');
    } finally {
      setLoading(false);
    }
  }, [authFetch]);

  useEffect(() => {
    void loadPreview();
  }, [loadPreview]);

  const handleClean = async () => {
    setCleaning(true);
    setError(null);
    setResult(null);
    try {
      const res = await authFetch('/api/admin/mongo-recycle-bin/clean', { method: 'POST' });
      const body = (await res.json().catch(() => ({}))) as RecycleBinResult & { error?: string };
      if (!res.ok) throw new Error(body.error || 'Could not clear expired records.');
      setResult(body);
      await loadPreview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not clear expired records.');
    } finally {
      setCleaning(false);
    }
  };

  const usedBytes = preview?.usedBytes ?? 0;
  const limitBytes = preview?.limitBytes ?? 512 * 1024 * 1024;
  const usedPct = Math.min(100, Math.round((usedBytes / Math.max(1, limitBytes)) * 100));
  const barColor =
    usedPct >= 85 ? 'bg-rose-500' : usedPct >= 65 ? 'bg-amber-400' : 'bg-emerald-400';

  return (
    <section
      data-testid="admin-mongo-recycle-bin"
      className="rounded-2xl bg-[#12121A] border border-zinc-800/85 p-4 space-y-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="space-y-0.5 min-w-0">
          <div className="flex items-center gap-2">
            <Trash2 className="w-4 h-4 text-emerald-400" aria-hidden="true" />
            <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-200">
              Storage &amp; Cleanup
            </h2>
          </div>
          <p className="text-[11px] text-zinc-400">
            Manually clears redeemed/expired keys, old alerts, closed orders, orphan HUD codes, and idle empty groups. Active users, unused keys, and live bots are protected.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={loading || cleaning}
            onClick={() => void loadPreview()}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium bg-zinc-800/80 border border-zinc-700 text-zinc-200 hover:bg-zinc-800 disabled:opacity-50 cursor-pointer transition"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Scan
          </button>
          <button
            type="button"
            disabled={cleaning || loading || !preview?.mongoConfigured}
            onClick={() => void handleClean()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-emerald-500/15 border border-emerald-500/40 text-emerald-200 hover:bg-emerald-500/25 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer transition"
          >
            {cleaning ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Trash2 className="w-3.5 h-3.5" />
            )}
            {cleaning
              ? 'Clearing...'
              : preview && preview.totalCleanableCount > 0
                ? `Clear Expired (${preview.totalCleanableCount})`
                : 'Clear Expired'}
          </button>
        </div>
      </div>

      {!loading && preview && !preview.mongoConfigured && (
        <p className="text-[11px] text-amber-200 bg-amber-500/10 border border-amber-500/30 rounded-xl px-3 py-2">
          Database storage is not connected yet (<code className="font-mono">MONGODB_URI</code> unset). Once connected, live capacity and cleanup counts will appear here.
        </p>
      )}

      {preview?.mongoConfigured && (
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <span className="text-zinc-400">
              {preview.dbName || 'Database'} storage used ({formatBytes(limitBytes)} capacity)
            </span>
            <span className="font-mono text-zinc-100 tabular-nums">
              {formatBytes(usedBytes)} / {formatBytes(limitBytes)} ({usedPct}%)
            </span>
          </div>
          <div className="h-2 w-full rounded-full bg-zinc-800 overflow-hidden">
            <div
              className={`h-full rounded-full transition-all ${barColor}`}
              style={{ width: `${Math.max(usedBytes > 0 ? 1 : 0, usedPct)}%` }}
            />
          </div>
        </div>
      )}

      {preview && preview.categories.length > 0 && (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2 text-[11px]">
          {preview.categories.map((cat) => (
            <div
              key={cat.key}
              title={cat.detail}
              className="rounded-xl bg-[#0D0D14] border border-zinc-800/80 p-2.5"
            >
              <p className="text-zinc-400 truncate">{cat.label}</p>
              <p
                className={`font-mono mt-0.5 tabular-nums font-semibold ${
                  cat.count > 0 ? 'text-amber-300' : 'text-zinc-300'
                }`}
              >
                {cat.count.toLocaleString()} item{cat.count === 1 ? '' : 's'}
              </p>
            </div>
          ))}
        </div>
      )}

      {result && (
        <p className="text-[11px] text-emerald-200 bg-emerald-500/10 border border-emerald-500/30 rounded-xl px-3 py-2 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-400" />
          {result.message}
        </p>
      )}

      {error && (
        <p className="text-[11px] text-rose-200 bg-rose-500/10 border border-rose-500/30 rounded-xl px-3 py-2">
          {error}
        </p>
      )}
    </section>
  );
};
