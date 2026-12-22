import { useMemo } from 'react';
import { Bell, CandyCane, Gift, Snowflake, Sparkles, Star } from 'lucide-react';
import { ACTIVE_SEASON_UPDATE, type SeasonUpdateConfig } from '../config/update';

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
 * Detailed layered glowing SVG Christmas Tree with twinkling multicolor bulbs,
 * golden tinsel garland, pulsing star topper, and colorful wrapped gifts.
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

  return (
    <div
      className={`season-tree-wrap relative select-none pointer-events-none ${className}`}
      style={flip ? { transform: 'scaleX(-1)' } : undefined}
    >
      {/* Warm radiant tree aura */}
      <div
        className="season-tree-aura absolute inset-x-4 bottom-6 top-8 rounded-full blur-2xl"
        style={{
          background:
            'radial-gradient(circle, rgba(34,229,122,0.34) 0%, rgba(251,191,36,0.20) 42%, rgba(239,68,68,0.18) 68%, transparent 80%)',
        }}
      />
      <svg
        viewBox="0 0 140 200"
        className="relative w-full h-full overflow-visible drop-shadow-[0_6px_18px_rgba(0,0,0,0.55)]"
        aria-hidden="true"
      >
        <defs>
          <linearGradient id={`treeGreenA-${flip ? 'r' : 'l'}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#34D399" />
            <stop offset="100%" stopColor="#065F46" />
          </linearGradient>
          <linearGradient id={`treeGreenB-${flip ? 'r' : 'l'}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#10B981" />
            <stop offset="100%" stopColor="#064E3B" />
          </linearGradient>
          <linearGradient id={`treeGold-${flip ? 'r' : 'l'}`} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#FEF08A" />
            <stop offset="50%" stopColor="#FBBF24" />
            <stop offset="100%" stopColor="#D97706" />
          </linearGradient>
        </defs>

        {/* Trunk */}
        <rect x="61" y="162" width="18" height="24" rx="3" fill="#78350F" />
        <rect x="65" y="162" width="5" height="24" fill="#92400E" opacity="0.7" />

        {/* Layered lush pine tiers */}
        <path
          d="M70 105 L12 168 Q70 176 128 168 Z"
          fill={`url(#treeGreenB-${flip ? 'r' : 'l'})`}
          stroke="#34D399"
          strokeWidth="0.9"
          strokeOpacity="0.45"
        />
        <path
          d="M70 74 L22 138 Q70 146 118 138 Z"
          fill={`url(#treeGreenA-${flip ? 'r' : 'l'})`}
          stroke="#6EE7B7"
          strokeWidth="0.9"
          strokeOpacity="0.5"
        />
        <path
          d="M70 46 L34 106 Q70 113 106 106 Z"
          fill={`url(#treeGreenB-${flip ? 'r' : 'l'})`}
          stroke="#6EE7B7"
          strokeWidth="0.9"
          strokeOpacity="0.55"
        />
        <path
          d="M70 24 L46 72 Q70 79 94 72 Z"
          fill={`url(#treeGreenA-${flip ? 'r' : 'l'})`}
          stroke="#A7F3D0"
          strokeWidth="1"
          strokeOpacity="0.65"
        />

        {/* Golden shimmering garland tinsel curves */}
        <path
          d="M52 60 Q70 71 89 61"
          fill="none"
          stroke="#FDE047"
          strokeWidth="2.1"
          strokeLinecap="round"
          strokeDasharray="3 2.5"
          opacity="0.9"
        />
        <path
          d="M40 90 Q70 106 101 91"
          fill="none"
          stroke="#FBBF24"
          strokeWidth="2.3"
          strokeLinecap="round"
          strokeDasharray="3.5 2.5"
          opacity="0.92"
        />
        <path
          d="M28 122 Q70 140 112 122"
          fill="none"
          stroke="#FDE047"
          strokeWidth="2.4"
          strokeLinecap="round"
          strokeDasharray="4 2.5"
          opacity="0.9"
        />
        <path
          d="M19 152 Q70 169 121 153"
          fill="none"
          stroke="#FBBF24"
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeDasharray="4 3"
          opacity="0.9"
        />

        {/* Glowing pulsing star topper */}
        <g className="season-star-pulse" style={{ transformOrigin: '70px 20px' }}>
          <circle cx="70" cy="20" r="14" fill="#FDE047" opacity="0.28" />
          <polygon
            points="70,4 74.2,14.2 85,15 76.8,22.2 79.4,32.8 70,27 60.6,32.8 63.2,22.2 55,15 65.8,14.2"
            fill={`url(#treeGold-${flip ? 'r' : 'l'})`}
            stroke="#FEF9C3"
            strokeWidth="1"
          />
        </g>

        {/* Twinkling colorful glowing bulbs on tree */}
        {ornaments.map((o, idx) => (
          <g key={idx} className={o.anim} style={{ animationDelay: `${(idx * 0.23).toFixed(2)}s` }}>
            <circle cx={o.x} cy={o.y} r={o.r * 2.1} fill={o.col} opacity="0.32" />
            <circle cx={o.x} cy={o.y} r={o.r} fill={o.col} />
            <circle cx={o.x - 1.3} cy={o.y - 1.3} r={o.r * 0.34} fill="#FFFFFF" opacity="0.88" />
          </g>
        ))}

        {/* Wrapped colorful gifts under the tree */}
        <g>
          {/* Left Red Gift */}
          <rect x="20" y="170" width="26" height="22" rx="2.5" fill="#EF4444" stroke="#FCA5A5" strokeWidth="0.8" />
          <rect x="30" y="170" width="6" height="22" fill="#FBBF24" />
          <rect x="20" y="178" width="26" height="5" fill="#FBBF24" />
          <path d="M33 170 Q26 162 29 169 M33 170 Q40 162 37 169" fill="none" stroke="#FDE047" strokeWidth="2.2" />

          {/* Center Blue Gift */}
          <rect x="52" y="174" width="24" height="18" rx="2.5" fill="#38BDF8" stroke="#BAE6FD" strokeWidth="0.8" />
          <rect x="61.5" y="174" width="5" height="18" fill="#FFFFFF" opacity="0.92" />
          <rect x="52" y="180.5" width="24" height="4.5" fill="#FFFFFF" opacity="0.92" />

          {/* Right Gold/Magenta Gift */}
          <rect x="86" y="168" width="28" height="24" rx="2.5" fill="#F59E0B" stroke="#FEF08A" strokeWidth="0.8" />
          <rect x="97" y="168" width="6" height="24" fill="#DC2626" />
          <rect x="86" y="177" width="28" height="5.5" fill="#DC2626" />
          <path d="M100 168 Q92 160 96 167 M100 168 Q108 160 104 167" fill="none" stroke="#FCA5A5" strokeWidth="2.2" />
        </g>
      </svg>
    </div>
  );
}

