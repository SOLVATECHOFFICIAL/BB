import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowRightLeft,
  CheckCircle2,
  Database,
  Loader2,
} from 'lucide-react';

interface SwapCollectionProgress {
  firestoreCollection: string;
  mongoCollection: string;
  label: string;
  status: 'pending' | 'packing' | 'verifying' | 'done' | 'error';
  copiedCount: number;
  verifiedCount: number;
  error: string | null;
}

interface SwapStatePayload {
  status: 'idle' | 'running' | 'completed' | 'failed';
  mongoConfigured: boolean;
  firebaseAdminConfigured: boolean;
  startedAt: string | null;
  completedAt: string | null;
  updatedAt: string;
  currentLabel: string | null;
  currentStepIndex: number;
  totalSteps: number;
  totalDocsCopied: number;
  totalDocsVerified: number;
  lastError: string | null;
  collections: SwapCollectionProgress[];
}

interface SwapToMongoCardProps {
  authFetch: (input: string, init?: RequestInit) => Promise<Response>;
}

/**
 * One-time lifetime migration trigger shown ONLY in Settings for Admins.
 * Disappears permanently the moment the background swap finishes and verifies in MongoDB.
 */
export const SwapToMongoCard: React.FC<SwapToMongoCardProps> = ({ authFetch }) => {
  const [state, setState] = useState<SwapStatePayload | null>(null);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [justFinished, setJustFinished] = useState(false);

  const loadStatus = useCallback(async () => {
    try {
      const res = await authFetch('/api/admin/storage/swap-status', { cache: 'no-store' });
      if (!res.ok) return;
      const json = (await res.json()) as SwapStatePayload;
      setState(json);
    } catch {
      // Non-fatal
    }
  }, [authFetch]);

  useEffect(() => {
    void loadStatus();
    const onSwapEvent = (evt: Event) => {
      const detail = (evt as CustomEvent<SwapStatePayload>).detail;
      if (!detail || typeof detail.status !== 'string') return;
      setState((prev) => {
        if (prev?.status === 'running' && detail.status === 'completed') {
          setJustFinished(true);
        }
        return detail;
      });
    };
    window.addEventListener('phantom:swap-progress', onSwapEvent);
    return () => {
      window.removeEventListener('phantom:swap-progress', onSwapEvent);
    };
  }, [loadStatus]);

  // Light safety refresh ONLY while actively running in case WS briefly dropped
  useEffect(() => {
    if (state?.status !== 'running') return;
    const timer = window.setInterval(() => {
      void loadStatus();
    }, 5000);
    return () => window.clearInterval(timer);
  }, [state?.status, loadStatus]);

  const handleStartSwap = async () => {
    setStarting(true);
    setError(null);
    try {
      const res = await authFetch('/api/admin/storage/swap-to-mongo', {
        method: 'POST',
      });
      const body = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        state?: SwapStatePayload;
      };
      if (!res.ok) {
        setError(body.error || 'Could not start swap to MongoDB.');
        if (body.state) setState(body.state);
        return;
      }
      if (body.state) {
        setState(body.state);
        if (body.state.status === 'completed') {
          setJustFinished(true);
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not start swap to MongoDB.');
    } finally {
      setStarting(false);
    }
  };

  // Once completed, hide permanently (brief confirmation shown only right after finishing live)
  if (!state) return null;
  if (state.status === 'completed' && !justFinished) return null;

  if (state.status === 'completed' && justFinished) {
    return (
      <section className="rounded-2xl border border-emerald-500/35 bg-emerald-500/10 p-4 sm:p-5 flex items-center gap-3">
        <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0" />
        <div className="min-w-0 flex-1">
          <p className="text-[14px] font-semibold text-emerald-100">
            Swap Complete — Now Running on MongoDB
          </p>
          <p className="text-[12px] text-emerald-200/80 mt-0.5">
            Packed and verified {state.totalDocsVerified.toLocaleString()} records. This one-time button will disappear next time you open Settings.
          </p>
        </div>
      </section>
    );
  }

  const pct =
    state.totalSteps > 0
      ? Math.min(
          100,
          Math.round(
            (state.collections.filter((c) => c.status === 'done').length / state.totalSteps) * 100
          )
        )
      : 0;

  return (
    <section
      data-testid="settings-swap-to-mongo"
      className="rounded-2xl border border-[#8B5CF6]/40 bg-[#141122] p-4 sm:p-5 space-y-4"
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start gap-3 min-w-0">
          <div className="w-10 h-10 rounded-xl bg-[#8B5CF6]/20 text-[#C4B5FD] flex items-center justify-center shrink-0">
            <Database className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <h3 className="text-[15px] font-semibold text-zinc-100">
              Swap to MongoDB
            </h3>
            <p className="text-[12.5px] text-zinc-400 mt-0.5 leading-snug">
              One-time lifetime move: packs licences, keys, plans, notifications, push tokens, orders, and session metadata from Firebase into MongoDB. Runs safely in the background even if you close the app. Your old Firebase data stays untouched as a backup.
            </p>
          </div>
        </div>

        <button
          type="button"
          disabled={starting || state.status === 'running' || !state.mongoConfigured}
          onClick={() => void handleStartSwap()}
          className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] disabled:opacity-50 disabled:cursor-not-allowed text-white text-[13px] font-semibold px-4 py-2.5 transition cursor-pointer shrink-0"
        >
          {starting || state.status === 'running' ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" />
              {state.status === 'running' ? `Packing (${pct}%)...` : 'Starting...'}
            </>
          ) : (
            <>
              <ArrowRightLeft className="w-4 h-4" />
              {state.status === 'failed' ? 'Retry Swap' : 'Swap Now'}
            </>
          )}
        </button>
      </div>

      {!state.mongoConfigured && (
        <p className="text-[12px] text-amber-200 bg-amber-500/10 border border-amber-500/30 rounded-xl px-3 py-2 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          Add <code className="font-mono">MONGODB_URI</code> to your server environment first before running the swap.
        </p>
      )}

      {(error || state.lastError) && (
        <p className="text-[12px] text-rose-200 bg-rose-500/10 border border-rose-500/30 rounded-xl px-3 py-2">
          {error || state.lastError}
        </p>
      )}

      {(state.status === 'running' || state.status === 'failed') && (
        <div className="space-y-3">
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11.5px] text-zinc-300">
              <span>{state.currentLabel || 'Working...'}</span>
              <span className="font-mono tabular-nums text-[#C4B5FD]">
                {state.totalDocsCopied.toLocaleString()} packed · {pct}%
              </span>
            </div>
            <div className="h-2 rounded-full bg-zinc-900 overflow-hidden border border-zinc-800">
              <div
                className="h-full rounded-full bg-[#8B5CF6] transition-all duration-300"
                style={{ width: `${Math.max(state.status === 'running' ? 4 : 0, pct)}%` }}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 text-[11px]">
            {state.collections.map((c) => (
              <div
                key={c.firestoreCollection}
                className="rounded-lg bg-[#0D0D14] border border-zinc-800/80 px-2.5 py-2 flex items-center justify-between gap-2"
              >
                <span className="truncate text-zinc-300">{c.label}</span>
                <span
                  className={`font-mono shrink-0 tabular-nums ${
                    c.status === 'done'
                      ? 'text-emerald-400'
                      : c.status === 'error'
                        ? 'text-rose-400'
                        : c.status === 'packing' || c.status === 'verifying'
                          ? 'text-[#C4B5FD]'
                          : 'text-zinc-500'
                  }`}
                >
                  {c.status === 'done'
                    ? `${c.verifiedCount} ok`
                    : c.status === 'error'
                      ? 'err'
                      : c.status === 'packing'
                        ? `${c.copiedCount}...`
                        : c.status === 'verifying'
                          ? 'check...'
                          : 'wait'}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
};
