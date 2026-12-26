export type SoundEventId =
  | 'connected'
  | 'disconnected'
  | 'success'
  | 'license_expired'
  | 'error'
  | 'notification'
  | 'admin_payment'
  | 'connecting';

export type SoundPresetId = 'classic' | 'chime' | 'pulse' | 'custom';

export interface SoundEventConfig {
  enabled: boolean;
  preset: SoundPresetId;
  customDataUrl?: string | null;
  customName?: string | null;
}

export interface SoundPreferences {
  enabled: boolean;
  volume: number;
  events: Record<SoundEventId, SoundEventConfig>;
}

export interface SoundCatalogItem {
  id: SoundEventId;
  label: string;
  description: string;
  adminOnly?: boolean;
  defaultPreset: Exclude<SoundPresetId, 'custom'>;
}

export const SOUND_STORAGE_KEY = 'phantom_sound_prefs_v1';
export const MAX_CUSTOM_AUDIO_BYTES = 260 * 1024;

export const SOUND_PRESET_LABELS: Record<Exclude<SoundPresetId, 'custom'>, string> = {
  classic: 'Studio',
  chime: 'Soft Chime',
  pulse: 'Sharp Pulse',
};

export const SOUND_CATALOG: readonly SoundCatalogItem[] = [
  {
    id: 'connected',
    label: 'Connected / Online',
    description: 'When WhatsApp links or comes back online',
    defaultPreset: 'classic',
  },
  {
    id: 'disconnected',
    label: 'Disconnected / Bot Stopped',
    description: 'When the line drops, pauses, or logs out',
    defaultPreset: 'classic',
  },
  {
    id: 'success',
    label: 'Success / Redeem',
    description: 'When redeeming a code, payment approved, or time granted',
    defaultPreset: 'classic',
  },
  {
    id: 'license_expired',
    label: 'License Expired / Suspended',
    description: 'When a license ends or an account is suspended',
    defaultPreset: 'classic',
  },
  {
    id: 'error',
    label: 'Error / Rejected',
    description: 'When an action fails or payment is rejected',
    defaultPreset: 'classic',
  },
  {
    id: 'notification',
    label: 'Notification / Broadcast',
    description: 'In-app alerts, announcements, and Free Access updates',
    defaultPreset: 'classic',
  },
  {
    id: 'admin_payment',
    label: 'Admin Payment Alert',
    description: 'When a customer submits a new payment order',
    adminOnly: true,
    defaultPreset: 'classic',
  },
  {
    id: 'connecting',
    label: 'Connecting / Pairing Tick',
    description: 'When pairing code generates or reconnect begins',
    defaultPreset: 'classic',
  },
] as const;

const ALL_SOUND_IDS: readonly SoundEventId[] = SOUND_CATALOG.map((item) => item.id);
const VALID_SOUND_ID_SET = new Set<string>(ALL_SOUND_IDS);

export function createDefaultSoundPreferences(): SoundPreferences {
  const events = {} as Record<SoundEventId, SoundEventConfig>;
  for (const item of SOUND_CATALOG) {
    events[item.id] = {
      enabled: true,
      preset: item.defaultPreset,
      customDataUrl: null,
      customName: null,
    };
  }
  return {
    enabled: true,
    volume: 0.78,
    events,
  };
}

export function isValidSoundEventId(raw: unknown): raw is SoundEventId {
  return typeof raw === 'string' && VALID_SOUND_ID_SET.has(raw);
}

export function sanitizeSoundPreferences(raw: unknown): SoundPreferences {
  const defaults = createDefaultSoundPreferences();
  if (!raw || typeof raw !== 'object') return defaults;
  const src = raw as Partial<SoundPreferences>;
  const volume =
    typeof src.volume === 'number' && Number.isFinite(src.volume)
      ? Math.max(0, Math.min(1, src.volume))
      : defaults.volume;
  const events = { ...defaults.events };
  if (src.events && typeof src.events === 'object') {
    for (const id of ALL_SOUND_IDS) {
      const candidate = (src.events as Record<string, Partial<SoundEventConfig>>)[id];
      if (!candidate || typeof candidate !== 'object') continue;
      const preset: SoundPresetId =
        candidate.preset === 'classic' ||
        candidate.preset === 'chime' ||
        candidate.preset === 'pulse' ||
        candidate.preset === 'custom'
          ? candidate.preset
          : defaults.events[id].preset;
      const customDataUrl =
        typeof candidate.customDataUrl === 'string' &&
        candidate.customDataUrl.startsWith('data:audio/')
          ? candidate.customDataUrl
          : null;
      const customName =
        typeof candidate.customName === 'string' && candidate.customName.trim()
          ? candidate.customName.trim().slice(0, 64)
          : null;
      events[id] = {
        enabled: candidate.enabled !== false,
        preset: preset === 'custom' && !customDataUrl ? defaults.events[id].preset : preset,
        customDataUrl,
        customName,
      };
    }
  }
  return {
    enabled: src.enabled !== false,
    volume,
    events,
  };
}

