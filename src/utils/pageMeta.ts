import type { AppTabId } from '../types/whatsapp.ts';
import { DEFAULT_PUBLIC_SITE_URL, isHiddenRailwayOrigin } from './branding.ts';

export type PageMetaKey = 'home' | AppTabId | 'hud';

export interface PageMetaEntry {
  key: PageMetaKey;
  tab: AppTabId | null;
  shortPath: string;
  badgeLabel: string;
  headline: string;
  subtitle: string;
  title: string;
  description: string;
  ogImage: string;
  accentHex: string;
  secondaryHex: string;
  iconKey: PageMetaKey;
}

export const PAGE_META: Record<PageMetaKey, PageMetaEntry> = {
  home: {
    key: 'home',
    tab: null,
    shortPath: '/',
    badgeLabel: 'CONSOLE',
    headline: 'WhatsApp Bot Console',
    subtitle: 'Automate groups, status, auto-replies & View-Once Vault',
    title: 'PHANTOM — Smart WhatsApp Bot Console',
    description:
      'Sign in to PHANTOM to pair your WhatsApp bot, manage groups, automate status updates, configure auto-replies, and protect chats in one place.',
    ogImage: '/og/home.png',
    accentHex: '#8B5CF6',
    secondaryHex: '#6366F1',
    iconKey: 'home',
  },
  dashboard: {
    key: 'dashboard',
    tab: 'dashboard',
    shortPath: '/d',
    badgeLabel: 'OVERVIEW',
    headline: 'Live Bot Overview',
    subtitle: 'Connection status, activity metrics & quick shortcuts',
    title: 'Bot Dashboard & Live Overview · PHANTOM',
    description:
      'Check your live WhatsApp bot status, active automation stats, subscription balance, and quick actions from your PHANTOM dashboard.',
    ogImage: '/og/dashboard.png',
    accentHex: '#38BDF8',
    secondaryHex: '#8B5CF6',
    iconKey: 'dashboard',
  },
  pair: {
    key: 'pair',
    tab: 'pair',
    shortPath: '/p',
    badgeLabel: 'CONNECT',
    headline: 'Pair Your WhatsApp Bot',
    subtitle: 'Link via 8-digit pairing code or QR in under 60 seconds',
    title: 'Pair & Connect WhatsApp Bot · PHANTOM',
    description:
      'Connect your WhatsApp account in seconds using an 8-digit pairing code or QR scan. Your encrypted session auto-reconnects 24/7 in the background.',
    ogImage: '/og/pair.png',
    accentHex: '#10B981',
    secondaryHex: '#06B6D4',
    iconKey: 'pair',
  },
  groups: {
    key: 'groups',
    tab: 'groups',
    shortPath: '/g',
    badgeLabel: 'GROUPS',
    headline: 'Groups & TagAll Control',
    subtitle: 'Manage auto-react, greetings, rules & instant TagAll',
    title: 'WhatsApp Groups & TagAll · PHANTOM',
    description:
      'Open your WhatsApp groups hub to run TagAll, customize welcome and goodbye greetings, set group auto-reactions, and manage moderation fast.',
    ogImage: '/og/groups.png',
    accentHex: '#22C55E',
    secondaryHex: '#3B82F6',
    iconKey: 'groups',
  },
  automation: {
    key: 'automation',
    tab: 'automation',
    shortPath: '/u',
    badgeLabel: 'AUTOMATION',
    headline: 'Status & Chat Automation',
    subtitle: 'Auto-view, auto-like, scheduled statuses & anti-delete',
    title: 'Status Automation & Anti-Delete · PHANTOM',
    description:
      'Turn on auto-view and auto-like for WhatsApp statuses, schedule future status posts, and catch deleted or edited messages automatically.',
    ogImage: '/og/automation.png',
    accentHex: '#F59E0B',
    secondaryHex: '#EF4444',
    iconKey: 'automation',
  },
  autoreply: {
    key: 'autoreply',
    tab: 'autoreply',
    shortPath: '/a',
    badgeLabel: 'AUTO-REPLY',
    headline: 'Smart Auto-Reply Studio',
    subtitle: 'Keyword rules, fuzzy matching & instant HUD backup',
    title: 'Smart Auto-Reply Rules · PHANTOM',
    description:
      'Build custom automatic WhatsApp replies with smart keyword matching, cooldowns, group filters, and instant 2-version HUD backup & restore.',
    ogImage: '/og/autoreply.png',
    accentHex: '#A855F7',
    secondaryHex: '#EC4899',
    iconKey: 'autoreply',
  },
  hud: {
    key: 'hud',
    tab: 'autoreply',
    shortPath: '/h',
    badgeLabel: 'SHARED HUD',
    headline: 'Shared Auto-Reply HUD',
    subtitle: 'Preview & import ready-made reply rules with one tap',
    title: 'Shared Auto-Reply HUD Setup · PHANTOM',
    description:
      'Open this shared Auto-Reply HUD link to preview and import ready-made WhatsApp reply rules straight into your own PHANTOM bot account.',
    ogImage: '/og/hud.png',
    accentHex: '#EC4899',
    secondaryHex: '#8B5CF6',
    iconKey: 'hud',
  },
  security: {
    key: 'security',
    tab: 'security',
    shortPath: '/sec',
    badgeLabel: 'SECURITY',
    headline: 'Group Security Shield',
    subtitle: 'Anti-link, anti-spam, warnings & auto-kick defense',
    title: 'Group Security & Anti-Spam · PHANTOM',
    description:
      'Protect your WhatsApp groups with automated anti-link filters, spam protection, strike warnings, and smart admin enforcement controls.',
    ogImage: '/og/security.png',
    accentHex: '#EF4444',
    secondaryHex: '#F97316',
    iconKey: 'security',
  },
  vault: {
    key: 'vault',
    tab: 'vault',
    shortPath: '/v',
    badgeLabel: 'VAULT',
    headline: 'View-Once Media Vault',
    subtitle: 'Private archive for decrypted photos, videos & audio',
    title: 'Private View-Once Vault · PHANTOM',
    description:
      'Access your private View-Once Vault to inspect, download, and manage decrypted photos, videos, and voice notes saved by your bot.',
    ogImage: '/og/vault.png',
    accentHex: '#06B6D4',
    secondaryHex: '#6366F1',
    iconKey: 'vault',
  },
  broadcast: {
    key: 'broadcast',
    tab: 'broadcast',
    shortPath: '/broadcast',
    badgeLabel: 'BROADCAST',
    headline: 'Scheduled Broadcasts',
    subtitle: 'Send tailored messages to selected chats and groups',
    title: 'Broadcast Scheduler · PHANTOM',
    description:
      'Compose, preview, and schedule WhatsApp broadcast messages to your selected 1v1 chats and groups with smart batching and live progress.',
    ogImage: '/og/broadcast.png',
    accentHex: '#8B5CF6',
    secondaryHex: '#6366F1',
    iconKey: 'broadcast',
  },
  users: {
    key: 'users',
    tab: 'users',
    shortPath: '/users',
    badgeLabel: 'USERS',
    headline: 'Saved Users Directory',
    subtitle: 'Permanent read-only list of 1-on-1 chats seen by your bot',
    title: 'Users Directory · PHANTOM',
    description:
      'Browse the permanent read-only list of 1-on-1 WhatsApp chats seen by your PHANTOM bot, saved securely across disconnects.',
    ogImage: '/og/users.png',
    accentHex: '#8B5CF6',
    secondaryHex: '#6366F1',
    iconKey: 'users',
  },
  channel_check: {
    key: 'channel_check',
    tab: 'channel_check',
    shortPath: '/c',
    badgeLabel: 'CHANNELS',
    headline: 'Channel Checker & React',
    subtitle: 'Verify channel links & manage automated reactions',
    title: 'WhatsApp Channel Checker · PHANTOM',
    description:
      'Verify WhatsApp channel invite links, preview channel metadata safely, and manage automated reactions for channels you follow.',
    ogImage: '/og/channel_check.png',
    accentHex: '#14B8A6',
    secondaryHex: '#3B82F6',
    iconKey: 'channel_check',
  },
  subscription: {
    key: 'subscription',
    tab: 'subscription',
    shortPath: '/s',
    badgeLabel: 'PLANS',
    headline: 'Plans & Licence Renewal',
    subtitle: 'Flexible bot plans, instant activation & code redeem',
    title: 'Plans, Pricing & Licence · PHANTOM',
    description:
      'Browse PHANTOM bot subscription plans, renew your active licence, pay securely, or redeem a licence code to unlock 24/7 automation.',
    ogImage: '/og/subscription.png',
    accentHex: '#EAB308',
    secondaryHex: '#F97316',
    iconKey: 'subscription',
  },
  affiliate: {
    key: 'affiliate',
    tab: 'affiliate',
    shortPath: '/aff',
    badgeLabel: 'AFFILIATE',
    headline: 'Affiliate Program',
    subtitle: 'Share your referral link, track commissions & request payouts',
    title: 'Affiliate Program · PHANTOM',
    description:
      'Apply to join the PHANTOM Affiliate Program, view your referral code and commissions, manage payout bank details, and track withdrawals.',
    ogImage: '/og/affiliate.png',
    accentHex: '#8B5CF6',
    secondaryHex: '#10B981',
    iconKey: 'affiliate',
  },
  settings: {
    key: 'settings',
    tab: 'settings',
    shortPath: '/set',
    badgeLabel: 'SETTINGS',
    headline: 'Settings & Backups',
    subtitle: 'Device profile, push alerts & encrypted session backup',
    title: 'Bot Settings & Backups · PHANTOM',
    description:
      'Manage your PHANTOM account settings, encrypted WhatsApp session backups, browser device profile, and real-time push alert preferences.',
    ogImage: '/og/settings.png',
    accentHex: '#64748B',
    secondaryHex: '#8B5CF6',
    iconKey: 'settings',
  },
  notifications: {
    key: 'notifications',
    tab: 'notifications',
    shortPath: '/n',
    badgeLabel: 'UPDATES',
    headline: 'Updates & Notifications',
    subtitle: 'Announcements, new releases & important bot alerts',
    title: 'Updates & Announcements · PHANTOM',
    description:
      'Read the latest PHANTOM releases, seasonal events, maintenance notices, and important alerts for your WhatsApp automation account.',
    ogImage: '/og/notifications.png',
    accentHex: '#F43F5E',
    secondaryHex: '#A855F7',
    iconKey: 'notifications',
  },
  admin: {
    key: 'admin',
    tab: 'admin',
    shortPath: '/adm',
    badgeLabel: 'ADMIN',
    headline: 'Admin Operations Console',
    subtitle: 'Users, orders, licences, pricing & system health',
    title: 'Admin Operations Console · PHANTOM',
    description:
      'Authorized PHANTOM admin panel for managing user accounts, payment orders, licence keys, plan pricing, and cloud storage health.',
    ogImage: '/og/admin.png',
    accentHex: '#6366F1',
    secondaryHex: '#0EA5E9',
    iconKey: 'admin',
  },
  guides: {
    key: 'guides',
    tab: 'guides',
    shortPath: '/guides',
    badgeLabel: 'GUIDES',
    headline: 'Video Tutorials & Guides',
    subtitle: 'Short step-by-step guides for pairing, commands & automation',
    title: 'Video Tutorials & Setup Guides · PHANTOM',
    description:
      'Watch short step-by-step PHANTOM video tutorials covering pairing WhatsApp, commands, status scheduling, group security, payments, and custom sounds.',
    ogImage: '/og/guides.png',
    accentHex: '#8B5CF6',
    secondaryHex: '#06B6D4',
    iconKey: 'guides',
  },
  company: {
    key: 'company',
    tab: 'company',
    shortPath: '/co',
    badgeLabel: 'COMPANY',
    headline: 'Company Recovery Hub',
    subtitle: 'Broadcasts, templates & automated customer follow-ups',
    title: 'Company Hub & Templates · PHANTOM',
    description:
      'Manage customer recovery workflows, reusable message templates, targeted announcements, and live delivery status inside the Company Hub.',
    ogImage: '/og/company.png',
    accentHex: '#0EA5E9',
    secondaryHex: '#10B981',
    iconKey: 'company',
  },
};

