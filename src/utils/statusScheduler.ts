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

export type StatusPrivacyMode = 'contacts' | 'blacklist' | 'whitelist';

export interface StatusPrivacySettings {
  mode: StatusPrivacyMode;
  /** Disallowed JIDs when mode === 'blacklist'; allowed JIDs when mode === 'whitelist'. */
  list: string[];
  updatedAt: string | null;
  source: 'default' | 'whatsapp_sync' | 'manual';
}

export const DEFAULT_STATUS_PRIVACY_SETTINGS: StatusPrivacySettings = {
  mode: 'contacts',
  list: [],
  updatedAt: null,
  source: 'default',
};

function normalizeStatusJidEntry(raw: string | null | undefined): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const at = trimmed.indexOf('@');
  if (at <= 0) {
    const digits = trimmed.replace(/\D/g, '');
    return digits.length >= 5 && digits.length <= 20 ? `${digits}@s.whatsapp.net` : null;
  }
  const userPart = trimmed.slice(0, at);
  const serverPart = trimmed.slice(at + 1);
  const cleanUser = userPart.split(':')[0];
  if (!cleanUser || !/^\d{5,20}$/.test(cleanUser)) return null;
  if (serverPart !== 's.whatsapp.net' && serverPart !== 'lid') return null;
  return `${cleanUser}@${serverPart}`;
}

/** Maximum supported status recipients & privacy-list entries (supports 300,000+ contact accounts without app-level truncation). */
export const MAX_STATUS_AUDIENCE = 1_000_000;

export function sanitizeStatusPrivacySettings(
  raw: Partial<StatusPrivacySettings> | null | undefined
): StatusPrivacySettings {
  const modeRaw = String(raw?.mode || 'contacts').toLowerCase();
  const mode: StatusPrivacyMode =
    modeRaw === 'blacklist' ||
    modeRaw === 'contacts_except' ||
    modeRaw === 'contact_blacklist' ||
    modeRaw === 'deny_list'
      ? 'blacklist'
      : modeRaw === 'whitelist' ||
          modeRaw === 'only_share_with' ||
          modeRaw === 'contact_whitelist' ||
          modeRaw === 'allow_list' ||
          modeRaw === 'custom_list'
        ? 'whitelist'
        : 'contacts';
  const list = Array.isArray(raw?.list)
    ? Array.from(
        new Set(
          raw.list
            .map((v) => (typeof v === 'string' ? normalizeStatusJidEntry(v) : null))
            .filter((v): v is string => Boolean(v))
        )
      ).slice(0, MAX_STATUS_AUDIENCE)
    : [];
  const sourceRaw = String(raw?.source || 'default');
  const source: StatusPrivacySettings['source'] =
    sourceRaw === 'whatsapp_sync' || sourceRaw === 'manual' ? sourceRaw : 'default';
  return {
    mode,
    list,
    updatedAt:
      typeof raw?.updatedAt === 'string' && raw.updatedAt.trim() ? raw.updatedAt.trim() : null,
    source,
  };
}

/**
 * Parses Baileys `settings.update` `{ setting: 'statusPrivacy', value }` payloads.
 * Uses WhatsApp's real `proto.SyncActionValue.StatusPrivacyAction.StatusDistributionMode`:
 *   0 = ALLOW_LIST  ('whitelist' — Only share with...)
 *   1 = DENY_LIST   ('blacklist' — My contacts except...)
 *   2 = CONTACTS    ('contacts'  — My contacts)
 *   3 = CLOSE_FRIENDS ('whitelist')
 *   4 = CUSTOM_LIST ('whitelist' using selected `customLists[].userJid`)
 */
