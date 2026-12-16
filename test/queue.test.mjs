import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createQueueManager } = require('../src/main/queue.js');

function makeTrack(id, title = `Track ${id}`) {
  return { kind: 'song', id, title, subtitle: 'Artist', thumbnail: '', playlistId: '' };
}

test('queue seeding deduplicates concurrent calls and falls back to current track when guest queue is empty', async () => {
  let calls = 0;
  let lastState = { videoId: 'cur12345678', title: 'Now Playing', artist: 'Me', artwork: 'https://img/a.jpg' };
  const q = createQueueManager({
    fetchGuestQueueItems: async () => {
      calls++;
      await new Promise((r) => setTimeout(r, 20));
      return [];
    },
    getLastState: () => lastState
  });

  await Promise.all([q.seedFromGuest(), q.seedFromGuest(), q.seedFromGuest()]);
  assert.equal(calls, 1);
  assert.equal(q.getIndex(), 0);
  assert.equal(q.getList().length, 1);
  assert.equal(q.getList()[0].id, 'cur12345678');
  assert.equal(q.getList()[0].title, 'Now Playing');
});

test('queue playNext, enqueue, moveFront, removeVideo, and advanceItem manipulate remainder correctly', async () => {
  const lastState = { videoId: 't1', title: 'One', artist: 'A', artwork: '' };
  const q = createQueueManager({
    fetchGuestQueueItems: async () => [makeTrack('t1'), makeTrack('t2'), makeTrack('t3')],
    getLastState: () => lastState
  });

  await q.enqueue(makeTrack('t4'));
  assert.deepEqual(q.getList().map((i) => i.id), ['t1', 't2', 't3', 't4']);
  assert.equal(q.getIndex(), 0);

  // Moving t4 to play next inserts right after index 0 and deduplicates trailing t4.
  await q.playNext(makeTrack('t4'));
  assert.deepEqual(q.getList().map((i) => i.id), ['t1', 't4', 't2', 't3']);

  await q.moveFront('t3');
  assert.deepEqual(q.getList().map((i) => i.id), ['t1', 't3', 't4', 't2']);

  await q.removeVideo('t4');
  assert.deepEqual(q.getList().map((i) => i.id), ['t1', 't3', 't2']);

  const n1 = q.advanceItem();
  assert.equal(n1.id, 't3');
  assert.equal(q.getIndex(), 1);
  const n2 = q.advanceItem();
  assert.equal(n2.id, 't2');
  assert.equal(q.advanceItem(), null);
});

test('queue.set accepts array and object state with index clamping', () => {
  const lastState = { videoId: 'b' };
  const q = createQueueManager({
    fetchGuestQueueItems: async () => [],
    getLastState: () => lastState
  });

  q.set([makeTrack('a'), makeTrack('b'), makeTrack('c')]);
  assert.equal(q.getIndex(), 1);

  q.set({ items: [makeTrack('a'), makeTrack('b')], index: 99 });
  assert.equal(q.getIndex(), 1);

  q.reset();
  assert.deepEqual(q.stateNow(), { items: [], index: -1 });
});
