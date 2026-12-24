import { useEffect, useState } from 'react';

export interface LiveConnectedSummary {
  connected: number;
  activeWorkers: number;
  reconnecting: number;
  maxConcurrentWorkers: number;
  updatedAt?: string;
}

interface AdminLiveConnectedBarProps {
  isAdmin: boolean;
  authFetch: (input: string, init?: RequestInit) => Promise<Response>;
  onClick?: () => void;
}

/**
 * Floating, real-time blinking live bot counter pinned to the top center bar.
 * Visible exclusively to admin accounts and sourced directly from the server's
 * live worker registry (includes fresh pairs; drops disconnects, expiries,
 * revocations, and suspensions immediately).
 */
export function AdminLiveConnectedBar({
  isAdmin,
  authFetch,
  onClick,
}: AdminLiveConnectedBarProps) {
  const [summary, setSummary] = useState<LiveConnectedSummary | null>(null);
  const [flash, setFlash] = useState(false);

  useEffect(() => {
    if (!isAdmin) return;
    let cancelled = false;
    let inFlight = false;

    const applyIfChanged = (next: LiveConnectedSummary) => {
      setSummary((prev) => {
        if (
          prev &&
          prev.connected === next.connected &&
          prev.activeWorkers === next.activeWorkers &&
          prev.reconnecting === next.reconnecting &&
          prev.maxConcurrentWorkers === next.maxConcurrentWorkers
        ) {
          return prev;
        }
        return next;
      });
    };

    const loadLive = async () => {
      if (cancelled || inFlight) return;
      inFlight = true;
      try {
        const res = await authFetch('/api/admin/workers', { cache: 'no-store' });
        if (!res.ok || cancelled) return;
        const data = (await res.json()) as {
          connectedWorkers?: number;
          activeWorkers?: number;
          reconnectingWorkers?: number;
          maxConcurrentWorkers?: number;
        };
        if (cancelled) return;
        applyIfChanged({
          connected: Number(data.connectedWorkers ?? 0),
          activeWorkers: Number(data.activeWorkers ?? 0),
          reconnecting: Number(data.reconnectingWorkers ?? 0),
          maxConcurrentWorkers: Number(data.maxConcurrentWorkers ?? 200),
          updatedAt: new Date().toISOString(),
        });
      } catch {
        // Keep last valid state silently; next 1s tick or WebSocket event will refresh
      } finally {
        inFlight = false;
      }
    };

    void loadLive();

    const onLiveUpdate = (event: Event) => {
      const detail = (event as CustomEvent<LiveConnectedSummary>).detail;
      if (!detail || typeof detail.connected !== 'number') return;
      applyIfChanged(detail);
    };

    window.addEventListener('phantom:live-connected', onLiveUpdate);
    const timer = window.setInterval(() => {
      if (!document.hidden) void loadLive();
    }, 1000);
    setFlash(false);
    return () => {
      cancelled = true;
      window.removeEventListener('phantom:live-connected', onLiveUpdate);
      window.clearInterval(timer);
    };
  }, [isAdmin, authFetch]);

  if (!isAdmin) return null;

  const connected = summary?.connected ?? 0;
  const maxWorkers = summary?.maxConcurrentWorkers ?? 200;
  const reconnecting = summary?.reconnecting ?? 0;
  const ratio = maxWorkers > 0 ? connected / maxWorkers : 0;

  const isNearLimit = ratio >= 0.85;
  const isZero = summary !== null && connected === 0;

  const toneClasses = isNearLimit
    ? 'bg-[#1D1508]/95 border-amber-500/60 text-amber-100 shadow-[0_0_20px_rgba(245,158,11,0.28)]'
    : isZero
    ? 'bg-[#1C0F14]/95 border-rose-500/55 text-rose-100 shadow-[0_0_18px_rgba(244,63,94,0.24)]'
    : 'bg-[#0C1914]/95 border-emerald-500/55 text-emerald-100 shadow-[0_0_22px_rgba(16,185,129,0.28)]';

  const dotClasses = isNearLimit
    ? 'bg-amber-400'
    : isZero
    ? 'bg-rose-400'
    : 'bg-emerald-400';

  const pingClasses = isNearLimit
    ? 'bg-amber-400/75'
    : isZero
    ? 'bg-rose-400/75'
    : 'bg-emerald-400/75';

  return (
    <button
      type="button"
      onClick={onClick}
      data-testid="admin-live-connected-bar"
      title={`Live connected bots: ${connected} of max ${maxWorkers}${
        reconnecting > 0 ? ` · ${reconnecting} reconnecting` : ''
      }. Updates in real time.`}
      className={`fixed top-2.5 lg:top-3.5 left-1/2 -translate-x-1/2 z-50 flex items-center gap-2 px-3 sm:px-3.5 h-8 sm:h-9 rounded-full border backdrop-blur-md transition-all duration-300 cursor-pointer hover:brightness-110 active:scale-[0.98] whitespace-nowrap ${toneClasses} ${
        flash ? 'scale-105 ring-2 ring-emerald-400/50' : ''
      }`}
    >
      <span className="relative flex h-2.5 w-2.5 shrink-0" aria-hidden="true">
        <span
          className={`animate-ping absolute inline-flex h-full w-full rounded-full opacity-80 ${pingClasses}`}
        />
        <span
          className={`relative inline-flex rounded-full h-2.5 w-2.5 ${dotClasses}`}
        />
      </span>

      <span className="text-[10px] font-bold uppercase tracking-wider opacity-90">
        LIVE
      </span>

      <span className="font-mono text-xs sm:text-sm font-bold tabular-nums leading-none">
        {summary === null ? '—' : connected}
      </span>

      <span className="hidden sm:inline text-[11px] font-medium opacity-80">
        connected
      </span>

      <span className="hidden md:inline font-mono text-[10px] opacity-65 tabular-nums border-l border-white/15 pl-2">
        max {maxWorkers}
      </span>

      {reconnecting > 0 && (
        <span className="hidden lg:inline font-mono text-[10px] text-amber-300 tabular-nums border-l border-white/15 pl-2">
          +{reconnecting} syncing
        </span>
      )}
    </button>
  );
}
