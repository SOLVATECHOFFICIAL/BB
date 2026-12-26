export type VideoGuideCategory =
  | 'getting_started'
  | 'billing'
  | 'commands'
  | 'automation'
  | 'troubleshooting';

export type VideoGuidePlacement =
  | 'auth'
  | 'verify_email'
  | 'pair'
  | 'install'
  | 'notifications'
  | 'subscription'
  | 'affiliate'
  | 'dashboard'
  | 'controls'
  | 'vault'
  | 'groups'
  | 'security'
  | 'broadcast'
  | 'channel_check'
  | 'automation'
  | 'autoreply'
  | 'settings'
  | 'guides';

export type VideoGuideIconKey =
  | 'user_plus'
  | 'mail_check'
  | 'link'
  | 'bell_ring'
  | 'credit_card'
  | 'key'
  | 'terminal'
  | 'eye'
  | 'megaphone'
  | 'sticker'
  | 'calendar'
  | 'sparkles'
  | 'shield'
  | 'reply'
  | 'volume'
  | 'globe'
  | 'users'
  | 'radio'
  | 'settings'
  | 'lock'
  | 'play_square';

export interface VideoGuideDefinition {
  id: string;
  order: number;
  title: string;
  shortTitle: string;
  description: string;
  durationHint: string;
  category: VideoGuideCategory;
  placements: VideoGuidePlacement[];
  steps: string[];
  icon: VideoGuideIconKey;
  accentFrom: string;
  accentTo: string;
  isCustom?: boolean;
}

export type VideoGuideVerificationStatus =
  | 'unverified'
  | 'verified'
  | 'different_channel'
  | 'unavailable'
  | 'invalid_url'
  | 'network_error';

export interface VideoGuideChannelSettings {
  channelUrl: string;
  channelName: string;
  strictChannelOnly: boolean;
}

export const DEFAULT_VIDEO_GUIDE_CHANNEL_SETTINGS: VideoGuideChannelSettings = {
  channelUrl: '',
  channelName: '',
  strictChannelOnly: false,
};

export type VideoGuideShortDetectionSource =
  | 'url'
  | 'dimensions'
  | 'shorts_endpoint'
  | null;

export interface VideoGuideVerificationResult {
  ok: boolean;
  status: VideoGuideVerificationStatus;
  videoId: string | null;
  normalizedUrl: string;
  isShort: boolean;
  detectedShortBy: VideoGuideShortDetectionSource;
  title: string | null;
  authorName: string | null;
  authorUrl: string | null;
  thumbnailUrl: string | null;
  channelMatches: boolean | null;
  message: string;
}

export interface VideoGuideEntry extends VideoGuideDefinition {
  enabled: boolean;
  youtubeUrl: string;
  youtubeId: string | null;
  isShort: boolean;
  customThumbnailUrl: string | null;
  verifiedStatus: VideoGuideVerificationStatus;
  verifiedTitle: string | null;
  verifiedAuthorName: string | null;
  verifiedAuthorUrl: string | null;
  verifiedAt: string | null;
  updatedAt: string | null;
}

export interface VideoGuidesStateMap {
  [id: string]: {
    enabled: boolean;
    youtubeUrl: string;
    isShort?: boolean;
    customThumbnailUrl?: string;
    verifiedStatus?: VideoGuideVerificationStatus;
    verifiedTitle?: string;
    verifiedAuthorName?: string;
    verifiedAuthorUrl?: string;
    verifiedAt?: string;
    title?: string;
    description?: string;
    durationHint?: string;
    updatedAt?: string;
  };
}

export interface CustomVideoGuideRecord extends VideoGuideDefinition {
  isCustom: true;
  enabled: boolean;
  youtubeUrl: string;
  isShort?: boolean;
  customThumbnailUrl?: string;
  verifiedStatus?: VideoGuideVerificationStatus;
  verifiedTitle?: string;
  verifiedAuthorName?: string;
  verifiedAuthorUrl?: string;
  verifiedAt?: string;
  createdAt: string;
  updatedAt?: string;
}

export interface CustomVideoGuidesMap {
  [id: string]: CustomVideoGuideRecord;
}

export interface VideoGuidesSnapshot {
  version: number;
  updatedAt: string;
  guides: VideoGuideEntry[];
  channelSettings: VideoGuideChannelSettings;
}

export const VIDEO_CATEGORY_LABELS: Record<'all' | VideoGuideCategory, string> = {
  all: 'All',
  getting_started: 'Getting Started',
  billing: 'Billing & License',
  commands: 'Commands',
  automation: 'Status & Groups',
  troubleshooting: 'Fix & Sounds',
};

export const VIDEO_PLACEMENT_LABELS: Record<VideoGuidePlacement, string> = {
  auth: 'Sign In / Sign Up',
  verify_email: 'Verify Email',
  pair: 'Pair WhatsApp',
  install: 'Install App',
  notifications: 'Notifications & Sounds',
  subscription: 'Subscription & License',
  affiliate: 'Affiliate Program',
  dashboard: 'Home / Overview',
  controls: 'Bot Controls',
  vault: 'View-Once Vault',
  groups: 'Groups',
  security: 'Group Security',
  broadcast: 'Broadcast Messages',
  channel_check: 'Channel Check',
  automation: 'Status & Automation',
  autoreply: 'Auto-Reply & HUD',
  settings: 'Account & Settings',
  guides: 'Video Guides Hub',
};

export const VALID_VIDEO_CATEGORIES: readonly VideoGuideCategory[] = [
  'getting_started',
  'billing',
  'commands',
  'automation',
  'troubleshooting',
];

