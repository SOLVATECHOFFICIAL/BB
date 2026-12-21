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

function peelNonEditWrappers(
  message: Record<string, unknown> | null | undefined,
  depth = 0
): Record<string, unknown> | null {
  if (!message || depth > 6) return null;
  const nonEditWrappers = [
    'deviceSentMessage',
    'ephemeralMessage',
    'viewOnceMessage',
    'viewOnceMessageV2',
    'viewOnceMessageV2Extension',
    'documentWithCaptionMessage',
    'associatedChildMessage',
    'groupStatusMessage',
    'groupStatusMessageV2',
    'botInvokeMessage',
  ];
  for (const key of nonEditWrappers) {
    const inner = message[key] as { message?: Record<string, unknown> } | undefined;
    if (inner?.message && typeof inner.message === 'object') {
      return peelNonEditWrappers(inner.message, depth + 1);
    }
  }
  return message;
}

export function extractMessageEditEvent(
  rawMessage: Record<string, unknown> | null | undefined,
  fallbackKey?: { id?: string | null; remoteJid?: string | null; participant?: string | null }
): ExtractedEditEvent | null {
  if (!rawMessage) return null;
  const unwrapped = peelNonEditWrappers(rawMessage) ?? rawMessage;

  let protoMsg = unwrapped.protocolMessage as Record<string, unknown> | undefined;
  let directEditedPayload: Record<string, unknown> | null = null;

  if (!protoMsg && unwrapped.editedMessage && typeof unwrapped.editedMessage === 'object') {
    const editedWrap = unwrapped.editedMessage as { message?: Record<string, unknown> };
    const editedInner = editedWrap.message
      ? unwrapContainer(editedWrap.message) ?? editedWrap.message
      : null;
    if (editedInner?.protocolMessage && typeof editedInner.protocolMessage === 'object') {
      protoMsg = editedInner.protocolMessage as Record<string, unknown>;
    } else if (editedInner) {
      // Baileys 7 emits messages.update with `{ editedMessage: { message: <innerContent> } }`
      directEditedPayload = editedInner;
    }
  }

  if (protoMsg) {
    if (protoMsg.type !== MESSAGE_EDIT_TYPE && protoMsg.type !== 'MESSAGE_EDIT') {
      return null;
    }

    const key = protoMsg.key as
      | { id?: string; remoteJid?: string; participant?: string }
      | undefined;
    const targetId =
      (typeof key?.id === 'string' && key.id) ||
      (typeof fallbackKey?.id === 'string' && fallbackKey.id) ||
      null;
    const newMessage =
      protoMsg.editedMessage && typeof protoMsg.editedMessage === 'object'
        ? (protoMsg.editedMessage as Record<string, unknown>)
        : null;
    if (!targetId || !newMessage) return null;

    const newText = extractEditedMessageText(newMessage);
    if (newText === null) return null;

    const remoteJid =
      (typeof key?.remoteJid === 'string' && key.remoteJid) ||
      (typeof fallbackKey?.remoteJid === 'string' && fallbackKey.remoteJid) ||
      undefined;
    const participant =
      (typeof key?.participant === 'string' && key.participant) ||
      (typeof fallbackKey?.participant === 'string' && fallbackKey.participant) ||
      undefined;

    return {
      targetId,
      ...(remoteJid ? { remoteJid } : {}),
      ...(participant ? { participant } : {}),
      newText,
      newMessage,
    };
  }

  if (directEditedPayload) {
    const targetId =
      typeof fallbackKey?.id === 'string' && fallbackKey.id ? fallbackKey.id : null;
    if (!targetId) return null;
    const newText = extractEditedMessageText(directEditedPayload);
    if (newText === null) return null;

    const remoteJid =
      typeof fallbackKey?.remoteJid === 'string' && fallbackKey.remoteJid
        ? fallbackKey.remoteJid
        : undefined;
    const participant =
      typeof fallbackKey?.participant === 'string' && fallbackKey.participant
        ? fallbackKey.participant
        : undefined;

    return {
      targetId,
      ...(remoteJid ? { remoteJid } : {}),
      ...(participant ? { participant } : {}),
      newText,
      newMessage: directEditedPayload,
    };
  }

  return null;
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