/**
 * Maps server notification / push types to the matching PHANTOM sound event.
 */
export function resolveSoundForNotificationType(
  rawType?: string | null,
  rawSeverity?: string | null
): SoundEventId {
  const t = String(rawType || '').trim().toLowerCase();
  if (!t) {
    return rawSeverity === 'important' ? 'license_expired' : 'notification';
  }
  if (
    t.includes('disconnected') ||
    t.includes('logged_out') ||
    t.includes('revoked') ||
    t.includes('paused')
  ) {
    return 'disconnected';
  }
  if (t.includes('connected') || t.includes('paired') || t.includes('reconnected')) {
    return 'connected';
  }
  if (
    t.includes('expired') ||
    t.includes('expiring') ||
    t.includes('suspend') ||
    t.includes('no_license')
  ) {
    return 'license_expired';
  }
  if (
    t.includes('payment_submitted') ||
    t.includes('payment_order_new') ||
    t.includes('new_payment') ||
    t.includes('admin_payment') ||
    t === 'affiliate_application' ||
    t === 'affiliate_withdrawal_requested' ||
    t === 'affiliate_commission_review'
  ) {
    return 'admin_payment';
  }
  if (
    t.includes('payment_rejected') ||
    t.includes('rejected') ||
    t.includes('failed') ||
    t.includes('error')
  ) {
    return 'error';
  }
  if (
    t.includes('approved') ||
    t.includes('extended') ||
    t.includes('redeem') ||
    t.includes('granted') ||
    t.includes('reinstated') ||
    t.includes('verified') ||
    t.includes('success') ||
    t.includes('free_access_on') ||
    t === 'affiliate_withdrawal_paid' ||
    t === 'affiliate_commission_credited'
  ) {
    return 'success';
  }
  if (t.includes('connecting') || t.includes('pairing')) {
    return 'connecting';
  }
  return 'notification';
}

/**
 * Returns an Android vibration pattern tailored to the notification type.
 */
export function getVibrationPatternForPush(
  rawType?: string | null,
  rawSeverity?: string | null
): number[] {
  const soundId = resolveSoundForNotificationType(rawType, rawSeverity);
  switch (soundId) {
    case 'license_expired':
      return [220, 90, 220, 90, 280];
    case 'disconnected':
      return [260, 100, 260];
    case 'error':
      return [180, 70, 180];
    case 'admin_payment':
      return [120, 60, 120, 60, 180];
    case 'connected':
    case 'success':
      return [90, 60, 140];
    default:
      return rawSeverity === 'important' ? [160, 80, 160] : [100];
  }
}

/**
 * Appends `phantom_sound=<eventId>` cleanly to a push notification link URL so opening
 * the notification lands on the right page AND plays the matching custom sound.
 */
export function appendPushSoundParam(
  rawUrl: string,
  eventId: SoundEventId
): string {
  const clean = (rawUrl || '/').trim() || '/';
  try {
    const isRelative = !/^https?:\/\//i.test(clean);
    const base = isRelative ? 'https://phantom.local' : undefined;
    const url = new URL(clean, base);
    if (!url.searchParams.has('phantom_sound')) {
      url.searchParams.set('phantom_sound', eventId);
    }
    return isRelative ? `${url.pathname}${url.search}${url.hash}` : url.toString();
  } catch {
    const sep = clean.includes('?') ? '&' : '?';
    return clean.includes('phantom_sound=')
      ? clean
      : `${clean}${sep}phantom_sound=${encodeURIComponent(eventId)}`;
  }
}

type PrefsListener = (prefs: SoundPreferences) => void;

const prefsListeners = new Set<PrefsListener>();
let memoryPrefs: SoundPreferences | null = null;
let sharedAudioCtx: AudioContext | null = null;
let autoUnlockInstalled = false;
const customAudioBufferCache = new Map<string, AudioBuffer>();
const lastPlayAtById = new Map<string, number>();

export function loadSoundPrefs(): SoundPreferences {
  if (memoryPrefs) return memoryPrefs;
  if (typeof window === 'undefined') {
    memoryPrefs = createDefaultSoundPreferences();
    return memoryPrefs;
  }
  try {
    const raw = window.localStorage.getItem(SOUND_STORAGE_KEY);
    memoryPrefs = raw
      ? sanitizeSoundPreferences(JSON.parse(raw))
      : createDefaultSoundPreferences();
  } catch {
    memoryPrefs = createDefaultSoundPreferences();
  }
  return memoryPrefs;
}

