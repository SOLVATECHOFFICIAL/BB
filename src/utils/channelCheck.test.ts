import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  formatChannelPhone,
  formatFollowerCount,
  parseChannelInviteCode,
  parseOpenGraphChannelHtml,
} from './channelCheck.ts';

test('parseChannelInviteCode extracts valid WhatsApp channel links and rejects invalid hosts', () => {
  assert.equal(
    parseChannelInviteCode('https://whatsapp.com/channel/0029VaAbCdEfGhIjKl12'),
    '0029VaAbCdEfGhIjKl12'
  );
  assert.equal(
    parseChannelInviteCode('https://www.whatsapp.com/channel/0029VaAbCdEfGhIjKl12/?utm=share'),
    '0029VaAbCdEfGhIjKl12'
  );
  assert.equal(
    parseChannelInviteCode('whatsapp.com/channel/0029VaAbCdEfGhIjKl12'),
    '0029VaAbCdEfGhIjKl12'
  );
  assert.equal(parseChannelInviteCode('0029VaAbCdEfGhIjKl12'), '0029VaAbCdEfGhIjKl12');
  // Reject non-WhatsApp hosts (SSRF guard)
  assert.equal(parseChannelInviteCode('https://evil.example/channel/0029VaAbCdEfGhIjKl12'), null);
  assert.equal(parseChannelInviteCode('https://whatsapp.com/group/0029VaAbCdEfGhIjKl12'), null);
  assert.equal(parseChannelInviteCode('short'), null);
});

test('formatChannelPhone formats real phone numbers and never leaks raw JIDs or LIDs', () => {
  assert.equal(formatChannelPhone('2348012345678@s.whatsapp.net'), '+2348012345678');
  assert.equal(formatChannelPhone('2348012345678:12@s.whatsapp.net'), '+2348012345678');
  assert.equal(formatChannelPhone('123456789012345@lid'), null);
  assert.equal(formatChannelPhone(''), null);
});

test('parseOpenGraphChannelHtml parses public metadata without fabricating owner/admins', () => {
  const html = `
    <html><head>
      <meta property="og:title" content="Tech News &amp; Updates | WhatsApp Channel" />
      <meta property="og:description" content="Follow the Tech News channel on WhatsApp. 12.5K followers." />
      <meta property="og:image" content="https://pps.whatsapp.net/v/t61.24694-24/sample.jpg" />
    </head></html>
  `;
  const result = parseOpenGraphChannelHtml(html, '0029VaAbCdEfGhIjKl12');
  assert.equal(result.source, 'public_web');
  assert.equal(result.name, 'Tech News & Updates');
  assert.equal(result.subscribersCount, 12500);
  assert.equal(result.pictureUrl, 'https://pps.whatsapp.net/v/t61.24694-24/sample.jpg');
  assert.equal(result.owner.available, false);
  assert.equal(result.admins.available, false);
});

test('formatFollowerCount formats numbers cleanly', () => {
  assert.equal(formatFollowerCount(12500), '12,500');
  assert.equal(formatFollowerCount(null), 'Unavailable');
});
