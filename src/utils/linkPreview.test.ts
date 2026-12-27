import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import {
  buildLinkPreviewForText,
  buildWhatsAppTextPayload,
  clearLinkPreviewCachesForTests,
  extractFirstHttpUrl,
  getRegisteredPrimaryOrigin,
  isBlockedPreviewHost,
  registerPublicSiteOrigin,
} from '../../server/linkPreviewService.ts';
import { composeMessageWithLink, resolveBaseSiteUrl } from './adminMessageTemplates.ts';
import { DEFAULT_PUBLIC_SITE_URL } from './branding.ts';
import { buildExpireCardText, buildPlansCardText } from './brandCards.ts';
import { buildShortPageUrl } from './pageMeta.ts';

afterEach(() => {
  clearLinkPreviewCachesForTests();
});

function assertValidJpegBuffer(buf: Buffer | undefined, label: string): void {
  assert.ok(Buffer.isBuffer(buf), `${label}: expected jpegThumbnail Buffer`);
  assert.ok(buf.length > 1000, `${label}: expected non-trivial JPEG size, got ${buf.length}`);
  assert.equal(buf[0], 0xff, `${label}: JPEG must start with 0xFF`);
  assert.equal(buf[1], 0xd8, `${label}: JPEG second byte must be 0xD8`);
}

describe('extractFirstHttpUrl', () => {
  it('extracts short PHANTOM links and strips trailing punctuation', () => {
    assert.equal(
      extractFirstHttpUrl(`Open groups here: ${DEFAULT_PUBLIC_SITE_URL}/g.`),
      `${DEFAULT_PUBLIC_SITE_URL}/g`
    );
    assert.equal(
      extractFirstHttpUrl(`Try my HUD (${DEFAULT_PUBLIC_SITE_URL}/h/AB12CD34)!`),
      `${DEFAULT_PUBLIC_SITE_URL}/h/AB12CD34`
    );
    assert.equal(extractFirstHttpUrl('No link in this message at all.'), null);
  });

  it('preserves balanced parentheses inside external URLs', () => {
    assert.equal(
      extractFirstHttpUrl('Read https://en.wikipedia.org/wiki/Bot_(software), thanks!'),
      'https://en.wikipedia.org/wiki/Bot_(software)'
    );
  });
});

describe('isBlockedPreviewHost (SSRF protection)', () => {
  it('blocks loopback, private, link-local, and non-HTTP URLs', () => {
    assert.equal(isBlockedPreviewHost('http://127.0.0.1/admin'), true);
    assert.equal(isBlockedPreviewHost('http://localhost:3000/'), true);
    assert.equal(isBlockedPreviewHost('http://169.254.169.254/latest/meta-data/'), true);
    assert.equal(isBlockedPreviewHost('http://10.0.0.5/secret'), true);
    assert.equal(isBlockedPreviewHost('http://172.16.0.1/internal'), true);
    assert.equal(isBlockedPreviewHost('http://192.168.1.1/router'), true);
    assert.equal(isBlockedPreviewHost('http://[::1]/'), true);
    assert.equal(isBlockedPreviewHost('ftp://example.com/file'), true);
  });

  it('allows public HTTPS URLs', () => {
    assert.equal(isBlockedPreviewHost('https://example.com/page'), false);
    assert.equal(isBlockedPreviewHost('https://phantom-bot.solvatechofficial.workers.dev/g'), false);
  });
});

