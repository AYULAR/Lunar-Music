import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { computeMpvPitchConfig, buildMpvAudioFilters } = require('../src/main/mpv-audio.js');
const { parseCavaFrame } = require('../src/main/mpv-visualizer.js');

test('computeMpvPitchConfig selects pitch prop normally and rubberband when preserving formants', () => {
  const flat = computeMpvPitchConfig({ pitchSemitones: 0, pitchPreserveFormant: false });
  assert.equal(flat.mpvPitchProp, 1);
  assert.equal(flat.rubberbandFilter, '');

  const shifted = computeMpvPitchConfig({ pitchSemitones: 12, pitchPreserveFormant: false });
  assert.equal(shifted.mpvPitchProp, 2);
  assert.equal(shifted.rubberbandFilter, '');

  const formant = computeMpvPitchConfig({ pitchSemitones: -3, pitchPreserveFormant: true });
  assert.equal(formant.mpvPitchProp, 1);
  assert.match(formant.rubberbandFilter, /^rubberband=pitch-scale=0\.\d+:formant=preserved$/);
});

test('buildMpvAudioFilters builds combined EQ, preamp, loudness, silence skip, limiter, and formant chain', () => {
  assert.equal(buildMpvAudioFilters({ eqEnabled: false, limiter: true }), '');

  const af = buildMpvAudioFilters({
    eqEnabled: true,
    eqGains: [6, 0, -3, 0, 4],
    preampDb: -2,
    loudnessNormalize: true,
    skipSilence: true,
    limiter: true,
    pitchSemitones: 2,
    pitchPreserveFormant: true
  }, 4);
  // preamp -2dB + norm(-4dB) = -6.00dB
  assert.match(af, /^rubberband=pitch-scale=.*formant=preserved,lavfi=\[/);
  assert.ok(af.includes('volume=-6.00dB'));
  assert.ok(af.includes('equalizer=f=60:t=q:w=0.9:g=6.0'));
  assert.ok(af.includes('equalizer=f=910:t=q:w=0.9:g=-3.0'));
  assert.ok(af.includes('equalizer=f=10000:t=q:w=0.9:g=4.0'));
  assert.ok(!af.includes('equalizer=f=230'));
  assert.ok(af.includes('silenceremove=stop_periods=-1:stop_duration=0.6:stop_threshold=-42dB'));
  assert.ok(af.includes('alimiter=limit=0.95:attack=5:release=50'));
});

test('parseCavaFrame converts 16-bit LE binary samples into normalized 0..1 bands', () => {
  assert.equal(parseCavaFrame(Buffer.alloc(10), 48), null);
  const buf = Buffer.alloc(48 * 2);
  buf.writeUInt16LE(65535, 0);
  buf.writeUInt16LE(32768, 2);
  buf.writeUInt16LE(0, 4);
  const frame = parseCavaFrame(buf, 48);
  assert.equal(frame.bands.length, 48);
  assert.equal(frame.bands[0], 1);
  assert.equal(frame.bass, 1);
  assert.ok(Math.abs(frame.bands[1] - 0.5) < 0.001);
  assert.equal(frame.bands[2], 0);
});