export const VALID_VIDEO_PLACEMENTS: readonly VideoGuidePlacement[] = [
  'auth',
  'verify_email',
  'pair',
  'install',
  'notifications',
  'subscription',
  'affiliate',
  'dashboard',
  'controls',
  'vault',
  'groups',
  'security',
  'broadcast',
  'channel_check',
  'automation',
  'autoreply',
  'settings',
  'guides',
];

export const VALID_VIDEO_ICONS: readonly VideoGuideIconKey[] = [
  'user_plus',
  'mail_check',
  'link',
  'bell_ring',
  'credit_card',
  'key',
  'terminal',
  'eye',
  'megaphone',
  'sticker',
  'calendar',
  'sparkles',
  'shield',
  'reply',
  'volume',
  'globe',
  'users',
  'radio',
  'settings',
  'lock',
  'play_square',
];

export const MAX_CUSTOM_VIDEO_GUIDES = 60;
export const MAX_CUSTOM_THUMBNAIL_LEN = 260_000;

/**
 * The 21 official PHANTOM video tutorial slots (plus unlimited admin-created custom guides).
 * Note: "How to Generate License Codes" is intentionally excluded.
 * All slots default to OFF (`enabled: false`) until turned ON by Admin.
 */
export const VIDEO_GUIDE_CATALOG: readonly VideoGuideDefinition[] = [
  {
    id: 'create_account',
    order: 1,
    title: 'Create Account & Sign In',
    shortTitle: 'Sign In Guide',
    description: 'Set up your PHANTOM account with email or Google and access your dashboard safely.',
    durationHint: '0:30',
    category: 'getting_started',
    placements: ['auth'],
    steps: [
      'Open PHANTOM and tap Create Account or Continue with Google.',
      'Enter your full name, valid email address, and a strong password.',
      'Sign in on any phone or computer to keep your bot synced in real time.',
    ],
    icon: 'user_plus',
    accentFrom: '#6366F1',
    accentTo: '#8B5CF6',
  },
  {
    id: 'verify_email',
    order: 2,
    title: 'How to Verify Your Email',
    shortTitle: 'Verify Email',
    description: 'Find your verification email (including Spam), tap the link, and refresh your session.',
    durationHint: '0:35',
    category: 'getting_started',
    placements: ['verify_email'],
    steps: [
      'Check your inbox for the PHANTOM verification email (also check Spam or Promotions).',
      'Tap the verification link directly inside that email.',
      'Return to PHANTOM and tap I Verified My Email to unlock all features.',
    ],
    icon: 'mail_check',
    accentFrom: '#0EA5E9',
    accentTo: '#6366F1',
  },
  {
    id: 'pair_whatsapp',
    order: 3,
    title: 'How to Link / Pair WhatsApp',
    shortTitle: 'How to Pair',
    description: 'Link your WhatsApp number in under a minute using an 8-digit pairing code or QR scan.',
    durationHint: '0:50',
    category: 'getting_started',
    placements: ['pair'],
    steps: [
      'Enter your WhatsApp phone number with country code (no spaces or plus sign).',
      'Copy the 8-digit pairing code shown on screen.',
      'Open WhatsApp → Linked Devices → Link a device → Link with phone number instead and paste the code.',
    ],
    icon: 'link',
    accentFrom: '#10B981',
    accentTo: '#06B6D4',
  },
  {
    id: 'install_and_push',
    order: 4,
    title: 'Install App & Enable Push Alerts',
    shortTitle: 'Install & Alerts',
    description: 'Add PHANTOM to your home screen and turn on real-time push notifications even when closed.',
    durationHint: '0:45',
    category: 'getting_started',
    placements: ['install', 'notifications'],
    steps: [
      'On Android/Chrome tap Install PHANTOM; on iPhone Safari tap Share → Add to Home Screen.',
      'Open the Notifications tab and tap Enable Notifications.',
      'Send a quick Test Push to confirm sound and alert delivery on your device.',
    ],
    icon: 'bell_ring',
    accentFrom: '#8B5CF6',
    accentTo: '#EC4899',
  },
  {
    id: 'buy_plan',
    order: 5,
    title: 'How to Buy a Plan (Transfer Payment)',
    shortTitle: 'How to Pay',
    description: 'Choose your plan, send a bank transfer with your reference, and submit proof for fast activation.',
    durationHint: '0:50',
    category: 'billing',
    placements: ['subscription'],
    steps: [
      'Open Subscription and pick the plan duration you want.',
      'Copy the bank details and transfer the exact amount shown.',
      'Tap I Have Paid and upload/enter your receipt so admin can approve instantly.',
    ],
    icon: 'credit_card',
    accentFrom: '#F59E0B',
    accentTo: '#F97316',
  },
  {
    id: 'redeem_license',
    order: 6,
    title: 'How to Redeem a License Code',
    shortTitle: 'Redeem Code',
    description: 'Paste your license key in Subscription to activate or extend your bot time right away.',
    durationHint: '0:30',
    category: 'billing',
    placements: ['subscription'],
    steps: [
      'Open the Subscription tab on PHANTOM.',
      'Paste your license code into the Redeem License Code field.',
      'Tap Redeem and listen for the confirmation chime as your plan activates live.',
    ],
    icon: 'key',
    accentFrom: '#EAB308',
    accentTo: '#10B981',
  },
  {
    id: 'basic_commands',
    order: 7,
    title: 'Basic Commands (.menu, .ping, .uptime, .owner)',
    shortTitle: 'Basic Commands',
    description: 'Learn the essential dot-commands to check bot speed, uptime, menu options, and owner info.',
    durationHint: '0:45',
    category: 'commands',
    placements: ['dashboard', 'controls'],
    steps: [
      'Send .ping in any chat to check instant response speed.',
      'Send .menu to view your full live command list.',
      'Use .uptime and .owner anytime to check status and bot details.',
    ],
    icon: 'terminal',
    accentFrom: '#38BDF8',
    accentTo: '#8B5CF6',
  },
  {
    id: 'view_once_vault',
    order: 8,
    title: 'View-Once Recovery (open & Auto-Capture Vault)',
    shortTitle: 'View-Once Guide',
    description: 'Recover view-once photos, videos, and voice notes directly or save them automatically in your Vault.',
    durationHint: '0:50',
    category: 'commands',
    placements: ['vault'],
    steps: [
      'Reply to any view-once message with open (or your trigger word) to recover it.',
      'Turn on Auto-Capture in Controls to save view-once items automatically.',
      'Open the Vault tab anytime to replay or download saved media privately.',
    ],
    icon: 'eye',
    accentFrom: '#06B6D4',
    accentTo: '#6366F1',
  },
  {
    id: 'tagall_hidetag',
    order: 9,
    title: 'Tag Everyone & Silent Hide-Tag (.tagall / .hidetag)',
    shortTitle: 'TagAll Guide',
    description: 'Mention every group member cleanly with .tagall or send a silent notification using .hidetag.',
    durationHint: '0:45',
    category: 'commands',
    placements: ['groups'],
    steps: [
      'In a WhatsApp group, send .tagall followed by your message to list and tag everyone.',
      'Use .hidetag followed by your announcement to notify everyone without showing the list.',
      'Tip: Keep group announcements short so every member sees them quickly.',
    ],
    icon: 'megaphone',
    accentFrom: '#22C55E',
    accentTo: '#0EA5E9',
  },
  {
    id: 'stickers',
    order: 10,
    title: 'Stickers & Anti-Sticker (.sticker / .antisticker)',
    shortTitle: 'Stickers Guide',
    description: 'Turn images or short videos into WhatsApp stickers and block sticker spam in groups.',
    durationHint: '0:45',
    category: 'commands',
    placements: ['controls'],
    steps: [
      'Reply to a photo or short clip with .sticker to convert it automatically.',
      'In groups where you want clean chats, turn on .antisticker to moderate spam.',
      'Manage sticker and moderation toggles from Controls or Groups anytime.',
    ],
    icon: 'sticker',
    accentFrom: '#A855F7',
    accentTo: '#F43F5E',
  },
  {
    id: 'status_post_schedule',
    order: 11,
    title: 'Status Posting, Voice/Video (90s) & Schedule',
    shortTitle: 'Status & Schedule',
    description: 'Post text, images, voice notes, or 90-second videos to status and schedule future posts.',
    durationHint: '1:00',
    category: 'automation',
    placements: ['automation'],
    steps: [
      'Reply to media or text with .post to publish directly to your WhatsApp status.',
      'Audio and video statuses support up to 90 seconds with automatic conversion.',
      'Use schedule commands or the Status panel to queue posts for exact times.',
    ],
    icon: 'calendar',
    accentFrom: '#F59E0B',
    accentTo: '#EF4444',
  },
  {
    id: 'status_auto_hidden',
    order: 12,
    title: 'Status Auto-View, Auto-Like & Hidden Contacts',
    shortTitle: 'Auto Status Guide',
    description: 'Automatically view and react to contacts’ statuses and control your hidden contact privacy list.',
    durationHint: '0:45',
    category: 'automation',
    placements: ['automation'],
    steps: [
      'Toggle Auto-View and Auto-Like inside Status & Automation controls.',
      'Pick your reaction emoji and manage contacts you want to exclude or include.',
      'Use hidden status sync to keep large contact lists up to date.',
    ],
    icon: 'sparkles',
    accentFrom: '#EC4899',
    accentTo: '#8B5CF6',
  },
  {
    id: 'groups_greetings_security',
    order: 13,
    title: 'Groups: Welcome, Goodbye, Security & Mute',
    shortTitle: 'Group Setup',
    description: 'Set welcome and goodbye messages, enable anti-link/anti-spam rules, and mute noisy members.',
    durationHint: '1:00',
    category: 'automation',
    placements: ['groups'],
    steps: [
      'Open Groups and tap any group card to customize Welcome & Goodbye greetings.',
      'Toggle Anti-Link, Anti-Spam, Anti-Delete, and Anti-Edit protections per group.',
      'Use Mute/Unmute controls to manage group activity cleanly.',
    ],
    icon: 'shield',
    accentFrom: '#10B981',
    accentTo: '#3B82F6',
  },
  {
    id: 'autoreply_hud',
    order: 14,
    title: 'Auto-Reply Rules & Sharing HUD Codes',
    shortTitle: 'Auto-Reply & HUD',
    description: 'Create automatic keyword replies and share or import complete rule packs via HUD codes.',
    durationHint: '0:50',
    category: 'automation',
    placements: ['autoreply'],
    steps: [
      'Open Auto-Reply and add a keyword rule with your custom response.',
      'Save your setup as a shareable HUD code so friends or clients can import it in one tap.',
      'Paste any shared HUD link or code to preview and apply rules safely.',
    ],
    icon: 'reply',
    accentFrom: '#A855F7',
    accentTo: '#EC4899',
  },
  {
    id: 'reconnect_and_sounds',
    order: 15,
    title: 'Disconnected / Logged Out — Reconnect + Custom Sounds',
    shortTitle: 'Fix & Sounds',
    description: 'Fix a disconnected session fast and customize your notification chimes in the Notifications tab.',
    durationHint: '0:55',
    category: 'troubleshooting',
    placements: ['pair', 'notifications'],
    steps: [
      'If WhatsApp logs out, open Pair and tap Reconnect or link a fresh 8-digit code.',
      'Open Notifications to enable Push Alerts and pick your custom sound for every event.',
      'Preview any sound with the Test button or mute individual alerts anytime.',
    ],
    icon: 'volume',
    accentFrom: '#F43F5E',
    accentTo: '#8B5CF6',
  },
  {
    id: 'website_intro',
    order: 16,
    title: 'Welcome to PHANTOM — What This Platform Does',
    shortTitle: 'Website Tour',
    description: 'A quick overview of PHANTOM, how every tab works, and how to get the most out of your WhatsApp bot.',
    durationHint: '1:15',
    category: 'getting_started',
    placements: ['auth', 'dashboard', 'guides'],
    steps: [
      'Sign in to open your PHANTOM dashboard across phone or desktop.',
      'Pair your WhatsApp number once to activate automation, status, groups, and Vault tools.',
      'Explore Video Guides anytime for short walkthroughs of every updated feature.',
    ],
    icon: 'globe',
    accentFrom: '#8B5CF6',
    accentTo: '#06B6D4',
  },
  {
    id: 'affiliate_program',
    order: 17,
    title: 'Affiliate Program: Refer, Earn 15% & Withdraw',
    shortTitle: 'Affiliate Guide',
    description: 'Apply to become a partner, share your referral code, track 15% commissions, and request bank payouts.',
    durationHint: '1:00',
    category: 'billing',
    placements: ['affiliate'],
    steps: [
      'Open Account → Affiliate Program and submit your application for approval.',
      'Once approved, copy your personal referral link and share it with friends or groups.',
      'Track referrals, earned commissions, and request payouts directly to your bank account.',
    ],
    icon: 'users',
    accentFrom: '#10B981',
    accentTo: '#8B5CF6',
  },
  {
    id: 'channel_check_guide',
    order: 18,
    title: 'WhatsApp Channel Check & Auto-Reactions',
    shortTitle: 'Channel Check',
    description: 'Inspect any WhatsApp channel link safely and automate emoji reactions on channels you follow.',
    durationHint: '0:45',
    category: 'automation',
    placements: ['channel_check', 'automation'],
    steps: [
      'Open Channel Check and paste a WhatsApp Channel invite link to inspect details.',
      'Verify the channel title, follower count, and verification status safely.',
      'Configure Channel Auto-React emojis in Automation to react automatically.',
    ],
    icon: 'radio',
    accentFrom: '#06B6D4',
    accentTo: '#3B82F6',
  },
  {
    id: 'broadcast_guide',
    order: 19,
    title: 'Broadcast Messages & Scheduled Announcements',
    shortTitle: 'Broadcast Guide',
    description: 'Send safe, paced announcements to selected contacts or groups and schedule future broadcasts.',
    durationHint: '1:00',
    category: 'automation',
    placements: ['broadcast', 'groups'],
    steps: [
      'Open Broadcast and pick your target contacts or WhatsApp groups.',
      'Compose your message template or schedule the send time cleanly.',
      'Monitor live delivery progress, pause, or resume anytime.',
    ],
    icon: 'megaphone',
    accentFrom: '#F59E0B',
    accentTo: '#EC4899',
  },
  {
    id: 'security_privacy',
    order: 20,
    title: 'Chat Security: Anti-Delete, Anti-Edit & Anti-Link',
    shortTitle: 'Security Guide',
    description: 'Protect direct chats and groups with message recovery, edit tracking, anti-spam, and warning rules.',
    durationHint: '0:55',
    category: 'automation',
    placements: ['security', 'groups'],
    steps: [
      'Enable Anti-Delete and Anti-Edit to catch removed or changed messages automatically.',
      'Turn on Anti-Link, Anti-Spam, or warning limits inside any group card.',
      'Review moderation logs anytime to see actions taken by your bot.',
    ],
    icon: 'lock',
    accentFrom: '#EF4444',
    accentTo: '#8B5CF6',
  },
  {
    id: 'settings_and_backup',
    order: 21,
    title: 'Account Settings, Alerts & Session Safety',
    shortTitle: 'Settings & Safety',
    description: 'Manage your account hub, install PHANTOM as an app, configure sounds, and keep your session backed up.',
    durationHint: '0:45',
    category: 'troubleshooting',
    placements: ['settings', 'dashboard'],
    steps: [
      'Open Account to reach Subscription, Affiliate, Channel Check, and App Install.',
      'Customize alert chimes and push notifications inside the Notifications tab.',
      'Your linked session stays encrypted and synced so reconnects are fast.',
    ],
    icon: 'settings',
    accentFrom: '#6366F1',
    accentTo: '#10B981',
  },
];