describe('buildLinkPreviewForText', () => {
  it('loads distinct local JPEG thumbnails and metadata for every short page link', async () => {
    const routes = [
      { path: '/g', titleIncludes: 'Groups' },
      { path: '/p', titleIncludes: 'Pair' },
      { path: '/a', titleIncludes: 'Auto-Reply' },
      { path: '/s', titleIncludes: 'Plans' },
      { path: '/v', titleIncludes: 'Vault' },
      { path: '/sec', titleIncludes: 'Security' },
      { path: '/h/AB12CD34', titleIncludes: 'Auto-Reply HUD' },
    ];

    const seenThumbHashes = new Set<string>();
    const seenTitles = new Set<string>();

    for (const r of routes) {
      const url = `${DEFAULT_PUBLIC_SITE_URL}${r.path}`;
      const preview = await buildLinkPreviewForText(`Check this out: ${url}`, { skipUpload: true });
      assert.ok(preview, `Expected preview for ${r.path}`);
      assert.equal(preview['matched-text'], url);
      assert.equal(preview['canonical-url'], url);
      assert.match(preview.title, new RegExp(r.titleIncludes, 'i'));
      assert.ok(preview.description && preview.description.length > 20);
      assertValidJpegBuffer(preview.jpegThumbnail, r.path);

      seenTitles.add(preview.title);
      seenThumbHashes.add(preview.jpegThumbnail!.subarray(0, 200).toString('base64') + ':' + preview.jpegThumbnail!.length);
    }

    assert.equal(seenTitles.size, routes.length, 'Every route should have a unique preview title');
    assert.equal(seenThumbHashes.size, routes.length, 'Every route should load a distinct JPEG image');
  });

  it('supports registered preview origins and legacy ?tab= links', async () => {
    const previewOrigin = 'https://custom-preview.example.run.app';
    registerPublicSiteOrigin(previewOrigin);

    const legacyUrl = `${previewOrigin}/?tab=groups`;
    const preview = await buildLinkPreviewForText(`Join: ${legacyUrl}`, { skipUpload: true });
    assert.ok(preview);
    assert.match(preview.title, /Groups/i);
    assert.equal(preview['matched-text'], legacyUrl);
    assertValidJpegBuffer(preview.jpegThumbnail, 'legacy ?tab=groups');
  });

  it('buildWhatsAppTextPayload attaches preview when link exists and sets null otherwise', async () => {
    const withLink = await buildWhatsAppTextPayload(
      `Renew fast: ${DEFAULT_PUBLIC_SITE_URL}/s`,
      { skipUpload: true }
    );
    assert.ok(withLink.linkPreview);
    assertValidJpegBuffer(withLink.linkPreview!.jpegThumbnail, '/s payload');

    const withoutLink = await buildWhatsAppTextPayload('Plain reminder with no URL.');
    assert.equal(withoutLink.linkPreview, null);
    assert.equal(withoutLink.text, 'Plain reminder with no URL.');
  });

  it('uses /s short link in WhatsApp plans and expiry cards', () => {
    const plansText = buildPlansCardText({
      plans: [
        {
          id: 'p1',
          name: 'Weekly',
          description: '7 days access',
          price: 1000,
          currency: 'NGN',
          durationDays: 7,
          features: ['All features'],
          active: true,
          sortOrder: 1,
          updatedAt: null,
        },
      ],
      source: 'firestore',
      siteUrl: DEFAULT_PUBLIC_SITE_URL,
    });
    assert.match(plansText, /https:\/\/phantom-bot\.solvatechofficial\.workers\.dev\/s/);

    const expireText = buildExpireCardText({
      planName: 'Weekly',
      status: 'expired',
      isAdmin: false,
      isLifetime: false,
      expiresAt: '2026-01-01T00:00:00.000Z',
      trialExpiresAt: null,
      accountSuspended: false,
      source: 'firestore',
      siteUrl: DEFAULT_PUBLIC_SITE_URL,
    });
    assert.match(expireText, /https:\/\/phantom-bot\.solvatechofficial\.workers\.dev\/s/);
  });

  it('blocks hidden Railway hostnames across link preview registry, reminders, templates, and cards', () => {
    const prevApp = process.env.APP_URL;
    const prevPublic = process.env.PUBLIC_SITE_URL;
    try {
      delete process.env.APP_URL;
      delete process.env.PUBLIC_SITE_URL;

      registerPublicSiteOrigin('https://phantom-x.up.railway.app');
      assert.equal(getRegisteredPrimaryOrigin(), DEFAULT_PUBLIC_SITE_URL);

      process.env.APP_URL = 'https://phantom-x.up.railway.app';
      assert.equal(getRegisteredPrimaryOrigin(), DEFAULT_PUBLIC_SITE_URL);

      assert.equal(resolveBaseSiteUrl('https://phantom-x.up.railway.app'), DEFAULT_PUBLIC_SITE_URL);
      assert.equal(
        buildShortPageUrl('subscription', 'https://phantom-x.up.railway.app'),
        `${DEFAULT_PUBLIC_SITE_URL}/s`
      );
      const composed = composeMessageWithLink(
        'Verify your Gmail at https://phantom-x.up.railway.app/',
        'signin',
        'https://phantom-x.up.railway.app'
      );
      assert.doesNotMatch(composed, /up\.railway\.app/i);
      assert.match(composed, /phantom-bot\.solvatechofficial\.workers\.dev/);

      const expireWithRailway = buildExpireCardText({
        planName: 'Weekly',
        status: 'expired',
        isAdmin: false,
        isLifetime: false,
        expiresAt: '2026-01-01T00:00:00.000Z',
        trialExpiresAt: null,
        accountSuspended: false,
        source: 'firestore',
        siteUrl: 'https://phantom-x.up.railway.app',
      });
      assert.doesNotMatch(expireWithRailway, /up\.railway\.app/i);
      assert.match(expireWithRailway, /https:\/\/phantom-bot\.solvatechofficial\.workers\.dev\/s/);
    } finally {
      if (prevApp === undefined) delete process.env.APP_URL;
      else process.env.APP_URL = prevApp;
      if (prevPublic === undefined) delete process.env.PUBLIC_SITE_URL;
      else process.env.PUBLIC_SITE_URL = prevPublic;
    }
  });
});
