import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { computeNormalizationGain } = require('../src/main/audio-math.js');

test('computeNormalizationGain computes inverse dB gain with clamping and safe fallbacks', () => {
  assert.equal(computeNormalizationGain(6, false), 1);
  assert.equal(computeNormalizationGain(0, true), 1);
  assert.equal(computeNormalizationGain(NaN, true), 1);
  assert.equal(computeNormalizationGain(null, true), 1);

  assert.ok(Math.abs(computeNormalizationGain(6, true) - Math.pow(10, -6 / 20)) < 1e-6);
  assert.ok(Math.abs(computeNormalizationGain(-6, true) - Math.pow(10, 6 / 20)) < 1e-6);

  // Clamping: +20 -> -12 dB; -20 -> +9 dB
  assert.ok(Math.abs(computeNormalizationGain(20, true) - Math.pow(10, -12 / 20)) < 1e-6);
  assert.ok(Math.abs(computeNormalizationGain(-20, true) - Math.pow(10, 9 / 20)) < 1e-6);
});
