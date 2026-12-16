import test from 'node:test';
import assert from 'node:assert/strict';

import {
  fmt, fmtSpeed, fmtSemis, pageScrollKey, barePlId,
  hiResThumb, ytimgDowngrade, parseHexRgb, rgbToHsl, hslToRgb, greeting,
  fmtOffsetSec, computeLyricsActiveIndex
} from '../renderer/modules/utils.js';
import {
  KEY_ACTIONS, bindingFor, displayKey, keyDescriptor
} from '../renderer/modules/keybindings.js';
import { computeLunarPhase } from '../renderer/modules/ambient.js';
import { vizResample } from '../renderer/modules/visualizer.js';

test('utils formatting and helper functions behave accurately', () => {
  assert.equal(fmt(0), '0:00');
  assert.equal(fmt(65), '1:05');
  assert.equal(fmt(-3), '0:00');

  assert.equal(fmtSpeed(1), '1.0x');
  assert.equal(fmtSpeed(1.25), '1.25x');
  assert.equal(fmtSemis(2), '+2');
  assert.equal(fmtSemis(-3), '-3');
  assert.equal(fmtSemis(0), '0');

  assert.equal(pageScrollKey({ type: 'page', kind: 'album', id: 'MPRE1' }), 'album:MPRE1');
  assert.equal(pageScrollKey({ type: 'search' }), '');
  assert.equal(barePlId('VLPLabc'), 'PLabc');
  assert.equal(barePlId('PLabc'), 'PLabc');

  assert.equal(hiResThumb('https://i.ytimg.com/vi/abc/hqdefault.jpg'), 'https://i.ytimg.com/vi/abc/sddefault.jpg');
  assert.equal(hiResThumb('https://lh3.googleusercontent.com/x=w120-h120', 800), 'https://lh3.googleusercontent.com/x=w800-h800');
  assert.equal(ytimgDowngrade('https://i.ytimg.com/vi/abc/maxresdefault.jpg'), 'https://i.ytimg.com/vi/abc/sddefault.jpg');
  assert.equal(ytimgDowngrade('https://i.ytimg.com/vi/abc/sddefault.jpg'), 'https://i.ytimg.com/vi/abc/hqdefault.jpg');
  assert.equal(ytimgDowngrade('https://i.ytimg.com/vi/abc/hqdefault.jpg'), '');

  assert.deepEqual(parseHexRgb('#c05f8e'), [192, 95, 142]);
  assert.equal(parseHexRgb('bad'), null);

  const orig = [192, 95, 142];
  const [h, s, l] = rgbToHsl(orig);
  const back = hslToRgb(h, s, l);
  for (let i = 0; i < 3; i++) assert.ok(Math.abs(back[i] - orig[i]) <= 1);

  assert.equal(greeting(8), 'おはようございます');
  assert.equal(greeting(13), 'こんにちは');
  assert.equal(greeting(22), 'こんばんは');
});

test('keybindings helpers handle defaults, overrides, and event descriptors', () => {
  assert.ok(KEY_ACTIONS.length > 5);
  assert.deepEqual(bindingFor({}, 'toggle'), ['Space', 'k']);
  assert.deepEqual(bindingFor({ toggle: ['x'] }, 'toggle'), ['x']);
  assert.equal(displayKey('k'), 'K');
  assert.equal(displayKey('Space'), 'Space');
  assert.equal(keyDescriptor({ key: ' ' }), 'Space');
  assert.equal(keyDescriptor({ key: 'K' }), 'k');
  assert.equal(keyDescriptor({ key: 'Shift' }), null);
});

test('computeLunarPhase returns valid phase name and illumination fraction', () => {
  const res = computeLunarPhase(Date.UTC(2026, 11, 16, 12, 0));
  assert.equal(typeof res.name, 'string');
  assert.ok(res.name.length > 0);
  assert.ok(res.frac >= 0 && res.frac < 1);
  assert.ok(res.illum >= 0 && res.illum <= 1);
});

test('vizResample resamples arbitrary input lengths cleanly', () => {
  const res = vizResample([0, 1, 2], 48);
  assert.equal(res.length, 48);
  assert.equal(res[0], 0);
  assert.equal(res[47], 2);
  for (const v of res) assert.ok(Number.isFinite(v) && v >= 0);
  assert.deepEqual(Array.from(vizResample([], 4)), [0, 0, 0, 0]);
});

test('computeLyricsActiveIndex and fmtOffsetSec handle positive/negative timing offsets', () => {
  const synced = [{ t: 5, text: 'A' }, { t: 10, text: 'B' }, { t: 15, text: 'C' }];
  assert.equal(computeLyricsActiveIndex([], 5, 0), -1);
  assert.equal(computeLyricsActiveIndex(synced, 2, 0), 0);
  assert.equal(computeLyricsActiveIndex(synced, 10, 0), 1);
  // +1.0s offset delays lyric transition until 11.0s
  assert.equal(computeLyricsActiveIndex(synced, 10.5, 1.0), 0);
  assert.equal(computeLyricsActiveIndex(synced, 11.0, 1.0), 1);
  // -1.0s offset advances lyric transition to 9.0s
  assert.equal(computeLyricsActiveIndex(synced, 9.0, -1.0), 1);

  assert.equal(fmtOffsetSec(0), '±0.00s');
  assert.equal(fmtOffsetSec(0.25), '+0.25s');
  assert.equal(fmtOffsetSec(-0.5), '-0.50s');
});
