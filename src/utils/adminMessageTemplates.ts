import {
  DEFAULT_PUBLIC_SITE_URL,
  isHiddenRailwayOrigin,
  replaceHiddenRailwayUrlsInText,
} from './branding.ts';

export type TemplateLinkKey =
  | 'signin'
  | 'pair'
  | 'subscription'
  | 'groups'
  | 'automation'
  | 'autoreply'
  | 'security'
  | 'vault'
  | 'channel_check'
  | 'settings'
  | 'notifications'
  | 'admin'
  | 'company'
  | 'none';

export type TemplateCategoryId =
  | 'active_not_connected'
  | 'verification'
  | 'subscription'
  | 'payments'
  | 'connection'
  | 'onboarding'
  | 'updates'
  | 'features'
  | 'account'
  | 'saved';

export type TemplateTone = 'friendly' | 'urgent' | 'info' | 'promo' | 'support';

export interface AppDeepLinkMeta {
  key: TemplateLinkKey;
  label: string;
  shortLabel: string;
  path: string;
  description: string;
  ctaText: string;
}

export interface AdminMessageTemplate {
  id: string;
  title: string;
  category: Exclude<TemplateCategoryId, 'saved'>;
  tone: TemplateTone;
  linkKey: TemplateLinkKey;
  /** Message body without the trailing link (link is auto-appended cleanly). */
  body: string;
  /** Optional hint for matching user filter in Admin Panel. */
  suggestedFilter?: 'all' | 'unverified' | 'active_not_connected' | 'expired' | 'suspended' | 'connected';
  isCustom?: boolean;
  createdAt?: string;
  linkReason?: string;
}

export interface GeneratedTemplateDraft {
  title: string;
  category: Exclude<TemplateCategoryId, 'saved'>;
  tone: TemplateTone;
  linkKey: TemplateLinkKey;
  linkReason: string;
  body: string;
}

export const TEMPLATE_LINK_KEYS: readonly TemplateLinkKey[] = [
  'signin',
  'pair',
  'subscription',
  'groups',
  'automation',
  'autoreply',
  'security',
  'vault',
  'channel_check',
  'settings',
  'notifications',
  'admin',
  'company',
  'none',
] as const;