export const ALL_PAGE_META_LIST: readonly PageMetaEntry[] = Object.values(PAGE_META);

export const PUBLIC_SITEMAP_META_LIST: readonly PageMetaEntry[] = ALL_PAGE_META_LIST.filter(
  (entry) => entry.key !== 'admin' && entry.key !== 'company' && entry.key !== 'hud'
);

const SHORT_PATH_TO_KEY: Record<string, PageMetaKey> = {
  '/': 'home',
  '/d': 'dashboard',
  '/dashboard': 'dashboard',
  '/p': 'pair',
  '/pair': 'pair',
  '/g': 'groups',
  '/groups': 'groups',
  '/u': 'automation',
  '/automation': 'automation',
  '/a': 'autoreply',
  '/autoreply': 'autoreply',
  '/auto-reply': 'autoreply',
  '/sec': 'security',
  '/security': 'security',
  '/v': 'vault',
  '/vault': 'vault',
  '/b': 'broadcast',
  '/broadcast': 'broadcast',
  '/broadcasts': 'broadcast',
  '/users': 'users',
  '/c': 'channel_check',
  '/channels': 'channel_check',
  '/channel': 'channel_check',
  '/s': 'subscription',
  '/plans': 'subscription',
  '/sub': 'subscription',
  '/aff': 'affiliate',
  '/affiliate': 'affiliate',
  '/set': 'settings',
  '/settings': 'settings',
  '/n': 'notifications',
  '/updates': 'notifications',
  '/adm': 'admin',
  '/admin': 'admin',
  '/guides': 'guides',
  '/guide': 'guides',
  '/videos': 'guides',
  '/vid': 'guides',
  '/co': 'company',
  '/company': 'company',
};

