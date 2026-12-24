export type ScheduledStatusMediaType = 'text' | 'image' | 'video' | 'audio';

export type ScheduledStatusState =
  | 'awaiting_time'
  | 'pending'
  | 'posting'
  | 'posted'
  | 'failed'
  | 'cancelled';

/** Maximum schedule window: 7 days (1 week) */
export const MAX_SCHEDULE_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

/** Edit/Cancel lock threshold: 10 seconds before posting */
export const SCHEDULE_LOCK_MS = 10 * 1000;

/**
 * Stores ONLY lightweight scheduling metadata & a reference to the original
 * WhatsApp message ID. No photos or videos are saved on the website.
 * The date & time are configured exclusively on the website.
 */
export interface ScheduledStatusItem {
  id: string;
  createdAt: string;
  /** null while queued and waiting for the user to set a date/time on the website */
  scheduledFor: string | null;
  chatJid: string;
  quotedMsgId: string;
  mediaType: ScheduledStatusMediaType;
  captionPreview: string;
  /** Optional full text for text-only statuses (zero media binaries stored). */
  fullText?: string | null;
  /** Optional full caption text for image/video statuses (zero media binaries stored). */
  captionText?: string | null;
  /** Optional ARGB background color integer (e.g. 0xFF1B5E20) preserved for text/voice statuses. */
  backgroundArgb?: number | null;
  /** Optional WhatsApp status font enum integer (default 1 = SERIF/modern clean). */
  font?: number | null;
  status: ScheduledStatusState;
  postedAt: string | null;
  error: string | null;
}

export const DEFAULT_STATUS_BACKGROUND_COLOR = '#1B5E20';
export const DEFAULT_STATUS_FONT = 1;

/**
 * Converts a WhatsApp ARGB integer (e.g. 0xFF1B5E20) or hex string into a valid
 * `#AARRGGBB` / `#RRGGBB` string accepted by Baileys status generation.
 */
export function resolveStatusBackgroundColor(raw?: number | string | null): string {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    let unsigned = raw >>> 0;
    // Ensure alpha channel is opaque when a 24-bit RGB or zero-alpha ARGB int is passed
    if ((unsigned & 0xff000000) === 0) {
      unsigned = (0xff000000 | unsigned) >>> 0;
    }
    return `#${unsigned.toString(16).toUpperCase().padStart(8, '0')}`;
  }
  if (typeof raw === 'string' && /^#[0-9a-f]{6,8}$/i.test(raw.trim())) {
    return raw.trim();
  }
  return DEFAULT_STATUS_BACKGROUND_COLOR;
}

export type StatusOwnerAddressing = 'both' | 'lid' | 'pn';

/**
 * Builds a deduplicated, safe `statusJidList` for `status@broadcast`.
 *
 * When `ownerAddressing` is `'lid'` or `'pn'`, ONLY the matching single owner
 * JID is placed at the front (preventing Baileys v7 `extractDeviceJids` from
 * emitting both `ownerPn:0` and `ownerLid:0` and double-encrypting the same
 * Signal session row, which triggers WhatsApp `<ack error="479"/>`).
 */
export function buildStatusJidList(params: {
  ownerJid?: string | null;
  ownerLid?: string | null;
  ownerAddressing?: StatusOwnerAddressing;
  contactJids?: Iterable<string>;
  contactLids?: Iterable<string>;
  lidToPnValues?: Iterable<string>;
  lidToPnEntries?: Iterable<[string, string]>;
  maxRecipients?: number;
}): string[] {
  const maxRecipients = Math.max(1, Math.min(500, params.maxRecipients ?? 500));
  const mode: StatusOwnerAddressing = params.ownerAddressing ?? 'both';
  const out: string[] = [];
  const seen = new Set<string>();
  const seenUsers = new Set<string>();

  const normalizeCandidate = (
    raw: string | null | undefined,
    allowLid: boolean,
    allowPn = true
  ): string | null => {
    if (!raw || typeof raw !== 'string') return null;
    const trimmed = raw.trim();
    if (!trimmed) return null;
    const at = trimmed.indexOf('@');
    if (at <= 0) return null;
    const userPart = trimmed.slice(0, at);
    const serverPart = trimmed.slice(at + 1);
    const colon = userPart.indexOf(':');
    const cleanUser = colon === -1 ? userPart : userPart.slice(0, colon);
    if (!cleanUser || !/^\d{5,20}$/.test(cleanUser)) return null;
    const isPn = serverPart === 's.whatsapp.net';
    const isLid = serverPart === 'lid';
    if (!((allowPn && isPn) || (allowLid && isLid))) return null;
    return `${cleanUser}@${serverPart}`;
  };

  const lidToPnMap = new Map<string, string>();
  const pnToLidMap = new Map<string, string>();
  if (params.lidToPnEntries) {
    for (const [rawLid, rawPn] of params.lidToPnEntries) {
      const lid = normalizeCandidate(rawLid, true, false);
      const pn = normalizeCandidate(rawPn, false, true);
      if (lid && pn) {
        lidToPnMap.set(lid, pn);
        pnToLidMap.set(pn, lid);
      }
    }
  }

  const pushUnique = (
    raw: string | null | undefined,
    allowLid: boolean,
    allowPn = true
  ) => {
    const normalized = normalizeCandidate(raw, allowLid, allowPn);
    if (!normalized) return;
    if (seen.has(normalized) || seenUsers.has(normalized)) return;
    const alias = normalized.endsWith('@lid')
      ? lidToPnMap.get(normalized)
      : pnToLidMap.get(normalized);
    if (alias && seenUsers.has(alias)) return;
    seen.add(normalized);
    seenUsers.add(normalized);
    if (alias) seenUsers.add(alias);
    out.push(normalized);
  };

  // Mark owner aliases as seen so contacts never re-add the owner under another domain
  const ownerPnNorm = normalizeCandidate(params.ownerJid, false, true);
  const ownerLidNorm = normalizeCandidate(params.ownerLid, true, false);
  if (mode === 'lid') {
    if (ownerLidNorm) {
      pushUnique(ownerLidNorm, true, false);
      if (ownerPnNorm) seenUsers.add(ownerPnNorm);
    } else if (ownerPnNorm) {
      pushUnique(ownerPnNorm, false, true);
    }
  } else if (mode === 'pn') {
    if (ownerPnNorm) {
      pushUnique(ownerPnNorm, false, true);
      if (ownerLidNorm) seenUsers.add(ownerLidNorm);
    } else if (ownerLidNorm) {
      pushUnique(ownerLidNorm, true, false);
    }
  } else {
    pushUnique(ownerPnNorm, false, true);
    pushUnique(ownerLidNorm, true, false);
  }

  if (mode === 'lid' && params.contactLids) {
    for (const jid of params.contactLids) {
      if (out.length >= maxRecipients) break;
      pushUnique(jid, true, false);
    }
  }

  if (params.contactJids) {
    for (const jid of params.contactJids) {
      if (out.length >= maxRecipients) break;
      const pn = normalizeCandidate(jid, false, true);
      if (mode === 'lid' && pn) {
        const mappedLid = pnToLidMap.get(pn);
        if (mappedLid) {
          pushUnique(mappedLid, true, false);
          continue;
        }
      }
      pushUnique(jid, false, true);
    }
  }
  if (params.lidToPnValues) {
    for (const jid of params.lidToPnValues) {
      if (out.length >= maxRecipients) break;
      const pn = normalizeCandidate(jid, false, true);
      if (mode === 'lid' && pn) {
        const mappedLid = pnToLidMap.get(pn);
        if (mappedLid) {
          pushUnique(mappedLid, true, false);
          continue;
        }
      }
      pushUnique(jid, false, true);
    }
  }

  return out;
}

