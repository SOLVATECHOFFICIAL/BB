import { useMemo } from 'react';
import { Gift, Snowflake, Sparkles, Star, TreePine } from 'lucide-react';
import { ACTIVE_SEASON_UPDATE, type SeasonUpdateConfig } from '../config/update';

interface FloatingPiece {
  id: number;
  leftPct: number;
  size: number;
  delaySec: number;
  durationSec: number;
  driftPx: number;
  opacity: number;
  kind: 'snowflake' | 'star' | 'tree' | 'gift' | 'sparkle';
}

function seededRandom(seed: number): () => number {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

interface SeasonalOverlayProps {
  enabled: boolean;
  config?: SeasonUpdateConfig;
}

/**
 * Subtle, non-blocking floating seasonal decorations rendered behind interactive controls.
 * Automatically mounts/unmounts based on the Admin Season toggle and active update config.
 */
export function SeasonalOverlay({ enabled, config = ACTIVE_SEASON_UPDATE }: SeasonalOverlayProps) {
  const pieces = useMemo<FloatingPiece[]>(() => {
    if (!config.decorations.enabled) return [];
    const count = Math.max(6, Math.min(36, config.decorations.floatingCount || 18));
    const rand = seededRandom(20261225);
    const kinds: FloatingPiece['kind'][] =
      config.style === 'christmas'
        ? ['snowflake', 'snowflake', 'snowflake', 'star', 'sparkle', 'tree', 'gift']
        : ['sparkle', 'star'];

    return Array.from({ length: count }, (_, idx) => ({
      id: idx,
      leftPct: Math.round((idx / count) * 96 + rand() * 4),
      size: Math.round(12 + rand() * 11),
      delaySec: Number((rand() * 12).toFixed(2)),
      durationSec: Number((12 + rand() * 14).toFixed(2)),
      driftPx: Math.round((rand() - 0.5) * 44),
      opacity: Number((0.14 + rand() * 0.24).toFixed(2)),
      kind: kinds[Math.floor(rand() * kinds.length)],
    }));
  }, [config.decorations.enabled, config.decorations.floatingCount, config.style]);

  if (!enabled || !config.decorations.enabled || pieces.length === 0) {
    return null;
  }

  return (
    <div
      className="seasonal-overlay-layer pointer-events-none fixed inset-0 z-[1] overflow-hidden select-none"
      aria-hidden="true"
      data-testid="seasonal-overlay"
    >
      {/* Subtle festive top light glow */}
      <div
        className="absolute inset-x-0 top-0 h-36 opacity-50"
        style={{
          background: `radial-gradient(ellipse 68% 90% at 50% -20%, rgba(${config.theme.glowRgb}, 0.34), transparent 72%)`,
        }}
      />

      {/* Corner festive emblems */}
      {config.style === 'christmas' && (
        <>
          <div className="hidden sm:flex items-center gap-1.5 fixed bottom-4 left-4 opacity-25 text-amber-300">
            <TreePine className="w-6 h-6 text-emerald-400" strokeWidth={1.6} />
            <Gift className="w-5 h-5 text-red-400" strokeWidth={1.6} />
          </div>
          <div className="hidden sm:flex items-center gap-1.5 fixed bottom-4 right-4 opacity-25 text-amber-300">
            <Star className="w-5 h-5 text-amber-300 fill-amber-300/40" strokeWidth={1.5} />
            <TreePine className="w-6 h-6 text-emerald-400" strokeWidth={1.6} />
          </div>
        </>
      )}

      {/* Gentle falling festive pieces */}
      {pieces.map((p) => {
        const style = {
          left: `${p.leftPct}%`,
          width: `${p.size}px`,
          height: `${p.size}px`,
          opacity: p.opacity,
          animationDelay: `-${p.delaySec}s`,
          animationDuration: `${p.durationSec}s`,
          ['--drift-x' as string]: `${p.driftPx}px`,
        };

        return (
          <span
            key={p.id}
            className="seasonal-float-item absolute -top-8 flex items-center justify-center"
            style={style}
          >
            {p.kind === 'snowflake' && (
              <Snowflake className="w-full h-full text-red-100/90" strokeWidth={1.5} />
            )}
            {p.kind === 'star' && (
              <Star className="w-full h-full text-amber-300 fill-amber-300/35" strokeWidth={1.4} />
            )}
            {p.kind === 'tree' && (
              <TreePine className="w-full h-full text-emerald-400/90" strokeWidth={1.5} />
            )}
            {p.kind === 'gift' && (
              <Gift className="w-full h-full text-red-400/95" strokeWidth={1.5} />
            )}
            {p.kind === 'sparkle' && (
              <Sparkles className="w-full h-full text-amber-200/90" strokeWidth={1.5} />
            )}
          </span>
        );
      })}
    </div>
  );
}

interface SeasonalBannerProps {
  enabled: boolean;
  config?: SeasonUpdateConfig;
  compact?: boolean;
  onAction?: () => void;
  actionLabel?: string;
}

/**
 * Classy festive promo banner displayed while the Admin Season toggle is ON.
 */
export function SeasonalBanner({
  enabled,
  config = ACTIVE_SEASON_UPDATE,
  compact = false,
  onAction,
  actionLabel,
}: SeasonalBannerProps) {
  if (!enabled) return null;

  return (
    <div
      data-testid="seasonal-banner"
      className={`relative overflow-hidden rounded-2xl border border-red-500/35 bg-gradient-to-r from-[#2A0E12] via-[#1C0F14] to-[#261215] shadow-[0_8px_28px_rgba(220,38,38,0.16)] ${
        compact ? 'px-3.5 py-2.5' : 'px-4 py-3.5 sm:px-5 sm:py-4'
      }`}
    >
      <div
        className="pointer-events-none absolute -right-8 -top-8 w-28 h-28 rounded-full opacity-25 blur-2xl"
        style={{ backgroundColor: config.theme.accent }}
        aria-hidden="true"
      />
      <div className="relative flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-red-600/20 border border-red-400/35 flex items-center justify-center shrink-0">
            {config.style === 'christmas' ? (
              <TreePine className="w-4.5 h-4.5 text-amber-300" aria-hidden="true" />
            ) : (
              <Sparkles className="w-4.5 h-4.5 text-amber-300" aria-hidden="true" />
            )}
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <p className={`${compact ? 'text-xs' : 'text-sm'} font-semibold text-white tracking-tight`}>
                {config.bannerTitle}
              </p>
              {config.discountPercent > 0 && (
                <span className="inline-flex items-center gap-1 rounded-md bg-amber-400/15 border border-amber-300/35 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-amber-200 tabular-nums">
                  <Gift className="w-3 h-3" aria-hidden="true" />
                  {config.discountPercent}% Off
                </span>
              )}
            </div>
            <p className={`${compact ? 'text-[11px]' : 'text-xs'} text-red-100/80 mt-0.5`}>
              {config.bannerSubtitle}
            </p>
          </div>
        </div>

        {onAction && actionLabel && (
          <button
            type="button"
            onClick={onAction}
            className="shrink-0 min-h-[34px] px-3.5 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-semibold transition-colors cursor-pointer"
          >
            {actionLabel}
          </button>
        )}
      </div>
    </div>
  );
}
