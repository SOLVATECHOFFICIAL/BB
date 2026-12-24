import {
  DEFAULT_VIDEO_GUIDE_CHANNEL_SETTINGS,
  VIDEO_GUIDE_IDS,
  doesAuthorMatchOfficialChannel,
  getAllEnabledGuides,
  isPortraitEmbedDimensions,
  isYouTubeShortsUrl,
  mergeVideoGuideEntries,
  normalizeYouTubeChannelUrl,
  normalizeYouTubeUrl,
  parseYouTubeVideoId,
  sanitizeVideoGuideChannelSettings,
  sanitizeVideoGuidesStateMap,
  type VideoGuideChannelSettings,
  type VideoGuideEntry,
  type VideoGuideShortDetectionSource,
  type VideoGuideVerificationResult,
  type VideoGuidesSnapshot,
  type VideoGuidesStateMap,
} from '../src/utils/videoGuides.ts';
import {
  isMongoAppStateConfigured,
  mongoGetAppStateDoc,
  mongoUpsertAppStateDoc,
} from './mongoAppStateStore.ts';

const VIDEO_GUIDES_DOC_ID = 'video_guides:current';
const OEMBED_TIMEOUT_MS = 6_500;

type VideoGuidesListener = (snapshot: VideoGuidesSnapshot) => void;

let cachedState: VideoGuidesStateMap = {};
let cachedChannelSettings: VideoGuideChannelSettings = {
  ...DEFAULT_VIDEO_GUIDE_CHANNEL_SETTINGS,
};
let cachedVersion = 1;
let cachedUpdatedAt = new Date().toISOString();
let loadedOnce = false;
let loadPromise: Promise<void> | null = null;
const listeners = new Set<VideoGuidesListener>();

function buildPublicSnapshot(): VideoGuidesSnapshot {
  const merged = mergeVideoGuideEntries(cachedState);
  return {
    version: cachedVersion,
    updatedAt: cachedUpdatedAt,
    guides: getAllEnabledGuides(merged),
    channelSettings: { ...cachedChannelSettings },
  };
}

function buildAdminSnapshot(): VideoGuidesSnapshot {
  return {
    version: cachedVersion,
    updatedAt: cachedUpdatedAt,
    guides: mergeVideoGuideEntries(cachedState),
    channelSettings: { ...cachedChannelSettings },
  };
}

function notifyListeners(): void {
  const snap = buildPublicSnapshot();
  for (const listener of listeners) {
    try {
      listener(snap);
    } catch {
      // Ignore listener errors
    }
  }
}

export async function ensureVideoGuidesLoaded(): Promise<void> {
  if (loadedOnce) return;
  if (loadPromise) return loadPromise;

  loadPromise = (async () => {
    try {
      if (isMongoAppStateConfigured()) {
        const doc = await mongoGetAppStateDoc(VIDEO_GUIDES_DOC_ID);
        if (doc && typeof doc === 'object') {
          cachedState = sanitizeVideoGuidesStateMap(doc.items);
          cachedChannelSettings = sanitizeVideoGuideChannelSettings(doc.channelSettings);
          cachedVersion =
            typeof doc.version === 'number' && Number.isFinite(doc.version) && doc.version >= 1
              ? Math.floor(doc.version)
              : 1;
          cachedUpdatedAt =
            typeof doc.updatedAt === 'string' && doc.updatedAt
              ? doc.updatedAt
              : new Date().toISOString();
        }
      }
      loadedOnce = true;
    } catch (err) {
      console.warn(
        '[video-guides] failed to load from MongoDB:',
        err instanceof Error ? err.message : String(err)
      );
      loadedOnce = true;
    } finally {
      loadPromise = null;
    }
  })();

  return loadPromise;
}

async function persistVideoGuidesToMongo(): Promise<boolean> {
  cachedVersion += 1;
  cachedUpdatedAt = new Date().toISOString();

  if (!isMongoAppStateConfigured()) {
    notifyListeners();
    return true;
  }

  const ok = await mongoUpsertAppStateDoc(VIDEO_GUIDES_DOC_ID, 'video_guides', {
    version: cachedVersion,
    updatedAt: cachedUpdatedAt,
    items: cachedState,
    channelSettings: cachedChannelSettings,
  });

  // Always broadcast immediately so connected clients update live without waiting for refresh.
  notifyListeners();
  return ok;
}

