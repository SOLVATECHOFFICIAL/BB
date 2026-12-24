import { unwrapContainer } from './vivParser.ts';

export interface SendStatusLogEntry {
  id: string;
  timestamp: string;
  targetChatJid: string;
  targetLabel: string;
  contentType: 'text' | 'image' | 'video' | 'audio' | 'sticker' | 'document' | 'other';
  triggerDeleted: boolean;
  status: 'sent' | 'error';
  preview?: string;
  sizeBytes?: number;
  error?: string;
}

const SEND_COMMAND_RE = /^send(?:\s+([\s\S]*))?$/i;

export function parseSendCommand(rawText: string): boolean {
  return SEND_COMMAND_RE.test(rawText.trim());
}

/**
 * Strips the leading `send` keyword and keeps any remaining message text verbatim.
 * - `"send what's up"` -> `"what's up"`
 * - `"send"` -> `""`
 */
export function extractSendRemainderText(rawText: string): string {
  const match = rawText.trim().match(SEND_COMMAND_RE);
  if (!match) return '';
  return (match[1] || '').trim();
}

export function resolveSendTargetJid(params: {
  chatJid: string;
  quotedParticipant?: string | null;
}): string | null {
  const { chatJid, quotedParticipant } = params;
  if (!chatJid) return null;
  if (
    chatJid !== 'status@broadcast' &&
    !chatJid.endsWith('@broadcast') &&
    !chatJid.endsWith('@newsletter')
  ) {
    return chatJid;
  }
  if (
    quotedParticipant &&
    quotedParticipant !== 'status@broadcast' &&
    !quotedParticipant.endsWith('@broadcast') &&
    !quotedParticipant.endsWith('@newsletter')
  ) {
    return quotedParticipant;
  }
  return null;
}

export function extractQuotedRemoteJid(message: unknown): string | null {
  if (!message || typeof message !== 'object') return null;
  const unwrapped = unwrapContainer(message as Record<string, unknown>);
  if (!unwrapped) return null;
  for (const value of Object.values(unwrapped)) {
    if (!value || typeof value !== 'object') continue;
    const ctx = (value as Record<string, unknown>).contextInfo;
    if (!ctx || typeof ctx !== 'object') continue;
    const remoteJid = (ctx as Record<string, unknown>).remoteJid;
    if (typeof remoteJid === 'string' && remoteJid.trim()) {
      return remoteJid.trim();
    }
  }
  return null;
}
