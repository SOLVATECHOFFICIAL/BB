/**
 * Resolves backend API and WebSocket URLs so the frontend can run either on the
 * same origin as the Node server (default) or on a separate static host such as
 * Cloudflare Pages with `VITE_API_BASE_URL` pointing to the Railway backend.
 */
function readConfiguredApiBase(): string {
  const raw = (
    (import.meta as { env?: Record<string, string | undefined> }).env
      ?.VITE_API_BASE_URL || ''
  ).trim();
  if (!raw) return '';
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return '';
    }
    return parsed.origin.replace(/\/+$/, '');
  } catch {
    return raw.replace(/\/+$/, '');
  }
}

const API_BASE_URL = readConfiguredApiBase();

export function getApiBaseUrl(): string {
  return API_BASE_URL;
}

export function apiUrl(path: string): string {
  if (!path) return API_BASE_URL;
  if (/^https?:\/\//i.test(path)) return path;
  const normalized = path.startsWith('/') ? path : `/${path}`;
  return API_BASE_URL ? `${API_BASE_URL}${normalized}` : normalized;
}

export function getWebSocketUrl(path = '/ws/whatsapp'): string {
  const normalized = path.startsWith('/') ? path : `/${path}`;
  if (API_BASE_URL) {
    try {
      const parsed = new URL(API_BASE_URL);
      const wsProtocol = parsed.protocol === 'https:' ? 'wss:' : 'ws:';
      return `${wsProtocol}//${parsed.host}${normalized}`;
    } catch {
      // Fall through to current host
    }
  }
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${window.location.host}${normalized}`;
}