const VALID_TAB_SET = new Set<AppTabId>([
  'dashboard',
  'pair',
  'groups',
  'automation',
  'autoreply',
  'broadcast',
  'users',
  'security',
  'vault',
  'channel_check',
  'subscription',
  'affiliate',
  'guides',
  'settings',
  'notifications',
  'admin',
  'company',
]);

export function sanitizeShortHudCode(raw: string | null | undefined): string | null {
  const clean = String(raw ?? '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
  return clean.length >= 6 && clean.length <= 12 ? clean : null;
}

export function resolveShortPagePath(tab: AppTabId | 'home' | 'signin' | null | undefined): string {
  if (!tab || tab === 'home' || tab === 'signin') return '/';
  return PAGE_META[tab]?.shortPath ?? '/';
}

export function buildShortPageUrl(
  tab: AppTabId | 'home' | 'signin' | null | undefined,
  baseOrigin?: string | null
): string {
  const shortPath = resolveShortPagePath(tab);
  const rawOrigin = (baseOrigin || '').trim().replace(/\/+$/, '');
  const origin =
    rawOrigin && /^https?:\/\//i.test(rawOrigin) && !isHiddenRailwayOrigin(rawOrigin)
      ? rawOrigin
      : typeof window !== 'undefined' &&
          window.location?.origin &&
          !isHiddenRailwayOrigin(window.location.origin)
        ? window.location.origin.replace(/\/+$/, '')
        : DEFAULT_PUBLIC_SITE_URL;
  return `${origin}${shortPath}`;
}

export function buildShortHudPath(code: string): string {
  const clean = sanitizeShortHudCode(code) ?? '';
  return clean ? `/h/${encodeURIComponent(clean)}` : '/a';
}

export interface ParsedPageRoute {
  key: PageMetaKey;
  tab: AppTabId | null;
  hudCode: string | null;
  isShortPath: boolean;
}

/**
 * Parses both ultra-short paths (`/g`, `/a`, `/p`, `/h/AB12CD34`, `/s`, etc.)
 * and legacy query-string deep links (`/?tab=groups&hud=AB12CD34&ref=...`).
 */
export function parsePageFromLocation(pathname: string, search = ''): ParsedPageRoute {
  const cleanPath = String(pathname || '/').split('?')[0].replace(/\/+$/, '').toLowerCase() || '/';
  const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);

  // 1) Short shared Auto-Reply HUD route: /h/:code
  const hudMatch = cleanPath.match(/^\/(?:h|hud)\/([a-z0-9]{4,16})$/i);
  if (hudMatch) {
    const code = sanitizeShortHudCode(hudMatch[1]);
    if (code) {
      return { key: 'hud', tab: 'autoreply', hudCode: code, isShortPath: true };
    }
  }

  // 2) Legacy ?hud=CODE parameter (always routes to Auto-Reply HUD preview)
  const queryHud = sanitizeShortHudCode(params.get('hud'));
  if (queryHud) {
    return { key: 'hud', tab: 'autoreply', hudCode: queryHud, isShortPath: false };
  }

  // 2b) Full-page Broadcast Builder routes: /broadcast/new, /broadcast/edit/:id
  if (
    cleanPath === '/broadcast/new' ||
    cleanPath === '/broadcasts/new' ||
    cleanPath === '/b/new' ||
    /^\/(?:broadcast|broadcasts|b)\/edit\/[a-z0-9_-]{3,80}$/i.test(cleanPath)
  ) {
    return { key: 'broadcast', tab: 'broadcast', hudCode: null, isShortPath: true };
  }

  // 3) Explicit short route like /g, /p, /a, /s, /sec, /v, /c, /set, /n, /adm, /co, /d, /u
  if (cleanPath !== '/' && cleanPath in SHORT_PATH_TO_KEY) {
    const key = SHORT_PATH_TO_KEY[cleanPath];
    return { key, tab: PAGE_META[key].tab, hudCode: null, isShortPath: true };
  }

  // 4) Legacy ?tab=... query parameter
  const queryTab = (params.get('tab') || '').trim().toLowerCase() as AppTabId;
  if (queryTab && VALID_TAB_SET.has(queryTab)) {
    return { key: queryTab, tab: queryTab, hudCode: null, isShortPath: false };
  }

  // 5) Default home route
  return { key: 'home', tab: null, hudCode: null, isShortPath: cleanPath === '/' };
}

