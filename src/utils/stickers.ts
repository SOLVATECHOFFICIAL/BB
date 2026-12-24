export interface StickerLogEntry {
  id: string;
  timestamp: string;
  command: '.sticker' | '.antisticker';
  chatJid: string;
  chatLabel: string;
  sourceType: 'image' | 'video' | 'sticker' | 'other';
  outputType?: 'sticker' | 'animated-sticker' | 'sound-sticker' | 'image' | 'video';
  triggerDeleted: boolean;
  note?: string;
  status: 'sent' | 'error';
  error?: string;
}

export const MAX_STATIC_STICKER_BYTES = 100 * 1024;
export const MAX_ANIMATED_STICKER_BYTES = 480 * 1024;
export const MAX_STICKER_SOUND_BYTES = 1_000_000;
export const MAX_STICKER_SOUND_SECONDS = 30;
export const MAX_ANIMATED_STICKER_SECONDS = 10;

const STICKER_CMD_RE = /^\.(sticker|antisticker)(?:\s+([\s\S]*))?$/i;

export function parseStickerCommand(rawText: string): '.sticker' | '.antisticker' | null {
  const match = rawText.trim().match(STICKER_CMD_RE);
  if (!match) return null;
  return match[1].toLowerCase() === 'antisticker' ? '.antisticker' : '.sticker';
}

export function extractStickerRemainderText(rawText: string): string {
  const match = rawText.trim().match(STICKER_CMD_RE);
  if (!match) return '';
  return (match[2] || '').trim();
}

export function canChatCarryStickerSound(chatJid: string): boolean {
  if (!chatJid) return false;
  if (chatJid === 'status@broadcast' || chatJid.endsWith('@broadcast')) return false;
  if (chatJid.endsWith('@newsletter')) return false;
  if (chatJid.endsWith('@bot') || chatJid === '13135550002@s.whatsapp.net') return false;
  return true;
}

/**
 * Matches Baileys / WA Web's real Sound Sticker format check:
 * only Ogg Opus (`OggS` + `OpusHead`) and MP4/M4A (`ftyp`) are accepted.
 */
export function isSupportedStickerAudioBuffer(buf: Buffer | Uint8Array | undefined): {
  supported: boolean;
  mimetype?: 'audio/ogg; codecs=opus' | 'audio/mp4';
} {
  if (!buf || buf.byteLength < 12 || buf.byteLength > MAX_STICKER_SOUND_BYTES) {
    return { supported: false };
  }
  const b = Buffer.from(buf);
  if (
    b.toString('latin1', 0, 4) === 'OggS' &&
    b.subarray(0, 512).includes('OpusHead')
  ) {
    return { supported: true, mimetype: 'audio/ogg; codecs=opus' };
  }
  if (b.toString('latin1', 4, 8) === 'ftyp') {
    return { supported: true, mimetype: 'audio/mp4' };
  }
  return { supported: false };
}

export function isAnimatedGifMedia(params: {
  mimetype?: string | null;
  gifPlayback?: boolean;
}): boolean {
  const mime = (params.mimetype || '').trim().toLowerCase();
  return mime === 'image/gif' || Boolean(params.gifPlayback);
}

export function resolveMediaExtFromMime(
  mimetype?: string | null,
  fallback = 'bin'
): string {
  const mime = (mimetype || '').split(';')[0].trim().toLowerCase();
  switch (mime) {
    case 'image/jpeg':
    case 'image/jpg':
      return 'jpg';
    case 'image/png':
      return 'png';
    case 'image/webp':
      return 'webp';
    case 'image/gif':
      return 'gif';
    case 'video/mp4':
      return 'mp4';
    case 'video/webm':
      return 'webm';
    case 'video/quicktime':
      return 'mov';
    case 'video/x-matroska':
      return 'mkv';
    case 'audio/ogg':
      return 'ogg';
    case 'audio/mp4':
    case 'audio/x-m4a':
    case 'audio/aac':
      return 'm4a';
    case 'audio/mpeg':
      return 'mp3';
    default:
      return fallback.replace(/[^a-z0-9]/gi, '').toLowerCase() || 'bin';
  }
}