/**
 * Full-width curved rope of blinking, glowing multicolor Christmas fairy bulbs.
 * Rendered at the very top of the viewport with pointer-events-none so nothing is ever blocked.
 */
function ChristmasLightRope({
  colors,
  bulbCount = 28,
}: {
  colors: string[];
  bulbCount?: number;
}) {
  const safeCount = Math.max(12, Math.min(40, bulbCount));
  const width = 1200;
  const height = 56;
  const swoops = 4;

  // Build smooth scalloped garland wire path across 1200px wide viewBox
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
      // Exact quadratic bezier y coordinate along Q(midX, 34, endX, 6)
      const y = (1 - localT) * (1 - localT) * 6 + 2 * (1 - localT) * localT * 34 + localT * localT * 6;
      const color = colors[i % colors.length] || '#FFD93D';
      const anim = i % 3 === 0 ? 'season-bulb-a' : i % 3 === 1 ? 'season-bulb-b' : 'season-bulb-c';
      const delay = `${((i % 6) * 0.22).toFixed(2)}s`;
      return { id: i, x, y, color, anim, delay };
    });
  }, [colors, safeCount]);

  return (
    <div
      data-testid="seasonal-light-rope"
      className="pointer-events-none fixed inset-x-0 top-0 z-[45] h-[44px] sm:h-[56px] overflow-visible select-none"
      aria-hidden="true"
    >
      {/* Colorful top border glow ribbon */}
      <div className="season-top-rainbow-bar absolute inset-x-0 top-0 h-[3px]" />

      <svg
        viewBox={`0 0 ${width} ${height}`}
        preserveAspectRatio="none"
        className="w-full h-full overflow-visible"
      >
        {/* Festive dark green pine garland shadow behind wire */}
        <path
          d={wirePath}
          fill="none"
          stroke="#065F46"
          strokeWidth="7"
          strokeLinecap="round"
          strokeOpacity="0.65"
        />
        {/* Braided dark wire rope */}
        <path
          d={wirePath}
          fill="none"
          stroke="#1F2937"
          strokeWidth="2.8"
          strokeLinecap="round"
        />
        {/* Gold tinsel glint woven into rope */}
        <path
          d={wirePath}
          fill="none"
          stroke="#FDE047"
          strokeWidth="1.2"
          strokeDasharray="6 10"
          strokeOpacity="0.6"
        />

        {/* Blinking multicolor glowing teardrop bulbs */}
        {bulbs.map((b) => (
          <g key={b.id} transform={`translate(${b.x}, ${b.y})`}>
            {/* Socket cap */}
            <rect x="-3.2" y="-1" width="6.4" height="6.5" rx="1.6" fill="#27272A" stroke="#52525B" strokeWidth="0.6" />
            <g className={b.anim} style={{ animationDelay: b.delay }}>
              {/* Wide neon bloom glow */}
              <circle cx="0" cy="12" r="15" fill={b.color} opacity="0.28" />
              <circle cx="0" cy="12" r="8.5" fill={b.color} opacity="0.5" />
              {/* Teardrop glass bulb */}
              <ellipse cx="0" cy="12.5" rx="4.9" ry="7.2" fill={b.color} />
              {/* White hot core filament glint */}
              <ellipse cx="-1.3" cy="10.2" rx="1.6" ry="2.6" fill="#FFFFFF" opacity="0.92" />
            </g>
          </g>
        ))}
      </svg>
    </div>
  );
}

