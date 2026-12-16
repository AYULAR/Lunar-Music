import test from 'node:test';
import assert from 'node:assert/strict';

import {
  fmt, fmtSpeed, fmtSemis, pageScrollKey, barePlId,
  hiResThumb, ytimgDowngrade, parseHexRgb, rgbToHsl, hslToRgb, greeting,
  fmtOffsetSec, computeLyricsActiveIndex
} from '../renderer/modules/utils.js';
import {
  KEY_ACTIONS, bindingFor, displayKey, keyDescriptor, isTextEntryTarget
} from '../renderer/modules/keybindings.js';
import { computeLunarPhase } from '../renderer/modules/ambient.js';
import { vizResample, stepVizAutosens, createVisualizer } from '../renderer/modules/visualizer.js';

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

  assert.equal(isTextEntryTarget(null), false);
  assert.equal(isTextEntryTarget({ tagName: 'INPUT', type: 'text' }), true);
  assert.equal(isTextEntryTarget({ tagName: 'INPUT', type: 'search' }), true);
  assert.equal(isTextEntryTarget({ tagName: 'TEXTAREA' }), true);
  assert.equal(isTextEntryTarget({ tagName: 'SELECT' }), true);
  assert.equal(isTextEntryTarget({ tagName: 'DIV', isContentEditable: true }), true);
  assert.equal(isTextEntryTarget({ tagName: 'INPUT', type: 'range' }), false);
  assert.equal(isTextEntryTarget({ tagName: 'INPUT', type: 'checkbox' }), false);
  assert.equal(isTextEntryTarget({ tagName: 'BUTTON' }), false);
  assert.equal(isTextEntryTarget({ tagName: 'A' }), false);
  assert.equal(isTextEntryTarget({ tagName: 'DIV' }), false);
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

test('stepVizAutosens freezes sensitivity on silence and clamps safely', () => {
  const paused = stepVizAutosens(2.5, false, false, true, 1);
  assert.equal(paused.autosens, 2.5);
  assert.equal(paused.sensInit, true);

  const shrunk = stepVizAutosens(2.5, true, true, true, 1);
  assert.ok(shrunk.autosens < 2.5);
  assert.equal(shrunk.sensInit, false);

  const capped = stepVizAutosens(15, false, true, true, 1);
  assert.equal(capped.autosens, 12);

  const floored = stepVizAutosens(0.001, true, true, false, 1);
  assert.equal(floored.autosens, 0.02);
});