export function saveSoundPrefs(next: SoundPreferences): SoundPreferences {
  const clean = sanitizeSoundPreferences(next);
  memoryPrefs = clean;
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(SOUND_STORAGE_KEY, JSON.stringify(clean));
    } catch {
      // If storage is full (e.g. large custom audio), keep active in memory
    }
  }
  for (const listener of prefsListeners) {
    try {
      listener(clean);
    } catch {
      // Non-fatal
    }
  }
  return clean;
}

export function resetSoundPrefs(): SoundPreferences {
  customAudioBufferCache.clear();
  return saveSoundPrefs(createDefaultSoundPreferences());
}

export function subscribeSoundPrefs(listener: PrefsListener): () => void {
  prefsListeners.add(listener);
  return () => {
    prefsListeners.delete(listener);
  };
}

function getOrCreateAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  if (sharedAudioCtx && sharedAudioCtx.state !== 'closed') {
    return sharedAudioCtx;
  }
  const Ctor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  try {
    sharedAudioCtx = new Ctor();
    return sharedAudioCtx;
  } catch {
    return null;
  }
}

export function unlockSoundEngine(): void {
  const ctx = getOrCreateAudioContext();
  if (!ctx) return;
  if (ctx.state === 'suspended') {
    void ctx.resume().catch(() => undefined);
  }
}

export function installSoundAutoUnlock(): void {
  if (typeof window === 'undefined' || autoUnlockInstalled) return;
  autoUnlockInstalled = true;
  const handler = () => {
    unlockSoundEngine();
  };
  window.addEventListener('pointerdown', handler, { passive: true });
  window.addEventListener('touchstart', handler, { passive: true });
  window.addEventListener('keydown', handler, { passive: true });
}

interface ToneStep {
  freq: number;
  endFreq?: number;
  startSec: number;
  durSec: number;
  type?: OscillatorType;
  gain?: number;
}

