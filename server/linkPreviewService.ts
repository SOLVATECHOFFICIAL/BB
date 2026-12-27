import { promises as dns } from 'node:dns';
import fs from 'node:fs/promises';
import { BlockList, isIP } from 'node:net';
import path from 'node:path';
import sharp from 'sharp';
import {
  prepareWAMessageMedia,
  type WAMediaUploadFunction,
  type WAUrlInfo,
} from '@whiskeysockets/baileys';
import {
  DEFAULT_PUBLIC_SITE_URL,
  isHiddenRailwayOrigin,
} from '../src/utils/branding.ts';
import {
  extractAffiliateReferralCode,
  parsePageFromLocation,
  resolvePageMetaForRoute,
  type PageMetaKey,
} from '../src/utils/pageMeta.ts';
import { getPublicHudMetaSummary } from './autoReplyHudService.ts';

export interface BuildLinkPreviewOptions {
  /** Baileys `sock.waUploadToServer` — enables full-width high-quality banner previews on WhatsApp. */
  uploadImage?: WAMediaUploadFunction | null;
  /** Optional active site origin (e.g. from `resolvePublicSiteUrl(req)`). */
  baseOrigin?: string | null;
  /** Additional known first-party hostnames to map straight to local OG cards. */
  knownHosts?: string[];
  /** Timeout for external HTTP fetches (default 4000ms). */
  timeoutMs?: number;
  /** Skip network upload step even if uploadImage is supplied (useful for fast local tests). */
  skipUpload?: boolean;
}

interface LocalOgJpegPair {
  thumbJpeg: Buffer;
  highResJpeg: Buffer;
}

interface CachedExternalPreview {
  urlInfo: WAUrlInfo | null;
  rawImageBuffer?: Buffer;
  expiresAt: number;
}

const MAX_EXTERNAL_CACHE = 120;
const EXTERNAL_CACHE_TTL_MS = 30 * 60_000;
const EXTERNAL_NEGATIVE_TTL_MS = 3 * 60_000;
const DEFAULT_FETCH_TIMEOUT_MS = 4_000;
const DEFAULT_UPLOAD_TIMEOUT_MS = 4_500;
const MAX_HTML_BYTES = 1 * 1024 * 1024;
const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
const MAX_REDIRECTS = 4;

const OG_DIR = path.resolve(process.cwd(), 'public', 'og');
const localOgCache = new Map<PageMetaKey, LocalOgJpegPair>();
const externalCache = new Map<string, CachedExternalPreview>();
const registeredOrigins = new Set<string>();