test('createVisualizer decays smoothly on pause, avoids ceiling spike on resume, and draws wave mode', () => {
  const prevWin = globalThis.window;
  const prevDoc = globalThis.document;
  const prevRaf = globalThis.requestAnimationFrame;
  const prevCaf = globalThis.cancelAnimationFrame;
  const origPerfDesc = Object.getOwnPropertyDescriptor(globalThis.performance, 'now');

  let fakeNow = 1000;
  let nextRafId = 1;
  const rafQueue = new Map();
  let frameMaxBarRatio = 0;
  let frameMinBarX = Infinity;
  let frameFillCalls = 0;
  let drawCalls = 0;

  const mockCtx = {
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    lineJoin: 'round',
    globalAlpha: 1,
    save() {},
    restore() {},
    clearRect() { frameMaxBarRatio = 0; frameMinBarX = Infinity; frameFillCalls = 0; drawCalls++; },
    fillRect() {},
    beginPath() {},
    arc() {},
    moveTo() {},
    lineTo() {},
    bezierCurveTo() {},
    closePath() {},
    fill() { frameFillCalls++; },
    stroke() {},
    roundRect(x, y, w, h) {
      if (x < frameMinBarX) frameMinBarX = x;
      if (y < mockCanvas.height) {
        const visibleH = mockCanvas.height - y;
        const maxH = mockCanvas.height * 0.26;
        const ratio = visibleH / maxH;
        if (ratio > frameMaxBarRatio) frameMaxBarRatio = ratio;
      }
    },
    rect(x, y, w, h) { this.roundRect(x, y, w, h); },
    createLinearGradient() { return { addColorStop() {} }; }
  };

  const mockCanvas = {
    width: 1000,
    height: 800,
    style: {},
    getContext() { return mockCtx; }
  };
  const artGlowEl = { style: {} };

  try {
    Object.defineProperty(globalThis.performance, 'now', {
      configurable: true,
      writable: true,
      value: () => fakeNow
    });
    globalThis.window = {
      innerWidth: 1000,
      innerHeight: 800,
      devicePixelRatio: 1,
      addEventListener() {}
    };
    globalThis.document = {
      hidden: false,
      hasFocus: () => true,
      body: { classList: { contains: () => false, toggle() {} } },
      documentElement: { style: { setProperty() {} } },
      addEventListener() {}
    };
    globalThis.requestAnimationFrame = (cb) => {
      const id = nextRafId++;
      rafQueue.set(id, cb);
      return id;
    };
    globalThis.cancelAnimationFrame = (id) => {
      rafQueue.delete(id);
    };

    const tickFrame = (stepMs = 17) => {
      fakeNow += stepMs;
      const entries = [...rafQueue.entries()];
      rafQueue.clear();
      for (const [, cb] of entries) cb(fakeNow);
    };

    let sidebarRight = 200;
    let toolbarBottom = 48;
    const viz = createVisualizer({
      canvas: mockCanvas,
      getExpanded: () => true,
      getAccentRgb: () => '167, 139, 250',
      getSidebarEl: () => ({ getBoundingClientRect: () => ({ right: sidebarRight }) }),
      getToolbarEl: () => ({ getBoundingClientRect: () => ({ bottom: toolbarBottom }) }),
      artGlowEl
    });

    viz.applyVisualizer(true);
    viz.setPlaying(true);
    const steadyBands = new Array(48).fill(0.08);
    for (let f = 0; f < 10; f++) {
      viz.setLevels({ bands: steadyBands });
      tickFrame(17);
    }
    const ratioWhilePlaying = frameMaxBarRatio;
    assert.ok(ratioWhilePlaying > 0.05 && ratioWhilePlaying < 0.95, `unexpected playing ratio: ${ratioWhilePlaying}`);
    assert.ok(rafQueue.size > 0, 'rAF should stay active while playing');

    // Pause: should continue decaying across multiple frames before stopping rAF.
    viz.setPlaying(false);
    tickFrame(17);
    const ratioRightAfterPause = frameMaxBarRatio;
    assert.ok(ratioRightAfterPause > 0.02, `paused visualizer should not drop to 0 in one frame (got ${ratioRightAfterPause})`);
    assert.ok(rafQueue.size > 0, 'rAF should continue running during smooth decay');

    let framesToSettle = 0;
    while (rafQueue.size > 0 && framesToSettle < 120) {
      tickFrame(20);
      framesToSettle++;
    }
    assert.equal(rafQueue.size, 0, 'rAF should stop once pause decay finishes');
    assert.ok(framesToSettle >= 3 && framesToSettle < 120, `expected smooth multi-frame settle, got ${framesToSettle}`);

    // Resume BEFORE new audio samples arrive: bars must NOT spike to ceiling.
    viz.setPlaying(true);
    for (let f = 0; f < 5; f++) {
      tickFrame(17);
      assert.ok(frameMaxBarRatio < 0.15, `pre-sample resume frame should stay near zero, got ${frameMaxBarRatio}`);
    }
    for (let f = 0; f < 6; f++) {
      viz.setLevels({ bands: steadyBands });
      tickFrame(17);
      assert.ok(frameMaxBarRatio < 0.95, `resume must not spike to ceiling, got ${frameMaxBarRatio}`);
    }

    // Bars mode batches all bars into a single ctx.fill() call (plus 24 particle fills).
    assert.ok(frameFillCalls <= 26, `bars mode should batch all bars into 1 fill call (got ${frameFillCalls})`);

    // Normal expanded mode positions canvas clear of sidebar & toolbar; theater mode expands to full screen.
    assert.equal(mockCanvas.style.left, '200px');
    assert.equal(mockCanvas.style.top, '48px');
    assert.equal(mockCanvas.width, 800);
    assert.equal(mockCanvas.height, 752);
    assert.ok(frameMinBarX < 20, `bars should draw starting near canvas local x=0 (got ${frameMinBarX})`);
    sidebarRight = 0;
    toolbarBottom = 0;
    viz.updateLayout();
    tickFrame(17);
    assert.equal(mockCanvas.style.left, '0px');
    assert.equal(mockCanvas.style.top, '0px');
    assert.equal(mockCanvas.width, 1000);
    assert.equal(mockCanvas.height, 800);
    assert.ok(frameMinBarX < 20, `bars should extend to left edge in theater mode (got ${frameMinBarX})`);

    // Wave mode renders cleanly without throwing.
    const drawsBeforeWave = drawCalls;
    viz.applyVizParams({ vizStyle: 'wave' });
    tickFrame(17);
    assert.ok(drawCalls > drawsBeforeWave, 'wave mode frame should draw cleanly');
  } finally {
    if (origPerfDesc) Object.defineProperty(globalThis.performance, 'now', origPerfDesc);
    else delete globalThis.performance.now;
    globalThis.window = prevWin;
    globalThis.document = prevDoc;
    globalThis.requestAnimationFrame = prevRaf;
    globalThis.cancelAnimationFrame = prevCaf;
  }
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
