import { useEffect, useMemo, useState } from 'react';
import { RotateCcw, Sparkles, X } from 'lucide-react';

export interface NewYearRecapProfile {
  firstName: string;
  memberSinceYear: number | null;
  groupsCount: number;
  channelsCount: number;
  vaultItemsCount: number;
  antiDeleteCount: number;
  autoReactCount: number;
  autoReplyCount: number;
  statusLogsCount: number;
  isPaidOrActive: boolean;
  botConnected: boolean;
}

type PreviewPersonaKey = 'real' | 'leader' | 'newcomer';

const SAMPLE_PROFILES: Record<'leader' | 'newcomer', NewYearRecapProfile> = {
  leader: {
    firstName: 'David',
    memberSinceYear: 2025,
    groupsCount: 18,
    channelsCount: 7,
    vaultItemsCount: 42,
    antiDeleteCount: 29,
    autoReactCount: 164,
    autoReplyCount: 83,
    statusLogsCount: 51,
    isPaidOrActive: true,
    botConnected: true,
  },
  newcomer: {
    firstName: 'Amaka',
    memberSinceYear: 2026,
    groupsCount: 0,
    channelsCount: 0,
    vaultItemsCount: 0,
    antiDeleteCount: 0,
    autoReactCount: 0,
    autoReplyCount: 0,
    statusLogsCount: 0,
    isPaidOrActive: false,
    botConnected: false,
  },
};

interface ResolvedChapter {
  chapterTitle: string;
  chapterLine: string;
  toastLine: string;
  accentGradient: string;
  stats: Array<{ label: string; value: string }>;
}

function buildPersonalizedChapter(p: NewYearRecapProfile): ResolvedChapter {
  const safeName = p.firstName.trim() || 'Friend';
  const totalActions =
    p.autoReactCount + p.autoReplyCount + p.antiDeleteCount + p.statusLogsCount;
  const stats: Array<{ label: string; value: string }> = [];

  if (p.memberSinceYear) {
    stats.push({ label: 'With PHANTOM Since', value: String(p.memberSinceYear) });
  }
  if (p.groupsCount > 0) {
    stats.push({ label: 'Groups Connected', value: p.groupsCount.toLocaleString() });
  }
  if (p.channelsCount > 0) {
    stats.push({ label: 'Channels Followed', value: p.channelsCount.toLocaleString() });
  }
  if (p.vaultItemsCount > 0) {
    stats.push({ label: 'Moments Saved', value: p.vaultItemsCount.toLocaleString() });
  }
  if (totalActions > 0) {
    stats.push({ label: 'Automations Logged', value: totalActions.toLocaleString() });
  }

  // Distinct chapters so different users genuinely see different recaps & tone
  if (p.groupsCount >= 10) {
    return {
      chapterTitle: 'The Community Architect',
      chapterLine: `${safeName}, you kept ${p.groupsCount} vibrant communities moving smoothly through 2026.`,
      toastLine: 'May your voice, leadership, and impact multiply tenfold in 2027.',
      accentGradient: 'from-[#F5D06B] via-[#38BDF8] to-[#2DD4BF]',
      stats: stats.slice(0, 4),
    };
  }
  if (totalActions >= 20 || p.vaultItemsCount >= 5) {
    return {
      chapterTitle: 'The Automation Builder',
      chapterLine: `${safeName}, you saved hours letting your WhatsApp work smarter all through 2026.`,
      toastLine: 'Here is to effortless focus, faster wins, and bigger breakthroughs in 2027.',
      accentGradient: 'from-[#F5D06B] via-[#F472B6] to-[#A855F7]',
      stats: stats.slice(0, 4),
    };
  }
  if (p.isPaidOrActive) {
    return {
      chapterTitle: 'The Midnight VIP',
      chapterLine: `${safeName}, thank you for trusting PHANTOM as your companion into 2027.`,
      toastLine: 'Wishing you health, deep peace, and unstoppable prosperity in 2027.',
      accentGradient: 'from-[#FEF3C7] via-[#F5D06B] to-[#A855F7]',
      stats:
        stats.length > 0
          ? stats.slice(0, 4)
          : [
              { label: 'Access Tier', value: 'VIP' },
              { label: 'New Chapter', value: '2027' },
            ],
    };
  }
  return {
    chapterTitle: 'The 2027 Pioneer',
    chapterLine: `${safeName}, a fresh golden slate is waiting — your best chapter starts right now.`,
    toastLine: 'May 2027 surprise you with open doors, loyal blessings, and daily joy.',
    accentGradient: 'from-[#F5D06B] via-[#F472B6] to-[#38BDF8]',
    stats: [
      { label: 'Starting Fresh', value: '2027' },
      { label: 'New Year Discount', value: '25% Off' },
    ],
  };
}