// Blocklist for SSRF prevention on external link previews
const NON_PUBLIC_ADDRESSES = new BlockList();
for (const [network, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const) {
  NON_PUBLIC_ADDRESSES.addSubnet(network, prefix, 'ipv4');
}
for (const [network, prefix] of [
  ['::', 96],
  ['::ffff:0:0:0', 96],
  ['64:ff9b::', 96],
  ['64:ff9b:1::', 48],
  ['100::', 64],
  ['2001:db8::', 32],
  ['3fff::', 20],
  ['2002::', 16],
  ['fc00::', 7],
  ['fe80::', 10],
  ['fec0::', 10],
  ['ff00::', 8],
] as const) {
  NON_PUBLIC_ADDRESSES.addSubnet(network, prefix, 'ipv6');
}

function normalizeOrigin(raw: string | null | undefined): string | null {
  const clean = String(raw ?? '').trim().replace(/\/+$/, '');
  if (!clean || !/^https?:\/\//i.test(clean)) return null;
  try {
    return new URL(clean).origin;
  } catch {
    return null;
  }
}

function hostnameOfOrigin(raw: string | null | undefined): string | null {
  const normalized = normalizeOrigin(raw);
  if (!normalized) return null;
  try {
    return new URL(normalized).hostname.toLowerCase();
  } catch {
    return null;
  }
}

/**
 * Registers an active first-party public origin (e.g. from `resolvePublicSiteUrl(req)` or env)
 * so outbound messages containing links to this host always render instant local OG images.
 */
export function registerPublicSiteOrigin(origin: string | null | undefined): void {
  const normalized = normalizeOrigin(origin);
  if (!normalized || isHiddenRailwayOrigin(normalized)) return;
  if (registeredOrigins.has(normalized)) return;
  if (registeredOrigins.size >= 16) {
    const oldest = registeredOrigins.values().next().value;
    if (oldest) registeredOrigins.delete(oldest);
  }
  registeredOrigins.add(normalized);
}

export function getRegisteredPrimaryOrigin(): string {
  const envApp = normalizeOrigin(process.env.APP_URL);
  if (envApp && !isHiddenRailwayOrigin(envApp)) return envApp;
  const envPublic = normalizeOrigin(process.env.PUBLIC_SITE_URL);
  if (envPublic && !isHiddenRailwayOrigin(envPublic)) return envPublic;
  for (const origin of registeredOrigins) {
    if (!isHiddenRailwayOrigin(origin)) return origin;
  }
  return DEFAULT_PUBLIC_SITE_URL;
}

function getKnownPhantomHostnames(opts?: BuildLinkPreviewOptions): Set<string> {
  const hosts = new Set<string>();
  const add = (value: string | null | undefined) => {
    const h = hostnameOfOrigin(value) || (value ? value.trim().toLowerCase() : null);
    if (h) hosts.add(h.replace(/^www\./, ''));
  };

  add(DEFAULT_PUBLIC_SITE_URL);
  add(process.env.APP_URL);
  add(process.env.PUBLIC_SITE_URL);
  add(opts?.baseOrigin);
  for (const origin of registeredOrigins) add(origin);
  if (Array.isArray(opts?.knownHosts)) {
    for (const h of opts.knownHosts) add(h);
  }
  return hosts;
}

/**
 * Extracts the first HTTP/HTTPS URL appearing in a WhatsApp message body,
 * stripping trailing sentence punctuation cleanly while preserving balanced parens.
 */
export function extractFirstHttpUrl(text: string): string | null {
  if (!text) return null;
  const match = text.match(/https?:\/\/[^\s<>"{}|\\^`]+/i);
  if (!match) return null;
  let candidate = match[0];

  while (candidate.length > 0) {
    const last = candidate[candidate.length - 1];
    if (last === '.' || last === ',' || last === ';' || last === ':' || last === '!' || last === '?' || last === '\'' || last === '"' || last === ']') {
      candidate = candidate.slice(0, -1);
      continue;
    }
    if (last === ')') {
      const openCount = (candidate.match(/\(/g) || []).length;
      const closeCount = (candidate.match(/\)/g) || []).length;
      if (closeCount > openCount) {
        candidate = candidate.slice(0, -1);
        continue;
      }
    }
    break;
  }

  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (!parsed.hostname) return null;
    return candidate;
  } catch {
    return null;
  }
}

export function isPublicIpAddress(ip: string): boolean {
  const family = isIP(ip);
  if (!family) return false;
  return !NON_PUBLIC_ADDRESSES.check(ip, family === 6 ? 'ipv6' : 'ipv4');
}

/**
 * Synchronous hostname SSRF check used before external network fetches.
 * Returns true if the URL points to localhost, private, loopback, or link-local ranges.
 */
export function isBlockedPreviewHost(rawUrl: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return true;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return true;
  const hostname = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (!hostname) return true;
  if (
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal')
  ) {
    return true;
  }
  if (isIP(hostname)) {
    return !isPublicIpAddress(hostname);
  }
  return false;
}

async function assertPublicHttpUrl(rawUrl: string): Promise<URL> {
  if (isBlockedPreviewHost(rawUrl)) {
    throw new Error('Blocked non-public URL host.');
  }
  const parsed = new URL(rawUrl);
  const hostname = parsed.hostname.replace(/^\[|\]$/g, '');
  if (!isIP(hostname)) {
    const resolved = await dns.lookup(hostname, { all: true, verbatim: true });
    if (!resolved.length || resolved.some(({ address }) => !isPublicIpAddress(address))) {
      throw new Error('URL resolves to a non-public IP address.');
    }
  }
  return parsed;
}

async function readLocalOgJpegs(key: PageMetaKey): Promise<LocalOgJpegPair | null> {
  const cached = localOgCache.get(key);
  if (cached) return cached;

  const candidates = key === 'home' ? ['home.png'] : [`${key}.png`, 'home.png'];
  let sourceBuffer: Buffer | null = null;
  for (const filename of candidates) {
    try {
      sourceBuffer = await fs.readFile(path.join(OG_DIR, filename));
      break;
    } catch {
      // Try fallback file
    }
  }
  if (!sourceBuffer) return null;

  const [thumbJpeg, highResJpeg] = await Promise.all([
    sharp(sourceBuffer)
      .resize(640, 336, { fit: 'cover', position: 'centre' })
      .jpeg({ quality: 82 })
      .toBuffer(),
    sharp(sourceBuffer)
      .resize(1200, 630, { fit: 'cover', position: 'centre' })
      .jpeg({ quality: 84 })
      .toBuffer(),
  ]);

  const pair: LocalOgJpegPair = { thumbJpeg, highResJpeg };
  localOgCache.set(key, pair);
  return pair;
}

async function attachHighQualityThumbnail(
  urlInfo: WAUrlInfo,
  imageBuffer: Buffer,
  fallbackThumb: Buffer,
  opts?: BuildLinkPreviewOptions
): Promise<WAUrlInfo> {
  urlInfo.jpegThumbnail = fallbackThumb;
  if (!opts?.uploadImage || opts.skipUpload) {
    return urlInfo;
  }

  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    const uploadPromise = prepareWAMessageMedia(
      { image: imageBuffer },
      {
        upload: opts.uploadImage,
        mediaTypeOverride: 'thumbnail-link',
      }
    );
    const timeoutPromise = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('Link thumbnail upload timed out')), DEFAULT_UPLOAD_TIMEOUT_MS);
      if (typeof timer.unref === 'function') timer.unref();
    });
    const { imageMessage } = await Promise.race([uploadPromise, timeoutPromise]);
    if (imageMessage) {
      urlInfo.highQualityThumbnail = imageMessage;
      if (imageMessage.jpegThumbnail && imageMessage.jpegThumbnail.length > 0) {
        urlInfo.jpegThumbnail = Buffer.from(imageMessage.jpegThumbnail);
      }
    }
  } catch {
    // Keep crisp local jpegThumbnail even if media upload fails or times out
    urlInfo.jpegThumbnail = fallbackThumb;
  } finally {
    if (timer) clearTimeout(timer);
  }
  return urlInfo;
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&#([0-9]+);/g, (_, num) => {
      const code = parseInt(num, 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/\s+/g, ' ')
    .trim();
}

