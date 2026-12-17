import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const readRel = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

test('main.js keeps EPIPE guard and single-instance lock before app.whenReady', () => {
  const mainSrc = readRel('main.js');
  const epipeIdx = mainSrc.indexOf("err.code !== 'EPIPE'");
  const lockIdx = mainSrc.indexOf('app.requestSingleInstanceLock()');
  const readyIdx = mainSrc.indexOf('app.whenReady()');

  assert.ok(epipeIdx >= 0, 'EPIPE guard must exist');
  assert.ok(lockIdx > epipeIdx, 'single-instance lock must follow EPIPE guard');
  assert.ok(readyIdx > lockIdx, 'app.whenReady must be gated after single-instance lock');
});

test('guest queue reader never clicks the official queue button and stats guard is default-deny', () => {
  const guestSrc = readRel('src/main/guest-scripts.js');

  const queueStart = guestSrc.indexOf('function guestGetQueue()');
  const queueEnd = guestSrc.indexOf('function guestInstallStatsGuard()');
  assert.ok(queueStart >= 0 && queueEnd > queueStart);
  const queueFn = guestSrc.slice(queueStart, queueEnd);
  assert.ok(queueFn.includes('ytmusic-player-queue-item'));
  assert.ok(queueFn.includes('e.data'));
  assert.equal(/\.click\s*\(/.test(queueFn), false, 'guestGetQueue must never click the queue button');

  const guardEnd = guestSrc.indexOf('function guestSetRecordHistory(');
  const guardFn = guestSrc.slice(queueEnd, guardEnd);
  assert.ok(guardFn.includes('window.__lunarRecordHistory !== true'), 'stats guard must stay default-deny');
});

test('electron-builder packaging and renderer ES module/theme invariants hold', () => {
  const yml = readRel('electron-builder.yml');
  assert.ok(yml.includes('- src/**'), 'electron-builder.yml must bundle src/**');
  assert.ok(yml.includes('- renderer/**'), 'electron-builder.yml must bundle renderer/**');

  const html = readRel('renderer/index.html');
  assert.match(html, /<script type="module" src="renderer\.js"><\/script>/);

  const rendererSrc = readRel('renderer/renderer.js');
  assert.ok(rendererSrc.includes('window.applyTheme = applyTheme;'), 'window.applyTheme must stay exposed');
});

test('low-power CSS disables backdrop-filter and guestSetVisualizer cancels idle rAF', () => {
  const cssSrc = readRel('renderer/style.css');
  assert.match(cssSrc, /body\.low-power[\s\S]*backdrop-filter:\s*none\s*!important/);

  const guestSrc = readRel('src/main/guest-scripts.js');
  const setVizStart = guestSrc.indexOf('function guestSetVisualizer(');
  const setVizEnd = guestSrc.indexOf('function guestGetVizLevels(');
  assert.ok(setVizStart >= 0 && setVizEnd > setVizStart);
  const setVizFn = guestSrc.slice(setVizStart, setVizEnd);
  assert.ok(setVizFn.includes('cancelAnimationFrame(window.__lunarVizRaf)'), 'guestSetVisualizer must cancel rAF when disabled');

  assert.ok(guestSrc.includes('function guestSetHeadlessUi('), 'guestSetHeadlessUi helper must exist');
  assert.ok(guestSrc.includes('clearInterval(window.__lunarSilenceTimer)'), 'skipSilence must clear timer when disabled');
});

test('fetchGuestQueueItems falls back to fetchUpNextItems for Direct/mpv queue seeding', () => {
  const mainSrc = readRel('main.js');
  const start = mainSrc.indexOf('async function fetchGuestQueueItems(');
  const end = mainSrc.indexOf("ipcMain.handle('get-queue'", start);
  assert.ok(start >= 0 && end > start, 'fetchGuestQueueItems block must exist');
  const fn = mainSrc.slice(start, end);
  assert.ok(fn.includes('fetchUpNextItems(videoId)'), 'fetchGuestQueueItems must fall back to fetchUpNextItems');
});
