import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  DEFAULT_CATEGORIES,
  hashPrefix,
  parseHashPrefixResponse,
  findSegmentToSkip,
  createSponsorBlockController
} = require('../src/main/sponsorblock');

test('hashPrefix returns 4 lowercase hex chars of SHA-256', () => {
  const p = hashPrefix('dQw4w9WgXcQ');
  assert.match(p, /^[0-9a-f]{4}$/);
  assert.equal(p, hashPrefix('dQw4w9WgXcQ'));
});

test('parseHashPrefixResponse filters videoId, categories, and invalid ranges', () => {
  const payload = [
    {
      videoID: 'other123456',
      segments: [{ UUID: 'u0', category: 'sponsor', segment: [0, 10] }]
    },
    {
      videoID: 'dQw4w9WgXcQ',
      segments: [
        { UUID: 'u2', category: 'outro', segment: [190, 212] },
        { UUID: 'u1', category: 'intro', segment: [0, 12.5] },
        { UUID: 'u3', category: 'selfpromo', segment: [30, 45] },
        { UUID: 'u4', category: 'sponsor', segment: [50, 40] }
      ]
    }
  ];
  const segs = parseHashPrefixResponse(payload, 'dQw4w9WgXcQ', DEFAULT_CATEGORIES);
  assert.deepEqual(segs, [
    { id: 'u1', category: 'intro', start: 0, end: 12.5 },
    { id: 'u2', category: 'outro', start: 190, end: 212 }
  ]);
});

test('findSegmentToSkip skips matching segment, guards skippedIds, and clamps outro', () => {
  const segs = [
    { id: 'u1', category: 'intro', start: 0, end: 10 },
    { id: 'u2', category: 'outro', start: 180, end: 205 }
  ];
  const skipped = new Set();
  const m1 = findSegmentToSkip(segs, 2.0, skipped, 200);
  assert.equal(m1.seg.id, 'u1');
  assert.equal(m1.targetSec, 10);

  skipped.add('u1');
  assert.equal(findSegmentToSkip(segs, 2.0, skipped, 200), null);

  const m2 = findSegmentToSkip(segs, 185, skipped, 200);
  assert.equal(m2.seg.id, 'u2');
  assert.equal(m2.targetSec, 199.5);
});

test('createSponsorBlockController never fetches when disabled (opt-in guard)', async () => {
  let fetchCalls = 0;
  const ctrl = createSponsorBlockController({
    getSettings: () => ({ sponsorBlockEnabled: false }),
    seekTo: () => {},
    fetchFn: async () => {
      fetchCalls += 1;
      return { ok: true, status: 200, json: async () => [] };
    }
  });
  ctrl.onState({ videoId: 'dQw4w9WgXcQ', paused: false, isAd: false, currentTime: 5, duration: 212 });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(fetchCalls, 0);
});

test('createSponsorBlockController fetches, skips once per segment, enforces cooldown and A-B loop suppression', async () => {
  let fetchCalls = 0;
  let clock = 10000;
  const seeks = [];
  const skippedEvents = [];
  let abLoopActive = false;

  const ctrl = createSponsorBlockController({
    getSettings: () => ({ sponsorBlockEnabled: true, sponsorBlockCategories: ['intro', 'outro'] }),
    seekTo: (sec) => { seeks.push(sec); },
    hasABLoop: () => abLoopActive,
    onSkipped: (info) => { skippedEvents.push(info); },
    now: () => clock,
    fetchFn: async () => {
      fetchCalls += 1;
      return {
        ok: true,
        status: 200,
        json: async () => [{
          videoID: 'dQw4w9WgXcQ',
          segments: [
            { UUID: 's1', category: 'intro', segment: [0, 15] },
            { UUID: 's2', category: 'outro', segment: [18, 25] }
          ]
        }]
      };
    }
  });

  // First tick triggers async fetch
  ctrl.onState({ videoId: 'dQw4w9WgXcQ', paused: false, isAd: false, currentTime: 2, duration: 200 });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(fetchCalls, 1);

  // Second tick uses cache and skips intro
  clock += 2000;
  ctrl.onState({ videoId: 'dQw4w9WgXcQ', paused: false, isAd: false, currentTime: 3, duration: 200 });
  assert.deepEqual(seeks, [15]);
  assert.equal(skippedEvents.length, 1);
  assert.equal(skippedEvents[0].category, 'intro');

  // Within 1500ms cooldown: does not skip s2 yet
  clock += 500;
  ctrl.onState({ videoId: 'dQw4w9WgXcQ', paused: false, isAd: false, currentTime: 19, duration: 200 });
  assert.deepEqual(seeks, [15]);

  // With A-B loop active after cooldown: suppressed
  clock += 2000;
  abLoopActive = true;
  ctrl.onState({ videoId: 'dQw4w9WgXcQ', paused: false, isAd: false, currentTime: 19, duration: 200 });
  assert.deepEqual(seeks, [15]);

  // Disable A-B loop -> skips s2
  abLoopActive = false;
  ctrl.onState({ videoId: 'dQw4w9WgXcQ', paused: false, isAd: false, currentTime: 19, duration: 200 });
  assert.deepEqual(seeks, [15, 25]);
  assert.equal(fetchCalls, 1);
});

test('createSponsorBlockController caches 404 responses and resets on track change', async () => {
  let fetchCalls = 0;
  const ctrl = createSponsorBlockController({
    getSettings: () => ({ sponsorBlockEnabled: true }),
    seekTo: () => {},
    fetchFn: async () => {
      fetchCalls += 1;
      return { ok: false, status: 404, json: async () => [] };
    }
  });
  ctrl.onState({ videoId: 'aaaaaaaaaaa', paused: false, isAd: false, currentTime: 1, duration: 120 });
  await new Promise((r) => setTimeout(r, 10));
  ctrl.onState({ videoId: 'aaaaaaaaaaa', paused: false, isAd: false, currentTime: 5, duration: 120 });
  assert.equal(fetchCalls, 1);

  ctrl.onState({ videoId: 'bbbbbbbbbbb', paused: false, isAd: false, currentTime: 1, duration: 120 });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(fetchCalls, 2);
});
