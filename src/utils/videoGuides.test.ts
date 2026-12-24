import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  VIDEO_GUIDE_CATALOG,
  buildYouTubeEmbedUrl,
  buildYouTubeSubscribeUrl,
  buildYouTubeThumbnailUrl,
  buildYouTubeWatchUrl,
  doesAuthorMatchOfficialChannel,
  extractYouTubeChannelKey,
  getAllEnabledGuides,
  getEnabledGuidesForPlacement,
  isPortraitEmbedDimensions,
  isYouTubeShortsUrl,
  mergeVideoGuideEntries,
  normalizeYouTubeChannelUrl,
  normalizeYouTubeUrl,
  parseYouTubeVideoId,
  sanitizeVideoGuideChannelSettings,
  sanitizeVideoGuidesStateMap,
} from './videoGuides.ts';

describe('Video Guides catalog & rules', () => {
  it('defines strictly 15 video slots and excludes license generation', () => {
    assert.equal(VIDEO_GUIDE_CATALOG.length, 15);
    const ids = new Set(VIDEO_GUIDE_CATALOG.map((g) => g.id));
    assert.equal(ids.size, 15);
    for (const g of VIDEO_GUIDE_CATALOG) {
      assert.equal(/generate.*licen/i.test(g.title), false, `Unexpected license-gen title: ${g.title}`);
      assert.equal(/generate.*licen/i.test(g.id), false, `Unexpected license-gen id: ${g.id}`);
      assert.ok(g.steps.length >= 2, `${g.id} should have steps`);
    }
  });

  it('defaults every single video to OFF (hidden everywhere)', () => {
    const merged = mergeVideoGuideEntries({});
    assert.equal(merged.length, 15);
    assert.equal(getAllEnabledGuides(merged).length, 0);
    assert.equal(getEnabledGuidesForPlacement(merged, 'pair').length, 0);
    assert.equal(getEnabledGuidesForPlacement(merged, 'subscription').length, 0);
    assert.equal(getEnabledGuidesForPlacement(merged, 'notifications').length, 0);
    assert.equal(getEnabledGuidesForPlacement(merged, 'groups').length, 0);
  });

  it('only exposes videos explicitly toggled ON, even without a YouTube link', () => {
    const merged = mergeVideoGuideEntries({
      pair_whatsapp: { enabled: true, youtubeUrl: '' },
      verify_email: { enabled: false, youtubeUrl: 'https://youtu.be/dQw4w9WgXcQ' },
      redeem_license: { enabled: true, youtubeUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' },
    });

    const enabled = getAllEnabledGuides(merged);
    assert.deepEqual(
      enabled.map((g) => g.id),
      ['pair_whatsapp', 'redeem_license']
    );
    assert.equal(enabled[0].youtubeId, null);
    assert.equal(enabled[1].youtubeId, 'dQw4w9WgXcQ');
    assert.equal(getEnabledGuidesForPlacement(merged, 'verify_email').length, 0);
    assert.deepEqual(
      getEnabledGuidesForPlacement(merged, 'subscription').map((g) => g.id),
      ['redeem_license']
    );
    assert.deepEqual(
      getEnabledGuidesForPlacement(merged, 'pair').map((g) => g.id),
      ['pair_whatsapp']
    );
  });

  it('parses watch, youtu.be, Shorts, embed, live, and bare YouTube IDs safely', () => {
    assert.equal(parseYouTubeVideoId('https://www.youtube.com/watch?v=dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
    assert.equal(parseYouTubeVideoId('https://youtu.be/dQw4w9WgXcQ?t=12'), 'dQw4w9WgXcQ');
    assert.equal(parseYouTubeVideoId('https://youtube.com/shorts/AbCdEfGhIjK'), 'AbCdEfGhIjK');
    assert.equal(parseYouTubeVideoId('https://www.youtube-nocookie.com/embed/1234567890a'), '1234567890a');
    assert.equal(parseYouTubeVideoId('dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
    assert.equal(parseYouTubeVideoId('https://evil.example/watch?v=dQw4w9WgXcQ'), null);
    assert.equal(parseYouTubeVideoId('javascript:alert(1)'), null);

    assert.equal(normalizeYouTubeUrl('https://youtube.com/shorts/AbCdEfGhIjK'), 'https://youtu.be/AbCdEfGhIjK');
    assert.equal(
      buildYouTubeEmbedUrl('dQw4w9WgXcQ'),
      'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?rel=0&modestbranding=1&playsinline=1&autoplay=1'
    );
    assert.equal(
      buildYouTubeThumbnailUrl('dQw4w9WgXcQ'),
      'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg'
    );
  });

  it('sanitizes unknown IDs and invalid URLs from stored state', () => {
    const clean = sanitizeVideoGuidesStateMap({
      unknown_id: { enabled: true, youtubeUrl: 'https://youtu.be/dQw4w9WgXcQ' },
      pair_whatsapp: { enabled: true, youtubeUrl: 'javascript:alert(1)', title: '  Link Now  ' },
    });
    assert.equal('unknown_id' in clean, false);
    assert.equal(clean.pair_whatsapp.enabled, true);
    assert.equal(clean.pair_whatsapp.youtubeUrl, '');
    assert.equal(clean.pair_whatsapp.title, 'Link Now');
  });

  it('detects Shorts URLs and builds watch URLs accurately', () => {
    assert.equal(isYouTubeShortsUrl('https://youtube.com/shorts/AbCdEfGhIjK'), true);
    assert.equal(isYouTubeShortsUrl('https://www.youtube.com/shorts/AbCdEfGhIjK?feature=share'), true);
    assert.equal(isYouTubeShortsUrl('https://www.youtube.com/watch?v=AbCdEfGhIjK'), false);
    assert.equal(isPortraitEmbedDimensions(113, 200), true);
    assert.equal(isPortraitEmbedDimensions(200, 113), false);
    assert.equal(isPortraitEmbedDimensions(undefined, 200), false);
    assert.equal(buildYouTubeWatchUrl('AbCdEfGhIjK', true), 'https://www.youtube.com/shorts/AbCdEfGhIjK');
    assert.equal(buildYouTubeWatchUrl('AbCdEfGhIjK', false), 'https://www.youtube.com/watch?v=AbCdEfGhIjK');

    const merged = mergeVideoGuideEntries({
      pair_whatsapp: {
        enabled: true,
        youtubeUrl: 'https://www.youtube.com/shorts/AbCdEfGhIjK',
        verifiedStatus: 'verified',
        verifiedAuthorName: 'PSYCHO Labs',
      },
    });
    const pair = merged.find((g) => g.id === 'pair_whatsapp')!;
    assert.equal(pair.isShort, true);
    assert.equal(pair.verifiedStatus, 'verified');
    assert.equal(pair.verifiedAuthorName, 'PSYCHO Labs');
  });

  it('normalizes official YouTube channel URLs, builds subscribe links, and matches authors', () => {
    assert.equal(normalizeYouTubeChannelUrl('@PSYCHOLabs'), 'https://www.youtube.com/@PSYCHOLabs');
    assert.equal(
      normalizeYouTubeChannelUrl('https://youtube.com/@PSYCHOLabs/videos'),
      'https://www.youtube.com/@PSYCHOLabs'
    );
    assert.equal(
      normalizeYouTubeChannelUrl('https://www.youtube.com/channel/UC1234567890abcdefghij'),
      'https://www.youtube.com/channel/UC1234567890abcdefghij'
    );
    assert.equal(normalizeYouTubeChannelUrl('https://evil.example/@PSYCHOLabs'), '');
    assert.equal(extractYouTubeChannelKey('https://www.youtube.com/@PSYCHOLabs'), '@psycholabs');
    assert.equal(
      buildYouTubeSubscribeUrl('@PSYCHOLabs'),
      'https://www.youtube.com/@PSYCHOLabs?sub_confirmation=1'
    );

    const settings = sanitizeVideoGuideChannelSettings({
      channelUrl: '@PSYCHOLabs',
      channelName: 'PSYCHO Labs',
      strictChannelOnly: true,
    });
    assert.equal(settings.channelUrl, 'https://www.youtube.com/@PSYCHOLabs');
    assert.equal(settings.strictChannelOnly, true);
    assert.equal(
      doesAuthorMatchOfficialChannel('https://www.youtube.com/@psycholabs', 'Other', settings),
      true
    );
    assert.equal(
      doesAuthorMatchOfficialChannel('https://www.youtube.com/channel/UC99999999999999999999', 'PSYCHO Labs', settings),
      true
    );
    assert.equal(
      doesAuthorMatchOfficialChannel('https://www.youtube.com/@randomchannel', 'Random Channel', settings),
      false
    );
    assert.equal(
      doesAuthorMatchOfficialChannel('https://www.youtube.com/@randomchannel', 'Random Channel', {
        channelUrl: '',
        channelName: '',
        strictChannelOnly: false,
      }),
      null
    );
  });
});
