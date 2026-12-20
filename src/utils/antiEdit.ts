import { unwrapContainer } from './vivParser.ts';

export interface AntiEditConfig {
  directChatsEnabled: boolean;
  groups: Record<string, boolean>;
}

export interface AntiEditLogEntry {
  id: string;
  timestamp: string;
  chatJid: string;
  chatLabel: string;
  isGroup: boolean;
  senderName: string;
  senderPhone?: string;
  senderJid: string;
  beforeText: string;
  afterText: string;
  dmStatus: 'sent' | 'failed' | 'skipped';
  dmError?: string;
  status: 'recovered' | 'error';
  error?: string;
}

export interface ExtractedEditEvent {
  targetId: string;
  remoteJid?: string;
  participant?: string;
  newText: string;
  newMessage: Record<string, unknown>;
}

const MESSAGE_EDIT_TYPE = 14;

export function isAntiEditEnabledForChat(
  config: AntiEditConfig,
  chatJid: string
): boolean {
  if (!chatJid) return false;
  if (
    chatJid === 'status@broadcast' ||
    chatJid.endsWith('@broadcast') ||
    chatJid.endsWith('@newsletter')
  ) {
    return false;
  }
  if (chatJid.endsWith('@g.us')) {
    return Boolean(config.groups[chatJid]);
  }
  return Boolean(config.directChatsEnabled);
}

export function extractEditedMessageText(
  message: Record<string, unknown> | null | undefined
): string | null {
  if (!message) return null;
  const inner = unwrapContainer(message);
  if (!inner) return null;
  if (typeof inner.conversation === 'string') return inner.conversation;
  const ext = inner.extendedTextMessage as { text?: string } | undefined;
  if (ext && typeof ext.text === 'string') return ext.text;
  const img = inner.imageMessage as { caption?: string } | undefined;
  if (img && typeof img.caption === 'string') return img.caption;
  const vid = inner.videoMessage as { caption?: string } | undefined;
  if (vid && typeof vid.caption === 'string') return vid.caption;
  const doc = inner.documentMessage as { caption?: string } | undefined;
  if (doc && typeof doc.caption === 'string') return doc.caption;
  return null;
}

export function extractMessageEditEvent(
  rawMessage: Record<string, unknown> | null | undefined
): ExtractedEditEvent | null {
  if (!rawMessage) return null;
  const unwrapped = unwrapContainer(rawMessage) ?? rawMessage;

  let protoMsg = unwrapped.protocolMessage as Record<string, unknown> | undefined;
  if (!protoMsg && unwrapped.editedMessage && typeof unwrapped.editedMessage === 'object') {
    const editedWrap = unwrapped.editedMessage as { message?: Record<string, unknown> };
    const editedInner = editedWrap.message
      ? unwrapContainer(editedWrap.message) ?? editedWrap.message
      : null;
    if (editedInner?.protocolMessage && typeof editedInner.protocolMessage === 'object') {
      protoMsg = editedInner.protocolMessage as Record<string, unknown>;
    }
  }

  if (!protoMsg) return null;
  if (protoMsg.type !== MESSAGE_EDIT_TYPE && protoMsg.type !== 'MESSAGE_EDIT') {
    return null;
  }

  const key = protoMsg.key as
    | { id?: string; remoteJid?: string; participant?: string }
    | undefined;
  const targetId = typeof key?.id === 'string' && key.id ? key.id : null;
  const newMessage =
    protoMsg.editedMessage && typeof protoMsg.editedMessage === 'object'
      ? (protoMsg.editedMessage as Record<string, unknown>)
      : null;
  if (!targetId || !newMessage) return null;

  const newText = extractEditedMessageText(newMessage);
  if (newText === null) return null;

  return {
    targetId,
    ...(typeof key?.remoteJid === 'string' ? { remoteJid: key.remoteJid } : {}),
    ...(typeof key?.participant === 'string' ? { participant: key.participant } : {}),
    newText,
    newMessage,
  };
}

export function buildAntiEditReport(params: {
  senderName: string;
  senderPhone?: string;
  senderUsername?: string;
  isGroup: boolean;
  groupName?: string;
  beforeText: string;
  afterText: string;
  sentAtLabel?: string;
  editedAtLabel: string;
}): string {
  const lines: string[] = ['✏️ *Edited Message Caught*'];

  const senderParts: string[] = [params.senderName];
  if (params.senderUsername && !params.senderName.includes(params.senderUsername)) {
    senderParts.push(`@${params.senderUsername}`);
  }
  if (params.senderPhone && !params.senderName.includes(params.senderPhone)) {
    senderParts.push(params.senderPhone);
  }
  lines.push(`*From:* ${senderParts.join(' · ')}`);
  lines.push(
    params.isGroup
      ? `*Source:* Group — ${params.groupName || 'Unknown Group'}`
      : '*Source:* 1v1 Private Chat'
  );
  if (params.sentAtLabel) {
    lines.push(`*Sent:* ${params.sentAtLabel}`);
  }
  lines.push(`*Edited:* ${params.editedAtLabel}`);
  lines.push('', `*Before:*\n${params.beforeText}`);
  lines.push('', `*After:*\n${params.afterText}`);

  return lines.join('\n');
}
