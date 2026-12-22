import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import {
  ACTIVE_SEASON_UPDATE,
  type SeasonUpdateConfig,
  type SeasonUpdatePublicStatus,
} from '../config/update';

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
  const [state, setState] = useState<SeasonUpdatePublicStatus>({
    enabled: false,
    updatedAt: null,
    activeUpdate: ACTIVE_SEASON_UPDATE,
  });
  const [loaded, setLoaded] = useState(false);

  const applyServerState = useCallback((next: SeasonUpdatePublicStatus) => {
    setState({
      enabled: Boolean(next.enabled),
      updatedAt: next.updatedAt ?? null,
      activeUpdate: next.activeUpdate ?? ACTIVE_SEASON_UPDATE,
    });
    setLoaded(true);
  }, []);

  const refreshSeason = useCallback(async () => {
    try {
      const res = await fetch('/api/season/status', { cache: 'no-store' });
      if (!res.ok) return;
      const data = (await res.json()) as SeasonUpdatePublicStatus;
      if (typeof data?.enabled === 'boolean') {
        applyServerState(data);
      }
    } catch {
      // Keep current visual state if network is momentarily unavailable
    } finally {
      setLoaded(true);
    }
  }, [applyServerState]);

  useEffect(() => {
    void refreshSeason();
  }, [refreshSeason]);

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
