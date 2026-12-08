import { useCallback, useEffect, useState } from 'react';
import { Pause, Play } from 'lucide-react';
import { MatrixRainCanvas } from './components/MatrixRainCanvas';
import {
  WhatsAppBotView,
  type WhatsAppStateSnapshot,
} from './components/WhatsAppBotView';
import {
  DEFAULT_MATRIX_CONFIG,
  type MatrixConfig,
  clampMatrixConfig,
} from './utils/matrixEngine';

const STORAGE_CONFIG_KEY = 'cipherbot_matrix_config_v1';

const INITIAL_WHATSAPP_STATE: WhatsAppStateSnapshot = {
  status: 'disconnected',
  socketLive: false,
  qrDataUrl: null,
  pairingCode: null,
  connectedUser: null,
  hasSavedSession: false,
  removedFromPhone: false,
  lastConnectedAt: null,
  deviceProfile: 'android',
  browserProfile: 'Android · CipherBot',
  storedMessageCount: 0,
  vaultCount: 0,
  lastError: null,
  vivLogs: [],
};

function loadSavedConfig(): MatrixConfig {
  try {
    const raw = localStorage.getItem(STORAGE_CONFIG_KEY);
    if (!raw) return DEFAULT_MATRIX_CONFIG;
    return clampMatrixConfig(JSON.parse(raw) as Partial<MatrixConfig>);
  } catch {
    return DEFAULT_MATRIX_CONFIG;
  }
}

function getHeaderStatusSummary(
  state: WhatsAppStateSnapshot,
  serverOnline: boolean
): { label: string; colorClass: string } {
  if (!serverOnline) {
    return {
      label: 'Server Offline · Waking...',
      colorClass: 'text-amber-300',
    };
  }
  if (state.status === 'connected' && state.socketLive) {
    return {
      label: state.connectedUser
        ? `Connected · ${state.connectedUser.name}`
        : 'Connected · Live',
      colorClass: 'text-emerald-400',
    };
  }
  if (state.status === 'connecting') {
    return { label: 'Connecting to WhatsApp...', colorClass: 'text-amber-300' };
  }
  if (state.status === 'pairing') {
    return { label: 'Waiting for Pairing Code', colorClass: 'text-amber-300' };
  }
  if (state.status === 'qr') {
    return { label: 'Scan QR Code to Pair', colorClass: 'text-amber-300' };
  }
  if (state.removedFromPhone) {
    return { label: 'Removed from Phone · Re-Pair', colorClass: 'text-rose-300' };
  }
  if (state.hasSavedSession) {
    return { label: 'Disconnected · Tap Reconnect', colorClass: 'text-amber-300' };
  }
  return { label: 'Not Paired', colorClass: 'text-emerald-200/75' };
}

