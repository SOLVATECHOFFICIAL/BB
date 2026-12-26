import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  ALL_PAGE_META_LIST,
  buildShortHudPath,
  buildShortPageUrl,
  extractAffiliateReferralCode,
  parsePageFromLocation,
  PUBLIC_SITEMAP_META_LIST,
  resolvePageMetaForRoute,
} from './pageMeta.ts';
import {
  findOrphanedHudCodeDocIds,
  isStaleEmptyGroupDoc,
  pruneAccessCacheMap,
  pruneStaleScheduledStatusesList,
} from '../../server/mongoCleanupService.ts';
import type { MongoAppStateDoc } from '../../server/mongoAppStateStore.ts';

describe('Short links & unique per-page OpenGraph metadata', () => {
  it('assigns unique short paths, titles, descriptions, and OG images to every page', () => {
    const paths = new Set<string>();
    const titles = new Set<string>();
    const descriptions = new Set<string>();
    const images = new Set<string>();

    for (const meta of ALL_PAGE_META_LIST) {
      assert.equal(paths.has(meta.shortPath), false, `Duplicate path: ${meta.shortPath}`);
      assert.equal(titles.has(meta.title), false, `Duplicate title: ${meta.title}`);
      assert.equal(descriptions.has(meta.description), false, `Duplicate desc: ${meta.description}`);
      assert.equal(images.has(meta.ogImage), false, `Duplicate image: ${meta.ogImage}`);
      paths.add(meta.shortPath);
      titles.add(meta.title);
      descriptions.add(meta.description);
      images.add(meta.ogImage);

      assert.ok(meta.description.length >= 90 && meta.description.length <= 180, `${meta.key} description length`);
      const filePath = path.resolve(process.cwd(), 'public', meta.ogImage.replace(/^\/+/, ''));
      assert.ok(fs.existsSync(filePath), `Missing OG image file: ${filePath}`);
      const size = fs.statSync(filePath).size;
      assert.ok(size > 5_000 && size < 200_000, `Unexpected OG image size (${size}) for ${meta.ogImage}`);
    }
  });

  it('builds short URLs and parses both short paths and legacy query URLs', () => {
    assert.equal(buildShortPageUrl('groups', 'https://phantom.example/'), 'https://phantom.example/g');
    assert.equal(buildShortPageUrl('autoreply', 'https://phantom.example'), 'https://phantom.example/a');
    assert.equal(buildShortHudPath('ab12cd34'), '/h/AB12CD34');

    assert.deepEqual(parsePageFromLocation('/g'), {
      key: 'groups',
      tab: 'groups',
      hudCode: null,
      isShortPath: true,
    });
    assert.deepEqual(parsePageFromLocation('/h/ab12cd34'), {
      key: 'hud',
      tab: 'autoreply',
      hudCode: 'AB12CD34',
      isShortPath: true,
    });
    assert.deepEqual(parsePageFromLocation('/', '?tab=subscription&ref=admin_broadcast'), {
      key: 'subscription',
      tab: 'subscription',
      hudCode: null,
      isShortPath: false,
    });
    assert.deepEqual(parsePageFromLocation('/', '?tab=autoreply&hud=zx98yv76'), {
      key: 'hud',
      tab: 'autoreply',
      hudCode: 'ZX98YV76',
      isShortPath: false,
    });
  });

  it('formats dynamic HUD preview metadata with rule count only', () => {
    const parsed = parsePageFromLocation('/h/AB12CD34');
    const meta = resolvePageMetaForRoute(parsed, { code: 'AB12CD34', ruleCount: 7 });
    assert.ok(meta.title.includes('7 rules'));
    assert.ok(meta.title.includes('AB12CD34'));
    assert.ok(meta.description.includes('7 rules'));
    assert.equal(meta.ogImage, '/og/hud.png');
  });

  it('serves affiliate preview metadata for /?ref=PHM-... links and lists all public routes in sitemap', () => {
    assert.equal(extractAffiliateReferralCode('?ref=phm-ab12cd'), 'PHM-AB12CD');
    assert.equal(extractAffiliateReferralCode('?ref=admin_broadcast'), null);

    const parsed = parsePageFromLocation('/', '?ref=PHM-AB12CD');
    const meta = resolvePageMetaForRoute(parsed, null, {
      referralCode: extractAffiliateReferralCode('?ref=PHM-AB12CD'),
    });
    assert.equal(meta.ogImage, '/og/affiliate.png');
    assert.ok(meta.title.includes('PHM-AB12CD'));
    assert.ok(meta.description.includes('PHM-AB12CD'));

    const sitemapPaths = new Set(PUBLIC_SITEMAP_META_LIST.map((entry) => entry.shortPath));
    for (const required of ['/', '/d', '/p', '/g', '/u', '/a', '/sec', '/v', '/broadcast', '/users', '/c', '/s', '/aff', '/set', '/n', '/guides']) {
      assert.ok(sitemapPaths.has(required), `Missing sitemap route: ${required}`);
    }
    assert.equal(sitemapPaths.has('/adm'), false);
    assert.equal(sitemapPaths.has('/co'), false);
  });
});

