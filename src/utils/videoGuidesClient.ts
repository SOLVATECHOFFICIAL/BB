import { useEffect, useState } from 'react';
import {
  DEFAULT_VIDEO_GUIDE_CHANNEL_SETTINGS,
  buildYouTubeSubscribeUrl,
  getAllEnabledGuides,
  getEnabledGuidesForPlacement,
  sanitizeVideoGuideChannelSettings,
  type VideoGuideChannelSettings,
  type VideoGuideEntry,
  type VideoGuidePlacement,
  type VideoGuidesSnapshot,
} from './videoGuides';
import { apiUrl } from './apiUrl';

const WATCHED_STORAGE_KEY = 'phantom_watched_video_guides_v1';

interface ClientVideoGuidesState {
  loaded: boolean;
  version: number;
  updatedAt: string;
  guides: VideoGuideEntry[];
  channelSettings: VideoGuideChannelSettings;
  activeModalGuide: VideoGuideEntry | null;
  activeModalQueue: VideoGuideEntry[];
  watchedIds: Set<string>;
}

function readWatchedIds(): Set<string> {
  if (typeof window === 'undefined') return new Set();
  try {
    const raw = window.localStorage.getItem(WATCHED_STORAGE_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set();
    return new Set(parsed.filter((x): x is string => typeof x === 'string' && x.length > 0));
  } catch {
    return new Set();
  }
}

function persistWatchedIds(ids: Set<string>): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(WATCHED_STORAGE_KEY, JSON.stringify(Array.from(ids)));
  } catch {
    // Ignore storage quota errors
  }
}

const state: ClientVideoGuidesState = {
  loaded: false,
  version: 0,
  updatedAt: '',
  guides: [],
  channelSettings: { ...DEFAULT_VIDEO_GUIDE_CHANNEL_SETTINGS },
  activeModalGuide: null,
  activeModalQueue: [],
  watchedIds: readWatchedIds(),
};

const listeners = new Set<() => void>();
let initStarted = false;

function emit(): void {
  for (const listener of listeners) {
    try {
      listener();
    } catch {
      // Ignore subscriber errors
    }
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function applyVideoGuidesUpdate(payload: Partial<VideoGuidesSnapshot> | null | undefined): void {
  if (!payload || typeof payload !== 'object') return;
  const incomingVersion = typeof payload.version === 'number' ? payload.version : state.version;
  // Accept updates if newer version or first load.
  if (state.loaded && incomingVersion < state.version) return;

  const incomingGuides = Array.isArray(payload.guides) ? payload.guides : [];
  // Strict safety filter on client too: never display disabled guides.
  const enabledOnly = getAllEnabledGuides(incomingGuides);

  state.loaded = true;
  state.version = incomingVersion;
  state.updatedAt = typeof payload.updatedAt === 'string' ? payload.updatedAt : state.updatedAt;
  state.guides = enabledOnly;
  if (payload.channelSettings && typeof payload.channelSettings === 'object') {
    state.channelSettings = sanitizeVideoGuideChannelSettings(payload.channelSettings);
  }

  // If the admin switches OFF a guide that is currently open, close it live.
  if (state.activeModalGuide) {
    const updatedActive = enabledOnly.find((g) => g.id === state.activeModalGuide?.id) ?? null;
    state.activeModalGuide = updatedActive;
    state.activeModalQueue = state.activeModalQueue
      .map((item) => enabledOnly.find((g) => g.id === item.id) ?? null)
      .filter((item): item is VideoGuideEntry => item !== null);
  }

  emit();
}

export async function refreshVideoGuides(): Promise<void> {
  try {
    const res = await fetch(apiUrl('/api/video-guides'), { cache: 'no-store' });
    if (!res.ok) return;
    const data = (await res.json()) as Partial<VideoGuidesSnapshot>;
    applyVideoGuidesUpdate(data);
  } catch {
    // Non-fatal; will sync on WebSocket reconnect
  }
}

export function initVideoGuides(): void {
  if (initStarted) return;
  initStarted = true;
  void refreshVideoGuides();
}

export function openVideoGuide(guide: VideoGuideEntry, queue?: VideoGuideEntry[]): void {
  if (!guide.enabled) return;
  state.activeModalGuide = guide;
  state.activeModalQueue =
    Array.isArray(queue) && queue.length > 0
      ? queue.filter((g) => g.enabled)
      : [guide];
  emit();
}

export function closeVideoGuide(): void {
  if (!state.activeModalGuide) return;
  state.activeModalGuide = null;
  state.activeModalQueue = [];
  emit();
}

export function toggleGuideWatched(id: string, forceWatched?: boolean): void {
  if (!id) return;
  const next = new Set(state.watchedIds);
  const shouldMark = typeof forceWatched === 'boolean' ? forceWatched : !next.has(id);
  if (shouldMark) next.add(id);
  else next.delete(id);
  state.watchedIds = next;
  persistWatchedIds(next);
  emit();
}

export function useVideoGuides(): {
  loaded: boolean;
  guides: VideoGuideEntry[];
  channelSettings: VideoGuideChannelSettings;
  subscribeUrl: string | null;
  hasPublishedGuides: boolean;
  watchedIds: Set<string>;
  getForPlacement: (placement: VideoGuidePlacement) => VideoGuideEntry[];
} {
  const [, setTick] = useState(0);
  useEffect(() => {
    initVideoGuides();
    return subscribe(() => setTick((t) => t + 1));
  }, []);

  return {
    loaded: state.loaded,
    guides: state.guides,
    channelSettings: state.channelSettings,
    subscribeUrl: buildYouTubeSubscribeUrl(state.channelSettings.channelUrl),
    hasPublishedGuides: state.guides.length > 0,
    watchedIds: state.watchedIds,
    getForPlacement: (placement: VideoGuidePlacement) =>
      getEnabledGuidesForPlacement(state.guides, placement),
  };
}

export function useActiveVideoGuideModal(): {
  guide: VideoGuideEntry | null;
  queue: VideoGuideEntry[];
  channelSettings: VideoGuideChannelSettings;
  subscribeUrl: string | null;
  watchedIds: Set<string>;
} {
  const [, setTick] = useState(0);
  useEffect(() => subscribe(() => setTick((t) => t + 1)), []);

  return {
    guide: state.activeModalGuide,
    queue: state.activeModalQueue,
    channelSettings: state.channelSettings,
    subscribeUrl: buildYouTubeSubscribeUrl(state.channelSettings.channelUrl),
    watchedIds: state.watchedIds,
  };
}
