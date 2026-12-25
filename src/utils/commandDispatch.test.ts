import assert from 'node:assert/strict';
import test from 'node:test';
import { KeyedLaneDispatcher, resolveCommandLaneKey } from './commandDispatch.ts';

test('resolveCommandLaneKey isolates .post and .menu for the same user in the same chat', () => {
  const postKey = resolveCommandLaneKey({
    chatJid: '2348012345678@s.whatsapp.net',
    senderJid: '2348012345678:12@s.whatsapp.net',
    messageId: 'msg-post-1',
    scope: 'command',
    laneTag: 'post',
  });
  const menuKey = resolveCommandLaneKey({
    chatJid: '2348012345678@s.whatsapp.net',
    senderJid: '2348012345678:12@s.whatsapp.net',
    messageId: 'msg-menu-1',
    scope: 'command',
    laneTag: 'menu',
  });
  assert.notEqual(postKey, menuKey);

  // Ordered state-changing commands without laneTag share the same lane
  const lockKey = resolveCommandLaneKey({
    chatJid: '12345@g.us',
    senderJid: '2348012345678@s.whatsapp.net',
    messageId: 'msg-lock',
    scope: 'command',
  });
  const unlockKey = resolveCommandLaneKey({
    chatJid: '12345@g.us',
    senderJid: '2348012345678:3@s.whatsapp.net',
    messageId: 'msg-unlock',
    scope: 'command',
  });
  assert.equal(lockKey, unlockKey);
});

test('KeyedLaneDispatcher runs .menu immediately while .post is still running for the same user', async () => {
  const dispatcher = new KeyedLaneDispatcher();
  const order: string[] = [];

  const postKey = resolveCommandLaneKey({
    chatJid: '2348012345678@s.whatsapp.net',
    senderJid: '2348012345678@s.whatsapp.net',
    messageId: 'post-1',
    laneTag: 'post',
  });
  const menuKey = resolveCommandLaneKey({
    chatJid: '2348012345678@s.whatsapp.net',
    senderJid: '2348012345678@s.whatsapp.net',
    messageId: 'menu-1',
    laneTag: 'menu',
  });

  const pPost = dispatcher.dispatch(postKey, async () => {
    order.push('post:start');
    await new Promise((r) => setTimeout(r, 80));
    order.push('post:end');
  });

  const pMenu = dispatcher.dispatch(menuKey, async () => {
    order.push('menu:start');
    await new Promise((r) => setTimeout(r, 5));
    order.push('menu:end');
  });

  await Promise.all([pPost, pMenu]);
  assert.deepEqual(order, ['post:start', 'menu:start', 'menu:end', 'post:end']);
  assert.equal(dispatcher.getActiveLaneCount(), 0);
});

test('KeyedLaneDispatcher keeps ordered state-changing commands FIFO in the same lane', async () => {
  const dispatcher = new KeyedLaneDispatcher();
  const order: string[] = [];

  const laneKey = resolveCommandLaneKey({
    chatJid: '12345@g.us',
    senderJid: '2348012345678@s.whatsapp.net',
  });

  const p1 = dispatcher.dispatch(laneKey, async () => {
    order.push('lock:start');
    await new Promise((r) => setTimeout(r, 40));
    order.push('lock:end');
  });
  const p2 = dispatcher.dispatch(laneKey, async () => {
    order.push('unlock:start');
    order.push('unlock:end');
  });

  await Promise.all([p1, p2]);
  assert.deepEqual(order, ['lock:start', 'lock:end', 'unlock:start', 'unlock:end']);
});