export function validateStickerTarget(params: {
  command: '.sticker' | '.antisticker';
  hasQuotedReply: boolean;
  sourceType: 'image' | 'video' | 'sticker' | 'audio' | 'document' | 'other';
  allowStickerSource?: boolean;
  documentMediaKind?: 'image' | 'video' | 'gif' | 'unsupported';
}): { ok: true } | { ok: false; error: string } {
  const {
    command,
    hasQuotedReply,
    sourceType,
    allowStickerSource = false,
    documentMediaKind,
  } = params;

  if (command === '.sticker') {
    if (!hasQuotedReply) {
      return {
        ok: false,
        error:
          'Reply directly to a photo, animated GIF, short video, or supported sticker with .sticker.',
      };
    }
    if (sourceType === 'sticker' && !allowStickerSource) {
      return {
        ok: false,
        error: 'Cannot use .sticker on a sticker. Reply to a photo or video instead.',
      };
    }
    if (
      sourceType === 'document' &&
      documentMediaKind &&
      documentMediaKind !== 'unsupported'
    ) {
      return { ok: true };
    }
    if (sourceType === 'audio') {
      return {
        ok: false,
        error:
          'Audio-only messages cannot become stickers on WhatsApp. Reply to a photo, GIF, or short video (with optional audio up to 30s).',
      };
    }
    if (
      sourceType !== 'image' &&
      sourceType !== 'video' &&
      !(sourceType === 'sticker' && allowStickerSource)
    ) {
      return {
        ok: false,
        error:
          'Unsupported media type for .sticker. Reply to a picture (JPG/PNG/WebP), animated GIF, short video (MP4/WebM/MOV), or sticker.',
      };
    }
    return { ok: true };
  }

  // .antisticker
  if (!hasQuotedReply) {
    return {
      ok: false,
      error: 'Reply directly to a sticker with .antisticker.',
    };
  }
  if (sourceType === 'image' || sourceType === 'video') {
    return {
      ok: false,
      error: 'Cannot use .antisticker on a photo or video. Reply to a sticker instead.',
    };
  }
  if (sourceType !== 'sticker') {
    return {
      ok: false,
      error: 'Unsupported media type for .antisticker. Reply directly to a WhatsApp sticker.',
    };
  }
  return { ok: true };
}

export interface StickerOriginalRecord {
  id: string;
  filename: string;
  sourceType: 'image' | 'video';
  mimetype: string;
  sentMsgIds: string[];
  webpSha256: string;
  fileSha256Hex?: string;
  sizeBytes: number;
  createdAt: string;
}

export function normalizeFileSha256Hex(raw: unknown): string | undefined {
  if (!raw) return undefined;
  if (raw instanceof Uint8Array || Buffer.isBuffer(raw)) {
    return Buffer.from(raw).toString('hex').toLowerCase();
  }
  if (typeof raw === 'string' && raw.trim()) {
    const trimmed = raw.trim();
    if (/^[0-9a-fA-F]{64}$/.test(trimmed)) return trimmed.toLowerCase();
    try {
      const buf = Buffer.from(trimmed, 'base64');
      if (buf.byteLength === 32) return buf.toString('hex').toLowerCase();
    } catch {
      return undefined;
    }
  }
  return undefined;
}

export function findStickerOriginal(
  records: StickerOriginalRecord[],
  query: {
    msgId?: string | null;
    webpSha256?: string | null;
    fileSha256Hex?: string | null;
  }
): StickerOriginalRecord | null {
  if (query.msgId) {
    const byId = records.find((r) => r.sentMsgIds.includes(query.msgId as string));
    if (byId) return byId;
  }
  if (query.webpSha256) {
    const norm = query.webpSha256.toLowerCase();
    const byWebp = records.find((r) => r.webpSha256.toLowerCase() === norm);
    if (byWebp) return byWebp;
  }
  if (query.fileSha256Hex) {
    const norm = query.fileSha256Hex.toLowerCase();
    const byFileSha = records.find(
      (r) => r.fileSha256Hex && r.fileSha256Hex.toLowerCase() === norm
    );
    if (byFileSha) return byFileSha;
  }
  return null;
}

export function getStickerFpsFromDelays(delaysCs: number[]): number {
  const valid = delaysCs.filter((d) => Number.isFinite(d) && d > 0);
  if (valid.length === 0) return 12;
  const avgDelayCs = valid.reduce((sum, d) => sum + d, 0) / valid.length;
  const fps = Math.round(100 / avgDelayCs);
  return Math.max(1, Math.min(30, fps));
}