function extractMetaContent(html: string, names: string[]): string | null {
  const tags = html.match(/<meta\b[^>]*>/gi) || [];
  for (const name of names) {
    const target = name.toLowerCase();
    for (const tag of tags) {
      const keyMatch = tag.match(/\b(?:property|name)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i);
      const key = (keyMatch?.[1] ?? keyMatch?.[2] ?? keyMatch?.[3] ?? '').trim().toLowerCase();
      if (key !== target) continue;
      const contentMatch = tag.match(/\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i);
      const value = contentMatch?.[1] ?? contentMatch?.[2] ?? contentMatch?.[3] ?? '';
      const decoded = decodeHtmlEntities(value);
      if (decoded) return decoded;
    }
  }
  return null;
}

function extractTitleTag(html: string): string | null {
  const match = html.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
  if (!match) return null;
  const decoded = decodeHtmlEntities(match[1].replace(/<[^>]+>/g, ''));
  return decoded || null;
}

async function readStreamWithLimit(
  response: Response,
  maxBytes: number
): Promise<Buffer> {
  if (!response.body) return Buffer.alloc(0);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        const remaining = maxBytes - (total - value.byteLength);
        if (remaining > 0) chunks.push(value.subarray(0, remaining));
        await reader.cancel().catch(() => undefined);
        break;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks.map((c) => Buffer.from(c)));
}