/**
 * Hanging glowing baubles & mini lights gently swaying from top corners.
 */
function HangingCornerGarland({ side, colors }: { side: 'left' | 'right'; colors: string[] }) {
  const drops =
    side === 'left'
      ? [
          { x: 18, len: 56, r: 9, col: colors[0] || '#FF3B3B', delay: '0s' },
          { x: 46, len: 88, r: 11, col: colors[1] || '#FFD93D', delay: '0.45s' },
          { x: 76, len: 64, r: 8, col: colors[2] || '#22E57A', delay: '0.9s' },
          { x: 104, len: 42, r: 7, col: colors[3] || '#38BDF8', delay: '1.25s' },
        ]
      : [
          { x: 104, len: 44, r: 7, col: colors[4] || '#FF69B4', delay: '0.2s' },
          { x: 76, len: 68, r: 9, col: colors[2] || '#22E57A', delay: '0.6s' },
          { x: 46, len: 92, r: 11, col: colors[0] || '#FF3B3B', delay: '1.0s' },
          { x: 18, len: 58, r: 8.5, col: colors[1] || '#FFD93D', delay: '1.4s' },
        ];

  return (
    <div
      className={`pointer-events-none fixed top-0 ${
        side === 'left' ? 'left-0' : 'right-0'
      } z-[44] w-[124px] h-[126px] hidden md:block select-none`}
      aria-hidden="true"
    >
      <svg viewBox="0 0 124 126" className="w-full h-full overflow-visible">
        {drops.map((d, idx) => (
          <g
            key={idx}
            className="season-garland-sway"
            style={{
              transformOrigin: `${d.x}px 0px`,
              animationDelay: d.delay,
            }}
          >
            <line x1={d.x} y1="0" x2={d.x} y2={d.len} stroke="#FDE047" strokeWidth="1.2" opacity="0.7" />
            <rect x={d.x - 3} y={d.len - 2} width="6" height="4" rx="1" fill="#FBBF24" />
            <circle cx={d.x} cy={d.len + d.r} r={d.r * 2.2} fill={d.col} opacity="0.22" className="season-bulb-b" style={{ animationDelay: d.delay }} />
            <circle cx={d.x} cy={d.len + d.r} r={d.r} fill={d.col} stroke="#FFFFFF" strokeOpacity="0.45" strokeWidth="0.9" />
            <circle cx={d.x - d.r * 0.3} cy={d.len + d.r * 0.65} r={d.r * 0.32} fill="#FFFFFF" opacity="0.88" />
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
 * Full vibrant, animated festive layer — light ropes, glowing Christmas trees,
 * hanging ornaments, twinkling starfield, and colorful falling snow & icons.
 * Everything disappears cleanly when the Admin Season toggle is switched OFF.
 */
export function SeasonalOverlay({ enabled, config = ACTIVE_SEASON_UPDATE }: SeasonalOverlayProps) {
  const bulbColors = config.decorations.bulbColors?.length
    ? config.decorations.bulbColors
    : ['#FF3B3B', '#FFD93D', '#22E57A', '#38BDF8', '#FF69B4', '#FFF3C4'];

  const pieces = useMemo<FloatingPiece[]>(() => {
    if (!config.decorations.enabled || !config.decorations.showParticles) return [];
    const count = Math.max(12, Math.min(50, config.decorations.floatingCount || 36));
    const rand = seededRandom(20261225);
    const kinds: FloatingPiece['kind'][] =
      config.style === 'christmas'
        ? [
            'snowflake',
            'snowflake',
            'snowflake',
            'dot',
            'dot',
            'star',
            'sparkle',
            'gift',
            'candy',
            'bell',
          ]
        : ['sparkle', 'star', 'dot'];

    return Array.from({ length: count }, (_, idx) => {
      const kind = kinds[Math.floor(rand() * kinds.length)];
      const isSnow = kind === 'snowflake' || kind === 'dot';
      return {
        id: idx,
        leftPct: Math.round((idx / count) * 97 + rand() * 3),
        size: isSnow ? Math.round(9 + rand() * 11) : Math.round(14 + rand() * 11),
        delaySec: Number((rand() * 14).toFixed(2)),
        durationSec: Number((8 + rand() * 14).toFixed(2)),
        driftPx: Math.round((rand() - 0.5) * 72),
        opacity: isSnow
          ? Number((0.35 + rand() * 0.45).toFixed(2))
          : Number((0.32 + rand() * 0.36).toFixed(2)),
        color: isSnow
          ? idx % 4 === 0
            ? '#BAE6FD'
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
    const count = Math.max(8, Math.min(36, config.decorations.twinkleStarCount || 20));
    const rand = seededRandom(99251226);
    return Array.from({ length: count }, (_, i) => ({
      id: i,
      leftPct: Math.round(2 + rand() * 96),
      topPct: Math.round(5 + rand() * 88),
      size: Math.round(4 + rand() * 7),
      delaySec: Number((rand() * 4).toFixed(2)),
      durationSec: Number((1.6 + rand() * 2.4).toFixed(2)),
      color: bulbColors[i % bulbColors.length],
    }));
  }, [bulbColors, config.decorations.enabled, config.decorations.twinkleStarCount]);

  if (!enabled || !config.decorations.enabled) {
    return null;
  }

  return (
    <>
      {/* 1. Top Curved Blinking Fairy-Light Rope & Rainbow Top Bar */}
      {config.decorations.showLightRope && (
        <ChristmasLightRope
          colors={bulbColors}
          bulbCount={config.decorations.ropeBulbCount}
        />
      )}

      {/* 2. Hanging Swaying Ornament Garlands (desktop corners) */}
      {config.decorations.showHangingGarlands && (
        <>
          <HangingCornerGarland side="left" colors={bulbColors} />
          <HangingCornerGarland side="right" colors={bulbColors} />
        </>
      )}

      {/* 3. Rich Atmospheric Background Layer (snow, twinkling stars, glowing corner trees) */}
      <div
        className="seasonal-overlay-layer pointer-events-none fixed inset-0 z-[1] overflow-hidden select-none"
        aria-hidden="true"
        data-testid="seasonal-overlay"
      >
        {/* Multi-color festive corner light washes */}
        <div
          className="season-ambient-wash absolute -top-20 left-0 w-[44vw] h-[44vh] rounded-full blur-3xl opacity-35"
          style={{ background: 'radial-gradient(circle, rgba(239,68,68,0.65), transparent 70%)' }}
        />
        <div
          className="season-ambient-wash absolute -top-20 right-0 w-[44vw] h-[44vh] rounded-full blur-3xl opacity-35"
          style={{
            background: 'radial-gradient(circle, rgba(16,185,129,0.58), transparent 70%)',
            animationDelay: '1.8s',
          }}
        />
        <div
          className="season-ambient-wash absolute bottom-0 left-1/2 -translate-x-1/2 w-[55vw] h-[28vh] rounded-full blur-3xl opacity-25"
          style={{
            background: 'radial-gradient(circle, rgba(251,191,36,0.55), transparent 70%)',
            animationDelay: '3.2s',
          }}
        />

        {/* Twinkling colorful ambient starlight dots */}
        {twinkleStars.map((st) => (
          <span
            key={st.id}
            className="season-twinkle-dot absolute rounded-full"
            style={{
              left: `${st.leftPct}%`,
              top: `${st.topPct}%`,
              width: `${st.size}px`,
              height: `${st.size}px`,
              backgroundColor: st.color,
              boxShadow: `0 0 ${st.size * 2.5}px ${st.color}, 0 0 ${st.size * 4}px ${st.color}`,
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
              className="fixed bottom-12 sm:bottom-1 -left-3 sm:left-2 w-[92px] sm:w-[140px] lg:w-[172px] h-[132px] sm:h-[200px] lg:h-[246px] opacity-85 sm:opacity-95"
            />
            <GlowingChristmasTree
              colors={bulbColors}
              flip
              className="fixed bottom-12 sm:bottom-1 -right-3 sm:right-2 w-[92px] sm:w-[140px] lg:w-[172px] h-[132px] sm:h-[200px] lg:h-[246px] opacity-85 sm:opacity-95"
            />
          </>
        )}

        {/* Falling colorful snow, candy canes, gifts, bells, and glowing stars */}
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
              filter: `drop-shadow(0 0 6px ${p.color})`,
              animationDelay: `-${p.delaySec}s`,
              animationDuration: `${p.durationSec}s`,
              ['--drift-x' as string]: `${p.driftPx}px`,
            }}
          >
            {p.kind === 'dot' && (
              <span
                className="block rounded-full"
                style={{
                  width: `${Math.max(4, p.size * 0.55)}px`,
                  height: `${Math.max(4, p.size * 0.55)}px`,
                  backgroundColor: p.color,
                }}
              />
            )}
            {p.kind === 'snowflake' && <Snowflake className="w-full h-full" strokeWidth={1.7} />}
            {p.kind === 'star' && <Star className="w-full h-full fill-current" strokeWidth={1.3} />}
            {p.kind === 'sparkle' && <Sparkles className="w-full h-full" strokeWidth={1.6} />}
            {p.kind === 'gift' && <Gift className="w-full h-full" strokeWidth={1.7} />}
            {p.kind === 'candy' && <CandyCane className="w-full h-full" strokeWidth={1.8} />}
            {p.kind === 'bell' && <Bell className="w-full h-full" strokeWidth={1.7} />}
          </span>
        ))}
      </div>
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
 * Show-stopping colorful animated Christmas promo banner with mini blinking bulb strip,
 * shimmering candy-gold border, glowing icons, and sparkling discount pill.
 */
export function SeasonalBanner({
  enabled,
  config = ACTIVE_SEASON_UPDATE,
  compact = false,
  onAction,
  actionLabel,
}: SeasonalBannerProps) {
  if (!enabled) return null;

  const bulbColors = config.decorations.bulbColors?.length
    ? config.decorations.bulbColors
    : ['#FF3B3B', '#FFD93D', '#22E57A', '#38BDF8', '#FF69B4'];

  const miniBulbs = compact ? 10 : 18;

  return (
    <div
      data-testid="seasonal-banner"
      className="season-banner-frame relative p-[2px] rounded-2xl overflow-hidden shadow-[0_12px_36px_rgba(239,68,68,0.28)]"
    >
      <div
        className={`relative rounded-[14px] overflow-hidden bg-gradient-to-r from-[#2D0A10] via-[#10261B] to-[#2B170A] ${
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
                  boxShadow: `0 0 8px ${col}, 0 0 14px ${col}`,
                  animationDelay: `${((i % 5) * 0.22).toFixed(2)}s`,
                }}
              />
            );
          })}
        </div>

        {/* Soft colorful animated shimmer sweep */}
        <div
          className="season-banner-shimmer pointer-events-none absolute inset-0 opacity-30"
          aria-hidden="true"
        />

        <div className="relative flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="season-gift-bounce w-10 h-10 sm:w-11 sm:h-11 rounded-xl bg-gradient-to-br from-red-500/35 via-amber-400/25 to-emerald-500/35 border border-amber-300/50 flex items-center justify-center shrink-0 shadow-[0_0_18px_rgba(251,191,36,0.35)]">
              <Gift className="w-5 h-5 text-amber-200" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <p
                  className={`${
                    compact ? 'text-sm' : 'text-base sm:text-lg'
                  } font-extrabold tracking-tight bg-gradient-to-r from-amber-200 via-red-200 to-emerald-200 bg-clip-text text-transparent`}
                >
                  {config.bannerTitle}
                </p>
                {config.discountPercent > 0 && (
                  <span className="season-badge-glow inline-flex items-center gap-1 rounded-md bg-gradient-to-r from-red-600 to-amber-500 px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-white shadow-[0_0_14px_rgba(251,191,36,0.45)] tabular-nums">
                    <Sparkles className="w-3 h-3" aria-hidden="true" />
                    {config.discountPercent}% OFF
                  </span>
                )}
              </div>
              <p className={`${compact ? 'text-[11px]' : 'text-xs sm:text-sm'} text-amber-50/90 mt-0.5`}>
                {config.bannerSubtitle}
              </p>
              {!compact && config.bannerTagline && (
                <p className="text-[11px] font-medium text-emerald-300/90 mt-0.5">
                  {config.bannerTagline}
                </p>
              )}
            </div>
          </div>

          {onAction && actionLabel && (
            <button
              type="button"
              onClick={onAction}
              className="season-cta-glow shrink-0 min-h-[38px] px-4 rounded-xl bg-gradient-to-r from-red-600 via-rose-500 to-amber-500 hover:brightness-110 text-white text-xs font-bold tracking-wide transition-all cursor-pointer shadow-[0_0_18px_rgba(239,68,68,0.45)]"
            >
              {actionLabel}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