function getToneSteps(
  id: SoundEventId,
  preset: Exclude<SoundPresetId, 'custom'>
): ToneStep[] {
  switch (id) {
    case 'connected':
      if (preset === 'chime') {
        return [
          { freq: 587.33, startSec: 0, durSec: 0.14, type: 'sine', gain: 0.24 },
          { freq: 880, startSec: 0.09, durSec: 0.24, type: 'sine', gain: 0.28 },
        ];
      }
      if (preset === 'pulse') {
        return [
          { freq: 659.25, startSec: 0, durSec: 0.07, type: 'triangle', gain: 0.24 },
          { freq: 987.77, startSec: 0.08, durSec: 0.14, type: 'triangle', gain: 0.28 },
        ];
      }
      return [
        { freq: 523.25, startSec: 0, durSec: 0.12, type: 'triangle', gain: 0.24 },
        { freq: 659.25, startSec: 0.085, durSec: 0.12, type: 'sine', gain: 0.22 },
        { freq: 783.99, startSec: 0.17, durSec: 0.22, type: 'sine', gain: 0.28 },
      ];

    case 'disconnected':
      if (preset === 'chime') {
        return [
          { freq: 523.25, endFreq: 392, startSec: 0, durSec: 0.2, type: 'sine', gain: 0.24 },
          { freq: 349.23, endFreq: 246.94, startSec: 0.14, durSec: 0.28, type: 'sine', gain: 0.26 },
        ];
      }
      if (preset === 'pulse') {
        return [
          { freq: 330, startSec: 0, durSec: 0.1, type: 'sawtooth', gain: 0.13 },
          { freq: 220, startSec: 0.12, durSec: 0.18, type: 'triangle', gain: 0.22 },
        ];
      }
      return [
        { freq: 440, endFreq: 329.63, startSec: 0, durSec: 0.18, type: 'triangle', gain: 0.24 },
        { freq: 311.13, endFreq: 196, startSec: 0.15, durSec: 0.3, type: 'sine', gain: 0.26 },
      ];

    case 'success':
      if (preset === 'chime') {
        return [
          { freq: 659.25, startSec: 0, durSec: 0.15, type: 'sine', gain: 0.22 },
          { freq: 783.99, startSec: 0.07, durSec: 0.16, type: 'sine', gain: 0.22 },
          { freq: 1046.5, startSec: 0.14, durSec: 0.3, type: 'sine', gain: 0.26 },
        ];
      }
      if (preset === 'pulse') {
        return [
          { freq: 740, startSec: 0, durSec: 0.08, type: 'triangle', gain: 0.22 },
          { freq: 987.77, startSec: 0.07, durSec: 0.08, type: 'triangle', gain: 0.24 },
          { freq: 1318.5, startSec: 0.14, durSec: 0.2, type: 'triangle', gain: 0.26 },
        ];
      }
      return [
        { freq: 523.25, startSec: 0, durSec: 0.11, type: 'triangle', gain: 0.22 },
        { freq: 659.25, startSec: 0.07, durSec: 0.13, type: 'triangle', gain: 0.24 },
        { freq: 783.99, startSec: 0.14, durSec: 0.16, type: 'sine', gain: 0.24 },
        { freq: 1046.5, startSec: 0.21, durSec: 0.28, type: 'sine', gain: 0.28 },
      ];

    case 'license_expired':
      if (preset === 'chime') {
        return [
          { freq: 587.33, startSec: 0, durSec: 0.14, type: 'triangle', gain: 0.24 },
          { freq: 440, startSec: 0.16, durSec: 0.16, type: 'triangle', gain: 0.24 },
          { freq: 349.23, endFreq: 261.63, startSec: 0.34, durSec: 0.26, type: 'sine', gain: 0.28 },
        ];
      }
      if (preset === 'pulse') {
        return [
          { freq: 520, startSec: 0, durSec: 0.09, type: 'square', gain: 0.11 },
          { freq: 520, startSec: 0.14, durSec: 0.09, type: 'square', gain: 0.11 },
          { freq: 340, startSec: 0.28, durSec: 0.2, type: 'sawtooth', gain: 0.12 },
        ];
      }
      return [
        { freq: 493.88, startSec: 0, durSec: 0.12, type: 'triangle', gain: 0.25 },
        { freq: 392, startSec: 0.16, durSec: 0.12, type: 'triangle', gain: 0.25 },
        { freq: 293.66, endFreq: 220, startSec: 0.32, durSec: 0.28, type: 'triangle', gain: 0.28 },
      ];

    case 'error':
      if (preset === 'chime') {
        return [
          { freq: 330, endFreq: 261.63, startSec: 0, durSec: 0.18, type: 'sine', gain: 0.24 },
        ];
      }
      if (preset === 'pulse') {
        return [
          { freq: 260, startSec: 0, durSec: 0.08, type: 'sawtooth', gain: 0.12 },
          { freq: 196, startSec: 0.1, durSec: 0.14, type: 'sawtooth', gain: 0.12 },
        ];
      }
      return [
        { freq: 293.66, endFreq: 220, startSec: 0, durSec: 0.13, type: 'triangle', gain: 0.24 },
        { freq: 220, endFreq: 164.81, startSec: 0.12, durSec: 0.18, type: 'triangle', gain: 0.24 },
      ];

    case 'admin_payment':
      if (preset === 'chime') {
        return [
          { freq: 987.77, startSec: 0, durSec: 0.12, type: 'sine', gain: 0.22 },
          { freq: 1318.51, startSec: 0.09, durSec: 0.28, type: 'sine', gain: 0.28 },
        ];
      }
      if (preset === 'pulse') {
        return [
          { freq: 880, startSec: 0, durSec: 0.07, type: 'triangle', gain: 0.24 },
          { freq: 1174.66, startSec: 0.08, durSec: 0.07, type: 'triangle', gain: 0.24 },
          { freq: 1567.98, startSec: 0.16, durSec: 0.18, type: 'sine', gain: 0.26 },
        ];
      }
      return [
        { freq: 783.99, startSec: 0, durSec: 0.1, type: 'sine', gain: 0.22 },
        { freq: 1046.5, startSec: 0.08, durSec: 0.12, type: 'sine', gain: 0.25 },
        { freq: 1318.51, startSec: 0.16, durSec: 0.26, type: 'sine', gain: 0.28 },
      ];

    case 'connecting':
      if (preset === 'chime') {
        return [
          { freq: 440, endFreq: 554.37, startSec: 0, durSec: 0.12, type: 'sine', gain: 0.16 },
        ];
      }
      if (preset === 'pulse') {
        return [
          { freq: 523.25, startSec: 0, durSec: 0.055, type: 'triangle', gain: 0.16 },
        ];
      }
      return [
        { freq: 392, endFreq: 523.25, startSec: 0, durSec: 0.11, type: 'sine', gain: 0.16 },
      ];

    case 'notification':
    default:
      if (preset === 'chime') {
        return [
          { freq: 880, startSec: 0, durSec: 0.16, type: 'sine', gain: 0.2 },
        ];
      }
      if (preset === 'pulse') {
        return [
          { freq: 740, startSec: 0, durSec: 0.06, type: 'triangle', gain: 0.18 },
          { freq: 987.77, startSec: 0.075, durSec: 0.09, type: 'triangle', gain: 0.2 },
        ];
      }
      return [
        { freq: 698.46, startSec: 0, durSec: 0.09, type: 'sine', gain: 0.2 },
        { freq: 932.33, startSec: 0.075, durSec: 0.18, type: 'sine', gain: 0.22 },
      ];
  }
}

