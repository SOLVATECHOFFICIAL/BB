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

export function shouldEditTagAllInPlace(_params: {
  mode: TagAllLogEntry['mode'];
  fromMe: boolean;
  hasText: boolean;
}): boolean {
  // WhatsApp sends MESSAGE_EDIT silently with no mention push notification, sound, or @ badge.
  // Always send a brand-new message with mentionedJid + mentionAll (nonJidMentions: 1) and delete the trigger.
  return false;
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
  ownerLidJid: string | null
): string[] {
  const ownerJids = new Set<string>();
  for (const raw of [ownerDmJid, ownerLidJid]) {
    const normalized = normalizeOwnerDmJid(raw ?? undefined);
    if (normalized) ownerJids.add(normalized);
  }

  const mentions: string[] = [];
  const seen = new Set<string>();

  for (const p of participants) {
    if (!p?.id || typeof p.id !== 'string') continue;
    const normalizedId = normalizeOwnerDmJid(p.id);
    if (!normalizedId) continue;

    const aliases = [p.id, p.phoneNumber, p.lid]
      .map((j) => normalizeOwnerDmJid(j))
      .filter((j): j is string => Boolean(j));

    if (aliases.some((j) => ownerJids.has(j))) {
      continue;
    }

    if (seen.has(normalizedId)) continue;
    seen.add(normalizedId);
    mentions.push(normalizedId);
  }

  return mentions;
}
