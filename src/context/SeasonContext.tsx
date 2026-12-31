import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  ACTIVE_SEASON_UPDATE,
  type SeasonUpdateConfig,
  type SeasonUpdatePublicStatus,
} from '../config/update';
import {
  clearLocalCache,
  readLocalCache,
  writeLocalCache,
  type VersionedLocalEntry,
} from '../utils/localSyncCache';
import { apiUrl } from '../utils/apiUrl';

const LEGACY_SEASON_CACHE_KEY = 'phantom_season_cache_v1';
const SEASON_CACHE_KEY = 'phantom_season_cache_v2';

function isMatchingActiveSeason(candidate: SeasonUpdateConfig | null | undefined): boolean {
  return Boolean(
    candidate &&
      candidate.id === ACTIVE_SEASON_UPDATE.id &&
      candidate.style === ACTIVE_SEASON_UPDATE.style
  );
}

interface SeasonContextValue {
  enabled: boolean;
  updatedAt: string | null;
  activeUpdate: SeasonUpdateConfig;
  loaded: boolean;
  refreshSeason: () => Promise<void>;
  applyServerState: (next: SeasonUpdatePublicStatus) => void;
}

const SeasonContext = createContext<SeasonContextValue>({
  enabled: false,
  updatedAt: null,
  activeUpdate: ACTIVE_SEASON_UPDATE,
  loaded: false,
  refreshSeason: async () => {},
  applyServerState: () => {},
});

export function SeasonProvider({ children }: { children: ReactNode }) {
  const initialCache = readLocalCache<VersionedLocalEntry<SeasonUpdatePublicStatus>>(SEASON_CACHE_KEY);
  const validInitialCache =
    initialCache?.data &&
    typeof initialCache.data.enabled === 'boolean' &&
    isMatchingActiveSeason(initialCache.data.activeUpdate)
      ? initialCache
      : null;

  const [state, setState] = useState<SeasonUpdatePublicStatus>(() => {
    if (validInitialCache) {
      return {
        enabled: Boolean(validInitialCache.data.enabled),
        updatedAt: validInitialCache.data.updatedAt ?? null,
        activeUpdate: validInitialCache.data.activeUpdate,
      };
    }
    return {
      enabled: false,
      updatedAt: null,
      activeUpdate: ACTIVE_SEASON_UPDATE,
    };
  });
  const [loaded, setLoaded] = useState(() => Boolean(validInitialCache));
  const cachedVersionRef = useRef<number>(validInitialCache?.version ?? 0);

  const applyServerState = useCallback((next: SeasonUpdatePublicStatus, configVersion?: number) => {
    const normalized: SeasonUpdatePublicStatus = {
      enabled: Boolean(next.enabled),
      updatedAt: next.updatedAt ?? null,
      activeUpdate: isMatchingActiveSeason(next.activeUpdate)
        ? next.activeUpdate
        : ACTIVE_SEASON_UPDATE,
    };
    setState(normalized);
    setLoaded(true);
    const nextVersion = typeof configVersion === 'number' ? configVersion : cachedVersionRef.current;
    cachedVersionRef.current = nextVersion;
    writeLocalCache<VersionedLocalEntry<SeasonUpdatePublicStatus>>(SEASON_CACHE_KEY, {
      data: normalized,
      version: nextVersion,
      cachedAt: new Date().toISOString(),
    });
  }, []);

  const refreshSeason = useCallback(async (knownConfigVersion?: number) => {
    try {
      const res = await fetch(apiUrl('/api/season/status'), { cache: 'no-store' });
      if (!res.ok) return;
      const data = (await res.json()) as SeasonUpdatePublicStatus;
      if (typeof data?.enabled === 'boolean') {
        applyServerState(data, knownConfigVersion);
      }
    } catch {
      // Keep cached visual state if network is momentarily unavailable
    } finally {
      setLoaded(true);
    }
  }, [applyServerState]);

  // Clear legacy v1 cache (which could pin stale Christmas data across server restarts
  // when in-memory configVersion resets to 1) and always re-validate once on cold load.
  useEffect(() => {
    clearLocalCache(LEGACY_SEASON_CACHE_KEY);
    let cancelled = false;
    const syncOnceOnMount = async () => {
      try {
        const verRes = await fetch(apiUrl('/api/public/sync-version'), { cache: 'no-store' });
        const payload = verRes.ok
          ? ((await verRes.json()) as { configVersion?: number })
          : undefined;
        const remoteVersion = typeof payload?.configVersion === 'number' ? payload.configVersion : 0;
        if (!cancelled) {
          await refreshSeason(remoteVersion > 0 ? remoteVersion : undefined);
        }
      } catch {
        if (!cancelled) {
          await refreshSeason();
        }
      }
    };
    const checkVersionAndSync = async () => {
      if (document.hidden) return;
      try {
        const res = await fetch(apiUrl('/api/public/sync-version'), { cache: 'no-store' });
        if (!res.ok || cancelled) return;
        const payload = (await res.json()) as { configVersion?: number };
        const remoteVersion = typeof payload?.configVersion === 'number' ? payload.configVersion : 0;
        if (remoteVersion > 0 && (remoteVersion !== cachedVersionRef.current || !readLocalCache(SEASON_CACHE_KEY))) {
          await refreshSeason(remoteVersion);
        }
      } catch {
        if (!readLocalCache(SEASON_CACHE_KEY) && !cancelled) {
          await refreshSeason();
        }
      }
    };
    void syncOnceOnMount();
    const id = window.setInterval(() => {
      void checkVersionAndSync();
    }, 20_000);
    const onVisibility = () => {
      if (!document.hidden) void checkVersionAndSync();
    };
    const onSeasonPush = (event: Event) => {
      const detail = (event as CustomEvent<SeasonUpdatePublicStatus>).detail;
      if (detail && typeof detail.enabled === 'boolean') {
        applyServerState(detail);
        setLoaded(true);
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('phantom:season-update', onSeasonPush);
    return () => {
      cancelled = true;
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('phantom:season-update', onSeasonPush);
    };
  }, [refreshSeason, applyServerState]);

  // Reflect active season on <html data-season="..."> for zero-flicker site-wide theme switch
  useEffect(() => {
    const root = document.documentElement;
    if (state.enabled && state.activeUpdate?.id) {
      root.dataset.season = state.activeUpdate.id;
    } else {
      delete root.dataset.season;
    }
    return () => {
      // Keep clean on unmount
    };
  }, [state.enabled, state.activeUpdate?.id]);

  return (
    <SeasonContext.Provider
      value={{
        enabled: state.enabled,
        updatedAt: state.updatedAt,
        activeUpdate: state.activeUpdate,
        loaded,
        refreshSeason,
        applyServerState,
      }}
    >
      {children}
    </SeasonContext.Provider>
  );
}

export function useSeason() {
  return useContext(SeasonContext);
}
