import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  BellPlus,
  CheckCircle2,
  ChevronDown,
  Eye,
  Loader2,
  PlaySquare,
  PowerOff,
  RefreshCw,
  Save,
  ShieldCheck,
  Smartphone,
  Sparkles,
  XCircle,
  Youtube,
} from 'lucide-react';
import {
  DEFAULT_VIDEO_GUIDE_CHANNEL_SETTINGS,
  VIDEO_CATEGORY_LABELS,
  VIDEO_PLACEMENT_LABELS,
  buildYouTubeSubscribeUrl,
  isYouTubeShortsUrl,
  parseYouTubeVideoId,
  type VideoGuideChannelSettings,
  type VideoGuideEntry,
  type VideoGuideVerificationResult,
  type VideoGuideVerificationStatus,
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
  isShort: boolean;
  title: string;
  durationHint: string;
}

function renderStatusPill(status: VideoGuideVerificationStatus, authorName: string | null) {
  if (status === 'verified') {
    return (
      <span className="inline-flex items-center gap-1 rounded-md border border-emerald-500/35 bg-emerald-500/12 px-2 py-0.5 text-[10px] font-medium text-emerald-200">
        <ShieldCheck className="w-3 h-3 shrink-0" />
        Verified{authorName ? ` · ${authorName}` : ''}
      </span>
    );
  }
  if (status === 'different_channel') {
    return (
      <span className="inline-flex items-center gap-1 rounded-md border border-amber-500/35 bg-amber-500/12 px-2 py-0.5 text-[10px] font-medium text-amber-200">
        <AlertTriangle className="w-3 h-3 shrink-0" />
        Different channel{authorName ? `: ${authorName}` : ''}
      </span>
    );
  }
  if (status === 'unavailable' || status === 'invalid_url') {
    return (
      <span className="inline-flex items-center gap-1 rounded-md border border-rose-500/35 bg-rose-500/12 px-2 py-0.5 text-[10px] font-medium text-rose-200">
        <XCircle className="w-3 h-3 shrink-0" />
        Private / Broken link
      </span>
    );
  }
  if (status === 'network_error') {
    return (
      <span className="inline-flex items-center gap-1 rounded-md border border-zinc-700 bg-zinc-800/80 px-2 py-0.5 text-[10px] font-medium text-zinc-300">
        <AlertTriangle className="w-3 h-3 shrink-0" />
        Unchecked (retry)
      </span>
    );
  }
  return null;
}

