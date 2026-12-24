import { unwrapContainer } from './vivParser.ts';

export interface AntiDeleteConfig {
  directChatsEnabled: boolean;
  groups: Record<string, boolean>;
}

export type AntiDeleteMediaType =
  | 'text'
  | 'image'
  | 'video'
  | 'audio'
  | 'sticker'
  | 'document'
  | 'contact'
  | 'location'
  | 'other';

export interface AntiDeleteLogEntry {
  id: string;
  timestamp: string;
  originalTimestamp?: string;
  chatJid: string;
  chatLabel: string;
  isGroup: boolean;
  senderName: string;
  senderPhone?: string;
  senderJid: string;
  messageType: AntiDeleteMediaType;
  textPreview?: string;
  caption?: string;
  mediaUrl?: string;
  mimetype?: string;
  filename?: string;
  sizeBytes?: number;
  dmStatus: 'sent' | 'failed' | 'skipped';
  dmError?: string;
  status: 'recovered' | 'missing' | 'error';
  error?: string;
}

export interface ContactDirectoryEntry {
  name?: string;
  notify?: string;
  verifiedName?: string;
  username?: string;
  phoneNumber?: string;
  lid?: string;
}

export interface ExtractedDeletedContent {
  messageType: AntiDeleteMediaType;
  text?: string;
  caption?: string;
  mimetype?: string;
  filename?: string;
  ptt?: boolean;
  downloadableType?: 'image' | 'video' | 'audio' | 'sticker' | 'document';
  mediaNodeKey?:
    | 'imageMessage'
    | 'videoMessage'
    | 'audioMessage'
    | 'stickerMessage'
    | 'documentMessage';
  mediaNode?: Record<string, unknown>;
  stickerAudioNode?: Record<string, unknown>;
}

const MENU_COMMAND_RE = /^\.(?:menu|help)(?:\s|$)/i;

export function parseMenuCommand(rawText: string): boolean {
  return MENU_COMMAND_RE.test(rawText.trim());
}

export function isDirectChatJid(chatJid: string): boolean {
  if (!chatJid) return false;
  if (chatJid.endsWith('@g.us')) return false;
  if (chatJid === 'status@broadcast') return false;
  if (chatJid.endsWith('@broadcast')) return false;
  if (chatJid.endsWith('@newsletter')) return false;
  return true;
}

export function isAntiDeleteEnabledForChat(
  config: AntiDeleteConfig,
  chatJid: string
): boolean {
  if (!chatJid) return false;
  if (chatJid === 'status@broadcast' || chatJid.endsWith('@broadcast') || chatJid.endsWith('@newsletter')) {
    return false;
  }
  if (chatJid.endsWith('@g.us')) {
    return Boolean(config.groups[chatJid]);
  }
  return Boolean(config.directChatsEnabled);
}

export function formatPhoneDisplay(raw?: string | null): string | undefined {
  if (!raw || typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.endsWith('@lid') || trimmed.endsWith('@g.us')) return undefined;
  const [left] = trimmed.split('@');
  const [digitsPart] = left.split(':');
  const digits = digitsPart.replace(/\D/g, '');
  if (digits.length < 7 || digits.length > 16) return undefined;
  return `+${digits}`;
}

export function resolveSenderDisplay(params: {
  contact?: ContactDirectoryEntry | null;
  pushName?: string | null;
  participantPn?: string | null;
  senderJid?: string | null;
  fallbackPhone?: string | null;
}): {
  displayName: string;
  phoneDisplay?: string;
  username?: string;
} {
  const { contact, pushName, participantPn, senderJid, fallbackPhone } = params;
  const phoneDisplay =
    formatPhoneDisplay(contact?.phoneNumber) ||
    formatPhoneDisplay(participantPn) ||
    formatPhoneDisplay(fallbackPhone) ||
    formatPhoneDisplay(senderJid);

  const clean = (v?: string | null): string | undefined => {
    if (!v || typeof v !== 'string') return undefined;
    const t = v.trim();
    return t.length > 0 ? t : undefined;
  };

  const username = clean(contact?.username)?.replace(/^@+/, '');
  const displayName =
    clean(contact?.name) ||
    clean(contact?.verifiedName) ||
    clean(contact?.notify) ||
    clean(pushName) ||
    (username ? `@${username}` : undefined) ||
    phoneDisplay ||
    'Unknown Contact';

  return {
    displayName,
    ...(phoneDisplay ? { phoneDisplay } : {}),
    ...(username ? { username } : {}),
  };
}

