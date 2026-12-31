import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { Gift, MessageCircle, RotateCcw, ShieldCheck, Sparkles, Users, X } from 'lucide-react';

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
type RevealStage = 'open' | 'pack' | 'pass' | 'claim' | 'recap' | 'toast' | 'exit' | 'done';

const TOTAL_DURATION_MS = 17_500;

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

const CONFETTI_BURST = [
  { x: '-118px', y: '-88px', r: '-220deg', c: '#F5D06B', d: '0ms', s: 10 },
  { x: '112px', y: '-94px', r: '240deg', c: '#F472B6', d: '30ms', s: 9 },
  { x: '-84px', y: '-124px', r: '-160deg', c: '#38BDF8', d: '60ms', s: 8 },
  { x: '86px', y: '-122px', r: '180deg', c: '#A855F7', d: '40ms', s: 10 },
  { x: '-142px', y: '-24px', r: '-260deg', c: '#2DD4BF', d: '20ms', s: 8 },
  { x: '140px', y: '-22px', r: '260deg', c: '#FDE68A', d: '50ms', s: 9 },
  { x: '-104px', y: '66px', r: '-190deg', c: '#F472B6', d: '70ms', s: 8 },
  { x: '108px', y: '68px', r: '200deg', c: '#38BDF8', d: '80ms', s: 9 },
  { x: '-44px', y: '-138px', r: '-140deg', c: '#F8FAFC', d: '10ms', s: 7 },
  { x: '46px', y: '-136px', r: '150deg', c: '#F5D06B', d: '55ms', s: 7 },
  { x: '-62px', y: '88px', r: '-210deg', c: '#A855F7', d: '90ms', s: 8 },
  { x: '64px', y: '86px', r: '220deg', c: '#2DD4BF', d: '65ms', s: 8 },
];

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

interface NewYear2027RevealProps {
  open: boolean;
  isPreview?: boolean;
  allowSampleSwitch?: boolean;
  realProfile: NewYearRecapProfile;
  onFinish: () => void;
}

/**
 * Silky 60 FPS GPU-only 2026 → 2027 Midnight Celebration Reveal.
 * Driven strictly by 6 lightweight setTimeout transitions (zero 60ms setInterval
 * re-renders and zero animated drop-shadow filters) so Replay never hangs on phones.
 */
