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
    | 'ptvMessage'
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

  const ptv = current.ptvMessage as Record<string, unknown> | undefined;
  if (ptv && typeof ptv === 'object') {
    return {
      messageType: 'video',
      caption: typeof ptv.caption === 'string' && ptv.caption.trim() ? ptv.caption : undefined,
      mimetype: typeof ptv.mimetype === 'string' ? ptv.mimetype : 'video/mp4',
      downloadableType: 'video',
      mediaNodeKey: 'ptvMessage',
      mediaNode: ptv,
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
  fakeOnlineEnabled?: boolean;
  fakeTypingSummary?: string;
  botName?: string;
  deviceProfileLabel?: string;
  isGroupAdmin?: boolean;
}): string {
  const isAdmin = params.isGroupAdmin !== false;
  const botTitle = params.botName?.trim() || 'PHANTOM BOT';
  const autoEditText = `1v1 ${params.antiEditDirectEnabled ? 'ON' : 'OFF'} · ${
    params.antiEditEnabledGroups ?? 0
  }/${params.totalGroups} groups`;
  const statusText = `View ${params.statusAutoViewEnabled ? 'ON' : 'OFF'} · Like ${
    params.statusAutoViewEnabled && params.statusAutoLikeEnabled
      ? `ON (${params.statusLikeEmoji || '💚'})`
      : 'OFF'
  }`;
  const autoReplyText = `${params.autoReplyEnabled ? 'ON' : 'OFF'} · ${
    params.autoReplyRuleCount ?? 0
  } rule${(params.autoReplyRuleCount ?? 0) === 1 ? '' : 's'}`;
  const typingText = params.fakeTypingSummary?.trim() || 'ON · 1v1 + Reply/TagAll/Mention';

  const lines: string[] = [
    '┌─────────────────────┐',
    `  ⚡ *${botTitle.toUpperCase()}*`,
    `  _${isAdmin ? 'Admin Command Center' : 'Member Command Center'} · PHANTOM by PSYCHO_`,
    '└─────────────────────┘',
    '',
    '▸ *CORE & AI*',
    '┃ `.menu` / `.help` — _Show command menu_',
    '┃ `.ping` — _Live latency & connection check_',
    '┃ `.uptime` — _Account & bot uptime_',
    '┃ `.ai` _[prompt]_ — _Smart text/image AI_',
    '┃ `.read` — _Read text from image/sticker_',
    '',
    '▸ *MEDIA & STATUS*',
    '┃ `.post` _[text]_ — _Post to Status now (90s max)_',
    '┃ `schedule` / `.schedule` _[text]_ — _Queue Status post_',
    '┃ `.schedules` — _List queued Status posts_',
    '┃ `.cancelstatus` _[id]_ — _Cancel queued post (>10s)_',
    '┃ `send` _[text]_ — _Send replied status/msg to DM_',
    '┃ `.sticker` _[text]_ — _Media to sticker (audio ≤30s)_',
    '┃ `.antisticker` _[text]_ — _Sticker back to image/MP4_',
    '┃ `open` — _Reveal View-Once privately (no dot)_',
    '',
    '▸ *AUTOMATION & TOGGLES*',
    '┃ `.fake online` `on|off|status` — _Fake Online (`.fakeonline`)_',
    '┃ `.typing` `on|off|status` — _Fake Typing (`.faketyping`)_',
    '┃ `.autoreact` `on|off` — _Group react (`.react`)_',
    '┃ `.autoreact global` `on|off` — _Global react (`.globalreact`)_',
    '┃ `.channelreact` `on|off` — _Channel Auto-React_',
    '┃ `.autoreply` `on|off` — _Keyword Auto-Reply_',
    '┃ `.autostatus` `on|off` — _Status Auto-View (`.statusview`)_',
    '┃ `.statuslike` `on|off` — _Status Auto-Like_',
    '┃ `.autoviewonce` `on|off` — _Auto-Capture (`.autovv`)_',
    '┃ `.greetings` `on|off` — _Global Greetings (`.autogreetings`)_',
    '┃ `.newyear` `on|off|status|reset` — _New Year 2027 Auto-Wish (`.wish`)_',
    '┃ `.yes` / `.no` — _Approve or skip catch-up alerts_',
    '',
    '▸ *GROUP TOOLS*',
    '┃ `.tagall` _[msg]_ — _Mention all members cleanly_',
    '┃ `.hidetag` / `.hide` _[msg]_ — _Silent mention all_',
    '┃ `.admins` — _Mention group admins_',
    '┃ `.link` — _Fetch group invite link_',
    '┃ `.groupinfo` / `.groupreport` — _Live card + full report_',
    '┃ `.profile` / `.profilereport` — _Live card + full report_',
    '┃ `.profile group` _[no.]_ — _All groups A–Z & group info + link_',
    '┃ `.add` _<phone>_ — _Add member by phone number_',
    '┃ `.anti` — _Active protection status_',
  ];

  if (isAdmin) {
    lines.push(
      '',
      '▸ *MODERATION & SECURITY*',
      '┃ `.pin` _[24h|7d|30d]_ — _Pin replied message_',
      '┃ `.del` _[1-100]_ — _Delete replied or last N msgs_',
      '┃ `.kick` _@user_ — _Remove member from group_',
      '┃ `.promote` _@user_ — _Make member admin_',
      '┃ `.demote` _@user_ — _Demote admin to member_',
      '┃ `.lock` / `.close` — _Admins-only group chat_',
      '┃ `.unlock` / `.open` — _Open group to all members_',
      '┃ `.mute` _@user [min]_ — _Mute member (`on|off` toggle)_',
      '┃ `.unmute` _@user_ — _Remove member mute_',
      '┃ `.muted` / `.mutelist` — _List muted members_',
      '┃ `.antilink` `on|off` — _Auto-remove external links_',
      '┃ `.antibot` `on|off` — _Auto-remove rogue bots_',
      '┃ `.antistatus` `on|off` — _Block group status mentions_',
      '┃ `.antispam` `on|off` — _Repeat & burst spam shield_',
      '┃ `.antidelete` `on|off` — _Silent deleted recovery_',
      '┃ `.antiedit` `on|off` — _Silent edited recovery_',
      '┃ `.warnlimit` _<1-20>_ — _Shared max warn limit_',
      '┃ `.autowelcome` `on|off` — _Group welcome messages_',
      '┃ `.autogoodbye` `on|off` — _Group goodbye messages_',
      '┃ `.autoon` `on|off` — _Welcome & goodbye together_',
      '┃ `.warn @user` — _Issue official warning_',
      '┃ `.warns` — _List active warnings_',
      '┃ `.clearwarns` _@user_ — _Clear one member warns_',
      '┃ `.resetwarns` — _Reset all group warns_'
    );
  }

  lines.push(
    '',
    isAdmin ? '▸ *BURST & ACCESS*' : '▸ *PLANS & ACCESS*'
  );

  if (isAdmin) {
    lines.push(
      '┃ `.spam` _[msg] [count]_ — _Fast burst (1–100 ms)_',
      '┃ `.stop` — _Stop active burst now_'
    );
  }

  lines.push(
    '┃ `.plan` / `.plans` — _Live packages & prices_',
    '┃ `.buy` — _Website checkout & transfer_',
    '┃ `.expire` — _Live licence countdown_',
    '┃ `.owner` — _Developer & support card_',
    '┃ `.share` / `.website` — _Share PHANTOM link_',
    '┃ `.signature` — _Verified edition card_',
    '',
    '┌─────────────────────┐',
    '  📊 *LIVE STATUS*',
    '└─────────────────────┘'
  );

  if (isAdmin) {
    lines.push(
      `• *Fake Online:* _${params.fakeOnlineEnabled === false ? 'OFF' : 'ON (Always Online)'}_`,
      `• *Fake Typing:* _${typingText}_`,
      `• *View-Once:* _${params.vivAutoSendToDm ? 'ON (Auto-Deliver)' : 'OFF (Manual open)'}_`,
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
      `• *Fake Online:* _${params.fakeOnlineEnabled === false ? 'OFF' : 'ON (Always Online)'}_`,
      `• *Fake Typing:* _${typingText}_`,
      `• *View-Once:* _${params.vivAutoSendToDm ? 'ON' : 'OFF'}_`,
      `• *Anti-Delete:* _1v1 ${params.antiDeleteDirectEnabled ? 'ON' : 'OFF'} · ${params.antiDeleteEnabledGroups}/${params.totalGroups} groups_`,
      `• *Anti-Edit:* _${autoEditText}_`
    );
  }

  lines.push(
    '',
    params.deviceProfileLabel
      ? `_Link mode: ${params.deviceProfileLabel} · Reply \`.menu\` anytime_`
      : '_Reply `.menu` anytime to refresh_'
  );

  return lines.join('\n');
}