export function extractDeletedContent(
  rawMessage: Record<string, unknown> | null | undefined
): ExtractedDeletedContent {
  if (!rawMessage) {
    return { messageType: 'other' };
  }

  let current: Record<string, unknown> | null = unwrapContainer(rawMessage);
  if (!current) {
    return { messageType: 'other' };
  }

  // Handle editedMessage wrapper if present
  for (let depth = 0; depth < 3; depth++) {
    const edited = current.editedMessage as { message?: Record<string, unknown> } | undefined;
    if (edited?.message && typeof edited.message === 'object') {
      current = unwrapContainer(edited.message) ?? edited.message;
      continue;
    }
    break;
  }

  if (typeof current.conversation === 'string' && current.conversation.trim()) {
    return { messageType: 'text', text: current.conversation };
  }

  const ext = current.extendedTextMessage as { text?: string } | undefined;
  if (ext && typeof ext.text === 'string' && ext.text.trim()) {
    return { messageType: 'text', text: ext.text };
  }

  const img = current.imageMessage as Record<string, unknown> | undefined;
  if (img && typeof img === 'object') {
    return {
      messageType: 'image',
      caption: typeof img.caption === 'string' && img.caption.trim() ? img.caption : undefined,
      mimetype: typeof img.mimetype === 'string' ? img.mimetype : 'image/jpeg',
      downloadableType: 'image',
      mediaNodeKey: 'imageMessage',
      mediaNode: img,
    };
  }

  const vid = current.videoMessage as Record<string, unknown> | undefined;
  if (vid && typeof vid === 'object') {
    return {
      messageType: 'video',
      caption: typeof vid.caption === 'string' && vid.caption.trim() ? vid.caption : undefined,
      mimetype: typeof vid.mimetype === 'string' ? vid.mimetype : 'video/mp4',
      downloadableType: 'video',
      mediaNodeKey: 'videoMessage',
      mediaNode: vid,
    };
  }

  const aud = current.audioMessage as Record<string, unknown> | undefined;
  if (aud && typeof aud === 'object') {
    return {
      messageType: 'audio',
      mimetype: typeof aud.mimetype === 'string' ? aud.mimetype : 'audio/ogg; codecs=opus',
      ptt: Boolean(aud.ptt),
      downloadableType: 'audio',
      mediaNodeKey: 'audioMessage',
      mediaNode: aud,
    };
  }

  const sticker = current.stickerMessage as Record<string, unknown> | undefined;
  if (sticker && typeof sticker === 'object') {
    const stickerAudio =
      sticker.audioMessage && typeof sticker.audioMessage === 'object'
        ? (sticker.audioMessage as Record<string, unknown>)
        : undefined;
    return {
      messageType: 'sticker',
      mimetype: typeof sticker.mimetype === 'string' ? sticker.mimetype : 'image/webp',
      downloadableType: 'sticker',
      mediaNodeKey: 'stickerMessage',
      mediaNode: sticker,
      ...(stickerAudio ? { stickerAudioNode: stickerAudio } : {}),
    };
  }

  const doc = current.documentMessage as Record<string, unknown> | undefined;
  if (doc && typeof doc === 'object') {
    return {
      messageType: 'document',
      caption: typeof doc.caption === 'string' && doc.caption.trim() ? doc.caption : undefined,
      mimetype: typeof doc.mimetype === 'string' ? doc.mimetype : 'application/octet-stream',
      filename: typeof doc.fileName === 'string' ? doc.fileName : undefined,
      downloadableType: 'document',
      mediaNodeKey: 'documentMessage',
      mediaNode: doc,
    };
  }

  const contactMsg = current.contactMessage as { displayName?: string } | undefined;
  if (contactMsg && typeof contactMsg === 'object') {
    return {
      messageType: 'contact',
      text: contactMsg.displayName ? `Contact Card: ${contactMsg.displayName}` : 'Contact Card',
    };
  }

  const locationMsg = current.locationMessage as {
    name?: string;
    address?: string;
    degreesLatitude?: number;
    degreesLongitude?: number;
  } | undefined;
  if (locationMsg && typeof locationMsg === 'object') {
    const parts = [
      locationMsg.name,
      locationMsg.address,
      typeof locationMsg.degreesLatitude === 'number' &&
      typeof locationMsg.degreesLongitude === 'number'
        ? `${locationMsg.degreesLatitude.toFixed(5)}, ${locationMsg.degreesLongitude.toFixed(5)}`
        : undefined,
    ].filter(Boolean);
    return {
      messageType: 'location',
      text: parts.length > 0 ? parts.join(' · ') : 'Shared Location',
    };
  }

  return { messageType: 'other' };
}