export function NewYear2027Reveal({
  open,
  isPreview = false,
  allowSampleSwitch = false,
  realProfile,
  onFinish,
}: NewYear2027RevealProps) {
  const [stage, setStage] = useState<RevealStage>('open');
  const [boxSealed, setBoxSealed] = useState(false);
  const [runSeed, setRunSeed] = useState(0);
  const [persona, setPersona] = useState<PreviewPersonaKey>('real');

  useEffect(() => {
    if (!open) {
      setStage('open');
      setBoxSealed(false);
      return;
    }

    setStage('open');
    setBoxSealed(false);

    const timers: number[] = [
      window.setTimeout(() => setStage('pack'), 1_400),
      window.setTimeout(() => setBoxSealed(true), 3_450),
      window.setTimeout(() => setStage('pass'), 4_200),
      window.setTimeout(() => setStage('claim'), 6_400),
      window.setTimeout(() => setStage('recap'), 8_600),
      window.setTimeout(() => setStage('toast'), 14_200),
      window.setTimeout(() => {
        if (isPreview) {
          setStage('done');
        } else {
          setStage('exit');
        }
      }, 16_700),
    ];

    if (!isPreview) {
      timers.push(window.setTimeout(() => onFinish(), TOTAL_DURATION_MS));
    }

    return () => {
      for (const id of timers) window.clearTimeout(id);
    };
  }, [open, runSeed, isPreview, onFinish]);

  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [open]);

  const activeProfile = persona === 'real' ? realProfile : SAMPLE_PROFILES[persona];
  const chapter = useMemo(() => buildPersonalizedChapter(activeProfile), [activeProfile]);

  if (!open) return null;

  const triggerReplay = (nextPersona?: PreviewPersonaKey) => {
    if (nextPersona) setPersona(nextPersona);
    setStage('open');
    setBoxSealed(false);
    setRunSeed((n) => n + 1);
  };

  const isFinishedPreview = isPreview && stage === 'done';
  const fadingOut = !isPreview && stage === 'exit';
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
      {/* Molten gold ambient wash */}
      <div
        className="pointer-events-none absolute inset-0"
        aria-hidden="true"
        style={{
          background:
            'radial-gradient(ellipse 65% 45% at 22% 18%, rgba(245,208,107,0.28), transparent 68%), radial-gradient(ellipse 55% 40% at 80% 22%, rgba(168,85,247,0.22), transparent 68%), radial-gradient(ellipse 55% 40% at 50% 86%, rgba(244,114,182,0.16), transparent 72%), radial-gradient(ellipse 40% 30% at 18% 82%, rgba(45,212,191,0.14), transparent 70%)',
        }}
      />

      {/* Glimmering top shimmer ribbon */}
      <div className="season-top-gold-bar absolute inset-x-0 top-0 h-[3px] overflow-hidden">
        <div className="season-top-gold-sheen absolute inset-y-0 left-0 w-1/2" />
      </div>

      {/* Preview Controls (visible when testing via Preview / Admin button) */}
      {isPreview && (
        <div className="absolute top-3.5 left-3.5 right-3.5 z-20 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {allowSampleSwitch && (
              <div className="flex items-center gap-1 p-1 rounded-xl bg-black/55 border border-amber-300/25">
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
                    onClick={() => triggerReplay(item.id)}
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
              onClick={() => triggerReplay()}
              className="min-h-[34px] inline-flex items-center gap-1.5 px-3 rounded-xl bg-black/55 hover:bg-black/75 border border-amber-300/30 text-xs font-semibold text-amber-100 cursor-pointer"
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

      {/* Center Stage (shakes smoothly right on 2027 catch/impact!) */}
      <div
        key={`stage-wrap-${runSeed}-${persona}-${stage === 'claim' ? 'hit' : 'calm'}`}
        className={`relative z-10 w-full max-w-2xl px-5 text-center ${
          stage === 'claim' ? 'ny-stage-shake' : ''
        }`}
      >
        {/* STAGE 1: Pure Blank Molten Gold Opening */}
        {stage === 'open' && (
          <div
            key={`open-${runSeed}-${persona}`}
            className="ny-reveal-fade-in flex flex-col items-center gap-4"
          >
            <div className="w-20 h-20 rounded-full border border-amber-300/50 flex items-center justify-center season-star-pulse">
              <Sparkles className="w-8 h-8 text-amber-200" aria-hidden="true" />
            </div>
            <p className="text-xs tracking-[0.28em] uppercase text-amber-200/85 font-medium">
              Midnight · Lagos Time
            </p>
          </div>
        )}

        {/* STAGE 2: 2026 Rises From Below & Packs Everything Into a Golden Keepsake Box */}
        {stage === 'pack' && (
          <div
            key={`pack-${runSeed}-${persona}`}
            className="relative flex flex-col items-center justify-center w-full select-none"
          >
            <span className="ny-rise-from-bottom font-mono text-4xl sm:text-6xl font-black tracking-tight text-zinc-200 tabular-nums leading-none mb-1">
              2026
            </span>
            <p className="ny-reveal-fade-up text-[11px] sm:text-xs font-semibold uppercase tracking-[0.22em] text-amber-200/85 mb-2">
              Rising up to pack your year…
            </p>

            <div className="relative w-full max-w-[320px] h-[156px] flex flex-col items-center justify-end pb-2">
              {/* Memory chips flying into the keepsake box */}
              {[
                { label: 'Chats', Icon: MessageCircle, x: '-82px', rot: '-14deg', delay: '220ms', color: 'text-sky-200 border-sky-300/45 bg-sky-500/20' },
                { label: 'Groups', Icon: Users, x: '80px', rot: '12deg', delay: '460ms', color: 'text-amber-200 border-amber-300/45 bg-amber-500/20' },
                { label: 'Shield', Icon: ShieldCheck, x: '-44px', rot: '-8deg', delay: '700ms', color: 'text-emerald-200 border-emerald-300/45 bg-emerald-500/20' },
                { label: 'Wins', Icon: Sparkles, x: '46px', rot: '9deg', delay: '940ms', color: 'text-pink-200 border-pink-300/45 bg-pink-500/20' },
              ].map(({ label, Icon, x, rot, delay, color }) => (
                <div
                  key={label}
                  className={`ny-pack-drop absolute top-3 inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[11px] font-semibold ${color}`}
                  style={
                    {
                      '--pack-x': x,
                      '--pack-rot': rot,
                      animationDelay: delay,
                    } as CSSProperties
                  }
                >
                  <Icon className="w-3.5 h-3.5" aria-hidden="true" />
                  {label}
                </div>
              ))}

              {/* Golden Keepsake Box */}
              <div className="ny-box-bounce relative flex flex-col items-center">
                {boxSealed && (
                  <div className="ny-box-lid-close w-[110px] h-4 rounded-t-md bg-gradient-to-r from-[#FDE68A] via-[#F5D06B] to-[#D97706] border border-amber-100/75 mb-[-2px] relative z-10 flex items-center justify-center">
                    <span className="w-5 h-full bg-gradient-to-b from-pink-400 to-purple-500" />
                  </div>
                )}
                <div className="relative w-24 h-16 rounded-b-xl rounded-t-sm bg-gradient-to-br from-[#F5D06B] via-[#D97706] to-[#92400E] border border-amber-200/75 flex items-center justify-center overflow-hidden">
                  <span className="w-4 h-full bg-gradient-to-b from-pink-400 via-fuchsia-400 to-purple-600 opacity-90" />
                  <span className="absolute inset-x-0 font-mono text-xs font-black tracking-widest text-zinc-950/90 bg-amber-100/90 py-0.5 text-center">
                    2026
                  </span>
                </div>
              </div>
            </div>

            <p className="text-xs sm:text-sm text-amber-100/90 font-medium mt-2">
              {boxSealed
                ? 'All sealed up. Passing everything to 2027!'
                : 'Every chat, saved group, and milestone tucked inside…'}
            </p>
          </div>
        )}

        {/* STAGE 3: 2026 Hands the Golden Parcel Across to 2027 */}
        {stage === 'pass' && (
          <div
            key={`pass-${runSeed}-${persona}`}
            className="relative flex flex-col items-center justify-center w-full select-none"
          >
            <p className="text-[11px] sm:text-xs font-semibold uppercase tracking-[0.22em] text-amber-200/85 mb-4">
              Handing over to 2027…
            </p>

            <div className="relative w-full max-w-[330px] sm:max-w-[440px] h-[140px] flex items-center justify-between px-2 sm:px-4">
              <div className="ny-handover-2026-bow flex flex-col items-center z-10">
                <span className="font-mono text-3xl sm:text-5xl font-black text-zinc-200/90 tabular-nums leading-none">
                  2026
                </span>
                <span className="text-[10px] uppercase tracking-wider text-zinc-400 mt-1">
                  Passing
                </span>
              </div>

              <div
                aria-hidden="true"
                className="ny-handover-trail absolute left-16 right-16 top-1/2 h-[3px] -translate-y-1/2 rounded-full"
                style={{
                  background:
                    'linear-gradient(90deg, rgba(245,208,107,0.95), rgba(244,114,182,0.9), rgba(56,189,248,0.95))',
                }}
              />

              <div className="ny-handover-glide absolute left-1/2 top-1/2 -ml-6 -mt-6 z-20 flex flex-col items-center">
                <div className="w-12 h-12 rounded-xl bg-gradient-to-br from-[#FEF3C7] via-[#F5D06B] to-[#D97706] border border-amber-100/90 flex items-center justify-center">
                  <Gift className="w-6 h-6 text-zinc-950" aria-hidden="true" />
                </div>
              </div>

              <div className="flex flex-col items-center z-10">
                <span className="font-mono text-3xl sm:text-5xl font-black bg-gradient-to-b from-[#FFFBEB] via-[#F5D06B] to-[#D97706] bg-clip-text text-transparent tabular-nums leading-none">
                  2027
                </span>
                <span className="text-[10px] uppercase tracking-wider text-amber-200 mt-1">
                  Catching
                </span>
              </div>
            </div>

            <p className="ny-reveal-fade-up text-xs sm:text-sm text-amber-100/95 font-medium mt-3">
              From everything built in 2026, straight into 2027.
            </p>
          </div>
        )}

        {/* STAGE 4: 2027 Slams In With Screen Shake, Shockwave Ring & Confetti Burst! */}
        {stage === 'claim' && (
          <div
            key={`claim-${runSeed}-${persona}`}
            className="relative flex flex-col items-center justify-center min-h-[260px] w-full select-none"
          >
            {/* Expanding golden shockwave ring */}
            <div
              aria-hidden="true"
              className="ny-shockwave-ring pointer-events-none absolute w-[180px] h-[180px] sm:w-[240px] sm:h-[240px] rounded-full border-4 border-amber-300/75"
            />
            {/* Radiating colorful celebration burst */}
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center" aria-hidden="true">
              {CONFETTI_BURST.map((p, idx) => (
                <span
                  key={idx}
                  className="ny-confetti-pop absolute rounded-sm"
                  style={
                    {
                      width: `${p.s}px`,
                      height: `${p.s}px`,
                      backgroundColor: p.c,
                      animationDelay: p.d,
                      '--cf-x': p.x,
                      '--cf-y': p.y,
                      '--cf-r': p.r,
                    } as CSSProperties
                  }
                />
              ))}
            </div>
            {/* Prismatic glow halo (static opacity/transform only, no drop-shadow) */}
            <div
              aria-hidden="true"
              className="ny-reveal-burst pointer-events-none absolute w-[260px] h-[260px] sm:w-[400px] sm:h-[400px] rounded-full"
              style={{
                background:
                  'radial-gradient(circle, rgba(245,208,107,0.45) 0%, rgba(244,114,182,0.22) 38%, rgba(168,85,247,0.14) 62%, transparent 76%)',
              }}
            />

            <span className="ny-2026-drop-away font-mono text-2xl sm:text-3xl font-bold text-zinc-400 tabular-nums mb-1">
              2026
            </span>
            <span className="ny-2027-slam-in font-mono text-6xl sm:text-8xl md:text-9xl font-black tracking-tight bg-gradient-to-b from-[#FFFBEB] via-[#F5D06B] to-[#D97706] bg-clip-text text-transparent tabular-nums leading-none">
              2027
            </span>
            <p className="ny-reveal-fade-up mt-3 text-sm sm:text-base font-semibold tracking-wide text-amber-100/95">
              Boom! Welcome to your golden 2027!
            </p>
          </div>
        )}

        {/* STAGE 5: Personalized History Recap */}
        {stage === 'recap' && (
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
                {chapter.stats.map((s, idx) => (
                  <div
                    key={s.label}
                    className="ny-reveal-fade-up rounded-xl bg-white/[0.06] border border-amber-300/25 px-3 py-4 text-center"
                    style={{ animationDelay: `${idx * 120}ms`, opacity: 0 }}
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

        {/* STAGE 6 & 7: Sparkling 2027 Toast */}
        {(stage === 'toast' || stage === 'exit' || stage === 'done') && (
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
                  onClick={() => triggerReplay()}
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

      {/* Zero-JS GPU-composited progress track along the bottom edge */}
      <div className="absolute inset-x-0 bottom-0 h-[3px] bg-white/10 overflow-hidden">
        <div
          key={`bar-${runSeed}-${persona}`}
          className="ny-progress-fill h-full w-full"
          style={{
            background:
              'linear-gradient(90deg, #F5D06B 0%, #F472B6 45%, #A855F7 75%, #38BDF8 100%)',
          }}
        />
      </div>
    </div>
  );
}
