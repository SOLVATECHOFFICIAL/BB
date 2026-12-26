import React, { useMemo, useState } from 'react';
import { BellPlus, CheckCircle2, Play, PlaySquare, Search } from 'lucide-react';
import {
  VIDEO_CATEGORY_LABELS,
  VIDEO_PLACEMENT_LABELS,
  type VideoGuideCategory,
} from '../utils/videoGuides';
import { openVideoGuide, useVideoGuides } from '../utils/videoGuidesClient';
import { PageRefChip } from './PageRefChip';
import { VideoGuideThumb } from './VideoGuideThumb';

const CATEGORIES: Array<'all' | VideoGuideCategory> = [
  'all',
  'getting_started',
  'billing',
  'commands',
  'automation',
  'troubleshooting',
];

export const VideoGuidesView: React.FC = () => {
  const { loaded, guides, channelSettings, subscribeUrl, watchedIds } = useVideoGuides();
  const [category, setCategory] = useState<'all' | VideoGuideCategory>('all');
  const [query, setQuery] = useState('');

  const availableCategories = useMemo(() => {
    const present = new Set(guides.map((g) => g.category));
    return CATEGORIES.filter((cat) => cat === 'all' || present.has(cat));
  }, [guides]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return guides.filter((g) => {
      if (category !== 'all' && g.category !== category) return false;
      if (!q) return true;
      return (
        g.title.toLowerCase().includes(q) ||
        g.description.toLowerCase().includes(q) ||
        g.shortTitle.toLowerCase().includes(q) ||
        g.placements.some((p) => VIDEO_PLACEMENT_LABELS[p].toLowerCase().includes(q))
      );
    });
  }, [category, guides, query]);

  const watchedCount = guides.filter((g) => watchedIds.has(g.id)).length;

  return (
    <div className="max-w-[1280px] w-full min-w-0 mx-auto py-1 sm:py-2 space-y-5 phantom-view-enter">
      {/* Header */}
      <div className="rounded-2xl border border-zinc-800/90 bg-[#11111A] p-4 sm:p-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-2 text-xs font-mono uppercase tracking-[0.14em] text-[#A78BFA]">
              <PlaySquare className="w-4 h-4" />
              Video Guides
            </div>
            <h1 className="text-xl sm:text-2xl font-semibold text-white tracking-tight">
              Step-by-step PHANTOM tutorials
            </h1>
            <p className="text-xs sm:text-sm text-zinc-400">
              Watch any guide right here to re-learn setup, commands, payments, status, groups, or sounds.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <PageRefChip
              tab="guides"
              refTag="guides_page"
              label="Link"
              className="!min-h-[34px] !px-3"
            />
            {subscribeUrl && (
              <a
                href={subscribeUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-2 rounded-xl bg-[#DC2626] hover:bg-[#B91C1C] px-4 py-2.5 text-xs font-semibold text-white shadow-sm transition"
              >
                <BellPlus className="w-4 h-4 shrink-0" />
                <span>
                  Subscribe{channelSettings.channelName ? ` · ${channelSettings.channelName}` : ''}
                </span>
              </a>
            )}
            {guides.length > 0 && (
              <div className="shrink-0 rounded-xl border border-[#8B5CF6]/30 bg-[#8B5CF6]/10 px-4 py-2 text-center sm:text-right">
                <p className="text-[10px] text-zinc-400">Progress</p>
                <p className="text-sm font-bold text-white font-mono tabular-nums">
                  {watchedCount} / {guides.length} watched
                </p>
              </div>
            )}
          </div>
        </div>

        {/* Filters & search */}
        {guides.length > 0 && (
          <div className="mt-4 pt-4 border-t border-zinc-800/80 flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="flex items-center gap-1.5 overflow-x-auto pb-1 md:pb-0">
              {availableCategories.map((cat) => {
                const active = category === cat;
                return (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setCategory(cat)}
                    className={`shrink-0 rounded-lg px-3 py-1.5 text-xs font-medium transition cursor-pointer ${
                      active
                        ? 'bg-[#8B5CF6] text-white'
                        : 'bg-[#181826] text-zinc-400 hover:text-zinc-100 border border-zinc-800'
                    }`}
                  >
                    {VIDEO_CATEGORY_LABELS[cat]}
                  </button>
                );
              })}
            </div>

            <div className="relative w-full md:w-64 shrink-0">
              <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search guides..."
                className="w-full rounded-lg border border-zinc-800 bg-[#0D0D15] pl-8 pr-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-[#8B5CF6]/60"
              />
            </div>
          </div>
        )}
      </div>

      {/* Empty state when nothing is published */}
      {!loaded ? (
        <div className="rounded-2xl border border-zinc-800 bg-[#11111A] px-6 py-14 text-center text-sm text-zinc-400">
          Loading video guides...
        </div>
      ) : guides.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-zinc-800 bg-[#11111A] px-6 py-14 text-center space-y-2">
          <PlaySquare className="w-9 h-9 text-zinc-600 mx-auto" />
          <p className="text-sm font-medium text-zinc-200">No videos or guides right now</p>
          <p className="text-xs text-zinc-500">
            Tutorial videos will appear here automatically as soon as they are turned on.
          </p>
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-zinc-800 bg-[#11111A] px-6 py-12 text-center space-y-2">
          <p className="text-sm font-medium text-zinc-200">No matching guides</p>
          <p className="text-xs text-zinc-500">Try a different search word or switch to All.</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {filtered.map((guide) => {
            const watched = watchedIds.has(guide.id);
            return (
              <button
                key={guide.id}
                type="button"
                onClick={() => openVideoGuide(guide, filtered)}
                className="group text-left flex flex-col overflow-hidden rounded-2xl border border-zinc-800/90 bg-[#11111A] hover:border-[#8B5CF6]/55 transition-all cursor-pointer shadow-sm hover:shadow-[0_12px_32px_-12px_rgba(139,92,246,0.35)]"
              >
                <VideoGuideThumb guide={guide} />

                <div className="flex-1 flex flex-col p-4 space-y-2">
                  <div className="flex items-center justify-between gap-2 text-[10px] font-mono uppercase tracking-[0.1em]">
                    <span className="text-[#A78BFA]">
                      {VIDEO_CATEGORY_LABELS[guide.category]}
                    </span>
                    {watched && (
                      <span className="inline-flex items-center gap-1 text-emerald-400">
                        <CheckCircle2 className="w-3 h-3" />
                        Watched
                      </span>
                    )}
                  </div>

                  <h3 className="text-sm font-semibold text-white group-hover:text-[#C4B5FD] transition leading-snug line-clamp-2">
                    {guide.title}
                  </h3>

                  <p className="text-xs text-zinc-400 leading-relaxed line-clamp-2 flex-1">
                    {guide.description}
                  </p>

                  <div className="pt-2 flex items-center justify-between gap-2 border-t border-zinc-800/80 text-[11px]">
                    <span className="text-zinc-500 truncate">
                      {guide.placements.map((p) => VIDEO_PLACEMENT_LABELS[p]).join(' · ')}
                    </span>
                    <span className="inline-flex items-center gap-1 font-semibold text-[#C4B5FD] shrink-0">
                      <Play className="w-3 h-3 fill-current" />
                      {guide.youtubeId ? 'Watch' : 'View steps'}
                    </span>
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};