function formatMessageTypeLabel(type: AntiDeleteMediaType, ptt?: boolean): string {
  switch (type) {
    case 'text':
      return 'Text Message';
    case 'image':
      return 'Image';
    case 'video':
      return 'Video';
    case 'audio':
      return ptt ? 'Voice Note' : 'Audio';
    case 'sticker':
      return 'Sticker';
    case 'document':
      return 'Document';
    case 'contact':
      return 'Contact Card';
    case 'location':
      return 'Location';
    default:
      return 'Message';
  }
}

export function buildAntiDeleteReport(params: {
  senderName: string;
  senderPhone?: string;
  senderUsername?: string;
  isGroup: boolean;
  groupName?: string;
  messageType: AntiDeleteMediaType;
  ptt?: boolean;
  text?: string;
  caption?: string;
  filename?: string;
  sentAtLabel?: string;
  deletedAtLabel: string;
  mediaFailedNote?: string;
}): string {
  const lines: string[] = ['🗑️ *Deleted Message Recovered*'];

  const senderDetails: string[] = [params.senderName];
  if (params.senderUsername && !params.senderName.includes(params.senderUsername)) {
    senderDetails.push(`@${params.senderUsername}`);
  }
  if (params.senderPhone && !params.senderName.includes(params.senderPhone)) {
    senderDetails.push(params.senderPhone);
  }
  lines.push(`*From:* ${senderDetails.join(' · ')}`);

  lines.push(
    params.isGroup
      ? `*Source:* Group — ${params.groupName || 'Unknown Group'}`
      : '*Source:* 1v1 Private Chat'
  );

  lines.push(`*Type:* ${formatMessageTypeLabel(params.messageType, params.ptt)}`);

  if (params.filename) {
    lines.push(`*File:* ${params.filename}`);
  }
  if (params.sentAtLabel) {
    lines.push(`*Sent:* ${params.sentAtLabel}`);
  }
  lines.push(`*Deleted:* ${params.deletedAtLabel}`);

  if (params.text) {
    lines.push('', `*Message:*\n${params.text}`);
  } else if (params.caption) {
    lines.push('', `*Caption:*\n${params.caption}`);
  }

  if (params.mediaFailedNote) {
    lines.push('', `_${params.mediaFailedNote}_`);
  }

  return lines.join('\n');
}

