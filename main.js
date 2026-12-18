const { app, BrowserWindow, WebContentsView, ipcMain, session, shell, Menu, screen, globalShortcut, Notification, dialog, net: electronNet } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { spawn } = require('node:child_process');

// When launched from a desktop launcher the stdout pipe may close early;
// writing to it then throws EPIPE as an uncaught exception. Swallow EPIPE
// from console/stream writes so GUI launches never pop an error dialog.
for (const level of ['log', 'info', 'warn', 'error', 'debug']) {
  const orig = console[level] ? console[level].bind(console) : null;
  if (orig) {
    console[level] = (...args) => {
      try { orig(...args); } catch (err) {
        if (!err || err.code !== 'EPIPE') throw err;
      }
    };
  }
}
for (const stream of [process.stdout, process.stderr]) {
  stream.on('error', (err) => {
    if (!err || err.code !== 'EPIPE') throw err;
  });
}

// Let the hidden page start playback after we navigate it programmatically.
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
// Trim always-on Chromium subsystems we never use (cast discovery, translate).
app.commandLine.appendSwitch('disable-features', 'MediaRouter,Translate');
if (process.env.AURA_REMOTE_DEBUGGING_PORT) {
  app.commandLine.appendSwitch('remote-debugging-port', process.env.AURA_REMOTE_DEBUGGING_PORT);
}
// Single instance: launching again (e.g. from the desktop launcher)
// focuses the existing window instead of corrupting the shared profile.
const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (win && !win.isDestroyed()) {
      if (win.isMinimized()) win.restore();
      win.show();
      win.focus();
    } else if (app.isReady()) {
      createWindow();
    }
  });
}

const PARTITION = 'persist:lunar-music';
const MUSIC_HOME = 'https://music.youtube.com/';

const { SETTINGS_DEFAULTS, createSettingsStore } = require('./src/main/settings');
const { createSessionHeadersController } = require('./src/main/csp');
const { createYtmHistoryTracker } = require('./src/main/ytm-history');
const { createDirectFallbackTracker } = require('./src/main/direct-fallback');
const { createUpdater } = require('./src/main/updater');
const {
  guestGetState,
  guestToggle,
  guestPause,
  guestPlay,
  guestSetVideoChrome,
  guestSetHeadlessUi,
  guestGetQueue,
  guestInstallStatsGuard,
  guestSetRecordHistory,
  guestInstallVisualizer,
  guestSetVisualizer,
  guestGetVizLevels,
  guestFadeOut,
  guestListOutputs,
  guestSeek,
  guestSetABLoop,
  guestSetRate,
  guestMute,
  guestSetMuted,
  guestApplyAudio,
  guestSetVolume,
  guestClick,
  guestInstallAdHandler,
  guestTogglePlaylistLibrary,
  guestRestorePosition,
  runInGuest,
  ensureGuestPitchShifter
} = require('./src/main/guest-scripts');
const {
  searchTextOf,
  parseRawTwoRowItems,
  collectTyped,
  parseSections,
  parseSearchAll,
  promoteExactMatch,
  parsePlaylistPanel,
  headerInfo,
  trackTotal,
  parseYtmHistoryItems,
  findContinuationToken,
  barePlaylistId
} = require('./src/main/innertube-parsers');
const { createQueueManager } = require('./src/main/queue');
const { createDiscordClient } = require('./src/main/discord');
const { buildMpvAudioFilters, computeMpvPitchConfig } = require('./src/main/mpv-audio');
const { apiRepeatModeOf, createApiServer } = require('./src/main/api-server');
const { createTtlCache } = require('./src/main/cache');
const { createDiskCache } = require('./src/main/disk-cache');
const { parseLrc } = require('./src/main/lyrics');
const { createStatsStore } = require('./src/main/stats');
const { createPoTokenProvider } = require('./src/main/pot-provider');
const { createSabrEngine } = require('./src/main/sabr-engine');

const { loadSettings, saveSettings } = createSettingsStore(() => app.getPath('userData'));
const statsStore = createStatsStore(() => app.getPath('userData'));
const potProvider = createPoTokenProvider({ BrowserWindow, session, net: electronNet });
let directMeta = null;
let directState = { paused: true, currentTime: 0, duration: 0, volume: 0.8, muted: false, playbackRate: 1 };
let directRepeat = 'off';
let directShuffle = false;
const directFallback = createDirectFallbackTracker({ threshold: 2, windowMs: 60000 });
function useDirect() {
  return loadSettings().playbackEngine === 'direct' && directMeta;
}
const sabrEngine = createSabrEngine({
  potProvider,
  getCookieString: async () => {
    try {
      const cookies = await session.fromPartition('persist:lunar-music').cookies.get({ domain: 'youtube.com' });
      return cookies.length ? cookies.map((c) => `${c.name}=${c.value}`).join('; ') : '';
    } catch {
      return '';
    }
  },
  onMeta: (meta) => safeSend('direct:stream-meta', meta),
  onChunk: (streamId, chunk) => safeSend('direct:stream-chunk', streamId, chunk),
  onEnd: (streamId) => safeSend('direct:stream-end', streamId),
  onError: (streamId, msg) => {
    safeSend('direct:stream-error', streamId, msg);
    handleDirectFailure({ videoId: directMeta ? directMeta.id : '', streamId, message: msg });
  }
});
const headersCtrl = createSessionHeadersController({
  isHeadless: () => !videoMode && mode !== 'browse',
  allowYtmStats: () => loadSettings().recordYtmHistory !== false
});
const ytmHistory = createYtmHistoryTracker({
  fetchFn: (url, init) => session.fromPartition(PARTITION).fetch(url, {
    ...init,
    credentials: 'include'
  }),
  log: (...args) => console.log(...args)
});
const queue = createQueueManager({
  fetchGuestQueueItems: (id) => fetchGuestQueueItems(id),
  getLastState: () => lastState
});
const discordClient = createDiscordClient({
  loadSettings,
  getLastState: () => lastState
});
const updater = createUpdater({
  app,
  shell,
  loadSettings,
  sendStatus: (s) => safeSend('updater:state', s)
});
const apiServerCtrl = createApiServer({
  loadSettings,
  getLastState: () => lastState,
  getWin: () => win,
  queue,
  fetchGuestQueueItems: (id) => fetchGuestQueueItems(id),
  withYt: (fn) => withYt(fn),
  mergedSearch: (yt, q) => mergedSearch(yt, q),
  requestPlayVideo: (...args) => requestPlayVideo(...args),
  playerPlay: () => playerPlay(),
  playerPause: () => playerPause(),
  playerToggle: () => playerToggle(),
  playerNext: () => playerNext(),
  playerPrev: () => playerPrev(),
  playerLikeToggle: () => playerLikeToggle(),
  playerSeek: (sec) => playerSeek(sec),
  playerShuffleToggle: () => playerShuffleToggle(),
  playerRepeatClick: () => playerRepeatClick(),
  playerSetVolume01: (vol) => playerSetVolume01(vol),
  playerMuteToggle: () => playerMuteToggle()
});
function apiRepeatMode() { return apiRepeatModeOf(lastState); }
function discordDisconnect() { discordClient.disconnect(); }
function maybeUpdateDiscord() { discordClient.maybeUpdate(); }
function syncApiServer() { apiServerCtrl.sync(); }
function stopApiServer(cb) { apiServerCtrl.stop(cb); }
function safeSend(channel, ...args) {
  if (win && !win.isDestroyed() && win.webContents && !win.webContents.isDestroyed()) {
    win.webContents.send(channel, ...args);
  }
}

/* ------------------------------------------------------------------ */

let win = null;
let winMinimized = false;
let winVisible = true;
let guest = null;
let mode = 'player'; // 'player' | 'browse'
let lastState = null;
let pendingPlayVideoId = null;
let pendingPlayPlaylistId = '';
let playlistToggleInFlight = false;
let pendingSince = 0;
let pendingRetried = false;
let restoringPlayback = false;
let pollingStarted = false;
let downloading = false;
let testNavigated = false;
let testSwitchDone = false;
let lastDebugKey = '';

let videoMode = false;
let videoBounds = null;
let lastGuestHeadless = null;
function syncGuestHeadless(force = false) {
  if (!guestReady()) return;
  const want = !videoMode && mode !== 'browse';
  if (!force && want === lastGuestHeadless) return;
  lastGuestHeadless = want;
  runInGuest(guest, guestSetHeadlessUi, want).catch(() => {});
}
function relayout() {
  if (!win || !guest) return;
  if (videoMode && videoBounds) {
    guest.setBounds(videoBounds);
    syncGuestHeadless();
    return;
  }
  const { width, height } = win.getContentBounds();
  if (mode === 'browse') {
    guest.setBounds({ x: 0, y: 48, width, height: Math.max(0, height - 48) });
  } else {
    // Player mode: the official page only exists as a hidden playback engine.
    // A 2x2 view keeps the <video> alive while our own UI fills the window.
    guest.setBounds({ x: 0, y: 0, width: 2, height: 2 });
  }
  syncGuestHeadless();
}

function setMode(next) {
  mode = next === 'browse' ? 'browse' : 'player';
  if (mode === 'browse' && guest && !guest.webContents.isDestroyed()) {
    const u = guest.webContents.getURL();
    if (!u || u === 'about:blank') {
      applyAdblock(guest.webContents.session)
        .catch(() => {})
        .finally(() => {
          if (guest && !guest.webContents.isDestroyed()) {
            const cur = guest.webContents.getURL();
            if (!cur || cur === 'about:blank') guest.webContents.loadURL(MUSIC_HOME).catch(() => {});
          }
        });
    }
  }
  relayout();
  safeSend('mode-changed', mode);
}

let adblockPromise = null;
function applyAdblock(sess) {
  if (adblockPromise) return adblockPromise;
  adblockPromise = (async () => {
    try {
      const { ElectronBlocker } = require('@ghostery/adblocker-electron');
      const fsp = require('node:fs/promises');
      const enginePath = path.join(app.getPath('userData'), 'adblock-engine.bin');
      const blocker = await ElectronBlocker.fromPrebuiltAdsAndTracking((...args) => fetch(...args), {
        path: enginePath,
        read: fsp.readFile,
        write: fsp.writeFile
      });
      blocker.enableBlockingInSession(sess);
      headersCtrl.setAdblockHandler((details, cb) => blocker.onHeadersReceived(details, cb));
      headersCtrl.setAdblockBeforeRequestHandler((details, cb) => blocker.onBeforeRequest(details, cb));
      headersCtrl.install(sess);
      console.log('[lunar] adblock enabled');
    } catch (err) {
      adblockPromise = null;
      console.warn('[lunar] adblock unavailable, continuing without it:', err.message);
    }
  })();
  return adblockPromise;
}

function ytDlpPath() {
  if (app.isPackaged) {
    const exe = process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp';
    const bundled = path.join(process.resourcesPath, 'yt-dlp', exe);
    if (fs.existsSync(bundled)) return bundled;
  }
  return process.env.YTDLP_PATH || 'yt-dlp';
}

function startPolling() {
  if (pollingStarted) return;
  pollingStarted = true;
  const tick = async () => {
    let delay = 1000;
    try {
      const st = loadSettings();
      if (useMpv()) {
        const state = {
          videoId: mpvMeta.id,
          title: mpvMeta.title || '',
          artist: (mpvMeta.subtitle || '').split(' • ')[0] || '',
          album: '',
          artwork: mpvMeta.thumbnail || '',
          paused: mpvState.paused,
          currentTime: mpvState.currentTime,
          duration: mpvState.duration,
          volume: (mpvState.volume || 0) / 100,
          muted: mpvState.muted,
          playbackRate: mpvState.speed,
          shuffleActive: mpvShuffle,
          repeatLabel: mpvRepeat === 'off' ? 'Repeat off' : mpvRepeat === 'one' ? 'Repeat one' : 'Repeat all',
          liked: !!mpvMeta.liked,
          artistId: mpvMeta.artistId || '',
          albumId: mpvMeta.albumId || '',
          isAd: false,
          href: ''
        };
        lastState = state;
        registerYtmHistory(state);
        maybeNotify(state);
        safeSend('player-state', state);
        delay = mpvState.paused ? 1000 : 500;
      } else if (st.playbackEngine === 'direct') {
        if (useDirect()) {
          const state = {
            videoId: directMeta.id,
            title: directMeta.title || '',
            artist: (directMeta.subtitle || '').split(' • ')[0] || '',
            album: '',
            artwork: directMeta.thumbnail || '',
            paused: !!directState.paused,
            currentTime: directState.currentTime || 0,
            duration: directState.duration || 0,
            volume: directState.volume != null ? directState.volume : (st.volume != null ? st.volume : 0.8),
            muted: !!directState.muted,
            playbackRate: directState.playbackRate || 1,
            shuffleActive: directShuffle,
            repeatLabel: directRepeat === 'off' ? 'Repeat off' : directRepeat === 'one' ? 'Repeat one' : 'Repeat all',
            liked: !!directMeta.liked,
            artistId: directMeta.artistId || '',
            albumId: directMeta.albumId || '',
            isAd: false,
            href: ''
          };
          lastState = state;
          registerYtmHistory(state);
          maybeNotify(state);
          delay = directState.paused ? 1000 : 500;
        }
      } else if (guest && !guest.webContents.isDestroyed() && !guest.webContents.isLoading()) {
        let state = await runInGuest(guest, guestGetState);
        if (state && prevPolledVideoId && state.videoId && state.videoId !== prevPolledVideoId
            && lastState && state.title && state.title === lastState.title && !state.isAd) {
          // MediaSession metadata lags the URL change on auto-advance;
          // give it a moment so the new id is never paired with the old
          // track's title (wrong toast/mini-title for a few seconds).
          await new Promise((r) => setTimeout(r, 300));
          const fresh = await runInGuest(guest, guestGetState).catch(() => null);
          if (fresh && fresh.videoId === state.videoId) state = fresh;
        }
        if (state) {
          // Guest auto-advance (track ended) would otherwise ignore our
          // seeded queue. If the guest moved on its own while a seeded
          // queue is active, walk our index: adopt the expected next track
          // if the guest landed on it, otherwise play it ourselves.
          let suppressSend = false;
          const qIdx = queue.getIndex();
          const qList = queue.getList();
          if (prevPolledVideoId && state.videoId && state.videoId !== prevPolledVideoId
              && !pendingPlayVideoId && !state.isAd && qIdx >= 0) {
            const expected = qList[qIdx + 1];
            if (expected && expected.id === state.videoId) {
              queue.setIndex(qIdx + 1);
            } else if (expected) {
              queue.setIndex(qIdx + 1);
              const item = qList[qIdx + 1];
              console.log('[lunar] seeded queue overrides guest auto-advance:', item.id);
              // The guest briefly starts its own next track: pause it
              // and don't let its state reach the UI/history/notifications.
              suppressSend = true;
              runInGuest(guest, guestPause).catch(() => {});
              requestPlayVideo(item.id, item.playlistId || '', item).catch(() => {});
            } else {
              queue.reset();
            }
          }
          const prevVideoBeforeUpdate = prevPolledVideoId;
          const prevPausedForViz = !!(lastState && lastState.paused);
          if (!suppressSend) {
            lastState = state;
            prevPolledVideoId = state.videoId || prevPolledVideoId;
          }
          if (!suppressSend && !state.paused && prevPausedForViz && vizActive) kickVizSampleLoop();
          const trackChangedForAudio = !suppressSend && !!state.videoId && state.videoId !== prevVideoBeforeUpdate;
          if (pendingPlayVideoId && state.videoId === pendingPlayVideoId && state.paused && !playlistToggleInFlight) {
            await runInGuest(guest, guestPlay);
          }
          if (pendingPlayVideoId && state.videoId === pendingPlayVideoId && !state.paused) pendingPlayVideoId = null;
          if (pendingPlayVideoId && Date.now() - pendingSince > 12000) {
            pendingPlayVideoId = null;
          } else if (pendingPlayVideoId && state.videoId && state.videoId !== pendingPlayVideoId && !pendingRetried && !playlistToggleInFlight && Date.now() - pendingSince > 3500) {
            pendingRetried = true;
            console.log('[lunar] retrying navigation to', pendingPlayVideoId);
            const list = pendingPlayPlaylistId && /^[A-Za-z0-9_-]+$/.test(String(pendingPlayPlaylistId)) ? `&list=${pendingPlayPlaylistId}` : '';
            await runInGuest(guest, guestPause);
            guest.webContents.loadURL(`https://music.youtube.com/watch?v=${pendingPlayVideoId}${list}`)
              .catch((err) => console.log('[lunar] retry loadURL failed:', err.message));
          }
          if (!suppressSend) registerYtmHistory(state);
          if (!suppressSend) maybeNotify(state);
          const savedVol = st.volume;
          if (!state.muted && !restoringPlayback && savedVol != null && Math.abs((state.volume || 0) - savedVol) > 0.02 && Date.now() - lastVolumeApplyAt > 1500) {
            lastVolumeApplyAt = Date.now();
            runInGuest(guest, guestSetVolume, savedVol);
          }
          if ((st.loudnessNormalize && trackChangedForAudio) || ((st.eqEnabled || st.skipSilence || st.loudnessNormalize) && Date.now() - lastAudioApplyAt > 2500)) {
            lastAudioApplyAt = Date.now();
            runInGuest(guest, guestApplyAudio, st);
          }
          const switchId = process.env.AURA_TEST_SWITCH_ID;
          if (switchId && process.env.AURA_TEST_VIDEO_ID && state.videoId === process.env.AURA_TEST_VIDEO_ID && !state.paused && !testSwitchDone) {
            testSwitchDone = true;
            setTimeout(() => {
              console.log('[lunar:test-switch] requesting', switchId);
              requestPlayVideo(switchId);
            }, 1000);
          }
          if (process.env.AURA_DEBUG) {
            const key = `${state.videoId}|${state.paused}|${state.isAd}|${Math.floor(state.currentTime)}`;
            if (key !== lastDebugKey) {
              lastDebugKey = key;
              console.log(`[lunar:state] id=${state.videoId} paused=${state.paused} ad=${state.isAd} mut=${state.muted} vol=${state.volume} t=${state.currentTime.toFixed(1)}/${state.duration.toFixed(1)} title="${state.title}" artist="${state.artist}" art=${state.artwork ? 'yes' : 'no'}`);
            }
          }
          if (!suppressSend) safeSend('player-state', state);
          delay = state.paused ? (state.videoId ? 1000 : 3000) : 500;
        }
      }
      if (lastState) {
        if (prevPolledPaused === false && lastState.paused) savePlaybackStateNow(true);
        prevPolledPaused = !!lastState.paused;
        savePlaybackStateNow(false);
      }
      maybeUpdateDiscord();
      statsStore.recordTick(lastState);
      checkSleepTimer();
      maybeSendNextUp();
    } catch { /* guest navigating; retry next tick */ }
    setTimeout(tick, delay);
  };
  tick();
}