describe('MongoDB automatic cleanup safety', () => {
  it('deletes orphaned HUD codes and preserves active current/previous codes', () => {
    const hudDocs: MongoAppStateDoc[] = [
      {
        _id: 'autoreply_hud:u1',
        kind: 'autoreply_hud',
        data: { current: { code: 'CURR1111' }, previous: { code: 'PREV2222' } },
        updatedAt: new Date().toISOString(),
      },
    ];
    const codeDocs: MongoAppStateDoc[] = [
      { _id: 'autoreply_hud_code:CURR1111', kind: 'autoreply_hud_code', data: {}, updatedAt: '' },
      { _id: 'autoreply_hud_code:PREV2222', kind: 'autoreply_hud_code', data: {}, updatedAt: '' },
      { _id: 'autoreply_hud_code:ORPH3333', kind: 'autoreply_hud_code', data: {}, updatedAt: '' },
    ];
    assert.deepEqual(findOrphanedHudCodeDocIds(hudDocs, codeDocs), ['autoreply_hud_code:ORPH3333']);
  });

  it('prunes old finished scheduled statuses while preserving pending ones', () => {
    const now = Date.parse('2026-12-23T12:00:00Z');
    const oldIso = '2026-11-01T12:00:00Z';
    const freshIso = '2026-12-22T12:00:00Z';
    const { items, removedCount } = pruneStaleScheduledStatusesList(
      [
        { id: '1', status: 'posted', postedAt: oldIso },
        { id: '2', status: 'cancelled', createdAt: oldIso },
        { id: '3', status: 'pending', createdAt: oldIso },
        { id: '4', status: 'posted', postedAt: freshIso },
      ],
      now
    );
    assert.equal(removedCount, 2);
    assert.deepEqual(
      items.map((x) => (x as { id: string }).id),
      ['3', '4']
    );
  });

  it('only deletes stale empty default group docs and never active ones', () => {
    const now = Date.parse('2026-12-23T12:00:00Z');
    const staleDate = '2026-08-01T12:00:00Z';
    assert.equal(
      isStaleEmptyGroupDoc(
        {
          _id: 'group_shared:g1',
          kind: 'group_shared',
          data: { warnings: {}, warningHistory: [], antiDeleteEnabled: false, security: { antiLink: false } },
          updatedAt: staleDate,
        },
        now
      ),
      true
    );
    assert.equal(
      isStaleEmptyGroupDoc(
        {
          _id: 'group_shared:g2',
          kind: 'group_shared',
          data: { warnings: {}, warningHistory: [], antiDeleteEnabled: true },
          updatedAt: staleDate,
        },
        now
      ),
      false
    );
  });

  it('prunes only long-expired access cache records and preserves active & lifetime plans', () => {
    const now = Date.parse('2026-12-23T12:00:00Z');
    const { cleaned, removedCount } = pruneAccessCacheMap(
      {
        oldUser: { plan: 'weekly', expiresAtMs: now - 45 * 24 * 60 * 60_000 },
        recentExpired: { plan: 'weekly', expiresAtMs: now - 5 * 24 * 60 * 60_000 },
        lifetimeUser: { plan: 'lifetime', expiresAtMs: now - 400 * 24 * 60 * 60_000 },
        activeUser: { plan: 'monthly', expiresAtMs: now + 10 * 24 * 60 * 60_000 },
      },
      now
    );
    assert.equal(removedCount, 1);
    assert.ok(!('oldUser' in cleaned));
    assert.ok('recentExpired' in cleaned);
    assert.ok('lifetimeUser' in cleaned);
    assert.ok('activeUser' in cleaned);
  });
});
