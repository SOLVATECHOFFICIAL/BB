import React, { useEffect, useState } from 'react';
import {
  BellPlus,
  CheckCircle2,
  Circle,
  ExternalLink,
  ListChecks,
  Play,
  PlaySquare,
  ShieldCheck,
  X,
} from 'lucide-react';
import { ModalPortal } from './ModalPortal';
import { PhantomLogo } from './PhantomBrand';
import { VideoGuideThumb } from './VideoGuideThumb';
import {
  buildYouTubeEmbedUrl,
  buildYouTubeWatchUrl,
  VIDEO_CATEGORY_LABELS,
} from '../utils/videoGuides';
import {
  closeVideoGuide,
  openVideoGuide,
  toggleGuideWatched,
  useActiveVideoGuideModal,
} from '../utils/videoGuidesClient';

export const VideoGuideModal: React.FC = () => {
  const { guide, queue, channelSettings, subscribeUrl, watchedIds } =
    useActiveVideoGuideModal();
  const [isPlaying, setIsPlaying] = useState(false);

  // Reset to the branded tap-to-play cover screen whenever the active video changes.
  useEffect(() => {
    setIsPlaying(false);
  }, [guide?.id, guide?.youtubeId]);

  useEffect(() => {
    if (!guide) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeVideoGuide();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [guide]);

  if (!guide) return null;

  const embedUrl = guide.youtubeId ? buildYouTubeEmbedUrl(guide.youtubeId) : null;
  const watchUrl = guide.youtubeId
    ? buildYouTubeWatchUrl(guide.youtubeId, guide.isShort)
    : null;
  const isWatched = watchedIds.has(guide.id);
  const officialLabel = channelSettings.channelName || 'PHANTOM Tutorials';
  const isShort = Boolean(guide.youtubeId && guide.isShort);

  return (
    <ModalPortal>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={guide.title}
        className="fixed inset-0 z-[110] flex items-center justify-center bg-black/82 backdrop-blur-sm p-3 sm:p-5"
        onClick={(e) => {
          if (e.target === e.currentTarget) closeVideoGuide();
        }}
      >
        <div
          className={`relative w-full max-h-[92vh] overflow-y-auto terminal-scroll rounded-2xl border border-[#8B5CF6]/40 bg-[#0E0E17] shadow-[0_24px_80px_rgba(0,0,0,0.8),0_0_50px_-18px_rgba(139,92,246,0.5)] ${
            isShort ? 'max-w-xl' : 'max-w-3xl'
          }`}
        >
          {/* Branded PHANTOM Top Header Bar */}
          <div className="sticky top-0 z-20 flex items-start justify-between gap-3 border-b border-[#8B5CF6]/25 bg-gradient-to-r from-[#17122B] via-[#121220] to-[#12121D] backdrop-blur-md px-4 sm:px-5 py-3">
            <div className="flex items-start gap-2.5 min-w-0">
              <div className="mt-0.5 shrink-0">
                <PhantomLogo size="sm" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap mb-0.5">
                  <span className="text-[10px] font-mono font-semibold uppercase tracking-[0.14em] text-[#C4B5FD]">
                    PHANTOM Guide · #{String(guide.order).padStart(2, '0')}
                  </span>
                  <span className="text-[10px] font-mono text-zinc-400">
                    {VIDEO_CATEGORY_LABELS[guide.category]}
                  </span>
                  {guide.durationHint && (
                    <span className="text-[10px] font-mono text-zinc-400">
                      ~{guide.durationHint}
                    </span>
                  )}
                  {isShort && (
                    <span className="rounded bg-[#8B5CF6]/25 border border-[#A78BFA]/35 px-1.5 py-0.5 text-[9px] font-mono font-semibold uppercase text-violet-100">
                      9:16 Short
                    </span>
                  )}
                </div>
                <h2 className="text-sm sm:text-base font-semibold text-white leading-snug">
                  {guide.title}
                </h2>
              </div>
            </div>

            <button
              type="button"
              onClick={closeVideoGuide}
              aria-label="Close video guide"
              className="shrink-0 rounded-lg border border-zinc-700/80 bg-[#181826] p-1.5 text-zinc-300 hover:text-white hover:border-[#8B5CF6]/60 transition cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Multi-guide switcher when a page links to 2+ enabled videos */}
          {queue.length > 1 && (
            <div className="flex items-center gap-2 overflow-x-auto px-4 sm:px-5 py-2.5 border-b border-zinc-800/80 bg-[#0B0B13]">
              {queue.map((item) => {
                const active = item.id === guide.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => openVideoGuide(item, queue)}
                    className={`shrink-0 inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition cursor-pointer ${
                      active
                        ? 'border-[#8B5CF6]/65 bg-[#8B5CF6]/22 text-white'
                        : 'border-zinc-800 bg-[#141422] text-zinc-400 hover:text-zinc-200 hover:border-zinc-700'
                    }`}
                  >
                    <PlaySquare className="w-3.5 h-3.5 text-[#A78BFA]" />
                    <span>{item.shortTitle}</span>
                  </button>
                );
              })}
            </div>
          )}

          {/* Branded Video Frame + Cover Screen */}
          <div className="p-4 sm:p-5 space-y-4">
            <div className="overflow-hidden rounded-2xl border border-[#8B5CF6]/35 bg-[#090910] shadow-[0_12px_36px_rgba(0,0,0,0.55)]">
              {/* Thin frame top rail */}
              <div className="flex items-center justify-between gap-2 px-3.5 py-2 border-b border-zinc-800/80 bg-[#121120]">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="h-2 w-2 rounded-full bg-[#8B5CF6] shadow-[0_0_8px_#8B5CF6] shrink-0" />
                  <span className="text-[11px] font-semibold tracking-wide text-zinc-200 truncate">
                    {guide.shortTitle}
                  </span>
                </div>
                <div className="flex items-center gap-1.5 shrink-0 text-[10px] font-mono text-zinc-400">
                  {guide.verifiedStatus === 'verified' && (
                    <span className="inline-flex items-center gap-1 text-emerald-300">
                      <ShieldCheck className="w-3 h-3" />
                      Verified
                    </span>
                  )}
                  {!guide.verifiedStatus || guide.verifiedStatus !== 'verified' ? (
                    <span className="text-[#A78BFA] font-semibold">PHANTOM</span>
                  ) : null}
                </div>
              </div>

              {/* Player body (auto 16:9 or centered 9:16 vertical Short) */}
              <div className={`bg-black ${isShort ? 'py-3 px-3 flex justify-center' : ''}`}>
                {embedUrl ? (
                  isPlaying ? (
                    <div
                      className={
                        isShort
                          ? 'relative w-full max-w-[300px] sm:max-w-[330px] aspect-[9/16] overflow-hidden rounded-xl border border-[#8B5CF6]/35 bg-black shadow-xl'
                          : 'relative aspect-video w-full'
                      }
                    >
                      <iframe
                        src={embedUrl}
                        title={guide.title}
                        allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                        referrerPolicy="strict-origin-when-cross-origin"
                        allowFullScreen
                        className="h-full w-full border-0"
                      />
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setIsPlaying(true)}
                      aria-label={`Play ${guide.title}`}
                      className={`group relative block overflow-hidden cursor-pointer focus:outline-none ${
                        isShort
                          ? 'w-full max-w-[300px] sm:max-w-[330px] rounded-xl border border-[#8B5CF6]/35 shadow-xl'
                          : 'w-full'
                      }`}
                    >
                      <VideoGuideThumb
                        guide={guide}
                        showPlayOverlay={false}
                        aspectClassName={isShort ? 'aspect-[9/16]' : 'aspect-video'}
                      />
                      <div
                        aria-hidden="true"
                        className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-black/28 transition group-hover:bg-black/18"
                      >
                        <span className="flex h-16 w-16 items-center justify-center rounded-full bg-[#8B5CF6] text-white shadow-[0_0_32px_rgba(139,92,246,0.75)] ring-4 ring-white/20 transition-transform duration-200 group-hover:scale-110">
                          <Play className="h-7 w-7 fill-current translate-x-[2px]" />
                        </span>
                        <span className="inline-flex items-center gap-1.5 rounded-full bg-black/75 border border-white/15 px-3 py-1 text-[11px] font-medium text-white backdrop-blur-sm">
                          Tap to play tutorial
                        </span>
                      </div>
                    </button>
                  )
                ) : (
                  <div className="w-full">
                    <VideoGuideThumb guide={guide} showPlayOverlay={false} />
                  </div>
                )}
              </div>

              {/* Branded frame footer rail with Official Channel & Subscribe */}
              <div className="flex flex-wrap items-center justify-between gap-2.5 px-3.5 py-2.5 border-t border-zinc-800/80 bg-[#121120]">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="text-[11px] font-medium text-zinc-300 truncate">
                    {officialLabel}
                  </span>
                  {channelSettings.channelUrl && (
                    <span className="text-[10px] font-mono text-zinc-500 hidden sm:inline">
                      · Official YouTube Channel
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {subscribeUrl && (
                    <a
                      href={subscribeUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#DC2626] hover:bg-[#B91C1C] px-3 py-1.5 text-[11px] font-semibold text-white transition"
                    >
                      <BellPlus className="w-3.5 h-3.5" />
                      Subscribe
                    </a>
                  )}
                  {watchUrl && (
                    <a
                      href={watchUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-[#1A1A28] hover:bg-[#242436] px-2.5 py-1.5 text-[11px] font-medium text-zinc-200 transition"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      YouTube
                    </a>
                  )}
                </div>
              </div>
            </div>

            {!embedUrl && (
              <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs text-amber-200 leading-relaxed">
                <strong>No video yet.</strong> This tutorial video is being uploaded soon — follow the quick steps below right away.
              </div>
            )}

            <p className="text-sm text-zinc-300 leading-relaxed">
              {guide.description}
            </p>

            {/* Quick written steps */}
            <div className="rounded-xl border border-zinc-800 bg-[#141422] p-4 space-y-2.5">
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.1em] text-zinc-300">
                <ListChecks className="w-4 h-4 text-[#A78BFA]" />
                Quick Steps
              </div>
              <ol className="space-y-2">
                {guide.steps.map((step, idx) => (
                  <li
                    key={idx}
                    className="flex items-start gap-2.5 text-xs sm:text-[13px] text-zinc-200 leading-relaxed"
                  >
                    <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#8B5CF6]/20 border border-[#8B5CF6]/40 font-mono text-[10px] font-bold text-[#C4B5FD]">
                      {idx + 1}
                    </span>
                    <span>{step}</span>
                  </li>
                ))}
              </ol>
            </div>

            {/* Bottom actions */}
            <div className="flex flex-wrap items-center justify-between gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => toggleGuideWatched(guide.id)}
                className={`inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-medium transition cursor-pointer ${
                  isWatched
                    ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                    : 'border-zinc-700 bg-[#181826] text-zinc-200 hover:border-[#8B5CF6]/50'
                }`}
              >
                {isWatched ? (
                  <CheckCircle2 className="w-4 h-4" />
                ) : (
                  <Circle className="w-4 h-4 text-zinc-400" />
                )}
                {isWatched ? 'Watched' : 'Mark as watched'}
              </button>

              <button
                type="button"
                onClick={closeVideoGuide}
                className="inline-flex items-center justify-center rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] px-4 py-2 text-xs font-semibold text-white transition cursor-pointer"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      </div>
    </ModalPortal>
  );
};
