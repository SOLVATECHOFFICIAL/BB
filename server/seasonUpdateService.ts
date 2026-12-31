import fs from 'node:fs/promises';
import path from 'node:path';
import {
  ACTIVE_SEASON_UPDATE,
  type SeasonUpdatePublicStatus,
} from '../src/config/update.ts';
import {
  isMongoAppStateConfigured,
  mongoGetBotConfigDoc,
  mongoUpsertBotConfigDoc,
} from './mongoAppStateStore.ts';
import { bumpConfigSyncVersion } from './adminSyncVersion.ts';

const SEASON_DOC_ID = 'system:season_update';
const SEASON_FILE_PATH = path.resolve(process.cwd(), 'data', 'season-update.json');

interface PersistedSeasonState {
  enabled: boolean;
  updatedAt: string | null;
  updatedBy?: string | null;
}

let cachedState: PersistedSeasonState | null = null;
let loadedOnce = false;
const seasonListeners = new Set<(status: SeasonUpdatePublicStatus) => void>();

export function subscribeSeasonUpdates(
  listener: (status: SeasonUpdatePublicStatus) => void
): () => void {
  seasonListeners.add(listener);
  return () => {
    seasonListeners.delete(listener);
  };
}

async function readLocalSeasonFile(): Promise<PersistedSeasonState | null> {
  try {
    const raw = await fs.readFile(SEASON_FILE_PATH, 'utf8');
    const parsed = JSON.parse(raw) as Partial<PersistedSeasonState>;
    if (typeof parsed.enabled === 'boolean') {
      return {
        enabled: parsed.enabled,
        updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : null,
        updatedBy: typeof parsed.updatedBy === 'string' ? parsed.updatedBy : null,
      };
    }
  } catch {
    // Missing or unreadable file — ignore
  }
  return null;
}

async function writeLocalSeasonFile(state: PersistedSeasonState): Promise<void> {
  try {
    await fs.mkdir(path.dirname(SEASON_FILE_PATH), { recursive: true });
    await fs.writeFile(SEASON_FILE_PATH, JSON.stringify(state, null, 2), 'utf8');
  } catch {
    // Non-fatal in read-only runtimes
  }
}

async function ensureLoaded(): Promise<PersistedSeasonState> {
  if (loadedOnce && cachedState) return cachedState;

  let resolved: PersistedSeasonState | null = null;

  if (isMongoAppStateConfigured()) {
    try {
      const doc = await mongoGetBotConfigDoc(SEASON_DOC_ID);
      if (doc && typeof doc.enabled === 'boolean') {
        resolved = {
          enabled: doc.enabled,
          updatedAt: typeof doc.updatedAt === 'string' ? doc.updatedAt : null,
          updatedBy: typeof doc.updatedBy === 'string' ? doc.updatedBy : null,
        };
      }
    } catch {
      // Fallback to local file
    }
  }

  if (!resolved) {
    resolved = await readLocalSeasonFile();
  }

  if (!resolved) {
    // Default ON so the freshly added Happy New Year 2027 update is live until toggled OFF in Admin
    resolved = {
      enabled: true,
      updatedAt: new Date().toISOString(),
      updatedBy: null,
    };
    await writeLocalSeasonFile(resolved);
  }

  cachedState = resolved;
  loadedOnce = true;
  return resolved;
}

export async function getSeasonUpdateState(): Promise<SeasonUpdatePublicStatus> {
  const state = await ensureLoaded();
  return {
    enabled: state.enabled,
    updatedAt: state.updatedAt,
    activeUpdate: ACTIVE_SEASON_UPDATE,
  };
}

/**
 * Reads the latest persisted season toggle directly from MongoDB app-state when configured,
 * falling back cleanly to the in-memory `getSeasonUpdateState()` cache without throwing.
 */
export async function getFreshSeasonUpdateState(): Promise<{
  status: SeasonUpdatePublicStatus;
  source: 'mongo_live' | 'season_cache_fallback';
}> {
  if (isMongoAppStateConfigured()) {
    try {
      const doc = await mongoGetBotConfigDoc(SEASON_DOC_ID);
      if (doc && typeof doc.enabled === 'boolean') {
        const refreshed: PersistedSeasonState = {
          enabled: doc.enabled,
          updatedAt: typeof doc.updatedAt === 'string' ? doc.updatedAt : null,
          updatedBy: typeof doc.updatedBy === 'string' ? doc.updatedBy : null,
        };
        cachedState = refreshed;
        loadedOnce = true;
        return {
          status: {
            enabled: refreshed.enabled,
            updatedAt: refreshed.updatedAt,
            activeUpdate: ACTIVE_SEASON_UPDATE,
          },
          source: 'mongo_live',
        };
      }
    } catch {
      // Safe fallback to cached season state below
    }
  }
  return {
    status: await getSeasonUpdateState(),
    source: 'season_cache_fallback',
  };
}

export async function setSeasonUpdateEnabled(
  enabled: boolean,
  updatedBy?: string | null
): Promise<SeasonUpdatePublicStatus> {
  const next: PersistedSeasonState = {
    enabled: Boolean(enabled),
    updatedAt: new Date().toISOString(),
    updatedBy: updatedBy ?? null,
  };

  cachedState = next;
  loadedOnce = true;

  await writeLocalSeasonFile(next);

  if (isMongoAppStateConfigured()) {
    try {
      await mongoUpsertBotConfigDoc(SEASON_DOC_ID, {
        enabled: next.enabled,
        updatedAt: next.updatedAt,
        updatedBy: next.updatedBy,
      });
    } catch {
      // Local file already persisted
    }
  }

  bumpConfigSyncVersion();

  const status: SeasonUpdatePublicStatus = {
    enabled: next.enabled,
    updatedAt: next.updatedAt,
    activeUpdate: ACTIVE_SEASON_UPDATE,
  };
  for (const listener of seasonListeners) {
    try {
      listener(status);
    } catch {
      // Non-fatal listener error
    }
  }
  return status;
}
