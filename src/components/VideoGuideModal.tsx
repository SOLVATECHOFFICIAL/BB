import React, { useEffect } from 'react';
import {
  CheckCircle2,
  Circle,
  ExternalLink,
  ListChecks,
  PlaySquare,
  X,
} from 'lucide-react';
import { ModalPortal } from './ModalPortal';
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
  const { guide, queue, watchedIds } = useActiveVideoGuideModal();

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
  const watchUrl = guide.youtubeId ? buildYouTubeWatchUrl(guide.youtubeId) : null;
  const isWatched = watchedIds.has(guide.id);

  return (
    <ModalPortal>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={guide.title}
        className="fixed inset-0 z-[110] flex items-center justify-center bg-black/80 backdrop-blur-sm p-3 sm:p-5"
        onClick={(e) => {
          if (e.target === e.currentTarget) closeVideoGuide();
        }}
      >
        <div className="relative w-full max-w-3xl max-h-[92vh] overflow-y-auto terminal-scroll rounded-2xl border border-zinc-700/80 bg-[#10101A] shadow-[0_24px_80px_rgba(0,0,0,0.75)]">
          {/* Header */}
          <div className="sticky top-0 z-20 flex items-start justify-between gap-3 border-b border-zinc-800/90 bg-[#10101A]/95 backdrop-blur-md px-4 sm:px-5 py-3.5">
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap mb-1">
                <span className="text-[10px] font-mono uppercase tracking-[0.14em] text-[#A78BFA]">
                  Guide #{String(guide.order).padStart(2, '0')} · {VIDEO_CATEGORY_LABELS[guide.category]}
                </span>
                {guide.durationHint && (
                  <span className="text-[10px] font-mono text-zinc-400">
                    ~{guide.durationHint}
                  </span>
                )}
              </div>
              <h2 className="text-base sm:text-lg font-semibold text-white leading-snug">
                {guide.title}
              </h2>
            </div>

            <button
              type="button"
              onClick={closeVideoGuide}
              aria-label="Close video guide"
              className="shrink-0 rounded-lg border border-zinc-700/80 bg-[#181826] p-1.5 text-zinc-300 hover:text-white hover:border-zinc-500 transition cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Multi-guide switcher when a page links to 2+ enabled videos */}
          {queue.length > 1 && (
            <div className="flex items-center gap-2 overflow-x-auto px-4 sm:px-5 py-2.5 border-b border-zinc-800/70 bg-[#0D0D15]">
              {queue.map((item) => {
                const active = item.id === guide.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => openVideoGuide(item, queue)}
                    className={`shrink-0 inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition cursor-pointer ${
                      active
                        ? 'border-[#8B5CF6]/60 bg-[#8B5CF6]/20 text-white'
                        : 'border-zinc-800 bg-[#151522] text-zinc-400 hover:text-zinc-200 hover:border-zinc-700'
                    }`}
                  >
                    <PlaySquare className="w-3.5 h-3.5 text-[#A78BFA]" />
                    <span>{item.shortTitle}</span>
                  </button>
                );
              })}
            </div>
          )}

          {/* Player or Topic Thumbnail ("No video yet") */}
          <div className="p-4 sm:p-5 space-y-4">
            <div className="overflow-hidden rounded-xl border border-zinc-800 bg-black">
              {embedUrl ? (
                <div className="relative aspect-video w-full">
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
                <div className="relative">
                  <VideoGuideThumb guide={guide} showPlayOverlay={false} />
                </div>
              )}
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
            <div className="rounded-xl border border-zinc-800 bg-[#151522] p-4 space-y-2.5">
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.1em] text-zinc-300">
                <ListChecks className="w-4 h-4 text-[#A78BFA]" />
                Quick Steps
              </div>
              <ol className="space-y-2">
                {guide.steps.map((step, idx) => (
                  <li key={idx} className="flex items-start gap-2.5 text-xs sm:text-[13px] text-zinc-200 leading-relaxed">
                    <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#8B5CF6]/20 border border-[#8B5CF6]/40 font-mono text-[10px] font-bold text-[#C4B5FD]">
                      {idx + 1}
                    </span>
                    <span>{step}</span>
                  </li>
                ))}
              </ol>
            </div>

            {/* Footer actions */}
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

              <div className="flex items-center gap-2">
                {watchUrl && (
                  <a
                    href={watchUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-700 bg-[#181826] hover:bg-[#222235] px-3.5 py-2 text-xs font-medium text-zinc-200 transition"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    Open on YouTube
                  </a>
                )}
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
      </div>
    </ModalPortal>
  );
};