export function extractAffiliateReferralCode(search = ''): string | null {
  try {
    const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
    const raw = (params.get('ref') || '').trim().toUpperCase().replace(/[^A-Z0-9-]/g, '');
    if (raw.startsWith('PHM-') && raw.length >= 6 && raw.length <= 32) {
      return raw;
    }
    return null;
  } catch {
    return null;
  }
}

export function resolvePageMetaForRoute(
  parsed: ParsedPageRoute,
  hudPreview?: { code: string; ruleCount: number } | null,
  options?: { referralCode?: string | null }
): PageMetaEntry {
  const base = PAGE_META[parsed.key] ?? PAGE_META.home;
  if (parsed.key === 'hud' && parsed.hudCode) {
    if (hudPreview && hudPreview.ruleCount >= 0) {
      const countLabel = `${hudPreview.ruleCount} rule${hudPreview.ruleCount === 1 ? '' : 's'}`;
      return {
        ...base,
        headline: `Auto-Reply HUD · ${hudPreview.code}`,
        subtitle: `Includes ${countLabel} · Tap to preview & import safely`,
        title: `Auto-Reply HUD (${countLabel}) · ${hudPreview.code} · PHANTOM`,
        description: `Tap to preview and import this shared PHANTOM Auto-Reply setup (${countLabel}, code ${hudPreview.code}) into your own WhatsApp bot in one tap.`,
      };
    }
    return {
      ...base,
      headline: `Auto-Reply HUD · ${parsed.hudCode}`,
      subtitle: 'Tap to preview & import ready-made reply rules',
      title: `Auto-Reply HUD (${parsed.hudCode}) · PHANTOM`,
      description: `Tap to preview and import shared WhatsApp Auto-Reply rules (code ${parsed.hudCode}) safely into your own PHANTOM bot account.`,
    };
  }
  if (parsed.key === 'home' && options?.referralCode) {
    const refCode = options.referralCode.trim().toUpperCase();
    const aff = PAGE_META.affiliate;
    return {
      ...aff,
      key: 'affiliate',
      shortPath: '/',
      badgeLabel: 'INVITED',
      headline: `Invited to PHANTOM · ${refCode}`,
      subtitle: 'Create your account with this referral link & automate WhatsApp 24/7',
      title: `Join PHANTOM with Referral Code ${refCode}`,
      description: `You have been invited to PHANTOM using referral code ${refCode}. Sign up to automate WhatsApp groups, status updates, auto-replies, and View-Once Vault.`,
    };
  }
  return base;
}