export const APP_DEEP_LINKS: Record<TemplateLinkKey, AppDeepLinkMeta> = {
  signin: {
    key: 'signin',
    label: 'Sign In / Dashboard',
    shortLabel: 'Sign In',
    path: '/',
    description: 'Home, login, sign-up, and email verification screen.',
    ctaText: 'Sign in here',
  },
  pair: {
    key: 'pair',
    label: 'Pair / Connect Bot',
    shortLabel: 'Pair Bot',
    path: '/p',
    description: 'Link WhatsApp with pairing code or QR, or reconnect saved session.',
    ctaText: 'Connect your bot here',
  },
  subscription: {
    key: 'subscription',
    label: 'Subscription & Payments',
    shortLabel: 'Subscription',
    path: '/s',
    description: 'View plans, renew licence, pay via transfer, or redeem a licence code.',
    ctaText: 'Open Subscription here',
  },
  groups: {
    key: 'groups',
    label: 'Groups & TagAll',
    shortLabel: 'Groups',
    path: '/g',
    description: 'Manage WhatsApp groups, auto-react, greetings, and TagAll.',
    ctaText: 'Open Groups here',
  },
  automation: {
    key: 'automation',
    label: 'Status & Automation',
    shortLabel: 'Automation',
    path: '/u',
    description: 'Auto-view/like status, scheduled statuses, anti-delete, anti-edit, channels.',
    ctaText: 'Open Automation here',
  },
  autoreply: {
    key: 'autoreply',
    label: 'Auto-Reply Rules',
    shortLabel: 'Auto-Reply',
    path: '/a',
    description: 'Create smart automatic replies for incoming messages.',
    ctaText: 'Open Auto-Reply here',
  },
  security: {
    key: 'security',
    label: 'Group Security',
    shortLabel: 'Security',
    path: '/sec',
    description: 'Anti-link, anti-spam, warnings, and group moderation settings.',
    ctaText: 'Open Group Security here',
  },
  vault: {
    key: 'vault',
    label: 'View-Once Vault',
    shortLabel: 'Vault',
    path: '/v',
    description: 'View saved/decrypted View-Once photos, videos, and voice notes.',
    ctaText: 'Open your Vault here',
  },
  channel_check: {
    key: 'channel_check',
    label: 'Channel Check',
    shortLabel: 'Channels',
    path: '/c',
    description: 'Inspect and verify WhatsApp channel links.',
    ctaText: 'Open Channel Check here',
  },
  settings: {
    key: 'settings',
    label: 'Settings & Backups',
    shortLabel: 'Settings',
    path: '/set',
    description: 'Session backups, device profile, push alerts, and account settings.',
    ctaText: 'Open Settings here',
  },
  notifications: {
    key: 'notifications',
    label: 'Notifications & Updates',
    shortLabel: 'Updates',
    path: '/n',
    description: 'Announcements, new updates, promo alerts, and account notices.',
    ctaText: 'Check updates here',
  },
  admin: {
    key: 'admin',
    label: 'Admin Console',
    shortLabel: 'Admin',
    path: '/adm',
    description: 'Manage users, orders, licences, pricing plans, and system usage.',
    ctaText: 'Open Admin Console here',
  },
  company: {
    key: 'company',
    label: 'Company Hub',
    shortLabel: 'Company',
    path: '/co',
    description: 'Customer recovery, reminders, messaging, broadcasts, and templates.',
    ctaText: 'Open Company Hub here',
  },
  none: {
    key: 'none',
    label: 'No Link',
    shortLabel: 'No Link',
    path: '',
    description: 'Do not append any link automatically.',
    ctaText: '',
  },
};

export const TEMPLATE_CATEGORIES: ReadonlyArray<{
  id: TemplateCategoryId;
  label: string;
}> = [
  { id: 'saved', label: 'My Saved' },
  { id: 'active_not_connected', label: 'Active · Not Connected' },
  { id: 'verification', label: 'Verify Email' },
  { id: 'subscription', label: 'Subscription & Expiry' },
  { id: 'payments', label: 'Payments' },
  { id: 'connection', label: 'Connection & Reconnect' },
  { id: 'onboarding', label: 'Sign In & Welcome' },
  { id: 'updates', label: 'Updates & Seasons' },
  { id: 'features', label: 'Feature Tips' },
  { id: 'account', label: 'Account & Support' },
];

export const VALID_TEMPLATE_CATEGORY_IDS: readonly Exclude<TemplateCategoryId, 'saved'>[] = [
  'active_not_connected',
  'verification',
  'subscription',
  'payments',
  'connection',
  'onboarding',
  'updates',
  'features',
  'account',
] as const;

export function sanitizeTemplateLinkKey(raw: unknown): TemplateLinkKey {
  if (typeof raw === 'string' && raw in APP_DEEP_LINKS) {
    return raw as TemplateLinkKey;
  }
  return 'signin';
}

export function sanitizeTemplateCategory(raw: unknown): Exclude<TemplateCategoryId, 'saved'> {
  if (
    typeof raw === 'string' &&
    (VALID_TEMPLATE_CATEGORY_IDS as readonly string[]).includes(raw)
  ) {
    return raw as Exclude<TemplateCategoryId, 'saved'>;
  }
  return 'updates';
}

export function sanitizeTemplateTone(raw: unknown): TemplateTone {
  if (
    raw === 'friendly' ||
    raw === 'urgent' ||
    raw === 'info' ||
    raw === 'promo' ||
    raw === 'support'
  ) {
    return raw;
  }
  return 'info';
}