export const VIDEO_GUIDE_IDS = new Set(VIDEO_GUIDE_CATALOG.map((g) => g.id));

export function parseYouTubeVideoId(rawUrl: string | null | undefined): string | null {
  const value = String(rawUrl || '').trim();
  if (!value) return null;

  // Bare 11-char YouTube video ID
  if (/^[A-Za-z0-9_-]{11}$/.test(value)) {
    return value;
  }

  let parsed: URL;
  try {
    parsed = new URL(/^https?:\/\//i.test(value) ? value : `https://${value}`);
  } catch {
    return null;
  }

  const host = parsed.hostname.toLowerCase().replace(/^www\.|^m\./, '');
  let candidate: string | null = null;

  if (host === 'youtu.be') {
    candidate = parsed.pathname.replace(/^\/+/, '').split('/')[0] || null;
  } else if (
    host === 'youtube.com' ||
    host === 'youtube-nocookie.com' ||
    host === 'music.youtube.com'
  ) {
    const vParam = parsed.searchParams.get('v');
    if (vParam) {
      candidate = vParam;
    } else {
      const match = parsed.pathname.match(/^\/(?:embed|shorts|live|v)\/([A-Za-z0-9_-]{11})/);
      if (match) {
        candidate = match[1];
      }
    }
  }

  return candidate && /^[A-Za-z0-9_-]{11}$/.test(candidate) ? candidate : null;
}

export function isYouTubeShortsUrl(rawUrl: string | null | undefined): boolean {
  const value = String(rawUrl || '').trim();
  if (!value) return false;
  let parsed: URL;
  try {
    parsed = new URL(/^https?:\/\//i.test(value) ? value : `https://${value}`);
  } catch {
    return false;
  }
  const host = parsed.hostname.toLowerCase().replace(/^www\.|^m\./, '');
  if (host !== 'youtube.com' && host !== 'youtube-nocookie.com' && host !== 'music.youtube.com') {
    return false;
  }
  return /^\/shorts\/[A-Za-z0-9_-]{11}(?:[/?#]|$)/.test(parsed.pathname);
}

export function isPortraitEmbedDimensions(
  width: unknown,
  height: unknown
): boolean {
  const w = Number(width);
  const h = Number(height);
  return Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > w;
}

export function normalizeYouTubeChannelUrl(rawUrl: string | null | undefined): string {
  const value = String(rawUrl || '').trim();
  if (!value) return '';

  // Support bare @handle input cleanly
  if (/^@[A-Za-z0-9._-]{3,40}$/.test(value)) {
    return `https://www.youtube.com/${value}`;
  }

  let parsed: URL;
  try {
    parsed = new URL(/^https?:\/\//i.test(value) ? value : `https://${value}`);
  } catch {
    return '';
  }

  const host = parsed.hostname.toLowerCase().replace(/^www\.|^m\./, '');
  if (host !== 'youtube.com') return '';

  const path = parsed.pathname.replace(/\/+$/, '');
  const handleMatch = path.match(/^\/(@[A-Za-z0-9._-]{3,40})(?:\/.*)?$/);
  if (handleMatch) {
    return `https://www.youtube.com/${handleMatch[1]}`;
  }
  const channelMatch = path.match(/^\/(channel\/UC[A-Za-z0-9_-]{18,30})(?:\/.*)?$/);
  if (channelMatch) {
    return `https://www.youtube.com/${channelMatch[1]}`;
  }
  const customMatch = path.match(/^\/((?:c|user)\/[A-Za-z0-9._-]{2,60})(?:\/.*)?$/);
  if (customMatch) {
    return `https://www.youtube.com/${customMatch[1]}`;
  }

  return '';
}

export function extractYouTubeChannelKey(rawUrl: string | null | undefined): string | null {
  const normalized = normalizeYouTubeChannelUrl(rawUrl);
  if (!normalized) return null;
  try {
    const parsed = new URL(normalized);
    const path = parsed.pathname.replace(/^\/+|\/+$/g, '').toLowerCase();
    return path || null;
  } catch {
    return null;
  }
}

export function buildYouTubeSubscribeUrl(channelUrl: string | null | undefined): string | null {
  const normalized = normalizeYouTubeChannelUrl(channelUrl);
  if (!normalized) return null;
  return `${normalized}?sub_confirmation=1`;
}

export function doesAuthorMatchOfficialChannel(
  authorUrl: string | null | undefined,
  authorName: string | null | undefined,
  settings: VideoGuideChannelSettings | null | undefined
): boolean | null {
  const officialUrl = settings?.channelUrl?.trim() || '';
  const officialName = settings?.channelName?.trim() || '';
  if (!officialUrl && !officialName) return null;

  const officialKey = extractYouTubeChannelKey(officialUrl);
  const authorKey = extractYouTubeChannelKey(authorUrl);

  if (officialKey && authorKey && officialKey === authorKey) {
    return true;
  }

  // Handle legacy /channel/UC... vs @handle mismatch by comparing normalized display name only if both keys exist or only name is set
  const cleanAuthorName = (authorName || '').trim().toLowerCase();
  const cleanOfficialName = officialName.toLowerCase();
  if (cleanOfficialName && cleanAuthorName && cleanAuthorName === cleanOfficialName) {
    return true;
  }

  if (officialKey && authorKey) {
    return false;
  }

  if (cleanOfficialName && cleanAuthorName) {
    return false;
  }

  return null;
}

export function sanitizeVideoGuideChannelSettings(raw: unknown): VideoGuideChannelSettings {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_VIDEO_GUIDE_CHANNEL_SETTINGS };
  }
  const obj = raw as Record<string, unknown>;
  const channelUrl =
    typeof obj.channelUrl === 'string' ? normalizeYouTubeChannelUrl(obj.channelUrl) : '';
  const channelName =
    typeof obj.channelName === 'string' ? obj.channelName.trim().slice(0, 80) : '';
  const strictChannelOnly = obj.strictChannelOnly === true;
  return { channelUrl, channelName, strictChannelOnly };
}

const VALID_VERIFIED_STATUSES = new Set<VideoGuideVerificationStatus>([
  'unverified',
  'verified',
  'different_channel',
  'unavailable',
  'invalid_url',
  'network_error',
]);

export function normalizeYouTubeUrl(rawUrl: string | null | undefined): string {
  const value = String(rawUrl || '').trim();
  if (!value) return '';
  const id = parseYouTubeVideoId(value);
  if (!id) return '';
  return `https://youtu.be/${id}`;
}

export function buildYouTubeEmbedUrl(videoId: string | null | undefined): string | null {
  const clean = String(videoId || '').trim();
  if (!/^[A-Za-z0-9_-]{11}$/.test(clean)) return null;
  return `https://www.youtube-nocookie.com/embed/${clean}?rel=0&modestbranding=1&playsinline=1&autoplay=1`;
}

export function buildYouTubeThumbnailUrl(videoId: string | null | undefined): string | null {
  const clean = String(videoId || '').trim();
  if (!/^[A-Za-z0-9_-]{11}$/.test(clean)) return null;
  return `https://i.ytimg.com/vi/${clean}/hqdefault.jpg`;
}

export function buildYouTubeWatchUrl(videoId: string | null | undefined, isShort = false): string | null {
  const clean = String(videoId || '').trim();
  if (!/^[A-Za-z0-9_-]{11}$/.test(clean)) return null;
  return isShort
    ? `https://www.youtube.com/shorts/${clean}`
    : `https://www.youtube.com/watch?v=${clean}`;
}

/**
 * Strictly allows only safe https:// image URLs or safe raster base64 data URLs
 * (PNG, JPEG, WebP — SVG is deliberately blocked to avoid active content).
 */
export function sanitizeCustomThumbnailUrl(raw: unknown): string {
  const value = String(raw ?? '').trim();
  if (!value || value.length > MAX_CUSTOM_THUMBNAIL_LEN) return '';
  if (/^data:image\/(?:png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/i.test(value)) {
    return value;
  }
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== 'https:') return '';
    return parsed.toString();
  } catch {
    return '';
  }
}

export function isValidCustomVideoGuideId(id: string): boolean {
  return /^custom_[a-z0-9_]{3,60}$/.test(String(id || ''));
}

function sanitizeHexAccent(raw: unknown, fallback: string): string {
  const v = String(raw ?? '').trim();
  return /^#[0-9a-fA-F]{6}$/.test(v) ? v : fallback;
}

function sanitizeGuideSteps(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw
      .map((s) => String(s ?? '').trim().slice(0, 240))
      .filter((s) => s.length > 0)
      .slice(0, 10);
  }
  if (typeof raw === 'string') {
    return raw
      .split(/\r?\n/)
      .map((s) => s.trim().slice(0, 240))
      .filter((s) => s.length > 0)
      .slice(0, 10);
  }
  return [];
}

function sanitizeGuidePlacements(raw: unknown): VideoGuidePlacement[] {
  const validSet = new Set<string>(VALID_VIDEO_PLACEMENTS);
  const arr = Array.isArray(raw) ? raw : [];
  const clean = Array.from(
    new Set(
      arr
        .map((p) => String(p ?? '').trim())
        .filter((p): p is VideoGuidePlacement => validSet.has(p))
    )
  );
  return clean.length > 0 ? clean : ['guides'];
}

export function sanitizeCustomVideoGuidesMap(raw: unknown): CustomVideoGuidesMap {
  const clean: CustomVideoGuidesMap = {};
  if (!raw || typeof raw !== 'object') return clean;
  const catSet = new Set<string>(VALID_VIDEO_CATEGORIES);
  const iconSet = new Set<string>(VALID_VIDEO_ICONS);
  let count = 0;

  for (const [id, entry] of Object.entries(raw as Record<string, unknown>)) {
    if (count >= MAX_CUSTOM_VIDEO_GUIDES) break;
    if (!isValidCustomVideoGuideId(id) || !entry || typeof entry !== 'object') continue;
    const obj = entry as Record<string, unknown>;
    const title = typeof obj.title === 'string' ? obj.title.trim().slice(0, 120) : '';
    if (!title) continue;

    const shortTitle =
      typeof obj.shortTitle === 'string' && obj.shortTitle.trim()
        ? obj.shortTitle.trim().slice(0, 48)
        : title.slice(0, 32);
    const description =
      typeof obj.description === 'string' ? obj.description.trim().slice(0, 320) : '';
    const durationHint =
      typeof obj.durationHint === 'string' && obj.durationHint.trim()
        ? obj.durationHint.trim().slice(0, 20)
        : '';
    const category =
      typeof obj.category === 'string' && catSet.has(obj.category)
        ? (obj.category as VideoGuideCategory)
        : 'getting_started';
    const placements = sanitizeGuidePlacements(obj.placements);
    const steps = sanitizeGuideSteps(obj.steps);
    const icon =
      typeof obj.icon === 'string' && iconSet.has(obj.icon)
        ? (obj.icon as VideoGuideIconKey)
        : 'play_square';
    const orderRaw = Number(obj.order);
    const order =
      Number.isFinite(orderRaw) && orderRaw >= 1
        ? Math.floor(orderRaw)
        : VIDEO_GUIDE_CATALOG.length + count + 1;
    const rawUrl = typeof obj.youtubeUrl === 'string' ? obj.youtubeUrl : '';
    const normalizedUrl = normalizeYouTubeUrl(rawUrl);
    const customThumbnailUrl = sanitizeCustomThumbnailUrl(obj.customThumbnailUrl);

    const record: CustomVideoGuideRecord = {
      id,
      order,
      title,
      shortTitle,
      description,
      durationHint,
      category,
      placements,
      steps: steps.length > 0 ? steps : ['Watch the tutorial video above for the full walkthrough.'],
      icon,
      accentFrom: sanitizeHexAccent(obj.accentFrom, '#8B5CF6'),
      accentTo: sanitizeHexAccent(obj.accentTo, '#06B6D4'),
      isCustom: true,
      enabled: obj.enabled === true,
      youtubeUrl: normalizedUrl,
      createdAt:
        typeof obj.createdAt === 'string' && obj.createdAt.trim()
          ? obj.createdAt.trim()
          : new Date().toISOString(),
    };
    if (customThumbnailUrl) {
      record.customThumbnailUrl = customThumbnailUrl;
    }
    if (normalizedUrl && (obj.isShort === true || isYouTubeShortsUrl(rawUrl))) {
      record.isShort = true;
    }
    if (
      normalizedUrl &&
      typeof obj.verifiedStatus === 'string' &&
      VALID_VERIFIED_STATUSES.has(obj.verifiedStatus as VideoGuideVerificationStatus)
    ) {
      record.verifiedStatus = obj.verifiedStatus as VideoGuideVerificationStatus;
    }
    if (normalizedUrl && typeof obj.verifiedTitle === 'string' && obj.verifiedTitle.trim()) {
      record.verifiedTitle = obj.verifiedTitle.trim().slice(0, 140);
    }
    if (normalizedUrl && typeof obj.verifiedAuthorName === 'string' && obj.verifiedAuthorName.trim()) {
      record.verifiedAuthorName = obj.verifiedAuthorName.trim().slice(0, 80);
    }
    if (normalizedUrl && typeof obj.verifiedAuthorUrl === 'string' && obj.verifiedAuthorUrl.trim()) {
      const ch = normalizeYouTubeChannelUrl(obj.verifiedAuthorUrl);
      if (ch) record.verifiedAuthorUrl = ch;
    }
    if (normalizedUrl && typeof obj.verifiedAt === 'string' && obj.verifiedAt.trim()) {
      record.verifiedAt = obj.verifiedAt.trim();
    }
    if (typeof obj.updatedAt === 'string' && obj.updatedAt.trim()) {
      record.updatedAt = obj.updatedAt.trim();
    }
    clean[id] = record;
    count += 1;
  }
  return clean;
}

export function mergeVideoGuideEntries(
  stateMap: VideoGuidesStateMap | null | undefined,
  customGuidesMap?: CustomVideoGuidesMap | null
): VideoGuideEntry[] {
  const map = stateMap && typeof stateMap === 'object' ? stateMap : {};
  const builtIn: VideoGuideEntry[] = VIDEO_GUIDE_CATALOG.map((def) => {
    const saved = map[def.id];
    const enabled = Boolean(saved?.enabled === true);
    const rawSavedUrl = typeof saved?.youtubeUrl === 'string' ? saved.youtubeUrl : '';
    const youtubeUrl = normalizeYouTubeUrl(rawSavedUrl);
    const youtubeId = parseYouTubeVideoId(youtubeUrl);
    const isShort = Boolean(youtubeId && (saved?.isShort === true || isYouTubeShortsUrl(rawSavedUrl)));
    const customThumbnailUrl = sanitizeCustomThumbnailUrl(saved?.customThumbnailUrl) || null;
    const verifiedStatus: VideoGuideVerificationStatus =
      youtubeId && saved?.verifiedStatus && VALID_VERIFIED_STATUSES.has(saved.verifiedStatus)
        ? saved.verifiedStatus
        : 'unverified';
    const verifiedTitle =
      youtubeId && typeof saved?.verifiedTitle === 'string' && saved.verifiedTitle.trim()
        ? saved.verifiedTitle.trim().slice(0, 140)
        : null;
    const verifiedAuthorName =
      youtubeId && typeof saved?.verifiedAuthorName === 'string' && saved.verifiedAuthorName.trim()
        ? saved.verifiedAuthorName.trim().slice(0, 80)
        : null;
    const verifiedAuthorUrl =
      youtubeId && typeof saved?.verifiedAuthorUrl === 'string' && saved.verifiedAuthorUrl.trim()
        ? normalizeYouTubeChannelUrl(saved.verifiedAuthorUrl) || null
        : null;
    const verifiedAt =
      youtubeId && typeof saved?.verifiedAt === 'string' && saved.verifiedAt.trim()
        ? saved.verifiedAt.trim()
        : null;
    const title =
      typeof saved?.title === 'string' && saved.title.trim().length > 0
        ? saved.title.trim().slice(0, 120)
        : def.title;
    const description =
      typeof saved?.description === 'string' && saved.description.trim().length > 0
        ? saved.description.trim().slice(0, 320)
        : def.description;
    const durationHint =
      typeof saved?.durationHint === 'string' && saved.durationHint.trim().length > 0
        ? saved.durationHint.trim().slice(0, 20)
        : def.durationHint;
    const updatedAt = typeof saved?.updatedAt === 'string' && saved.updatedAt ? saved.updatedAt : null;

    return {
      ...def,
      title,
      description,
      durationHint,
      enabled,
      youtubeUrl,
      youtubeId,
      isShort,
      customThumbnailUrl,
      verifiedStatus,
      verifiedTitle,
      verifiedAuthorName,
      verifiedAuthorUrl,
      verifiedAt,
      updatedAt,
    };
  });

  const customList: VideoGuideEntry[] = [];
  if (customGuidesMap && typeof customGuidesMap === 'object') {
    for (const saved of Object.values(customGuidesMap)) {
      if (!saved || typeof saved !== 'object' || !isValidCustomVideoGuideId(saved.id)) continue;
      const rawSavedUrl = typeof saved.youtubeUrl === 'string' ? saved.youtubeUrl : '';
      const youtubeUrl = normalizeYouTubeUrl(rawSavedUrl);
      const youtubeId = parseYouTubeVideoId(youtubeUrl);
      const isShort = Boolean(youtubeId && (saved.isShort === true || isYouTubeShortsUrl(rawSavedUrl)));
      const customThumbnailUrl = sanitizeCustomThumbnailUrl(saved.customThumbnailUrl) || null;
      const verifiedStatus: VideoGuideVerificationStatus =
        youtubeId && saved.verifiedStatus && VALID_VERIFIED_STATUSES.has(saved.verifiedStatus)
          ? saved.verifiedStatus
          : 'unverified';
      customList.push({
        id: saved.id,
        order: saved.order,
        title: saved.title,
        shortTitle: saved.shortTitle,
        description: saved.description,
        durationHint: saved.durationHint,
        category: saved.category,
        placements: saved.placements,
        steps: saved.steps,
        icon: saved.icon,
        accentFrom: saved.accentFrom,
        accentTo: saved.accentTo,
        isCustom: true,
        enabled: saved.enabled === true,
        youtubeUrl,
        youtubeId,
        isShort,
        customThumbnailUrl,
        verifiedStatus,
        verifiedTitle: youtubeId && saved.verifiedTitle ? saved.verifiedTitle : null,
        verifiedAuthorName: youtubeId && saved.verifiedAuthorName ? saved.verifiedAuthorName : null,
        verifiedAuthorUrl: youtubeId && saved.verifiedAuthorUrl ? saved.verifiedAuthorUrl : null,
        verifiedAt: youtubeId && saved.verifiedAt ? saved.verifiedAt : null,
        updatedAt: saved.updatedAt ?? saved.createdAt ?? null,
      });
    }
  }

  return [...builtIn, ...customList].sort((a, b) => a.order - b.order);
}

export function getAllEnabledGuides(guides: readonly VideoGuideEntry[]): VideoGuideEntry[] {
  return guides.filter((g) => g.enabled === true).sort((a, b) => a.order - b.order);
}

export function getEnabledGuidesForPlacement(
  guides: readonly VideoGuideEntry[],
  placement: VideoGuidePlacement
): VideoGuideEntry[] {
  return guides
    .filter((g) => g.enabled === true && g.placements.includes(placement))
    .sort((a, b) => a.order - b.order);
}

export function sanitizeVideoGuidesStateMap(raw: unknown): VideoGuidesStateMap {
  const clean: VideoGuidesStateMap = {};
  if (!raw || typeof raw !== 'object') return clean;
  for (const [id, entry] of Object.entries(raw as Record<string, unknown>)) {
    if (!VIDEO_GUIDE_IDS.has(id) || !entry || typeof entry !== 'object') continue;
    const obj = entry as Record<string, unknown>;
    const rawUrl = typeof obj.youtubeUrl === 'string' ? obj.youtubeUrl : '';
    const normalizedUrl = normalizeYouTubeUrl(rawUrl);
    const record: VideoGuidesStateMap[string] = {
      enabled: obj.enabled === true,
      youtubeUrl: normalizedUrl,
    };
    const customThumb = sanitizeCustomThumbnailUrl(obj.customThumbnailUrl);
    if (customThumb) {
      record.customThumbnailUrl = customThumb;
    }
    if (normalizedUrl && (obj.isShort === true || isYouTubeShortsUrl(rawUrl))) {
      record.isShort = true;
    }
    if (
      normalizedUrl &&
      typeof obj.verifiedStatus === 'string' &&
      VALID_VERIFIED_STATUSES.has(obj.verifiedStatus as VideoGuideVerificationStatus)
    ) {
      record.verifiedStatus = obj.verifiedStatus as VideoGuideVerificationStatus;
    }
    if (normalizedUrl && typeof obj.verifiedTitle === 'string' && obj.verifiedTitle.trim()) {
      record.verifiedTitle = obj.verifiedTitle.trim().slice(0, 140);
    }
    if (normalizedUrl && typeof obj.verifiedAuthorName === 'string' && obj.verifiedAuthorName.trim()) {
      record.verifiedAuthorName = obj.verifiedAuthorName.trim().slice(0, 80);
    }
    if (normalizedUrl && typeof obj.verifiedAuthorUrl === 'string' && obj.verifiedAuthorUrl.trim()) {
      const ch = normalizeYouTubeChannelUrl(obj.verifiedAuthorUrl);
      if (ch) record.verifiedAuthorUrl = ch;
    }
    if (normalizedUrl && typeof obj.verifiedAt === 'string' && obj.verifiedAt.trim()) {
      record.verifiedAt = obj.verifiedAt.trim();
    }
    if (typeof obj.title === 'string' && obj.title.trim()) {
      record.title = obj.title.trim().slice(0, 120);
    }
    if (typeof obj.description === 'string' && obj.description.trim()) {
      record.description = obj.description.trim().slice(0, 320);
    }
    if (typeof obj.durationHint === 'string' && obj.durationHint.trim()) {
      record.durationHint = obj.durationHint.trim().slice(0, 20);
    }
    if (typeof obj.updatedAt === 'string' && obj.updatedAt.trim()) {
      record.updatedAt = obj.updatedAt.trim();
    }
    clean[id] = record;
  }
  return clean;
}
