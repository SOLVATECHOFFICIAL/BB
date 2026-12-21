import { normalizeOwnerDmJid } from './vivParser.ts';

export interface TagAllLogEntry {
  id: string;
  timestamp: string;
  chatJid: string;
  chatLabel: string;
  taggedCount: number;
  triggerDeleted: boolean;
  triggerEdited?: boolean;
  mode: 'text' | 'reply' | 'bare';
  status: 'sent' | 'error';
  preview?: string;
  error?: string;
}

export interface ParsedTagAllCommand {
  matched: true;
  text: string;
}

const TAG_ALL_RE = /^[.@]tag\s*all(?:\s+([\s\S]*))?$/i;

export function parseTagAllCommand(rawText: string): ParsedTagAllCommand | null {
  const trimmed = rawText.trim();
  const match = TAG_ALL_RE.exec(trimmed);
  if (!match) return null;
  return {
    matched: true,
    text: (match[1] ?? '').trim(),
  };
}

export const TAG_ALL_EMPTY_TEXT = '\u200E';

export function getTagAllEditText(parsedText: string): string {
  const trimmed = parsedText.trim();
  return trimmed.length > 0 ? trimmed : TAG_ALL_EMPTY_TEXT;
}

export function shouldEditTagAllInPlace(params: {
  mode: TagAllLogEntry['mode'];
  fromMe: boolean;
  hasText: boolean;
}): boolean {
  // Always keep strictly ONE message in the group: never delete and never send a second message.
  // Edit the owner's .tagall trigger in place into the provided text, or into TAG_ALL_EMPTY_TEXT
  // (no message) when bare .tagall is sent.
  return Boolean(params.fromMe);
}

export function isFromConnectedAccount(params: {
  fromMe?: boolean | null;
  participant?: string | null;
  ownerDmJid: string | null;
  ownerLidJid: string | null;
}): boolean {
  if (params.fromMe) return true;
  const senderNorm = normalizeOwnerDmJid(params.participant ?? undefined);
  if (!senderNorm) return false;
  const ownerDmNorm = normalizeOwnerDmJid(params.ownerDmJid ?? undefined);
  const ownerLidNorm = normalizeOwnerDmJid(params.ownerLidJid ?? undefined);
  return Boolean(
    (ownerDmNorm && senderNorm === ownerDmNorm) ||
      (ownerLidNorm && senderNorm === ownerLidNorm)
  );
}

export function buildTagAllMentions(
  participants: Array<{
    id?: string;
    phoneNumber?: string;
    lid?: string;
  }>,
  ownerDmJid: string | null,
  ownerLidJid: string | null,
  options?: { addressingMode?: 'lid' | 'pn' | string }
): string[] {
  const ownerJids = new Set<string>();
  for (const raw of [ownerDmJid, ownerLidJid]) {
    const normalized = normalizeOwnerDmJid(raw ?? undefined);
    if (normalized) ownerJids.add(normalized);
  }

  const mode = options?.addressingMode;
  const mentions: string[] = [];
  const seen = new Set<string>();

  for (const p of participants) {
    if (!p || typeof p !== 'object') continue;

    const aliases = [p.id, p.phoneNumber, p.lid]
      .map((j) => normalizeOwnerDmJid(j))
      .filter((j): j is string => Boolean(j));

    if (aliases.length === 0) continue;
    if (aliases.some((j) => ownerJids.has(j))) {
      continue;
    }

    const preferredRaw =
      mode === 'pn'
        ? p.phoneNumber || p.id || p.lid
        : mode === 'lid'
          ? p.lid || p.id || p.phoneNumber
          : p.id || p.phoneNumber || p.lid;
    const normalizedId = normalizeOwnerDmJid(preferredRaw ?? undefined);
    if (!normalizedId || seen.has(normalizedId)) continue;

    seen.add(normalizedId);
    mentions.push(normalizedId);
  }

  return mentions;
}
