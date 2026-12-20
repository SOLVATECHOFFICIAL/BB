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

export function parseStickerCommand(rawText: string): '.sticker' | '.antisticker' | null {
  const trimmed = rawText.trim().toLowerCase();
  if (trimmed === '.sticker') return '.sticker';
  if (trimmed === '.antisticker') return '.antisticker';
  return null;
}

export function canChatCarryStickerSound(chatJid: string): boolean {
  if (!chatJid) return false;
  if (chatJid === 'status@broadcast' || chatJid.endsWith('@broadcast')) return false;
  if (chatJid.endsWith('@newsletter')) return false;
  if (chatJid.endsWith('@bot') || chatJid === '13135550002@s.whatsapp.net') return false;
  return true;
}

export function validateStickerTarget(params: {
  command: '.sticker' | '.antisticker';
  hasQuotedReply: boolean;
  sourceType: 'image' | 'video' | 'sticker' | 'audio' | 'document' | 'other';
}): { ok: true } | { ok: false; error: string } {
  const { command, hasQuotedReply, sourceType } = params;

  if (command === '.sticker') {
    if (!hasQuotedReply) {
      return {
        ok: false,
        error: 'Reply directly to a photo or video with .sticker (cannot send bare or caption-only).',
      };
    }
    if (sourceType === 'sticker') {
      return {
        ok: false,
        error: 'Cannot use .sticker on a sticker. Reply to a photo or video instead.',
      };
    }
    if (sourceType !== 'image' && sourceType !== 'video') {
      return {
        ok: false,
        error: 'Reply directly to a photo or video with .sticker.',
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
      error: 'Reply directly to a sticker with .antisticker.',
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