export function resolveBaseSiteUrl(overrideBaseUrl?: string | null): string {
  const raw = (overrideBaseUrl || '').trim().replace(/\/+$/, '');
  if (raw && /^https?:\/\//i.test(raw) && !isHiddenRailwayOrigin(raw)) {
    return raw;
  }
  if (typeof window !== 'undefined' && window.location?.origin) {
    const origin = window.location.origin.replace(/\/+$/, '');
    if (/^https?:\/\//i.test(origin) && !isHiddenRailwayOrigin(origin)) {
      return origin;
    }
  }
  return DEFAULT_PUBLIC_SITE_URL;
}

export function resolveAppLinkUrl(linkKey: TemplateLinkKey, baseUrl?: string | null): string {
  if (linkKey === 'none') return '';
  const meta = APP_DEEP_LINKS[linkKey] ?? APP_DEEP_LINKS.signin;
  return `${resolveBaseSiteUrl(baseUrl)}${meta.path}`;
}

/**
 * Strips any previously auto-appended PHANTOM link footer line so switching templates
 * or changing the auto-link dropdown updates the link cleanly without duplicates.
 */
export function stripTrailingAutoLink(text: string): string {
  const lines = String(text || '').trimEnd().split('\n');
  if (lines.length === 0) return '';
  const allCtas = Object.values(APP_DEEP_LINKS)
    .map((l) => l.ctaText)
    .filter(Boolean);
  // Remove trailing auto-link line like "Connect your bot here: https://..." or bare URL
  let end = lines.length;
  while (end > 0) {
    const trimmed = lines[end - 1].trim();
    if (!trimmed) {
      end -= 1;
      continue;
    }
    const matchesCta = allCtas.some(
      (cta) => trimmed.startsWith(`${cta}: http://`) || trimmed.startsWith(`${cta}: https://`)
    );
    const isBareAutoLink =
      /^https?:\/\/[^\s]+(?:\/\?tab=[a-z_]+|\/(?:d|p|g|u|a|sec|v|c|s|set|n|adm|co)|\/h\/[a-z0-9]{6,12}|\/)?$/i.test(
        trimmed
      );
    const isLinkPlaceholderLine = allCtas.some((cta) => trimmed === `${cta}: {link}`);
    if (matchesCta || isLinkPlaceholderLine || (end === lines.length && isBareAutoLink)) {
      end -= 1;
      continue;
    }
    break;
  }
  return lines.slice(0, end).join('\n').trimEnd();
}

/**
 * Appends (or swaps) the exact verified app deep link for a template or custom message.
 */
export function composeMessageWithLink(
  body: string,
  linkKey: TemplateLinkKey,
  baseUrl?: string | null
): string {
  const cleaned = replaceHiddenRailwayUrlsInText(stripTrailingAutoLink(body));
  if (!cleaned) return '';
  if (linkKey === 'none') {
    return cleaned;
  }
  const url = resolveAppLinkUrl(linkKey, baseUrl);
  const meta = APP_DEEP_LINKS[linkKey] ?? APP_DEEP_LINKS.signin;
  if (cleaned.includes('{link}')) {
    return cleaned.replace(/\{link\}/gi, url);
  }
  if (cleaned.includes(url)) {
    return cleaned;
  }
  return `${cleaned}\n\n${meta.ctaText}: ${url}`;
}

