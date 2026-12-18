import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clampCrossfadeSec,
  computeEffectiveCrossfadeSec,
  shouldTriggerCrossfade,
  equalPowerGains
} from '../renderer/modules/crossfade-math.js';

test('clampCrossfadeSec clamps values to integer [0, 12]', () => {
  assert.equal(clampCrossfadeSec(0), 0);
  assert.equal(clampCrossfadeSec(-3), 0);
  assert.equal(clampCrossfadeSec('invalid'), 0);
  assert.equal(clampCrossfadeSec(5.4), 5);
  assert.equal(clampCrossfadeSec(20), 12);
});

test('computeEffectiveCrossfadeSec disables short tracks and caps at 1/3 duration', () => {
  assert.equal(computeEffectiveCrossfadeSec(0, 180), 0);
  assert.equal(computeEffectiveCrossfadeSec(6, 7.9), 0);
  assert.equal(computeEffectiveCrossfadeSec(6, 12), 4);
  assert.equal(computeEffectiveCrossfadeSec(6, 180), 6);
});

test('shouldTriggerCrossfade guards paused, abLoop, triggered, early position, and window', () => {
  assert.equal(shouldTriggerCrossfade({
    crossfadeSec: 5, currentTime: 175, duration: 180, paused: false, abLoop: null, triggered: false
  }), true);

  assert.equal(shouldTriggerCrossfade({
    crossfadeSec: 5, currentTime: 174.5, duration: 180, paused: false, abLoop: null, triggered: false
  }), false);

  assert.equal(shouldTriggerCrossfade({
    crossfadeSec: 5, currentTime: 175, duration: 180, paused: true, abLoop: null, triggered: false
  }), false);

  assert.equal(shouldTriggerCrossfade({
    crossfadeSec: 5, currentTime: 175, duration: 180, paused: false, abLoop: { a: 10, b: 178 }, triggered: false
  }), false);

  assert.equal(shouldTriggerCrossfade({
    crossfadeSec: 5, currentTime: 175, duration: 180, paused: false, abLoop: null, triggered: true
  }), false);

  assert.equal(shouldTriggerCrossfade({
    crossfadeSec: 5, currentTime: 0.5, duration: 180, paused: false, abLoop: null, triggered: false
  }), false);
});

test('equalPowerGains follows constant-power curve', () => {
  const start = equalPowerGains(0);
  assert.ok(Math.abs(start.outGain - 1) < 1e-9);
  assert.ok(Math.abs(start.inGain) < 1e-9);

  const mid = equalPowerGains(0.5);
  assert.ok(Math.abs(mid.outGain ** 2 + mid.inGain ** 2 - 1) < 1e-9);

  const end = equalPowerGains(1);
  assert.ok(Math.abs(end.outGain) < 1e-9);
  assert.ok(Math.abs(end.inGain - 1) < 1e-9);
});
