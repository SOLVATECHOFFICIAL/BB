import { normalizeOwnerDmJid } from './vivParser.ts';

export type GroupMentionCommandKind = 'tagall' | 'hidetag';

export interface TagAllLogEntry {
  id: string;
  timestamp: string;
  chatJid: string;
  chatLabel: string;
  command?: GroupMentionCommandKind;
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

export interface ParsedGroupMentionCommand {
  kind: GroupMentionCommandKind;
  text: string;
}

const TAG_ALL_RE = /^[.@]tag\s*all(?:\s+([\s\S]*))?$/i;
const HIDE_TAG_RE = /^[.@]hide(?:\s*tag(?:\s*all)?|\s+tag\s*all)?(?:\s+([\s\S]*))?$/i;

export function parseTagAllCommand(rawText: string): ParsedTagAllCommand | null {
  const trimmed = rawText.trim();
  const match = TAG_ALL_RE.exec(trimmed);
  if (!match) return null;
  return {
    matched: true,
    text: (match[1] ?? '').trim(),
  };
}

export function parseHideTagCommand(rawText: string): ParsedTagAllCommand | null {
  const trimmed = rawText.trim();
  const match = HIDE_TAG_RE.exec(trimmed);
  if (!match) return null;
  return {
    matched: true,
    text: (match[1] ?? '').trim(),
  };
}

export function parseGroupMentionCommand(rawText: string): ParsedGroupMentionCommand | null {
  const hide = parseHideTagCommand(rawText);
  if (hide) {
    return { kind: 'hidetag', text: hide.text };
  }
  const tagAll = parseTagAllCommand(rawText);
  if (tagAll) {
    return { kind: 'tagall', text: tagAll.text };
  }
  return null;
}

export const TAG_ALL_EMPTY_TEXT = '\u200E';

export function getTagAllEditText(parsedText: string): string {
  const trimmed = parsedText.trim();
  return trimmed.length > 0 ? trimmed : TAG_ALL_EMPTY_TEXT;
}

export function getHideTagEditText(parsedText: string, quotedText?: string | null): string {
  const trimmed = parsedText.trim();
  if (trimmed.length > 0) return trimmed;
  const quoted = (quotedText ?? '').trim();
  if (quoted.length > 0) return quoted;
  return TAG_ALL_EMPTY_TEXT;
}

export function buildVisibleTagAllText(
  parsedText: string,
  mentions: string[],
  quotedText?: string | null
): string {
  const header = parsedText.trim() || (quotedText ?? '').trim();
  const tags = mentions
    .map((jid) => jid.split('@')[0]?.split(':')[0] || '')
    .filter(Boolean)
    .map((id) => `@${id}`);
  const titleLine = header ? header : `📢 *Tag All (${tags.length})*`;
  if (tags.length === 0) return titleLine;

  const MAX_LEN = 3900;
  let body = `${titleLine}\n\n`;
  let appended = 0;
  for (let i = 0; i < tags.length; i++) {
    const line = `${i + 1}. ${tags[i]}`;
    const piece = appended === 0 ? line : `\n${line}`;
    if (body.length + piece.length > MAX_LEN) {
      const remaining = tags.length - appended;
      if (remaining > 0) {
        body += `\n\n_+${remaining} more mentioned_`;
      }
      break;
    }
    body += piece;
    appended += 1;
  }
  return body;
}

export function shouldEditTagAllInPlace(params: {
  mode: TagAllLogEntry['mode'];
  fromMe: boolean;
  hasText: boolean;
}): boolean {
  // Always keep strictly ONE message in the group: never delete and never send a second message.
  // Edit the owner's .tagall / .hidetag trigger in place.
  return Boolean(params.fromMe);
}

/**
 * Strict owner-only gate for executable bot commands.
 * Never execute any command from another person or another bot — even in the same group
 * or when multiple users link the same platform.
 */
export function isStrictOwnerCommandTrigger(params: {
  fromMe?: boolean | null;
  msgId?: string | null;
  botGeneratedIds?: ReadonlySet<string>[];
  participant?: string | null;
  participantCandidates?: ReadonlyArray<string | null | undefined>;
  ownerJids?: Iterable<string> | null;
}): boolean {
  if (params.fromMe !== true) return false;
  const id = (params.msgId ?? '').trim();
  if (id && params.botGeneratedIds) {
    for (const set of params.botGeneratedIds) {
      if (set.has(id)) return false;
    }
  }

  // Defense-in-depth for group messages: if a sender participant JID is present
  // and matches the same JID namespace (@s.whatsapp.net or @lid) as our known owner
  // identities, verify it actually belongs to the connected account.
  if (params.ownerJids) {
    const rawCandidates = [
      ...(params.participant ? [params.participant] : []),
      ...(params.participantCandidates ?? []),
    ]
      .map((j) => normalizeOwnerDmJid(j ?? undefined))
      .filter((j): j is string => Boolean(j));

    if (rawCandidates.length > 0) {
      const ownerSet = new Set<string>();
      let ownerHasPn = false;
      let ownerHasLid = false;
      for (const rawOwner of params.ownerJids) {
        const normOwner = normalizeOwnerDmJid(rawOwner);
        if (!normOwner) continue;
        ownerSet.add(normOwner);
        if (normOwner.endsWith('@s.whatsapp.net')) ownerHasPn = true;
        if (normOwner.endsWith('@lid')) ownerHasLid = true;
      }

      if (ownerSet.size > 0) {
        if (rawCandidates.some((c) => ownerSet.has(c))) {
          return true;
        }
        const comparableCandidateExists = rawCandidates.some(
          (c) =>
            (c.endsWith('@s.whatsapp.net') && ownerHasPn) ||
            (c.endsWith('@lid') && ownerHasLid)
        );
        if (comparableCandidateExists) {
          return false;
        }
      }
    }
  }

  return true;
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
