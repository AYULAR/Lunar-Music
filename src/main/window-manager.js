'use strict';

/**
 * Create the main window, guest WebContentsView, and layout/mode controller.
 * Encapsulates window/guest lifecycle, mini-mode, video bounds, and deferred background boot.
 */
function createWindowManager(deps) {
  const {
    BrowserWindow,
    WebContentsView,
    session,
    screen,
    shell,
    fs,
    path,
    baseDir,
    partition,
    musicHome,
    loadSettings,
    headersCtrl,
    sabrEngine,
    applyAdblock,
    runInGuest,
    guestScripts,
    onWinChange,
    onGuestChange,
    onGuestDidFinishLoad,
    onBootBackgroundRestore,
    onSyncGuestVisualizerActive,
    onStartPolling
  } = deps;

  const {
    guestSetHeadlessUi,
    guestSetVideoChrome,
    guestInstallStatsGuard,
    guestSetRecordHistory
  } = guestScripts;

  let win = null;
  let guest = null;
  let winMinimized = false;
  let winVisible = true;
  let mode = 'player'; // 'player' | 'browse'
  let videoMode = false;
  let videoBounds = null;
  let lastGuestHeadless = null;
  let miniMode = false;
  let preMiniBounds = null;

  function safeSend(channel, ...args) {
    if (win && !win.isDestroyed() && win.webContents && !win.webContents.isDestroyed()) {
      win.webContents.send(channel, ...args);
    }
  }

  function guestReady() {
    return !!(guest && !guest.webContents.isDestroyed());
  }

  function guestLoaded() {
    if (!guestReady()) return false;
    const u = guest.webContents.getURL();
    return !!u && u !== 'about:blank';
  }

  function getMode() { return mode; }
  function isMinimized() { return winMinimized; }
  function isVisible() { return winVisible; }
  function isHeadless() { return !videoMode && mode !== 'browse'; }
  function isVideoMode() { return videoMode; }
  function isMiniMode() { return miniMode; }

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
              if (!cur || cur === 'about:blank') guest.webContents.loadURL(musicHome).catch(() => {});
            }
          });
      }
    }
    relayout();
    safeSend('mode-changed', mode);
  }

  function setVideoMode(on) {
    videoMode = !!on;
    relayout();
    if (guest && !guest.webContents.isDestroyed()) {
      runInGuest(guest, guestSetVideoChrome, videoMode);
    }
  }

  function setVideoBounds(bounds) {
    if (bounds && bounds.width > 10 && bounds.height > 10) {
      videoBounds = {
        x: Math.round(bounds.x),
        y: Math.round(bounds.y),
        width: Math.round(bounds.width),
        height: Math.round(bounds.height)
      };
      if (videoMode) relayout();
    }
  }

  function toggleMiniMode() {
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
  }

  function minimize() {
    if (win && !win.isDestroyed()) win.minimize();
  }

  function toggleMaximize() {
    if (!win || win.isDestroyed()) return;
    if (win.isMaximized()) win.unmaximize();
    else win.maximize();
  }

  function close() {
    if (win && !win.isDestroyed()) win.close();
  }

  function focusOrCreate(isReady) {
    if (win && !win.isDestroyed()) {
      if (win.isMinimized()) win.restore();
      win.show();
      win.focus();
    } else if (isReady) {
      createWindow();
    }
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
        preload: path.join(baseDir, 'preload.js'),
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
    if (onWinChange) onWinChange(win);

    win.loadFile(path.join(baseDir, 'renderer', 'index.html'), {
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
    win.on('minimize', () => { winMinimized = true; if (onSyncGuestVisualizerActive) onSyncGuestVisualizerActive(); });
    win.on('restore', () => { winMinimized = false; if (onSyncGuestVisualizerActive) onSyncGuestVisualizerActive(); });
    win.on('hide', () => { winVisible = false; if (onSyncGuestVisualizerActive) onSyncGuestVisualizerActive(); });
    win.on('show', () => { winVisible = true; if (onSyncGuestVisualizerActive) onSyncGuestVisualizerActive(); });
    win.on('closed', () => {
      win = null;
      guest = null;
      if (onWinChange) onWinChange(null);
      if (onGuestChange) onGuestChange(null);
      if (sabrEngine) sabrEngine.destroy();
    });

    const sess = session.fromPartition(partition);
    headersCtrl.install(sess);

    guest = new WebContentsView({
      webPreferences: {
        partition,
        contextIsolation: true,
        sandbox: true
      }
    });
    if (onGuestChange) onGuestChange(guest);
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
      if (onGuestDidFinishLoad) {
        onGuestDidFinishLoad({
          guest,
          videoMode,
          resetHeadless: () => {
            lastGuestHeadless = null;
            syncGuestHeadless(true);
          }
        });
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
          guest.webContents.loadURL(musicHome).catch(() => {});
        }
      } else if (onBootBackgroundRestore) {
        onBootBackgroundRestore();
      }
    };
    win.webContents.once('did-finish-load', () => {
      setTimeout(() => { bootBackgroundServices().catch(() => {}); }, 80);
    });
    setTimeout(() => { bootBackgroundServices().catch(() => {}); }, 1200);
    relayout();
    if (onStartPolling) onStartPolling();
  }

  return {
    safeSend,
    guestReady,
    guestLoaded,
    getMode,
    isMinimized,
    isVisible,
    isHeadless,
    isVideoMode,
    isMiniMode,
    syncGuestHeadless,
    relayout,
    setMode,
    setVideoMode,
    setVideoBounds,
    toggleMiniMode,
    minimize,
    toggleMaximize,
    close,
    focusOrCreate,
    createWindow
  };
}

module.exports = { createWindowManager };