function createWindow() {
  const isMac = process.platform === 'darwin';
  const winOptions = {
    width: 1320,
    height: 840,
    minWidth: 860,
    minHeight: 560,
    backgroundColor: '#111111',
    title: 'Lunar Music',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  };
  if (isMac) {
    winOptions.titleBarStyle = 'hiddenInset';
    winOptions.trafficLightPosition = { x: 14, y: 18 };
  } else {
    winOptions.frame = false;
  }
  win = new BrowserWindow(winOptions);

  win.loadFile(path.join(__dirname, 'renderer', 'index.html'), {
    search: process.env.AURA_START_VIEW ? `view=${process.env.AURA_START_VIEW}` : ''
  });
  win.webContents.on('did-finish-load', () => {
    const cap = process.env.AURA_CAPTURE_PATH;
    if (!cap) return;
    setTimeout(async () => {
      try {
        const img = await win.webContents.capturePage();
        fs.writeFileSync(cap, img.toPNG());
        console.log('[lunar] captured', cap);
      } catch (err) {
        console.error('[lunar] capture failed', err);
      }
    }, 3500);
  });
  win.on('resize', relayout);
  winMinimized = false;
  winVisible = true;
  win.on('minimize', () => { winMinimized = true; syncGuestVisualizerActive(); });
  win.on('restore', () => { winMinimized = false; syncGuestVisualizerActive(); });
  win.on('hide', () => { winVisible = false; syncGuestVisualizerActive(); });
  win.on('show', () => { winVisible = true; syncGuestVisualizerActive(); });
  win.on('closed', () => {
    win = null;
    sabrEngine.destroy();
  });

  let cachesWarmed = false;
  const sess = session.fromPartition(PARTITION);
  headersCtrl.install(sess);

  guest = new WebContentsView({
    webPreferences: {
      partition: PARTITION,
      contextIsolation: true,
      sandbox: true
    }
  });
  win.contentView.addChildView(guest);
  guest.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://music.youtube.com') || url.startsWith('https://www.youtube.com')) {
      guest.webContents.loadURL(url);
    } else {
      shell.openExternal(url).catch(() => {});
    }
    return { action: 'deny' };
  });
  guest.webContents.on('dom-ready', () => {
    runInGuest(guest, guestInstallStatsGuard);
    runInGuest(guest, guestSetRecordHistory, loadSettings().recordYtmHistory !== false);
  });
  guest.webContents.on('did-finish-load', () => {
    if (!guestReady()) return;
    console.log('[lunar] guest loaded:', guest.webContents.getURL());
    runInGuest(guest, guestInstallAdHandler).then((ok) => {
      if (!guestReady()) return;
      console.log('[lunar] guest ad handler installed:', ok);
      const st = loadSettings();
      runInGuest(guest, guestApplyAudio, st);
      runInGuest(guest, guestInstallStatsGuard);
      runInGuest(guest, guestSetRecordHistory, st.recordYtmHistory !== false);
      guestVizEnabledSent = null;
      lastGuestHeadless = null;
      syncGuestHeadless(true);
      runInGuest(guest, guestInstallVisualizer).then(() => syncGuestVisualizerActive());
      if (!restoringPlayback) {
        runInGuest(guest, guestSetVolume, st.volume != null ? st.volume : 0.8);
      }
      if (Number(st.pitchSemitones) || (Number(st.playbackRate) && Number(st.playbackRate) !== 1)) {
        applyPlaybackRate();
      }
      if (videoMode) runInGuest(guest, guestSetVideoChrome, true);
    });
    if (!playbackRestored) {
      playbackRestored = true;
      restorePlaybackState().catch((err) => console.log('[lunar] playback restore failed:', err.message));
    }
    // Warm home/library caches only after the guest page is up, delayed
    // a few seconds so startup stays responsive (signed-out library
    // warm is a no-op).
    if (!cachesWarmed) {
      cachesWarmed = true;
      setTimeout(() => {
        fetchHomePage().catch(() => {});
        fetchLibraryPage().catch(() => {});
      }, 4000);
    }
    const testId = process.env.AURA_TEST_VIDEO_ID;
    if (testId && !testNavigated && /music\.youtube\.com\/?$/.test(guest.webContents.getURL())) {
      testNavigated = true;
      pendingPlayVideoId = testId;
      pendingSince = Date.now();
      console.log('[lunar] test autoplay:', testId);
      guest.webContents.loadURL(`https://music.youtube.com/watch?v=${testId}`).catch(() => {});
    }
  });
  // Defer background boot (adblock + hidden guest page load) slightly until after
  // the main UI finishes its initial paint so startup feels instantaneous.
  let bgBooted = false;
  const bootBackgroundServices = async () => {
    if (bgBooted) return;
    bgBooted = true;
    if (!guestReady()) return;
    if (loadSettings().playbackEngine === 'guest') {
      await applyAdblock(sess);
      if (!guestReady()) return;
      const cur = guest.webContents.getURL();
      if (!cur || cur === 'about:blank') {
        guest.webContents.loadURL(MUSIC_HOME).catch(() => {});
      }
    } else if (!playbackRestored) {
      playbackRestored = true;
      restorePlaybackState().catch((err) => console.log('[lunar] playback restore failed:', err.message));
    }
  };
  win.webContents.once('did-finish-load', () => {
    setTimeout(() => { bootBackgroundServices().catch(() => {}); }, 80);
  });
  setTimeout(() => { bootBackgroundServices().catch(() => {}); }, 1200);
  relayout();
  startPolling();
}

/* ------------------------------- IPC ------------------------------- */

async function pushStateNow() {
  if (!guestReady() || loadSettings().playbackEngine !== 'guest') return;
  const prevPaused = !!(lastState && lastState.paused);
  const state = await runInGuest(guest, guestGetState).catch(() => null);
  if (state) {
    lastState = state;
    safeSend('player-state', state);
    if (!state.paused && prevPaused && vizActive) kickVizSampleLoop();
  }
}
async function playerToggle() {
  if (useMpv()) { mpvSend(['cycle', 'pause']); return true; }
  if (useDirect()) { safeSend('direct:cmd', { type: 'toggle' }); return true; }
  const r = await runInGuest(guest, guestToggle);
  await pushStateNow();
  return r;
}
async function playerNext() {
  const nextItem = queue.advanceItem();
  if (nextItem) {
    await requestPlayVideo(nextItem.id, nextItem.playlistId || '', nextItem);
    return { custom: true, item: nextItem };
  }
  if (useMpv()) {
    const r = await mpvAdvance(1);
    return r || { custom: false };
  }
  if (useDirect()) {
    const r = await directAdvance(1);
    return r || { custom: false };
  }
  return runInGuest(guest, guestClick, 'next');
}
async function playerPrev() {
  // Standard transport behaviour: past the first few seconds, "previous"
  // restarts the current track; near the start it goes to the prior track
  // (seeded queue position when seeded, otherwise the guest's own prev).
  const st = lastState;
  if (st && st.videoId && (st.currentTime || 0) > 3) {
    const r = await playerSeek(0);
    await pushStateNow();
    return r;
  }
  const qIdx = queue.getIndex();
  if (qIdx > 0) {
    queue.setIndex(qIdx - 1);
    const item = queue.getList()[qIdx - 1];
    await requestPlayVideo(item.id, item.playlistId || '', item, { fromPrev: true });
    return { custom: true, item };
  }
  if (useMpv()) {
    const r = await mpvAdvance(-1);
    return r || { custom: false };
  }
  if (useDirect()) {
    const r = await directAdvance(-1);
    return r || { custom: false };
  }
  return runInGuest(guest, guestClick, 'prev');
}
function applyMediaKeys() {
  try { globalShortcut.unregisterAll(); } catch { /* ignore */ }
  if (!loadSettings().mediaKeys) return;
  const bind = (accel, fn) => {
    try { globalShortcut.register(accel, () => { Promise.resolve().then(fn).catch(() => {}); }); } catch { /* unsupported */ }
  };
  bind('MediaPlayPause', () => playerToggle());
  bind('MediaNextTrack', () => playerNext());
  bind('MediaPreviousTrack', () => playerPrev());
  bind('MediaStop', () => playerPause());
}
ipcMain.handle('player:toggle', () => playerToggle());
ipcMain.handle('queue:get', () => queue.stateNow());
ipcMain.handle('queue:set', (_e, state) => queue.set(state));
ipcMain.handle('queue:enqueue', async (_e, item) => {
  if (item && item.id) await queue.enqueue(item);
  return queue.stateNow();
});
ipcMain.handle('queue:play-next', async (_e, item) => {
  if (item && item.id) {
    await queue.playNext(item);
    if (useDirect()) sabrEngine.prefetch(item.id);
  }
  return queue.stateNow();
});
ipcMain.handle('queue:remove-video', async (_e, videoId) => queue.removeVideo(videoId));
ipcMain.handle('queue:move-front', async (_e, videoId) => queue.moveFront(videoId));
ipcMain.handle('queue:clear', () => { queue.reset(); return queue.stateNow(); });
ipcMain.handle('player:next', () => playerNext());
let miniMode = false;
let preMiniBounds = null;
ipcMain.handle('window:mini-mode', () => {
  if (!win || win.isDestroyed()) return false;
  if (!miniMode) {
    preMiniBounds = win.getBounds();
    const area = screen.getPrimaryDisplay().workArea;
    win.setMinimumSize(440, 132);
    win.setBounds({ x: area.x + area.width - 460, y: area.y + area.height - 150, width: 440, height: 132 });
    win.setAlwaysOnTop(true);
    miniMode = true;
  } else {
    win.setMinimumSize(860, 560);
    if (preMiniBounds) win.setBounds(preMiniBounds);
    win.setAlwaysOnTop(false);
    miniMode = false;
  }
  safeSend('mini-mode-changed', miniMode);
  return miniMode;
});
ipcMain.handle('player:prev', () => playerPrev());
function guestReady() {
  return guest && !guest.webContents.isDestroyed();
}
function guestLoaded() {
  if (!guestReady()) return false;
  const u = guest.webContents.getURL();
  return !!u && u !== 'about:blank';
}
async function playerPlay() {
  if (useMpv()) { mpvSend(['set_property', 'pause', false]); return true; }
  if (useDirect()) { safeSend('direct:cmd', { type: 'play' }); return true; }
  if (!guestReady()) return false;
  const r = await runInGuest(guest, guestPlay);
  await pushStateNow();
  return r;
}
async function playerPause() {
  if (useMpv()) { clearMpvFade(); mpvSend(['set_property', 'pause', true]); return true; }
  if (useDirect()) { safeSend('direct:cmd', { type: 'pause' }); return true; }
  if (!guestReady()) return false;
  const r = await runInGuest(guest, guestPause);
  await pushStateNow();
  return r;
}
async function playerSeek(sec) {
  const s = Number(sec) || 0;
  if (useMpv()) { mpvSend(['seek', s, 'absolute']); return true; }
  if (useDirect()) { safeSend('direct:cmd', { type: 'seek', sec: s }); return true; }
  if (!guestReady()) return false;
  return runInGuest(guest, guestSeek, s);
}
async function playerSetVolume01(vol) {
  const v = Math.max(0, Math.min(1, Number(vol) || 0));
  saveSettings({ volume: v });
  lastVolumeApplyAt = Date.now();
  if (useMpv()) { clearMpvFade(); mpvSend(['set_property', 'volume', Math.round(v * 100)]); return true; }
  if (loadSettings().playbackEngine === 'direct') {
    safeSend('direct:cmd', { type: 'volume', volume: v });
    return true;
  }
  if (!guestReady()) return false;
  return runInGuest(guest, guestSetVolume, v);
}
async function playerMuteToggle() {
  if (useMpv()) { mpvSend(['cycle', 'mute']); return true; }
  if (useDirect()) { safeSend('direct:cmd', { type: 'mute' }); return true; }
  if (!guestReady()) return false;
  return runInGuest(guest, guestMute);
}
async function playerShuffleToggle() {
  if (useMpv()) { mpvShuffle = !mpvShuffle; return mpvShuffle; }
  if (useDirect()) { directShuffle = !directShuffle; return directShuffle; }
  if (!guestReady()) return false;
  return runInGuest(guest, guestClick, 'shuffle');
}
async function playerRepeatClick() {
  if (useMpv()) {
    mpvRepeat = mpvRepeat === 'off' ? 'all' : mpvRepeat === 'all' ? 'one' : 'off';
    return mpvRepeat;
  }
  if (useDirect()) {
    directRepeat = directRepeat === 'off' ? 'all' : directRepeat === 'all' ? 'one' : 'off';
    return directRepeat;
  }
  if (!guestReady()) return false;
  const r = await runInGuest(guest, guestClick, 'repeat');
  await new Promise((res) => setTimeout(res, 250));
  await pushStateNow();
  return r;
}
async function applyPlaybackRate() {
  const st = loadSettings();
  const tempo = Number(st.playbackRate) || 1;
  const semis = Math.round(Number(st.pitchSemitones) || 0);
  if (useMpv()) {
    mpvSend(['set_property', 'speed', tempo]);
    applyMpvAudioSettings(st);
    return true;
  }
  if (useDirect()) {
    safeSend('direct:cmd', { type: 'rate', rate: tempo });
    safeSend('direct:cmd', { type: 'settings', settings: st });
    return true;
  }
  if (!guestReady()) return false;
  // Pitch is handled by our WebAudio shifter on the output side; the
  // guest player itself runs at tempo only (pitch preserved by the
  // element, shifted by the graph), so speed does not change.
  if (semis !== 0) await ensureGuestPitchShifter(guest);
  await runInGuest(guest, guestApplyAudio, loadSettings());
  return runInGuest(guest, guestSetRate, { rate: tempo, preservePitch: true });
}
async function playerSetABLoop(range) {
  const valid = range && isFinite(range.a) && isFinite(range.b) && Number(range.b) > Number(range.a);
  if (useMpv()) {
    if (valid) {
      mpvSend(['set_property', 'ab-loop-a', Number(range.a)]);
      mpvSend(['set_property', 'ab-loop-b', Number(range.b)]);
    } else {
      mpvSend(['set_property', 'ab-loop-a', 'no']);
      mpvSend(['set_property', 'ab-loop-b', 'no']);
    }
    return true;
  }
  if (useDirect()) {
    safeSend('direct:cmd', { type: 'ab-loop', range: valid ? { a: Number(range.a), b: Number(range.b) } : null });
    return true;
  }
  if (!guestReady()) return false;
  return runInGuest(guest, guestSetABLoop, valid ? { a: Number(range.a), b: Number(range.b) } : null);
}
async function playerLikeToggle() {
  if (useMpv() || useDirect()) {
    const meta = useMpv() ? mpvMeta : directMeta;
    try {
      const auth = await getAuthedInnertube();
      if (!auth || !meta) return false;
      if (meta.liked) { await auth.interact.removeRating(meta.id); meta.liked = false; }
      else { await auth.interact.like(meta.id); meta.liked = true; }
      return true;
    } catch { return false; }
  }
  if (!guestReady()) return false;
  return runInGuest(guest, guestClick, 'like');
}
ipcMain.handle('player:shuffle', () => playerShuffleToggle());
ipcMain.handle('player:repeat', () => playerRepeatClick());
ipcMain.handle('player:ab-loop', (_e, range) => playerSetABLoop(range));
ipcMain.handle('player:like', () => playerLikeToggle());
ipcMain.handle('player:speed', (_e, rate) => {
  saveSettings({ playbackRate: Number(rate) || 1 });
  return applyPlaybackRate();
});
ipcMain.handle('player:pitch', (_e, semis) => {
  const v = Math.max(-12, Math.min(12, Math.round(Number(semis) || 0)));
  saveSettings({ pitchSemitones: v });
  return applyPlaybackRate();
});
ipcMain.handle('player:mute', () => playerMuteToggle());
ipcMain.handle('player:seek', (_e, sec) => playerSeek(sec));
ipcMain.handle('player:volume', (_e, vol) => playerSetVolume01(vol));
ipcMain.on('mode:set', (_e, next) => setMode(next));
ipcMain.handle('mode:get', () => mode);

