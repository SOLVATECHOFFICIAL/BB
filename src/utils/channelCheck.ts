export type ChannelCheckSource = 'whatsapp_session' | 'public_web';

export type ChannelViewerRole = 'OWNER' | 'ADMIN' | 'SUBSCRIBER' | 'GUEST';

export interface ChannelCheckOwnerInfo {
  name: string | null;
  phone: string | null;
  available: boolean;
  note: string;
}

export interface ChannelCheckAdminsInfo {
  count: number | null;
  available: boolean;
  note: string;
}

export interface ChannelCheckResult {
  source: ChannelCheckSource;
  inviteCode: string;
  inviteUrl: string;
  name: string | null;
  description: string | null;
  handle: string | null;
  subscribersCount: number | null;
  verification: 'VERIFIED' | 'UNVERIFIED' | null;
  createdAt: string | null;
  state: string | null;
  pictureUrl: string | null;
  viewerRole: ChannelViewerRole | null;
  owner: ChannelCheckOwnerInfo;
  admins: ChannelCheckAdminsInfo;
  fetchedAt: string;
}

const INVITE_CODE_RE = /^[A-Za-z0-9_-]{12,64}$/;

/**
 * Extracts and validates a WhatsApp Channel invite code from a URL or raw code.
 * Strict regex prevents SSRF or invalid host injection when used on the server.
 */
export function parseChannelInviteCode(raw: string): string | null {
  const input = String(raw ?? '').trim();
  if (!input) return null;

  if (INVITE_CODE_RE.test(input)) {
    return input;
  }

  let candidate = input;
  if (!/^https?:\/\//i.test(candidate)) {
    if (/^(www\.)?whatsapp\.com\/channel\//i.test(candidate)) {
      candidate = `https://${candidate}`;
    } else {
      return null;
    }
  }

  try {
    const parsed = new URL(candidate);
    const host = parsed.hostname.toLowerCase();
    if (host !== 'whatsapp.com' && host !== 'www.whatsapp.com') {
      return null;
    }
    const match = parsed.pathname.match(/^\/channel\/([A-Za-z0-9_-]{12,64})(?:\/|$)/i);
    return match ? match[1] : null;
  } catch {
    return null;
  }
}

export function buildChannelInviteUrl(inviteCode: string): string {
  return `https://whatsapp.com/channel/${encodeURIComponent(inviteCode)}`;
}

/**
 * Formats a WhatsApp phone/user string into a clean readable phone number.
 * Never returns a raw JID (`@s.whatsapp.net` / `@lid`).
 */
export function formatChannelPhone(raw?: string | null): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  // Anonymous WhatsApp LIDs are NOT phone numbers — never leak them as phone numbers
  if (trimmed.toLowerCase().includes('@lid')) return null;

  const userPart = trimmed.split('@')[0].split(':')[0];
  const digits = userPart.replace(/\D/g, '');
  if (digits.length < 7 || digits.length > 15) return null;
  return `+${digits}`;
}

export function formatFollowerCount(count: number | null): string {
  if (count === null || !Number.isFinite(count) || count < 0) return 'Unavailable';
  try {
    return new Intl.NumberFormat('en-US').format(Math.floor(count));
  } catch {
    return String(Math.floor(count));
  }
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&#x27;/gi, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&#(\d+);/g, (_, num: string) => {
      const code = Number.parseInt(num, 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .trim();
}

function extractMetaContent(html: string, key: string): string | null {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const patternA = new RegExp(
    `<meta[^>]+(?:property|name)=["']${escaped}["'][^>]+content=["']([^"']*)["'][^>]*>`,
    'i'
  );
  const patternB = new RegExp(
    `<meta[^>]+content=["']([^"']*)["'][^>]+(?:property|name)=["']${escaped}["'][^>]*>`,
    'i'
  );
  const match = html.match(patternA) || html.match(patternB);
  if (!match || !match[1]) return null;
  const decoded = decodeHtmlEntities(match[1]);
  return decoded.length > 0 ? decoded : null;
}

/**
 * Extracts public OpenGraph info from WhatsApp's public channel preview HTML.
 * Never fabricates follower counts, owner, or admin data.
 */
export function parseOpenGraphChannelHtml(
  html: string,
  inviteCode: string
): ChannelCheckResult {
  const rawTitle = extractMetaContent(html, 'og:title');
  const rawDesc = extractMetaContent(html, 'og:description');
  const rawImage = extractMetaContent(html, 'og:image');

  const cleanedName =
    rawTitle && !/^whatsapp channel$/i.test(rawTitle.trim())
      ? rawTitle.replace(/\s*\|\s*WhatsApp Channel$/i, '').trim()
      : null;

  let subscribersCount: number | null = null;
  let description = rawDesc;
  if (rawDesc) {
    const followerMatch = rawDesc.match(/([\d.,]+)\s*([KMB])?\s*followers?/i);
    if (followerMatch) {
      const base = Number(followerMatch[1].replace(/,/g, ''));
      const suffix = (followerMatch[2] || '').toUpperCase();
      if (Number.isFinite(base)) {
        const multiplier =
          suffix === 'B' ? 1_000_000_000 : suffix === 'M' ? 1_000_000 : suffix === 'K' ? 1_000 : 1;
        subscribersCount = Math.round(base * multiplier);
      }
    }
    if (/^follow the .+ channel on whatsapp/i.test(rawDesc.trim())) {
      description = null;
    }
  }

  return {
    source: 'public_web',
    inviteCode,
    inviteUrl: buildChannelInviteUrl(inviteCode),
    name: cleanedName,
    description,
    handle: null,
    subscribersCount,
    verification: null,
    createdAt: null,
    state: null,
    pictureUrl:
      rawImage && /^https:\/\//i.test(rawImage) ? rawImage : null,
    viewerRole: null,
    owner: {
      name: null,
      phone: null,
      available: false,
      note: 'WhatsApp does not share a Channel creator phone number or WhatsApp name publicly.',
    },
    admins: {
      count: null,
      available: false,
      note: 'WhatsApp keeps Channel admin lists and phone numbers private. Connect WhatsApp to check if your own account is an owner or admin.',
    },
    fetchedAt: new Date().toISOString(),
  };
}
