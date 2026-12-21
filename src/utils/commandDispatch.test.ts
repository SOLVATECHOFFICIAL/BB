import assert from 'node:assert/strict';
import test from 'node:test';
import { KeyedLaneDispatcher, resolveCommandLaneKey } from './commandDispatch.ts';

test('1000 distinct users execute concurrently without queuing behind a slow user', async () => {
  const dispatcher = new KeyedLaneDispatcher();
  let releaseSlowUser!: () => void;
  const slowGate = new Promise<void>((resolve) => {
    releaseSlowUser = resolve;
  });

  const finishedFast: string[] = [];
  let slowStarted = false;

  // User 0 runs a long blocking command
  const slowPromise = dispatcher.dispatch(
    resolveCommandLaneKey({ chatJid: 'group1@g.us', senderJid: 'user0@s.whatsapp.net' }),
    async () => {
      slowStarted = true;
      await slowGate;
    }
  );

  // Users 1..1000 send commands immediately after User 0
  const fastPromises: Promise<void>[] = [];
  for (let i = 1; i <= 1000; i += 1) {
    const lane = resolveCommandLaneKey({
      chatJid: i % 2 === 0 ? 'group1@g.us' : `user${i}@s.whatsapp.net`,
      senderJid: `user${i}@s.whatsapp.net`,
    });
    fastPromises.push(
      dispatcher.dispatch(lane, async () => {
        finishedFast.push(`user${i}`);
      })
    );
  }

  await Promise.all(fastPromises);
  assert.equal(slowStarted, true);
  assert.equal(finishedFast.length, 1000, 'All 1000 users must finish before slow user 0 finishes');
  assert.equal(dispatcher.getActiveLaneCount(), 1, 'Only slow user 0 lane should remain active');

  releaseSlowUser();
  await slowPromise;
  assert.equal(dispatcher.getActiveLaneCount(), 0, 'All idle lanes must self-clean');
});

test('same user back-to-back commands stay ordered in their own lane', async () => {
  const dispatcher = new KeyedLaneDispatcher();
  const order: string[] = [];
  const lane = resolveCommandLaneKey({
    chatJid: '120363000@g.us',
    senderJid: '2348011112222:14@s.whatsapp.net',
  });
  const laneSameUserOtherDevice = resolveCommandLaneKey({
    chatJid: '120363000@g.us',
    senderJid: '2348011112222:9@s.whatsapp.net',
  });
  assert.equal(lane, laneSameUserOtherDevice);

  const p1 = dispatcher.dispatch(lane, async () => {
    await new Promise((r) => setTimeout(r, 25));
    order.push('first');
  });
  const p2 = dispatcher.dispatch(laneSameUserOtherDevice, async () => {
    order.push('second');
  });

  await Promise.all([p1, p2]);
  assert.deepEqual(order, ['first', 'second']);
  assert.equal(dispatcher.getActiveLaneCount(), 0);
});

test('error in one user lane does not stall that lane or affect other users', async () => {
  const errors: string[] = [];
  const dispatcher = new KeyedLaneDispatcher({
    onError: (laneKey) => errors.push(laneKey),
  });

  const results: string[] = [];
  const p1 = dispatcher.dispatch('dm:u1:u:u1', async () => {
    throw new Error('boom');
  });
  const p2 = dispatcher.dispatch('dm:u1:u:u1', async () => {
    results.push('u1-recovered');
  });
  const p3 = dispatcher.dispatch('dm:u2:u:u2', async () => {
    results.push('u2-ok');
  });

  await Promise.all([p1, p2, p3]);
  assert.equal(errors.length, 1);
  assert.ok(results.includes('u1-recovered'));
  assert.ok(results.includes('u2-ok'));
  assert.equal(dispatcher.getActiveLaneCount(), 0);
});

test('background work uses separate lane from the same user commands', () => {
  const cmdLane = resolveCommandLaneKey({
    chatJid: '120363000@g.us',
    senderJid: '2348011112222@s.whatsapp.net',
    scope: 'command',
  });
  const bgLane = resolveCommandLaneKey({
    chatJid: '120363000@g.us',
    senderJid: '2348011112222@s.whatsapp.net',
    scope: 'background',
    messageId: 'MSG123',
  });
  assert.notEqual(cmdLane, bgLane);
});