export default function App() {
  const [matrixConfig, setMatrixConfig] = useState<MatrixConfig>(loadSavedConfig);
  const [whatsappState, setWhatsappState] =
    useState<WhatsAppStateSnapshot>(INITIAL_WHATSAPP_STATE);
  const [serverOnline, setServerOnline] = useState<boolean>(true);
  const [whatsappBusy, setWhatsappBusy] = useState(false);
  const [whatsappActionError, setWhatsappActionError] = useState<string | null>(null);
  const [refreshNonce, setRefreshNonce] = useState(0);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_CONFIG_KEY, JSON.stringify(matrixConfig));
    } catch {
      // Ignore storage quota issues
    }
  }, [matrixConfig]);

  // Real-time Baileys state sync via WebSocket + REST status verification + wake heartbeat
  useEffect(() => {
    let closed = false;
    let reconnectTimeout: number | null = null;
    let pingInterval: number | null = null;
    let socket: WebSocket | null = null;

    const refreshStatus = async () => {
      try {
        const res = await fetch('/api/whatsapp/status', { cache: 'no-store' });
        if (!res.ok) {
          if (!closed) setServerOnline(false);
          return;
        }
        const data = (await res.json()) as WhatsAppStateSnapshot;
        if (!closed && data) {
          setServerOnline(true);
          setWhatsappState(data);
        }
      } catch {
        if (!closed) setServerOnline(false);
      }
    };

    void refreshStatus();

    const clearPingInterval = () => {
      if (pingInterval !== null) {
        window.clearInterval(pingInterval);
        pingInterval = null;
      }
    };

    const connectWs = () => {
      if (closed) return;
      if (
        socket &&
        (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)
      ) {
        return;
      }
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      socket = new WebSocket(`${protocol}//${window.location.host}/ws/whatsapp`);
      socket.onopen = () => {
        if (!closed) setServerOnline(true);
        clearPingInterval();
        pingInterval = window.setInterval(() => {
          if (socket?.readyState === WebSocket.OPEN) {
            socket.send(JSON.stringify({ type: 'ping' }));
          }
        }, 15000);
      };
      socket.onmessage = (event) => {
        if (!closed) setServerOnline(true);
        try {
          const parsed = JSON.parse(event.data as string) as {
            type?: string;
            payload?: WhatsAppStateSnapshot;
          };
          if (parsed.type === 'state' && parsed.payload) {
            setWhatsappState(parsed.payload);
          }
        } catch {
          // Ignore malformed WS message
        }
      };
      socket.onerror = () => {
        if (!closed) setServerOnline(false);
      };
      socket.onclose = () => {
        clearPingInterval();
        if (!closed) {
          setServerOnline(false);
          reconnectTimeout = window.setTimeout(connectWs, 2000);
        }
      };
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible' && !closed) {
        void refreshStatus();
        if (
          !socket ||
          socket.readyState === WebSocket.CLOSED ||
          socket.readyState === WebSocket.CLOSING
        ) {
          connectWs();
        }
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    connectWs();

    return () => {
      closed = true;
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      clearPingInterval();
      if (reconnectTimeout !== null) window.clearTimeout(reconnectTimeout);
      socket?.close();
    };
  }, [refreshNonce]);

  const handleRefreshStatus = useCallback(async () => {
    setWhatsappBusy(true);
    setWhatsappActionError(null);
    try {
      const res = await fetch('/api/whatsapp/status', { cache: 'no-store' });
      if (!res.ok) {
        setServerOnline(false);
        setWhatsappActionError('Bot server is still waking up. Try again in a moment.');
      } else {
        const data = (await res.json()) as WhatsAppStateSnapshot;
        setServerOnline(true);
        setWhatsappState(data);
        setRefreshNonce((n) => n + 1);
      }
    } catch {
      setServerOnline(false);
      setWhatsappActionError('Unable to reach bot server. Retrying connection...');
    } finally {
      setWhatsappBusy(false);
    }
  }, []);

  const handleConnectQr = useCallback(async (deviceProfile: 'android' | 'ubuntu') => {
    setWhatsappBusy(true);
    setWhatsappActionError(null);
    try {
      const res = await fetch('/api/whatsapp/connect/qr', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ deviceProfile }),
      });
      const data = await res.json();
      if (!res.ok) {
        setWhatsappActionError(data.error || 'Failed to generate WhatsApp QR code.');
      } else {
        setServerOnline(true);
        setWhatsappState(data as WhatsAppStateSnapshot);
      }
    } catch {
      setServerOnline(false);
      setWhatsappActionError('Network error while contacting WhatsApp bot server.');
    } finally {
      setWhatsappBusy(false);
    }
  }, []);

  const handleConnectPairing = useCallback(
    async (phone: string, deviceProfile: 'android' | 'ubuntu') => {
      setWhatsappBusy(true);
      setWhatsappActionError(null);
      try {
        const res = await fetch('/api/whatsapp/connect/pairing', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ phone, deviceProfile }),
        });
        const data = await res.json();
        if (!res.ok) {
          setWhatsappActionError(data.error || 'Failed to request pairing code.');
        } else {
          setServerOnline(true);
          setWhatsappState(data as WhatsAppStateSnapshot);
        }
      } catch {
        setServerOnline(false);
        setWhatsappActionError('Network error while requesting pairing code.');
      } finally {
        setWhatsappBusy(false);
      }
    },
    []
  );

  const handleReconnectWhatsApp = useCallback(async () => {
    setWhatsappBusy(true);
    setWhatsappActionError(null);
    try {
      const res = await fetch('/api/whatsapp/reconnect', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) {
        setWhatsappActionError(data.error || 'Failed to reconnect WhatsApp session.');
        // Refresh full snapshot in case session was removed on phone
        const statusRes = await fetch('/api/whatsapp/status', { cache: 'no-store' });
        if (statusRes.ok) {
          setWhatsappState((await statusRes.json()) as WhatsAppStateSnapshot);
        }
      } else {
        setServerOnline(true);
        setWhatsappState(data as WhatsAppStateSnapshot);
      }
    } catch {
      setServerOnline(false);
      setWhatsappActionError('Network error while reconnecting WhatsApp.');
    } finally {
      setWhatsappBusy(false);
    }
  }, []);

  const handleDisconnectWhatsApp = useCallback(async (resetAuth: boolean) => {
    setWhatsappBusy(true);
    setWhatsappActionError(null);
    try {
      const res = await fetch('/api/whatsapp/disconnect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ resetAuth }),
      });
      const data = await res.json();
      if (!res.ok) {
        setWhatsappActionError(data.error || 'Failed to disconnect WhatsApp session.');
      } else {
        setServerOnline(true);
        setWhatsappState(data as WhatsAppStateSnapshot);
      }
    } catch {
      setServerOnline(false);
      setWhatsappActionError('Network error while disconnecting WhatsApp.');
    } finally {
      setWhatsappBusy(false);
    }
  }, []);

  const toggleMatrixPause = useCallback(() => {
    setMatrixConfig((prev) => clampMatrixConfig({ paused: !prev.paused }, prev));
  }, []);

  const headerStatus = getHeaderStatusSummary(whatsappState, serverOnline);

  return (
    <div
      data-testid="app-shell"
      className="relative min-h-screen flex flex-col text-emerald-50"
    >
      {/* Live Matrix Falling Code Background */}
      <MatrixRainCanvas config={matrixConfig} />

      {/* Three-Zone Top Navigation Bar */}
      <header className="sticky top-0 z-20 bg-[#040905]/85 backdrop-blur-md border-b border-emerald-500/20">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4">
          {/* Zone 1: Brand Identity */}
          <div className="flex items-baseline gap-2.5 shrink-0">
            <span className="text-lg font-bold tracking-tight text-emerald-50">
              CipherBot
            </span>
            <span className="hidden sm:inline text-xs font-mono text-emerald-400/80">
              View-Once Bot
            </span>
          </div>

          {/* Zone 2: Live Connection Readout */}
          <div
            data-testid="header-connection-status"
            className={`text-xs font-mono font-medium truncate ${headerStatus.colorClass}`}
          >
            {headerStatus.label}
          </div>

          {/* Zone 3: Background Rain Toggle */}
          <button
            type="button"
            onClick={toggleMatrixPause}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg bg-[#050b06]/90 hover:bg-emerald-950/70 text-emerald-100 border border-emerald-500/25 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-emerald-400"
          >
            {matrixConfig.paused ? (
              <>
                <Play className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
                Resume Rain
              </>
            ) : (
              <>
                <Pause className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
                Pause Rain
              </>
            )}
          </button>
        </div>
      </header>

      {/* Main View-Once Bot Workspace */}
      <main className="relative z-10 flex-1 w-full max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8 space-y-6">
        {/* Focused Bot Header */}
        <section className="rounded-xl bg-[#050b06]/85 backdrop-blur-md border border-emerald-500/25 px-5 py-4 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="space-y-1 max-w-2xl">
            <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-emerald-50 [text-wrap:balance]">
              WhatsApp View-Once Bot
            </h1>
            <p className="text-xs sm:text-sm text-emerald-200/80 leading-relaxed">
              Reply <span className="font-mono text-emerald-300">open</span>,{' '}
              <span className="font-mono text-emerald-300">.vv</span>, or{' '}
              <span className="font-mono text-emerald-300">.viv</span> to any View-Once voice note, picture, or video — decrypted media goes straight to your DM first, then your trigger message is deleted.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-mono text-emerald-300/85 tabular-nums shrink-0">
            <span>{whatsappState.browserProfile}</span>
            <span aria-hidden="true">·</span>
            <span>{whatsappState.vaultCount} View-Once vaulted</span>
          </div>
        </section>

        <WhatsAppBotView
          state={whatsappState}
          serverOnline={serverOnline}
          busyAction={whatsappBusy}
          actionError={whatsappActionError}
          onConnectQr={handleConnectQr}
          onConnectPairing={handleConnectPairing}
          onReconnect={handleReconnectWhatsApp}
          onDisconnect={handleDisconnectWhatsApp}
          onRefreshStatus={handleRefreshStatus}
        />
      </main>
    </div>
  );
}
