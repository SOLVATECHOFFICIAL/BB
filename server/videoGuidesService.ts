import crypto from 'node:crypto';
import {
  DEFAULT_VIDEO_GUIDE_CHANNEL_SETTINGS,
  MAX_CUSTOM_VIDEO_GUIDES,
  VALID_VIDEO_CATEGORIES,
  VALID_VIDEO_ICONS,
  VALID_VIDEO_PLACEMENTS,
  VIDEO_GUIDE_CATALOG,
  VIDEO_GUIDE_IDS,
  doesAuthorMatchOfficialChannel,
  getAllEnabledGuides,
  isPortraitEmbedDimensions,
  isValidCustomVideoGuideId,
  isYouTubeShortsUrl,
  mergeVideoGuideEntries,
  normalizeYouTubeChannelUrl,
  normalizeYouTubeUrl,
  parseYouTubeVideoId,
  sanitizeCustomThumbnailUrl,
  sanitizeCustomVideoGuidesMap,
  sanitizeVideoGuideChannelSettings,
  sanitizeVideoGuidesStateMap,
  type CustomVideoGuideRecord,
  type CustomVideoGuidesMap,
  type VideoGuideCategory,
  type VideoGuideChannelSettings,
  type VideoGuideEntry,
  type VideoGuideIconKey,
  type VideoGuidePlacement,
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
let cachedCustomGuides: CustomVideoGuidesMap = {};
let cachedChannelSettings: VideoGuideChannelSettings = {
  ...DEFAULT_VIDEO_GUIDE_CHANNEL_SETTINGS,
};
let cachedVersion = 1;
let cachedUpdatedAt = new Date().toISOString();
let loadedOnce = false;
let loadPromise: Promise<void> | null = null;
const listeners = new Set<VideoGuidesListener>();

function buildPublicSnapshot(): VideoGuidesSnapshot {
  const merged = mergeVideoGuideEntries(cachedState, cachedCustomGuides);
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
    guides: mergeVideoGuideEntries(cachedState, cachedCustomGuides),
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
          cachedCustomGuides = sanitizeCustomVideoGuidesMap(doc.customGuides);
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
    customGuides: cachedCustomGuides,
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
  customThumbnailUrl?: string;
  title?: string;
  shortTitle?: string;
  description?: string;
  durationHint?: string;
  category?: string;
  placements?: unknown;
  steps?: unknown;
}

export interface CreateCustomVideoGuideInput {
  title: string;
  shortTitle?: string;
  description?: string;
  durationHint?: string;
  category?: string;
  placements?: unknown;
  steps?: unknown;
  icon?: string;
  youtubeUrl?: string;
  isShort?: boolean;
  customThumbnailUrl?: string;
  enabled?: boolean;
}

function buildCustomGuideId(title: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 24) || 'video';
  const rand = crypto.randomBytes(4).toString('hex');
  return `custom_${slug}_${rand}`;
}

