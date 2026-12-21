import assert from 'node:assert/strict';
import test from 'node:test';
import { GroupMetadataCache } from './groupMetadataCache.ts';

test('GroupMetadataCache caches values within TTL and refetches after expiry', async () => {
  const cache = new GroupMetadataCache<{ subject: string }>({ defaultTtlMs: 5000 });
  let calls = 0;
  const fetcher = async () => {
    calls += 1;
    return { subject: `Group v${calls}` };
  };

  const first = await cache.getOrFetch('g1@g.us', fetcher, { nowMs: 1000 });
  const second = await cache.getOrFetch('g1@g.us', fetcher, { nowMs: 2000 });
  assert.equal(calls, 1);
  assert.equal(first.subject, 'Group v1');
  assert.equal(second.subject, 'Group v1');

  cache.set('g1@g.us', { subject: 'Group v1' }, 1000);
  const expired = await cache.getOrFetch('g1@g.us', fetcher, { nowMs: 7000 });
  assert.equal(calls, 2);
  assert.equal(expired.subject, 'Group v2');
});

test('GroupMetadataCache deduplicates concurrent in-flight fetches', async () => {
  const cache = new GroupMetadataCache<{ id: string }>({ defaultTtlMs: 60_000 });
  let calls = 0;
  const fetcher = async () => {
    calls += 1;
    await new Promise((resolve) => setTimeout(resolve, 25));
    return { id: 'ok' };
  };

  const [a, b, c] = await Promise.all([
    cache.getOrFetch('same@g.us', fetcher),
    cache.getOrFetch('same@g.us', fetcher),
    cache.getOrFetch('same@g.us', fetcher),
  ]);

  assert.equal(calls, 1);
  assert.equal(a.id, 'ok');
  assert.equal(b.id, 'ok');
  assert.equal(c.id, 'ok');
});

test('GroupMetadataCache invalidates targeted groups and evicts oldest past maxEntries', () => {
  const cache = new GroupMetadataCache<number>({ defaultTtlMs: 60_000, maxEntries: 10 });
  for (let i = 0; i < 12; i += 1) {
    cache.set(`g${i}@g.us`, i, 1000);
  }
  assert.equal(cache.get('g0@g.us', 60_000, 1500), null);
  assert.equal(cache.get('g1@g.us', 60_000, 1500), null);
  assert.equal(cache.get('g11@g.us', 60_000, 1500), 11);

  cache.invalidate('g11@g.us');
  assert.equal(cache.get('g11@g.us', 60_000, 1500), null);
  assert.equal(cache.get('g10@g.us', 60_000, 1500), 10);
});
