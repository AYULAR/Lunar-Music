import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createSleepTimer } = require('../src/main/sleep-timer');

test('sleepTimer setMinutes, clear, and check expiration', () => {
  let currentNow = 10000;
  const broadcasts = [];
  const faded = [];
  const ctrl = createSleepTimer({
    loadSettings: () => ({ volume: 0.75 }),
    getLastState: () => ({ videoId: 'aaaaaaaaaaa' }),
    getPendingPlayVideoId: () => '',
    broadcast: (s) => broadcasts.push(s),
    fadeOut: (sec) => faded.push(sec),
    pause: () => {},
    setVolume01: () => {},
    now: () => currentNow
  });

  assert.equal(ctrl.setMinutes(-5), null);
  const st = ctrl.setMinutes(2);
  assert.deepEqual(st, { mode: 'minutes', deadline: 10000 + 120000 });
  assert.equal(broadcasts.length, 1);

  currentNow += 60000;
  ctrl.check();
  assert.notEqual(ctrl.get(), null);
  assert.equal(faded.length, 0);

  currentNow += 60000;
  ctrl.check();
  assert.equal(ctrl.get(), null);
  assert.deepEqual(faded, [4]);
  ctrl.clearFade();

  ctrl.setMinutes(5);
  assert.equal(ctrl.clear(), null);
  assert.equal(ctrl.get(), null);
});

test('sleepTimer trackEnd respects onPlayRequested and expires on track change', () => {
  let lastState = { videoId: 'track111111' };
  let pending = '';
  const faded = [];
  const ctrl = createSleepTimer({
    loadSettings: () => ({ volume: 0.8 }),
    getLastState: () => lastState,
    getPendingPlayVideoId: () => pending,
    broadcast: () => {},
    fadeOut: (sec) => faded.push(sec),
    pause: () => {},
    setVolume01: () => {}
  });

  const st = ctrl.setTrackEnd();
  assert.deepEqual(st, { mode: 'trackEnd' });
  assert.equal(ctrl.isTrackEnd(), true);

  // Explicit user play updates prevVideoId so it does not immediately expire
  ctrl.onPlayRequested('track222222');
  pending = 'track222222';
  lastState = { videoId: 'track222222' };
  ctrl.check();
  assert.equal(ctrl.isTrackEnd(), true);
  assert.equal(faded.length, 0);

  // Natural advance to track333333 expires the timer
  pending = '';
  lastState = { videoId: 'track333333' };
  ctrl.check();
  assert.equal(ctrl.get(), null);
  assert.deepEqual(faded, [1.2]);
  ctrl.clearFade();
});