export async function createCustomVideoGuide(
  input: CreateCustomVideoGuideInput
): Promise<{
  guide: VideoGuideEntry;
  snapshot: VideoGuidesSnapshot;
  persisted: boolean;
  verification: VideoGuideVerificationResult | null;
}> {
  await ensureVideoGuidesLoaded();
  if (Object.keys(cachedCustomGuides).length >= MAX_CUSTOM_VIDEO_GUIDES) {
    throw new Error(`Maximum of ${MAX_CUSTOM_VIDEO_GUIDES} custom videos reached. Delete an unused one first.`);
  }

  const title = String(input.title ?? '').trim().slice(0, 120);
  if (title.length < 2) {
    throw new Error('Enter a video title (at least 2 characters).');
  }

  const shortTitle =
    String(input.shortTitle ?? '').trim().slice(0, 48) || title.slice(0, 32);
  const description = String(input.description ?? '').trim().slice(0, 320);
  const durationHint = String(input.durationHint ?? '').trim().slice(0, 20) || '1:00';
  const catSet = new Set<string>(VALID_VIDEO_CATEGORIES);
  const category: VideoGuideCategory =
    typeof input.category === 'string' && catSet.has(input.category)
      ? (input.category as VideoGuideCategory)
      : 'getting_started';
  const iconSet = new Set<string>(VALID_VIDEO_ICONS);
  const icon: VideoGuideIconKey =
    typeof input.icon === 'string' && iconSet.has(input.icon)
      ? (input.icon as VideoGuideIconKey)
      : 'play_square';

  const placementSet = new Set<string>(VALID_VIDEO_PLACEMENTS);
  const rawPlacements = Array.isArray(input.placements) ? input.placements : [];
  const placements = Array.from(
    new Set(
      rawPlacements
        .map((p) => String(p ?? '').trim())
        .filter((p): p is VideoGuidePlacement => placementSet.has(p))
    )
  );
  if (placements.length === 0) {
    placements.push('guides');
  }

  let steps: string[] = [];
  if (Array.isArray(input.steps)) {
    steps = input.steps
      .map((s) => String(s ?? '').trim().slice(0, 240))
      .filter((s) => s.length > 0)
      .slice(0, 10);
  } else if (typeof input.steps === 'string') {
    steps = input.steps
      .split(/\r?\n/)
      .map((s) => s.trim().slice(0, 240))
      .filter((s) => s.length > 0)
      .slice(0, 10);
  }
  if (steps.length === 0) {
    steps = ['Tap play above to watch this video guide.'];
  }

  let customThumbnailUrl = '';
  if (typeof input.customThumbnailUrl === 'string' && input.customThumbnailUrl.trim()) {
    customThumbnailUrl = sanitizeCustomThumbnailUrl(input.customThumbnailUrl);
    if (!customThumbnailUrl) {
      throw new Error('Invalid thumbnail image. Upload a PNG/JPG/WebP under 190 KB or paste an https:// image link.');
    }
  }

  let youtubeUrl = '';
  let isShort = false;
  let verification: VideoGuideVerificationResult | null = null;
  const rawYt = typeof input.youtubeUrl === 'string' ? input.youtubeUrl.trim() : '';
  if (rawYt) {
    const parsedId = parseYouTubeVideoId(rawYt);
    if (!parsedId) {
      throw new Error('Please paste a valid YouTube link (watch, youtu.be, Shorts, or embed).');
    }
    const detectedShort = isYouTubeShortsUrl(rawYt);
    verification = await verifyYouTubeVideoUrl(rawYt);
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
    youtubeUrl = normalizeYouTubeUrl(rawYt);
    isShort =
      typeof input.isShort === 'boolean'
        ? input.isShort
        : Boolean(detectedShort || verification.isShort);
  }

  const maxOrder = Math.max(
    VIDEO_GUIDE_CATALOG.length,
    ...Object.values(cachedCustomGuides).map((g) => g.order || 0)
  );
  const nowIso = new Date().toISOString();
  const id = buildCustomGuideId(title);

  const record: CustomVideoGuideRecord = {
    id,
    order: maxOrder + 1,
    title,
    shortTitle,
    description: description || 'Watch this PHANTOM tutorial video.',
    durationHint,
    category,
    placements,
    steps,
    icon,
    accentFrom: '#8B5CF6',
    accentTo: '#06B6D4',
    isCustom: true,
    enabled: input.enabled === true,
    youtubeUrl,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
  if (customThumbnailUrl) record.customThumbnailUrl = customThumbnailUrl;
  if (youtubeUrl && isShort) record.isShort = true;
  if (youtubeUrl && verification) {
    record.verifiedStatus = verification.status;
    if (verification.title) record.verifiedTitle = verification.title;
    if (verification.authorName) record.verifiedAuthorName = verification.authorName;
    if (verification.authorUrl) record.verifiedAuthorUrl = verification.authorUrl;
    record.verifiedAt = nowIso;
  }

  cachedCustomGuides = {
    ...cachedCustomGuides,
    [id]: record,
  };

  const persisted = await persistVideoGuidesToMongo();
  const snapshot = buildAdminSnapshot();
  const guide = snapshot.guides.find((g) => g.id === id)!;
  return { guide, snapshot, persisted, verification };
}

export async function deleteCustomVideoGuide(
  id: string
): Promise<{
  deletedId: string;
  snapshot: VideoGuidesSnapshot;
  persisted: boolean;
}> {
  await ensureVideoGuidesLoaded();
  if (!isValidCustomVideoGuideId(id) || !(id in cachedCustomGuides)) {
    throw new Error('Only custom-created video guides can be deleted.');
  }
  const next = { ...cachedCustomGuides };
  delete next[id];
  cachedCustomGuides = next;
  const persisted = await persistVideoGuidesToMongo();
  return {
    deletedId: id,
    snapshot: buildAdminSnapshot(),
    persisted,
  };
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
  const isBuiltIn = VIDEO_GUIDE_IDS.has(id);
  const isCustom = isValidCustomVideoGuideId(id) && id in cachedCustomGuides;
  if (!isBuiltIn && !isCustom) {
    throw new Error(`Unknown video guide ID: ${id}`);
  }

  const nowIso = new Date().toISOString();
  const baseTarget: {
    enabled: boolean;
    youtubeUrl: string;
    isShort?: boolean;
    customThumbnailUrl?: string;
    verifiedStatus?: VideoGuidesStateMap[string]['verifiedStatus'];
    verifiedTitle?: string;
    verifiedAuthorName?: string;
    verifiedAuthorUrl?: string;
    verifiedAt?: string;
    title?: string;
    description?: string;
    durationHint?: string;
    updatedAt?: string;
  } = isCustom
    ? { ...cachedCustomGuides[id], updatedAt: nowIso }
    : { ...(cachedState[id] ?? { enabled: false, youtubeUrl: '' }), updatedAt: nowIso };

  let verification: VideoGuideVerificationResult | null = null;

  if (typeof patch.enabled === 'boolean') {
    baseTarget.enabled = patch.enabled;
  }

  if (typeof patch.customThumbnailUrl === 'string') {
    const rawThumb = patch.customThumbnailUrl.trim();
    if (!rawThumb) {
      delete baseTarget.customThumbnailUrl;
    } else {
      const safeThumb = sanitizeCustomThumbnailUrl(rawThumb);
      if (!safeThumb) {
        throw new Error('Invalid thumbnail image. Upload a PNG/JPG/WebP under 190 KB or paste an https:// image link.');
      }
      baseTarget.customThumbnailUrl = safeThumb;
    }
  }

  if (typeof patch.youtubeUrl === 'string') {
    const raw = patch.youtubeUrl.trim();
    if (!raw) {
      baseTarget.youtubeUrl = '';
      delete baseTarget.isShort;
      delete baseTarget.verifiedStatus;
      delete baseTarget.verifiedTitle;
      delete baseTarget.verifiedAuthorName;
      delete baseTarget.verifiedAuthorUrl;
      delete baseTarget.verifiedAt;
    } else {
      const parsedId = parseYouTubeVideoId(raw);
      if (!parsedId) {
        throw new Error('Please paste a valid YouTube link (watch, youtu.be, Shorts, or embed).');
      }
      const detectedShort = isYouTubeShortsUrl(raw);
      const urlChanged = normalizeYouTubeUrl(raw) !== baseTarget.youtubeUrl;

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

      baseTarget.youtubeUrl = normalizeYouTubeUrl(raw);
      if (typeof patch.isShort === 'boolean') {
        baseTarget.isShort = patch.isShort;
      } else if (detectedShort || verification.isShort) {
        baseTarget.isShort = true;
      } else if (urlChanged) {
        delete baseTarget.isShort;
      }

      baseTarget.verifiedStatus = verification.status;
      if (verification.title) baseTarget.verifiedTitle = verification.title;
      else delete baseTarget.verifiedTitle;
      if (verification.authorName) baseTarget.verifiedAuthorName = verification.authorName;
      else delete baseTarget.verifiedAuthorName;
      if (verification.authorUrl) baseTarget.verifiedAuthorUrl = verification.authorUrl;
      else delete baseTarget.verifiedAuthorUrl;
      baseTarget.verifiedAt = nowIso;
    }
  } else if (typeof patch.isShort === 'boolean' && baseTarget.youtubeUrl) {
    if (patch.isShort) baseTarget.isShort = true;
    else delete baseTarget.isShort;
  }

  if (typeof patch.title === 'string') {
    const trimmed = patch.title.trim().slice(0, 120);
    if (trimmed) baseTarget.title = trimmed;
    else if (!isCustom) delete baseTarget.title;
  }

  if (typeof patch.description === 'string') {
    const trimmed = patch.description.trim().slice(0, 320);
    if (trimmed) baseTarget.description = trimmed;
    else if (!isCustom) delete baseTarget.description;
  }

  if (typeof patch.durationHint === 'string') {
    const trimmed = patch.durationHint.trim().slice(0, 20);
    if (trimmed) baseTarget.durationHint = trimmed;
    else if (!isCustom) delete baseTarget.durationHint;
  }

  if (isCustom) {
    const existingCustom = cachedCustomGuides[id];
    const nextCustom: CustomVideoGuideRecord = {
      ...existingCustom,
      ...baseTarget,
      id: existingCustom.id,
      order: existingCustom.order,
      isCustom: true,
      title: baseTarget.title || existingCustom.title,
      shortTitle:
        typeof patch.shortTitle === 'string' && patch.shortTitle.trim()
          ? patch.shortTitle.trim().slice(0, 48)
          : existingCustom.shortTitle,
      description: baseTarget.description ?? existingCustom.description,
      durationHint: baseTarget.durationHint ?? existingCustom.durationHint,
      createdAt: existingCustom.createdAt,
      updatedAt: nowIso,
    };
    const catSet = new Set<string>(VALID_VIDEO_CATEGORIES);
    if (typeof patch.category === 'string' && catSet.has(patch.category)) {
      nextCustom.category = patch.category as VideoGuideCategory;
    }
    if (Array.isArray(patch.placements)) {
      const placementSet = new Set<string>(VALID_VIDEO_PLACEMENTS);
      const validPlacements = Array.from(
        new Set(
          patch.placements
            .map((p) => String(p ?? '').trim())
            .filter((p): p is VideoGuidePlacement => placementSet.has(p))
        )
      );
      if (validPlacements.length > 0) {
        nextCustom.placements = validPlacements;
      }
    }
    if (patch.steps !== undefined) {
      const rawSteps = Array.isArray(patch.steps)
        ? patch.steps
        : typeof patch.steps === 'string'
        ? patch.steps.split(/\r?\n/)
        : null;
      if (rawSteps) {
        const cleanSteps = rawSteps
          .map((s) => String(s ?? '').trim().slice(0, 240))
          .filter((s) => s.length > 0)
          .slice(0, 10);
        if (cleanSteps.length > 0) {
          nextCustom.steps = cleanSteps;
        }
      }
    }
    cachedCustomGuides = {
      ...cachedCustomGuides,
      [id]: nextCustom,
    };
  } else {
    cachedState = {
      ...cachedState,
      [id]: baseTarget,
    };
  }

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
  const nextCustom: CustomVideoGuidesMap = {};
  for (const [id, item] of Object.entries(cachedCustomGuides)) {
    nextCustom[id] = {
      ...item,
      enabled: false,
      updatedAt: nowIso,
    };
  }
  cachedState = nextMap;
  cachedCustomGuides = nextCustom;
  const persisted = await persistVideoGuidesToMongo();
  return { snapshot: buildAdminSnapshot(), persisted };
}

export function subscribeVideoGuidesUpdates(listener: VideoGuidesListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