async function safeFetchPublic(
  initialUrl: string,
  maxBytes: number,
  accept: string,
  timeoutMs: number
): Promise<{ finalUrl: string; contentType: string; buffer: Buffer } | null> {
  let currentUrl = initialUrl;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  if (typeof timer.unref === 'function') timer.unref();

  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
      await assertPublicHttpUrl(currentUrl);
      const res = await fetch(currentUrl, {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'user-agent': 'WhatsApp/2.24.0 A',
          accept,
        },
      });

      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get('location');
        if (!location || hop === MAX_REDIRECTS) return null;
        currentUrl = new URL(location, currentUrl).toString();
        continue;
      }
      if (!res.ok) return null;
      const contentType = (res.headers.get('content-type') || '').toLowerCase();
      const buffer = await readStreamWithLimit(res, maxBytes);
      return { finalUrl: currentUrl, contentType, buffer };
    }
    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function setExternalCache(key: string, entry: CachedExternalPreview): void {
  if (externalCache.size >= MAX_EXTERNAL_CACHE) {
    const oldest = externalCache.keys().next().value;
    if (oldest) externalCache.delete(oldest);
  }
  externalCache.set(key, entry);
}

async function buildExternalLinkPreview(
  matchedUrl: string,
  opts?: BuildLinkPreviewOptions
): Promise<WAUrlInfo | null> {
  if (isBlockedPreviewHost(matchedUrl)) return null;

  const now = Date.now();
  const hit = externalCache.get(matchedUrl);
  if (hit && hit.expiresAt > now) {
    if (!hit.urlInfo) return null;
    const cloned: WAUrlInfo = { ...hit.urlInfo };
    if (hit.rawImageBuffer && cloned.jpegThumbnail && opts?.uploadImage && !opts.skipUpload) {
      return attachHighQualityThumbnail(cloned, hit.rawImageBuffer, cloned.jpegThumbnail, opts);
    }
    return cloned;
  }

  const timeoutMs = opts?.timeoutMs ?? DEFAULT_FETCH_TIMEOUT_MS;
  const page = await safeFetchPublic(
    matchedUrl,
    MAX_HTML_BYTES,
    'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
    timeoutMs
  );
  if (!page || (!page.contentType.includes('html') && !page.contentType.includes('xml'))) {
    setExternalCache(matchedUrl, { urlInfo: null, expiresAt: now + EXTERNAL_NEGATIVE_TTL_MS });
    return null;
  }

  const html = page.buffer.toString('utf8');
  const title =
    extractMetaContent(html, ['og:title', 'twitter:title']) ||
    extractTitleTag(html) ||
    new URL(page.finalUrl).hostname;
  const description =
    extractMetaContent(html, ['og:description', 'twitter:description', 'description']) || undefined;
  const rawImageUrl = extractMetaContent(html, ['og:image', 'og:image:secure_url', 'twitter:image']);

  const urlInfo: WAUrlInfo = {
    'canonical-url': page.finalUrl,
    'matched-text': matchedUrl,
    title: title.slice(0, 120),
    description: description ? description.slice(0, 220) : undefined,
  };

  let rawImageBuffer: Buffer | undefined;
  if (rawImageUrl) {
    try {
      const resolvedImageUrl = new URL(rawImageUrl, page.finalUrl).toString();
      if (!isBlockedPreviewHost(resolvedImageUrl)) {
        const imgRes = await safeFetchPublic(
          resolvedImageUrl,
          MAX_IMAGE_BYTES,
          'image/jpeg,image/png,image/webp,image/*;q=0.8',
          timeoutMs
        );
        if (imgRes && imgRes.buffer.length > 0 && imgRes.contentType.startsWith('image/')) {
          const thumbJpeg = await sharp(imgRes.buffer)
            .resize(640, 336, { fit: 'cover', position: 'centre' })
            .jpeg({ quality: 80 })
            .toBuffer();
          const highResJpeg = await sharp(imgRes.buffer)
            .resize(1200, 630, { fit: 'inside', withoutEnlargement: true })
            .jpeg({ quality: 84 })
            .toBuffer();
          urlInfo.jpegThumbnail = thumbJpeg;
          urlInfo.originalThumbnailUrl = resolvedImageUrl;
          rawImageBuffer = highResJpeg;
        }
      }
    } catch {
      // Keep text metadata even if image resize fails
    }
  }

  setExternalCache(matchedUrl, {
    urlInfo: { ...urlInfo },
    rawImageBuffer,
    expiresAt: now + EXTERNAL_CACHE_TTL_MS,
  });

  if (rawImageBuffer && urlInfo.jpegThumbnail) {
    return attachHighQualityThumbnail(urlInfo, rawImageBuffer, urlInfo.jpegThumbnail, opts);
  }
  return urlInfo;
}

