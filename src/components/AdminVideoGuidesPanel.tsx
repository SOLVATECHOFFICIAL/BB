import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Eye,
  Loader2,
  PlaySquare,
  PowerOff,
  RefreshCw,
  Save,
} from 'lucide-react';
import {
  VIDEO_CATEGORY_LABELS,
  VIDEO_PLACEMENT_LABELS,
  parseYouTubeVideoId,
  type VideoGuideEntry,
  type VideoGuidesSnapshot,
} from '../utils/videoGuides';
import { openVideoGuide } from '../utils/videoGuidesClient';
import { ToggleSwitch } from './ToggleSwitch';
import { VideoGuideThumb } from './VideoGuideThumb';

interface AdminVideoGuidesPanelProps {
  authFetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
}

interface DraftValues {
  youtubeUrl: string;
  title: string;
  durationHint: string;
}

export const AdminVideoGuidesPanel: React.FC<AdminVideoGuidesPanelProps> = ({
  authFetch,
}) => {
  const [guides, setGuides] = useState<VideoGuideEntry[]>([]);
  const [drafts, setDrafts] = useState<Record<string, DraftValues>>({});
  const [loading, setLoading] = useState(true);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [disablingAll, setDisablingAll] = useState(false);
  const [feedback, setFeedback] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);

  const hydrateFromSnapshot = useCallback((snapshot: VideoGuidesSnapshot) => {
    const list = Array.isArray(snapshot.guides) ? snapshot.guides : [];
    setGuides(list);
    setDrafts(() => {
      const next: Record<string, DraftValues> = {};
      for (const g of list) {
        next[g.id] = {
          youtubeUrl: g.youtubeUrl || '',
          title: g.title || '',
          durationHint: g.durationHint || '',
        };
      }
      return next;
    });
  }, []);

  const loadGuides = useCallback(async () => {
    setLoading(true);
    setFeedback(null);
    try {
      const res = await authFetch('/api/admin/video-guides', { cache: 'no-store' });
      const data = (await res.json()) as VideoGuidesSnapshot & { error?: string };
      if (!res.ok) throw new Error(data.error || 'Failed to load video guides.');
      hydrateFromSnapshot(data);
    } catch (err) {
      setFeedback({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Unable to load video guides.',
      });
    } finally {
      setLoading(false);
    }
  }, [authFetch, hydrateFromSnapshot]);

  useEffect(() => {
    void loadGuides();
  }, [loadGuides]);

  const handleToggleEnabled = async (guide: VideoGuideEntry, nextEnabled: boolean) => {
    setSavingId(guide.id);
    setFeedback(null);
    try {
      const res = await authFetch(`/api/admin/video-guides/${encodeURIComponent(guide.id)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: nextEnabled }),
      });
      const data = (await res.json()) as {
        snapshot?: VideoGuidesSnapshot;
        error?: string;
        persisted?: boolean;
      };
      if (!res.ok || !data.snapshot) {
        throw new Error(data.error || 'Could not update guide visibility.');
      }
      hydrateFromSnapshot(data.snapshot);
      setFeedback({
        tone: 'ok',
        text: nextEnabled
          ? `Turned ON "${guide.shortTitle}" — visible live to all users now.`
          : `Turned OFF "${guide.shortTitle}" — hidden everywhere instantly.`,
      });
    } catch (err) {
      setFeedback({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Failed to toggle video guide.',
      });
    } finally {
      setSavingId(null);
    }
  };

  const handleSaveDetails = async (guide: VideoGuideEntry) => {
    const draft = drafts[guide.id] ?? {
      youtubeUrl: guide.youtubeUrl,
      title: guide.title,
      durationHint: guide.durationHint,
    };

    if (draft.youtubeUrl.trim() && !parseYouTubeVideoId(draft.youtubeUrl)) {
      setFeedback({
        tone: 'error',
        text: 'Please paste a valid YouTube URL (youtube.com/watch, youtu.be, Shorts, or embed).',
      });
      return;
    }

    setSavingId(guide.id);
    setFeedback(null);
    try {
      const res = await authFetch(`/api/admin/video-guides/${encodeURIComponent(guide.id)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          youtubeUrl: draft.youtubeUrl.trim(),
          title: draft.title.trim(),
          durationHint: draft.durationHint.trim(),
        }),
      });
      const data = (await res.json()) as {
        snapshot?: VideoGuidesSnapshot;
        error?: string;
      };
      if (!res.ok || !data.snapshot) {
        throw new Error(data.error || 'Failed to save video guide.');
      }
      hydrateFromSnapshot(data.snapshot);
      setFeedback({
        tone: 'ok',
        text: `Saved "${guide.shortTitle}" to MongoDB and synced live to all connected users.`,
      });
    } catch (err) {
      setFeedback({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Failed to save video guide.',
      });
    } finally {
      setSavingId(null);
    }
  };

  const handleDisableAll = async () => {
    setDisablingAll(true);
    setFeedback(null);
    try {
      const res = await authFetch('/api/admin/video-guides/disable-all', {
        method: 'POST',
      });
      const data = (await res.json()) as {
        snapshot?: VideoGuidesSnapshot;
        error?: string;
      };
      if (!res.ok || !data.snapshot) {
        throw new Error(data.error || 'Could not disable all videos.');
      }
      hydrateFromSnapshot(data.snapshot);
      setFeedback({
        tone: 'ok',
        text: 'All 15 video guides are now switched OFF and hidden everywhere.',
      });
    } catch (err) {
      setFeedback({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Failed to turn off all guides.',
      });
    } finally {
      setDisablingAll(false);
    }
  };

  const enabledCount = guides.filter((g) => g.enabled).length;
  const linkedCount = guides.filter((g) => Boolean(g.youtubeId)).length;

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-zinc-800 bg-[#11111A] p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-xs font-mono uppercase tracking-[0.12em] text-[#A78BFA]">
            <PlaySquare className="w-4 h-4" />
            Video Guides Manager (MongoDB Real-Time)
          </div>
          <p className="text-sm font-semibold text-white">
            {enabledCount} of {guides.length || 15} switched ON · {linkedCount} with YouTube links
          </p>
          <p className="text-xs text-zinc-400">
            Every video starts OFF and stays completely invisible everywhere (not even &quot;No video yet&quot;) until you turn its switch ON.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void loadGuides()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-[#181826] hover:bg-[#232336] px-3 py-2 text-xs font-medium text-zinc-200 transition cursor-pointer disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          <button
            type="button"
            onClick={() => void handleDisableAll()}
            disabled={disablingAll || enabledCount === 0}
            className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/35 bg-rose-500/10 hover:bg-rose-500/20 px-3 py-2 text-xs font-semibold text-rose-300 transition cursor-pointer disabled:opacity-50"
          >
            {disablingAll ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <PowerOff className="w-3.5 h-3.5" />
            )}
            Turn All Off
          </button>
        </div>
      </div>

      {feedback && (
        <div
          role="status"
          className={`rounded-xl border px-4 py-2.5 text-xs flex items-center gap-2 ${
            feedback.tone === 'ok'
              ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-200'
              : 'border-rose-500/35 bg-rose-500/10 text-rose-200'
          }`}
        >
          {feedback.tone === 'ok' && <CheckCircle2 className="w-4 h-4 shrink-0" />}
          <span>{feedback.text}</span>
        </div>
      )}

      {loading ? (
        <div className="rounded-2xl border border-zinc-800 bg-[#11111A] py-12 text-center text-sm text-zinc-400">
          Loading all 15 tutorial slots...
        </div>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          {guides.map((guide) => {
            const draft = drafts[guide.id] ?? {
              youtubeUrl: guide.youtubeUrl,
              title: guide.title,
              durationHint: guide.durationHint,
            };
            const previewId = parseYouTubeVideoId(draft.youtubeUrl);
            const previewEntry: VideoGuideEntry = {
              ...guide,
              title: draft.title || guide.title,
              durationHint: draft.durationHint || guide.durationHint,
              youtubeUrl: draft.youtubeUrl,
              youtubeId: previewId,
            };
            const isSaving = savingId === guide.id;
            const isDirty =
              draft.youtubeUrl !== (guide.youtubeUrl || '') ||
              draft.title !== guide.title ||
              draft.durationHint !== guide.durationHint;

            return (
              <div
                key={guide.id}
                className={`rounded-2xl border bg-[#11111A] overflow-hidden transition ${
                  guide.enabled ? 'border-[#8B5CF6]/55' : 'border-zinc-800'
                }`}
              >
                <div className="grid grid-cols-1 sm:grid-cols-[180px_1fr]">
                  <div className="sm:h-full">
                    <VideoGuideThumb guide={previewEntry} compact showPlayOverlay={false} className="sm:h-full" />
                  </div>

                  <div className="p-3.5 sm:p-4 space-y-3 min-w-0">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-[10px] font-mono uppercase tracking-[0.12em] text-zinc-400">
                          #{String(guide.order).padStart(2, '0')} · {VIDEO_CATEGORY_LABELS[guide.category]}
                        </p>
                        <p className="text-xs font-semibold text-white truncate">
                          {guide.shortTitle}
                        </p>
                        <p className="text-[11px] text-zinc-500 truncate mt-0.5">
                          Linked to: {guide.placements.map((p) => VIDEO_PLACEMENT_LABELS[p]).join(', ')}
                        </p>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <span
                          className={`text-[10px] font-bold uppercase ${
                            guide.enabled ? 'text-emerald-400' : 'text-zinc-500'
                          }`}
                        >
                          {guide.enabled ? 'ON' : 'OFF'}
                        </span>
                        <ToggleSwitch
                          checked={guide.enabled}
                          disabled={isSaving}
                          label={`Toggle ${guide.shortTitle}`}
                          size="sm"
                          testId={`admin-video-toggle-${guide.id}`}
                          onChange={(next) => void handleToggleEnabled(guide, next)}
                        />
                      </div>
                    </div>

                    <div className="space-y-2">
                      <div>
                        <label className="block text-[10px] font-medium text-zinc-400 mb-1">
                          YouTube Link (watch / youtu.be / Shorts / embed)
                        </label>
                        <input
                          type="url"
                          value={draft.youtubeUrl}
                          onChange={(e) =>
                            setDrafts((prev) => ({
                              ...prev,
                              [guide.id]: { ...draft, youtubeUrl: e.target.value },
                            }))
                          }
                          placeholder="Leave empty to show 'No video yet' when ON"
                          className="w-full rounded-lg border border-zinc-800 bg-[#0A0A12] px-2.5 py-1.5 text-xs text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-[#8B5CF6]/60"
                        />
                      </div>

                      <div className="grid grid-cols-[1fr_76px] gap-2">
                        <input
                          type="text"
                          value={draft.title}
                          onChange={(e) =>
                            setDrafts((prev) => ({
                              ...prev,
                              [guide.id]: { ...draft, title: e.target.value },
                            }))
                          }
                          aria-label="Guide title"
                          className="w-full rounded-lg border border-zinc-800 bg-[#0A0A12] px-2.5 py-1.5 text-xs text-zinc-200 focus:outline-none focus:border-[#8B5CF6]/60"
                        />
                        <input
                          type="text"
                          value={draft.durationHint}
                          onChange={(e) =>
                            setDrafts((prev) => ({
                              ...prev,
                              [guide.id]: { ...draft, durationHint: e.target.value },
                            }))
                          }
                          placeholder="0:45"
                          aria-label="Duration"
                          className="w-full rounded-lg border border-zinc-800 bg-[#0A0A12] px-2 py-1.5 text-xs font-mono text-zinc-200 text-center focus:outline-none focus:border-[#8B5CF6]/60"
                        />
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                      <button
                        type="button"
                        onClick={() => openVideoGuide({ ...previewEntry, enabled: true })}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-[#181826] hover:bg-[#242438] px-2.5 py-1.5 text-[11px] font-medium text-zinc-200 transition cursor-pointer"
                      >
                        <Eye className="w-3.5 h-3.5 text-[#A78BFA]" />
                        Preview
                      </button>

                      <button
                        type="button"
                        disabled={isSaving || !isDirty}
                        onClick={() => void handleSaveDetails(guide)}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-[#8B5CF6] hover:bg-[#7C3AED] disabled:opacity-45 px-3 py-1.5 text-[11px] font-semibold text-white transition cursor-pointer"
                      >
                        {isSaving ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Save className="w-3.5 h-3.5" />
                        )}
                        Save Live
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