async function requestPlayVideo(id, playlistId, meta, opts) {
  lastPlayMeta = { id, playlistId: playlistId || (meta && meta.playlistId) || '', meta: meta || null };
  if (sleepTimer && sleepTimer.mode === 'trackEnd') sleepPrevVideoId = id;
  if (loadSettings().playbackEngine === 'direct') {
    if (guestLoaded()) await runInGuest(guest, guestPause).catch(() => null);
    if (mpvProc) {
      mpvSend(['set_property', 'pause', true]);
      mpvMeta = null;
    }
    const item = {
      kind: (meta && meta.kind) || 'song', id,
      title: (meta && meta.title) || '', subtitle: (meta && meta.subtitle) || '',
      thumbnail: (meta && meta.thumbnail) || '', playlistId: playlistId || '',
      artistId: (meta && meta.artistId) || '', albumId: (meta && meta.albumId) || ''
    };
    playDirectItem(item, { fromPrev: !!(opts && opts.fromPrev), startPaused: !!(opts && opts.startPaused), seekSec: opts && opts.seekSec });
    return true;
  }
  if (loadSettings().playbackEngine === 'mpv') {
    if (guestLoaded()) await runInGuest(guest, guestPause).catch(() => null);
    sabrEngine.stopStream();
    directMeta = null;
    safeSend('direct:cmd', { type: 'stop' });
    const item = {
      kind: (meta && meta.kind) || 'song', id,
      title: (meta && meta.title) || '', subtitle: (meta && meta.subtitle) || '',
      thumbnail: (meta && meta.thumbnail) || '', playlistId: playlistId || '',
      artistId: (meta && meta.artistId) || '', albumId: (meta && meta.albumId) || ''
    };
    const ok = await ensureMpv(item.kind === 'video');
    if (ok) {
      playMpvItem(item, !!(opts && opts.fromPrev));
      return true;
    }
    console.log('[lunar] mpv unavailable, falling back to guest playback');
  }
  sabrEngine.stopStream();
  directMeta = null;
  safeSend('direct:cmd', { type: 'stop' });
  if (mpvProc) {
    mpvSend(['set_property', 'pause', true]);
    mpvMeta = null;
  }
  if (!guestReady()) return false;
  pendingPlayVideoId = id;
  pendingPlayPlaylistId = playlistId && /^[A-Za-z0-9_-]+$/.test(String(playlistId)) ? String(playlistId) : '';
  pendingSince = Date.now();
  pendingRetried = false;
  const list = pendingPlayPlaylistId ? `&list=${pendingPlayPlaylistId}` : '';
  // loadURL while the old track is playing silently fails to navigate;
  // pause the hidden player first, then navigate.
  await runInGuest(guest, guestPause);
  guest.webContents.loadURL(`https://music.youtube.com/watch?v=${id}${list}`)
    .catch((err) => console.log('[lunar] loadURL failed:', err.message));
  return true;
}
ipcMain.handle('player:play-video', async (_e, videoId, playlistId, meta) => {
  const id = String(videoId || '');
  if (!/^[A-Za-z0-9_-]{11}$/.test(id)) return false;
  // Explicit user picks resync the seeded queue: keep only the tail after
  // the picked item when it came from our queue, otherwise drop the seed
  // (the guest generates a fresh queue around the picked track).
  const qIdx = queue.getIndex();
  const qList = queue.getList();
  let ci = qIdx >= 0 ? qList.findIndex((i, ix) => ix >= qIdx && i.id === id) : -1;
  if (ci < 0) ci = qList.findIndex((i) => i.id === id);
  if (ci >= 0) queue.setIndex(ci);
  else queue.reset();
  await requestPlayVideo(id, playlistId, meta);
  return true;
});

/* ---- InnerTube (youtubei.js) music search, parsed into plain rows ---- */
let ytPromise = null;
async function getInnertube() {
  if (!ytPromise) {
    ytPromise = (async () => {
      const { Innertube } = await import('youtubei.js');
      return Innertube.create({ client: 'WEB_REMIX' });
    })().catch((err) => { ytPromise = null; throw err; });
  }
  return ytPromise;
}

/* Signed-in Innertube client (from the guest session cookie), if present. */
let authYtPromise = null;
let authKey = '';
let lastCookieRefreshAt = 0;
function refreshYtmSessionCookies() {
  const now = Date.now();
  if (now - lastCookieRefreshAt < 15 * 60 * 1000) return;
  lastCookieRefreshAt = now;
  session.fromPartition(PARTITION).fetch('https://music.youtube.com/generate_204', {
    credentials: 'include'
  }).catch(() => {});
}
async function getAuthedInnertube() {
  const cookies = await session.fromPartition(PARTITION).cookies.get({ url: 'https://music.youtube.com' });
  const sapisid = cookies.find((c) => c.name === 'SAPISID');
  if (!sapisid) {
    if (authKey) { diskCache.delete('library'); diskCache.delete('home'); }
    authYtPromise = null; authKey = ''; return null;
  }
  const psidts1 = cookies.find((c) => c.name === '__Secure-1PSIDTS')?.value.slice(0, 12) || '';
  const psidts3 = cookies.find((c) => c.name === '__Secure-3PSIDTS')?.value.slice(0, 12) || '';
  const key = `${sapisid.value.slice(0, 12)}:${psidts1}:${psidts3}`;
  if (authYtPromise && authKey === key) return authYtPromise;
  if (authKey && authKey !== key) { diskCache.delete('library'); diskCache.delete('home'); }
  authKey = key;
  authYtPromise = (async () => {
    const { Innertube } = await import('youtubei.js');
    return Innertube.create({ client: 'WEB_REMIX', cookie: cookies.map((c) => `${c.name}=${c.value}`).join('; ') });
  })().catch((err) => { authYtPromise = null; throw err; });
  return authYtPromise;
}
const cache = createTtlCache({ maxEntries: 200 });
const apiCache = cache.map;
const cached = cache.cached;
const diskCache = createDiskCache(() => path.join(app.getPath('userData'), 'cache'), { maxEntries: 200 });

async function getBestInnertube() {
  try {
    const authed = await getAuthedInnertube();
    if (authed) return authed;
  } catch { /* fall back to signed-out client */ }
  return getInnertube();
}