async function decodeCustomAudio(
  ctx: AudioContext,
  dataUrl: string
): Promise<AudioBuffer | null> {
  const cached = customAudioBufferCache.get(dataUrl);
  if (cached) return cached;
  try {
    const res = await fetch(dataUrl);
    const ab = await res.arrayBuffer();
    const decoded = await ctx.decodeAudioData(ab);
    if (customAudioBufferCache.size > 16) {
      const oldest = customAudioBufferCache.keys().next().value;
      if (oldest) customAudioBufferCache.delete(oldest);
    }
    customAudioBufferCache.set(dataUrl, decoded);
    return decoded;
  } catch {
    return null;
  }
}

function playSynthesizedTone(
  ctx: AudioContext,
  id: SoundEventId,
  preset: Exclude<SoundPresetId, 'custom'>,
  volume: number
): void {
  const steps = getToneSteps(id, preset);
  const now = ctx.currentTime + 0.005;
  for (const step of steps) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = step.type ?? 'sine';
    const start = now + step.startSec;
    const end = start + step.durSec;
    osc.frequency.setValueAtTime(step.freq, start);
    if (step.endFreq) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(40, step.endFreq), end);
    }
    const peak = Math.max(0.0001, (step.gain ?? 0.22) * volume);
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.linearRampToValueAtTime(peak, start + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, end);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(start);
    osc.stop(end + 0.02);
  }
}

function executePlay(
  id: SoundEventId,
  options?: { force?: boolean; presetOverride?: SoundPresetId; dedupeKey?: string }
): void {
  if (typeof window === 'undefined') return;
  const prefs = loadSoundPrefs();
  if (!options?.force && !prefs.enabled) return;
  const cfg = prefs.events[id];
  if (!options?.force && !cfg.enabled) return;
  const volume = Math.max(0, Math.min(1, prefs.volume));
  if (volume <= 0.001 && !options?.force) return;

  // Dedupe ONLY identical back-to-back duplicate frames inside 70ms (never blocks real actions)
  if (!options?.force) {
    const dedupe = options?.dedupeKey || id;
    const nowMs = Date.now();
    const prev = lastPlayAtById.get(dedupe) ?? 0;
    if (nowMs - prev < 70) return;
    lastPlayAtById.set(dedupe, nowMs);
  }

  const ctx = getOrCreateAudioContext();
  if (!ctx) return;
  if (ctx.state === 'suspended') {
    void ctx.resume().catch(() => undefined);
  }

  const preset = options?.presetOverride ?? cfg.preset;
  const safeVolume = options?.force && volume <= 0.001 ? 0.65 : volume;

  if (preset === 'custom' && cfg.customDataUrl) {
    void decodeCustomAudio(ctx, cfg.customDataUrl).then((buffer) => {
      if (buffer) {
        const src = ctx.createBufferSource();
        const gain = ctx.createGain();
        src.buffer = buffer;
        gain.gain.setValueAtTime(safeVolume, ctx.currentTime);
        src.connect(gain);
        gain.connect(ctx.destination);
        src.start(0);
      } else {
        playSynthesizedTone(ctx, id, 'classic', safeVolume);
      }
    });
    return;
  }

  playSynthesizedTone(
    ctx,
    id,
    preset === 'custom' ? 'classic' : preset,
    safeVolume
  );
}

/**
 * Plays a PHANTOM event sound immediately on the user's own device.
 * Zero server cost, zero cross-user blocking.
 */
export function playSound(
  id: SoundEventId,
  options?: { dedupeKey?: string }
): void {
  executePlay(id, { dedupeKey: options?.dedupeKey });
}

/**
 * Previews a sound immediately inside Settings (works even while master is muted).
 */
export function previewSound(
  id: SoundEventId,
  presetOverride?: SoundPresetId
): void {
  unlockSoundEngine();
  executePlay(id, { force: true, presetOverride });
}

export function clearCustomSoundCache(dataUrl?: string | null): void {
  if (dataUrl) {
    customAudioBufferCache.delete(dataUrl);
  } else {
    customAudioBufferCache.clear();
  }
}
