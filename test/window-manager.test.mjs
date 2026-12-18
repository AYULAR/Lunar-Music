import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createWindowManager } = require('../src/main/window-manager.js');

function makeHarness(overrides = {}) {
  const sent = [];
  const guestCalls = [];
  let winBounds = { x: 100, y: 100, width: 1320, height: 840 };
  let minSize = [860, 560];
  let alwaysOnTop = false;
  let guestBounds = null;
  let guestUrl = 'https://music.youtube.com/';
  let guestDestroyed = false;
  let winDestroyed = false;
  const winListeners = {};
  const guestListeners = {};

  const mockWin = {
    isDestroyed: () => winDestroyed,
    isMinimized: () => false,
    isMaximized: () => false,
    minimize: () => {},
    maximize: () => {},
    unmaximize: () => {},
    close: () => {},
    restore: () => {},
    show: () => {},
    focus: () => {},
    getContentBounds: () => ({ width: winBounds.width, height: winBounds.height }),
    getBounds: () => ({ ...winBounds }),
    setBounds: (b) => { winBounds = { ...b }; },
    setMinimumSize: (w, h) => { minSize = [w, h]; },
    setAlwaysOnTop: (v) => { alwaysOnTop = v; },
    loadFile: () => {},
    on: (ev, fn) => { (winListeners[ev] ||= []).push(fn); },
    contentView: { addChildView: () => {} },
    webContents: {
      isDestroyed: () => winDestroyed,
      send: (ch, ...args) => sent.push([ch, ...args]),
      on: () => {},
      once: () => {}
    }
  };

  const mockGuest = {
    setBounds: (b) => { guestBounds = { ...b }; },
    webContents: {
      isDestroyed: () => guestDestroyed,
      getURL: () => guestUrl,
      loadURL: (u) => { guestUrl = u; return Promise.resolve(); },
      setWindowOpenHandler: () => {},
      on: (ev, fn) => { (guestListeners[ev] ||= []).push(fn); },
      session: {}
    }
  };

  const wm = createWindowManager({
    BrowserWindow: function MockBrowserWindow() { return mockWin; },
    WebContentsView: function MockWebContentsView() { return mockGuest; },
    session: { fromPartition: () => ({}) },
    screen: { getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1080 } }) },
    shell: { openExternal: () => Promise.resolve() },
    fs: { writeFileSync: () => {} },
    path: { join: (...parts) => parts.join('/') },
    baseDir: '/app',
    partition: 'persist:test',
    musicHome: 'https://music.youtube.com/',
    loadSettings: () => ({ playbackEngine: 'direct', recordYtmHistory: true }),
    headersCtrl: { install: () => {} },
    sabrEngine: { destroy: () => {} },
    applyAdblock: () => Promise.resolve(),
    runInGuest: (_g, fn, ...args) => {
      guestCalls.push([fn.name, ...args]);
      return Promise.resolve(true);
    },
    guestScripts: {
      guestSetHeadlessUi: function guestSetHeadlessUi() {},
      guestSetVideoChrome: function guestSetVideoChrome() {},
      guestInstallStatsGuard: function guestInstallStatsGuard() {},
      guestSetRecordHistory: function guestSetRecordHistory() {}
    },
    ...overrides
  });

  return {
    wm,
    sent,
    guestCalls,
    getWinBounds: () => winBounds,
    getMinSize: () => minSize,
    getAlwaysOnTop: () => alwaysOnTop,
    getGuestBounds: () => guestBounds,
    setWinDestroyed: (v) => { winDestroyed = v; },
    setGuestDestroyed: (v) => { guestDestroyed = v; }
  };
}

test('windowManager relayout sets 2x2 in player mode, browse bounds, and videoBounds', () => {
  const h = makeHarness();
  h.wm.createWindow();

  assert.deepEqual(h.getGuestBounds(), { x: 0, y: 0, width: 2, height: 2 });

  h.wm.setMode('browse');
  assert.equal(h.wm.getMode(), 'browse');
  assert.deepEqual(h.getGuestBounds(), { x: 0, y: 48, width: 1320, height: 792 });

  h.wm.setVideoBounds({ x: 10.4, y: 20.6, width: 640.2, height: 360.8 });
  h.wm.setVideoMode(true);
  assert.deepEqual(h.getGuestBounds(), { x: 10, y: 21, width: 640, height: 361 });

  h.wm.setVideoMode(false);
  h.wm.setMode('player');
  assert.deepEqual(h.getGuestBounds(), { x: 0, y: 0, width: 2, height: 2 });
});

test('windowManager setVideoBounds ignores invalid bounds <= 10', () => {
  const h = makeHarness();
  h.wm.createWindow();
  h.wm.setVideoBounds({ x: 0, y: 0, width: 10, height: 100 });
  h.wm.setVideoMode(true);
  assert.deepEqual(h.getGuestBounds(), { x: 0, y: 0, width: 2, height: 2 });
});

test('windowManager toggleMiniMode enters and exits mini mode cleanly', () => {
  const h = makeHarness();
  h.wm.createWindow();

  const entered = h.wm.toggleMiniMode();
  assert.equal(entered, true);
  assert.deepEqual(h.getMinSize(), [440, 132]);
  assert.equal(h.getAlwaysOnTop(), true);
  assert.deepEqual(h.getWinBounds(), { x: 1460, y: 930, width: 440, height: 132 });
  assert.deepEqual(h.sent.at(-1), ['mini-mode-changed', true]);

  const exited = h.wm.toggleMiniMode();
  assert.equal(exited, false);
  assert.deepEqual(h.getMinSize(), [860, 560]);
  assert.equal(h.getAlwaysOnTop(), false);
  assert.deepEqual(h.getWinBounds(), { x: 100, y: 100, width: 1320, height: 840 });
  assert.deepEqual(h.sent.at(-1), ['mini-mode-changed', false]);
});

test('windowManager safeSend no-ops safely when window is null or destroyed', () => {
  const h = makeHarness();
  h.wm.safeSend('ping', 1);
  assert.equal(h.sent.length, 0);

  h.wm.createWindow();
  h.wm.safeSend('ping', 2);
  assert.deepEqual(h.sent, [['ping', 2]]);

  h.setWinDestroyed(true);
  h.wm.safeSend('ping', 3);
  assert.equal(h.sent.length, 1);
});