/* ---- limusic-style direct playback: mpv subprocess via ytdl:// ---- */
const net = require('node:net');
let mpvProc = null;
let mpvClient = null;
let mpvVideoMode = false;
let mpvMeta = null;
let radioQueue = [];
let radioIndex = -1;
let playedStack = [];
let mpvRepeat = 'off';
let mpvShuffle = false;
const mpvState = { paused: true, currentTime: 0, duration: 0, volume: 80, muted: false, speed: 1 };
let mpvTrackLoudnessDb = null;
let mpvFadeTimer = null;
function clearMpvFade() {
  if (mpvFadeTimer) {
    clearInterval(mpvFadeTimer);
    mpvFadeTimer = null;
  }
}
function applyMpvAudioSettings(st = loadSettings()) {
  if (!mpvClient) return;
  const { mpvPitchProp } = computeMpvPitchConfig(st);
  const af = buildMpvAudioFilters(st, mpvTrackLoudnessDb);
  mpvSend(['set_property', 'pitch', mpvPitchProp]);
  mpvSend(['set_property', 'af', af]);
}
function startMpvFadeIn(targetVol01, fadeInSec) {
  clearMpvFade();
  const secs = Number(fadeInSec) || 0;
  if (secs <= 0 || !mpvClient) return;
  const target = Math.max(0, Math.min(1, Number(targetVol01) != null ? Number(targetVol01) : 0.8));
  const steps = Math.max(4, Math.min(40, Math.round(secs * 15)));
  const stepMs = Math.max(30, Math.round((secs * 1000) / steps));
  let step = 0;
  mpvSend(['set_property', 'volume', 0]);
  mpvFadeTimer = setInterval(() => {
    if (!mpvClient) { clearMpvFade(); return; }
    step++;
    const v = target * Math.min(1, step / steps);
    mpvSend(['set_property', 'volume', Math.round(v * 100)]);
    if (step >= steps) clearMpvFade();
  }, stepMs);
}
function useMpv() {
  return loadSettings().playbackEngine === 'mpv' && mpvMeta;
}
function mpvSocketPath() {
  return process.platform === 'win32' ? '\\\\.\\pipe\\lunar-music-mpv' : path.join(app.getPath('userData'), 'mpv.sock');
}
function mpvSend(command) {
  if (!mpvClient) return;
  try { mpvClient.write(JSON.stringify({ command }) + '\n'); } catch { /* ignore */ }
}
async function handleMpvEnded() {
  if (!mpvMeta) return;
  if (mpvRepeat === 'one') {
    mpvSend(['seek', 0, 'absolute']);
    mpvSend(['set_property', 'pause', false]);
    return;
  }
  await mpvAdvance(1);
}
let mpvStartPromise = null;
let radioSeq = 0;
function mpvEvent(msg) {
  if (msg.event === 'property-change') {
    if (msg.name === 'time-pos') mpvState.currentTime = msg.data || 0;
    else if (msg.name === 'duration') mpvState.duration = msg.data || 0;
    else if (msg.name === 'pause') {
      mpvState.paused = !!msg.data;
    }
    else if (msg.name === 'volume') mpvState.volume = msg.data || 0;
    else if (msg.name === 'mute') mpvState.muted = !!msg.data;
    else if (msg.name === 'speed') mpvState.speed = msg.data || 1;
  } else if (msg.event === 'end-file' && msg.reason === 'eof') {
    handleMpvEnded().catch(() => {});
  }
}
async function ensureMpv(wantVideo) {
  // Audio-only for now: an mpv video window would be a separate top-level
  // window (not embedded), which is not acceptable UX. Embedded video
  // needs the guest player-page toggle or a Tauri/child-window embed.
  const want = false;
  void wantVideo;
  if (mpvProc && mpvVideoMode === want && mpvClient) return true;
  if (mpvStartPromise) return mpvStartPromise;
  mpvStartPromise = (async () => {
    if (mpvProc && mpvVideoMode === want && mpvClient) return true;
    if (mpvProc) {
      try { mpvSend(['quit']); } catch { /* ignore */ }
      try { if (mpvClient) mpvClient.destroy(); } catch { /* ignore */ }
      try { mpvProc.kill(); } catch { /* ignore */ }
      mpvProc = null;
      mpvClient = null;
    }
    mpvVideoMode = want;
    const sock = mpvSocketPath();
    if (process.platform !== 'win32') { try { fs.unlinkSync(sock); } catch { /* ignore */ } }
    const args = ['--idle=yes'];
    if (!want) args.push('--no-video', '--ytdl-format=bestaudio');
    args.push('--audio-client-name=lunar-music-mpv', `--input-ipc-server=${sock}`, '--really-quiet');
    const bin = process.env.MPV_PATH || 'mpv';
    const proc = spawn(bin, args, { windowsHide: true, stdio: ['pipe', 'ignore', 'ignore'] });
    mpvProc = proc;
    let spawnFailed = false;
    proc.on('error', (err) => {
      spawnFailed = true;
      console.log('[lunar] mpv spawn failed:', err.message);
    });
    proc.on('exit', () => {
      if (mpvProc === proc) {
        try { if (mpvClient) mpvClient.destroy(); } catch { /* ignore */ }
        mpvProc = null;
        mpvClient = null;
      }
    });
    for (let i = 0; i < 40; i++) {
      if (spawnFailed || mpvProc !== proc) return false;
      const client = net.connect(sock);
      try {
        await new Promise((resolve, reject) => {
          client.once('connect', resolve);
          client.once('error', reject);
        });
        mpvClient = client;
        break;
      } catch {
        try { client.destroy(); } catch { /* ignore */ }
        mpvClient = null;
        if (i === 39 || spawnFailed) {
          try { proc.kill(); } catch { /* ignore */ }
          if (mpvProc === proc) mpvProc = null;
          return false;
        }
        await new Promise((r) => setTimeout(r, 250));
      }
    }
    if (!mpvClient) return false;
    let buf = '';
    mpvClient.on('data', (chunk) => {
      buf += chunk.toString();
      let idx;
      while ((idx = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, idx);
        buf = buf.slice(idx + 1);
        if (!line.trim()) continue;
        try { mpvEvent(JSON.parse(line)); } catch { /* ignore */ }
      }
    });
    mpvClient.on('error', () => {});
    mpvClient.on('close', () => { mpvClient = null; });
    ['time-pos', 'duration', 'pause', 'volume', 'mute', 'speed'].forEach((prop, i) => {
      mpvSend(['observe_property', i + 1, prop]);
    });
    const st = loadSettings();
    mpvSend(['set_property', 'volume', Math.round((st.volume != null ? st.volume : 0.8) * 100)]);
    mpvSend(['set_property', 'speed', Number(st.playbackRate) || 1]);
    applyMpvAudioSettings(st);
    return true;
  })().finally(() => { mpvStartPromise = null; });
  return mpvStartPromise;
}
async function loadRadioQueue(videoId) {
  const seq = ++radioSeq;
  try {
    const yt = await getBestInnertube();
    const panel = await yt.music.getUpNext(String(videoId));
    if (seq !== radioSeq) return;
    radioQueue = parsePlaylistPanel(panel);
    apiCache.set(`queue:${videoId}`, {
      at: Date.now(),
      value: { title: 'Up next', subtitle: '', thumbnail: '', kind: 'queue', sections: [{ title: '', items: radioQueue }] }
    });
    radioIndex = radioQueue.findIndex((i) => i.id === videoId);
    if (radioIndex < 0) radioIndex = 0;
  } catch {
    if (seq !== radioSeq) return;
    radioQueue = [];
    radioIndex = -1;
  }
}
function playMpvItem(item, fromPrev) {
  if (mpvMeta && !fromPrev && mpvMeta.id !== item.id) {
    playedStack.push(mpvMeta);
    if (playedStack.length > 50) playedStack.shift();
  }
  mpvMeta = { ...item };
  mpvState.currentTime = 0;
  mpvState.duration = 0;
  mpvState.paused = false;
  mpvTrackLoudnessDb = null;
  const st = loadSettings();
  applyMpvAudioSettings(st);
  if (Number(st.fadeInSec) > 0) {
    startMpvFadeIn(st.volume != null ? st.volume : 0.8, st.fadeInSec);
  } else {
    clearMpvFade();
  }
  const pl = item.playlistId && /^[A-Za-z0-9_-]{2,80}$/.test(String(item.playlistId)) ? `&list=${item.playlistId}` : '';
  const url = `https://music.youtube.com/watch?v=${item.id}${pl}`;
  mpvSend(['loadfile', `ytdl://${url}`, 'replace']);
  if (st.loudnessNormalize) {
    const vid = item.id;
    getBestInnertube().then((yt) => yt.music.getInfo(vid)).then((info) => {
      const db = info && info.player_config && info.player_config.audio_config && info.player_config.audio_config.loudness_db;
      if (mpvMeta && mpvMeta.id === vid && Number.isFinite(Number(db)) && loadSettings().loudnessNormalize) {
        mpvTrackLoudnessDb = Number(db);
        applyMpvAudioSettings(loadSettings());
      }
    }).catch(() => {});
  }
  loadRadioQueue(item.id);
}
function playDirectItem(item, opts = {}) {
  if (directMeta && !opts.fromPrev && directMeta.id !== item.id) {
    playedStack.push(directMeta);
    if (playedStack.length > 50) playedStack.shift();
  }
  directMeta = { ...item };
  directState.currentTime = Number(opts.seekSec) || 0;
  directState.duration = Number(item.durationSec) || 0;
  directState.paused = !!opts.startPaused;
  const st = loadSettings();
  const seekSec = Math.max(0, Number(opts.seekSec) || 0);
  safeSend('direct:cmd', {
    type: 'prepare',
    videoId: item.id,
    meta: item,
    settings: st,
    startPaused: !!opts.startPaused,
    seekSec,
    crossfadeSec: Number(opts.crossfadeSec) || 0
  });
  sabrEngine.startStream(item.id, { startTimeMs: Math.round(seekSec * 1000) });
  loadRadioQueue(item.id).then(() => {
    const qList = queue.getList();
    const qIdx = queue.getIndex();
    const seededNext = qIdx >= 0 ? qList[qIdx + 1] : null;
    const radioNext = !seededNext && radioIndex >= 0 ? radioQueue[radioIndex + 1] : null;
    const nextItem = seededNext || radioNext;
    if (nextItem && nextItem.id) sabrEngine.prefetch(nextItem.id);
  }).catch(() => {});
}
async function directAdvance(dir, opts = {}) {
  const cf = Number(opts.crossfadeSec) || 0;
  if (dir > 0) {
    const seededNext = queue.advanceItem();
    if (seededNext) {
      playDirectItem(seededNext, { crossfadeSec: cf });
      return { custom: true, item: seededNext };
    }
    if (directShuffle && radioQueue.length > 1) {
      let nextIdx = Math.floor(Math.random() * radioQueue.length);
      if (nextIdx === radioIndex) nextIdx = (nextIdx + 1) % radioQueue.length;
      radioIndex = nextIdx;
      const pick = radioQueue[radioIndex];
      playDirectItem(pick, { crossfadeSec: cf });
      return { custom: false, item: pick };
    }
    if (radioIndex >= 0 && radioIndex + 1 < radioQueue.length) {
      radioIndex++;
      playDirectItem(radioQueue[radioIndex], { crossfadeSec: cf });
      return { custom: false, item: radioQueue[radioIndex] };
    }
    if (directRepeat === 'all' && radioQueue.length) {
      radioIndex = 0;
      playDirectItem(radioQueue[0], { crossfadeSec: cf });
      return { custom: false, item: radioQueue[0] };
    }
    return null;
  }
  const prev = playedStack.pop();
  if (prev) {
    playDirectItem(prev, { fromPrev: true });
    return { custom: false, item: prev };
  }
  safeSend('direct:cmd', { type: 'seek', sec: 0 });
  return null;
}
ipcMain.on('direct:state', (_e, s) => {
  if (!s || loadSettings().playbackEngine !== 'direct' || !directMeta || s.videoId !== directMeta.id) return;
  directState = {
    paused: !!s.paused,
    currentTime: Number(s.currentTime) || 0,
    duration: Number(s.duration) || 0,
    volume: s.volume != null ? Number(s.volume) : directState.volume,
    muted: !!s.muted,
    playbackRate: Number(s.playbackRate) || 1
  };
  const merged = {
    ...s,
    shuffleActive: directShuffle,
    repeatLabel: directRepeat === 'off' ? 'Repeat off' : directRepeat === 'one' ? 'Repeat one' : 'Repeat all',
    liked: !!directMeta.liked,
    artistId: directMeta.artistId || s.artistId || '',
    albumId: directMeta.albumId || s.albumId || ''
  };
  lastState = merged;
  if (!s.paused && Number(s.currentTime) > 0.5) directFallback.recordSuccess();
  safeSend('player-state', merged);
  statsStore.recordTick(merged);
  if (sleepTimer && sleepTimer.mode === 'trackEnd' && sleepPrevVideoId && merged.videoId && merged.videoId !== sleepPrevVideoId) {
    clearSleepTimer();
    playerPause().catch(() => {});
  }
  maybeUpdateDiscord();
  savePlaybackStateNow(false);
});
ipcMain.on('direct:ended', (_e, videoId) => {
  if (loadSettings().playbackEngine !== 'direct' || !directMeta || videoId !== directMeta.id) return;
  if (directRepeat === 'one') {
    playDirectItem(directMeta, { fromPrev: true });
    return;
  }
  directAdvance(1).catch(() => {});
});
ipcMain.on('direct:crossfade', (_e, info) => {
  if (loadSettings().playbackEngine !== 'direct' || !directMeta || !info || info.videoId !== directMeta.id) return;
  if (sleepTimer && sleepTimer.mode === 'trackEnd') return;
  const fadeSec = Math.max(0, Math.min(12, Number(info.fadeSec) || 0));
  if (fadeSec <= 0) return;
  if (directRepeat === 'one') {
    playDirectItem(directMeta, { fromPrev: true, crossfadeSec: fadeSec });
    return;
  }
  directAdvance(1, { crossfadeSec: fadeSec }).catch(() => {});
});
async function switchDirectToGuest({ reason = '', message = '', auto = false } = {}) {
  const trackToReplay = directMeta
    ? { ...directMeta }
    : (lastPlayMeta && lastPlayMeta.id
      ? { id: lastPlayMeta.id, playlistId: lastPlayMeta.playlistId || '', ...(lastPlayMeta.meta || {}) }
      : null);
  saveSettings({ playbackEngine: 'guest' });
  directFallback.reset();
  sabrEngine.stopStream();
  directMeta = null;
  safeSend('direct:cmd', { type: 'stop' });
  if (guest && !guest.webContents.isDestroyed()) {
    const u = guest.webContents.getURL();
    if (!u || u === 'about:blank') {
      await applyAdblock(guest.webContents.session).catch(() => {});
      if (!trackToReplay && guest && !guest.webContents.isDestroyed()) {
        guest.webContents.loadURL(MUSIC_HOME).catch(() => {});
      }
    }
  }
  if (trackToReplay && trackToReplay.id) {
    await requestPlayVideo(trackToReplay.id, trackToReplay.playlistId || '', trackToReplay).catch(() => {});
  }
  console.log(`[lunar] switched direct -> guest (${auto ? 'auto' : 'manual'}): ${reason || message || 'user request'}`);
  return { ok: true, playbackEngine: 'guest' };
}
function handleDirectFailure({ videoId = '', streamId = 0, message = '' } = {}) {
  if (loadSettings().playbackEngine !== 'direct') return;
  const res = directFallback.recordFailure({ videoId, streamId, message });
  if (res.deduplicated) return;
  console.log(`[lunar] direct playback error (${res.count}/${res.threshold}):`, videoId, message);
  sabrEngine.stopStream();
  if (res.reachedThreshold && loadSettings().directAutoFallback !== false) {
    switchDirectToGuest({ reason: res.reason, message, auto: true }).catch(() => {});
    safeSend('direct:fallback', {
      mode: 'auto',
      reason: res.reason,
      message: String(message || ''),
      videoId: String(videoId || ''),
      count: res.count
    });
  } else {
    safeSend('direct:fallback', {
      mode: 'manual',
      reason: res.reason,
      message: String(message || ''),
      videoId: String(videoId || ''),
      count: res.count
    });
  }
}
ipcMain.on('direct:error', (_e, info) => {
  if (loadSettings().playbackEngine !== 'direct' || !info) return;
  handleDirectFailure({ videoId: info.videoId, streamId: info.streamId || 0, message: info.message });
});
ipcMain.handle('direct:fallback-to-guest', async () => switchDirectToGuest({ reason: '手動切替', auto: false }));
ipcMain.handle('direct:seek-stream', (_e, sec) => {
  if (!useDirect()) return false;
  const s = Math.max(0, Number(sec) || 0);
  sabrEngine.startStream(directMeta.id, { startTimeMs: Math.round(s * 1000) });
  return true;
});
async function mpvAdvance(dir) {
  if (dir > 0) {
    const seededNext = queue.advanceItem();
    if (seededNext) {
      const n = seededNext;
      const ok = await ensureMpv(n.kind === 'video');
      if (ok) playMpvItem(n);
      return { custom: true, item: n };
    }
    if (mpvShuffle && radioQueue.length > 1) {
      let nextIdx = Math.floor(Math.random() * radioQueue.length);
      if (nextIdx === radioIndex) nextIdx = (nextIdx + 1) % radioQueue.length;
      radioIndex = nextIdx;
      const pick = radioQueue[radioIndex];
      const ok = await ensureMpv(pick.kind === 'video');
      if (ok) playMpvItem(pick);
      return { custom: false, item: pick };
    }
    if (radioIndex >= 0 && radioIndex + 1 < radioQueue.length) {
      radioIndex++;
      const ok = await ensureMpv(radioQueue[radioIndex].kind === 'video');
      if (ok) playMpvItem(radioQueue[radioIndex]);
      return { custom: false, item: radioQueue[radioIndex] };
    }
    if (mpvRepeat === 'all' && radioQueue.length) {
      radioIndex = 0;
      const ok = await ensureMpv(radioQueue[0].kind === 'video');
      if (ok) playMpvItem(radioQueue[0]);
      return { custom: false, item: radioQueue[0] };
    }
    return null;
  }
  const prev = playedStack.pop();
  if (prev) {
    const ok = await ensureMpv(prev.kind === 'video');
    if (ok) playMpvItem(prev, true);
    return { custom: false, item: prev };
  }
  mpvSend(['seek', 0, 'absolute']);
  return null;
}

/* Playback history lives only in the signed-in YouTube Music account.
   The hidden guest player does not reliably send the watch-history
   pingback, so register each play explicitly via WEB_REMIX TrackInfo
   (addToWatchHistory + periodic watch-time updates). */