export const BUILT_IN_ADMIN_TEMPLATES: readonly AdminMessageTemplate[] = [
  // ==================== ACTIVE LICENSE · NOT CONNECTED (7) ====================
  {
    id: 'active_nc_friendly',
    title: 'Active · Ready to Link',
    category: 'active_not_connected',
    tone: 'friendly',
    linkKey: 'pair',
    suggestedFilter: 'active_not_connected',
    body: 'Hi {name}, your PHANTOM licence is active, but your WhatsApp bot is not connected yet! Link it in under 1 minute using your pairing code so you can start enjoying all features right away.',
  },
  {
    id: 'active_nc_unused_days',
    title: "Don't Waste Active Days",
    category: 'active_not_connected',
    tone: 'urgent',
    linkKey: 'pair',
    suggestedFilter: 'active_not_connected',
    body: 'Hi {name}, quick heads-up — your PHANTOM subscription is running right now, but your WhatsApp is still unlinked. Connect your bot now so your paid days don\'t go to waste!',
  },
  {
    id: 'active_nc_step_by_step',
    title: 'Easy 3-Step Pairing Guide',
    category: 'active_not_connected',
    tone: 'info',
    linkKey: 'pair',
    suggestedFilter: 'active_not_connected',
    body: 'Hi {name}, you already have an active PHANTOM plan! To connect your WhatsApp:\n1. Open the link below\n2. Tap "Get Pairing Code" with your WhatsApp number\n3. On WhatsApp → Linked Devices → Link with phone number, enter the code\n\nTakes less than 60 seconds!',
  },
  {
    id: 'active_nc_phone_dead_info',
    title: 'Link Once · Runs Even If Phone Dies',
    category: 'active_not_connected',
    tone: 'promo',
    linkKey: 'pair',
    suggestedFilter: 'active_not_connected',
    body: 'Hi {name}, your PHANTOM licence is active and waiting! Once you link your WhatsApp, your bot stays on the server and automatically reconnects in the background — even if your phone dies or goes offline, without you opening the website.',
  },
  {
    id: 'active_nc_restore_saved',
    title: 'Reconnect Saved Session',
    category: 'active_not_connected',
    tone: 'info',
    linkKey: 'pair',
    suggestedFilter: 'active_not_connected',
    body: 'Hi {name}, your PHANTOM licence is active, but your bot is currently offline. Open the Pair / Connect page and tap Reconnect to bring your session right back online.',
  },
  {
    id: 'active_nc_need_help',
    title: 'Need Help Pairing?',
    category: 'active_not_connected',
    tone: 'support',
    linkKey: 'pair',
    suggestedFilter: 'active_not_connected',
    body: 'Hi {name}, I noticed your PHANTOM licence is active but your WhatsApp isn\'t linked yet. Reply to this message if you hit any issue while linking — I\'ll help you get connected fast! You can also try the link below.',
  },
  {
    id: 'active_nc_qr_tip',
    title: 'Try QR or Pairing Code',
    category: 'active_not_connected',
    tone: 'friendly',
    linkKey: 'pair',
    suggestedFilter: 'active_not_connected',
    body: 'Hi {name}, still haven\'t connected your active PHANTOM bot? You can use either the 8-digit pairing code (works right from your phone) or scan the QR code from another screen. Tap below to get started!',
  },

  // ==================== EMAIL VERIFICATION (5) ====================
  {
    id: 'verify_standard',
    title: 'Verify Your Email',
    category: 'verification',
    tone: 'info',
    linkKey: 'signin',
    suggestedFilter: 'unverified',
    body: 'Hi {name}, you have not verified your email ({email}) for your PHANTOM account yet. Please check your inbox or Spam folder, click the verification link, and tap "I\'ve Verified — Check Now" to unlock linking and your 30-min free trial!',
  },
  {
    id: 'verify_spam_tip',
    title: 'Check Spam Folder',
    category: 'verification',
    tone: 'friendly',
    linkKey: 'signin',
    suggestedFilter: 'unverified',
    body: 'Hi {name}, just a quick tip — your PHANTOM verification email for {email} might have landed in your Spam or Junk folder. Open it, tap the link to verify, and you\'re ready to start your free trial!',
  },
  {
    id: 'verify_trial_unlock',
    title: 'Unlock 30-Min Free Trial',
    category: 'verification',
    tone: 'promo',
    linkKey: 'signin',
    suggestedFilter: 'unverified',
    body: 'Hi {name}, your 30-minute PHANTOM free trial is waiting for you! All that\'s left is verifying {email}. Verify now and connect your WhatsApp bot to test View-Once Vault, Auto-Status, Auto-Reply, and more.',
  },
  {
    id: 'verify_almost_done',
    title: 'One Step Left',
    category: 'verification',
    tone: 'friendly',
    linkKey: 'signin',
    suggestedFilter: 'unverified',
    body: 'Hi {name}, your PHANTOM account is 99% ready! Sign in, confirm your email ({email}), and tap resend if you need a fresh verification link.',
  },
  {
    id: 'verify_final_nudge',
    title: 'Friendly Final Reminder',
    category: 'verification',
    tone: 'urgent',
    linkKey: 'signin',
    suggestedFilter: 'unverified',
    body: 'Hi {name}, your PHANTOM account ({email}) is still unverified, so your bot features are locked. Please take 15 seconds to verify today so you don\'t miss out — reply here if you need help!',
  },

  // ==================== SUBSCRIPTION, TRIAL & EXPIRY (8) ====================
  {
    id: 'sub_expired',
    title: 'Licence Expired',
    category: 'subscription',
    tone: 'urgent',
    linkKey: 'subscription',
    suggestedFilter: 'expired',
    body: 'Hi {name}, your PHANTOM bot licence has expired and your bot is currently paused. Renew anytime on the Subscription page and your bot will resume automatically without needing to re-pair!',
  },
  {
    id: 'sub_expiring_soon_3d',
    title: 'Expiring in 3 Days',
    category: 'subscription',
    tone: 'info',
    linkKey: 'subscription',
    suggestedFilter: 'connected',
    body: 'Hi {name}, heads-up! Your PHANTOM bot licence is expiring in about 3 days. Renew early so your WhatsApp automation, View-Once Vault, and anti-delete keep running with zero downtime.',
  },
  {
    id: 'sub_expiring_today',
    title: 'Expiring Today / Tomorrow',
    category: 'subscription',
    tone: 'urgent',
    linkKey: 'subscription',
    suggestedFilter: 'connected',
    body: 'Hi {name}, your PHANTOM licence expires very soon! Top up now to keep your bot online 24/7 with no interruption to your groups or status automation.',
  },
  {
    id: 'sub_trial_expired',
    title: 'Free Trial Ended',
    category: 'subscription',
    tone: 'friendly',
    linkKey: 'subscription',
    suggestedFilter: 'expired',
    body: 'Hi {name}, hope you enjoyed your PHANTOM free trial! Ready to keep your WhatsApp bot running 24/7? Pick any affordable plan below — your settings and session are already saved.',
  },
  {
    id: 'sub_trial_ending',
    title: 'Trial Ending Soon',
    category: 'subscription',
    tone: 'info',
    linkKey: 'subscription',
    suggestedFilter: 'connected',
    body: 'Hi {name}, your PHANTOM free trial is wrapping up soon! If you\'re loving the bot, grab a plan below to keep everything running seamlessly.',
  },
  {
    id: 'sub_winback',
    title: 'We Miss You — Come Back',
    category: 'subscription',
    tone: 'promo',
    linkKey: 'subscription',
    suggestedFilter: 'expired',
    body: 'Hi {name}, it\'s been a while since your PHANTOM bot was active! We\'ve added new upgrades, faster auto-reconnect, and smoother controls. Renew today and jump right back in!',
  },
  {
    id: 'sub_upgrade_lifetime',
    title: 'Upgrade to Lifetime / Longer Plan',
    category: 'subscription',
    tone: 'promo',
    linkKey: 'subscription',
    suggestedFilter: 'connected',
    body: 'Hi {name}, tired of renewing every few days? Save more by upgrading to a longer plan or Lifetime access on PHANTOM — one payment, zero stress, always-on bot!',
  },
  {
    id: 'sub_redeem_code',
    title: 'Redeem Licence Code',
    category: 'subscription',
    tone: 'info',
    linkKey: 'subscription',
    suggestedFilter: 'all',
    body: 'Hi {name}, if you already received a PHANTOM licence code, open the Subscription page, paste it into the Redeem Licence box, and your bot time activates instantly!',
  },

  // ==================== PAYMENTS & ORDERS (4) ====================
  {
    id: 'pay_approved',
    title: 'Payment Approved',
    category: 'payments',
    tone: 'friendly',
    linkKey: 'pair',
    suggestedFilter: 'all',
    body: 'Hi {name}, great news! Your PHANTOM payment has been approved and your licence is now ACTIVE. If your bot isn\'t connected yet, open the link below to connect right away.',
  },
  {
    id: 'pay_pending_review',
    title: 'Payment Under Review',
    category: 'payments',
    tone: 'info',
    linkKey: 'subscription',
    suggestedFilter: 'all',
    body: 'Hi {name}, we received your PHANTOM payment submission and we\'re verifying it right now. You\'ll get notified as soon as it\'s approved — thank you for your patience!',
  },
  {
    id: 'pay_rejected_resubmit',
    title: 'Payment Issue — Resubmit',
    category: 'payments',
    tone: 'urgent',
    linkKey: 'subscription',
    suggestedFilter: 'all',
    body: 'Hi {name}, we couldn\'t verify your recent PHANTOM transfer yet. Please double-check the sender name, amount, and transaction reference, then resubmit on the Subscription page (or reply here with your receipt!).',
  },
  {
    id: 'pay_opay_window',
    title: 'Payment Window Reminder',
    category: 'payments',
    tone: 'info',
    linkKey: 'subscription',
    suggestedFilter: 'all',
    body: 'Hi {name}, remember each PHANTOM OPay payment order has a 5-minute transfer window. If your order expired before you finished paying, just start a fresh order on the Subscription page!',
  },

  // ==================== CONNECTION & AUTO-RECONNECT (6) ====================
  {
    id: 'conn_unlinked_401',
    title: 'Session Unlinked (Re-Pair)',
    category: 'connection',
    tone: 'urgent',
    linkKey: 'pair',
    suggestedFilter: 'active_not_connected',
    body: 'Hi {name}, WhatsApp unlinked PHANTOM from your phone\'s Linked Devices list (error 401). Don\'t worry — all your settings and licence time are safe! Just pair again below to come right back online.',
  },
  {
    id: 'conn_auto_reconnect_dead_phone',
    title: 'Phone Dead? Bot Auto-Reconnects',
    category: 'connection',
    tone: 'info',
    linkKey: 'pair',
    suggestedFilter: 'all',
    body: 'Hi {name}, quick reassurance: PHANTOM keeps your encrypted WhatsApp session on the server and automatically reconnects in the background — even when your phone dies or loses signal. You do NOT need to keep the website open!',
  },
  {
    id: 'conn_back_online',
    title: 'Bot Back Online',
    category: 'connection',
    tone: 'friendly',
    linkKey: 'pair',
    suggestedFilter: 'connected',
    body: 'Hi {name}, good news! Your PHANTOM bot is back online and running smoothly. No action needed — check your dashboard anytime to view status or adjust features.',
  },
  {
    id: 'conn_wa_outage',
    title: 'Temporary WhatsApp Interruption',
    category: 'connection',
    tone: 'info',
    linkKey: 'pair',
    suggestedFilter: 'all',
    body: 'Hi {name}, WhatsApp briefly reset some connections, and our server is automatically reconnecting saved bots in the background. Your session keys are completely safe — no need to re-pair!',
  },
  {
    id: 'conn_session_backup',
    title: 'Backup Your Session Safely',
    category: 'connection',
    tone: 'info',
    linkKey: 'settings',
    suggestedFilter: 'connected',
    body: 'Hi {name}, want extra peace of mind? You can check your encrypted session backup and device settings anytime in the Settings hub so your bot always recovers quickly.',
  },
  {
    id: 'conn_replaced_440',
    title: 'Another Session Took Over',
    category: 'connection',
    tone: 'info',
    linkKey: 'pair',
    suggestedFilter: 'active_not_connected',
    body: 'Hi {name}, another WhatsApp Web session briefly replaced your PHANTOM bot connection. PHANTOM automatically waits and reconnects — tap below if you\'d like to check your live status.',
  },

  // ==================== SIGN IN & ONBOARDING (4) ====================
  {
    id: 'onboard_welcome',
    title: 'Welcome to PHANTOM',
    category: 'onboarding',
    tone: 'friendly',
    linkKey: 'signin',
    suggestedFilter: 'all',
    body: 'Hi {name}, welcome to PHANTOM! 🎉 You now have access to powerful WhatsApp automation — View-Once Vault, Auto-Status, Anti-Delete, Anti-Edit, Group Security, and Auto-Reply. Sign in below to get started!',
  },
  {
    id: 'onboard_signin_link',
    title: 'Quick Sign-In Link',
    category: 'onboarding',
    tone: 'info',
    linkKey: 'signin',
    suggestedFilter: 'all',
    body: 'Hi {name}, here is your direct PHANTOM sign-in link! Log in with {email} to check your bot status, manage features, or renew your subscription anytime.',
  },
  {
    id: 'onboard_3step_start',
    title: '3-Step Quick Start',
    category: 'onboarding',
    tone: 'friendly',
    linkKey: 'pair',
    suggestedFilter: 'all',
    body: 'Hi {name}, getting started on PHANTOM takes just 3 quick steps:\n1. Verify your email\n2. Activate your free trial or a plan\n3. Link your WhatsApp using your pairing code\n\nTap below whenever you\'re ready!',
  },
  {
    id: 'onboard_never_linked',
    title: "Haven't Tried Your Bot Yet?",
    category: 'onboarding',
    tone: 'friendly',
    linkKey: 'pair',
    suggestedFilter: 'all',
    body: 'Hi {name}, we saw you created a PHANTOM account ({email}) but haven\'t linked your WhatsApp yet! It only takes a minute to try — tap below to link and watch the magic happen.',
  },

  // ==================== UPDATES & SEASONS (6) ====================
  {
    id: 'upd_new_update',
    title: 'New Update Available',
    category: 'updates',
    tone: 'promo',
    linkKey: 'notifications',
    suggestedFilter: 'all',
    body: 'Hi {name}, a brand-new PHANTOM update is LIVE! 🚀 We\'ve rolled out upgrades, smoother performance, and fresh improvements across the console. Open the dashboard to check out what\'s new!',
  },
  {
    id: 'upd_easter_special',
    title: 'Easter Update & Wishes',
    category: 'updates',
    tone: 'promo',
    linkKey: 'subscription',
    suggestedFilter: 'all',
    body: 'Hi {name}, Happy Easter from PHANTOM! 🐣✨ To celebrate the season, we\'ve pushed a fresh Easter update for everyone. Check out the dashboard and grab your plan while the celebration is live!',
  },
  {
    id: 'upd_holiday_promo',
    title: 'Seasonal Promo Discount',
    category: 'updates',
    tone: 'promo',
    linkKey: 'subscription',
    suggestedFilter: 'all',
    body: 'Hi {name}, our special seasonal promo is LIVE right now on PHANTOM! 🎁 Enjoy discounted pricing across subscription plans for a limited time — no coupon needed, discount applies automatically!',
  },
  {
    id: 'upd_maintenance',
    title: 'Quick Maintenance Heads-Up',
    category: 'updates',
    tone: 'info',
    linkKey: 'notifications',
    suggestedFilter: 'all',
    body: 'Hi {name}, we\'re rolling out a quick server upgrade on PHANTOM. Your bot may pause for a few seconds and will reconnect automatically once done — all your sessions and settings are safely backed up!',
  },
  {
    id: 'upd_feature_spotlight',
    title: 'Feature Spotlight',
    category: 'updates',
    tone: 'promo',
    linkKey: 'automation',
    suggestedFilter: 'connected',
    body: 'Hi {name}, have you tried the latest automation upgrades on PHANTOM? Auto-Status viewing & reactions, Scheduled Status posts, Anti-Delete, and Anti-Edit are all ready to toggle with one tap!',
  },
  {
    id: 'upd_general_announcement',
    title: 'Important Announcement',
    category: 'updates',
    tone: 'info',
    linkKey: 'notifications',
    suggestedFilter: 'all',
    body: 'Hi {name}, we just posted an important PHANTOM announcement in your Notification Center. Open the link below so you don\'t miss it!',
  },

  // ==================== FEATURES & TIPS (4) ====================
  {
    id: 'feat_status_auto',
    title: 'Try Status Automation',
    category: 'features',
    tone: 'friendly',
    linkKey: 'automation',
    suggestedFilter: 'connected',
    body: 'Hi {name}, pro tip: inside PHANTOM\'s Automation tab you can turn on Auto-View Status, Auto-Like Status, and even schedule status posts ahead of time — all running automatically in the background!',
  },
  {
    id: 'feat_vault',
    title: 'View-Once Vault Tip',
    category: 'features',
    tone: 'friendly',
    linkKey: 'vault',
    suggestedFilter: 'connected',
    body: 'Hi {name}, remember you can view and save decrypted View-Once photos, videos, and voice notes straight from your private PHANTOM Vault anytime!',
  },
  {
    id: 'feat_group_security',
    title: 'Protect Your Groups',
    category: 'features',
    tone: 'info',
    linkKey: 'security',
    suggestedFilter: 'connected',
    body: 'Hi {name}, running WhatsApp groups? Turn on Anti-Link, Anti-Spam, auto warnings, and welcome/goodbye messages inside Group Security to keep your groups clean automatically!',
  },
  {
    id: 'feat_autoreply',
    title: 'Set Up Auto-Reply',
    category: 'features',
    tone: 'friendly',
    linkKey: 'autoreply',
    suggestedFilter: 'connected',
    body: 'Hi {name}, busy or offline? Set up custom keyword rules in PHANTOM Auto-Reply so your WhatsApp answers customers and friends automatically while you rest!',
  },

  // ==================== ACCOUNT & SUPPORT (4) ====================
  {
    id: 'acc_suspended',
    title: 'Account Suspended Notice',
    category: 'account',
    tone: 'urgent',
    linkKey: 'signin',
    suggestedFilter: 'suspended',
    body: 'Hi {name}, your PHANTOM account ({email}) has been temporarily suspended. Please sign in to check the reason or reply directly to this message to resolve it with support.',
  },
  {
    id: 'acc_reinstated',
    title: 'Account Reinstated',
    category: 'account',
    tone: 'friendly',
    linkKey: 'pair',
    suggestedFilter: 'all',
    body: 'Hi {name}, good news! Your PHANTOM account has been reinstated and is active again. Sign in and reconnect your bot below whenever you\'re ready!',
  },
  {
    id: 'acc_checkin_feedback',
    title: 'Quick Check-In & Feedback',
    category: 'account',
    tone: 'support',
    linkKey: 'settings',
    suggestedFilter: 'connected',
    body: 'Hi {name}, checking in from PHANTOM! How is your bot running for you? Reply with any feature you\'d love us to add or anything we can improve — we read every message!',
  },
  {
    id: 'acc_support_followup',
    title: 'Support Follow-Up',
    category: 'account',
    tone: 'support',
    linkKey: 'signin',
    suggestedFilter: 'all',
    body: 'Hi {name}, just following up on your PHANTOM account to make sure everything is working smoothly. Let me know right here if you need any assistance!',
  },
];

export function formatCategoryLabel(category: TemplateCategoryId): string {
  return TEMPLATE_CATEGORIES.find((c) => c.id === category)?.label ?? 'Templates';
}

export function getToneBadgeClasses(tone: TemplateTone): string {
  switch (tone) {
    case 'urgent':
      return 'bg-rose-500/12 border-rose-500/35 text-rose-200 hover:bg-rose-500/22';
    case 'promo':
      return 'bg-[#8B5CF6]/15 border-[#8B5CF6]/35 text-[#DDD6FE] hover:bg-[#8B5CF6]/25';
    case 'support':
      return 'bg-emerald-500/12 border-emerald-500/35 text-emerald-200 hover:bg-emerald-500/22';
    case 'friendly':
      return 'bg-sky-500/12 border-sky-500/35 text-sky-200 hover:bg-sky-500/22';
    case 'info':
    default:
      return 'bg-amber-500/12 border-amber-500/35 text-amber-200 hover:bg-amber-500/22';
  }
}