export const AdminVideoGuidesPanel: React.FC<AdminVideoGuidesPanelProps> = ({
  authFetch,
}) => {
  const [guides, setGuides] = useState<VideoGuideEntry[]>([]);
  const [channelSettings, setChannelSettings] = useState<VideoGuideChannelSettings>({
    ...DEFAULT_VIDEO_GUIDE_CHANNEL_SETTINGS,
  });
  const [channelDraft, setChannelDraft] = useState<VideoGuideChannelSettings>({
    ...DEFAULT_VIDEO_GUIDE_CHANNEL_SETTINGS,
  });
  const [savingChannel, setSavingChannel] = useState(false);

  const [drafts, setDrafts] = useState<Record<string, DraftValues>>({});
  const [manualShortIds, setManualShortIds] = useState<Record<string, boolean>>({});
  const [checklistOpen, setChecklistOpen] = useState(false);
  const [verifyResults, setVerifyResults] = useState<
    Record<string, VideoGuideVerificationResult | null>
  >({});
  const [verifyingId, setVerifyingId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [disablingAll, setDisablingAll] = useState(false);
  const [feedback, setFeedback] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);

  const hydrateFromSnapshot = useCallback((snapshot: VideoGuidesSnapshot) => {
    const list = Array.isArray(snapshot.guides) ? snapshot.guides : [];
    setGuides(list);
    const nextChannel = snapshot.channelSettings ?? { ...DEFAULT_VIDEO_GUIDE_CHANNEL_SETTINGS };
    setChannelSettings(nextChannel);
    setChannelDraft(nextChannel);
    setDrafts(() => {
      const next: Record<string, DraftValues> = {};
      for (const g of list) {
        next[g.id] = {
          youtubeUrl: g.youtubeUrl || '',
          isShort: Boolean(g.isShort),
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
      setVerifyResults({});
      setManualShortIds({});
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

  const handleSaveChannel = async () => {
    setSavingChannel(true);
    setFeedback(null);
    try {
      const res = await authFetch('/api/admin/video-guides/channel', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(channelDraft),
      });
      const data = (await res.json()) as {
        snapshot?: VideoGuidesSnapshot;
        error?: string;
      };
      if (!res.ok || !data.snapshot) {
        throw new Error(data.error || 'Could not save official YouTube channel settings.');
      }
      hydrateFromSnapshot(data.snapshot);
      setVerifyResults({});
      setFeedback({
        tone: 'ok',
        text: 'Official YouTube channel settings saved to MongoDB and synced live to all users.',
      });
    } catch (err) {
      setFeedback({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Failed to save channel settings.',
      });
    } finally {
      setSavingChannel(false);
    }
  };

  const handleVerifyUrl = async (guide: VideoGuideEntry) => {
    const draft = drafts[guide.id];
    const url = (draft?.youtubeUrl || '').trim();
    if (!url) return;

    setVerifyingId(guide.id);
    setFeedback(null);
    try {
      const res = await authFetch('/api/admin/video-guides/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ youtubeUrl: url }),
      });
      const data = (await res.json()) as VideoGuideVerificationResult & { error?: string };
      if (!res.ok && !data.status) {
        throw new Error(data.error || 'Could not verify YouTube link.');
      }
      setVerifyResults((prev) => ({ ...prev, [guide.id]: data }));
      if (data.isShort) {
        setDrafts((prev) => ({
          ...prev,
          [guide.id]: {
            ...(prev[guide.id] ?? {
              youtubeUrl: guide.youtubeUrl,
              isShort: guide.isShort,
              title: guide.title,
              durationHint: guide.durationHint,
            }),
            isShort: true,
          },
        }));
      }
    } catch (err) {
      setFeedback({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Failed to verify YouTube link.',
      });
    } finally {
      setVerifyingId(null);
    }
  };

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
      isShort: guide.isShort,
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
      const urlChanged = draft.youtubeUrl.trim() !== (guide.youtubeUrl || '').trim();
      const shouldSendExplicitShort = Boolean(manualShortIds[guide.id]) || !urlChanged;

      const res = await authFetch(`/api/admin/video-guides/${encodeURIComponent(guide.id)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          youtubeUrl: draft.youtubeUrl.trim(),
          ...(shouldSendExplicitShort ? { isShort: draft.isShort } : {}),
          title: draft.title.trim(),
          durationHint: draft.durationHint.trim(),
        }),
      });
      const data = (await res.json()) as {
        snapshot?: VideoGuidesSnapshot;
        verification?: VideoGuideVerificationResult | null;
        error?: string;
      };
      if (!res.ok || !data.snapshot) {
        throw new Error(data.error || 'Failed to save video guide.');
      }
      hydrateFromSnapshot(data.snapshot);
      setManualShortIds((prev) => {
        const next = { ...prev };
        delete next[guide.id];
        return next;
      });
      setVerifyResults((prev) => ({
        ...prev,
        [guide.id]: data.verification ?? null,
      }));
      setFeedback({
        tone: 'ok',
        text: data.verification?.status === 'different_channel'
          ? `Saved "${guide.shortTitle}" (warning: video belongs to ${data.verification.authorName || 'another channel'}).`
          : data.verification?.isShort && urlChanged
          ? `Saved "${guide.shortTitle}" — auto-detected as 9:16 Short and synced live.`
          : `Saved "${guide.shortTitle}" to MongoDB and synced live to all connected users.`,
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
  const channelDirty =
    channelDraft.channelUrl !== channelSettings.channelUrl ||
    channelDraft.channelName !== channelSettings.channelName ||
    channelDraft.strictChannelOnly !== channelSettings.strictChannelOnly;
  const previewSubscribeUrl = buildYouTubeSubscribeUrl(channelDraft.channelUrl);

  return (
    <div className="space-y-4">
      {/* Top Status & Quick Actions */}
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

      {/* Official YouTube Channel Settings & Verification Policy */}
      <div className="rounded-2xl border border-[#8B5CF6]/30 bg-[#12111D] p-4 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-xs font-semibold text-white">
              <Youtube className="w-4 h-4 text-[#EF4444]" />
              Official YouTube Channel &amp; Verification
            </div>
            <p className="text-[11px] text-zinc-400 leading-relaxed">
              Save your channel once to show the <strong className="text-zinc-200">Subscribe</strong> button on the Guides page and inside the video frame, and automatically verify pasted links belong to your channel.
            </p>
          </div>
          {previewSubscribeUrl && (
            <a
              href={previewSubscribeUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="shrink-0 inline-flex items-center gap-1.5 rounded-lg bg-[#DC2626] hover:bg-[#B91C1C] px-3 py-1.5 text-[11px] font-semibold text-white transition"
            >
              <BellPlus className="w-3.5 h-3.5" />
              Test Subscribe Link
            </a>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div>
            <label className="block text-[10px] font-medium text-zinc-400 mb-1">
              Official Channel URL or @handle
            </label>
            <input
              type="text"
              value={channelDraft.channelUrl}
              onChange={(e) =>
                setChannelDraft((prev) => ({ ...prev, channelUrl: e.target.value }))
              }
              placeholder="https://www.youtube.com/@PSYCHOLabs"
              className="w-full rounded-lg border border-zinc-800 bg-[#0A0A12] px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-[#8B5CF6]/60"
            />
          </div>
          <div>
            <label className="block text-[10px] font-medium text-zinc-400 mb-1">
              Channel Display Name (shown on video frame)
            </label>
            <input
              type="text"
              value={channelDraft.channelName}
              onChange={(e) =>
                setChannelDraft((prev) => ({ ...prev, channelName: e.target.value }))
              }
              placeholder="e.g. PSYCHO Labs"
              className="w-full rounded-lg border border-zinc-800 bg-[#0A0A12] px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-[#8B5CF6]/60"
            />
          </div>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1 border-t border-zinc-800/80">
          <div className="flex items-center gap-3">
            <ToggleSwitch
              checked={channelDraft.strictChannelOnly}
              disabled={savingChannel}
              label="Strictly block videos from other channels"
              size="sm"
              testId="admin-video-strict-channel-toggle"
              onChange={(next) =>
                setChannelDraft((prev) => ({ ...prev, strictChannelOnly: next }))
              }
            />
            <div>
              <p className="text-xs font-medium text-zinc-200">
                Strictly block other channels
              </p>
              <p className="text-[11px] text-zinc-400">
                OFF = warn only · ON = refuse saving links not owned by your channel.
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={savingChannel || !channelDirty}
            onClick={() => void handleSaveChannel()}
            className="shrink-0 inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#8B5CF6] hover:bg-[#7C3AED] disabled:opacity-45 px-3.5 py-2 text-xs font-semibold text-white transition cursor-pointer"
          >
            {savingChannel ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Save className="w-3.5 h-3.5" />
            )}
            Save Channel
          </button>
        </div>

        <p className="text-[11px] text-amber-200/90 bg-amber-500/10 border border-amber-500/25 rounded-lg px-3 py-2">
          <strong>Tip:</strong> Upload tutorials as <strong>Public</strong> or <strong>Unlisted</strong> with <em>Allow embedding</em> enabled. <strong>Private</strong> videos cannot play inside PHANTOM.
        </p>
      </div>

      {/* Collapsible Mobile-Friendly Recording & Upload Checklist */}
      <div className="rounded-2xl border border-zinc-800 bg-[#11111A] overflow-hidden">
        <button
          type="button"
          onClick={() => setChecklistOpen((v) => !v)}
          aria-expanded={checklistOpen}
          className="w-full px-4 sm:px-5 py-3 flex items-center justify-between gap-3 text-left hover:bg-[#161622] transition cursor-pointer"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <Smartphone className="w-4 h-4 text-[#A78BFA] shrink-0" />
            <div className="min-w-0">
              <p className="text-xs font-semibold text-zinc-100">
                Mobile-Friendly Recording &amp; Upload Checklist
              </p>
              <p className="text-[11px] text-zinc-400">
                Quick best practices before recording or pasting a YouTube tutorial.
              </p>
            </div>
          </div>
          <ChevronDown
            className={`w-4 h-4 text-zinc-400 shrink-0 transition-transform ${
              checklistOpen ? 'rotate-180' : ''
            }`}
            aria-hidden="true"
          />
        </button>

        {checklistOpen && (
          <div className="border-t border-zinc-800 px-4 sm:px-5 py-3.5 bg-[#0D0D15] space-y-2 text-[11px] text-zinc-300 leading-relaxed">
            <ul className="space-y-1.5 list-disc pl-4 marker:text-[#8B5CF6]">
              <li>
                <strong>Export at 720p</strong> so users on slower mobile data load videos smoothly.
              </li>
              <li>
                <strong>Keep clips under 60–90 seconds</strong> with short bold captions (many users watch on mute first).
              </li>
              <li>
                <strong>Blur private numbers or codes</strong> (pairing codes, phone numbers, email addresses) before uploading.
              </li>
              <li>
                <strong>Upload as Public or Unlisted</strong> with <em>Allow embedding</em> turned ON — <strong>Private</strong> videos cannot play inside PHANTOM.
              </li>
              <li>
                <strong>9:16 Vertical Shorts auto-detect automatically</strong> via 3 checks (URL, YouTube frame size, and Shorts redirect check). Use the toggle on a card only if a video ever looks sideways or cropped.
              </li>
              <li>
                <strong>Duration (e.g. 0:45):</strong> YouTube&apos;s free check doesn&apos;t return exact seconds, so edit the tiny time box if you want an exact match.
              </li>
            </ul>
          </div>
        )}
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
          {feedback.tone === 'error' && <XCircle className="w-4 h-4 shrink-0" />}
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
              isShort: guide.isShort,
              title: guide.title,
              durationHint: guide.durationHint,
            };
            const previewId = parseYouTubeVideoId(draft.youtubeUrl);
            const liveVerify = verifyResults[guide.id] ?? null;
            const effectiveStatus: VideoGuideVerificationStatus = liveVerify
              ? liveVerify.status
              : draft.youtubeUrl.trim() === (guide.youtubeUrl || '')
              ? guide.verifiedStatus
              : 'unverified';
            const effectiveAuthor = liveVerify
              ? liveVerify.authorName
              : guide.verifiedAuthorName;
            const effectiveYtTitle = liveVerify
              ? liveVerify.title
              : guide.verifiedTitle;

            const previewEntry: VideoGuideEntry = {
              ...guide,
              title: draft.title || guide.title,
              durationHint: draft.durationHint || guide.durationHint,
              youtubeUrl: draft.youtubeUrl,
              youtubeId: previewId,
              isShort: draft.isShort,
              verifiedStatus: effectiveStatus,
              verifiedAuthorName: effectiveAuthor,
              verifiedTitle: effectiveYtTitle,
            };
            const isSaving = savingId === guide.id;
            const isVerifying = verifyingId === guide.id;
            const isDirty =
              draft.youtubeUrl !== (guide.youtubeUrl || '') ||
              draft.isShort !== Boolean(guide.isShort) ||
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
                    <VideoGuideThumb
                      guide={previewEntry}
                      compact
                      showPlayOverlay={false}
                      className="sm:h-full"
                    />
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
                        <div className="flex items-center gap-1.5">
                          <input
                            type="url"
                            value={draft.youtubeUrl}
                            onChange={(e) => {
                              const nextUrl = e.target.value;
                              const autoShort = isYouTubeShortsUrl(nextUrl);
                              setVerifyResults((prev) => ({ ...prev, [guide.id]: null }));
                              setManualShortIds((prev) => {
                                const next = { ...prev };
                                delete next[guide.id];
                                return next;
                              });
                              setDrafts((prev) => ({
                                ...prev,
                                [guide.id]: {
                                  ...draft,
                                  youtubeUrl: nextUrl,
                                  isShort: autoShort,
                                },
                              }));
                            }}
                            placeholder="Leave empty to show 'No video yet' when ON"
                            className="flex-1 min-w-0 rounded-lg border border-zinc-800 bg-[#0A0A12] px-2.5 py-1.5 text-xs text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:border-[#8B5CF6]/60"
                          />
                          <button
                            type="button"
                            disabled={isVerifying || !draft.youtubeUrl.trim()}
                            onClick={() => void handleVerifyUrl(guide)}
                            className="shrink-0 inline-flex items-center gap-1 rounded-lg border border-zinc-700 bg-[#181826] hover:bg-[#232336] disabled:opacity-45 px-2.5 py-1.5 text-[11px] font-medium text-zinc-200 transition cursor-pointer"
                          >
                            {isVerifying ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : (
                              <ShieldCheck className="w-3 h-3 text-[#A78BFA]" />
                            )}
                            Verify
                          </button>
                        </div>

                        {/* Live verification status & auto-fill title */}
                        {(effectiveStatus !== 'unverified' || liveVerify) && (
                          <div className="mt-1.5 space-y-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              {renderStatusPill(effectiveStatus, effectiveAuthor)}
                              {effectiveYtTitle && effectiveYtTitle !== draft.title && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setDrafts((prev) => ({
                                      ...prev,
                                      [guide.id]: {
                                        ...draft,
                                        title: effectiveYtTitle.slice(0, 120),
                                      },
                                    }))
                                  }
                                  className="inline-flex items-center gap-1 rounded-md border border-[#8B5CF6]/35 bg-[#8B5CF6]/12 hover:bg-[#8B5CF6]/22 px-2 py-0.5 text-[10px] font-medium text-[#C4B5FD] transition cursor-pointer"
                                >
                                  <Sparkles className="w-2.5 h-2.5" />
                                  Use YouTube title
                                </button>
                              )}
                            </div>
                            {liveVerify?.message && (
                              <p className="text-[10px] text-zinc-400 leading-snug">
                                {liveVerify.message}
                              </p>
                            )}
                            {effectiveYtTitle && (
                              <p className="text-[10px] text-zinc-500 truncate">
                                YouTube title: <span className="text-zinc-300">{effectiveYtTitle}</span>
                              </p>
                            )}
                          </div>
                        )}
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

                      {/* Vertical 9:16 Short framing toggle */}
                      <div className="flex items-center justify-between gap-2 rounded-lg border border-zinc-800/80 bg-[#0D0D16] px-2.5 py-1.5">
                        <span className="inline-flex items-center gap-1.5 text-[11px] text-zinc-300">
                          <Smartphone className="w-3.5 h-3.5 text-[#A78BFA]" />
                          Vertical (9:16 Short) frame
                        </span>
                        <ToggleSwitch
                          checked={draft.isShort}
                          disabled={isSaving}
                          label={`Vertical frame for ${guide.shortTitle}`}
                          size="sm"
                          testId={`admin-video-short-${guide.id}`}
                          onChange={(next) => {
                            setManualShortIds((prev) => ({ ...prev, [guide.id]: true }));
                            setDrafts((prev) => ({
                              ...prev,
                              [guide.id]: { ...draft, isShort: next },
                            }));
                          }}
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