export function buildBotMenuText(params: {
  autoReactEmojiCount: number;
  autoReactEnabledGroups: number;
  totalGroups: number;
  antiDeleteDirectEnabled: boolean;
  antiDeleteEnabledGroups: number;
  antiEditDirectEnabled?: boolean;
  antiEditEnabledGroups?: number;
  statusAutoViewEnabled?: boolean;
  statusAutoLikeEnabled?: boolean;
  statusLikeEmoji?: string;
  autoReplyEnabled?: boolean;
  autoReplyRuleCount?: number;
  greetingEnabledGroups?: number;
  backupEnabled?: boolean;
  vivAutoSendToDm?: boolean;
  deviceProfileLabel?: string;
  isGroupAdmin?: boolean;
}): string {
  const isAdmin = params.isGroupAdmin !== false;
  const autoEditText = `1v1 ${params.antiEditDirectEnabled ? 'ON' : 'OFF'} · ${
    params.antiEditEnabledGroups ?? 0
  }/${params.totalGroups} groups ON`;
  const statusText = `Auto-View ${params.statusAutoViewEnabled ? 'ON' : 'OFF'} · Auto-Like ${
    params.statusAutoViewEnabled && params.statusAutoLikeEnabled ? 'ON (💚)' : 'OFF'
  }`;
  const autoReplyText = `${params.autoReplyEnabled ? 'ON' : 'OFF'} · ${
    params.autoReplyRuleCount ?? 0
  } rule${(params.autoReplyRuleCount ?? 0) === 1 ? '' : 's'}`;

  const lines: string[] = [
    '╭━━━〔 ⚡ *PHANTOM MENU* 〕━━━╮',
    '',
    '┃ _PHANTOM by PSYCHO_',
    isAdmin ? '┃ _Full Admin Command Directory_' : '┃ _Member Command Directory_',
    '┃ _Stealth Automation & Privacy Suite_',
    '',
    '╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━╯',
    '',
    '╭──〔 ⚡ *CORE & AI* 〕──╮',
    '',
    '• *.menu*',
    '  _Show this command directory with logo_',
    '',
    '• *.help*',
    '  _Alias for the command directory_',
    '',
    '• *.ping*',
    '  _Live latency & connection health_',
    '',
    '• *.uptime*',
    '  _Linked account & server uptime_',
    '',
    '• *.ai [prompt]*',
    '  _Smart AI assistant (reply to text or image)_',
    '',
    '• *.read*',
    '  _Extract text from image or sticker_',
    '',
    '╰──────────────────────╯',
    '',
    '╭──〔 📸 *MEDIA & STATUS* 〕──╮',
    '',
    '• *.post [text]*',
    '  _Post replied photo, video, voice note, audio, or text to Status now (90s max)_',
    '',
    '• *schedule* / *.schedule [text]*',
    '  _Queue any photo, video, voice note, audio, or text for Status (90s max)_',
    '',
    '• *.schedules*',
    '  _List queued & timed status countdowns_',
    '',
    '• *.cancelstatus [id]*',
    '  _Cancel your queued status (>10s remaining)_',
    '',
    '• *send [text]*',
    '  _Reply to a status or message to send it (with caption) to your DM (no dot)_',
    '',
    '• *.sticker [text]*',
    '  _Convert photo, GIF, video, or sticker (edits in place; audio ≤30s)_',
    '',
    '• *.antisticker [text]*',
    '  _Convert sticker back to image or MP4 (edits in place)_',
    '',
    '• *open*',
    '  _Reply to a View-Once to reveal privately (no dot needed)_',
    '',
    '╰────────────────────────────╯',
    '',
    '╭──〔 🛡️ *GROUP & SECURITY* 〕──╮',
    '',
    '• *.tagall [msg]*',
    '  _Mention every member in a clean numbered list_',
    '',
    '• *.hidetag [msg]* / *.hide tagall [msg]*',
    '  _Silent mention of every group member_',
    '',
    '• *.autoreact on|off* / *.autoreact global on|off*',
    '  _Toggle Auto-React (this group, or globally in DM)_',
    '',
    '• *.channelreact on|off*',
    '  _Toggle Channel Auto-React_',
    '',
    '• *.autoreply on|off*',
    '  _Toggle Keyword Auto-Reply_',
    '',
    '• *.autostatus on|off* / *.statuslike on|off*',
    '  _Toggle Status Auto-View & Auto-Like_',
    '',
    '• *.autoviewonce on|off*',
    '  _Toggle Auto-Capture View-Once_',
    '',
    '• *.greetings on|off*',
    '  _Toggle Global Group Greetings_',
    '',
    '• *.admins*',
    '  _Mention all group administrators_',
    '',
    '• *.link*',
    '  _Fetch group invite link (subject to group permissions)_',
    '',
    '• *.groupinfo*',
    '  _Group members, admins & status summary_',
    '',
    '• *.profile [@user]*',
    '  _Inspect bio, role & status_',
    '',
    '• *.add <phone>*',
    '  _Add phone number (subject to group permissions)_',
    '',
    '• *.anti*',
    isAdmin
      ? '  _View active group protections & warn limit_'
      : '  _View Anti-Delete & Anti-Edit status_',
  ];

  if (isAdmin) {
    lines.push(
      '',
      '• *.pin [24h|7d|30d]*',
      '  _Pin the replied message in chat_',
      '',
      '• *.del [count]*',
      '  _Delete replied or last N messages_',
      '',
      '• *.kick @user*',
      '  _Remove member from group_',
      '',
      '• *.promote @user*',
      '  _Promote member to admin_',
      '',
      '• *.demote @user*',
      '  _Demote admin back to member_',
      '',
      '• *.lock* / *.close*',
      '  _Restrict group chat to admins only_',
      '',
      '• *.unlock* / *.open*',
      '  _Allow all members to chat_',
      '',
      '• *.antilink on/off*',
      '  _Auto-remove unauthorized external links_',
      '',
      '• *.antibot on/off*',
      '  _Auto-remove rogue automated bots_',
      '',
      '• *.antistatus on/off*',
      '  _Auto-remove group status mentions_',
      '',
      '• *.antispam on/off*',
      '  _Unified repeat & burst spam shield_',
      '',
      '• *.antidelete on/off*',
      '  _Toggle silent deleted-message recovery_',
      '',
      '• *.antiedit on/off*',
      '  _Toggle silent edited-message recovery_',
      '',
      '• *.warnlimit <1-20>*',
      '  _Set shared max warning limit (default 3)_',
      '',
      '• *.autowelcome on/off*',
      '  _Toggle welcome messages (needs master ON)_',
      '',
      '• *.autogoodbye on/off*',
      '  _Toggle goodbye messages (needs master ON)_',
      '',
      '• *.autoon on/off*',
      '  _Toggle welcome & goodbye together_',
      '',
      '• *.warn @user*',
      '  _Issue an official warning_',
      '',
      '• *.warns*',
      '  _List active member warnings_',
      '',
      '• *.clearwarns @user*',
      '  _Clear warnings for one member_',
      '',
      '• *.resetwarns*',
      '  _Reset all group warnings to zero_'
    );
  }

  lines.push(
    '',
    '╰──────────────────────────────╯',
    '',
    isAdmin ? '╭──〔 👑 *BURST & ACCESS* 〕──╮' : '╭──〔 👑 *PLANS & ACCESS* 〕──╮',
    ''
  );

  if (isAdmin) {
    lines.push(
      '• *.spam [msg] [count]*',
      '  _Fast burst (1–100 ms speed on website)_',
      '',
      '• *.stop*',
      '  _Terminate active burst immediately_',
      ''
    );
  }

  lines.push(
    '• *.plan / .plans*',
    '  _View live license packages & prices_',
    '',
    '• *.buy*',
    '  _Open live packages & website checkout_',
    '',
    '• *.expire*',
    '  _Check your live license expiry & countdown_',
    '',
    '• *.owner*',
    '  _Developer contact & website card_',
    '',
    '• *.share / .website*',
    '  _Share PHANTOM website link with preview_',
    '',
    '• *.signature*',
    '  _Verified edition card_',
    '',
    '╰────────────────────────────╯',
    '',
    '╭──〔 📊 *LIVE STATUS* 〕──╮',
    ''
  );

  if (isAdmin) {
    lines.push(
      `• *Auto-Capture View-Once:* _${params.vivAutoSendToDm ? 'ON (Auto-Deliver)' : 'OFF (Manual open)'}_`,
      `• *Auto-React:* _${params.autoReactEmojiCount} emojis · ${params.autoReactEnabledGroups}/${params.totalGroups} groups_`,
      `• *Auto-Reply:* _${autoReplyText}_`,
      `• *Greetings:* _${params.greetingEnabledGroups ?? 0} admin group${(params.greetingEnabledGroups ?? 0) === 1 ? '' : 's'} ON_`,
      `• *Catch-Up Sync:* _${params.backupEnabled === false ? 'OFF' : 'ON'}_`,
      `• *Anti-Delete:* _1v1 ${params.antiDeleteDirectEnabled ? 'ON' : 'OFF'} · ${params.antiDeleteEnabledGroups}/${params.totalGroups} groups_`,
      `• *Anti-Edit:* _${autoEditText}_`,
      `• *Status:* _${statusText}_`
    );
  } else {
    lines.push(
      `• *Auto-Capture View-Once:* _${params.vivAutoSendToDm ? 'ON' : 'OFF'}_`,
      `• *Anti-Delete:* _1v1 ${params.antiDeleteDirectEnabled ? 'ON' : 'OFF'} · ${params.antiDeleteEnabledGroups}/${params.totalGroups} groups_`,
      `• *Anti-Edit:* _${autoEditText}_`
    );
  }

  lines.push('', '╰─────────────────────────╯');

  if (params.deviceProfileLabel) {
    lines.push('', `_Link mode: ${params.deviceProfileLabel}_`);
  }

  return lines.join('\n');
}
