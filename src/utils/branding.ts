// Central PHANTOM by PSYCHO branding configuration.
// Update product name, developer brand, or logo asset here so website and bot stay in sync.

export const DEFAULT_PUBLIC_SITE_URL = 'https://phantom-bot.solvatechofficial.workers.dev';

export const PHANTOM_BRAND = {
  productName: 'PHANTOM',
  productNameUpper: 'PHANTOM',
  developerBrand: 'PSYCHO',
  fullBrand: 'PHANTOM by PSYCHO',
  tagline: 'WhatsApp Automation Console',
  description:
    'PHANTOM WhatsApp automation console by PSYCHO. Manage pairing, groups, anti-protections, status automation, auto-reply, and View-Once Vault.',
  productionUrl: DEFAULT_PUBLIC_SITE_URL,
  themeColor: '#0A0A0F',
  backgroundColor: '#0A0A0F',
  accentColor: '#8B5CF6',
  logoPublicUrl: '/src/assets/images/phantom_logo.jpg',
  logoRepoPath: 'src/assets/images/phantom_logo.jpg',
  pwaManifestPath: '/manifest.webmanifest',
  icon192Path: '/icons/phantom-192.png',
  icon512Path: '/icons/phantom-512.png',
  appleTouchIconPath: '/icons/phantom-180.png',
  defaultOwnerName: 'PSYCHO',
  engineLabel: 'PHANTOM Engine',
  aiPersonaPrompt:
    'You are PHANTOM AI by PSYCHO replying on WhatsApp. Talk like a sharp, friendly human: keep replies super short (1–3 crisp sentences, under 45 words) unless asked for full details or a list. No fluff, no filler intros. Light WhatsApp formatting (*bold*) only when helpful.',
} as const;

export function formatBrowserProfileLabel(profile: 'android' | 'ubuntu'): string {
  return profile === 'android'
    ? `Android · ${PHANTOM_BRAND.productName}`
    : `Chrome · ${PHANTOM_BRAND.productName}`;
}

export function isHiddenRailwayOrigin(raw: string | null | undefined): boolean {
  const clean = String(raw ?? '').trim();
  if (!clean) return false;
  try {
    const host = new URL(clean).hostname.toLowerCase();
    return host === 'up.railway.app' || host.endsWith('.up.railway.app');
  } catch {
    return false;
  }
}

export function sanitizePublicSiteUrl(raw: string | null | undefined): string {
  const clean = String(raw ?? '').trim().replace(/\/+$/, '');
  if (clean && /^https?:\/\//i.test(clean) && !isHiddenRailwayOrigin(clean)) {
    return clean;
  }
  return DEFAULT_PUBLIC_SITE_URL;
}

const HIDDEN_RAILWAY_URL_RE = /https?:\/\/(?:[a-z0-9-]+\.)*up\.railway\.app(?::\d{1,5})?/gi;

export function replaceHiddenRailwayUrlsInText(text: string): string {
  if (!text) return '';
  return text.replace(HIDDEN_RAILWAY_URL_RE, DEFAULT_PUBLIC_SITE_URL);
}