const TOTAL_DURATION_MS = 16_500;

interface NewYear2027RevealProps {
  open: boolean;
  isPreview?: boolean;
  allowSampleSwitch?: boolean;
  realProfile: NewYearRecapProfile;
  onFinish: () => void;
}

/**
 * Cinematic full-screen 2026 → 2027 midnight handover & personalized user recap:
 *   Act 1 (0–2.4s):  Pure shimmering blank gold velvet opening
 *   Act 2 (2.4–6.8s): Giant 2027 sweeps in and physically pushes 2026 away + firework bloom
 *   Act 3 (6.8–13.0s): User's personalized 2026 history recap (real live data per account)
 *   Act 4 (13.0–15.6s): Sparkling 2027 toast & blessings
 *   Act 5 (15.6–16.5s): Smooth fade opening straight into the Dashboard
 */
export function NewYear2027Reveal({
  open,
  isPreview = false,
  allowSampleSwitch = false,
  realProfile,
  onFinish,
}: NewYear2027RevealProps) {
  const [elapsedMs, setElapsedMs] = useState(0);
  const [runSeed, setRunSeed] = useState(0);
  const [persona, setPersona] = useState<PreviewPersonaKey>('real');

  useEffect(() => {
    if (!open) {
      setElapsedMs(0);
      return;
    }
    const startMs = Date.now();
    const timer = window.setInterval(() => {
      const next = Date.now() - startMs;
      if (next >= TOTAL_DURATION_MS) {
        setElapsedMs(TOTAL_DURATION_MS);
        window.clearInterval(timer);
        if (!isPreview) {
          onFinish();
        }
      } else {
        setElapsedMs(next);
      }
    }, 60);
    return () => window.clearInterval(timer);
  }, [open, runSeed, isPreview, onFinish]);

  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [open]);

  const activeProfile =
    persona === 'real' ? realProfile : SAMPLE_PROFILES[persona];
  const chapter = useMemo(
    () => buildPersonalizedChapter(activeProfile),
    [activeProfile]
  );

  if (!open) return null;

  const progressPct = Math.min(100, (elapsedMs / TOTAL_DURATION_MS) * 100);
  const act: 1 | 2 | 3 | 4 | 5 =
    elapsedMs < 2_400
      ? 1
      : elapsedMs < 6_800
      ? 2
      : elapsedMs < 13_000
      ? 3
      : elapsedMs < 15_600
      ? 4
      : 5;

  const isFinishedPreview = isPreview && elapsedMs >= TOTAL_DURATION_MS;
  const fadingOut = !isPreview && act === 5;
  const safeName = activeProfile.firstName.trim() || 'Friend';

  return (
    <div
      data-testid="newyear-2027-reveal"
      role="dialog"
      aria-modal="true"
      aria-label="Welcome to 2027 celebration"
      className={`fixed inset-0 z-[200] flex flex-col items-center justify-center overflow-hidden transition-opacity duration-700 ${
        fadingOut ? 'opacity-0 pointer-events-none' : 'opacity-100'
      }`}
      style={{
        background:
          'radial-gradient(ellipse 90% 80% at 50% 42%, #3B2B0B 0%, #19110A 44%, #09070F 100%)',
      }}
    >
      {/* Pure molten-gold silk wash pulsing quietly underneath */}
      <div
        className="pointer-events-none absolute inset-0"
        aria-hidden="true"
        style={{
          background:
            'radial-gradient(ellipse 65% 45% at 22% 18%, rgba(245,208,107,0.28), transparent 68%), radial-gradient(ellipse 55% 40% at 80% 22%, rgba(168,85,247,0.22), transparent 68%), radial-gradient(ellipse 55% 40% at 50% 86%, rgba(244,114,182,0.16), transparent 72%), radial-gradient(ellipse 40% 30% at 18% 82%, rgba(45,212,191,0.14), transparent 70%)',
        }}
      />

      {/* Glimmering top shimmer bar */}
      <div className="season-top-gold-bar absolute inset-x-0 top-0 h-[3px] overflow-hidden">
        <div className="season-top-gold-sheen absolute inset-y-0 left-0 w-1/2" />
      </div>

      {/* Drifting golden ambient stardust (GPU compositor-only) */}
      <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden="true">
        {[
          { l: '8%', t: '18%', s: 4, c: '#F5D06B', d: '0s' },
          { l: '18%', t: '74%', s: 5, c: '#F472B6', d: '0.4s' },
          { l: '28%', t: '26%', s: 3, c: '#F8FAFC', d: '0.9s' },
          { l: '42%', t: '12%', s: 4, c: '#A855F7', d: '1.2s' },
          { l: '58%', t: '82%', s: 5, c: '#F5D06B', d: '0.6s' },
          { l: '72%', t: '20%', s: 4, c: '#38BDF8', d: '1.5s' },
          { l: '84%', t: '66%', s: 5, c: '#2DD4BF', d: '0.2s' },
          { l: '91%', t: '34%', s: 4, c: '#F5D06B', d: '1.1s' },
          { l: '66%', t: '46%', s: 3, c: '#FEF3C7', d: '0.8s' },
          { l: '34%', t: '62%', s: 3, c: '#F5D06B', d: '1.4s' },
        ].map((dot, idx) => (
          <span
            key={idx}
            className="season-twinkle-dot absolute rounded-full"
            style={{
              left: dot.l,
              top: dot.t,
              width: `${dot.s * 2}px`,
              height: `${dot.s * 2}px`,
              background: `radial-gradient(circle, #FFFFFF 0%, ${dot.c} 48%, transparent 78%)`,
              animationDelay: dot.d,
              animationDuration: '2.2s',
            }}
          />
        ))}
      </div>

      {/* Preview Controls (ONLY visible when testing via Preview button) */}
      {isPreview && (
        <div className="absolute top-4 left-4 right-4 z-20 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {allowSampleSwitch && (
              <div className="flex items-center gap-1 p-1 rounded-xl bg-black/50 border border-amber-300/25">
                {(
                  [
                    { id: 'real', label: 'My Recap' },
                    { id: 'leader', label: 'Leader Sample' },
                    { id: 'newcomer', label: 'New User Sample' },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setPersona(item.id);
                      setRunSeed((n) => n + 1);
                      setElapsedMs(0);
                    }}
                    className={`px-2.5 py-1 text-[11px] font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
                      persona === item.id
                        ? 'bg-amber-400 text-zinc-950'
                        : 'text-amber-100/80 hover:text-white'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setRunSeed((n) => n + 1);
                setElapsedMs(0);
              }}
              className="min-h-[34px] inline-flex items-center gap-1.5 px-3 rounded-xl bg-black/50 hover:bg-black/70 border border-amber-300/30 text-xs font-semibold text-amber-100 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
              Replay
            </button>
            <button
              type="button"
              onClick={onFinish}
              className="min-h-[34px] inline-flex items-center gap-1 px-3 rounded-xl bg-amber-400 hover:bg-amber-300 text-xs font-bold text-zinc-950 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" aria-hidden="true" />
              Close
            </button>
          </div>
        </div>
      )}

      {/* Subtle Skip button for real midnight launch */}
      {!isPreview && (
        <button
          type="button"
          onClick={onFinish}
          className="absolute top-4 right-4 z-20 min-h-[34px] px-3.5 rounded-xl bg-black/35 hover:bg-black/55 border border-amber-300/25 text-xs font-medium text-amber-100/85 hover:text-white transition-colors cursor-pointer"
        >
          Skip to Dashboard →
        </button>
      )}

      {/* Center Stage */}
      <div className="relative z-10 w-full max-w-2xl px-6 text-center">
        {/* ACT 1: Pure Blank Molten Gold Opening */}
        {act === 1 && (
          <div className="ny-reveal-fade-in flex flex-col items-center gap-4">
            <div className="w-20 h-20 rounded-full border border-amber-300/45 flex items-center justify-center season-star-pulse">
              <Sparkles className="w-8 h-8 text-amber-200" aria-hidden="true" />
            </div>
            <p className="text-xs tracking-[0.28em] uppercase text-amber-200/80 font-medium">
              Midnight · Lagos Time
            </p>
          </div>
        )}

        {/* ACT 2: 2027 Pushes 2026 Away! */}
        {act === 2 && (
          <div className="relative flex flex-col items-center justify-center min-h-[220px] select-none">
            {/* Prismatic radial burst behind the handover */}
            <div
              className="ny-reveal-burst pointer-events-none absolute w-[320px] h-[320px] sm:w-[440px] sm:h-[440px] rounded-full"
              aria-hidden="true"
              style={{
                background:
                  'radial-gradient(circle, rgba(245,208,107,0.42) 0%, rgba(244,114,182,0.22) 34%, rgba(168,85,247,0.16) 58%, transparent 74%)',
              }}
            />
            <div className="relative w-full h-[120px] sm:h-[156px] flex items-center justify-center overflow-hidden">
              {/* Old Year: 2026 shoved off to the left into golden dust */}
              <span
                key={`old-${runSeed}-${persona}`}
                className="ny-year-push-out absolute font-mono text-6xl sm:text-8xl md:text-9xl font-black tracking-tight text-zinc-300/85 tabular-nums"
              >
                2026
              </span>
              {/* New Year: 2027 rockets in from the right claiming center stage */}
              <span
                key={`new-${runSeed}-${persona}`}
                className="ny-year-push-in absolute font-mono text-6xl sm:text-8xl md:text-9xl font-black tracking-tight bg-gradient-to-b from-[#FFFBEB] via-[#F5D06B] to-[#D97706] bg-clip-text text-transparent tabular-nums"
                style={{ filter: 'drop-shadow(0 0 28px rgba(245,208,107,0.45))' }}
              >
                2027
              </span>
            </div>
            <p className="ny-reveal-fade-up mt-3 text-sm sm:text-base font-semibold tracking-wide text-amber-100/95">
              Thank you, 2026. Welcome to your golden 2027.
            </p>
          </div>
        )}

        {/* ACT 3: Personalized History Recap */}
        {act === 3 && (
          <div
            key={`recap-${runSeed}-${persona}`}
            className="ny-reveal-fade-up space-y-6"
          >
            <div className="space-y-2">
              <p className="text-xs tracking-[0.2em] uppercase text-amber-200/80 font-medium">
                Your 2026 Story · {safeName}
              </p>
              <h2
                className={`text-3xl sm:text-5xl font-extrabold tracking-tight bg-gradient-to-r ${chapter.accentGradient} bg-clip-text text-transparent`}
                style={{ textWrap: 'balance' }}
              >
                {chapter.chapterTitle}
              </h2>
              <p className="text-sm sm:text-base text-zinc-200/90 max-w-lg mx-auto leading-relaxed">
                {chapter.chapterLine}
              </p>
            </div>

            {chapter.stats.length > 0 && (
              <div
                className={`grid gap-3 mx-auto max-w-xl ${
                  chapter.stats.length >= 4
                    ? 'grid-cols-2 sm:grid-cols-4'
                    : chapter.stats.length === 3
                    ? 'grid-cols-3'
                    : 'grid-cols-2'
                }`}
              >
                {chapter.stats.map((s) => (
                  <div
                    key={s.label}
                    className="rounded-xl bg-white/[0.05] border border-amber-300/25 px-3 py-4 text-center"
                  >
                    <p className="font-mono text-2xl sm:text-3xl font-bold text-amber-200 tabular-nums leading-none">
                      {s.value}
                    </p>
                    <p className="text-[11px] text-zinc-300/85 mt-1.5 leading-snug">
                      {s.label}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* ACT 4 & 5: Sparkling 2027 Toast */}
        {(act === 4 || act === 5) && (
          <div
            key={`toast-${runSeed}-${persona}`}
            className="ny-reveal-fade-up space-y-4"
          >
            <p className="text-xs tracking-[0.22em] uppercase text-amber-200/85 font-medium">
              Happy New Year 2027
            </p>
            <h2
              className="text-3xl sm:text-5xl font-black tracking-tight bg-gradient-to-r from-[#FEF3C7] via-[#F5D06B] to-[#F472B6] bg-clip-text text-transparent"
              style={{ textWrap: 'balance' }}
            >
              Cheers to you, {safeName}.
            </h2>
            <p className="text-sm sm:text-base text-zinc-200/95 max-w-md mx-auto leading-relaxed">
              {chapter.toastLine}
            </p>
            <p className="text-xs font-medium text-amber-300/90 pt-1">
              25% New Year Discount Live · Auto-Wish Active in 1-on-1 Chats
            </p>
            {isFinishedPreview && (
              <div className="pt-3 flex items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setRunSeed((n) => n + 1);
                    setElapsedMs(0);
                  }}
                  className="min-h-[40px] px-4 rounded-xl bg-white/10 hover:bg-white/15 border border-amber-300/35 text-xs font-semibold text-amber-100 cursor-pointer"
                >
                  Watch Again
                </button>
                <button
                  type="button"
                  onClick={onFinish}
                  className="min-h-[40px] px-5 rounded-xl bg-gradient-to-r from-amber-300 via-amber-400 to-amber-500 text-xs font-bold text-zinc-950 cursor-pointer"
                >
                  Enter Dashboard
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Subtle gold progress track along the bottom edge */}
      <div className="absolute inset-x-0 bottom-0 h-[3px] bg-white/10">
        <div
          className="h-full transition-[width] duration-75"
          style={{
            width: `${progressPct}%`,
            background:
              'linear-gradient(90deg, #F5D06B 0%, #F472B6 45%, #A855F7 75%, #38BDF8 100%)',
          }}
        />
      </div>
    </div>
  );
}
