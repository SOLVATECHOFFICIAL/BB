import {
  VIDEO_GUIDE_IDS,
  getAllEnabledGuides,
  mergeVideoGuideEntries,
  normalizeYouTubeUrl,
  parseYouTubeVideoId,
  sanitizeVideoGuidesStateMap,
  type VideoGuideEntry,
  type VideoGuidesSnapshot,
  type VideoGuidesStateMap,
} from '../src/utils/videoGuides.ts';
import {
  isMongoAppStateConfigured,
  mongoGetAppStateDoc,
  mongoUpsertAppStateDoc,
} from './mongoAppStateStore.ts';

const VIDEO_GUIDES_DOC_ID = 'video_guides:current';

type VideoGuidesListener = (snapshot: VideoGuidesSnapshot) => void;

let cachedState: VideoGuidesStateMap = {};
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
  };
}

function buildAdminSnapshot(): VideoGuidesSnapshot {
  return {
    version: cachedVersion,
    updatedAt: cachedUpdatedAt,
    guides: mergeVideoGuideEntries(cachedState),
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
      console.warn('[video-guides] failed to load from MongoDB:', err instanceof Error ? err.message : String(err));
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

export interface UpdateVideoGuidePatch {
  enabled?: boolean;
  youtubeUrl?: string;
  title?: string;
  description?: string;
  durationHint?: string;
}

export async function updateVideoGuide(
  id: string,
  patch: UpdateVideoGuidePatch
): Promise<{ guide: VideoGuideEntry; snapshot: VideoGuidesSnapshot; persisted: boolean }> {
  await ensureVideoGuidesLoaded();
  if (!VIDEO_GUIDE_IDS.has(id)) {
    throw new Error(`Unknown video guide ID: ${id}`);
  }

  const current = cachedState[id] ?? { enabled: false, youtubeUrl: '' };
  const next: VideoGuidesStateMap[string] = {
    ...current,
    updatedAt: new Date().toISOString(),
  };

  if (typeof patch.enabled === 'boolean') {
    next.enabled = patch.enabled;
  }

  if (typeof patch.youtubeUrl === 'string') {
    const raw = patch.youtubeUrl.trim();
    if (!raw) {
      next.youtubeUrl = '';
    } else {
      const parsedId = parseYouTubeVideoId(raw);
      if (!parsedId) {
        throw new Error('Please paste a valid YouTube link (watch, youtu.be, Shorts, or embed).');
      }
      next.youtubeUrl = normalizeYouTubeUrl(raw);
    }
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
  return { guide, snapshot, persisted };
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