export function getPageMetaForTab(tab: AppTabId | null | undefined): PageMetaEntry {
  if (!tab) return PAGE_META.home;
  return PAGE_META[tab] ?? PAGE_META.home;
}

/**
 * Updates browser document title + OpenGraph/description meta tags on client-side tab changes.
 */
export function syncDocumentMeta(meta: PageMetaEntry, fullUrl?: string): void {
  if (typeof document === 'undefined') return;
  document.title = meta.title;

  const setMeta = (selector: string, attr: 'content' | 'href', value: string) => {
    const el = document.querySelector(selector);
    if (el) el.setAttribute(attr, value);
  };

  setMeta('meta[name="description"]', 'content', meta.description);
  setMeta('meta[property="og:title"]', 'content', meta.title);
  setMeta('meta[property="og:description"]', 'content', meta.description);
  setMeta('meta[property="og:image:alt"]', 'content', meta.title);
  setMeta('meta[name="twitter:title"]', 'content', meta.title);
  setMeta('meta[name="twitter:description"]', 'content', meta.description);
  setMeta('meta[name="twitter:image:alt"]', 'content', meta.title);

  if (typeof window !== 'undefined' && window.location?.origin) {
    const origin = window.location.origin.replace(/\/+$/, '');
    const imageUrl = `${origin}${meta.ogImage}`;
    const targetUrl = fullUrl || `${origin}${meta.shortPath}`;
    setMeta('link[rel="canonical"]', 'href', targetUrl);
    setMeta('meta[property="og:url"]', 'content', targetUrl);
    setMeta('meta[property="og:image"]', 'content', imageUrl);
    setMeta('meta[property="og:image:secure_url"]', 'content', imageUrl);
    setMeta('meta[name="twitter:image"]', 'content', imageUrl);
  }
}

export const SHORT_LINK_PATHS_REGEX_FRAGMENT =
  '(?:\\/(?:d|dashboard|p|pair|g|groups|u|automation|a|autoreply|auto-reply|b|broadcast|broadcasts|users|sec|security|v|vault|c|channels|channel|s|plans|sub|aff|affiliate|set|settings|n|updates|guides|guide|videos|vid|adm|admin|co|company)|\\/(?:h|hud)\\/[A-Za-z0-9]{6,12})';
