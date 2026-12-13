const { app, BrowserWindow, WebContentsView, ipcMain, session, shell, Menu, screen, globalShortcut, Notification, dialog } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { spawn } = require('node:child_process');

// Let the hidden page start playback after we navigate it programmatically.
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
// Trim always-on Chromium subsystems we never use (cast discovery, translate).
app.commandLine.appendSwitch('disable-features', 'MediaRouter,Translate');
if (process.env.AURA_REMOTE_DEBUGGING_PORT) {
  app.commandLine.appendSwitch('remote-debugging-port', process.env.AURA_REMOTE_DEBUGGING_PORT);
}

const PARTITION = 'persist:aura-ytmusic';
const MUSIC_HOME = 'https://music.youtube.com/';

/* ------------------------------------------------------------------ */
/* Guest-page snippets. These are serialized and run inside the        */
/* hidden YouTube Music page. Keep them self-contained (no closures).  */
/* ------------------------------------------------------------------ */
function guestGetState() {
  var v = document.querySelector('video');
  var meta = navigator.mediaSession && navigator.mediaSession.metadata;
  var artwork = null;
  if (meta && meta.artwork && meta.artwork.length) {
    var best = meta.artwork[meta.artwork.length - 1];
    artwork = best.src;
  }
  var title = (meta && meta.title) || '';
  var artist = (meta && meta.artist) || '';
  var album = (meta && meta.album) || '';
  var shBtn = document.querySelector('.shuffle-button');
  var rpBtn = document.querySelector('.repeat-button');
  var likeBtn = document.querySelector('ytmusic-like-button-renderer button, .like-button');
  var artistLink = document.querySelector('ytmusic-player-bar .subtitle a[href*="/channel/"]');
  var albumLink = document.querySelector('ytmusic-player-bar .subtitle a[href*="/album/"]');
  var idFrom = function (a, seg) {
    if (!a) return '';
    var m = a.href.match(new RegExp('/' + seg + '/([A-Za-z0-9_-]+)'));
    return m ? m[1] : '';
  };
  var params = new URLSearchParams(location.search);
  return {
    href: location.href,
    videoId: params.get('v') || '',
    title: title,
    artist: artist,
    album: album,
    artwork: artwork,
    paused: v ? v.paused : true,
    currentTime: v ? v.currentTime : 0,
    duration: v && isFinite(v.duration) ? v.duration : 0,
    volume: window.__lunarGraph ? (window.__lunarMuted ? 0 : (window.__lunarVol != null ? window.__lunarVol : v.volume)) : (v ? v.volume : 0),
    muted: window.__lunarGraph ? !!window.__lunarMuted : (v ? v.muted : false),
    playbackRate: v ? v.playbackRate : 1,
    shuffleActive: shBtn ? (shBtn.getAttribute('aria-pressed') === 'true' || shBtn.classList.contains('active')) : false,
    repeatLabel: rpBtn ? (rpBtn.getAttribute('aria-label') || '') : '',
    liked: likeBtn ? (likeBtn.getAttribute('aria-pressed') === 'true' || likeBtn.classList.contains('active')) : false,
    artistId: idFrom(artistLink, 'channel'),
    albumId: idFrom(albumLink, 'album'),
    isAd: !!document.querySelector('.ad-showing')
  };
}
function guestToggle() {
  var v = document.querySelector('video');
  if (!v) return false;
  if (v.paused) { v.play().catch(function () {}); } else { v.pause(); }
  return true;
}
function guestPause() {
  var v = document.querySelector('video');
  if (v && !v.paused) v.pause();
  return true;
}
function guestPlay() {
  var v = document.querySelector('video');
  if (!v) return false;
  var st = window.__lunarSettings || {};
  var fade = Number(st.fadeInSec) || 0;
  var afterPlay = function () {
    if (window.__lunarGraph && fade > 0) {
      var g = window.__lunarGraph;
      var target = window.__lunarMuted ? 0 : (window.__lunarVol != null ? window.__lunarVol : 1);
      g.vol.gain.setValueAtTime(0, g.ac.currentTime);
      g.vol.gain.linearRampToValueAtTime(target, g.ac.currentTime + fade);
    } else if (fade > 0) {
      var targetV = v.volume || 1;
      v.volume = 0;
      var steps = 10;
      var i = 0;
      if (window.__lunarFadeTimer) clearInterval(window.__lunarFadeTimer);
      window.__lunarFadeTimer = setInterval(function () {
        i++;
        v.volume = Math.min(targetV, (targetV * i) / steps);
        if (i >= steps) clearInterval(window.__lunarFadeTimer);
      }, Math.max(30, (fade * 1000) / steps));
    }
  };
  var p = v.play();
  if (p && p.then) p.then(afterPlay).catch(function () { afterPlay(); });
  else afterPlay();
  return true;
}
function guestSetVideoChrome(on) {
  var id = 'lunar-video-chrome-hide';
  var old = document.getElementById(id);
  if (old) old.remove();
  if (!on) return true;
  var css = document.createElement('style');
  css.id = id;
  css.textContent = '* { visibility: hidden !important; }'
    + ' video { visibility: visible !important; position: fixed !important; inset: 0 !important; width: 100% !important; height: 100% !important; object-fit: cover !important; background: #000; z-index: 2147483647; }'
    + ' html, body { background: #000 !important; }';
  document.head.appendChild(css);
  var openBtn = document.querySelector('[aria-label="プレーヤー ページを開く"], [aria-label="Open player page"]');
  if (openBtn) {
    try { openBtn.click(); } catch (e) {}
  }
  return true;
}
function guestOpenQueuePanel() {
  var btn = document.querySelector('[aria-label="再生リスト"]');
  if (btn) {
    var expanded = btn.getAttribute('aria-expanded') === 'true';
    if (!expanded) btn.click();
  }
  return true;
}
function guestGetQueue() {
  var items = [...document.querySelectorAll('ytmusic-player-queue-item')];
  return items.slice(0, 50).map(function (e) {
    var lines = (e.textContent || '').split('\n').map(function (s) { return s.trim(); }).filter(Boolean);
    var img = e.querySelector('img');
    var src = img ? img.src : '';
    var m = src.match(/\/vi\/([A-Za-z0-9_-]{11})\//);
    return {
      kind: 'song',
      id: m ? m[1] : '',
      title: lines[0] || '',
      subtitle: lines[1] || '',
      duration: lines.length > 1 ? lines[lines.length - 1] : '',
      thumbnail: src,
      playlistId: ''
    };
  }).filter(function (i) { return i.id && i.title; });
}
function guestListOutputs() {
  return navigator.mediaDevices.enumerateDevices().then(function (devs) {
    return devs.filter(function (d) { return d.kind === 'audiooutput'; }).map(function (d, i) {
      return { deviceId: d.deviceId, label: d.label || ('Audio output ' + (i + 1)) };
    });
  }).catch(function () { return []; });
}
function guestSeek(sec) {
  var v = document.querySelector('video');
  if (v && isFinite(sec)) v.currentTime = sec;
  return true;
}
function guestSetSpeed(rate) {
  var v = document.querySelector('video');
  if (v && isFinite(rate)) { try { v.playbackRate = rate; } catch (e) {} }
  return true;
}
function guestMute() {
  var v = document.querySelector('video');
  if (!v) return true;
  if (window.__lunarGraph) {
    window.__lunarMuted = !window.__lunarMuted;
    var target = window.__lunarMuted ? 0 : (window.__lunarVol != null ? window.__lunarVol : v.volume);
    window.__lunarGraph.vol.gain.setTargetAtTime(target, window.__lunarGraph.ac.currentTime, 0.02);
  } else {
    v.muted = !v.muted;
  }
  return true;
}
function guestApplyAudio(st) {
  window.__lunarSettings = st;
  var v = document.querySelector('video');
  if (!v) return false;
  if (!st.eqEnabled && !st.skipSilence && !window.__lunarGraph) return true;
  if (!window.__lunarGraph) {
    try {
      var AC = window.AudioContext || window.webkitAudioContext;
      var ac = new AC();
      var src = ac.createMediaElementSource(v);
      var pre = ac.createGain();
      var vol = ac.createGain();
      var comp = ac.createDynamicsCompressor();
      var bands = [60, 230, 910, 3400, 10000].map(function (f) {
        var b = ac.createBiquadFilter();
        b.type = f < 200 ? 'lowshelf' : f > 3000 ? 'highshelf' : 'peaking';
        b.frequency.value = f;
        b.Q.value = 0.9;
        return b;
      });
      var an = ac.createAnalyser();
      an.fftSize = 512;
      src.connect(pre);
      var node = pre;
      bands.forEach(function (b) { node.connect(b); node = b; });
      node.connect(comp);
      comp.connect(vol);
      vol.connect(ac.destination);
      vol.connect(an);
      window.__lunarGraph = { ac: ac, src: src, pre: pre, vol: vol, comp: comp, bands: bands, an: an };
      if (!window.__lunarSilenceTimer) {
        window.__lunarSilenceTimer = setInterval(function () {
          var s2 = window.__lunarSettings || {};
          if (!s2.skipSilence) return;
          var vv = document.querySelector('video');
          var gg = window.__lunarGraph;
          if (!vv || vv.paused || !gg || !gg.an) return;
          var d = new Uint8Array(gg.an.frequencyBinCount);
          gg.an.getByteFrequencyData(d);
          var avg = 0;
          for (var i = 0; i < d.length; i++) avg += d[i];
          avg = avg / d.length;
          if (avg < 6) {
            window.__lunarSilenceCount = (window.__lunarSilenceCount || 0) + 1;
            if (window.__lunarSilenceCount >= 4 && vv.currentTime > 2) {
              try { vv.currentTime += 1.0; } catch (e) {}
              window.__lunarSilenceCount = 0;
            }
          } else {
            window.__lunarSilenceCount = 0;
          }
        }, 250);
      }
      window.__lunarVol = v.volume;
      v.volume = 1;
    } catch (e) { return false; }
  }
  var g = window.__lunarGraph;
  var now = g.ac.currentTime;
  g.bands.forEach(function (b, i) {
    var gainDb = st.eqEnabled ? (st.eqGains && st.eqGains[i] ? st.eqGains[i] : 0) : 0;
    b.gain.setTargetAtTime(gainDb, now, 0.05);
  });
  var preLin = Math.pow(10, (st.eqEnabled ? (st.preampDb || 0) : 0) / 20);
  g.pre.gain.setTargetAtTime(preLin, now, 0.05);
  if (st.limiter) {
    g.comp.threshold.setTargetAtTime(-14, now, 0.05);
    g.comp.ratio.setTargetAtTime(12, now, 0.05);
  } else {
    g.comp.threshold.setTargetAtTime(0, now, 0.05);
    g.comp.ratio.setTargetAtTime(1, now, 0.05);
  }
  if (g.ac.state === 'suspended') { g.ac.resume().catch(function () {}); }
  if (st.outputDeviceId && window.__lunarSinkId !== st.outputDeviceId) {
    window.__lunarSinkId = st.outputDeviceId;
    try {
      if (g.ac.setSinkId) g.ac.setSinkId(st.outputDeviceId).catch(function () {});
      else if (v.setSinkId) v.setSinkId(st.outputDeviceId).catch(function () {});
    } catch (e) {}
  }
  return true;
}
function guestSetVolume(vol) {
  var v = document.querySelector('video');
  if (!v) return true;
  var clamped = Math.max(0, Math.min(1, vol));
  window.__lunarVol = clamped;
  if (window.__lunarGraph) {
    var g = window.__lunarGraph;
    g.vol.gain.setTargetAtTime(window.__lunarMuted ? 0 : clamped, g.ac.currentTime, 0.02);
    v.muted = false;
  } else {
    v.volume = clamped;
    v.muted = false;
  }
  return true;
}
function guestClick(kind) {
  var selMap = {
    next: '.next-button.ytmusic-player-bar, ytmusic-player-bar .next-button, [aria-label="Next"], [title="次へ"]',
    prev: '.previous-button.ytmusic-player-bar, ytmusic-player-bar .previous-button, [aria-label="Previous"], [title="前へ"]',
    shuffle: '.shuffle-button, [aria-label*="Shuffle"], [aria-label*="シャッフル"]',
    repeat: '.repeat-button, [aria-label*="Repeat"], [aria-label*="リピート"]',
    like: 'ytmusic-like-button-renderer button, .like-button, [aria-label="Like"], [aria-label*="いいね"]'
  };
  var sel = selMap[kind] || selMap.next;
  var el = document.querySelector(sel);
  if (el) { el.click(); return true; }
  return false;
}
function guestInstallAdHandler() {
  if (window.__auraAdHandler) return true;
  window.__auraAdHandler = true;
  var saved = null;
  function pruneAds(obj) {
    if (!obj || typeof obj !== 'object') return false;
    var changed = false;
    var keys = ['adPlacements', 'adSlots', 'adRenderers'];
    for (var i = 0; i < keys.length; i++) {
      if (keys[i] in obj) { delete obj[keys[i]]; changed = true; }
    }
    var vals = Object.values(obj);
    for (var j = 0; j < vals.length; j++) { if (pruneAds(vals[j])) changed = true; }
    return changed;
  }
  var origFetch = window.fetch;
  if (origFetch) {
    window.fetch = function () {
      var args = arguments;
      return origFetch.apply(this, args).then(function (res) {
        try {
          var url = '';
          if (typeof args[0] === 'string') url = args[0];
          else if (args[0] && args[0].url) url = args[0].url;
          if (url.indexOf('/youtubei/v1/player') === -1) return res;
          return res.clone().json().then(function (data) {
            if (pruneAds(data)) {
              return new Response(JSON.stringify(data), { status: res.status, headers: res.headers });
            }
            return res;
          }).catch(function () { return res; });
        } catch (e) { return res; }
      });
    };
  }
  function isAd() {
    return !!document.querySelector('.ad-showing, .ytp-ad-player-overlay');
  }
  function tick() {
    var v = document.querySelector('video');
    if (!v) return;
    if (isAd()) {
      if (!saved) saved = { volume: v.volume, muted: v.muted, rate: v.playbackRate };
      v.muted = true;
      try { v.playbackRate = 16; } catch (e) {}
      var btns = document.querySelectorAll('.ytp-skip-ad-button, .skip-ad-button, [aria-label*="Skip"], [aria-label*="スキップ"]');
      btns.forEach(function (b) { try { b.click(); } catch (e) {} });
      if (isFinite(v.duration) && v.duration > 0 && v.currentTime < v.duration - 0.05) {
        try { v.currentTime = Math.max(0, v.duration - 0.05); } catch (e) {}
      }
    } else if (saved) {
      try { v.playbackRate = saved.rate || 1; v.volume = saved.volume; v.muted = saved.muted; } catch (e) {}
      saved = null;
    }
  }
  var obs = new MutationObserver(tick);
  obs.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
  setInterval(tick, 300);
  tick();
  return true;
}
function runInGuest(guest, fn, arg) {
  const code = arg === undefined
    ? `(${fn.toString()})()`
    : `(${fn.toString()})(${JSON.stringify(arg)})`;
  return guest.webContents.executeJavaScript(code, true).catch(() => null);
}

/* ------------------------------------------------------------------ */

let win = null;
let guest = null;
let mode = 'player'; // 'player' | 'browse'
let lastState = null;
let pendingPlayVideoId = null;
let pendingSince = 0;
let pendingRetried = false;
let downloading = false;
let testNavigated = false;
let testSwitchDone = false;
let lastDebugKey = '';

let videoMode = false;
let videoBounds = null;
function relayout() {
  if (!win || !guest) return;
  if (videoMode && videoBounds) {
    guest.setBounds(videoBounds);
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
}

function setMode(next) {
  mode = next === 'browse' ? 'browse' : 'player';
  relayout();
  if (win && win.webContents) win.webContents.send('mode-changed', mode);
}

async function applyAdblock(sess) {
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
    console.log('[lunar] adblock enabled');
  } catch (err) {
    console.warn('[lunar] adblock unavailable, continuing without it:', err.message);
  }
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
  const tick = async () => {
    let delay = 1000;
    try {
      if (loadSettings().playbackEngine === 'mpv' && mpvMeta) {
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
        if (win && !win.webContents.isDestroyed()) win.webContents.send('player-state', state);
        delay = mpvState.paused ? 1000 : 500;
      } else if (guest && !guest.webContents.isDestroyed() && !guest.webContents.isLoading()) {
        const state = await runInGuest(guest, guestGetState);
        if (state) {
          lastState = state;
          if (pendingPlayVideoId && state.videoId === pendingPlayVideoId && state.paused) {
            await runInGuest(guest, guestPlay);
          }
          if (pendingPlayVideoId && state.videoId === pendingPlayVideoId && !state.paused) pendingPlayVideoId = null;
          if (pendingPlayVideoId && state.videoId && state.videoId !== pendingPlayVideoId && !pendingRetried && Date.now() - pendingSince > 3500) {
            pendingRetried = true;
            console.log('[lunar] retrying navigation to', pendingPlayVideoId);
            guest.webContents.loadURL(`https://music.youtube.com/watch?v=${pendingPlayVideoId}`)
              .catch((err) => console.log('[lunar] retry loadURL failed:', err.message));
          }
          registerYtmHistory(state);
          maybeNotify(state);
          const savedVol = loadSettings().volume;
          if (savedVol != null && Math.abs((state.volume || 0) - savedVol) > 0.02 && Date.now() - lastVolumeApplyAt > 1500) {
            lastVolumeApplyAt = Date.now();
            runInGuest(guest, guestSetVolume, savedVol);
          }
          if ((loadSettings().eqEnabled || loadSettings().skipSilence) && Date.now() - lastAudioApplyAt > 2500) {
            lastAudioApplyAt = Date.now();
            runInGuest(guest, guestApplyAudio, loadSettings());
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
          if (win && !win.webContents.isDestroyed()) win.webContents.send('player-state', state);
          delay = state.paused ? 1000 : 500;
        }
      }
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

  const sess = session.fromPartition(PARTITION);
  applyAdblock(sess);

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
  guest.webContents.on('did-finish-load', () => {
    console.log('[lunar] guest loaded:', guest.webContents.getURL());
    runInGuest(guest, guestInstallAdHandler).then((ok) => {
      console.log('[lunar] guest ad handler installed:', ok);
      runInGuest(guest, guestApplyAudio, loadSettings());
      runInGuest(guest, guestSetVolume, loadSettings().volume != null ? loadSettings().volume : 0.8);
      if (videoMode) runInGuest(guest, guestSetVideoChrome, true);
    });
    const testId = process.env.AURA_TEST_VIDEO_ID;
    if (testId && !testNavigated && /music\.youtube\.com\/?$/.test(guest.webContents.getURL())) {
      testNavigated = true;
      pendingPlayVideoId = testId;
      console.log('[lunar] test autoplay:', testId);
      guest.webContents.loadURL(`https://music.youtube.com/watch?v=${testId}`);
    }
  });
  guest.webContents.loadURL(MUSIC_HOME);
  relayout();
  startPolling();
  // Warm the home/library caches shortly after launch so first tab
  // switches feel instant (signed-out library warm is a no-op).
  setTimeout(() => {
    fetchHomePage().catch(() => {});
    fetchLibraryPage().catch(() => {});
  }, 1200);
}

/* ------------------------------- IPC ------------------------------- */

function playerToggle() {
  if (useMpv()) { mpvSend(['cycle', 'pause']); return true; }
  return runInGuest(guest, guestToggle);
}
function playerNext() {
  if (customQueue.length) {
    const nextItem = customQueue.shift();
    return requestPlayVideo(nextItem.id, nextItem.playlistId || '', nextItem)
      .then(() => ({ custom: true, item: nextItem }));
  }
  if (loadSettings().playbackEngine === 'mpv' && mpvMeta) {
    return mpvAdvance(1).then((r) => r || { custom: false });
  }
  return runInGuest(guest, guestClick, 'next');
}
function playerPrev() {
  if (useMpv()) return mpvAdvance(-1).then((r) => r || { custom: false });
  return runInGuest(guest, guestClick, 'prev');
}
function applyMediaKeys() {
  try { globalShortcut.unregisterAll(); } catch { /* ignore */ }
  if (!loadSettings().mediaKeys) return;
  const bind = (accel, fn) => {
    try { globalShortcut.register(accel, () => { fn().catch(() => {}); }); } catch { /* unsupported */ }
  };
  bind('MediaPlayPause', () => Promise.resolve(playerToggle()));
  bind('MediaNextTrack', () => playerNext());
  bind('MediaPreviousTrack', () => playerPrev());
  bind('MediaStop', () => Promise.resolve(playerToggle()));
}
ipcMain.handle('player:toggle', () => playerToggle());
let customQueue = [];
ipcMain.handle('queue:get', () => [...customQueue]);
ipcMain.handle('queue:set', (_e, items) => {
  customQueue = Array.isArray(items) ? items.filter((i) => i && i.id) : [];
  return [...customQueue];
});
ipcMain.handle('queue:enqueue', (_e, item) => {
  if (item && item.id) customQueue.push(item);
  return [...customQueue];
});
ipcMain.handle('queue:play-next', (_e, item) => {
  if (item && item.id) customQueue.unshift(item);
  return [...customQueue];
});
ipcMain.handle('queue:clear', () => { customQueue = []; return []; });
ipcMain.handle('player:next', () => playerNext());
let miniMode = false;
let preMiniBounds = null;
ipcMain.handle('window:mini-mode', () => {
  if (!win) return false;
  if (!miniMode) {
    preMiniBounds = win.getBounds();
    const area = screen.getPrimaryDisplay().workArea;
    win.setBounds({ x: area.x + area.width - 460, y: area.y + area.height - 150, width: 440, height: 132 });
    win.setAlwaysOnTop(true);
    miniMode = true;
  } else {
    if (preMiniBounds) win.setBounds(preMiniBounds);
    win.setAlwaysOnTop(false);
    miniMode = false;
  }
  win.webContents.send('mini-mode-changed', miniMode);
  return miniMode;
});
ipcMain.handle('player:prev', () => playerPrev());
ipcMain.handle('player:shuffle', () => {
  if (useMpv()) { mpvShuffle = !mpvShuffle; return mpvShuffle; }
  return runInGuest(guest, guestClick, 'shuffle');
});
ipcMain.handle('player:repeat', () => {
  if (useMpv()) {
    mpvRepeat = mpvRepeat === 'off' ? 'all' : mpvRepeat === 'all' ? 'one' : 'off';
    return mpvRepeat;
  }
  return runInGuest(guest, guestClick, 'repeat');
});
ipcMain.handle('player:like', async () => {
  if (useMpv()) {
    try {
      const auth = await getAuthedInnertube();
      if (!auth || !mpvMeta) return false;
      if (mpvMeta.liked) { await auth.interact.removeRating(mpvMeta.id); mpvMeta.liked = false; }
      else { await auth.interact.like(mpvMeta.id); mpvMeta.liked = true; }
      return true;
    } catch { return false; }
  }
  return runInGuest(guest, guestClick, 'like');
});
ipcMain.handle('player:speed', (_e, rate) => {
  if (useMpv()) { mpvSend(['set_property', 'speed', Number(rate) || 1]); return true; }
  return runInGuest(guest, guestSetSpeed, Number(rate) || 1);
});
ipcMain.handle('player:mute', () => {
  if (useMpv()) { mpvSend(['cycle', 'mute']); return true; }
  return runInGuest(guest, guestMute);
});
ipcMain.handle('player:seek', (_e, sec) => {
  if (useMpv()) { mpvSend(['seek', Number(sec) || 0, 'absolute']); return true; }
  return runInGuest(guest, guestSeek, Number(sec) || 0);
});
ipcMain.handle('player:volume', (_e, vol) => {
  const v = Math.max(0, Math.min(1, Number(vol) || 0));
  saveSettings({ volume: v });
  lastVolumeApplyAt = Date.now();
  if (useMpv()) { mpvSend(['set_property', 'volume', Math.round(v * 100)]); return true; }
  return runInGuest(guest, guestSetVolume, v);
});
ipcMain.on('mode:set', (_e, next) => setMode(next));
ipcMain.handle('mode:get', () => mode);

async function requestPlayVideo(id, playlistId, meta) {
  if (loadSettings().playbackEngine === 'mpv') {
    const item = {
      kind: (meta && meta.kind) || 'song', id,
      title: (meta && meta.title) || '', subtitle: (meta && meta.subtitle) || '',
      thumbnail: (meta && meta.thumbnail) || '', playlistId: playlistId || '',
      artistId: (meta && meta.artistId) || '', albumId: (meta && meta.albumId) || ''
    };
    const ok = await ensureMpv(item.kind === 'video');
    if (ok) {
      playMpvItem(item);
      return true;
    }
    console.log('[lunar] mpv unavailable, falling back to guest playback');
  }
  pendingPlayVideoId = id;
  pendingSince = Date.now();
  pendingRetried = false;
  const list = playlistId && /^[A-Za-z0-9_-]+$/.test(String(playlistId)) ? `&list=${playlistId}` : '';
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
  await requestPlayVideo(id, playlistId, meta);
  return true;
});

/* ---- InnerTube (youtubei.js) music search, parsed into plain rows ---- */
function searchTextOf(t) {
  if (!t) return '';
  if (typeof t === 'string') return t;
  if (t.text) return t.text;
  if (Array.isArray(t.runs)) return t.runs.map((r) => r.text || '').join('');
  return '';
}
function parseMusicSearch(search) {
  const out = [];
  const seen = new Set();
  const visited = new Set();
  const push = (item) => {
    if (!item.id || seen.has(item.id) || !item.title) return;
    seen.add(item.id);
    out.push(item);
  };
  const walk = (node) => {
    if (!node || typeof node !== 'object' || visited.has(node)) return;
    visited.add(node);
    if (Array.isArray(node)) { node.forEach(walk); return; }
    if (node.type === 'MusicCardShelf') {
      const videoId = node.title && node.title.endpoint && node.title.endpoint.payload && node.title.endpoint.payload.videoId;
      const parts = searchTextOf(node.subtitle).split(' • ');
      const thumb = node.thumbnail && node.thumbnail.contents && node.thumbnail.contents[0] && node.thumbnail.contents[0].url;
      push({ id: videoId, title: searchTextOf(node.title), artist: parts[1] || '', album: '', duration: parts[parts.length - 1] || '', thumbnail: thumb || '' });
    }
    if (node.type === 'MusicResponsiveListItem' && (node.item_type === 'song' || node.item_type === 'video')) {
      const titleCol = node.flex_columns && node.flex_columns[0] && node.flex_columns[0].title;
      const videoId = (titleCol && titleCol.endpoint && titleCol.endpoint.payload && titleCol.endpoint.payload.videoId)
        || (node.endpoint && node.endpoint.payload && node.endpoint.payload.videoId)
        || (/^[A-Za-z0-9_-]{11}$/.test(node.id || '') ? node.id : null);
      const metaCol = node.flex_columns && node.flex_columns[1] && node.flex_columns[1].title;
      const metaParts = searchTextOf(metaCol).split(' • ');
      const duration = node.fixed_columns && node.fixed_columns[0] ? searchTextOf(node.fixed_columns[0].title) : '';
      const thumb = node.thumbnail && node.thumbnail.contents && node.thumbnail.contents[0] && node.thumbnail.contents[0].url;
      push({ id: videoId, title: searchTextOf(titleCol), artist: metaParts[0] || '', album: metaParts[1] || '', duration: duration || '', thumbnail: thumb || '' });
    }
    Object.values(node).forEach(walk);
  };
  walk(search && search.contents);
  return out;
}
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
async function getAuthedInnertube() {
  const cookies = await session.fromPartition(PARTITION).cookies.get({ url: 'https://music.youtube.com' });
  const sapisid = cookies.find((c) => c.name === 'SAPISID');
  if (!sapisid) return null;
  const key = sapisid.value.slice(0, 12);
  if (authYtPromise && authKey === key) return authYtPromise;
  authKey = key;
  authYtPromise = (async () => {
    const { Innertube } = await import('youtubei.js');
    return Innertube.create({ client: 'WEB_REMIX', cookie: cookies.map((c) => `${c.name}=${c.value}`).join('; ') });
  })().catch((err) => { authYtPromise = null; throw err; });
  return authYtPromise;
}
const apiCache = new Map();
async function cached(key, ttlMs, factory) {
  const now = Date.now();
  const hit = apiCache.get(key);
  if (hit && now - hit.at < ttlMs) {
    if (hit.promise) return hit.promise;
    if (hit.value !== undefined) return hit.value;
  }
  const promise = (async () => factory())();
  apiCache.set(key, { at: now, promise });
  try {
    const value = await promise;
    apiCache.set(key, { at: Date.now(), value });
    return value;
  } catch (err) {
    apiCache.delete(key);
    throw err;
  }
}

async function getBestInnertube() {
  try {
    const authed = await getAuthedInnertube();
    if (authed) return authed;
  } catch { /* fall back to signed-out client */ }
  return getInnertube();
}

/* Persistent settings (EQ, fade-in, output device, history source). */
const SETTINGS_DEFAULTS = {
  eqEnabled: false, eqGains: [0, 0, 0, 0, 0], preampDb: 0, limiter: true,
  fadeInSec: 0, outputDeviceId: '', skipSilence: false,
  toastEnabled: true, startView: 'home', playbackEngine: 'guest',
  volume: 0.8, recordYtmHistory: true, notifyOnTrackChange: false,
  accentColor: '', lyricsAutoScroll: true, recordSearchHistory: true,
  showRecentPlays: true, downloadDir: '', playbackRate: 1, mediaKeys: false, lyricsFontSize: 15
};
let appSettings = null;
function settingsFile() { return path.join(app.getPath('userData'), 'settings.json'); }
function loadSettings() {
  if (appSettings) return appSettings;
  try { appSettings = { ...SETTINGS_DEFAULTS, ...JSON.parse(fs.readFileSync(settingsFile(), 'utf8')) }; }
  catch { appSettings = { ...SETTINGS_DEFAULTS }; }
  return appSettings;
}
function saveSettings(patch) {
  const next = { ...loadSettings(), ...patch };
  appSettings = next;
  try { fs.writeFileSync(settingsFile(), JSON.stringify(next)); } catch { /* ignore */ }
  return next;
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
function mpvEvent(msg) {
  if (msg.event === 'property-change') {
    if (msg.name === 'time-pos') mpvState.currentTime = msg.data || 0;
    else if (msg.name === 'duration') mpvState.duration = msg.data || 0;
    else if (msg.name === 'pause') mpvState.paused = !!msg.data;
    else if (msg.name === 'volume') mpvState.volume = msg.data || 0;
    else if (msg.name === 'mute') mpvState.muted = !!msg.data;
    else if (msg.name === 'speed') mpvState.speed = msg.data || 1;
  } else if (msg.event === 'end-file' && msg.reason === 'eof') {
    handleMpvEnded();
  }
}
async function ensureMpv(wantVideo) {
  // Audio-only for now: an mpv video window would be a separate top-level
  // window (not embedded), which is not acceptable UX. Embedded video
  // needs the guest player-page toggle or a Tauri/child-window embed.
  const want = false;
  void wantVideo;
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
  args.push(`--input-ipc-server=${sock}`, '--really-quiet');
  const bin = process.env.MPV_PATH || 'mpv';
  mpvProc = spawn(bin, args, { windowsHide: true, stdio: ['pipe', 'ignore', 'ignore'] });
  mpvProc.on('error', (err) => console.log('[lunar] mpv spawn failed:', err.message));
  mpvProc.on('exit', () => { try { if (mpvClient) mpvClient.destroy(); } catch { /* ignore */ } mpvProc = null; mpvClient = null; });
  for (let i = 0; i < 40; i++) {
    try {
      mpvClient = net.connect(sock);
      await new Promise((resolve, reject) => {
        mpvClient.once('connect', resolve);
        mpvClient.once('error', reject);
      });
      break;
    } catch {
      mpvClient = null;
      if (i === 39) return false;
      await new Promise((r) => setTimeout(r, 250));
    }
  }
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
  mpvSend(['set_property', 'volume', Math.round((loadSettings().volume != null ? loadSettings().volume : 0.8) * 100)]);
  return true;
}
async function loadRadioQueue(videoId) {
  try {
    const yt = await getBestInnertube();
    const panel = await yt.music.getUpNext(String(videoId));
    radioQueue = parsePlaylistPanel(panel);
    apiCache.set(`queue:${videoId}`, {
      at: Date.now(),
      value: { title: 'Up next', subtitle: '', thumbnail: '', kind: 'queue', sections: [{ title: '', items: radioQueue }] }
    });
    radioIndex = radioQueue.findIndex((i) => i.id === videoId);
    if (radioIndex < 0) radioIndex = 0;
  } catch {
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
  const url = `https://music.youtube.com/watch?v=${item.id}${item.playlistId ? `&list=${item.playlistId}` : ''}`;
  mpvSend(['loadfile', `ytdl://${url}`, 'replace']);
  loadRadioQueue(item.id);
}
async function mpvAdvance(dir) {
  if (dir > 0) {
    if (customQueue.length) {
      const n = customQueue.shift();
      const ok = await ensureMpv(n.kind === 'video');
      if (ok) playMpvItem(n);
      return { custom: true, item: n };
    }
    if (mpvShuffle && radioQueue.length > 10) {
      const pick = radioQueue[Math.floor(Math.random() * radioQueue.length)];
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
let historyInfo = null;
let historyInfoId = '';
let historyPingAt = 0;
let historyFinalSent = false;
let lastAudioApplyAt = 0;
let lastVolumeApplyAt = 0;
function registerYtmHistory(state) {
  if (loadSettings().recordYtmHistory === false) return;
  if (!state || !state.videoId || state.isAd) return;
  if (state.paused) {
    if (historyInfo && historyInfoId === state.videoId && !historyFinalSent) {
      historyFinalSent = true;
      historyInfo.updateWatchTime(state.currentTime || 0).catch(() => {});
    }
    return;
  }
  if (state.videoId !== lastHistoryId) {
    lastHistoryId = state.videoId;
    historyFinalSent = false;
    historyInfo = null;
    historyInfoId = '';
    const id = state.videoId;
    (async () => {
      const auth = await getAuthedInnertube().catch(() => null);
      if (!auth) return;
      const info = await auth.music.getInfo(id);
      if (lastHistoryId !== id) return;
      historyInfo = info;
      historyInfoId = id;
      historyPingAt = Date.now();
      await info.addToWatchHistory();
      console.log('[lunar] history registered (YTM):', id);
      apiCache.delete('history-account');
      apiCache.delete('home');
    })().catch((err) => console.log('[lunar] history ping failed:', err.message));
    return;
  }
  if (historyInfo && historyInfoId === state.videoId && Date.now() - historyPingAt > 25000) {
    historyPingAt = Date.now();
    historyInfo.updateWatchTime(state.currentTime || 0).catch((err) => console.log('[lunar] history watchtime failed:', err.message));
    apiCache.delete('history-account');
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

/* ---- Generic typed parsing for search / artist / album / playlist / home ---- */
function thumbUrlOf(node) {
  if (!node) return '';
  const t = node.thumbnail;
  if (!t) return '';
  if (Array.isArray(t)) return (t[0] && t[0].url) || '';
  if (Array.isArray(t.contents)) return (t.contents[0] && t.contents[0].url) || '';
  return t.url || '';
}
function payloadOf(...sources) {
  for (const s of sources) {
    if (s && s.endpoint && s.endpoint.payload) return s.endpoint.payload;
    if (s && s.payload) return s.payload;
  }
  return {};
}
const KIND_MAP = { song: 'song', video: 'video', album: 'album', artist: 'artist', playlist: 'playlist' };
function parseListItem(node) {
  let kind = KIND_MAP[node.item_type];
  if (!kind || !node.flex_columns) return null;
  const cols = node.flex_columns;
  const titleCol = cols[0] && cols[0].title;
  const payload = payloadOf(titleCol, node);
  // Library channel rows arrive typed as songs/videos but carry a channel
  // id (UC…, 24 chars) instead of an 11-char videoId — treat as artists.
  if ((kind === 'song' || kind === 'video') && !payload.videoId && payload.browseId) kind = 'artist';
  if ((kind === 'song' || kind === 'video') && /^UC[A-Za-z0-9_-]{22}$/.test(payload.videoId || '')) kind = 'artist';
  if ((kind === 'song' || kind === 'video') && /^UC[A-Za-z0-9_-]{22}$/.test(node.id || '')) kind = 'artist';
  const isPlayable = kind === 'song' || kind === 'video';
  const id = isPlayable ? (payload.videoId || node.id) : (payload.browseId || payload.videoId || node.id);
  if (!id || !searchTextOf(titleCol)) return null;
  const metaTexts = cols.slice(1).map((c) => searchTextOf(c.title)).filter(Boolean);
  const fixedText = node.fixed_columns && node.fixed_columns[0] ? searchTextOf(node.fixed_columns[0].title) : '';
  const joined = [fixedText, ...metaTexts].join(' • ');
  const duration = (joined.match(/\b\d{1,2}:\d{2}(?::\d{2})?\b/) || [''])[0];
  let artistId = '';
  let albumId = '';
  let artistName = '';
  let albumName = '';
  for (const col of cols.slice(1)) {
    for (const run of (col.title && col.title.runs) || []) {
      const bid = run.endpoint && run.endpoint.payload && run.endpoint.payload.browseId;
      if (!bid) continue;
      if (bid.startsWith('UC') && !artistId) { artistId = bid; artistName = run.text === 'null' ? '' : (run.text || ''); }
      else if (bid.startsWith('MPRE') && !albumId) { albumId = bid; albumName = run.text === 'null' ? '' : (run.text || ''); }
    }
  }
  return {
    kind, id, title: searchTextOf(titleCol),
    subtitle: metaTexts.join(' • '), duration,
    thumbnail: thumbUrlOf(node), playlistId: payload.playlistId || '',
    artistId, albumId, artistName, albumName
  };
}
function parseCardShelf(node) {
  const parts = searchTextOf(node.subtitle).split(' • ');
  let kind = (parts[0] || '').toLowerCase();
  if (kind === 'profile') kind = 'artist';
  if (!KIND_MAP[kind]) kind = 'song';
  const runPayload = (node.subtitle && node.subtitle.runs || []).map((r) => (r.endpoint && r.endpoint.payload) || {}).find((p) => p.browseId || p.videoId) || {};
  const payload = { ...payloadOf(node.title, node), ...runPayload };
  const isPlayable = kind === 'song' || kind === 'video';
  const id = isPlayable ? payload.videoId : payload.browseId;
  if (!id || !searchTextOf(node.title)) return null;
  const duration = (parts[parts.length - 1] || '').match(/^\d{1,2}:\d{2}(:\d{2})?$/) ? parts[parts.length - 1] : '';
  return {
    kind, id, title: searchTextOf(node.title), top: true,
    subtitle: parts.slice(1).join(' • '), duration,
    thumbnail: thumbUrlOf(node), playlistId: payload.playlistId || ''
  };
}
function parseTwoRowItem(node) {
  const payload = payloadOf(node, node.title);
  let kind = KIND_MAP[node.item_type] || (payload.videoId ? 'song' : 'playlist');
  if ((kind === 'song' || kind === 'video') && /^UC[A-Za-z0-9_-]{22}$/.test(payload.videoId || '')) kind = 'artist';
  if ((kind === 'song' || kind === 'video') && /^UC[A-Za-z0-9_-]{22}$/.test(node.id || '')) kind = 'artist';
  const isPlayable = kind === 'song' || kind === 'video';
  const id = isPlayable ? (payload.videoId || node.id) : (payload.browseId || payload.videoId || node.id);
  if (!id || !searchTextOf(node.title)) return null;
  const artistNames = (node.artists || []).map((a) => a.name).filter((n) => n && n !== 'null').join(', ');
  return {
    kind, id, title: searchTextOf(node.title),
    subtitle: [searchTextOf(node.subtitle), artistNames].filter(Boolean).join(' • '),
    duration: (node.duration && searchTextOf(node.duration)) || '',
    thumbnail: thumbUrlOf(node), playlistId: payload.playlistId || ''
  };
}
function parseLockupView(node) {
  const meta = node.metadata || {};
  const title = searchTextOf(meta.title);
  if (!node.content_id || !title) return null;
  const ct = String(node.content_type || '').toUpperCase();
  let kind = 'video';
  if (ct === 'CHANNEL') kind = 'artist';
  else if (ct === 'PLAYLIST') kind = 'playlist';
  else if (ct !== 'VIDEO') kind = 'video';
  const rowTexts = [];
  for (const row of (meta.metadata && meta.metadata.metadata_rows) || []) {
    for (const part of row.metadata_parts || []) {
      const t = searchTextOf(part.text);
      if (t) rowTexts.push(t);
    }
  }
  let thumbnail = '';
  let bestW = 0;
  for (const img of (node.content_image && node.content_image.image) || []) {
    if (img.url && (img.width || 0) >= bestW) { bestW = img.width || 0; thumbnail = img.url; }
  }
  let duration = '';
  for (const ov of (node.content_image && node.content_image.overlays) || []) {
    for (const b of ov.badges || []) {
      const t = searchTextOf(b.text);
      if (/^\d{1,2}:\d{2}(:\d{2})?$/.test(t)) duration = t;
    }
  }
  return { kind, id: node.content_id, title, subtitle: rowTexts.join(' • '), duration, thumbnail, playlistId: '' };
}
function collectTyped(root) {
  const out = [];
  const seen = new Set();
  const visited = new Set();
  const push = (item) => {
    if (!item) return;
    const key = `${item.kind}:${item.id}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push(item);
  };
  const walk = (node) => {
    if (!node || typeof node !== 'object' || visited.has(node)) return;
    visited.add(node);
    if (Array.isArray(node)) { node.forEach(walk); return; }
    if (node.type === 'MusicCardShelf') push(parseCardShelf(node));
    else if (node.type === 'MusicResponsiveListItem') push(parseListItem(node));
    else if (node.type === 'MusicTwoRowItem') push(parseTwoRowItem(node));
    else if (node.type === 'LockupView') push(parseLockupView(node));
    Object.values(node).forEach(walk);
  };
  walk(root);
  return out;
}
function parseSections(sections) {
  if (!Array.isArray(sections)) return [];
  return sections.map((sec) => ({
    title: searchTextOf(sec.title || (sec.header && sec.header.title)) || '',
    items: collectTyped(sec).slice(0, 25)
  })).filter((sec) => sec.items.length);
}
function parseSearchAll(search) {
  const items = collectTyped(search && search.contents);
  const top = items.find((i) => i.top) || null;
  const groups = { songs: [], videos: [], albums: [], artists: [], playlists: [] };
  for (const item of items) {
    if (item === top) continue;
    if (item.kind === 'song') groups.songs.push(item);
    else if (item.kind === 'video') groups.videos.push(item);
    else if (item.kind === 'album') groups.albums.push(item);
    else if (item.kind === 'artist') groups.artists.push(item);
    else if (item.kind === 'playlist') groups.playlists.push(item);
  }
  return { top, groups };
}
function parsePlaylistPanel(panel) {
  return ((panel && panel.contents) || []).map((item) => ({
    kind: 'song',
    id: item.video_id || (item.endpoint && item.endpoint.payload && item.endpoint.payload.videoId) || '',
    title: searchTextOf(item.title),
    subtitle: [item.author || (item.artists || []).map((a) => a.name).join(', '), item.album && item.album.name].filter(Boolean).join(' • '),
    duration: (item.duration && item.duration.text) || '',
    thumbnail: thumbUrlOf(item),
    playlistId: (panel && panel.playlist_id) || ''
  })).filter((i) => i.id && i.title);
}
function headerInfo(header) {
  if (!header) return { title: '', subtitle: '', thumbnail: '' };
  const artists = (header.artists || []).map((a) => a.name).filter((n) => n && n !== 'null').join(', ');
  const subtitle = [artists, searchTextOf(header.subtitle), searchTextOf(header.description)].filter(Boolean).join(' • ');
  return { title: searchTextOf(header.title), subtitle, thumbnail: thumbUrlOf(header) };
}
function trackTotal(tracks) {
  let sec = 0;
  for (const t of tracks) {
    const m = String(t.duration || '').match(/^(?:(\d+):)?(\d{1,2}):(\d{2})$/);
    if (m) sec += (Number(m[1] || 0) * 3600) + (Number(m[2]) * 60) + Number(m[3]);
  }
  if (!sec) return '';
  const h = Math.floor(sec / 3600);
  const mm = String(Math.floor((sec % 3600) / 60)).padStart(2, '0');
  const ss = String(sec % 60).padStart(2, '0');
  return h ? `${h}:${mm}:${ss}` : `${Math.floor(sec / 60)}:${ss}`;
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
    const type = filter && filter !== 'all' ? filter : undefined;
    const data = await cached(`search:${type || 'all'}:${q}`, 300000, async () => {
      const search = await yt.music.search(q, type ? { type } : undefined);
      const merged = parseSearchAll(search);
      // Pull up to two continuation pages (filtered searches / shelves).
      let cur = search;
      for (let p = 0; p < 2; p++) {
        if (!cur || !cur.has_continuation || typeof cur.getContinuation !== 'function') break;
        const next = await cur.getContinuation().catch(() => null);
        if (!next) break;
        const more = parseSearchAll(next);
        for (const key of Object.keys(merged.groups)) {
          for (const it of more.groups[key]) {
            if (!merged.groups[key].some((x) => x.id === it.id)) merged.groups[key].push(it);
          }
        }
        cur = next;
      }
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
    const info = headerInfo(playlist.header);
    info.subtitle = [info.subtitle, `${tracks.length}曲`, trackTotal(tracks)].filter(Boolean).join(' • ');
    return { ...info, kind: 'playlist', sections: [{ title: '収録曲', items: tracks }], playAll: tracks[0] ? { id: tracks[0].id, playlistId: String(id), title: tracks[0].title, subtitle: tracks[0].subtitle, thumbnail: tracks[0].thumbnail } : null };
  });
  return { page };
}));
async function fetchHomePage() {
  return withYt(async (yt) => {
    const page = await cached('home', 60000, async () => {
      const home = await yt.music.getHomeFeed();
      let quickPicks = [];
      try {
        const auth = await getAuthedInnertube();
        if (auth) {
          const histItems = await fetchYtmHistoryItems(auth, 1).catch(() => null);
          if (histItems) quickPicks = histItems.slice(0, 6);
        }
      } catch { /* fall through to home feed below */ }
      if (!quickPicks.length) quickPicks = collectTyped(home).filter((i) => i.kind === 'song' || i.kind === 'video').slice(0, 6);
      return { title: 'Home', subtitle: '', thumbnail: '', kind: 'home', sections: parseSections(home.sections), quickPicks };
    });
    return { page };
  });
}
ipcMain.handle('get-home', () => fetchHomePage());
/* YouTube Music listening history (FEmusic_history). Note: Innertube's
   getHistory() (FEhistory) is the main YouTube watch history, a
   different product from the Music history. */
function runsText(runs) { return (runs || []).map((r) => r.text || '').join(''); }
function firstUrlDeep(node) {
  if (!node || typeof node !== 'object') return '';
  if (typeof node.url === 'string' && /^https?:/.test(node.url)) return node.url;
  for (const v of Object.values(node)) { const u = firstUrlDeep(v); if (u) return u; }
  return '';
}
function parseYtmHistoryItems(data) {
  const items = [];
  const seen = new Set();
  const walk = (node) => {
    if (!node || typeof node !== 'object') return;
    const r = node.musicResponsiveListItemRenderer;
    if (r) {
      const cols = (r.flexColumns || []).map((c) => {
        const col = c.musicResponsiveListItemFlexColumnRenderer;
        return (col && col.text && col.text.runs) || [];
      });
      const title = runsText(cols[0]);
      const runsAll = cols.flat();
      let videoId = '';
      for (const run of runsAll) {
        const ep = run.navigationEndpoint;
        if (ep && ep.watchEndpoint && ep.watchEndpoint.videoId) { videoId = ep.watchEndpoint.videoId; break; }
      }
      if (!videoId && r.overlay && r.overlay.musicItemThumbnailOverlayRenderer) {
        const play = r.overlay.musicItemThumbnailOverlayRenderer.content &&
          r.overlay.musicItemThumbnailOverlayRenderer.content.musicPlayButtonRenderer;
        const ep = play && play.navigationEndpoint;
        if (ep && ep.watchEndpoint) videoId = ep.watchEndpoint.videoId || '';
      }
      if (title && videoId && !seen.has(videoId)) {
        seen.add(videoId);
        let artistId = '', albumId = '', artistName = '', albumName = '';
        for (const run of runsAll) {
          const bid = run.navigationEndpoint && run.navigationEndpoint.browseEndpoint &&
            run.navigationEndpoint.browseEndpoint.browseId;
          if (bid && bid.startsWith('UC') && !artistId) { artistId = bid; artistName = run.text === 'null' ? '' : (run.text || ''); }
          else if (bid && bid.startsWith('MPRE') && !albumId) { albumId = bid; albumName = run.text === 'null' ? '' : (run.text || ''); }
        }
        const subtitle = cols.slice(1)
          .flatMap((c) => runsText(c).split(' • '))
          .map((s) => s.trim().replace(/^[•\s]+|[•\s]+$/g, ''))
          .filter((s) => s && !/^null$/i.test(s)).join(' • ');
        const fixed = (r.fixedColumns || []).map((c) => {
          const col = c.musicResponsiveListItemFlexColumnRenderer;
          return runsText(col && col.text && col.text.runs);
        }).join('');
        let duration = fixed || (subtitle.match(/\d{1,2}:\d{2}(?::\d{2})?/) || [''])[0];
        if (!duration) {
          const findDur = (n) => {
            if (!n || typeof n !== 'object') return '';
            for (const [k, v] of Object.entries(n)) {
              if ((k === 'text' || k === 'simpleText') && typeof v === 'string' &&
                  /^\d{1,2}:\d{2}(:\d{2})?$/.test(v)) return v;
              if (v && typeof v === 'object') { const d = findDur(v); if (d) return d; }
            }
            return '';
          };
          duration = findDur(r.overlay) || findDur(r.thumbnail) || '';
        }
        let deleteToken = '';
        const menuObj = r.menu && (r.menu.musicMenuRenderer || r.menu.menuRenderer || r.menu);
        const menuItems = (menuObj && menuObj.items) || [];
        for (const miRaw of menuItems) {
          const mi = miRaw.menuNavigationItemRenderer || miRaw.menuServiceItemRenderer ||
            miRaw.toggleMenuServiceItemRenderer || miRaw;
          const svc = (mi.serviceEndpoint && mi.serviceEndpoint.feedbackEndpoint) ||
            (mi.defaultServiceEndpoint && mi.defaultServiceEndpoint.feedbackEndpoint);
          const txt = runsText(mi.text && mi.text.runs) || (mi.text && mi.text.simpleText) || '';
          const icon = mi.icon && mi.icon.iconType;
          if (svc && svc.feedbackToken &&
              (icon === 'DELETE' || /削除|Remove/i.test(txt) || svc.type === 'HISTORY_DELETE')) {
            deleteToken = svc.feedbackToken;
            break;
          }
        }
        items.push({
          kind: 'song', id: videoId, title, subtitle, duration,
          thumbnail: firstUrlDeep(r.thumbnail), playlistId: '',
          artistId, albumId, artistName, albumName, deleteToken
        });
      }
    }
    for (const v of Object.values(node)) walk(v);
  };
  walk(data);
  return items;
}
function findContinuationToken(node) {
  if (!node || typeof node !== 'object') return '';
  const cir = node.continuationItemRenderer;
  if (cir && cir.continuationEndpoint && cir.continuationEndpoint.continuationCommand &&
      cir.continuationEndpoint.continuationCommand.token) {
    return cir.continuationEndpoint.continuationCommand.token;
  }
  for (const v of Object.values(node)) {
    const t = findContinuationToken(v);
    if (t) return t;
  }
  return '';
}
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
  return cached('history-account', 60000, async () => {
    try {
      const auth = await getAuthedInnertube();
      if (auth) {
        const items = (await fetchYtmHistoryItems(auth)).slice(0, 300);
        if (items.length) {
          return { ok: true, page: { title: '履歴', subtitle: '', thumbnail: '', kind: 'history', sections: [{ title: '最近再生した曲', items }] } };
        }
      }
    } catch (err) { console.log('[lunar] ytm history failed:', err.message); }
    return { ok: true, page: { title: '履歴', subtitle: 'ログインが必要です', thumbnail: '', kind: 'history', sections: [] } };
  });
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
ipcMain.handle('library:save-track', async (_e, id) => {
  try {
    const auth = await getAuthedInnertube();
    if (!auth) return { ok: false, error: 'ログインが必要です' };
    await auth.playlist.addVideos('LM', [String(id)]);
    apiCache.delete('library');
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});
ipcMain.handle('get-settings', () => loadSettings());
ipcMain.handle('set-settings', async (_e, patch) => {
  const next = saveSettings(patch || {});
  if (patch && patch.mediaKeys !== undefined) applyMediaKeys();
  if (guest && !guest.webContents.isDestroyed()) {
    await runInGuest(guest, guestApplyAudio, next);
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
ipcMain.handle('list-audio-outputs', async () => {
  const fallback = [{ deviceId: '', label: 'デフォルト' }];
  try {
    if (!guest || guest.webContents.isDestroyed()) return fallback;
    const list = await runInGuest(guest, guestListOutputs);
    return [...fallback, ...((list || []).filter((d) => d.deviceId))];
  } catch { return fallback; }
});
ipcMain.handle('get-queue', async (_e, videoId) => {
  if (loadSettings().playbackEngine !== 'mpv' && guest && !guest.webContents.isDestroyed()) {
    try {
      await runInGuest(guest, guestOpenQueuePanel);
      await new Promise((r) => setTimeout(r, 1200));
      const items = await runInGuest(guest, guestGetQueue);
      if (items && items.length) {
        return { ok: true, page: { title: 'Up next', subtitle: '', thumbnail: '', kind: 'queue', sections: [{ title: '', items }] } };
      }
    } catch { /* fall through to UpNext fetch below */ }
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
function parseLrc(lrc) {
  const out = [];
  const re = /\[(\d+):(\d{2})(?:\.(\d{1,3}))?\]/g;
  for (const rawLine of String(lrc || '').split('\n')) {
    const times = [];
    let m;
    re.lastIndex = 0;
    while ((m = re.exec(rawLine)) !== null) {
      const frac = m[3] ? Number(m[3].padEnd(3, '0')) / 1000 : 0;
      times.push((Number(m[1]) * 60) + Number(m[2]) + frac);
    }
    const text = rawLine.replace(re, '').trim();
    for (const t of times) out.push({ t, text });
  }
  out.sort((a, b) => a.t - b.t);
  return out;
}
ipcMain.handle('get-lyrics', (_e, videoId, title, artist, durationSec) => withYt(async (yt) => {
  return cached(`lyrics:${videoId}`, 600000, async () => {
    const shelf = await yt.music.getLyrics(String(videoId));
    const text = shelf ? searchTextOf(shelf.description) : '';
    const lines = text.split('\n').map((s) => s.trim()).filter(Boolean);
    let synced = null;
    try {
      const qs = new URLSearchParams();
      if (title) qs.set('track_name', String(title));
      if (artist) qs.set('artist_name', String(artist));
      if (durationSec) qs.set('duration', String(Math.round(Number(durationSec) || 0)));
      const r = await fetch(`https://lrclib.net/api/get?${qs}`, {
        headers: { 'User-Agent': 'LunarMusic/0.1 (unofficial desktop client)' }
      });
      if (r.ok) {
        const data = await r.json();
        if (data && data.syncedLyrics) {
          const parsed = parseLrc(data.syncedLyrics);
          if (parsed.length) synced = parsed;
        }
      }
    } catch { /* LRCLIB unavailable; plain lyrics only */ }
    return { lines, synced };
  });
}));
async function fetchLibraryPage() {
  const cookies = await session.fromPartition(PARTITION).cookies.get({ url: 'https://music.youtube.com' });
  if (!cookies.some((c) => c.name === 'SAPISID')) {
    return { ok: false, needsLogin: true, error: 'ログインが必要です' };
  }
  const ytAuth = await getAuthedInnertube();
  if (!ytAuth) return { ok: false, needsLogin: true, error: 'ログインが必要です' };
  const cachedLib = apiCache.get('library');
  if (cachedLib && Date.now() - cachedLib.at < 300000) return cachedLib.value;
  const lib = await ytAuth.music.getLibrary();
  if (process.env.AURA_DEBUG) {
    console.log('[lunar:library-raw] keys:', Object.keys(lib));
    console.log('[lunar:library-raw] sections:', (lib.sections || []).map((s) => ({
      type: s.type, title: searchTextOf(s.title || (s.header && s.header.title)),
      contents: (s.contents || []).slice(0, 4).map((c) => c.item_type || c.type)
    })));
    if (lib.items) console.log('[lunar:library-raw] items:', lib.items.length, lib.items.slice(0, 3).map((c) => c.item_type || c.type));
  }
  const result = { ok: true, page: { title: 'ライブラリ', subtitle: '', thumbnail: '', kind: 'library', sections: parseSections(lib.sections || lib.contents) } };
  apiCache.set('library', { at: Date.now(), value: result });
  return result;
}
ipcMain.handle('get-library', async () => {
  try {
    return await fetchLibraryPage();
  } catch (err) {
    return { ok: false, error: err.message };
  }
});
ipcMain.handle('search-custom', async (_e, query) => {
  const q = String(query || '').trim();
  if (!q) return { ok: false, error: 'empty query' };
  try {
    const yt = await getInnertube();
    const search = await yt.music.search(q);
    return { ok: true, results: parseMusicSearch(search).slice(0, 30) };
  } catch (err) {
    ytPromise = null;
    return { ok: false, error: err.message };
  }
});

ipcMain.handle('search', (_e, query) => {
  const q = String(query || '').trim();
  if (!q) return false;
  setMode('browse');
  guest.webContents.loadURL(`https://music.youtube.com/search?q=${encodeURIComponent(q)}`);
  return true;
});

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
  try {
    await new Promise((resolve, reject) => {
      const proc = spawn(ytDlpPath(), args, { windowsHide: true });
      let tail = '';
      const onData = (buf) => {
        const text = buf.toString();
        tail = (tail + text).slice(-4000);
        const m = text.match(/(\d+(?:\.\d+)?)%/);
        if (m && win) win.webContents.send('download-progress', Number(m[1]));
      };
      proc.stdout.on('data', onData);
      proc.stderr.on('data', onData);
      proc.on('error', reject);
      proc.on('close', (code) => code === 0 ? resolve() : reject(new Error(tail.trim().split('\n').pop() || `yt-dlp exited ${code}`)));
    });
    if (win) win.webContents.send('download-progress', 100);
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
ipcMain.on('win:minimize', () => win && win.minimize());
ipcMain.on('win:toggle-maximize', () => {
  if (!win) return;
  win.isMaximized() ? win.unmaximize() : win.maximize();
});
ipcMain.on('win:close', () => win && win.close());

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

app.whenReady().then(() => {
  if (process.platform !== 'darwin') Menu.setApplicationMenu(null);
  createWindow();
  applyMediaKeys();
});
app.on('will-quit', () => { try { globalShortcut.unregisterAll(); } catch { /* ignore */ } });
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
