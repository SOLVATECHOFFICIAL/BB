import { useEffect, useMemo, useState } from 'react';
import { Sparkles, Star } from 'lucide-react';
import {
  ACTIVE_SEASON_UPDATE,
  getNewYearCountdown,
  resolveEffectiveSeasonConfig,
  type SeasonUpdateConfig,
} from '../config/update';

interface FloatingPiece {
  id: number;
  leftPct: number;
  size: number;
  delaySec: number;
  durationSec: number;
  driftPx: number;
  opacity: number;
  color: string;
  kind: 'confetti' | 'sparkle' | 'star' | 'dot';
}

interface TwinkleStar {
  id: number;
  leftPct: number;
  topPct: number;
  size: number;
  delaySec: number;
  durationSec: number;
  color: string;
}

function seededRandom(seed: number): () => number {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

function pad2(n: number): string {
  return String(Math.max(0, Math.floor(n))).padStart(2, '0');
}

/**
 * Sleek New Year 2027 prismatic gold & jewel-tone shimmer curtain across the top edge.
 * Zero sagging Christmas wires or round bulbs — pure champagne glitter rays & diamonds.
 */
function CelebrationLightStrip({
  colors,
  bulbCount = 24,
}: {
  colors: string[];
  bulbCount?: number;
}) {
  const safeCount = Math.max(12, Math.min(28, bulbCount));
  const drops = useMemo(() => {
    const rand = seededRandom(2027007);
    return Array.from({ length: safeCount }, (_, i) => {
      const leftPct = ((i + 0.5) / safeCount) * 100;
      const heightPx = Math.round(10 + rand() * 24);
      const color = colors[i % colors.length] || '#F5D06B';
      const anim =
        i % 3 === 0 ? 'season-bulb-a' : i % 3 === 1 ? 'season-bulb-b' : 'season-bulb-c';
      const delay = `${((i % 5) * 0.26).toFixed(2)}s`;
      return { id: i, leftPct, heightPx, color, anim, delay, hasDiamond: i % 2 === 0 };
    });
  }, [colors, safeCount]);

  return (
    <div
      data-testid="seasonal-light-rope"
      className="season-layer-gpu pointer-events-none fixed inset-x-0 top-0 z-[45] h-[42px] overflow-hidden select-none"
      aria-hidden="true"
    >
      {/* Colorful shimmering metallic top ribbon (gold, rose, violet, cyan, teal, pearl) */}
      <div className="season-top-gold-bar absolute inset-x-0 top-0 h-[3px] overflow-hidden">
        <div className="season-top-gold-sheen absolute inset-y-0 left-0 w-1/2" />
      </div>

      {/* Delicate cascading champagne & prism shimmer threads + diamond glints */}
      {drops.map((d) => (
        <div
          key={d.id}
          className={`absolute top-[3px] flex flex-col items-center ${d.anim}`}
          style={{
            left: `${d.leftPct}%`,
            transform: 'translateX(-50%)',
            animationDelay: d.delay,
          }}
        >
          <span
            className="block w-[1px] rounded-full"
            style={{
              height: `${d.heightPx}px`,
              background: `linear-gradient(to bottom, #F5D06B, ${d.color}CC, transparent)`,
            }}
          />
          {d.hasDiamond && (
            <span
              className="block -mt-[3px] w-[5px] h-[5px] rotate-45"
              style={{
                backgroundColor: d.color,
                boxShadow: `0 0 8px 1px ${d.color}`,
              }}
            />
          )}
        </div>
      ))}
    </div>
  );
}

/**
 * Subtle blooming golden & violet firework bursts anchored softly in upper corners.
 * Pure SVG opacity + transform animations — zero heavy blur filters.
 */
function CornerFireworkBurst({
  side,
  colorA,
  colorB,
}: {
  side: 'left' | 'right';
  colorA: string;
  colorB: string;
}) {
  const rays = useMemo(() => {
    const count = 14;
    return Array.from({ length: count }, (_, i) => {
      const angle = (i * 360) / count;
      const rad = (angle * Math.PI) / 180;
      const len = i % 2 === 0 ? 48 : 34;
      return {
        x2: 60 + Math.cos(rad) * len,
        y2: 60 + Math.sin(rad) * len,
        tipX: 60 + Math.cos(rad) * (len + 4),
        tipY: 60 + Math.sin(rad) * (len + 4),
        col: i % 2 === 0 ? colorA : colorB,
      };
    });
  }, [colorA, colorB]);

  return (
    <div
      className={`season-layer-gpu pointer-events-none fixed top-6 ${
        side === 'left' ? '-left-2 sm:left-3' : '-right-2 sm:right-3'
      } z-[2] w-[96px] h-[96px] sm:w-[132px] sm:h-[132px] select-none`}
      aria-hidden="true"
    >
      <svg
        viewBox="0 0 120 120"
        className={`w-full h-full overflow-visible ${
          side === 'left' ? 'season-firework-a' : 'season-firework-b'
        }`}
      >
        <circle cx="60" cy="60" r="46" fill={colorA} opacity="0.06" />
        {rays.map((r, idx) => (
          <g key={idx}>
            <line
              x1="60"
              y1="60"
              x2={r.x2}
              y2={r.y2}
              stroke={r.col}
              strokeWidth="1.4"
              strokeLinecap="round"
              strokeDasharray="6 4"
              opacity="0.7"
            />
            <circle cx={r.tipX} cy={r.tipY} r="2.2" fill={r.col} opacity="0.92" />
            <circle cx={r.tipX} cy={r.tipY} r="0.9" fill="#FFFFFF" />
          </g>
        ))}
        <circle cx="60" cy="60" r="3.2" fill="#FEF3C7" />
      </svg>
    </div>
  );
}

interface SeasonalOverlayProps {
  enabled: boolean;
  config?: SeasonUpdateConfig;
}

/**
 * Silky-smooth 60 FPS New Year 2027 atmospheric layer — golden sparkles,
 * subtle corner fireworks, celebration top lights, and edge rails.
 */
export function SeasonalOverlay({
  enabled,
  config = ACTIVE_SEASON_UPDATE,
}: SeasonalOverlayProps) {
  const bulbColors = config.decorations.bulbColors?.length
    ? config.decorations.bulbColors
    : ['#FCD34D', '#F8FAFC', '#A78BFA', '#F59E0B', '#38BDF8', '#FEF3C7'];

  const pieces = useMemo<FloatingPiece[]>(() => {
    if (!config.decorations.enabled || !config.decorations.showParticles) return [];
    const count = Math.max(8, Math.min(24, config.decorations.floatingCount || 20));
    const rand = seededRandom(20270101);
    const kinds: FloatingPiece['kind'][] = [
      'confetti',
      'confetti',
      'dot',
      'dot',
      'sparkle',
      'star',
    ];

    return Array.from({ length: count }, (_, idx) => {
      const kind = kinds[Math.floor(rand() * kinds.length)];
      const isFine = kind === 'dot';
      return {
        id: idx,
        leftPct: Math.round((idx / count) * 96 + rand() * 3),
        size: isFine ? Math.round(6 + rand() * 5) : Math.round(10 + rand() * 7),
        delaySec: Number((rand() * 14).toFixed(2)),
        durationSec: Number((10 + rand() * 12).toFixed(2)),
        driftPx: Math.round((rand() - 0.5) * 52),
        opacity: isFine ? 0.58 : 0.62,
        color: bulbColors[idx % bulbColors.length],
        kind,
      };
    });
  }, [
    bulbColors,
    config.decorations.enabled,
    config.decorations.floatingCount,
    config.decorations.showParticles,
  ]);

  const twinkleStars = useMemo<TwinkleStar[]>(() => {
    if (!config.decorations.enabled) return [];
    const count = Math.max(6, Math.min(20, config.decorations.twinkleStarCount || 18));
    const rand = seededRandom(20271231);
    return Array.from({ length: count }, (_, i) => ({
      id: i,
      leftPct: Math.round(3 + rand() * 94),
      topPct: Math.round(6 + rand() * 86),
      size: Math.round(4 + rand() * 6),
      delaySec: Number((rand() * 3.2).toFixed(2)),
      durationSec: Number((1.8 + rand() * 2.1).toFixed(2)),
      color: bulbColors[i % bulbColors.length],
    }));
  }, [bulbColors, config.decorations.enabled, config.decorations.twinkleStarCount]);

  if (!enabled || !config.decorations.enabled) {
    return null;
  }

  return (
    <>
      {config.decorations.showLightRope && (
        <CelebrationLightStrip
          colors={bulbColors}
          bulbCount={config.decorations.ropeBulbCount}
        />
      )}

      <div
        className="seasonal-overlay-layer season-layer-gpu pointer-events-none fixed inset-0 z-[1] overflow-hidden select-none"
        aria-hidden="true"
        data-testid="seasonal-overlay"
      >
        {/* Rich colorful ambient washes (champagne gold, rose gold, violet, cyan, teal) */}
        <div
          className="absolute inset-0 pointer-events-none"
          style={{
            background:
              'radial-gradient(ellipse 46% 36% at 10% 4%, rgba(245,208,107,0.22), transparent 70%), radial-gradient(ellipse 44% 34% at 90% 4%, rgba(168,85,247,0.24), transparent 70%), radial-gradient(ellipse 38% 30% at 86% 48%, rgba(244,114,182,0.16), transparent 72%), radial-gradient(ellipse 38% 30% at 14% 58%, rgba(45,212,191,0.15), transparent 72%), radial-gradient(ellipse 46% 28% at 50% 98%, rgba(56,189,248,0.16), transparent 72%)',
          }}
        />

        {/* Twinkling champagne & silver stars */}
        {twinkleStars.map((st) => (
          <span
            key={st.id}
            className="season-twinkle-dot absolute rounded-full"
            style={{
              left: `${st.leftPct}%`,
              top: `${st.topPct}%`,
              width: `${st.size}px`,
              height: `${st.size}px`,
              background: `radial-gradient(circle, #FFFFFF 0%, ${st.color} 45%, transparent 78%)`,
              animationDelay: `${st.delaySec}s`,
              animationDuration: `${st.durationSec}s`,
            }}
          />
        ))}

        {/* Soft blooming colorful gold, rose, violet & cyan corner fireworks */}
        {config.decorations.showFireworks && (
          <>
            <CornerFireworkBurst side="left" colorA="#F5D06B" colorB="#38BDF8" />
            <CornerFireworkBurst side="right" colorA="#F472B6" colorB="#A855F7" />
          </>
        )}

        {/* Lightweight GPU-only drifting golden confetti & sparkles */}
        {pieces.map((p) => (
          <span
            key={p.id}
            className="seasonal-float-item absolute -top-10 flex items-center justify-center"
            style={{
              left: `${p.leftPct}%`,
              width: `${p.size}px`,
              height: `${p.size}px`,
              opacity: p.opacity,
              color: p.color,
              animationDelay: `-${p.delaySec}s`,
              animationDuration: `${p.durationSec}s`,
              ['--drift-x' as string]: `${p.driftPx}px`,
            }}
          >
            {p.kind === 'dot' && (
              <span
                className="block rounded-full"
                style={{
                  width: `${Math.max(4, p.size * 0.65)}px`,
                  height: `${Math.max(4, p.size * 0.65)}px`,
                  backgroundColor: p.color,
                }}
              />
            )}
            {p.kind === 'confetti' && (
              <span
                className="block rounded-[1px]"
                style={{
                  width: `${Math.max(4, p.size * 0.42)}px`,
                  height: `${Math.max(7, p.size * 0.85)}px`,
                  backgroundColor: p.color,
                }}
              />
            )}
            {p.kind === 'star' && (
              <Star className="w-full h-full fill-current" strokeWidth={1.2} />
            )}
            {p.kind === 'sparkle' && (
              <Sparkles className="w-full h-full" strokeWidth={1.7} />
            )}
          </span>
        ))}
      </div>

      {/* Glimmering prismatic gold & jewel-tone edge light rails (no round Christmas bulbs!) */}
      {config.decorations.showLightRope && (
        <>
          {(['left', 'right'] as const).map((side) => (
            <div
              key={side}
              data-testid={`seasonal-side-lights-${side}`}
              aria-hidden="true"
              className={`season-layer-gpu pointer-events-none fixed top-0 bottom-0 z-30 w-[10px] overflow-hidden ${
                side === 'left' ? 'left-0' : 'right-0'
              }`}
            >
              {/* Luminous vertical colorful prism beam */}
              <div
                className="absolute inset-y-0 w-[2px]"
                style={{
                  [side === 'left' ? 'left' : 'right']: '0px',
                  background:
                    'linear-gradient(to bottom, transparent 0%, #F5D06B 14%, #F472B6 34%, #A855F7 52%, #38BDF8 70%, #2DD4BF 86%, transparent 100%)',
                  boxShadow:
                    side === 'left'
                      ? '2px 0 12px rgba(245,208,107,0.45)'
                      : '-2px 0 12px rgba(168,85,247,0.45)',
                }}
              />
              {/* Traveling glimmer sheen gliding smoothly down the gold-prism beam */}
              <div
                className="season-edge-glimmer absolute inset-x-0 h-[140px]"
                style={{
                  [side === 'left' ? 'left' : 'right']: '0px',
                  width: '3px',
                  background:
                    'linear-gradient(to bottom, transparent, #FFFFFF 45%, #F5D06B 65%, transparent)',
                  animationDelay: side === 'right' ? '1.8s' : '0s',
                }}
              />
              {/* Tiny 4-point diamond glints shimmering softly along the ribbon */}
              {[14, 30, 48, 66, 84].map((topPct, i) => {
                const col = bulbColors[(i + (side === 'right' ? 2 : 0)) % bulbColors.length];
                const anim =
                  (i + (side === 'right' ? 1 : 0)) % 3 === 0
                    ? 'season-bulb-a'
                    : (i + (side === 'right' ? 1 : 0)) % 3 === 1
                    ? 'season-bulb-b'
                    : 'season-bulb-c';
                return (
                  <span
                    key={topPct}
                    className={`absolute block w-[5px] h-[5px] rotate-45 ${anim}`}
                    style={{
                      top: `${topPct}%`,
                      [side === 'left' ? 'left' : 'right']: '2px',
                      backgroundColor: col,
                      boxShadow: `0 0 9px 1px ${col}`,
                      animationDelay: `${(i * 0.35).toFixed(2)}s`,
                    }}
                  />
                );
              })}
            </div>
          ))}
        </>
      )}
    </>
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
 * Luxury New Year 2027 promo banner featuring the live global Lagos (WAT)
 * shining countdown (DD : HH : MM : SS), flipping seamlessly at midnight
 * into the live "Happy New Year 2027!" celebration.
 */
export function SeasonalBanner({
  enabled,
  config = ACTIVE_SEASON_UPDATE,
  compact = false,
  onAction,
  actionLabel,
}: SeasonalBannerProps) {
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    if (!enabled) return;
    const id = window.setInterval(() => setNowMs(Date.now()), 1_000);
    return () => window.clearInterval(id);
  }, [enabled]);

  if (!enabled) return null;

  const liveConfig = resolveEffectiveSeasonConfig(config, nowMs);
  const countdown = getNewYearCountdown(nowMs);
  const showCountdown = liveConfig.style === 'newyear' && !countdown.reached;

  const units = [
    { label: 'Days', value: pad2(countdown.days) },
    { label: 'Hrs', value: pad2(countdown.hours) },
    { label: 'Min', value: pad2(countdown.minutes) },
    { label: 'Sec', value: pad2(countdown.seconds) },
  ];

  return (
    <div
      data-testid="seasonal-banner"
      className="season-banner-frame relative p-[1.5px] rounded-2xl overflow-hidden"
    >
      <div
        className={`relative rounded-[14.5px] overflow-hidden bg-gradient-to-r from-[#0E0B18] via-[#161124] to-[#1F1507] ${
          compact ? 'px-3.5 py-3' : 'px-4 py-4 sm:px-6 sm:py-5'
        }`}
      >
        {/* GPU-only metallic champagne sheen sweep */}
        <div
          className="season-banner-shimmer pointer-events-none absolute inset-0 opacity-30"
          aria-hidden="true"
        />

        <div className="relative flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3.5">
          {/* Headline & Copy */}
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] font-medium text-amber-200/85">
              <span>{countdown.timezoneLabel}</span>
              <span aria-hidden="true" className="text-amber-400/50">·</span>
              <span className="tabular-nums text-amber-300 font-semibold">
                {liveConfig.discountPercent}% off every plan
              </span>
            </div>
            <p
              className={`${
                compact ? 'text-base' : 'text-lg sm:text-xl'
              } font-bold tracking-tight bg-gradient-to-r from-amber-100 via-yellow-300 to-amber-200 bg-clip-text text-transparent mt-0.5`}
              style={{ textWrap: 'balance' }}
            >
              {liveConfig.bannerTitle}
            </p>
            <p
              className={`${
                compact ? 'text-xs' : 'text-xs sm:text-sm'
              } text-zinc-200/90 mt-0.5 leading-relaxed`}
            >
              {liveConfig.bannerSubtitle}
            </p>
          </div>

          {/* Global Shining Countdown to 2027 (Lagos Time / WAT) */}
          <div className="flex flex-wrap items-center gap-3 shrink-0">
            {showCountdown ? (
              <div
                data-testid="newyear-countdown"
                aria-label={`Countdown to 2027 Lagos time: ${countdown.formatted}`}
                className="flex items-center gap-1.5 sm:gap-2"
              >
                {units.map((u, idx) => (
                  <div key={u.label} className="flex items-center gap-1.5 sm:gap-2">
                    <div className="season-countdown-tile relative overflow-hidden min-w-[44px] sm:min-w-[54px] px-2 py-1.5 rounded-lg bg-[#0A0912]/90 border border-amber-300/35 text-center">
                      <span className="block font-mono text-base sm:text-lg font-bold leading-none tabular-nums bg-gradient-to-b from-amber-100 via-amber-300 to-amber-500 bg-clip-text text-transparent">
                        {u.value}
                      </span>
                      <span className="block text-[9px] uppercase tracking-wider text-amber-100/70 mt-1 leading-none">
                        {u.label}
                      </span>
                    </div>
                    {idx < units.length - 1 && (
                      <span
                        aria-hidden="true"
                        className="font-mono text-sm font-bold text-amber-300/80 season-bulb-a"
                      >
                        :
                      </span>
                    )}
                  </div>
                ))}
              </div>
            ) : (
              <div
                data-testid="newyear-celebration-mark"
                className="season-countdown-tile px-3.5 py-2 rounded-lg bg-[#0A0912]/90 border border-amber-300/45 text-center"
              >
                <span className="block font-mono text-base sm:text-lg font-bold tracking-wider tabular-nums bg-gradient-to-r from-amber-100 via-yellow-300 to-amber-200 bg-clip-text text-transparent">
                  2027
                </span>
                <span className="block text-[10px] text-amber-200/80 leading-none mt-0.5">
                  Live Celebration
                </span>
              </div>
            )}

            {onAction && actionLabel && (
              <button
                type="button"
                onClick={onAction}
                className="shrink-0 min-h-[40px] px-4 rounded-xl bg-gradient-to-r from-amber-400 via-yellow-400 to-amber-500 hover:brightness-105 text-zinc-950 text-xs font-bold tracking-wide transition-transform active:scale-95 cursor-pointer whitespace-nowrap"
              >
                {actionLabel}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

interface GlobalNewYearCountdownBarProps {
  enabled: boolean;
  config?: SeasonUpdateConfig;
  prominent?: boolean;
  onAction?: () => void;
  onPreviewReveal?: () => void;
}

/**
 * Big global New Year 2027 countdown mounted above EVERY page/tab in the app
 * (extra bold on Pairing & Dashboard), locked strictly to Lagos time (WAT).
 */
export function GlobalNewYearCountdownBar({
  enabled,
  config = ACTIVE_SEASON_UPDATE,
  prominent = false,
  onAction,
  onPreviewReveal,
}: GlobalNewYearCountdownBarProps) {
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    if (!enabled) return;
    const id = window.setInterval(() => setNowMs(Date.now()), 1_000);
    return () => window.clearInterval(id);
  }, [enabled]);

  if (!enabled || config.style !== 'newyear') return null;

  const liveConfig = resolveEffectiveSeasonConfig(config, nowMs);
  const countdown = getNewYearCountdown(nowMs);
  const units = [
    { label: 'Days', value: pad2(countdown.days) },
    { label: 'Hours', value: pad2(countdown.hours) },
    { label: 'Minutes', value: pad2(countdown.minutes) },
    { label: 'Seconds', value: pad2(countdown.seconds) },
  ];

  return (
    <section
      data-testid="global-newyear-countdown"
      className="season-banner-frame relative p-[1.5px] rounded-2xl overflow-hidden mb-5"
      aria-label="Global New Year 2027 countdown"
    >
      <div
        className={`relative rounded-[14.5px] overflow-hidden bg-gradient-to-r from-[#0C0A16] via-[#171128] to-[#1D1508] ${
          prominent ? 'px-4 py-4 sm:px-7 sm:py-6' : 'px-4 py-3 sm:px-5 sm:py-3.5'
        }`}
      >
        <div
          className="season-banner-shimmer pointer-events-none absolute inset-0 opacity-30"
          aria-hidden="true"
        />

        <div className="relative flex flex-col xl:flex-row xl:items-center xl:justify-between gap-4">
          <div className="min-w-0">
            <p className="text-[11px] font-medium text-amber-200/85">
              <span>{countdown.timezoneLabel}</span>
              <span aria-hidden="true" className="mx-2 text-amber-400/50">·</span>
              <span className="text-amber-300 font-semibold tabular-nums">
                {liveConfig.discountPercent}% off all plans
              </span>
              <span aria-hidden="true" className="mx-2 text-amber-400/50 hidden sm:inline">·</span>
              <span className="hidden sm:inline text-zinc-300/85">
                Auto-Wish toggle: Automation or <code className="text-amber-200">.newyear off</code>
              </span>
            </p>
            <h2
              className={`font-extrabold tracking-tight bg-gradient-to-r from-[#FEF3C7] via-[#F5D06B] to-[#F472B6] bg-clip-text text-transparent mt-0.5 ${
                prominent ? 'text-xl sm:text-2xl lg:text-3xl' : 'text-base sm:text-lg'
              }`}
              style={{ textWrap: 'balance' }}
            >
              {countdown.reached ? 'Happy New Year 2027!' : 'Global Countdown to 2027'}
            </h2>
          </div>

          <div className="flex flex-wrap items-center justify-between sm:justify-start gap-2.5 sm:gap-3 shrink-0">
            {!countdown.reached ? (
              <div className="flex items-center gap-1.5 sm:gap-2">
                {units.map((u, idx) => (
                  <div key={u.label} className="flex items-center gap-1.5 sm:gap-2">
                    <div
                      className={`season-countdown-tile rounded-xl bg-[#090811]/95 border border-amber-300/40 text-center ${
                        prominent
                          ? 'min-w-[58px] sm:min-w-[78px] px-2.5 py-2 sm:px-3.5 sm:py-2.5'
                          : 'min-w-[46px] sm:min-w-[58px] px-2 py-1.5'
                      }`}
                    >
                      <span
                        className={`block font-mono font-black leading-none tabular-nums bg-gradient-to-b from-[#FFFBEB] via-[#F5D06B] to-[#D97706] bg-clip-text text-transparent ${
                          prominent ? 'text-2xl sm:text-4xl' : 'text-lg sm:text-2xl'
                        }`}
                      >
                        {u.value}
                      </span>
                      <span className="block text-[9px] sm:text-[10px] uppercase tracking-wider text-amber-100/70 mt-1 leading-none">
                        {u.label}
                      </span>
                    </div>
                    {idx < units.length - 1 && (
                      <span
                        aria-hidden="true"
                        className={`font-mono font-bold text-amber-300/80 season-bulb-a ${
                          prominent ? 'text-xl sm:text-3xl' : 'text-base sm:text-xl'
                        }`}
                      >
                        :
                      </span>
                    )}
                  </div>
                ))}
              </div>
            ) : (
              <div className="season-countdown-tile px-4 py-2 rounded-xl bg-[#090811]/95 border border-amber-300/50 text-center">
                <span
                  className={`block font-mono font-black tracking-wider tabular-nums bg-gradient-to-r from-[#FEF3C7] via-[#F5D06B] to-[#38BDF8] bg-clip-text text-transparent ${
                    prominent ? 'text-2xl sm:text-3xl' : 'text-lg sm:text-xl'
                  }`}
                >
                  2027 LIVE
                </span>
              </div>
            )}

            <div className="flex items-center gap-2">
              {onPreviewReveal && (
                <button
                  type="button"
                  data-testid="preview-newyear-reveal-btn"
                  onClick={onPreviewReveal}
                  className="min-h-[38px] px-3.5 rounded-xl bg-white/[0.08] hover:bg-white/[0.14] border border-amber-300/35 text-amber-100 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer"
                >
                  Test 2027 Reveal
                </button>
              )}
              {onAction && (
                <button
                  type="button"
                  onClick={onAction}
                  className="min-h-[38px] px-3.5 rounded-xl bg-gradient-to-r from-[#F5D06B] via-amber-400 to-amber-500 hover:brightness-105 text-zinc-950 text-xs font-bold transition-transform active:scale-95 whitespace-nowrap cursor-pointer"
                >
                  25% Off Plans
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