let lastHistoryId = '';
let prevPolledVideoId = '';
let lastPlayMeta = null;
let lastPlaybackSaveAt = 0;
let prevPolledPaused = true;
let playbackRestored = false;
function savePlaybackStateNow(force) {
  const st = loadSettings();
  if (st.resumePlayback === false) return;
  const s = lastState;
  if (!s || !s.videoId || !s.duration) return;
  const now = Date.now();
  if (!force && now - lastPlaybackSaveAt < 5000) return;
  lastPlaybackSaveAt = now;
  const metaOk = lastPlayMeta && lastPlayMeta.id === s.videoId;
  saveSettings({
    playbackState: {
      videoId: s.videoId,
      playlistId: metaOk ? lastPlayMeta.playlistId || '' : '',
      meta: metaOk && lastPlayMeta.meta ? lastPlayMeta.meta : {
        kind: 'song', title: s.title || '', subtitle: s.artist || '', thumbnail: s.artwork || ''
      },
      positionSec: Math.round(s.currentTime || 0),
      durationSec: Math.round(s.duration || 0),
      paused: !!s.paused,
      rate: s.playbackRate || 1,
      shuffle: !!s.shuffleActive,
      repeatMode: apiRepeatMode(),
      queueList: queue.getIndex() >= 0 ? [...queue.getList()] : [],
      queueIndex: queue.getIndex(),
      savedAt: now
    }
  });
}
async function restorePlaybackState() {
  const st = loadSettings();
  const ps = st.playbackState;
  if (st.resumePlayback === false || !ps || !ps.videoId) return;
  if (Array.isArray(ps.queueList) && ps.queueList.length) {
    queue.set({ items: ps.queueList, index: ps.queueIndex });
  }
  const list = ps.playlistId && /^[A-Za-z0-9_-]+$/.test(String(ps.playlistId)) ? `&list=${ps.playlistId}` : '';
  if (st.playbackEngine === 'direct') {
    await requestPlayVideo(ps.videoId, ps.playlistId || '', ps.meta || null, {
      startPaused: true,
      seekSec: ps.positionSec > 2 ? Math.min(ps.positionSec, Math.max(0, (ps.durationSec || ps.positionSec + 2) - 2)) : 0
    });
    console.log('[lunar] playback state restored (direct, paused):', ps.videoId);
    return;
  }
  if (st.playbackEngine === 'mpv') {
    await requestPlayVideo(ps.videoId, ps.playlistId || '', ps.meta || null);
    // Restore always starts paused; pause right away to avoid an
    // audible blip, then seek while paused.
    await playerPause().catch(() => {});
    if (ps.positionSec > 2) {
      setTimeout(() => { playerSeek(Math.min(ps.positionSec, Math.max(0, (ps.durationSec || ps.positionSec + 2) - 2))).catch(() => {}); }, 800);
    }
    console.log('[lunar] playback state restored (mpv, paused):', ps.videoId);
    return;
  }
  if (!guestReady()) return;
  restoringPlayback = true;
  try {
    // Silence autoplay as early as possible: mute at dom-ready (before
    // media starts), then pause at first sight of the restored track.
    guest.webContents.once('dom-ready', () => { runInGuest(guest, guestSetMuted, true).catch(() => {}); });
    guest.webContents.loadURL(`https://music.youtube.com/watch?v=${ps.videoId}${list}`).catch(() => {});
    const deadline = Date.now() + 25000;
    let applied = false;
    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 250));
      if (!guestReady()) return;
      const s = await runInGuest(guest, guestGetState).catch(() => null);
      if (!s || s.videoId !== ps.videoId) continue;
      await runInGuest(guest, guestPause);
      await runInGuest(guest, guestSetMuted, true);
      if (!s.duration) continue;
      if (ps.positionSec > 2) {
        await runInGuest(guest, guestSeek, Math.min(ps.positionSec, Math.max(0, s.duration - 2)));
      }
      applied = true;
      break;
    }
    if (!applied) return;
    try {
      if (ps.shuffle) {
        await runInGuest(guest, guestClick, 'shuffle');
        await new Promise((r) => setTimeout(r, 300));
      }
      const clicks = ps.repeatMode === 'ALL' ? 1 : ps.repeatMode === 'ONE' ? 2 : 0;
      for (let i = 0; i < clicks; i++) {
        await runInGuest(guest, guestClick, 'repeat');
        await new Promise((r) => setTimeout(r, 300));
      }
    } catch { /* shuffle/repeat restore is best effort */ }
    console.log('[lunar] playback state restored (paused):', ps.videoId, 'at', ps.positionSec);
  } finally {
    restoringPlayback = false;
    if (guestReady()) {
      await runInGuest(guest, guestSetMuted, false).catch(() => {});
      const curVol = loadSettings().volume;
      if (curVol != null) await runInGuest(guest, guestSetVolume, curVol).catch(() => {});
    }
  }
}
let historyLastTime = 0;
let lastAudioApplyAt = 0;
let lastVolumeApplyAt = 0;
let historyRegisteringId = '';
function registerYtmHistory(state) {
  if (loadSettings().recordYtmHistory === false) return;
  if (!state || !state.videoId || state.isAd) return;
  const active = ytmHistory.getActive();
  if (state.paused) {
    if (active && active.videoId === state.videoId && !active.finalSent) {
      ytmHistory.sendWatchtime({
        currentTime: state.currentTime || 0,
        state: 'paused',
        isFinal: true
      }).then((res) => {
        if (res) apiCache.delete('history-account');
      });
    }
    return;
  }
  if (state.videoId !== lastHistoryId && state.videoId !== historyRegisteringId) {
    if (active && active.videoId && active.videoId !== state.videoId && !active.finalSent) {
      ytmHistory.sendWatchtime({
        currentTime: historyLastTime || 1,
        state: 'paused',
        isFinal: true
      }).catch(() => {});
    }
    const id = state.videoId;
    historyRegisteringId = id;
    historyLastTime = state.currentTime || 0;
    refreshYtmSessionCookies();
    (async () => {
      const auth = await getAuthedInnertube().catch(() => null);
      if (!auth) return;
      const info = await auth.music.getInfo(id);
      if (historyRegisteringId !== id) return;
      if (loadSettings().recordYtmHistory === false) return;
      await ytmHistory.startTrack({
        videoId: id,
        info,
        currentTime: state.currentTime || 0,
        duration: state.duration || 0,
        volume: state.volume,
        muted: state.muted
      });
      lastHistoryId = id;
      console.log('[lunar] history registered (YTM):', id);
      apiCache.delete('history-account');
      apiCache.delete('home');
    })().catch((err) => console.log('[lunar] history ping failed:', err.message))
      .finally(() => { if (historyRegisteringId === id) historyRegisteringId = ''; });
    return;
  }
  historyLastTime = state.currentTime || 0;
  if (active && active.videoId === state.videoId) {
    const elapsed = Date.now() - active.lastPingAt;
    if ((!active.firstWatchSent && elapsed > 5000) || elapsed > 25000) {
      ytmHistory.sendWatchtime({
        currentTime: state.currentTime || 0,
        state: 'playing',
        isFinal: false
      }).then((res) => {
        if (res) {
          apiCache.delete('history-account');
          apiCache.delete('home');
        }
      });
    }
  }
}

let lastNotifyId = '';
function maybeNotify(state) {
  if (!loadSettings().notifyOnTrackChange) return;
  if (!state || !state.videoId || state.paused || state.isAd || !state.title) return;
  if (state.videoId === lastNotifyId) return;
  const first = !lastNotifyId;
  lastNotifyId = state.videoId;
  if (first) return;
  try {
    if (Notification.isSupported()) {
      new Notification({ title: state.title, body: state.artist || '' }).show();
    }
  } catch { /* notifications unavailable */ }
}