export function parseBaileysStatusPrivacyAction(raw: unknown): StatusPrivacySettings | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const modeVal = obj.mode ?? obj.privacyMode ?? obj.type;
  let mode: StatusPrivacyMode | null = null;
  if (typeof modeVal === 'number') {
    if (modeVal === 0) mode = 'whitelist';
    else if (modeVal === 1) mode = 'blacklist';
    else if (modeVal === 2) mode = 'contacts';
    else if (modeVal === 3 || modeVal === 4) mode = 'whitelist';
  } else if (typeof modeVal === 'string') {
    const lower = modeVal.trim().toLowerCase();
    if (lower.includes('deny') || lower.includes('blacklist') || lower.includes('except')) {
      mode = 'blacklist';
    } else if (
      lower.includes('allow') ||
      lower.includes('whitelist') ||
      lower.includes('only') ||
      lower.includes('custom') ||
      lower.includes('close_friend')
    ) {
      mode = 'whitelist';
    } else if (lower.includes('contact')) {
      mode = 'contacts';
    }
  }
  const directList =
    (Array.isArray(obj.userJid) && obj.userJid) ||
    (Array.isArray(obj.userJids) && obj.userJids) ||
    (Array.isArray(obj.defaultDisallowedList) && obj.defaultDisallowedList) ||
    (Array.isArray(obj.list) && obj.list) ||
    (Array.isArray(obj.jids) && obj.jids) ||
    [];
  let customListJids: string[] = [];
  if (Array.isArray(obj.customLists) && (mode === 'whitelist' || modeVal === 4 || modeVal === 'CUSTOM_LIST')) {
    for (const entry of obj.customLists) {
      if (!entry || typeof entry !== 'object') continue;
      const cl = entry as Record<string, unknown>;
      if (cl.isSelected && Array.isArray(cl.userJid)) {
        for (const j of cl.userJid) {
          if (typeof j === 'string') customListJids.push(j);
        }
      }
    }
  }
  const rawList = customListJids.length > 0 ? customListJids : directList;
  if (!mode && rawList.length === 0) return null;
  return sanitizeStatusPrivacySettings({
    mode: mode ?? 'contacts',
    list: rawList.filter((v): v is string => typeof v === 'string'),
    updatedAt: new Date().toISOString(),
    source: 'whatsapp_sync',
  });
}

/**
 * Extracts the latest `SyncActionValue.statusPrivacy` mutation from WhatsApp app-state sync.
 */
export function extractStatusPrivacyFromMutations(
  mutations: Array<{
    operation?: number | string | null;
    syncAction?: {
      value?: {
        statusPrivacy?: unknown;
      } | null;
    } | null;
  }>
): StatusPrivacySettings | null {
  let latest: StatusPrivacySettings | null = null;
  for (const mutation of mutations) {
    const isRemove = mutation?.operation === 1 || mutation?.operation === 'REMOVE';
    if (isRemove) continue;
    const rawPrivacy = mutation?.syncAction?.value?.statusPrivacy;
    if (!rawPrivacy) continue;
    const parsed = parseBaileysStatusPrivacyAction(rawPrivacy);
    if (parsed) {
      latest = parsed;
    }
  }
  return latest;
}

/**
 * Second-pass safety filter that guarantees the final status audience strictly
 * follows the active privacy rule across exact JIDs, digits, and LID<->PN aliases.
 */
export function verifyAndFilterStatusAudienceByPrivacy(params: {
  audience: Iterable<string>;
  ownerJid?: string | null;
  ownerLid?: string | null;
  lidToPnEntries?: Iterable<[string, string]>;
  statusPrivacy?: StatusPrivacySettings | null;
}): string[] {
  const privacy = params.statusPrivacy
    ? sanitizeStatusPrivacySettings(params.statusPrivacy)
    : DEFAULT_STATUS_PRIVACY_SETTINGS;
  const ownerPn = normalizeStatusJidEntry(params.ownerJid);
  const ownerLid = normalizeStatusJidEntry(params.ownerLid);

  const lidToPnMap = new Map<string, string>();
  const pnToLidMap = new Map<string, string>();
  if (params.lidToPnEntries) {
    for (const [rawLid, rawPn] of params.lidToPnEntries) {
      const lid = normalizeStatusJidEntry(rawLid);
      const pn = normalizeStatusJidEntry(rawPn);
      if (lid && pn && lid.endsWith('@lid') && pn.endsWith('@s.whatsapp.net')) {
        lidToPnMap.set(lid, pn);
        pnToLidMap.set(pn, lid);
      }
    }
  }

  const ruleSet = new Set<string>();
  const ruleDigits = new Set<string>();
  for (const entry of privacy.list) {
    const norm = normalizeStatusJidEntry(entry);
    if (!norm) continue;
    ruleSet.add(norm);
    ruleDigits.add(norm.split('@')[0]);
    const alias = norm.endsWith('@lid') ? lidToPnMap.get(norm) : pnToLidMap.get(norm);
    if (alias) {
      ruleSet.add(alias);
      ruleDigits.add(alias.split('@')[0]);
    }
  }

  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of params.audience) {
    const norm = normalizeStatusJidEntry(raw);
    if (!norm || seen.has(norm)) continue;
    const isOwner = Boolean((ownerPn && norm === ownerPn) || (ownerLid && norm === ownerLid));
    if (!isOwner && privacy.mode !== 'contacts') {
      const digits = norm.split('@')[0];
      const alias = norm.endsWith('@lid') ? lidToPnMap.get(norm) : pnToLidMap.get(norm);
      const matchesRule =
        ruleSet.has(norm) ||
        ruleDigits.has(digits) ||
        Boolean(alias && (ruleSet.has(alias) || ruleDigits.has(alias.split('@')[0])));
      if (privacy.mode === 'blacklist' && matchesRule) continue;
      if (privacy.mode === 'whitelist' && !matchesRule) continue;
    }
    seen.add(norm);
    out.push(norm);
  }
  return out;
}