export async function getPublicVideoGuides(): Promise<VideoGuidesSnapshot> {
  await ensureVideoGuidesLoaded();
  return buildPublicSnapshot();
}

export async function getAllAdminVideoGuides(): Promise<VideoGuidesSnapshot> {
  await ensureVideoGuidesLoaded();
  return buildAdminSnapshot();
}

interface YouTubeOEmbedPayload {
  title?: unknown;
  author_name?: unknown;
  author_url?: unknown;
  thumbnail_url?: unknown;
  width?: unknown;
  height?: unknown;
}

const SHORTS_PROBE_TIMEOUT_MS = 3_500;

/**
 * Layer 3 Shorts detection: YouTube serves 200 OK on `/shorts/<id>` for real Shorts
 * and redirects (301/302/303) to `/watch?v=<id>` for regular landscape videos.
 * Uses fixed host `www.youtube.com` and manual redirects (zero SSRF risk).
 */
async function probeYouTubeShortsEndpoint(videoId: string): Promise<boolean> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), SHORTS_PROBE_TIMEOUT_MS);
  try {
    const res = await fetch(`https://www.youtube.com/shorts/${videoId}`, {
      method: 'HEAD',
      redirect: 'manual',
      signal: controller.signal,
      headers: {
        'User-Agent': 'PHANTOM-VideoGuide-Verifier/1.0',
      },
    });
    return res.status === 200;
  } catch {
    return false;
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Verifies a YouTube video URL via YouTube's official oEmbed endpoint (no API key needed),
 * auto-detects vertical 9:16 Shorts via 3 layers (URL, oEmbed dimensions, /shorts/ probe),
 * and checks whether it belongs to the configured official PHANTOM channel.
 */
export async function verifyYouTubeVideoUrl(
  rawUrl: string,
  settingsOverride?: VideoGuideChannelSettings | null
): Promise<VideoGuideVerificationResult> {
  await ensureVideoGuidesLoaded();
  const trimmed = String(rawUrl || '').trim();
  const videoId = parseYouTubeVideoId(trimmed);
  let isShort = isYouTubeShortsUrl(trimmed);
  let detectedShortBy: VideoGuideShortDetectionSource = isShort ? 'url' : null;

  if (!videoId) {
    return {
      ok: false,
      status: 'invalid_url',
      videoId: null,
      normalizedUrl: '',
      isShort: false,
      detectedShortBy: null,
      title: null,
      authorName: null,
      authorUrl: null,
      thumbnailUrl: null,
      channelMatches: null,
      message: 'Please paste a valid YouTube link (watch, youtu.be, Shorts, or embed).',
    };
  }

  const normalizedUrl = normalizeYouTubeUrl(trimmed);
  const watchTarget = isShort
    ? `https://www.youtube.com/shorts/${videoId}`
    : `https://www.youtube.com/watch?v=${videoId}`;
  const oembedUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(watchTarget)}&format=json`;
  const effectiveSettings = settingsOverride ?? cachedChannelSettings;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), OEMBED_TIMEOUT_MS);

  try {
    const res = await fetch(oembedUrl, {
      method: 'GET',
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        'User-Agent': 'PHANTOM-VideoGuide-Verifier/1.0',
      },
    });

    if (res.status === 404 || res.status === 400) {
      return {
        ok: false,
        status: 'unavailable',
        videoId,
        normalizedUrl,
        isShort,
        detectedShortBy,
        title: null,
        authorName: null,
        authorUrl: null,
        thumbnailUrl: null,
        channelMatches: null,
        message: 'Video not found or deleted on YouTube. Double-check the link.',
      };
    }

    if (res.status === 401 || res.status === 403) {
      return {
        ok: false,
        status: 'unavailable',
        videoId,
        normalizedUrl,
        isShort,
        detectedShortBy,
        title: null,
        authorName: null,
        authorUrl: null,
        thumbnailUrl: null,
        channelMatches: null,
        message:
          'This video is Private or has embedding disabled. Set it to Unlisted or Public and allow embedding.',
      };
    }

    if (!res.ok) {
      return {
        ok: false,
        status: 'network_error',
        videoId,
        normalizedUrl,
        isShort,
        detectedShortBy,
        title: null,
        authorName: null,
        authorUrl: null,
        thumbnailUrl: null,
        channelMatches: null,
        message: `YouTube returned HTTP ${res.status} while verifying. You can try again shortly.`,
      };
    }

    const data = (await res.json()) as YouTubeOEmbedPayload;
    const title = typeof data.title === 'string' && data.title.trim() ? data.title.trim().slice(0, 140) : null;
    const authorName =
      typeof data.author_name === 'string' && data.author_name.trim()
        ? data.author_name.trim().slice(0, 80)
        : null;
    const authorUrl =
      typeof data.author_url === 'string' && data.author_url.trim()
        ? normalizeYouTubeChannelUrl(data.author_url) || null
        : null;
    const thumbnailUrl =
      typeof data.thumbnail_url === 'string' && data.thumbnail_url.trim()
        ? data.thumbnail_url.trim()
        : null;

    // Layer 2: oEmbed portrait dimensions check
    if (!isShort && isPortraitEmbedDimensions(data.width, data.height)) {
      isShort = true;
      detectedShortBy = 'dimensions';
    }

    // Layer 3: Quiet HEAD probe on /shorts/<id> for youtu.be/ or watch?v= Shorts links
    if (!isShort) {
      const endpointIsShort = await probeYouTubeShortsEndpoint(videoId);
      if (endpointIsShort) {
        isShort = true;
        detectedShortBy = 'shorts_endpoint';
      }
    }

    const shortNote = isShort ? ' · Auto-detected 9:16 Short.' : '';
    const channelMatches = doesAuthorMatchOfficialChannel(authorUrl, authorName, effectiveSettings);

    if (channelMatches === false) {
      const expectedLabel =
        effectiveSettings.channelName || effectiveSettings.channelUrl || 'your official channel';
      return {
        ok: !effectiveSettings.strictChannelOnly,
        status: 'different_channel',
        videoId,
        normalizedUrl,
        isShort,
        detectedShortBy,
        title,
        authorName,
        authorUrl,
        thumbnailUrl,
        channelMatches: false,
        message: `Video belongs to "${authorName || authorUrl || 'another channel'}", not ${expectedLabel}.${shortNote}`,
      };
    }

    return {
      ok: true,
      status: 'verified',
      videoId,
      normalizedUrl,
      isShort,
      detectedShortBy,
      title,
      authorName,
      authorUrl,
      thumbnailUrl,
      channelMatches,
      message:
        channelMatches === true
          ? `Verified on your official channel${authorName ? ` (${authorName})` : ''}.${shortNote}`
          : `Verified playable YouTube video${authorName ? ` by ${authorName}` : ''}.${shortNote}`,
    };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    return {
      ok: false,
      status: 'network_error',
      videoId,
      normalizedUrl,
      isShort,
      detectedShortBy,
      title: null,
      authorName: null,
      authorUrl: null,
      thumbnailUrl: null,
      channelMatches: null,
      message: isAbort
        ? 'YouTube verification timed out. Please try again.'
        : 'Could not reach YouTube to verify right now.',
    };
  } finally {
    clearTimeout(timeout);
  }
}

export interface UpdateChannelSettingsPatch {
  channelUrl?: string;
  channelName?: string;
  strictChannelOnly?: boolean;
}

export async function updateVideoGuideChannelSettings(
  patch: UpdateChannelSettingsPatch
): Promise<{
  channelSettings: VideoGuideChannelSettings;
  snapshot: VideoGuidesSnapshot;
  persisted: boolean;
}> {
  await ensureVideoGuidesLoaded();
  const next: VideoGuideChannelSettings = { ...cachedChannelSettings };

  if (typeof patch.channelUrl === 'string') {
    const raw = patch.channelUrl.trim();
    if (!raw) {
      next.channelUrl = '';
    } else {
      const normalized = normalizeYouTubeChannelUrl(raw);
      if (!normalized) {
        throw new Error(
          'Enter a valid YouTube channel URL (e.g. https://www.youtube.com/@YourHandle) or @handle.'
        );
      }
      next.channelUrl = normalized;
    }
  }

  if (typeof patch.channelName === 'string') {
    next.channelName = patch.channelName.trim().slice(0, 80);
  }

  if (typeof patch.strictChannelOnly === 'boolean') {
    next.strictChannelOnly = patch.strictChannelOnly;
  }

  cachedChannelSettings = next;
  const persisted = await persistVideoGuidesToMongo();
  return {
    channelSettings: { ...cachedChannelSettings },
    snapshot: buildAdminSnapshot(),
    persisted,
  };
}

export interface UpdateVideoGuidePatch {
  enabled?: boolean;
  youtubeUrl?: string;
  isShort?: boolean;
  title?: string;
  description?: string;
  durationHint?: string;
}

export async function updateVideoGuide(
  id: string,
  patch: UpdateVideoGuidePatch
): Promise<{
  guide: VideoGuideEntry;
  snapshot: VideoGuidesSnapshot;
  persisted: boolean;
  verification: VideoGuideVerificationResult | null;
}> {
  await ensureVideoGuidesLoaded();
  if (!VIDEO_GUIDE_IDS.has(id)) {
    throw new Error(`Unknown video guide ID: ${id}`);
  }

  const current = cachedState[id] ?? { enabled: false, youtubeUrl: '' };
  const next: VideoGuidesStateMap[string] = {
    ...current,
    updatedAt: new Date().toISOString(),
  };
  let verification: VideoGuideVerificationResult | null = null;

  if (typeof patch.enabled === 'boolean') {
    next.enabled = patch.enabled;
  }

  if (typeof patch.youtubeUrl === 'string') {
    const raw = patch.youtubeUrl.trim();
    if (!raw) {
      next.youtubeUrl = '';
      delete next.isShort;
      delete next.verifiedStatus;
      delete next.verifiedTitle;
      delete next.verifiedAuthorName;
      delete next.verifiedAuthorUrl;
      delete next.verifiedAt;
    } else {
      const parsedId = parseYouTubeVideoId(raw);
      if (!parsedId) {
        throw new Error('Please paste a valid YouTube link (watch, youtu.be, Shorts, or embed).');
      }
      const detectedShort = isYouTubeShortsUrl(raw);
      const urlChanged = normalizeYouTubeUrl(raw) !== current.youtubeUrl;

      verification = await verifyYouTubeVideoUrl(raw);
      if (verification.status === 'unavailable') {
        throw new Error(verification.message);
      }
      if (
        cachedChannelSettings.strictChannelOnly &&
        verification.status === 'different_channel'
      ) {
        throw new Error(
          `${verification.message} Turn off "Strictly block other channels" if you want to allow it.`
        );
      }

      next.youtubeUrl = normalizeYouTubeUrl(raw);
      if (typeof patch.isShort === 'boolean') {
        next.isShort = patch.isShort;
      } else if (detectedShort || verification.isShort) {
        next.isShort = true;
      } else if (urlChanged) {
        delete next.isShort;
      }

      next.verifiedStatus = verification.status;
      if (verification.title) next.verifiedTitle = verification.title;
      else delete next.verifiedTitle;
      if (verification.authorName) next.verifiedAuthorName = verification.authorName;
      else delete next.verifiedAuthorName;
      if (verification.authorUrl) next.verifiedAuthorUrl = verification.authorUrl;
      else delete next.verifiedAuthorUrl;
      next.verifiedAt = new Date().toISOString();
    }
  } else if (typeof patch.isShort === 'boolean' && next.youtubeUrl) {
    if (patch.isShort) next.isShort = true;
    else delete next.isShort;
  }

  if (typeof patch.title === 'string') {
    const trimmed = patch.title.trim().slice(0, 120);
    if (trimmed) next.title = trimmed;
    else delete next.title;
  }

  if (typeof patch.description === 'string') {
    const trimmed = patch.description.trim().slice(0, 320);
    if (trimmed) next.description = trimmed;
    else delete next.description;
  }

  if (typeof patch.durationHint === 'string') {
    const trimmed = patch.durationHint.trim().slice(0, 20);
    if (trimmed) next.durationHint = trimmed;
    else delete next.durationHint;
  }

  cachedState = {
    ...cachedState,
    [id]: next,
  };

  const persisted = await persistVideoGuidesToMongo();
  const snapshot = buildAdminSnapshot();
  const guide = snapshot.guides.find((g) => g.id === id)!;
  return { guide, snapshot, persisted, verification };
}

export async function disableAllVideoGuides(): Promise<{
  snapshot: VideoGuidesSnapshot;
  persisted: boolean;
}> {
  await ensureVideoGuidesLoaded();
  const nowIso = new Date().toISOString();
  const nextMap: VideoGuidesStateMap = {};
  for (const [id, item] of Object.entries(cachedState)) {
    nextMap[id] = {
      ...item,
      enabled: false,
      updatedAt: nowIso,
    };
  }
  cachedState = nextMap;
  const persisted = await persistVideoGuidesToMongo();
  return { snapshot: buildAdminSnapshot(), persisted };
}

export function subscribeVideoGuidesUpdates(listener: VideoGuidesListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