async function mergeSearchContinuations(search, merged, maxPages = 2) {
  let cur = search;
  for (let p = 0; p < maxPages; p++) {
    if (!cur || !cur.has_continuation || typeof cur.getContinuation !== 'function') break;
    const next = await cur.getContinuation().catch(() => null);
    if (!next) break;
    const more = parseSearchAll(next);
    for (const key of Object.keys(merged.groups)) {
      for (const it of more.groups[key]) {
        if (merged.top && merged.top.id === it.id) continue;
        if (!merged.groups[key].some((x) => x.id === it.id)) merged.groups[key].push(it);
      }
    }
    cur = next;
  }
}
async function mergedSearch(yt, q) {
  const filteredP = yt.music.search(q, { type: 'song' }).catch(() => null);
  const search = await yt.music.search(q);
  const merged = parseSearchAll(search);
  const fs = await filteredP;
  if (fs) {
    const fp = parseSearchAll(fs);
    for (const it of fp.groups.songs) {
      if (merged.top && merged.top.id === it.id) continue;
      if (!merged.groups.songs.some((x) => x.id === it.id)) merged.groups.songs.push(it);
    }
  }
  await mergeSearchContinuations(search, merged, 2);
  promoteExactMatch(q, merged);
  return merged;
}
async function withYt(fn) {
  try {
    const yt = await getBestInnertube();
    return { ok: true, ...(await fn(yt)) };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}
ipcMain.handle('search-all', async (_e, query, filter) => {
  const q = String(query || '').trim();
  if (!q) return { ok: false, error: 'empty query' };
  return withYt(async (yt) => {
    // youtubei.js encodes the filter as a SearchFilter field name, which is
    // singular (song/video/album/artist/playlist); the UI passes plurals.
    const FILTER_TYPES = { songs: 'song', videos: 'video', albums: 'album', artists: 'artist', playlists: 'playlist', song: 'song', video: 'video', album: 'album', artist: 'artist', playlist: 'playlist' };
    const type = filter && filter !== 'all' ? (FILTER_TYPES[filter] || filter) : undefined;
    const data = await cached(`search:${type || 'all'}:${q}`, 300000, async () => {
      if (!type) return mergedSearch(yt, q);
      const search = await yt.music.search(q, { type });
      const merged = parseSearchAll(search);
      // Pull up to two continuation pages (filtered searches / shelves).
      await mergeSearchContinuations(search, merged, 2);
      promoteExactMatch(q, merged);
      return merged;
    });
    return { data };
  });
});
ipcMain.handle('open-artist', (_e, id) => withYt(async (yt) => {
  const page = await cached(`artist:${id}`, 600000, async () => {
    const artist = await yt.music.getArtist(String(id));
    const info = headerInfo(artist.header);
    const topSongs = collectTyped(artist).filter((i) => i.kind === 'song' || i.kind === 'video');
    const radioId = artist.header && artist.header.start_radio_button && artist.header.start_radio_button.endpoint && artist.header.start_radio_button.endpoint.payload && artist.header.start_radio_button.endpoint.payload.playlistId;
    const sections = parseSections(artist.sections);
    // Expand the Top-songs shelf to the full song list (with continuation pages).
    try {
      const allSongs = [];
      const pushNew = (list) => {
        for (const it of list) if (!allSongs.some((a) => a.id === it.id)) allSongs.push(it);
      };
      let token = '';
      const shelf = await artist.getAllSongs().catch(() => null);
      if (shelf) {
        pushNew(collectTyped(shelf).filter((i) => i.kind === 'song' || i.kind === 'video'));
        token = shelf.continuation || '';
      }
      let guard = 0;
      while (token && guard++ < 4) {
        const raw = await yt.actions.execute('/browse', { continuation: token }).catch(() => null);
        if (!raw) break;
        const before = allSongs.length;
        pushNew(parseYtmHistoryItems(raw.data));
        token = findContinuationToken(raw.data);
        if (allSongs.length === before) break;
      }
      if (allSongs.length) {
        const idx = sections.findIndex((s) => /top songs|人気/i.test(s.title));
        const topSection = { title: idx >= 0 ? sections[idx].title : '人気の曲', items: allSongs };
        if (idx >= 0) sections[idx] = topSection;
        else sections.unshift(topSection);
      }
    } catch { /* keep the shelf as-is */ }
    // Expand "Playlists by <artist>" (playlists the artist created) to the full list.
    try {
      const plSec = (artist.sections || []).find((s) => {
        const t = searchTextOf((s.header && s.header.title) || s.title);
        return /playlists by/i.test(t) || /プレイリスト/.test(t);
      });
      const ep = plSec && plSec.header && plSec.header.more_content && plSec.header.more_content.endpoint;
      if (ep && typeof ep.call === 'function') {
        const rawPage = await ep.call(yt.actions, { client: 'YTMUSIC', parse: false });
        let items = parseRawTwoRowItems(rawPage && rawPage.data).filter((i) => i.kind === 'playlist');
        let token = findContinuationToken(rawPage && rawPage.data);
        let guard = 0;
        while (token && guard++ < 3) {
          const rawNext = await yt.actions.execute('/browse', { continuation: token }).catch(() => null);
          if (!rawNext) break;
          for (const it of parseRawTwoRowItems(rawNext.data).filter((i) => i.kind === 'playlist')) {
            if (!items.some((a) => a.id === it.id)) items.push(it);
          }
          const nt = findContinuationToken(rawNext.data);
          if (!nt || nt === token) break;
          token = nt;
        }
        if (items.length) {
          const title = searchTextOf((plSec.header && plSec.header.title) || plSec.title);
          const idx = sections.findIndex((s) => s.title === title);
          if (idx >= 0) sections[idx] = { title, items };
          else sections.push({ title, items });
        }
      }
    } catch { /* keep the 10-card carousel as-is */ }
    return { ...info, kind: 'artist', sections, playAll: topSongs[0] ? { id: topSongs[0].id, playlistId: radioId || '', title: topSongs[0].title, subtitle: topSongs[0].subtitle, thumbnail: topSongs[0].thumbnail } : null };
  });
  return { page };
}));
ipcMain.handle('open-album', (_e, id) => withYt(async (yt) => {
  const page = await cached(`album:${id}`, 600000, async () => {
    const album = await yt.music.getAlbum(String(id));
    const tracks = collectTyped(album).filter((i) => i.kind === 'song' || i.kind === 'video');
    const info = headerInfo(album.header);
    info.subtitle = [info.subtitle, `${tracks.length}曲`, trackTotal(tracks)].filter(Boolean).join(' • ');
    return { ...info, kind: 'album', sections: [{ title: '収録曲', items: tracks }], playAll: tracks[0] ? { id: tracks[0].id, playlistId: String(id), title: tracks[0].title, subtitle: tracks[0].subtitle, thumbnail: tracks[0].thumbnail } : null };
  });
  return { page };
}));
ipcMain.handle('open-playlist', (_e, id) => withYt(async (yt) => {
  const page = await cached(`playlist:${id}`, 600000, async () => {
    const playlist = await yt.music.getPlaylist(String(id));
    const tracks = collectTyped(playlist).filter((i) => i.kind === 'song' || i.kind === 'video');
    // Pull remaining pages for long playlists.
    try {
      let cur = playlist;
      let guard = 0;
      while (cur && cur.has_continuation && guard++ < 12 && tracks.length < 1000) {
        const next = await cur.getContinuation().catch(() => null);
        if (!next) break;
        let added = 0;
        for (const it of collectTyped(next).filter((i) => i.kind === 'song' || i.kind === 'video')) {
          if (!tracks.some((t) => t.id === it.id)) { tracks.push(it); added++; }
        }
        cur = next;
        if (!added) break;
      }
    } catch { /* keep first page */ }
    const editableHeader = playlist.header && playlist.header.type === 'MusicEditablePlaylistDetailHeader' ? playlist.header : null;
    const info = headerInfo(editableHeader ? editableHeader.header : playlist.header);
    info.subtitle = [info.subtitle, `${tracks.length}曲`, trackTotal(tracks)].filter(Boolean).join(' • ');
    return { ...info, kind: 'playlist', owned: editableHeader ? true : null, sections: [{ title: '収録曲', items: tracks }], playAll: tracks[0] ? { id: tracks[0].id, playlistId: String(id), title: tracks[0].title, subtitle: tracks[0].subtitle, thumbnail: tracks[0].thumbnail } : null };
  });
  return { page };
}));
let homeFeed = null;
let homeBgPromise = null;
async function fetchHomeLive() {
  return withYt(async (yt) => {
    const page = await cached('home', 60000, async () => {
      const feed = await yt.music.getHomeFeed();
      homeFeed = feed;
      let quickPicks = [];
      try {
        const auth = await getAuthedInnertube();
        if (auth) {
          const histItems = await fetchYtmHistoryItems(auth, 1).catch(() => null);
          if (histItems) quickPicks = histItems.slice(0, 8);
        }
      } catch { /* fall through to home feed below */ }
      if (!quickPicks.length) quickPicks = collectTyped(feed).filter((i) => i.kind === 'song' || i.kind === 'video').slice(0, 8);
      const built = {
        title: 'Home', subtitle: '', thumbnail: '', kind: 'home',
        hasMore: !!feed.has_continuation,
        sections: parseSections(feed.sections), quickPicks
      };
      diskCache.set('home', built);
      return built;
    });
    return { page };
  });
}
function refreshHomeInBackground() {
  if (homeBgPromise) return homeBgPromise;
  homeBgPromise = fetchHomeLive().catch(() => null).finally(() => { homeBgPromise = null; });
  return homeBgPromise;
}
async function fetchHomePage() {
  const mem = apiCache.get('home');
  if (!mem || Date.now() - mem.at >= 60000) {
    const diskHit = diskCache.get('home', 24 * 3600 * 1000);
    if (diskHit && diskHit.value) {
      refreshHomeInBackground();
      return { ok: true, page: diskHit.value, fromCache: true };
    }
  }
  const live = await fetchHomeLive();
  if (live && live.ok) return live;
  const stale = diskCache.getStale('home');
  if (stale && stale.value) return { ok: true, page: stale.value, offline: true };
  return live;
}
let homeMoreInFlight = false;
async function fetchHomeMore() {
  if (homeMoreInFlight) return { ok: true, sections: [], hasMore: !!(homeFeed && homeFeed.has_continuation) };
  homeMoreInFlight = true;
  try {
    if (!homeFeed || !homeFeed.has_continuation) return { ok: true, sections: [], hasMore: false };
    homeFeed = await homeFeed.getContinuation();
    return { ok: true, sections: parseSections(homeFeed.sections), hasMore: !!homeFeed.has_continuation };
  } catch (err) {
    return { ok: false, error: err.message };
  } finally {
    homeMoreInFlight = false;
  }
}
ipcMain.handle('get-home', () => fetchHomePage());
ipcMain.handle('get-home-more', () => fetchHomeMore());
/* YouTube Music listening history (FEmusic_history). Note: Innertube's
   getHistory() (FEhistory) is the main YouTube watch history, a
   different product from the Music history. */
async function fetchYtmHistoryItems(auth, maxPages = 6) {
  const items = [];
  const seen = new Set();
  let token = '';
  for (let page = 0; page < maxPages; page++) {
    const body = { browseId: 'FEmusic_history', client: 'YTMUSIC' };
    if (token) body.continuation = token;
    const raw = await auth.actions.execute('/browse', body);
    let added = 0;
    for (const it of parseYtmHistoryItems(raw.data)) {
      if (!seen.has(it.id)) { seen.add(it.id); items.push(it); added++; }
    }
    token = findContinuationToken(raw.data);
    if (!token || !added) break;
  }
  return items;
}
async function deleteYtmHistoryItem(auth, videoId) {
  const items = await fetchYtmHistoryItems(auth);
  const item = items.find((i) => i.id === videoId);
  if (!item || !item.deleteToken) throw new Error('履歴アイテムの削除メニューが見つかりませんでした');
  const fb = await auth.actions.execute('/feedback', { feedbackTokens: [item.deleteToken] });
  const fr = fb.data && fb.data.feedbackResponses;
  return Boolean(fr && fr[0] && fr[0].isProcessed);
}

ipcMain.handle('get-history', async () => {
  try {
    const auth = await getAuthedInnertube();
    if (!auth) {
      return { ok: true, page: { title: '履歴', subtitle: 'ログインが必要です', thumbnail: '', kind: 'history', sections: [] } };
    }
    return await cached('history-account', 60000, async () => {
      const items = (await fetchYtmHistoryItems(auth)).slice(0, 300);
      return { ok: true, page: { title: '履歴', subtitle: items.length ? '' : '再生履歴がありません', thumbnail: '', kind: 'history', sections: items.length ? [{ title: '最近再生した曲', items }] : [] } };
    });
  } catch (err) {
    console.log('[lunar] ytm history failed:', err.message);
    return { ok: false, error: err.message, page: { title: '履歴', subtitle: '履歴を取得できませんでした', thumbnail: '', kind: 'history', sections: [] } };
  }
});
ipcMain.handle('history:delete-item', async (_e, id) => {
  try {
    const auth = await getAuthedInnertube();
    if (!auth) return { ok: false, error: 'ログインが必要です' };
    const done = await deleteYtmHistoryItem(auth, String(id || ''));
    apiCache.delete('history-account');
    apiCache.delete('home');
    return { ok: !!done };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});
ipcMain.handle('updater:get-state', () => updater.getState());
ipcMain.handle('updater:check', () => updater.checkForUpdates());
ipcMain.handle('updater:download', () => updater.downloadUpdate());
ipcMain.handle('updater:install', () => updater.installUpdate());
ipcMain.handle('updater:open-release', () => updater.openReleasePage());
ipcMain.handle('library:save-track', async (_e, id) => {
  try {
    const vid = String(id || '');
    if (!/^[A-Za-z0-9_-]{11}$/.test(vid)) return { ok: false, error: '不正な曲IDです' };
    const auth = await getAuthedInnertube();
    if (!auth) return { ok: false, error: 'ログインが必要です' };
    await auth.playlist.addVideos('LM', [vid]);
    apiCache.delete('library');
    apiCache.delete('playlist:LM');
    apiCache.delete('playlist:VLLM');
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});
ipcMain.handle('updater:get-state', () => updater.getState());
ipcMain.handle('updater:check', () => updater.checkForUpdates());
ipcMain.handle('updater:download', () => updater.downloadUpdate());
ipcMain.handle('updater:install', () => updater.installUpdate());
ipcMain.handle('updater:open-release', () => updater.openReleasePage());
/* ---- Own-playlist management (authed PlaylistManager) ---- */
function invalidatePlaylistCaches(playlistId) {
  const bare = playlistId ? barePlaylistId(playlistId) : '';
  diskCache.delete('library');
  diskCache.delete('home');
  for (const key of [...apiCache.keys()]) {
    if (key.startsWith('library') || key.startsWith('home')
        || (playlistId && (key === `playlist:${playlistId}` || key === `playlist:${bare}` || key === `playlist:VL${bare}`))) {
      apiCache.delete(key);
    }
  }
}
async function withAuthedPlaylist(fn) {
  const auth = await getAuthedInnertube().catch(() => null);
  if (!auth) return { ok: false, error: 'ログインが必要です（Browse表示でログインしてください）' };
  return fn(auth);
}
ipcMain.handle('playlists:mine', async () => {
  try {
    const lib = await fetchLibraryPage();
    if (!lib || !lib.ok) return { ok: false, error: (lib && lib.error) || 'ログインが必要です', items: [] };
    const items = (lib.page.sections || [])
      .flatMap((s) => s.items || [])
      .filter((i) => i.kind === 'playlist')
      .map((i) => ({ id: i.id, title: i.title, thumbnail: i.thumbnail || '' }));
    return { ok: true, items };
  } catch (err) {
    return { ok: false, error: err.message, items: [] };
  }
});
ipcMain.handle('playlist:create', async (_e, payload) => {
  try {
    const title = String((payload && payload.title) || '').trim();
    if (!title) return { ok: false, error: 'タイトルを入力してください' };
    const videoIds = Array.isArray(payload && payload.videoIds) ? payload.videoIds.filter((v) => /^[A-Za-z0-9_-]{11}$/.test(String(v))) : [];
    const privacy = ['PUBLIC', 'PRIVATE', 'UNLISTED'].includes(payload && payload.privacy) ? payload.privacy : 'PRIVATE';
    const description = String((payload && payload.description) || '').trim();
    return await withAuthedPlaylist(async (auth) => {
      const res = await auth.playlist.create(title, videoIds, privacy, description || undefined);
      if (!res || res.success === false) return { ok: false, error: `作成に失敗しました (status ${res && res.status_code})` };
      invalidatePlaylistCaches(res.playlist_id);
      return { ok: true, id: res.playlist_id || '' };
    });
  } catch (err) {
    return { ok: false, error: err.message };
  }
});
ipcMain.handle('updater:get-state', () => updater.getState());
ipcMain.handle('updater:check', () => updater.checkForUpdates());
ipcMain.handle('updater:download', () => updater.downloadUpdate());
ipcMain.handle('updater:install', () => updater.installUpdate());
ipcMain.handle('updater:open-release', () => updater.openReleasePage());
ipcMain.handle('playlist:add-videos', async (_e, playlistId, videoIds) => {
  try {
    const list = (Array.isArray(videoIds) ? videoIds : []).filter((v) => /^[A-Za-z0-9_-]{11}$/.test(String(v)));
    if (!playlistId || !list.length) return { ok: false, error: '対象が不正です' };
    return await withAuthedPlaylist(async (auth) => {
      await auth.playlist.addVideos(barePlaylistId(playlistId), list);
      invalidatePlaylistCaches(playlistId);
      return { ok: true };
    });
  } catch (err) {
    return { ok: false, error: err.message };
  }
});
ipcMain.handle('updater:get-state', () => updater.getState());
ipcMain.handle('updater:check', () => updater.checkForUpdates());
ipcMain.handle('updater:download', () => updater.downloadUpdate());
ipcMain.handle('updater:install', () => updater.installUpdate());
ipcMain.handle('updater:open-release', () => updater.openReleasePage());
ipcMain.handle('playlist:remove-videos', async (_e, playlistId, videoIds) => {
  try {
    const list = (Array.isArray(videoIds) ? videoIds : []).filter((v) => /^[A-Za-z0-9_-]{11}$/.test(String(v)));
    if (!playlistId || !list.length) return { ok: false, error: '対象が不正です' };
    return await withAuthedPlaylist(async (auth) => {
      await auth.playlist.removeVideos(barePlaylistId(playlistId), list);
      invalidatePlaylistCaches(playlistId);
      return { ok: true };
    });
  } catch (err) {
    return { ok: false, error: err.message };
  }
});
ipcMain.handle('updater:get-state', () => updater.getState());
ipcMain.handle('updater:check', () => updater.checkForUpdates());
ipcMain.handle('updater:download', () => updater.downloadUpdate());
ipcMain.handle('updater:install', () => updater.installUpdate());
ipcMain.handle('updater:open-release', () => updater.openReleasePage());
ipcMain.handle('playlist:rename', async (_e, playlistId, name) => {
  try {
    const title = String(name || '').trim();
    if (!playlistId || !title) return { ok: false, error: '対象が不正です' };
    return await withAuthedPlaylist(async (auth) => {
      // PlaylistManager.setName sends a snake_case field the endpoint ignores;
      // call the edit endpoint (browse/edit_playlist) directly instead.
      await auth.actions.execute('browse/edit_playlist', {
        playlistId: barePlaylistId(playlistId),
        actions: [{ action: 'ACTION_SET_PLAYLIST_NAME', playlistName: title }]
      });
      invalidatePlaylistCaches(playlistId);
      return { ok: true };
    });
  } catch (err) {
    return { ok: false, error: err.message };
  }
});
ipcMain.handle('updater:get-state', () => updater.getState());
ipcMain.handle('updater:check', () => updater.checkForUpdates());
ipcMain.handle('updater:download', () => updater.downloadUpdate());
ipcMain.handle('updater:install', () => updater.installUpdate());
ipcMain.handle('updater:open-release', () => updater.openReleasePage());
ipcMain.handle('playlist:set-description', async (_e, playlistId, description) => {
  try {
    if (!playlistId) return { ok: false, error: '対象が不正です' };
    return await withAuthedPlaylist(async (auth) => {
      await auth.actions.execute('browse/edit_playlist', {
        playlistId: barePlaylistId(playlistId),
        actions: [{ action: 'ACTION_SET_PLAYLIST_DESCRIPTION', playlistDescription: String(description || '') }]
      });
      invalidatePlaylistCaches(playlistId);
      return { ok: true };
    });
  } catch (err) {
    return { ok: false, error: err.message };
  }
});
ipcMain.handle('updater:get-state', () => updater.getState());
ipcMain.handle('updater:check', () => updater.checkForUpdates());
ipcMain.handle('updater:download', () => updater.downloadUpdate());
ipcMain.handle('updater:install', () => updater.installUpdate());
ipcMain.handle('updater:open-release', () => updater.openReleasePage());
ipcMain.handle('playlist:delete', async (_e, playlistId) => {
  try {
    if (!playlistId) return { ok: false, error: '対象が不正です' };
    return await withAuthedPlaylist(async (auth) => {
      // PlaylistManager.delete's endpoint lacks an api_url in this youtubei.js
      // version ("Expected an api_url"); call the delete endpoint directly.
      const res = await auth.actions.execute('/playlist/delete', { playlistId: barePlaylistId(playlistId) });
      if (!res || res.success === false) return { ok: false, error: `削除に失敗しました (status ${res && res.status_code})` };
      invalidatePlaylistCaches(playlistId);
      return { ok: true };
    });
  } catch (err) {
    return { ok: false, error: err.message };
  }
});
ipcMain.handle('updater:get-state', () => updater.getState());
ipcMain.handle('updater:check', () => updater.checkForUpdates());
ipcMain.handle('updater:download', () => updater.downloadUpdate());
ipcMain.handle('updater:install', () => updater.installUpdate());
ipcMain.handle('updater:open-release', () => updater.openReleasePage());
async function playlistLibraryToggle(auth, playlistId, add) {
  void auth;
  // Drive the official playlist page's own save/bookmark button inside
  // the guest page. The like endpoint's toggle depends on per-session
  // consistency tokens and proved unreliable from the API client
  // (adds worked, removes silently no-oped). Playback position/state
  // are restored afterwards; the renderer keeps the last artwork
  // during the brief guest reload so nothing visibly breaks.
  if (!guestReady()) return { ok: false, error: 'プレイヤーが準備できていません' };
  if (playlistToggleInFlight) return { ok: false, error: 'busy' };
  const bare = barePlaylistId(playlistId);
  const prevUrl = guest.webContents.getURL();
  const beforeState = await runInGuest(guest, guestGetState).catch(() => null);
  const prevTime = beforeState && beforeState.currentTime ? beforeState.currentTime : (lastState && lastState.currentTime ? lastState.currentTime : 0);
  const wasPlaying = !!(beforeState && !beforeState.paused && !beforeState.isAd);
  let result = { ok: false, error: 'ライブラリへの追加に失敗しました' };
  playlistToggleInFlight = true;
  const waitForGuestUrl = async (needle, timeoutMs) => {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      if (!guestReady()) return false;
      if (guest.webContents.getURL().includes(needle)) return true;
      await new Promise((r) => setTimeout(r, 400));
    }
    return guestReady() && guest.webContents.getURL().includes(needle);
  };
  try {
    // The guest app redirects back to the watch page when navigating
    // away mid-playback; pause first (restored afterwards).
    await runInGuest(guest, guestPause).catch(() => null);
    const playlistUrl = `https://music.youtube.com/playlist?list=${bare}`;
    try { await guest.webContents.loadURL(playlistUrl); } catch { /* aborted/superseded; poll below */ }
    const landed = await waitForGuestUrl(bare, 20000);
    if (!landed && (!guestReady() || !guest.webContents.getURL().includes(bare))) throw new Error('プレイリストページを開けませんでした');
    for (let attempt = 0; attempt < 3 && (!result || !result.ok); attempt++) {
      result = (await runInGuest(guest, guestTogglePlaylistLibrary, { wantSaved: add })) || result;
      if (!result || !result.ok) await new Promise((r) => setTimeout(r, 800));
    }
  } catch (err) {
    result = { ok: false, error: err.message };
  } finally {
    if (guestReady() && prevUrl && prevUrl !== guest.webContents.getURL()) {
      try {
        try { await guest.webContents.loadURL(prevUrl); } catch { /* poll below */ }
        const vid = (prevUrl.match(/[?&]v=([A-Za-z0-9_-]{11})/) || [])[1] || '';
        await waitForGuestUrl(vid || 'watch', 20000);
        for (let attempt = 0; attempt < 3; attempt++) {
          const restored = await runInGuest(guest, guestRestorePosition, { sec: prevTime, play: wasPlaying });
          if (restored && restored.ok) break;
          await new Promise((r) => setTimeout(r, 1000));
        }
        // The in-page play() can lose its user-gesture activation while
        // waiting for metadata; issue playback from here (fresh gesture
        // context via executeJavaScript) until the guest reports playing.
        if (wasPlaying) {
          for (let attempt = 0; attempt < 3; attempt++) {
            const st = await runInGuest(guest, guestGetState).catch(() => null);
            if (st && !st.paused) break;
            await runInGuest(guest, guestPlay);
            await new Promise((r) => setTimeout(r, 800));
          }
        } else {
          // The guest may autoplay on watch-page load; enforce the
          // pre-toggle paused state, and drop any pending-play intent
          // for this track so the poll loop doesn't restart it either.
          if (vid && pendingPlayVideoId === vid) pendingPlayVideoId = null;
          for (let attempt = 0; attempt < 3; attempt++) {
            const st = await runInGuest(guest, guestGetState).catch(() => null);
            if (st && st.paused) break;
            await runInGuest(guest, guestPause);
            await new Promise((r) => setTimeout(r, 800));
          }
        }
      } catch { /* best-effort restore */ }
    }
    playlistToggleInFlight = false;
  }
  console.log(`[lunar] playlist library guest-toggle ${add ? 'add' : 'remove'} ${bare} -> ${result && result.ok ? 'ok' : (result && result.error) || 'failed'}`);
  if (result && result.ok) {
    invalidatePlaylistCaches(playlistId);
    return { ok: true };
  }
  return { ok: false, error: (result && result.error) || 'ライブラリへの追加に失敗しました' };
}
ipcMain.handle('playlist:add-to-library', async (_e, playlistId) => {
  try {
    if (!playlistId) return { ok: false, error: '対象が不正です' };
    return await withAuthedPlaylist((auth) => playlistLibraryToggle(auth, playlistId, true));
  } catch (err) {
    return { ok: false, error: err.message };
  }
});
ipcMain.handle('updater:get-state', () => updater.getState());
ipcMain.handle('updater:check', () => updater.checkForUpdates());
ipcMain.handle('updater:download', () => updater.downloadUpdate());
ipcMain.handle('updater:install', () => updater.installUpdate());
ipcMain.handle('updater:open-release', () => updater.openReleasePage());
ipcMain.handle('playlist:remove-from-library', async (_e, playlistId) => {
  try {
    if (!playlistId) return { ok: false, error: '対象が不正です' };
    return await withAuthedPlaylist((auth) => playlistLibraryToggle(auth, playlistId, false));
  } catch (err) {
    return { ok: false, error: err.message };
  }
});
ipcMain.handle('updater:get-state', () => updater.getState());
ipcMain.handle('updater:check', () => updater.checkForUpdates());
ipcMain.handle('updater:download', () => updater.downloadUpdate());
ipcMain.handle('updater:install', () => updater.installUpdate());
ipcMain.handle('updater:open-release', () => updater.openReleasePage());
async function resolveArtistAvatar({ name, artistId }) {
  const cleanName = String(name || '').trim();
  const cleanId = String(artistId || '').trim();
  if (!cleanName && !cleanId) return null;
  const normName = cleanName.toLowerCase();
  const suffix = cleanId
    ? `id_${cleanId.replace(/[^A-Za-z0-9_-]/g, '')}`
    : `name_${Buffer.from(normName, 'utf8').toString('base64url').slice(0, 48)}`;
  const diskKey = `artist_avatar_${suffix}`;
  const memKey = `artist-avatar:${suffix}`;

  const memHit = apiCache.get(memKey);
  if (memHit && memHit.exp > Date.now()) return memHit.val;

  const diskHit = diskCache.get(diskKey, 14 * 24 * 3600 * 1000);
  if (diskHit && diskHit.thumbnail) {
    apiCache.set(memKey, { val: diskHit, exp: Date.now() + 30 * 60 * 1000 });
    return diskHit;
  }

  let resolved = null;
  try {
    const yt = await getBestInnertube();
    if (cleanName) {
      const search = await yt.music.search(cleanName, { type: 'artist' });
      const parsed = parseSearchAll(search);
      const candidates = [parsed.top, ...((parsed.groups && parsed.groups.artists) || [])]
        .filter((x) => x && x.kind === 'artist' && x.thumbnail);
      const hit =
        (cleanId && candidates.find((c) => c.id === cleanId)) ||
        candidates.find((c) => String(c.title || '').trim().toLowerCase() === normName) ||
        candidates[0] ||
        null;
      if (hit && hit.thumbnail) {
        resolved = { thumbnail: hit.thumbnail, artistId: hit.id || cleanId };
      }
    }
    if (!resolved && cleanId) {
      const artist = await yt.music.getArtist(cleanId);
      const info = headerInfo(artist && artist.header);
      if (info && info.thumbnail) {
        resolved = { thumbnail: info.thumbnail, artistId: cleanId };
      }
    }
  } catch { /* fall back to monogram */ }

  if (resolved && resolved.thumbnail) {
    diskCache.set(diskKey, resolved);
    apiCache.set(memKey, { val: resolved, exp: Date.now() + 30 * 60 * 1000 });
    return resolved;
  }
  const miss = { thumbnail: '', artistId: cleanId };
  apiCache.set(memKey, { val: miss, exp: Date.now() + 10 * 60 * 1000 });
  return miss;
}
ipcMain.handle('stats:get', async (_e, range) => {
  const stats = statsStore.getSummary(range || '30d');
  if (Array.isArray(stats.topArtists) && stats.topArtists.length) {
    await Promise.all(stats.topArtists.map(async (ar) => {
      const av = await resolveArtistAvatar(ar).catch(() => null);
      if (av && av.thumbnail) {
        ar.thumbnail = av.thumbnail;
        if (!ar.artistId && av.artistId) ar.artistId = av.artistId;
      } else {
        ar.thumbnail = '';
      }
    }));
  }
  return { ok: true, stats };
});
ipcMain.handle('stats:clear', () => { statsStore.clear(); return { ok: true }; });
ipcMain.handle('get-settings', () => loadSettings());
ipcMain.handle('set-settings', async (_e, patch) => {
  const next = saveSettings(patch || {});
  if (patch && patch.mediaKeys !== undefined) applyMediaKeys();
  if (patch && (patch.apiEnabled !== undefined || patch.apiPort !== undefined)) syncApiServer();
  if (patch && patch.resumePlayback === false) saveSettings({ playbackState: null });
  if (patch && (patch.discordPresence !== undefined || patch.discordClientId !== undefined)) {
    discordDisconnect();
    maybeUpdateDiscord();
  } else if (patch && (patch.discordStatusDisplay !== undefined || patch.discordHideWhenPaused !== undefined || patch.discordShowButtons !== undefined)) {
    maybeUpdateDiscord();
  }
  if (patch && (patch.visualizer !== undefined || patch.lowPowerMode !== undefined || patch.reduceMotion !== undefined || patch.playbackEngine !== undefined)) {
    if (patch.visualizer === true && guestReady()) await runInGuest(guest, guestInstallVisualizer);
    syncGuestVisualizerActive();
  }
  if (patch && patch.playbackEngine !== undefined) {
    directFallback.reset();
  }
  if (patch && patch.playbackEngine === 'mpv') {
    if (guestLoaded()) runInGuest(guest, guestPause).catch(() => {});
    sabrEngine.stopStream();
    directMeta = null;
    safeSend('direct:cmd', { type: 'stop' });
  } else if (patch && patch.playbackEngine === 'direct') {
    if (guestLoaded()) runInGuest(guest, guestPause).catch(() => {});
    clearMpvFade();
    if (mpvClient) mpvSend(['set_property', 'pause', true]);
    mpvMeta = null;
    potProvider.warmUp().catch(() => {});
  } else if (patch && patch.playbackEngine === 'guest') {
    clearMpvFade();
    if (mpvClient) mpvSend(['set_property', 'pause', true]);
    sabrEngine.stopStream();
    directMeta = null;
    safeSend('direct:cmd', { type: 'stop' });
    if (guest && !guest.webContents.isDestroyed()) {
      const u = guest.webContents.getURL();
      if (!u || u === 'about:blank') {
        await applyAdblock(guest.webContents.session).catch(() => {});
        if (guest && !guest.webContents.isDestroyed()) {
          guest.webContents.loadURL(MUSIC_HOME).catch(() => {});
        }
      }
    }
  }
  if (next.playbackEngine === 'direct') {
    if (patch && (patch.eqEnabled !== undefined || patch.eqGains !== undefined || patch.preampDb !== undefined
        || patch.limiter !== undefined || patch.loudnessNormalize !== undefined || patch.skipSilence !== undefined
        || patch.pitchSemitones !== undefined || patch.pitchPreserveFormant !== undefined
        || patch.outputDeviceId !== undefined || patch.fadeInSec !== undefined || patch.crossfadeSec !== undefined || patch.visualizer !== undefined
        || patch.lowPowerMode !== undefined || patch.reduceMotion !== undefined)) {
      safeSend('direct:cmd', { type: 'settings', settings: next });
    }
  }
  if (next.playbackEngine === 'mpv' && mpvClient) {
    if (patch && (patch.eqEnabled !== undefined || patch.eqGains !== undefined || patch.preampDb !== undefined
        || patch.limiter !== undefined || patch.loudnessNormalize !== undefined || patch.skipSilence !== undefined
        || patch.pitchSemitones !== undefined || patch.pitchPreserveFormant !== undefined)) {
      applyMpvAudioSettings(next);
    }
  }
  if (guestLoaded()) {
    if (Number(next.pitchSemitones)) await ensureGuestPitchShifter(guest);
    await runInGuest(guest, guestApplyAudio, next);
    if (patch && patch.recordYtmHistory !== undefined) {
      await runInGuest(guest, guestInstallStatsGuard);
      await runInGuest(guest, guestSetRecordHistory, patch.recordYtmHistory !== false);
    }
  }
  return next;
});
ipcMain.handle('dialog:pick-download-dir', async () => {
  try {
    const res = await dialog.showOpenDialog(win, { properties: ['openDirectory', 'createDirectory'] });
    if (res.canceled || !res.filePaths.length) return { ok: false };
    return { ok: true, dir: res.filePaths[0] };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});
ipcMain.handle('updater:get-state', () => updater.getState());
ipcMain.handle('updater:check', () => updater.checkForUpdates());
ipcMain.handle('updater:download', () => updater.downloadUpdate());
ipcMain.handle('updater:install', () => updater.installUpdate());
ipcMain.handle('updater:open-release', () => updater.openReleasePage());
ipcMain.handle('list-audio-outputs', async () => {
  const fallback = [{ deviceId: '', label: 'デフォルト' }];
  try {
    if (!guest || guest.webContents.isDestroyed()) return fallback;
    const list = await runInGuest(guest, guestListOutputs);
    return [...fallback, ...((list || []).filter((d) => d.deviceId))];
  } catch { return fallback; }
});
async function fetchUpNextItems(videoId) {
  const vid = String(videoId || '');
  if (!vid) return null;
  if (radioQueue.length && radioQueue.some((i) => i.id === vid)) {
    return radioQueue.slice();
  }
  try {
    const page = await cached(`queue:${vid}`, 120000, async () => {
      const yt = await getBestInnertube();
      const panel = await yt.music.getUpNext(vid);
      const items = parsePlaylistPanel(panel);
      return { title: 'Up next', subtitle: '', thumbnail: '', kind: 'queue', sections: [{ title: '', items }] };
    });
    const items = page && page.sections && page.sections[0] && page.sections[0].items;
    return items && items.length ? items.slice() : null;
  } catch {
    return null;
  }
}
async function fetchGuestQueueItems(videoId) {
  if (loadSettings().playbackEngine === 'guest' && guestReady()) {
    try {
      // Read the guest queue from item element data — never click the guest
      // queue button: in this embedded context that click pauses playback
      // for as long as the panel stays open (verified). Items can take a
      // moment to render after a track change, so retry a few times.
      let items = null;
      for (let attempt = 0; attempt < 4; attempt++) {
        const read = await runInGuest(guest, guestGetQueue);
        if (read && read.length) {
          items = read;
          if (!videoId || read.some((i) => i.id === String(videoId))) break;
        }
        await new Promise((r) => setTimeout(r, 300));
      }
      if (items && items.length) return items;
    } catch { /* fall through to UpNext fetch below */ }
  }
  return fetchUpNextItems(videoId);
}
ipcMain.handle('get-queue', async (_e, videoId) => {
  const guestItems = await fetchGuestQueueItems(videoId);
  if (guestItems) {
    return { ok: true, page: { title: 'Up next', subtitle: '', thumbnail: '', kind: 'queue', sections: [{ title: '', items: guestItems }] } };
  }
  return withYt(async (yt) => {
    const page = await cached(`queue:${videoId}`, 120000, async () => {
      const panel = await yt.music.getUpNext(String(videoId));
      const items = parsePlaylistPanel(panel);
      return { title: 'Up next', subtitle: '', thumbnail: '', kind: 'queue', sections: [{ title: '', items }] };
    });
    return { page };
  });
});
/* ---- Visualizer sampling + sleep timer ---- */
// Sample only when the expanded player is on screen, visible, and playing,
// and neither lowPowerMode nor reduceMotion is enabled.
let vizActive = false;
let guestVizEnabledSent = null;
let vizSampleTimer = null;
let vizSampleInFlight = false;
function shouldSampleVisualizer(st = loadSettings()) {
  return vizActive
    && st.visualizer !== false
    && st.lowPowerMode !== true
    && st.reduceMotion !== true
    && st.playbackEngine === 'guest'
    && !winMinimized
    && winVisible
    && guestReady();
}
function kickVizSampleLoop() {
  if (vizSampleInFlight || !vizSampleTimer) return;
  clearTimeout(vizSampleTimer);
  vizSampleTimer = null;
  vizSampleLoop();
}
function syncGuestVisualizerActive() {
  if (!guestReady()) return;
  const st = loadSettings();
  const want = st.visualizer !== false
    && st.lowPowerMode !== true
    && st.reduceMotion !== true
    && st.playbackEngine === 'guest'
    && vizActive
    && !winMinimized
    && winVisible;
  if (want === guestVizEnabledSent) return;
  guestVizEnabledSent = want;
  runInGuest(guest, guestSetVisualizer, want).catch(() => {});
  if (want) kickVizSampleLoop();
}
ipcMain.handle('viz-active', (_e, on) => {
  vizActive = !!on;
  syncGuestVisualizerActive();
  return true;
});
function vizSampleLoop() {
  let active = false;
  const schedule = () => {
    vizSampleTimer = setTimeout(vizSampleLoop, active ? 33 : 500);
  };
  try {
    const st = loadSettings();
    const paused = !!(lastState && lastState.paused);
    active = shouldSampleVisualizer(st) && !paused;
    if (!active) {
      schedule();
      return;
    }
    vizSampleInFlight = true;
    runInGuest(guest, guestGetVizLevels).then((lv) => {
      if (lv) safeSend('visualizer-levels', lv);
    }).catch(() => {}).finally(() => {
      vizSampleInFlight = false;
      schedule();
    });
  } catch {
    vizSampleInFlight = false;
    schedule();
  }
}
vizSampleLoop();

let sleepTimer = null; // { mode: 'minutes', deadline } | { mode: 'trackEnd' } | null
let sleepPrevVideoId = '';
let sleepFadeTimer = null;
function clearSleepFade() {
  if (sleepFadeTimer) { clearTimeout(sleepFadeTimer); sleepFadeTimer = null; }
}
function broadcastSleepTimer() {
  safeSend('sleep-timer-state', sleepTimer);
}
function expireSleepTimer() {
  const mode = sleepTimer && sleepTimer.mode;
  sleepTimer = null;
  clearSleepFade();
  broadcastSleepTimer();
  const vol = loadSettings().volume != null ? loadSettings().volume : 0.8;
  if (guestReady() && !useMpv()) {
    runInGuest(guest, guestFadeOut, mode === 'trackEnd' ? 1.2 : 4).catch(() => {});
  }
  sleepFadeTimer = setTimeout(async () => {
    sleepFadeTimer = null;
    await playerPause().catch(() => {});
    await playerSetVolume01(vol).catch(() => {});
  }, mode === 'trackEnd' ? 1300 : 4200);
}
function checkSleepTimer() {
  if (!sleepTimer) { sleepPrevVideoId = (lastState && lastState.videoId) || sleepPrevVideoId; return; }
  if (sleepTimer.mode === 'minutes' && Date.now() >= sleepTimer.deadline) {
    expireSleepTimer();
    return;
  }
  if (sleepTimer.mode === 'trackEnd' && lastState && lastState.videoId
      && sleepPrevVideoId && lastState.videoId !== sleepPrevVideoId
      && pendingPlayVideoId !== lastState.videoId) {
    expireSleepTimer();
    return;
  }
  if (lastState && lastState.videoId) sleepPrevVideoId = lastState.videoId;
}
ipcMain.handle('sleep-timer:set-minutes', (_e, minutes) => {
  const mins = Number(minutes);
  if (!isFinite(mins) || mins <= 0) return sleepTimer;
  clearSleepFade();
  sleepTimer = { mode: 'minutes', deadline: Date.now() + mins * 60000 };
  broadcastSleepTimer();
  return sleepTimer;
});
ipcMain.handle('sleep-timer:set-track-end', () => {
  clearSleepFade();
  sleepTimer = { mode: 'trackEnd' };
  sleepPrevVideoId = (lastState && lastState.videoId) || '';
  broadcastSleepTimer();
  return sleepTimer;
});
ipcMain.handle('sleep-timer:clear', () => {
  clearSleepFade();
  sleepTimer = null;
  broadcastSleepTimer();
  return sleepTimer;
});

/* ---- Next-up announcement (last ~8 seconds of a track) ---- */
let nextUpSentFor = '';
let nextUpInFlight = false;
async function maybeSendNextUp() {
  if (nextUpInFlight) return;
  const s = lastState;
  if (!s || !s.videoId || !s.duration || s.isAd) return;
  const remain = s.duration - s.currentTime;
  // Seeking back out of the announcement window re-arms it, so rewinding
  // and letting the track end again shows NEXT a second time.
  if (remain > 12 && nextUpSentFor === s.videoId) nextUpSentFor = '';
  if (s.paused || remain > 8 || remain < 0) return;
  if (nextUpSentFor === s.videoId) return;
  nextUpInFlight = true;
  try {
    let next = null;
    const qIdx = queue.getIndex();
    const qList = queue.getList();
    if (qIdx >= 0 && qList[qIdx + 1]) {
      next = qList[qIdx + 1];
    } else {
      const items = await fetchGuestQueueItems(s.videoId).catch(() => null);
      if (items) {
        const i = items.findIndex((x) => x.id === s.videoId);
        next = i >= 0 ? items[i + 1] || null : null;
      }
    }
    if (!next) { nextUpSentFor = s.videoId; return; }
    if (nextUpSentFor === s.videoId) return;
    nextUpSentFor = s.videoId;
    safeSend('next-up-show', {
      id: next.id,
      title: next.title || '',
      artist: String(next.artistName || next.subtitle || '').split(' • ')[0] || '',
      artwork: next.thumbnail || ''
    });
  } finally {
    nextUpInFlight = false;
  }
}

ipcMain.handle('get-lyrics', async (_e, videoId, title, artist, durationSec) => {
  const diskKey = `lyrics_${String(videoId || '')}`;
  const diskHit = diskCache.get(diskKey, 30 * 24 * 3600 * 1000);
  if (diskHit && diskHit.value && diskHit.fresh) {
    return { ok: true, ...diskHit.value, fromCache: true };
  }
  const live = await withYt(async (yt) => {
    return cached(`lyrics:${videoId}`, 600000, async () => {
      let lines = [];
      try {
        const shelf = await yt.music.getLyrics(String(videoId));
        const text = shelf ? searchTextOf(shelf.description) : '';
        lines = text.split('\n').map((s) => s.trim()).filter(Boolean);
      } catch { /* YTM lyrics unavailable; still try LRCLIB */ }
      let synced = null;
      try {
        const qs = new URLSearchParams();
        if (title) qs.set('track_name', String(title));
        if (artist) qs.set('artist_name', String(artist));
        if (durationSec) qs.set('duration', String(Math.round(Number(durationSec) || 0)));
        const r = await fetch(`https://lrclib.net/api/get?${qs}`, {
          headers: { 'User-Agent': 'LunarMusic/0.1 (unofficial desktop client)' },
          signal: AbortSignal.timeout(5000)
        });
        if (r.ok) {
          const data = await r.json();
          if (data && data.syncedLyrics) {
            const parsed = parseLrc(data.syncedLyrics);
            if (parsed.length) synced = parsed;
          }
        }
      } catch { /* LRCLIB unavailable; plain lyrics only */ }
      if (lines.length > 0 || (synced && synced.length > 0)) {
        diskCache.set(diskKey, { lines, synced });
      }
      return { lines, synced };
    });
  });
  if (live && live.ok) return live;
  const stale = diskCache.getStale(diskKey);
  if (stale && stale.value) return { ok: true, ...stale.value, offline: true };
  return live;
});
let libraryBgPromise = null;
async function fetchLibraryLive(ytAuth) {
  return cached('library', 300000, async () => {
    const lib = await ytAuth.music.getLibrary();
    if (process.env.AURA_DEBUG) {
      console.log('[lunar:library-raw] keys:', Object.keys(lib));
      console.log('[lunar:library-raw] sections:', (lib.sections || []).map((s) => ({
        type: s.type, title: searchTextOf(s.title || (s.header && s.header.title)),
        contents: (s.contents || []).slice(0, 4).map((c) => c.item_type || c.type)
      })));
      if (lib.items) console.log('[lunar:library-raw] items:', lib.items.length, lib.items.slice(0, 3).map((c) => c.item_type || c.type));
    }
    const page = { title: 'ライブラリ', subtitle: '', thumbnail: '', kind: 'library', sections: parseSections(lib.sections || lib.contents) };
    diskCache.set('library', page);
    return { ok: true, page };
  });
}
function refreshLibraryInBackground(ytAuth) {
  if (libraryBgPromise) return libraryBgPromise;
  libraryBgPromise = fetchLibraryLive(ytAuth).catch(() => null).finally(() => { libraryBgPromise = null; });
  return libraryBgPromise;
}
async function fetchLibraryPage() {
  const cookies = await session.fromPartition(PARTITION).cookies.get({ url: 'https://music.youtube.com' });
  if (!cookies.some((c) => c.name === 'SAPISID')) {
    return { ok: false, needsLogin: true, error: 'ログインが必要です' };
  }
  const ytAuth = await getAuthedInnertube();
  if (!ytAuth) return { ok: false, needsLogin: true, error: 'ログインが必要です' };
  const mem = apiCache.get('library');
  if (!mem || Date.now() - mem.at >= 300000) {
    const diskHit = diskCache.get('library', 24 * 3600 * 1000);
    if (diskHit && diskHit.value) {
      refreshLibraryInBackground(ytAuth);
      return { ok: true, page: diskHit.value, fromCache: true };
    }
  }
  try {
    return await fetchLibraryLive(ytAuth);
  } catch (err) {
    const stale = diskCache.getStale('library');
    if (stale && stale.value) return { ok: true, page: stale.value, offline: true };
    throw err;
  }
}
ipcMain.handle('get-library', async () => {
  try {
    return await fetchLibraryPage();
  } catch (err) {
    return { ok: false, error: err.message };
  }
});
ipcMain.handle('updater:get-state', () => updater.getState());
ipcMain.handle('updater:check', () => updater.checkForUpdates());
ipcMain.handle('updater:download', () => updater.downloadUpdate());
ipcMain.handle('updater:install', () => updater.installUpdate());
ipcMain.handle('updater:open-release', () => updater.openReleasePage());

let activeDownloadProc = null;
async function downloadById(id) {
  if (downloading) return { ok: false, error: 'download already in progress' };
  if (!id || !/^[A-Za-z0-9_-]{11}$/.test(id)) {
    return { ok: false, error: 'invalid track id' };
  }
  downloading = true;
  const outDir = loadSettings().downloadDir || path.join(app.getPath('music'), 'LunarMusic');
  try { fs.mkdirSync(outDir, { recursive: true }); } catch {}
  const template = path.join(outDir, '%(artist)s - %(title)s.%(ext)s');
  const url = `https://music.youtube.com/watch?v=${id}`;
  const args = [
    '-x', '--audio-format', 'mp3', '--audio-quality', '0',
    '--embed-metadata', '--embed-thumbnail', '--restrict-filenames',
    '-o', template, url
  ];
  const ytDlpBin = ytDlpPath();
  const ffmpegExe = path.join(path.dirname(ytDlpBin), process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg');
  if (fs.existsSync(ffmpegExe)) args.unshift('--ffmpeg-location', path.dirname(ffmpegExe));
  try {
    await new Promise((resolve, reject) => {
      const proc = spawn(ytDlpBin, args, { windowsHide: true });
      activeDownloadProc = proc;
      let tail = '';
      const onData = (buf) => {
        const text = buf.toString();
        tail = (tail + text).slice(-4000);
        const m = text.match(/(\d+(?:\.\d+)?)%/);
        if (m) safeSend('download-progress', Number(m[1]));
      };
      proc.stdout.on('data', onData);
      proc.stderr.on('data', onData);
      proc.on('error', (err) => { activeDownloadProc = null; reject(err); });
      proc.on('close', (code) => {
        activeDownloadProc = null;
        code === 0 ? resolve() : reject(new Error(tail.trim().split('\n').pop() || `yt-dlp exited ${code}`));
      });
    });
    safeSend('download-progress', 100);
    return { ok: true, dir: outDir };
  } catch (err) {
    return { ok: false, error: err.message };
  } finally {
    downloading = false;
  }
}
ipcMain.handle('download-current', async () => {
  const id = lastState && lastState.videoId;
  if (!id) return { ok: false, error: 'no track is playing yet (open a track first)' };
  return downloadById(id);
});
ipcMain.handle('download-track', (_e, id) => downloadById(String(id || '')));
ipcMain.handle('search-suggestions', (_e, query) => withYt(async (yt) => {
  const q = String(query || '').trim();
  if (!q) return { suggestions: [], rich: [] };
  const sections = await yt.music.getSearchSuggestions(q);
  const suggestions = [];
  const seen = new Set();
  for (const sec of sections || []) {
    for (const item of sec.items || []) {
      if (item.type !== 'SearchSuggestion') continue;
      const t = searchTextOf(item.suggestion).trim();
      if (t && t.length < 80 && !seen.has(t)) { seen.add(t); suggestions.push(t); }
    }
  }
  const rich = collectTyped(sections).slice(0, 6);
  return { suggestions: suggestions.slice(0, 8), rich };
}));

ipcMain.on('video-mode', (_e, on) => {
  videoMode = !!on;
  relayout();
  if (guest && !guest.webContents.isDestroyed()) {
    runInGuest(guest, guestSetVideoChrome, videoMode);
  }
});
ipcMain.on('video-bounds', (_e, bounds) => {
  if (bounds && bounds.width > 10 && bounds.height > 10) {
    videoBounds = {
      x: Math.round(bounds.x), y: Math.round(bounds.y),
      width: Math.round(bounds.width), height: Math.round(bounds.height)
    };
    if (videoMode) relayout();
  }
});
ipcMain.on('win:minimize', () => { if (win && !win.isDestroyed()) win.minimize(); });
ipcMain.on('win:toggle-maximize', () => {
  if (!win || win.isDestroyed()) return;
  win.isMaximized() ? win.unmaximize() : win.maximize();
});
ipcMain.on('win:close', () => { if (win && !win.isDestroyed()) win.close(); });

if (process.env.AURA_TEST_SEARCH) {
  app.whenReady().then(async () => {
    try {
      const yt = await getInnertube();
      const q = process.env.AURA_TEST_SEARCH;
      const search = await yt.music.search(q);
      const data = parseSearchAll(search);
      console.log('[lunar:test-search] top:', data.top && `${data.top.kind}:${data.top.title}`);
      console.log('[lunar:test-search] groups:', Object.fromEntries(Object.entries(data.groups).map(([k, v]) => [k, v.length])));
      const artist = data.groups.artists[0] || (data.top && data.top.kind === 'artist' ? data.top : null);
      if (artist) {
        const a = await yt.music.getArtist(artist.id);
        console.log('[lunar:test-artist]', artist.title, parseSections(a.sections).map((x) => `${x.title}:${x.items.length}`).join(', '));
      }
      const album = data.groups.albums[0];
      if (album) {
        const al = await yt.music.getAlbum(album.id);
        console.log('[lunar:test-album]', album.title, 'tracks:', collectTyped(al).filter((i) => i.kind === 'song' || i.kind === 'video').length);
      }
      const playlist = data.groups.playlists[0];
      if (playlist) {
        const pl = await yt.music.getPlaylist(playlist.id);
        console.log('[lunar:test-playlist]', playlist.title, 'tracks:', collectTyped(pl).filter((i) => i.kind === 'song' || i.kind === 'video').length);
      }
      const lyr = await yt.music.getLyrics('by4SYYWlhEs');
      console.log('[lunar:test-lyrics] lines:', lyr ? searchTextOf(lyr.description).split('\n').filter(Boolean).length : 0);
      const panel = await yt.music.getUpNext('by4SYYWlhEs');
      console.log('[lunar:test-queue] items:', parsePlaylistPanel(panel).length);
      const home = await yt.music.getHomeFeed();
      console.log('[lunar:test-home] sections:', parseSections(home.sections).map((x) => `${x.title}:${x.items.length}`).join(' | '));
      try {
        const auth = await getAuthedInnertube();
        if (auth) {
          const hist = await auth.getHistory();
          const hitems = collectTyped(hist).filter((i) => i.kind === 'song' || i.kind === 'video');
          console.log('[lunar:test-history] account items:', hitems.length, hitems.slice(0, 3).map((i) => i.title).join(' | '));
        } else {
          console.log('[lunar:test-history] not logged in');
        }
      } catch (err) {
        console.log('[lunar:test-history] FAIL', err.message);
      }
      try {
        const cookies = await session.fromPartition(PARTITION).cookies.get({ url: 'https://music.youtube.com' });
        if (cookies.some((c) => c.name === 'SAPISID')) {
          const { Innertube } = await import('youtubei.js');
          const web = await Innertube.create({ client: 'WEB', cookie: cookies.map((c) => `${c.name}=${c.value}`).join('; ') });
          const hist2 = await web.getHistory();
          const items2 = collectTyped(hist2).filter((i) => i.kind === 'song' || i.kind === 'video');
          console.log('[lunar:test-history-web] keys:', Object.keys(hist2), 'items:', items2.length, items2.slice(0, 3).map((i) => i.title).join(' | '));
          const firstLockup = (hist2.sections || []).flatMap((s) => s.contents || [])[0];
          console.log('[lunar:test-history-web] lockupMeta:', JSON.stringify({ content_id: firstLockup && firstLockup.content_id, content_type: firstLockup && firstLockup.content_type, metadata: firstLockup && firstLockup.metadata }).slice(0, 2500));
        }
      } catch (err) {
        console.log('[lunar:test-history-web] FAIL', err.message);
      }
      const lib = await fetchLibraryPage();
      if (lib.ok) {
        console.log('[lunar:test-library] sections:', lib.page.sections.map((x) => `${x.title}:${x.items.length}`).join(' | '));
        const first = lib.page.sections.flatMap((x) => x.items)[0];
        if (first) console.log('[lunar:test-library] first:', first.kind, first.title);
        console.log('[lunar:test-library] items:', lib.page.sections.flatMap((x) => x.items).slice(0, 30).map((i) => `${i.kind}:${i.id}:${i.title}`).join(' | '));
      } else {
        console.log('[lunar:test-library] not available:', lib.error, 'needsLogin:', !!lib.needsLogin);
      }
    } catch (err) {
      console.error('[lunar:test] FAIL', err);
    }
    app.quit();
  });
}

if (gotSingleInstanceLock && !process.env.AURA_TEST_SEARCH) {
  app.whenReady().then(() => {
    if (process.platform !== 'darwin') Menu.setApplicationMenu(null);
    createWindow();
    applyMediaKeys();
    setTimeout(syncApiServer, 300);
    updater.scheduleAutoCheck();
  });
}
app.on('will-quit', () => {
  try { globalShortcut.unregisterAll(); } catch { /* ignore */ }
  if (vizSampleTimer) { clearTimeout(vizSampleTimer); vizSampleTimer = null; }
  clearSleepFade();
  clearMpvFade();
  if (activeDownloadProc) { try { activeDownloadProc.kill(); } catch {} activeDownloadProc = null; }
  if (mpvProc) {
    try { mpvSend(['quit']); } catch {}
    try { mpvProc.kill(); } catch {}
    mpvProc = null;
  }
  if (mpvClient) { try { mpvClient.destroy(); } catch {} mpvClient = null; }
  if (process.platform !== 'win32') { try { fs.unlinkSync(mpvSocketPath()); } catch {} }
  savePlaybackStateNow(true);
  sabrEngine.destroy();
  statsStore.flush();
  discordDisconnect();
  stopApiServer();
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