export function formatStatusPrivacySummary(privacy?: StatusPrivacySettings | null): string {
  const clean = privacy ? sanitizeStatusPrivacySettings(privacy) : DEFAULT_STATUS_PRIVACY_SETTINGS;
  if (clean.mode === 'blacklist') {
    return `My contacts except ${clean.list.length}`;
  }
  if (clean.mode === 'whitelist') {
    return `Only share with ${clean.list.length}`;
  }
  return 'My contacts';
}

export function chunkStatusAudience(
  audience: string[],
  ownerJid: string | null | undefined,
  chunkSize = 180
): string[][] {
  const safeChunkSize = Math.max(10, Math.floor(chunkSize));
  const ownerNorm = normalizeStatusJidEntry(ownerJid);
  const others = audience.filter((j) => j !== ownerNorm);
  if (others.length === 0) {
    return ownerNorm ? [[ownerNorm]] : [];
  }
  const chunks: string[][] = [];
  for (let i = 0; i < others.length; i += safeChunkSize) {
    const slice = others.slice(i, i + safeChunkSize);
    chunks.push(ownerNorm ? [ownerNorm, ...slice] : slice);
  }
  return chunks;
}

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
  statusPrivacy?: StatusPrivacySettings | null;
  maxRecipients?: number;
}): string[] {
  const maxRecipients = Math.max(
    1,
    Math.min(MAX_STATUS_AUDIENCE, params.maxRecipients ?? MAX_STATUS_AUDIENCE)
  );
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

  // Build privacy filter sets (resolved through LID<->PN aliases + digits)
  const privacy = params.statusPrivacy
    ? sanitizeStatusPrivacySettings(params.statusPrivacy)
    : DEFAULT_STATUS_PRIVACY_SETTINGS;
  const privacySet = new Set<string>();
  const privacyDigits = new Set<string>();
  for (const rawEntry of privacy.list) {
    const norm = normalizeStatusJidEntry(rawEntry);
    if (!norm) continue;
    privacySet.add(norm);
    privacyDigits.add(norm.split('@')[0]);
    const alias = norm.endsWith('@lid') ? lidToPnMap.get(norm) : pnToLidMap.get(norm);
    if (alias) {
      privacySet.add(alias);
      privacyDigits.add(alias.split('@')[0]);
    }
  }

  const isAllowedByPrivacy = (normalized: string, isOwner: boolean): boolean => {
    if (isOwner) return true;
    const digits = normalized.split('@')[0];
    const alias = normalized.endsWith('@lid')
      ? lidToPnMap.get(normalized)
      : pnToLidMap.get(normalized);
    const inList =
      privacySet.has(normalized) ||
      privacyDigits.has(digits) ||
      Boolean(alias && (privacySet.has(alias) || privacyDigits.has(alias.split('@')[0])));
    if (privacy.mode === 'blacklist') {
      return !inList;
    }
    if (privacy.mode === 'whitelist') {
      return inList;
    }
    return true;
  };

  const pushUnique = (
    raw: string | null | undefined,
    allowLid: boolean,
    allowPn = true,
    isOwner = false
  ) => {
    const normalized = normalizeCandidate(raw, allowLid, allowPn);
    if (!normalized) return;
    if (!isAllowedByPrivacy(normalized, isOwner)) return;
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
      pushUnique(ownerLidNorm, true, false, true);
      if (ownerPnNorm) seenUsers.add(ownerPnNorm);
    } else if (ownerPnNorm) {
      pushUnique(ownerPnNorm, false, true, true);
    }
  } else if (mode === 'pn') {
    if (ownerPnNorm) {
      pushUnique(ownerPnNorm, false, true, true);
      if (ownerLidNorm) seenUsers.add(ownerLidNorm);
    } else if (ownerLidNorm) {
      pushUnique(ownerLidNorm, true, false, true);
    }
  } else {
    pushUnique(ownerPnNorm, false, true, true);
    pushUnique(ownerLidNorm, true, false, true);
  }

  // For whitelist mode, seed explicitly allowed contacts immediately even if not in contactDirectory
  if (privacy.mode === 'whitelist') {
    for (const allowed of privacy.list) {
      if (out.length >= maxRecipients) break;
      if (mode === 'lid') {
        const pn = normalizeCandidate(allowed, false, true);
        const mappedLid = pn ? pnToLidMap.get(pn) : undefined;
        pushUnique(mappedLid || allowed, true, !mappedLid);
      } else {
        const lid = normalizeCandidate(allowed, true, false);
        const mappedPn = lid ? lidToPnMap.get(lid) : undefined;
        pushUnique(mappedPn || allowed, mode !== 'pn', true);
      }
    }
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
/** WhatsApp voice-note and video status maximum duration (90 seconds). */
export const MAX_STATUS_VOICE_SECONDS = 90;

const AUDIO_DOCUMENT_MIMES = new Set([
  'application/ogg',
  'application/x-ogg',
  'application/mp3',
  'application/x-mp3',
  'application/mpeg',
  'application/x-m4a',
  'application/x-wav',
  'application/x-flac',
  'application/x-aac',
  'application/x-aiff',
  'application/x-matroska',
  'application/opus',
]);

const AUDIO_EXT_RE =
  /\.(mp3|m4a|m4b|m4p|aac|wav|ogg|oga|opus|flac|amr|awb|wma|m4r|mpga|mp2|mp1|3gp|3gpp|3g2|3ga|webm|aiff|aif|caf|mka|alac|ac3|eac3|au|spx|wv|ape|tta)$/i;

/**
 * Recognizes ANY audio file sent as a WhatsApp document (`documentMessage`),
 * including MP3s, M4As, FLAC, WMA, AMR, AIFF, CAF, etc., even with `application/octet-stream` or empty mimetype.
 */
export function isAudioDocumentMeta(
  docMeta?: { mimetype?: string | null; fileName?: string | null } | null
): boolean {
  if (!docMeta) return false;
  const rawMime =
    typeof docMeta.mimetype === 'string'
      ? docMeta.mimetype.split(';')[0].trim().toLowerCase()
      : '';
  if (rawMime.startsWith('audio/') || AUDIO_DOCUMENT_MIMES.has(rawMime)) {
    return true;
  }
  const fileName = typeof docMeta.fileName === 'string' ? docMeta.fileName.trim() : '';
  return Boolean(fileName && AUDIO_EXT_RE.test(fileName));
}

/**
 * Infers the best audio file extension for ffmpeg from mimetype and/or filename.
 */
export function inferAudioExtension(
  rawMime?: string | null,
  fileName?: string | null,
  fallback = 'audio'
): string {
  const cleanName = typeof fileName === 'string' ? fileName.trim() : '';
  const nameMatch = cleanName.match(AUDIO_EXT_RE);
  if (nameMatch?.[1]) {
    return nameMatch[1].toLowerCase();
  }
  const mime = typeof rawMime === 'string' ? rawMime.split(';')[0].trim().toLowerCase() : '';
  if (mime === 'audio/mpeg' || mime === 'audio/mp3' || mime === 'application/mp3' || mime === 'application/x-mp3') {
    return 'mp3';
  }
  if (mime === 'audio/mp4' || mime === 'audio/x-m4a' || mime === 'audio/m4a' || mime === 'application/x-m4a') {
    return 'm4a';
  }
  if (mime === 'audio/aac' || mime === 'application/x-aac') return 'aac';
  if (mime === 'audio/wav' || mime === 'audio/x-wav' || mime === 'audio/wave' || mime === 'application/x-wav') {
    return 'wav';
  }
  if (mime === 'audio/flac' || mime === 'application/x-flac') return 'flac';
  if (mime === 'audio/amr' || mime === 'audio/amr-wb') return mime === 'audio/amr-wb' ? 'awb' : 'amr';
  if (mime === 'audio/ogg' || mime === 'audio/opus' || mime === 'application/ogg' || mime === 'application/x-ogg' || mime === 'application/opus') {
    return 'ogg';
  }
  if (mime === 'audio/webm') return 'webm';
  if (mime === 'audio/3gpp' || mime === 'audio/3gpp2') return mime === 'audio/3gpp2' ? '3g2' : '3gp';
  if (mime === 'audio/x-ms-wma' || mime === 'audio/x-ms-asf') return 'wma';
  if (mime === 'audio/aiff' || mime === 'audio/x-aiff' || mime === 'application/x-aiff') return 'aiff';
  if (mime === 'audio/x-caf') return 'caf';
  if (mime === 'audio/x-matroska' || mime === 'application/x-matroska') return 'mka';
  if (mime === 'audio/ac3') return 'ac3';
  if (mime === 'audio/basic') return 'au';
  return fallback;
}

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
