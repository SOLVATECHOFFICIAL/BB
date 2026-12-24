import { useEffect, useMemo, useState } from 'react';
import { Bell, CandyCane, Gift, Snowflake, Sparkles, Star } from 'lucide-react';
import {
  ACTIVE_SEASON_UPDATE,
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
  kind: 'snowflake' | 'star' | 'sparkle' | 'gift' | 'candy' | 'bell' | 'dot';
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

/**
 * Lightweight, razor-sharp, vibrant glowing SVG Christmas Tree.
 * Uses pure GPU-composited opacity animations (ZERO CSS filter/blur repaints)
 * so it stays locked at 60 FPS even on budget phones.
 */
function GlowingChristmasTree({
  colors,
  flip = false,
  className = '',
}: {
  colors: string[];
  flip?: boolean;
  className?: string;
}) {
  const c = (idx: number) => colors[idx % colors.length] || '#FFD93D';

  const ornaments = [
    { x: 70, y: 56, r: 4.5, col: c(0), anim: 'season-bulb-a' },
    { x: 56, y: 76, r: 4.8, col: c(1), anim: 'season-bulb-b' },
    { x: 84, y: 79, r: 4.6, col: c(3), anim: 'season-bulb-c' },
    { x: 46, y: 102, r: 5, col: c(4), anim: 'season-bulb-b' },
    { x: 69, y: 98, r: 5.2, col: c(0), anim: 'season-bulb-a' },
    { x: 92, y: 105, r: 4.8, col: c(1), anim: 'season-bulb-c' },
    { x: 38, y: 132, r: 5.3, col: c(3), anim: 'season-bulb-c' },
    { x: 58, y: 126, r: 5, col: c(5), anim: 'season-bulb-a' },
    { x: 80, y: 129, r: 5.4, col: c(0), anim: 'season-bulb-b' },
    { x: 100, y: 134, r: 5, col: c(4), anim: 'season-bulb-a' },
    { x: 30, y: 158, r: 5.5, col: c(1), anim: 'season-bulb-b' },
    { x: 52, y: 156, r: 5.2, col: c(3), anim: 'season-bulb-c' },
    { x: 74, y: 160, r: 5.5, col: c(4), anim: 'season-bulb-a' },
    { x: 94, y: 155, r: 5.2, col: c(0), anim: 'season-bulb-b' },
    { x: 110, y: 162, r: 4.8, col: c(5), anim: 'season-bulb-c' },
  ];

  const suffix = flip ? 'r' : 'l';

  return (
    <div
      className={`season-tree-wrap relative select-none pointer-events-none ${className}`}
      style={flip ? { transform: 'scaleX(-1) translateZ(0)' } : { transform: 'translateZ(0)' }}
    >
      {/* Pre-baked smooth radial aura — zero blur filter cost */}
      <div
        className="absolute inset-x-0 bottom-4 top-4 rounded-full pointer-events-none"
        style={{
          background:
            'radial-gradient(circle, rgba(34,229,122,0.38) 0%, rgba(251,191,36,0.24) 38%, rgba(255,46,76,0.20) 62%, rgba(192,132,252,0.10) 74%, transparent 80%)',
        }}
      />
      <svg viewBox="0 0 140 200" className="relative w-full h-full overflow-visible" aria-hidden="true">
        <defs>
          <linearGradient id={`treeGreenA-${suffix}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#4ADE80" />
            <stop offset="100%" stopColor="#047857" />
          </linearGradient>
          <linearGradient id={`treeGreenB-${suffix}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#10B981" />
            <stop offset="100%" stopColor="#064E3B" />
          </linearGradient>
          <linearGradient id={`treeGold-${suffix}`} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#FEF08A" />
            <stop offset="50%" stopColor="#FBBF24" />
            <stop offset="100%" stopColor="#EA580C" />
          </linearGradient>
          <radialGradient id={`starHalo-${suffix}`}>
            <stop offset="0%" stopColor="#FEF08A" stopOpacity="0.9" />
            <stop offset="45%" stopColor="#FBBF24" stopOpacity="0.4" />
            <stop offset="100%" stopColor="#FBBF24" stopOpacity="0" />
          </radialGradient>
        </defs>

        {/* Trunk */}
        <rect x="61" y="162" width="18" height="24" rx="3" fill="#78350F" />
        <rect x="65" y="162" width="5" height="24" fill="#B45309" opacity="0.65" />

        {/* Layered lush vibrant pine tiers */}
        <path
          d="M70 105 L10 168 Q70 177 130 168 Z"
          fill={`url(#treeGreenB-${suffix})`}
          stroke="#4ADE80"
          strokeWidth="1"
          strokeOpacity="0.55"
        />
        <path
          d="M70 74 L20 138 Q70 147 120 138 Z"
          fill={`url(#treeGreenA-${suffix})`}
          stroke="#86EFAC"
          strokeWidth="1"
          strokeOpacity="0.6"
        />
        <path
          d="M70 46 L33 106 Q70 114 107 106 Z"
          fill={`url(#treeGreenB-${suffix})`}
          stroke="#6EE7B7"
          strokeWidth="1"
          strokeOpacity="0.65"
        />
        <path
          d="M70 24 L45 72 Q70 80 95 72 Z"
          fill={`url(#treeGreenA-${suffix})`}
          stroke="#BBF7D0"
          strokeWidth="1.1"
          strokeOpacity="0.72"
        />

        {/* Golden shimmering garland tinsel curves */}
        <path d="M51 60 Q70 72 90 61" fill="none" stroke="#FDE047" strokeWidth="2.4" strokeLinecap="round" strokeDasharray="3.5 2.5" />
        <path d="M39 90 Q70 107 102 91" fill="none" stroke="#FBBF24" strokeWidth="2.5" strokeLinecap="round" strokeDasharray="4 2.5" />
        <path d="M27 122 Q70 141 113 122" fill="none" stroke="#FF69B4" strokeWidth="2.4" strokeLinecap="round" strokeDasharray="4 3" opacity="0.92" />
        <path d="M18 152 Q70 170 122 153" fill="none" stroke="#FDE047" strokeWidth="2.6" strokeLinecap="round" strokeDasharray="4.5 3" />

        {/* GPU-friendly glowing pulsing star topper (opacity + transform only) */}
        <circle className="season-bulb-a" cx="70" cy="20" r="24" fill={`url(#starHalo-${suffix})`} />
        <polygon
          className="season-star-pulse"
          style={{ transformOrigin: '70px 20px' }}
          points="70,3 74.5,14 86,15 77.2,22.5 80,33.5 70,27.2 60,33.5 62.8,22.5 54,15 65.5,14"
          fill={`url(#treeGold-${suffix})`}
          stroke="#FEF9C3"
          strokeWidth="1.1"
        />

        {/* Twinkling colorful glowing bulbs on tree */}
        {ornaments.map((o, idx) => (
          <g key={idx} className={o.anim} style={{ animationDelay: `${((idx % 5) * 0.25).toFixed(2)}s` }}>
            <circle cx={o.x} cy={o.y} r={o.r * 2.15} fill={o.col} opacity="0.34" />
            <circle cx={o.x} cy={o.y} r={o.r} fill={o.col} />
            <circle cx={o.x - 1.3} cy={o.y - 1.3} r={o.r * 0.36} fill="#FFFFFF" opacity="0.9" />
          </g>
        ))}

        {/* Vibrant wrapped gifts under the tree */}
        <rect x="18" y="170" width="27" height="22" rx="2.5" fill="#FF2E4C" stroke="#FECACA" strokeWidth="0.9" />
        <rect x="29" y="170" width="6" height="22" fill="#FDE047" />
        <rect x="18" y="178" width="27" height="5" fill="#FDE047" />
        <path d="M32 170 Q25 162 28 169 M32 170 Q39 162 36 169" fill="none" stroke="#FEF08A" strokeWidth="2.2" />

        <rect x="52" y="174" width="24" height="18" rx="2.5" fill="#0EA5E9" stroke="#BAE6FD" strokeWidth="0.9" />
        <rect x="61.5" y="174" width="5" height="18" fill="#FFFFFF" />
        <rect x="52" y="180.5" width="24" height="4.5" fill="#FFFFFF" />

        <rect x="85" y="168" width="30" height="24" rx="2.5" fill="#F59E0B" stroke="#FEF08A" strokeWidth="0.9" />
        <rect x="97" y="168" width="6" height="24" fill="#EC4899" />
        <rect x="85" y="177" width="30" height="5.5" fill="#EC4899" />
        <path d="M100 168 Q92 160 96 167 M100 168 Q108 160 104 167" fill="none" stroke="#FDE047" strokeWidth="2.2" />
      </svg>
    </div>
  );
}

/**
 * Full-width curved rope of blinking, glowing multicolor Christmas fairy bulbs.
 * Pure SVG + opacity keyframes only — buttery 60 FPS everywhere.
 */
function ChristmasLightRope({
  colors,
  bulbCount = 24,
}: {
  colors: string[];
  bulbCount?: number;
}) {
  const safeCount = Math.max(12, Math.min(32, bulbCount));
  const width = 1200;
  const height = 56;
  const swoops = 4;

  const wirePath = useMemo(() => {
    const segW = width / swoops;
    let d = `M 0 6`;
    for (let i = 0; i < swoops; i++) {
      const startX = i * segW;
      const midX = startX + segW / 2;
      const endX = startX + segW;
      d += ` Q ${midX} 34 ${endX} 6`;
    }
    return d;
  }, []);

  const bulbs = useMemo(() => {
    const segW = width / swoops;
    return Array.from({ length: safeCount }, (_, i) => {
      const tGlobal = (i + 0.5) / safeCount;
      const x = tGlobal * width;
      const segIdx = Math.min(swoops - 1, Math.floor(tGlobal * swoops));
      const localT = (x - segIdx * segW) / segW;
      const y = (1 - localT) * (1 - localT) * 6 + 2 * (1 - localT) * localT * 34 + localT * localT * 6;
      const color = colors[i % colors.length] || '#FFD93D';
      const anim = i % 3 === 0 ? 'season-bulb-a' : i % 3 === 1 ? 'season-bulb-b' : 'season-bulb-c';
      const delay = `${((i % 4) * 0.25).toFixed(2)}s`;
      return { id: i, x, y, color, anim, delay };
    });
  }, [colors, safeCount]);

  return (
    <div
      data-testid="seasonal-light-rope"
      className="season-layer-gpu pointer-events-none fixed inset-x-0 top-0 z-[45] h-[44px] sm:h-[54px] overflow-visible select-none"
      aria-hidden="true"
    >
      {/* Vibrant multicolor top ribbon strip with GPU-only living shimmer */}
      <div className="season-top-rainbow-bar absolute inset-x-0 top-0 h-[3px] overflow-hidden">
        <div className="season-top-rainbow-sheen absolute inset-y-0 left-0 w-1/2" />
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        preserveAspectRatio="none"
        className="w-full h-full overflow-visible"
      >
        {/* Festive pine garland rope */}
        <path d={wirePath} fill="none" stroke="#059669" strokeWidth="7.5" strokeLinecap="round" strokeOpacity="0.72" />
        <path d={wirePath} fill="none" stroke="#18181B" strokeWidth="2.8" strokeLinecap="round" />
        <path d={wirePath} fill="none" stroke="#FDE047" strokeWidth="1.4" strokeDasharray="6 10" strokeOpacity="0.75" />

        {/* Blinking multicolor glowing teardrop bulbs (opacity-only animation) */}
        {bulbs.map((b) => (
          <g key={b.id} transform={`translate(${b.x}, ${b.y})`}>
            <rect x="-3.2" y="-1" width="6.4" height="6.2" rx="1.6" fill="#27272A" />
            <g className={b.anim} style={{ animationDelay: b.delay }}>
              <circle cx="0" cy="12" r="15.5" fill={b.color} opacity="0.28" />
              <circle cx="0" cy="12" r="8.8" fill={b.color} opacity="0.55" />
              <ellipse cx="0" cy="12.5" rx="5" ry="7.2" fill={b.color} />
              <ellipse cx="-1.3" cy="10.2" rx="1.7" ry="2.7" fill="#FFFFFF" opacity="0.94" />
            </g>
          </g>
        ))}
      </svg>
    </div>
  );
}

/**
 * Hanging colorful baubles swaying gently from desktop top corners.
 */
function HangingCornerGarland({ side, colors }: { side: 'left' | 'right'; colors: string[] }) {
  const drops =
    side === 'left'
      ? [
          { x: 18, len: 54, r: 9, col: colors[0] || '#FF3B3B', delay: '0s' },
          { x: 46, len: 86, r: 11, col: colors[1] || '#FFD93D', delay: '0.4s' },
          { x: 76, len: 62, r: 8.5, col: colors[2] || '#22E57A', delay: '0.8s' },
        ]
      : [
          { x: 76, len: 64, r: 9, col: colors[2] || '#22E57A', delay: '0.3s' },
          { x: 46, len: 88, r: 11, col: colors[4] || '#FF69B4', delay: '0.7s' },
          { x: 18, len: 56, r: 8.5, col: colors[1] || '#FFD93D', delay: '1.1s' },
        ];

  return (
    <div
      className={`season-layer-gpu pointer-events-none fixed top-0 ${
        side === 'left' ? 'left-0' : 'right-0'
      } z-[44] w-[104px] h-[120px] hidden md:block select-none`}
      aria-hidden="true"
    >
      <svg viewBox="0 0 104 120" className="w-full h-full overflow-visible">
        {drops.map((d, idx) => (
          <g
            key={idx}
            className="season-garland-sway"
            style={{ transformOrigin: `${d.x}px 0px`, animationDelay: d.delay }}
          >
            <line x1={d.x} y1="0" x2={d.x} y2={d.len} stroke="#FDE047" strokeWidth="1.3" opacity="0.78" />
            <rect x={d.x - 3} y={d.len - 2} width="6" height="4" rx="1" fill="#FBBF24" />
            <circle cx={d.x} cy={d.len + d.r} r={d.r * 2.1} fill={d.col} opacity="0.22" />
            <circle cx={d.x} cy={d.len + d.r} r={d.r} fill={d.col} stroke="#FFFFFF" strokeOpacity="0.5" strokeWidth="1" />
            <circle cx={d.x - d.r * 0.3} cy={d.len + d.r * 0.65} r={d.r * 0.32} fill="#FFFFFF" opacity="0.9" />
          </g>
        ))}
      </svg>
    </div>
  );
}

interface SeasonalOverlayProps {
  enabled: boolean;
  config?: SeasonUpdateConfig;
}

/**
 * Silky-smooth 60 FPS animated festive layer — ZERO heavy blur filters,
 * ZERO per-particle drop-shadows, isolated GPU compositor layer so page
 * transitions and scrolling remain instant and lag-free on all devices.
 */
export function SeasonalOverlay({ enabled, config = ACTIVE_SEASON_UPDATE }: SeasonalOverlayProps) {
  const bulbColors = config.decorations.bulbColors?.length
    ? config.decorations.bulbColors
    : ['#FF2E4C', '#FFD93D', '#22E57A', '#38BDF8', '#FF69B4', '#C084FC', '#FFF3C4'];

  const pieces = useMemo<FloatingPiece[]>(() => {
    if (!config.decorations.enabled || !config.decorations.showParticles) return [];
    const count = Math.max(8, Math.min(26, config.decorations.floatingCount || 20));
    const rand = seededRandom(20261225);
    const kinds: FloatingPiece['kind'][] =
      config.style === 'christmas'
        ? ['snowflake', 'snowflake', 'dot', 'dot', 'star', 'sparkle', 'gift', 'candy', 'bell']
        : ['sparkle', 'star', 'dot'];

    return Array.from({ length: count }, (_, idx) => {
      const kind = kinds[Math.floor(rand() * kinds.length)];
      const isSnow = kind === 'snowflake' || kind === 'dot';
      return {
        id: idx,
        leftPct: Math.round((idx / count) * 96 + rand() * 3),
        size: isSnow ? Math.round(9 + rand() * 9) : Math.round(14 + rand() * 9),
        delaySec: Number((rand() * 12).toFixed(2)),
        durationSec: Number((9 + rand() * 12).toFixed(2)),
        driftPx: Math.round((rand() - 0.5) * 60),
        opacity: isSnow ? 0.62 : 0.58,
        color: isSnow
          ? idx % 3 === 0
            ? '#7DD3FC'
            : '#FFFFFF'
          : bulbColors[idx % bulbColors.length],
        kind,
      };
    });
  }, [
    bulbColors,
    config.decorations.enabled,
    config.decorations.floatingCount,
    config.decorations.showParticles,
    config.style,
  ]);

  const twinkleStars = useMemo<TwinkleStar[]>(() => {
    if (!config.decorations.enabled) return [];
    const count = Math.max(6, Math.min(18, config.decorations.twinkleStarCount || 14));
    const rand = seededRandom(99251226);
    return Array.from({ length: count }, (_, i) => ({
      id: i,
      leftPct: Math.round(3 + rand() * 94),
      topPct: Math.round(6 + rand() * 86),
      size: Math.round(5 + rand() * 7),
      delaySec: Number((rand() * 3).toFixed(2)),
      durationSec: Number((1.6 + rand() * 2).toFixed(2)),
      color: bulbColors[i % bulbColors.length],
    }));
  }, [bulbColors, config.decorations.enabled, config.decorations.twinkleStarCount]);

  if (!enabled || !config.decorations.enabled) {
    return null;
  }

  return (
    <>
      {config.decorations.showLightRope && (
        <ChristmasLightRope
          colors={bulbColors}
          bulbCount={config.decorations.ropeBulbCount}
        />
      )}

      {config.decorations.showHangingGarlands && (
        <>
          <HangingCornerGarland side="left" colors={bulbColors} />
          <HangingCornerGarland side="right" colors={bulbColors} />
        </>
      )}

      <div
        className="seasonal-overlay-layer season-layer-gpu pointer-events-none fixed inset-0 z-[1] overflow-hidden select-none"
        aria-hidden="true"
        data-testid="seasonal-overlay"
      >
        {/* Static rich pre-baked radial light washes (ZERO blur animation = 0% lag) */}
        <div
          className="absolute inset-0 pointer-events-none"
          style={{
            background:
              'radial-gradient(ellipse 46% 36% at 10% 4%, rgba(255,46,76,0.32), transparent 70%), radial-gradient(ellipse 46% 36% at 90% 4%, rgba(34,229,122,0.28), transparent 70%), radial-gradient(ellipse 46% 28% at 50% 98%, rgba(251,191,36,0.22), transparent 72%), radial-gradient(ellipse 32% 24% at 12% 72%, rgba(255,105,180,0.16), transparent 70%), radial-gradient(ellipse 34% 26% at 88% 70%, rgba(56,189,248,0.15), transparent 72%), radial-gradient(ellipse 28% 22% at 52% 24%, rgba(192,132,252,0.13), transparent 74%)',
          }}
        />

        {/* Twinkling colorful ambient stars (opacity-only, no box-shadow repaint) */}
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

        {/* Glowing animated Christmas trees with lights & wrapped gifts */}
        {config.decorations.showTrees && config.style === 'christmas' && (
          <>
            <GlowingChristmasTree
              colors={bulbColors}
              className="fixed bottom-14 sm:bottom-1 -left-2 sm:left-2 w-[88px] sm:w-[138px] lg:w-[168px] h-[126px] sm:h-[196px] lg:h-[240px] opacity-90"
            />
            <GlowingChristmasTree
              colors={bulbColors}
              flip
              className="fixed bottom-14 sm:bottom-1 -right-2 sm:right-2 w-[88px] sm:w-[138px] lg:w-[168px] h-[126px] sm:h-[196px] lg:h-[240px] opacity-90"
            />
          </>
        )}

        {/* Lightweight GPU-only falling snow & festive icons (no filter: drop-shadow!) */}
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
                  width: `${Math.max(5, p.size * 0.6)}px`,
                  height: `${Math.max(5, p.size * 0.6)}px`,
                  backgroundColor: p.color,
                }}
              />
            )}
            {p.kind === 'snowflake' && <Snowflake className="w-full h-full" strokeWidth={1.8} />}
            {p.kind === 'star' && <Star className="w-full h-full fill-current" strokeWidth={1.3} />}
            {p.kind === 'sparkle' && <Sparkles className="w-full h-full" strokeWidth={1.7} />}
            {p.kind === 'gift' && <Gift className="w-full h-full" strokeWidth={1.8} />}
            {p.kind === 'candy' && <CandyCane className="w-full h-full" strokeWidth={1.8} />}
            {p.kind === 'bell' && <Bell className="w-full h-full" strokeWidth={1.8} />}
          </span>
        ))}
      </div>

      {/* Shiny vertical twinkling fairy lights running down both left & right edges */}
      {config.decorations.showLightRope && (
        <>
          {(['left', 'right'] as const).map((side) => (
            <div
              key={side}
              data-testid={`seasonal-side-lights-${side}`}
              aria-hidden="true"
              className={`season-layer-gpu pointer-events-none fixed top-0 bottom-0 z-30 flex flex-col justify-between py-12 ${
                side === 'left' ? 'left-1 sm:left-1.5' : 'right-1 sm:right-1.5'
              }`}
            >
              <div
                className={`absolute top-0 bottom-0 w-px opacity-45 ${
                  side === 'left' ? 'left-1.5' : 'right-1.5'
                }`}
                style={{
                  background:
                    'linear-gradient(to bottom, transparent, rgba(251,191,36,0.75) 12%, rgba(255,46,76,0.65) 50%, rgba(34,229,122,0.75) 88%, transparent)',
                }}
              />
              {Array.from({ length: 14 }, (_, i) => {
                const col = bulbColors[(i + (side === 'right' ? 3 : 0)) % bulbColors.length];
                const anim =
                  (i + (side === 'right' ? 1 : 0)) % 3 === 0
                    ? 'season-bulb-a'
                    : (i + (side === 'right' ? 1 : 0)) % 3 === 1
                    ? 'season-bulb-b'
                    : 'season-bulb-c';
                return (
                  <span
                    key={i}
                    className={`relative block rounded-full ${anim}`}
                    style={{
                      width: i % 2 === 0 ? '7px' : '5.5px',
                      height: i % 2 === 0 ? '7px' : '5.5px',
                      backgroundColor: col,
                      boxShadow: `0 0 8px 2px ${col}AA`,
                      animationDelay: `${((i % 5) * 0.22).toFixed(2)}s`,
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
 * Bright, ultra-colorful Christmas promo banner with blinking mini bulb strip,
 * crisp rainbow border, shimmering sweep, bouncing gift, and live date-based OFF badge.
 * 100% GPU-composited for instant smooth transitions.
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
    const id = window.setInterval(() => setNowMs(Date.now()), 60_000);
    return () => window.clearInterval(id);
  }, [enabled]);

  if (!enabled) return null;

  const liveConfig = resolveEffectiveSeasonConfig(config, nowMs);

  const bulbColors = liveConfig.decorations.bulbColors?.length
    ? liveConfig.decorations.bulbColors
    : ['#FF2E4C', '#FFD93D', '#22E57A', '#38BDF8', '#FF69B4', '#C084FC'];

  const miniBulbs = compact ? 10 : 16;

  return (
    <div
      data-testid="seasonal-banner"
      className="season-banner-frame relative p-[2px] rounded-2xl overflow-hidden"
    >
      <div
        className={`relative rounded-[14px] overflow-hidden bg-gradient-to-r from-[#380B14] via-[#0F2C1E] to-[#341A08] ${
          compact ? 'px-3.5 pt-4 pb-3' : 'px-4 pt-5 pb-4 sm:px-6 sm:pt-6 sm:pb-5'
        }`}
      >
        {/* Mini blinking Christmas light string along top inside edge of banner */}
        <div
          className="pointer-events-none absolute inset-x-0 top-1.5 flex items-center justify-around px-2"
          aria-hidden="true"
        >
          {Array.from({ length: miniBulbs }, (_, i) => {
            const col = bulbColors[i % bulbColors.length];
            const anim =
              i % 3 === 0 ? 'season-bulb-a' : i % 3 === 1 ? 'season-bulb-b' : 'season-bulb-c';
            return (
              <span
                key={i}
                className={`block rounded-full ${anim}`}
                style={{
                  width: compact ? '6px' : '8px',
                  height: compact ? '6px' : '8px',
                  backgroundColor: col,
                  animationDelay: `${((i % 4) * 0.24).toFixed(2)}s`,
                }}
              />
            );
          })}
        </div>

        {/* GPU-only shimmer sweep */}
        <div
          className="season-banner-shimmer pointer-events-none absolute inset-0 opacity-25"
          aria-hidden="true"
        />

        <div className="relative flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="season-gift-bounce w-10 h-10 sm:w-11 sm:h-11 rounded-xl bg-gradient-to-br from-red-500/45 via-amber-400/35 to-emerald-500/45 border border-amber-300/60 flex items-center justify-center shrink-0">
              <Gift className="w-5 h-5 text-amber-200" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <p
                  className={`${
                    compact ? 'text-sm' : 'text-base sm:text-lg'
                  } font-extrabold tracking-tight bg-gradient-to-r from-amber-200 via-pink-200 to-emerald-200 bg-clip-text text-transparent`}
                >
                  {liveConfig.bannerTitle}
                </p>
                {liveConfig.discountPercent > 0 && (
                  <span className="inline-flex items-center gap-1 rounded-md bg-gradient-to-r from-red-600 via-pink-500 to-amber-500 px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-white tabular-nums season-bulb-a">
                    <Sparkles className="w-3 h-3" aria-hidden="true" />
                    {liveConfig.discountPercent}% OFF
                  </span>
                )}
              </div>
              <p className={`${compact ? 'text-[11px]' : 'text-xs sm:text-sm'} text-amber-50/95 mt-0.5`}>
                {liveConfig.bannerSubtitle}
              </p>
              {!compact && liveConfig.bannerTagline && (
                <p className="text-[11px] font-medium text-emerald-300 mt-0.5">
                  {liveConfig.bannerTagline}
                </p>
              )}
            </div>
          </div>

          {onAction && actionLabel && (
            <button
              type="button"
              onClick={onAction}
              className="shrink-0 min-h-[38px] px-4 rounded-xl bg-gradient-to-r from-red-500 via-pink-500 to-amber-500 hover:brightness-110 text-white text-xs font-bold tracking-wide transition-transform active:scale-95 cursor-pointer"
            >
              {actionLabel}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