/**
 * Loads rich WhatsApp link preview metadata (title, description, JPEG thumbnail image,
 * and optional high-quality banner upload) for the first URL found in `text`.
 *
 * - First-party PHANTOM links (`/`, `/p`, `/g`, `/u`, `/a`, `/h/CODE`, `/sec`, `/v`, `/c`, `/s`, `/set`, `/n`, `/adm`, `/co`, `/d`)
 *   ALWAYS load their unique local preview PNG from `/public/og/*.png` instantly with zero network risk.
 * - External public URLs safely fetch OpenGraph tags + image with strict SSRF protection & timeouts.
 * - Never throws — returns `null` if no URL exists or an external site blocks previews.
 */
export async function buildLinkPreviewForText(
  text: string,
  opts?: BuildLinkPreviewOptions
): Promise<WAUrlInfo | null> {
  try {
    const matchedUrl = extractFirstHttpUrl(text);
    if (!matchedUrl) return null;

    let parsed: URL;
    try {
      parsed = new URL(matchedUrl);
    } catch {
      return null;
    }

    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    const knownHosts = getKnownPhantomHostnames(opts);

    if (knownHosts.has(host)) {
      const route = parsePageFromLocation(parsed.pathname, parsed.search);
      const hudSummary =
        route.key === 'hud' && route.hudCode
          ? await getPublicHudMetaSummary(route.hudCode).catch(() => null)
          : null;
      const referralCode =
        route.key === 'home' ? extractAffiliateReferralCode(parsed.search) : null;
      const meta = resolvePageMetaForRoute(route, hudSummary, { referralCode });
      const localOg = await readLocalOgJpegs(meta.key);

      const urlInfo: WAUrlInfo = {
        'canonical-url': parsed.toString(),
        'matched-text': matchedUrl,
        title: meta.title,
        description: meta.description,
        originalThumbnailUrl: `${parsed.origin}${meta.ogImage}`,
      };

      if (localOg) {
        return await attachHighQualityThumbnail(
          urlInfo,
          localOg.highResJpeg,
          localOg.thumbJpeg,
          opts
        );
      }
      return urlInfo;
    }

    return await buildExternalLinkPreview(matchedUrl, opts);
  } catch {
    return null;
  }
}

/**
 * Prepares a Baileys `sock.sendMessage` text payload with its link preview & image
 * fully loaded BEFORE sending. Sets `linkPreview: null` when no preview applies so
 * Baileys never performs a redundant lookup.
 */
export async function buildWhatsAppTextPayload(
  text: string,
  opts?: BuildLinkPreviewOptions
): Promise<{ text: string; linkPreview: WAUrlInfo | null }> {
  const hasUrl = Boolean(extractFirstHttpUrl(text));
  if (!hasUrl) {
    return { text, linkPreview: null };
  }
  const preview = await buildLinkPreviewForText(text, opts);
  return { text, linkPreview: preview };
}

export function clearLinkPreviewCachesForTests(): void {
  localOgCache.clear();
  externalCache.clear();
  registeredOrigins.clear();
}