const SCHEDULE_ONLY_RE = /^\.?schedule(?:\s+([\s\S]+))?$/i;

/**
 * Recognizes `schedule` / `.schedule` from WhatsApp.
 * Date/time is no longer accepted from WhatsApp — it is set exclusively on the website.
 */
export const MAX_STATUS_MEDIA_SECONDS = 90;
const STATUS_ONLY_RE = /^\.post(?:\s+([\s\S]*))?$/i;

export function parseScheduleCommand(
  rawText: string
): { hasExtraArgs: boolean; remainder: string } | null {
  const trimmed = rawText.trim();
  const match = trimmed.match(SCHEDULE_ONLY_RE);
  if (!match) return null;
  const extra = (match[1] || '').trim();
  return { hasExtraArgs: extra.length > 0, remainder: extra };
}

export function parseInstantStatusCommand(
  rawText: string
): { remainder: string } | null {
  const trimmed = rawText.trim();
  const match = trimmed.match(STATUS_ONLY_RE);
  if (!match) return null;
  return { remainder: (match[1] || '').trim() };
}

export function validateScheduleTimestamp(
  targetMs: number,
  nowMs: number = Date.now()
): { ok: true } | { ok: false; error: string } {
  if (!Number.isFinite(targetMs)) {
    return { ok: false, error: 'Pick a valid date and time.' };
  }
  const diff = targetMs - nowMs;
  if (diff < 1000) {
    return { ok: false, error: 'Scheduled time must be in the future.' };
  }
  if (diff > MAX_SCHEDULE_WINDOW_MS) {
    return { ok: false, error: 'Maximum schedule limit is 7 days (1 week).' };
  }
  return { ok: true };
}

export function isScheduleLocked(
  item: Pick<ScheduledStatusItem, 'status' | 'scheduledFor'>,
  nowMs: number = Date.now()
): boolean {
  if (item.status === 'posting') return true;
  if (item.status !== 'pending' || !item.scheduledFor) return false;
  const targetMs = Date.parse(item.scheduledFor);
  if (!Number.isFinite(targetMs)) return false;
  return targetMs - nowMs <= SCHEDULE_LOCK_MS;
}

export function getRemainingMs(
  targetIso: string | null,
  nowMs: number = Date.now()
): number {
  if (!targetIso) return 0;
  const targetMs = Date.parse(targetIso);
  if (!Number.isFinite(targetMs)) return 0;
  return Math.max(0, targetMs - nowMs);
}

export function formatCountdown(
  targetIso: string | null,
  nowMs: number = Date.now()
): string {
  if (!targetIso) return 'Needs time';
  const targetMs = Date.parse(targetIso);
  if (!Number.isFinite(targetMs)) return '—';
  const diff = Math.max(0, Math.floor((targetMs - nowMs) / 1000));
  if (diff <= 0) return 'Due now';
  const d = Math.floor(diff / 86400);
  const h = Math.floor((diff % 86400) / 3600);
  const m = Math.floor((diff % 3600) / 60);
  const s = diff % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  if (d > 0) return `${d}d ${pad(h)}h ${pad(m)}m ${pad(s)}s`;
  return `${pad(h)}:${pad(m)}:${pad(s)}`;
}
