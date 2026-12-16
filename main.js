const { app, BrowserWindow, WebContentsView, ipcMain, session, shell, Menu, screen, globalShortcut, Notification, dialog } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const http = require('node:http');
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
    if (win) {
      if (win.isMinimized()) win.restore();
      win.show();
      win.focus();
    }
  });
}

const PARTITION = 'persist:lunar-music';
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
  var findBtn = function (re) {
    var all = document.querySelectorAll('button');
    for (var i = 0; i < all.length; i++) {
      if (re.test(all[i].getAttribute('aria-label') || '')) return all[i];
    }
    return null;
  };
  var shBtn = document.querySelector('.shuffle-button') || findBtn(/シャッフル|shuffle/i);
  var rpBtn = document.querySelector('.repeat-button') || findBtn(/リピート|repeat/i);
  var shOn = false;
  if (shBtn) {
    if (shBtn.getAttribute('aria-pressed') === 'true' || (shBtn.classList && shBtn.classList.contains('active'))) {
      shOn = true;
    } else {
      var shp = shBtn.querySelector('path');
      var shd = shp ? (shp.getAttribute('d') || '') : '';
      if (shd.indexOf('10.001a2') !== -1) shOn = true;
    }
  }
  var likeBtn = document.querySelector('ytmusic-like-button-renderer button, .like-button');
  var artistLink = document.querySelector('ytmusic-player-bar .subtitle a[href*="/channel/"], ytmusic-player-controls .byline a[href*="/channel/"]');
  var albumLink = document.querySelector('ytmusic-player-bar .subtitle a[href*="/album/"], ytmusic-player-controls .byline a[href*="/album/"]');
  var idFrom = function (a, seg) {
    if (!a) return '';
    var m = a.href.match(new RegExp('/' + seg + '/([A-Za-z0-9_-]+)'));
    return m ? m[1] : '';
  };
  var artistId = idFrom(artistLink, 'channel');
  if (!artistId) {
    // Newer guest DOM has no /channel/ anchors in the byline; the
    // selected queue item's byline runs carry the official browseId.
    var qItem = document.querySelector('ytmusic-player-queue-item[selected]');
    var runs = qItem && qItem.data && qItem.data.longBylineText && qItem.data.longBylineText.runs;
    if (runs) {
      for (var ri = 0; ri < runs.length; ri++) {
        var be = runs[ri].navigationEndpoint && runs[ri].navigationEndpoint.browseEndpoint;
        if (be && be.browseId) { artistId = be.browseId; break; }
      }
    }
  }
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
    volume: window.__lunarGraph ? (window.__lunarVol != null ? window.__lunarVol : (v ? v.volume : 0)) : (v ? v.volume : 0),
    muted: window.__lunarGraph ? !!window.__lunarMuted : (v ? v.muted : false),
    playbackRate: v ? v.playbackRate : 1,
    shuffleActive: shOn,
    repeatLabel: rpBtn ? (rpBtn.getAttribute('aria-label') || '') : '',
    liked: likeBtn ? (likeBtn.getAttribute('aria-pressed') === 'true' || likeBtn.classList.contains('active')) : false,
    artistId: artistId,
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
    if (window.__lunarFadeTimer) { clearInterval(window.__lunarFadeTimer); window.__lunarFadeTimer = null; }
    if (window.__lunarGraph && fade > 0) {
      var g = window.__lunarGraph;
      var target = window.__lunarMuted ? 0 : (window.__lunarVol != null ? window.__lunarVol : 1);
      g.vol.gain.cancelScheduledValues(g.ac.currentTime);
      g.vol.gain.setValueAtTime(0, g.ac.currentTime);
      g.vol.gain.linearRampToValueAtTime(target, g.ac.currentTime + fade);
    } else if (fade > 0) {
      var targetV = window.__lunarVol != null ? window.__lunarVol : (v.volume || 1);
      v.volume = 0;
      var steps = 10;
      var i = 0;
      window.__lunarFadeTimer = setInterval(function () {
        i++;
        v.volume = Math.min(targetV, (targetV * i) / steps);
        if (i >= steps) { clearInterval(window.__lunarFadeTimer); window.__lunarFadeTimer = null; }
      }, Math.max(30, (fade * 1000) / steps));
    }
  };
  var p = v.play();
  if (p && p.then) p.then(afterPlay).catch(function () {});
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
function guestGetQueue() {
  // Each queue item element carries its playlistPanelVideoRenderer data in
  // `data` (videoId/title/byline/thumbnail), available even while the guest
  // queue panel is closed. (The <img> is a lazy placeholder until the panel
  // opens, so ids must not be scraped from img.src.)
  var textOf = function (t) {
    return t && t.runs ? t.runs.map(function (r) { return r.text || ''; }).join('') : '';
  };
  var items = [...document.querySelectorAll('ytmusic-player-queue-item')];
  return items.slice(0, 50).map(function (e) {
    var lines = (e.textContent || '').split('\n').map(function (s) { return s.trim(); }).filter(Boolean);
    var d = e.data || null;
    if (d && d.videoId) {
      var thumbs = (d.thumbnail && d.thumbnail.thumbnails) || [];
      return {
        kind: 'song',
        id: d.videoId,
        title: textOf(d.title) || lines[0] || '',
        subtitle: textOf(d.longBylineText) || textOf(d.shortBylineText) || lines[1] || '',
        duration: textOf(d.lengthText) || (lines.length > 1 ? lines[lines.length - 1] : ''),
        thumbnail: thumbs.length ? thumbs[thumbs.length - 1].url || '' : '',
        playlistId: ''
      };
    }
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
function guestInstallStatsGuard() {
  if (window.__lunarStatsGuard) return true;
  window.__lunarStatsGuard = true;
  // Default-deny: block unless recording was explicitly enabled for this
  // document (main re-enables via guestSetRecordHistory after load; our own
  // explicit ping in the main process covers registration meanwhile).
  var blocked = function (u) {
    return window.__lunarRecordHistory !== true && String(u || '').indexOf('/api/stats/') !== -1;
  };
  var of = window.fetch;
  if (of) {
    window.fetch = function (input, init) {
      var u = typeof input === 'string' ? input : (input && input.url) || '';
      if (blocked(u)) return Promise.resolve(new Response('', { status: 200 }));
      return of.apply(this, arguments);
    };
  }
  var oa = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (m, u) {
    this.__lunarStatsBlocked = blocked(u);
    return oa.apply(this, arguments);
  };
  var os = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.send = function () {
    if (this.__lunarStatsBlocked) return;
    return os.apply(this, arguments);
  };
  if (navigator.sendBeacon) {
    var ob = navigator.sendBeacon.bind(navigator);
    navigator.sendBeacon = function (u, d) {
      if (blocked(u)) return true;
      return ob(u, d);
    };
  }
  var imgDesc = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src');
  if (imgDesc && imgDesc.set && imgDesc.get) {
    Object.defineProperty(HTMLImageElement.prototype, 'src', {
      configurable: true,
      enumerable: imgDesc.enumerable,
      get: imgDesc.get,
      set: function (v) {
        if (blocked(v)) return;
        return imgDesc.set.call(this, v);
      }
    });
  }
  return true;
}
function guestSetRecordHistory(on) {
  window.__lunarRecordHistory = !!on;
  return true;
}
function guestInstallVisualizer() {
  if (window.__lunarVizLoop) return true;
  window.__lunarVizLoop = true;
  // cava EQ shape: pow(freq, 0.85) / binCount, normalized by its
  // geometric mean. Computed once; the tick uses linear magnitudes.
  var n0 = 48;
  var maxBin0 = 256; // matches an.fftSize = 512 (frequencyBinCount = 256)
  var bandRanges = [];
  var eqNorm = [];
  (function () {
    var logs = 0;
    var tmp = [];
    for (var i = 0; i < n0; i++) {
      var lo = Math.max(1, Math.floor(Math.pow(maxBin0, i / n0)));
      var hi = Math.max(lo + 1, Math.floor(Math.pow(maxBin0, (i + 1) / n0)));
      bandRanges.push([lo, hi]);
      var freq = 50 * Math.pow(200, (i + 1) / n0);
      var eq = Math.pow(freq, 0.85) / Math.max(1, hi - lo);
      tmp.push(eq);
      logs += Math.log(eq);
    }
    var geo = Math.exp(logs / n0);
    for (var j = 0; j < n0; j++) eqNorm.push(tmp[j] / geo);
  })();
  var freqBuf = null;
  var tick = function () {
    requestAnimationFrame(tick);
    if (!window.__lunarVizOn) return;
    var g = window.__lunarGraph;
    if (!g || !g.an) { window.__lunarViz = null; return; }
    // cava core, WebAudio edition: sum LINEAR magnitudes per log band
    // (dB-domain averaging compressed everything toward the ceiling,
    // which is why bars sat pegged near the top), shaped by the EQ
    // curve above. Autosens/smoothing live in the renderer.
    if (g.an.smoothingTimeConstant !== undefined) g.an.smoothingTimeConstant = 0.55;
    if (!freqBuf || freqBuf.length !== g.an.frequencyBinCount) freqBuf = new Float32Array(g.an.frequencyBinCount);
    g.an.getFloatFrequencyData(freqBuf);
    var bands = [];
    for (var i = 0; i < n0; i++) {
      var lo = bandRanges[i][0];
      var hi = Math.min(bandRanges[i][1], freqBuf.length);
      var sum = 0;
      for (var j = lo; j < hi; j++) { sum += Math.pow(10, freqBuf[j] / 20); }
      var v = sum * eqNorm[i];
      bands.push(Math.round(Math.min(3, v) * 10000) / 10000);
    }
    window.__lunarViz = { bands: bands, bass: bands[0] || 0 };
  };
  requestAnimationFrame(tick);
  return true;
}
function guestSetVisualizer(on) {
  window.__lunarVizOn = !!on;
  return true;
}
function guestGetVizLevels() {
  return window.__lunarViz || null;
}
function guestFadeOut(seconds) {
  var v = document.querySelector('video');
  if (!v) return false;
  var secs = Math.max(0.2, Number(seconds) || 1);
  var steps = 20;
  var stepMs = Math.max(40, (secs * 1000) / steps);
  var startVol = v.volume;
  if (window.__lunarFadeTimer) clearInterval(window.__lunarFadeTimer);
  var i = 0;
  window.__lunarFadeTimer = setInterval(function () {
    i++;
    var t = Math.max(0, 1 - i / steps);
    try {
      if (window.__lunarGraph) {
        var target = window.__lunarMuted ? 0 : (window.__lunarVol != null ? window.__lunarVol : 1);
        window.__lunarGraph.vol.gain.setTargetAtTime(target * t, window.__lunarGraph.ac.currentTime, 0.05);
      } else {
        v.volume = startVol * t;
      }
    } catch (e) { /* ignore */ }
    if (i >= steps) { clearInterval(window.__lunarFadeTimer); window.__lunarFadeTimer = null; }
  }, stepMs);
  return true;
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
function guestSetABLoop(range) {
  window.__lunarAB = range || null;
  if (range && !window.__lunarABTimer) {
    window.__lunarABTimer = setInterval(function () {
      var ab = window.__lunarAB;
      if (!ab) return;
      var v = document.querySelector('video');
      if (!v || v.paused || v.ended) return;
      if (v.currentTime >= ab.b) { try { v.currentTime = ab.a; } catch (e) {} }
    }, 120);
  }
  if (!range && window.__lunarABTimer) { clearInterval(window.__lunarABTimer); window.__lunarABTimer = null; }
  return true;
}
function guestInstallTrustedWorkletShim() {
  try {
    if (window.trustedTypes && typeof window.trustedTypes.createPolicy === 'function' && window.AudioWorklet && AudioWorklet.prototype && !AudioWorklet.prototype.__lunarPatched) {
      var origAddModule = AudioWorklet.prototype.addModule;
      var policy = null;
      try { policy = window.trustedTypes.createPolicy('lunar-stretch', { createScriptURL: function (u) { return u; } }); } catch (e) { policy = null; }
      AudioWorklet.prototype.addModule = function (url, options) {
        var nextUrl = url;
        if (typeof url === 'string' && policy) {
          try { nextUrl = policy.createScriptURL(url); } catch (e) {}
        }
        return origAddModule.call(this, nextUrl, options);
      };
      AudioWorklet.prototype.__lunarPatched = true;
    }
  } catch (e) {}
  return true;
}
function guestSetRate(opts) {
  var v = document.querySelector('video');
  if (!v) return true;
  try { v.preservesPitch = !!(opts && opts.preservePitch); } catch (e) {}
  try { v.playbackRate = opts && opts.rate ? opts.rate : 1; } catch (e) {}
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
function guestSetMuted(on) {
  var v = document.querySelector('video');
  if (!v) return true;
  if (window.__lunarGraph) {
    window.__lunarMuted = !!on;
    var target = window.__lunarMuted ? 0 : (window.__lunarVol != null ? window.__lunarVol : v.volume);
    window.__lunarGraph.vol.gain.setTargetAtTime(target, window.__lunarGraph.ac.currentTime, 0.02);
  } else {
    v.muted = !!on;
  }
  return true;
}
async function guestApplyAudio(st) {
  window.__lunarSettings = st;
  var v = document.querySelector('video');
  if (!v) return false;
  if (!st.eqEnabled && !st.skipSilence && st.visualizer !== true && !Number(st.pitchSemitones) && !st.outputDeviceId && !window.__lunarGraph) return true;
  if (!window.__lunarGraph && !st.eqEnabled && !st.skipSilence && st.visualizer !== true && !Number(st.pitchSemitones) && st.outputDeviceId) {
    if (window.__lunarSinkId !== st.outputDeviceId) {
      window.__lunarSinkId = st.outputDeviceId;
      try { if (v.setSinkId) v.setSinkId(st.outputDeviceId).catch(function () {}); } catch (e) {}
    }
    return true;
  }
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
      var bypass = ac.createGain();
      var shiftGain = ac.createGain();
      shiftGain.gain.value = 0;
      src.connect(bypass);
      bypass.connect(pre);
      var node = pre;
      bands.forEach(function (b) { node.connect(b); node = b; });
      node.connect(comp);
      comp.connect(vol);
      vol.connect(ac.destination);
      comp.connect(an);
      window.__lunarGraph = {
        ac: ac, src: src, pre: pre, vol: vol, comp: comp, bands: bands, an: an,
        bypass: bypass, shiftGain: shiftGain, shifter: null, _video: v,
        _pitchWired: false, _shifterPromise: null, _pitchStopTimer: null
      };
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
      window.__lunarMuted = !!v.muted;
      window.__lunarVol = v.volume;
      vol.gain.value = window.__lunarMuted ? 0 : window.__lunarVol;
      v.volume = 1;
      v.muted = false;
    } catch (e) { return false; }
  }
  var g = window.__lunarGraph;
  if (g.ac.state === 'suspended') { g.ac.resume().catch(function () {}); }
  var pitchSemis = Math.max(-12, Math.min(12, Math.round(Number(st.pitchSemitones) || 0)));
  if (pitchSemis !== 0) {
    if (g._pitchStopTimer) { clearTimeout(g._pitchStopTimer); g._pitchStopTimer = null; }
    if (!g.shifter) {
      if (!g._shifterPromise && typeof window.SignalsmithStretch === 'function') {
        g._shifterPromise = window.SignalsmithStretch(g.ac, {
          numberOfInputs: 1,
          numberOfOutputs: 1,
          outputChannelCount: [2]
        }).then(function (node) {
          if (!g._pitchWired) {
            g.src.connect(node);
            node.connect(g.shiftGain);
            g.shiftGain.connect(g.pre);
            g._pitchWired = true;
          }
          g.shifter = node;
          return node;
        }).catch(function (err) {
          console.warn('[lunar] pitch shifter init failed:', err && err.message ? err.message : err);
          g._shifterPromise = null;
          return null;
        });
      }
      if (g._shifterPromise) {
        try { await g._shifterPromise; } catch (e) {}
      }
    }
    var useShift = pitchSemis !== 0 && !!g.shifter;
    if (useShift) {
      try {
        await g.shifter.schedule({
          active: true,
          semitones: pitchSemis,
          tonalityHz: 8000,
          formantCompensation: !!st.pitchPreserveFormant,
          formantSemitones: 0,
          formantBaseHz: 0
        });
      } catch (e) {}
    }
    var nowShift = g.ac.currentTime;
    if (g.bypass) g.bypass.gain.setTargetAtTime(useShift ? 0 : 1, nowShift, 0.03);
    if (g.shiftGain) g.shiftGain.gain.setTargetAtTime(useShift ? 1 : 0, nowShift, 0.03);
  } else {
    var nowBypass = g.ac.currentTime;
    if (g.bypass) g.bypass.gain.setTargetAtTime(1, nowBypass, 0.03);
    if (g.shiftGain) g.shiftGain.gain.setTargetAtTime(0, nowBypass, 0.03);
    if (g.shifter && !g._pitchStopTimer) {
      g._pitchStopTimer = setTimeout(function () {
        g._pitchStopTimer = null;
        try {
          if (window.__lunarGraph && window.__lunarGraph.shifter) {
            var curSemis = Math.round(Number((window.__lunarSettings || {}).pitchSemitones) || 0);
            if (curSemis === 0) window.__lunarGraph.shifter.schedule({ active: false }).catch(function () {});
          }
        } catch (e) {}
      }, 180);
    }
  }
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
  if (window.__lunarFadeTimer) { clearInterval(window.__lunarFadeTimer); window.__lunarFadeTimer = null; }
  var clamped = Math.max(0, Math.min(1, vol));
  window.__lunarVol = clamped;
  window.__lunarMuted = false;
  if (window.__lunarGraph) {
    var g = window.__lunarGraph;
    g.vol.gain.cancelScheduledValues(g.ac.currentTime);
    g.vol.gain.setTargetAtTime(clamped, g.ac.currentTime, 0.02);
    v.muted = false;
  } else {
    v.volume = clamped;
    v.muted = false;
  }
  return true;
}
function guestClick(kind) {
  var selMap = {
    next: '.next-button.ytmusic-player-bar, ytmusic-player-bar .next-button, [aria-label="Next"], [aria-label="次へ"], [title="次へ"]',
    prev: '.previous-button.ytmusic-player-bar, ytmusic-player-bar .previous-button, [aria-label="Previous"], [aria-label="前へ"], [title="前へ"]',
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
  if (!guest || !guest.webContents || guest.webContents.isDestroyed()) return Promise.resolve(null);
  const code = arg === undefined
    ? `(${fn.toString()})()`
    : `(${fn.toString()})(${JSON.stringify(arg)})`;
  return guest.webContents.executeJavaScript(code, true).catch(() => null);
}
let signalsmithBundleCache = null;
function loadSignalsmithBundle() {
  if (signalsmithBundleCache !== null) return signalsmithBundleCache;
  const bundlePath = path.join(__dirname, 'node_modules/signalsmith-stretch/SignalsmithStretch.js');
  signalsmithBundleCache = fs.readFileSync(bundlePath, 'utf8');
  return signalsmithBundleCache;
}
async function ensureGuestPitchShifter(guestWin) {
  if (!guestWin || !guestWin.webContents || guestWin.webContents.isDestroyed()) return false;
  try {
    const already = await guestWin.webContents.executeJavaScript('typeof window.SignalsmithStretch === "function"', true).catch(() => false);
    if (already) return true;
    await runInGuest(guestWin, guestInstallTrustedWorkletShim);
    const src = loadSignalsmithBundle();
    // Pre-create moduleUrl from the raw bundle source so SignalsmithStretch skips
    // template-stringifying functions via Function.prototype.toString, which can
    // recurse infinitely if an injected adblocker scriptlet proxies toString.
    await guestWin.webContents.executeJavaScript(`${src}
window.SignalsmithStretch = SignalsmithStretch;
if (!window.SignalsmithStretch.moduleUrl) {
  window.SignalsmithStretch.moduleUrl = URL.createObjectURL(new Blob([${JSON.stringify(src)}], { type: 'text/javascript' }));
}
true;`, true);
    return true;
  } catch (err) {
    console.warn('[lunar] failed to inject SignalsmithStretch:', err && err.message ? err.message : err);
    return false;
  }
}
function safeSend(channel, ...args) {
  if (win && !win.isDestroyed() && win.webContents && !win.webContents.isDestroyed()) {
    win.webContents.send(channel, ...args);
  }
}

/* ------------------------------------------------------------------ */

let win = null;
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
  if (mode === 'browse' && guest && !guest.webContents.isDestroyed()) {
    const u = guest.webContents.getURL();
    if (!u || u === 'about:blank') guest.webContents.loadURL(MUSIC_HOME).catch(() => {});
  }
  relayout();
  safeSend('mode-changed', mode);
}

let adblockHeadersHandler = null;
function patchMusicCspHeaders(details, responseHeaders) {
  if (details.resourceType !== 'mainFrame') return null;
  if (!/^https:\/\/music\.youtube\.com(\/|$)/.test(details.url || '')) return null;
  const srcHeaders = responseHeaders || details.responseHeaders;
  if (!srcHeaders) return null;
  const cloned = { ...srcHeaders };
  let modified = false;
  for (const [name, values] of Object.entries(cloned)) {
    if (name.toLowerCase() !== 'content-security-policy' || !Array.isArray(values)) continue;
    cloned[name] = values.map((policy) => {
      if (!/\bscript-src\b/.test(policy)) return policy;
      modified = true;
      return policy.replace(/\bscript-src\b([^;]*)/g, (_m, body) => {
        let next = body;
        if (!/\bblob:/.test(next)) next += ' blob:';
        if (!/'wasm-unsafe-eval'/.test(next) && !/'unsafe-eval'/.test(next)) next += " 'wasm-unsafe-eval'";
        return `script-src${next}`;
      });
    });
  }
  return modified ? cloned : null;
}
function installSessionHeadersHandler(sess) {
  sess.webRequest.onHeadersReceived({ urls: ['<all_urls>'] }, (details, callback) => {
    const finish = (res) => {
      const baseHeaders = (res && res.responseHeaders) || details.responseHeaders;
      const patched = patchMusicCspHeaders(details, baseHeaders);
      if (patched) callback({ ...(res || {}), responseHeaders: patched });
      else callback(res || {});
    };
    if (adblockHeadersHandler) adblockHeadersHandler(details, finish);
    else finish({});
  });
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
    adblockHeadersHandler = (details, cb) => blocker.onHeadersReceived(details, cb);
    installSessionHeadersHandler(sess);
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
          if (prevPolledVideoId && state.videoId && state.videoId !== prevPolledVideoId
              && !pendingPlayVideoId && !state.isAd && queueIndex >= 0) {
            const expected = queueList[queueIndex + 1];
            if (expected && expected.id === state.videoId) {
              queueIndex++;
            } else if (expected) {
              queueIndex++;
              const item = queueList[queueIndex];
              console.log('[lunar] seeded queue overrides guest auto-advance:', item.id);
              // The guest briefly starts its own next track: pause it
              // and don't let its state reach the UI/history/notifications.
              suppressSend = true;
              runInGuest(guest, guestPause).catch(() => {});
              requestPlayVideo(item.id, item.playlistId || '', item).catch(() => {});
            } else {
              resetQueueSeed();
            }
          }
          if (!suppressSend) {
            lastState = state;
            prevPolledVideoId = state.videoId || prevPolledVideoId;
          }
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
          if ((st.eqEnabled || st.skipSilence) && Date.now() - lastAudioApplyAt > 2500) {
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

  let cachesWarmed = false;
  const sess = session.fromPartition(PARTITION);
  installSessionHeadersHandler(sess);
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
      runInGuest(guest, guestInstallVisualizer);
      runInGuest(guest, guestSetVisualizer, st.visualizer !== false);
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
  // In mpv mode the guest page is not needed for playback; skip the
  // heavy initial load (it lazy-loads when Browse mode is opened).
  if (loadSettings().playbackEngine !== 'mpv') {
    guest.webContents.loadURL(MUSIC_HOME).catch(() => {});
  } else if (!playbackRestored) {
    playbackRestored = true;
    restorePlaybackState().catch((err) => console.log('[lunar] playback restore failed:', err.message));
  }
  relayout();
  startPolling();
}

/* ------------------------------- IPC ------------------------------- */

async function pushStateNow() {
  if (!guestReady() || loadSettings().playbackEngine === 'mpv') return;
  const state = await runInGuest(guest, guestGetState).catch(() => null);
  if (state) {
    lastState = state;
    safeSend('player-state', state);
  }
}
async function playerToggle() {
  if (useMpv()) { mpvSend(['cycle', 'pause']); return true; }
  const r = await runInGuest(guest, guestToggle);
  await pushStateNow();
  return r;
}
async function playerNext() {
  const nextItem = queueAdvanceItem();
  if (nextItem) {
    await requestPlayVideo(nextItem.id, nextItem.playlistId || '', nextItem);
    return { custom: true, item: nextItem };
  }
  if (useMpv()) {
    const r = await mpvAdvance(1);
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
  if (queueIndex > 0) {
    queueIndex--;
    const item = queueList[queueIndex];
    await requestPlayVideo(item.id, item.playlistId || '', item, { fromPrev: true });
    return { custom: true, item };
  }
  if (useMpv()) {
    const r = await mpvAdvance(-1);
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
/* Effective queue model: a full ordered list (played prefix + current +
   remainder) seeded from the guest queue, with queueIndex pointing at the
   current track. "Play next"/enqueue insert into this list so the playback
   position within the generated queue stays visible and preserved, and
   advances (manual or auto) walk the list by moving the index. */
let queueList = [];
let queueIndex = -1;
function queueStateNow() { return { items: [...queueList], index: queueIndex }; }
function resetQueueSeed() { queueList = []; queueIndex = -1; }
function normQueueItem(it) {
  return {
    kind: it.kind || 'song', id: it.id, title: it.title || '',
    subtitle: it.subtitle || '', thumbnail: it.thumbnail || '', playlistId: it.playlistId || ''
  };
}
let seedQueuePromise = Promise.resolve();
function seedQueueFromGuest() {
  seedQueuePromise = seedQueuePromise.catch(() => {}).then(async () => {
    const curId = lastState && lastState.videoId;
    if (queueIndex >= 0 && queueList[queueIndex] && curId && queueList[queueIndex].id === curId) return;
    const items = await fetchGuestQueueItems(curId).catch(() => null);
    queueList = [];
    queueIndex = -1;
    if (!items || !items.length) {
      if (curId) {
        queueList = [{
          kind: 'song', id: curId, title: (lastState && lastState.title) || '',
          subtitle: (lastState && lastState.artist) || '', thumbnail: (lastState && lastState.artwork) || '', playlistId: ''
        }];
        queueIndex = 0;
      }
      return;
    }
    const norm = items.map(normQueueItem);
    let idx = curId ? norm.findIndex((i) => i.id === curId) : -1;
    if (idx < 0 && curId) {
      norm.unshift({
        kind: 'song', id: curId, title: lastState.title || '',
        subtitle: lastState.artist || '', thumbnail: lastState.artwork || '', playlistId: ''
      });
      idx = 0;
    }
    queueList = norm;
    queueIndex = idx;
  });
  return seedQueuePromise;
}
function queueAdvanceItem() {
  if (queueIndex + 1 >= queueList.length) return null;
  queueIndex++;
  return queueList[queueIndex];
}
function queueRemoveExistingAfterCurrent(id) {
  for (let i = queueList.length - 1; i > queueIndex; i--) {
    if (queueList[i].id === id) queueList.splice(i, 1);
  }
}
async function queuePlayNext(item) {
  await seedQueueFromGuest();
  queueRemoveExistingAfterCurrent(item.id);
  queueList.splice(queueIndex + 1, 0, normQueueItem(item));
  return queueStateNow();
}
async function queueEnqueue(item) {
  await seedQueueFromGuest();
  queueRemoveExistingAfterCurrent(item.id);
  queueList.push(normQueueItem(item));
  return queueStateNow();
}
ipcMain.handle('queue:get', () => queueStateNow());
ipcMain.handle('queue:set', (_e, state) => {
  if (Array.isArray(state)) {
    queueList = state.filter((i) => i && i.id).map(normQueueItem);
    queueIndex = lastState && lastState.videoId ? queueList.findIndex((i) => i.id === lastState.videoId) : -1;
  } else if (state && Array.isArray(state.items)) {
    queueList = state.items.filter((i) => i && i.id).map(normQueueItem);
    queueIndex = queueList.length ? Math.max(-1, Math.min(queueList.length - 1, Number(state.index) || 0)) : -1;
  } else {
    resetQueueSeed();
  }
  return queueStateNow();
});
ipcMain.handle('queue:enqueue', async (_e, item) => {
  if (item && item.id) await queueEnqueue(item);
  return queueStateNow();
});
ipcMain.handle('queue:play-next', async (_e, item) => {
  if (item && item.id) await queuePlayNext(item);
  return queueStateNow();
});
ipcMain.handle('queue:remove-video', async (_e, videoId) => {
  await seedQueueFromGuest();
  const id = String(videoId || '');
  queueList = queueList.filter((i, ix) => !(ix > queueIndex && i.id === id));
  return queueStateNow();
});
ipcMain.handle('queue:move-front', async (_e, videoId) => {
  await seedQueueFromGuest();
  const id = String(videoId || '');
  const idx = queueList.findIndex((i, ix) => ix > queueIndex && i.id === id);
  if (idx > queueIndex + 1) {
    const [it] = queueList.splice(idx, 1);
    queueList.splice(queueIndex + 1, 0, it);
  }
  return queueStateNow();
});
ipcMain.handle('queue:clear', () => { resetQueueSeed(); return queueStateNow(); });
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
async function playerPlay() {
  if (useMpv()) { mpvSend(['set_property', 'pause', false]); return true; }
  if (!guestReady()) return false;
  const r = await runInGuest(guest, guestPlay);
  await pushStateNow();
  return r;
}
async function playerPause() {
  if (useMpv()) { mpvSend(['set_property', 'pause', true]); return true; }
  if (!guestReady()) return false;
  const r = await runInGuest(guest, guestPause);
  await pushStateNow();
  return r;
}
async function playerSeek(sec) {
  const s = Number(sec) || 0;
  if (useMpv()) { mpvSend(['seek', s, 'absolute']); return true; }
  if (!guestReady()) return false;
  return runInGuest(guest, guestSeek, s);
}
async function playerSetVolume01(vol) {
  const v = Math.max(0, Math.min(1, Number(vol) || 0));
  saveSettings({ volume: v });
  lastVolumeApplyAt = Date.now();
  if (useMpv()) { mpvSend(['set_property', 'volume', Math.round(v * 100)]); return true; }
  if (!guestReady()) return false;
  return runInGuest(guest, guestSetVolume, v);
}
async function playerMuteToggle() {
  if (useMpv()) { mpvSend(['cycle', 'mute']); return true; }
  if (!guestReady()) return false;
  return runInGuest(guest, guestMute);
}
async function playerShuffleToggle() {
  if (useMpv()) { mpvShuffle = !mpvShuffle; return mpvShuffle; }
  if (!guestReady()) return false;
  return runInGuest(guest, guestClick, 'shuffle');
}
async function playerRepeatClick() {
  if (useMpv()) {
    mpvRepeat = mpvRepeat === 'off' ? 'all' : mpvRepeat === 'all' ? 'one' : 'off';
    return mpvRepeat;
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
    mpvSend(['set_property', 'pitch', Math.pow(2, semis / 12)]);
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
  if (!guestReady()) return false;
  return runInGuest(guest, guestSetABLoop, valid ? { a: Number(range.a), b: Number(range.b) } : null);
}
async function playerLikeToggle() {
  if (useMpv()) {
    try {
      const auth = await getAuthedInnertube();
      if (!auth || !mpvMeta) return false;
      if (mpvMeta.liked) { await auth.interact.removeRating(mpvMeta.id); mpvMeta.liked = false; }
      else { await auth.interact.like(mpvMeta.id); mpvMeta.liked = true; }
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
  if (loadSettings().playbackEngine === 'mpv') {
    await runInGuest(guest, guestPause).catch(() => null);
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
  let ci = queueIndex >= 0 ? queueList.findIndex((i, ix) => ix >= queueIndex && i.id === id) : -1;
  if (ci < 0) ci = queueList.findIndex((i) => i.id === id);
  if (ci >= 0) queueIndex = ci;
  else resetQueueSeed();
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
  if (!sapisid) { authYtPromise = null; authKey = ''; return null; }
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
function pruneApiCache(now = Date.now()) {
  for (const [k, v] of apiCache) {
    if (!v.promise && v.ttl && now - v.at >= v.ttl) apiCache.delete(k);
  }
  while (apiCache.size > 200) {
    const oldest = apiCache.keys().next().value;
    if (oldest === undefined) break;
    apiCache.delete(oldest);
  }
}
async function cached(key, ttlMs, factory) {
  const now = Date.now();
  const hit = apiCache.get(key);
  if (hit && now - hit.at < ttlMs) {
    if (hit.promise) return hit.promise;
    if (hit.value !== undefined) return hit.value;
  }
  pruneApiCache(now);
  const promise = (async () => factory())();
  apiCache.set(key, { at: now, ttl: ttlMs, promise });
  try {
    const value = await promise;
    apiCache.set(key, { at: Date.now(), ttl: ttlMs, value });
    pruneApiCache();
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
  showRecentPlays: true, downloadDir: '', playbackRate: 1, pitchSemitones: 0, pitchPreserveFormant: false, mediaKeys: false, lyricsFontSize: 15,
  apiEnabled: false, apiPort: 26538, auddToken: '', theme: 'dark', resumePlayback: true, playbackState: null, reduceMotion: false,
  discordPresence: false, discordClientId: '', visualizer: true, vizIntensity: 0.8, vizBarWidth: 0.66, vizBarHeight: 0.26, vizBarCount: 64, vizSensitivity: 1.15, vizResponse: 65, vizContrast: 1.15, vizCeiling: 1.0, vizColorMode: 'accent', vizCustomColor: '#c05f8e', vizStyle: 'bars', vizPreset: 'standard', showUnofficialNote: true, showAmbientClock: true, showMoonPhase: false, sidebarPlaylistsCollapsed: false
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
  try {
    const file = settingsFile();
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(next));
    fs.renameSync(tmp, file);
  } catch { /* ignore */ }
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
let mpvStartPromise = null;
let radioSeq = 0;
function mpvEvent(msg) {
  if (msg.event === 'property-change') {
    if (msg.name === 'time-pos') mpvState.currentTime = msg.data || 0;
    else if (msg.name === 'duration') mpvState.duration = msg.data || 0;
    else if (msg.name === 'pause') mpvState.paused = !!msg.data;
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
    args.push(`--input-ipc-server=${sock}`, '--really-quiet');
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
    mpvSend(['set_property', 'pitch', Math.pow(2, Math.round(Number(st.pitchSemitones) || 0) / 12)]);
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
  const pl = item.playlistId && /^[A-Za-z0-9_-]{2,80}$/.test(String(item.playlistId)) ? `&list=${item.playlistId}` : '';
  const url = `https://music.youtube.com/watch?v=${item.id}${pl}`;
  mpvSend(['loadfile', `ytdl://${url}`, 'replace']);
  loadRadioQueue(item.id);
}
async function mpvAdvance(dir) {
  if (dir > 0) {
    const seededNext = queueAdvanceItem();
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
      queueList: queueIndex >= 0 ? [...queueList] : [],
      queueIndex,
      savedAt: now
    }
  });
}
async function restorePlaybackState() {
  const st = loadSettings();
  const ps = st.playbackState;
  if (st.resumePlayback === false || !ps || !ps.videoId) return;
  if (Array.isArray(ps.queueList) && ps.queueList.length) {
    queueList = ps.queueList;
    queueIndex = Math.max(0, Math.min(queueList.length - 1, Number(ps.queueIndex) || 0));
  }
  const list = ps.playlistId && /^[A-Za-z0-9_-]+$/.test(String(ps.playlistId)) ? `&list=${ps.playlistId}` : '';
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
let historyInfo = null;
let historyInfoId = '';
let historyPingAt = 0;
let historyFinalSent = false;
let lastAudioApplyAt = 0;
let lastVolumeApplyAt = 0;
let historyRegisteringId = '';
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
  historyFinalSent = false;
  if (state.videoId !== lastHistoryId && state.videoId !== historyRegisteringId) {
    const id = state.videoId;
    historyRegisteringId = id;
    historyInfo = null;
    historyInfoId = '';
    (async () => {
      const auth = await getAuthedInnertube().catch(() => null);
      if (!auth) return;
      const info = await auth.music.getInfo(id);
      if (historyRegisteringId !== id) return;
      if (loadSettings().recordYtmHistory === false) return;
      historyInfo = info;
      historyInfoId = id;
      historyPingAt = Date.now();
      await info.addToWatchHistory();
      lastHistoryId = id;
      console.log('[lunar] history registered (YTM):', id);
      apiCache.delete('history-account');
      apiCache.delete('home');
    })().catch((err) => console.log('[lunar] history ping failed:', err.message))
      .finally(() => { if (historyRegisteringId === id) historyRegisteringId = ''; });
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
function thumbUrlOfLast(node) {
  if (!node) return '';
  const t = node.thumbnail;
  if (!t) return '';
  if (Array.isArray(t)) return (t[t.length - 1] && t[t.length - 1].url) || '';
  if (Array.isArray(t.contents)) return (t.contents[t.contents.length - 1] && t.contents[t.contents.length - 1].url) || '';
  return t.url || '';
}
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
function parseRawTwoRowItems(data) {
  const out = [];
  const seen = new Set();
  const walk = (node) => {
    if (!node || typeof node !== 'object') return;
    const r = node.musicTwoRowItemRenderer;
    if (r) {
      const nav = r.navigationEndpoint
        || (r.title && r.title.runs && r.title.runs[0] && r.title.runs[0].navigationEndpoint)
        || {};
      const plId = (nav.watchPlaylistEndpoint && nav.watchPlaylistEndpoint.playlistId) || '';
      const browseId = (nav.browseEndpoint && nav.browseEndpoint.browseId) || '';
      const videoId = (nav.watchEndpoint && nav.watchEndpoint.videoId) || '';
      let kind = 'playlist';
      let id = plId || browseId;
      if (videoId) { kind = 'song'; id = videoId; }
      else if (browseId.startsWith('MPRE')) { kind = 'album'; id = browseId; }
      else if (browseId.startsWith('UC')) { kind = 'artist'; id = browseId; }
      const title = searchTextOf(r.title);
      const thumbs = (((r.thumbnailRenderer || {}).musicThumbnailRenderer || {}).thumbnail || {}).thumbnails || [];
      const thumbnail = thumbs.length ? thumbs[thumbs.length - 1].url || '' : '';
      if (id && title && !seen.has(`${kind}:${id}`)) {
        seen.add(`${kind}:${id}`);
        out.push({ kind, id, title, subtitle: searchTextOf(r.subtitle), duration: '', thumbnail, playlistId: plId || '' });
      }
      return;
    }
    for (const v of Object.values(node)) walk(v);
  };
  walk(data);
  return out;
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
function promoteExactMatch(q, data) {
  if (!data || !data.groups) return;
  const norm = (s) => String(s || '').toLowerCase().replace(/\s+/g, '');
  const tokens = String(q || '').split(/\s+/).filter(Boolean);
  if (!tokens.length) return;
  // Interpretations: whole query as title, or "<artist> <title...>" split.
  // The artist segment must match an item's artist segment exactly, so
  // generic multi-word queries are not accidentally promoted.
  const interps = [{ tp: norm(q), ap: '' }];
  if (tokens.length >= 2) interps.push({ tp: norm(tokens.slice(1).join(' ')), ap: norm(tokens[0]) });
  const score = (it) => {
    const t = norm(it && it.title);
    let bestScore = 0;
    for (const interp of interps) {
      if (!interp.tp) continue;
      let s = 0;
      if (t === interp.tp) s += 3;
      else if (t.startsWith(interp.tp)) s += 2;
      else if (t.includes(interp.tp)) s += 1;
      if (interp.ap) {
        const segs = String((it && (it.artistName || it.subtitle)) || '').split('•').map(norm);
        if (segs.includes(interp.ap)) s += 1;
      }
      if (s > bestScore) bestScore = s;
    }
    return bestScore;
  };
  let best = null;
  for (const g of ['songs', 'videos']) {
    for (const it of data.groups[g] || []) {
      const s = score(it);
      if (s >= 3 && (!best || s > best.s)) best = { it, g, s };
    }
  }
  if (!best) return;
  const topScore = data.top ? score(data.top) : -1;
  const group = data.groups[best.g];
  const rest = group.filter((x) => x.id !== best.it.id);
  if (data.top && best.s <= topScore) {
    data.groups[best.g] = [best.it, ...rest];
    return;
  }
  const oldTop = data.top;
  data.groups[best.g] = rest;
  data.top = best.it;
  if (oldTop && oldTop.id !== best.it.id) {
    const kindToGroup = { song: 'songs', video: 'videos', album: 'albums', artist: 'artists', playlist: 'playlists' };
    const g = kindToGroup[oldTop.kind];
    if (g && Array.isArray(data.groups[g]) && !data.groups[g].some((x) => x.id === oldTop.id)) {
      data.groups[g].unshift(oldTop);
    }
  }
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
  if (!header) return { title: '', subtitle: '', thumbnail: '', description: '' };
  const artists = (header.artists || []).map((a) => a.name).filter((n) => n && n !== 'null').join(', ');
  let description = '';
  if (header.description) {
    description = searchTextOf(header.description);
    if (!description && header.description.description) description = searchTextOf(header.description.description);
  }
  const subtitle = [artists, searchTextOf(header.subtitle)].filter(Boolean).join(' • ');
  return { title: searchTextOf(header.title), subtitle, thumbnail: thumbUrlOfLast(header), description };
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
async function fetchHomePage() {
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
      return {
        title: 'Home', subtitle: '', thumbnail: '', kind: 'home',
        hasMore: !!feed.has_continuation,
        sections: parseSections(feed.sections), quickPicks
      };
    });
    return { page };
  });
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
          const col = c.musicResponsiveListItemFixedColumnRenderer || c.musicResponsiveListItemFlexColumnRenderer;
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
/* ---- Own-playlist management (authed PlaylistManager) ---- */
function barePlaylistId(id) {
  const s = String(id || '');
  return s.startsWith('VLPL') ? s.slice(2) : s;
}
function invalidatePlaylistCaches(playlistId) {
  const bare = playlistId ? barePlaylistId(playlistId) : '';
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
function guestTogglePlaylistLibrary(arg) {
  var wantSaved = !!(arg && arg.wantSaved);
  var wantRe = wantSaved ? /ライブラリに保存|Save to library/i : /ライブラリから削除|Remove from library/i;
  var altRe = wantSaved ? /ライブラリから削除|Remove from library/i : /ライブラリに保存|Save to library/i;
  return new Promise(function (resolve) {
    var startedAt = Date.now();
    var settle = 0;
    var clicks = 0;
    var findBtn = function (re) {
      return Array.from(document.querySelectorAll('button, [role=button]'))
        .find(function (x) { return re.test(x.getAttribute('aria-label') || ''); });
    };
    var verify = function () {
      var nowAlt = findBtn(altRe);
      var nowWant = findBtn(wantRe);
      if (nowAlt && !nowWant) { resolve({ ok: true }); return; }
      if (Date.now() - startedAt > 25000) { resolve({ ok: false, error: '保存の確認ができませんでした' }); return; }
      setTimeout(verify, 300);
    };
    var tick = function () {
      if (Date.now() - startedAt > 25000) { resolve({ ok: false, error: '保存ボタンが見つかりませんでした' }); return; }
      var bWant = findBtn(wantRe);
      var bAlt = findBtn(altRe);
      if (!bWant && bAlt) { resolve({ ok: true, already: true }); return; }
      if (bWant) {
        if (settle < 3) { settle++; setTimeout(tick, 350); return; }
        bWant.click();
        clicks++;
        if (clicks >= 3) { setTimeout(verify, 400); return; }
        setTimeout(function () {
          var flipped = findBtn(altRe) && !findBtn(wantRe);
          if (flipped) resolve({ ok: true });
          else { settle = 0; setTimeout(tick, 250); }
        }, 1600);
        return;
      }
      setTimeout(tick, 300);
    };
    tick();
  });
}
function guestRestorePosition(arg) {
  var sec = (arg && Number(arg.sec)) || 0;
  var play = !!(arg && arg.play);
  return new Promise(function (resolve) {
    var tries = 0;
    var tick = function () {
      var v = document.querySelector('video');
      if (v && v.readyState >= 1 && isFinite(v.duration) && v.duration > 0) {
        try { v.currentTime = Math.min(sec, Math.max(0, v.duration - 1)); } catch (e) {}
        if (play) { try { var p = v.play(); if (p && p.catch) p.catch(function () {}); } catch (e) {} }
        resolve({ ok: true });
        return;
      }
      if (++tries > 80) { resolve({ ok: false }); return; }
      setTimeout(tick, 250);
    };
    tick();
  });
}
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
ipcMain.handle('playlist:remove-from-library', async (_e, playlistId) => {
  try {
    if (!playlistId) return { ok: false, error: '対象が不正です' };
    return await withAuthedPlaylist((auth) => playlistLibraryToggle(auth, playlistId, false));
  } catch (err) {
    return { ok: false, error: err.message };
  }
});
ipcMain.handle('get-settings', () => loadSettings());
ipcMain.handle('set-settings', async (_e, patch) => {
  const next = saveSettings(patch || {});
  if (patch && patch.mediaKeys !== undefined) applyMediaKeys();
  if (patch && (patch.apiEnabled !== undefined || patch.apiPort !== undefined)) syncApiServer();
  if (patch && patch.resumePlayback === false) saveSettings({ playbackState: null });
  if (patch && (patch.discordPresence !== undefined || patch.discordClientId !== undefined)) discordDisconnect();
  if (patch && patch.visualizer !== undefined && guestReady()) {
    await runInGuest(guest, guestInstallVisualizer);
    await runInGuest(guest, guestSetVisualizer, patch.visualizer === true);
  }
  if (guestReady()) {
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
ipcMain.handle('list-audio-outputs', async () => {
  const fallback = [{ deviceId: '', label: 'デフォルト' }];
  try {
    if (!guest || guest.webContents.isDestroyed()) return fallback;
    const list = await runInGuest(guest, guestListOutputs);
    return [...fallback, ...((list || []).filter((d) => d.deviceId))];
  } catch { return fallback; }
});
async function fetchGuestQueueItems(videoId) {
  if (loadSettings().playbackEngine === 'mpv' || !guestReady()) return null;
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
  return null;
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
// Sample fast only while the expanded player is on screen; collapsed,
// the levels only feed the artwork glow, so 250ms is plenty and saves
// ~25 executeJavaScript round-trips per second.
let vizActive = false;
let vizSampleTimer = null;
ipcMain.handle('viz-active', (_e, on) => { vizActive = !!on; return true; });
(function vizSampleLoop() {
  const schedule = () => {
    vizSampleTimer = setTimeout(vizSampleLoop, vizActive ? 33 : 250);
  };
  try {
    const st = loadSettings();
    if (st.visualizer !== true || st.playbackEngine === 'mpv' || !guestReady()) {
      schedule();
      return;
    }
    runInGuest(guest, guestGetVizLevels).then((lv) => {
      if (lv) safeSend('visualizer-levels', lv);
    }).catch(() => {}).finally(schedule);
  } catch { schedule(); }
})();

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
    if (queueIndex >= 0 && queueList[queueIndex + 1]) {
      next = queueList[queueIndex + 1];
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

/* ---- Discord Rich Presence (local IPC, no dependencies) ----
   Speaks Discord's local socket protocol directly: handshake, then
   SET_ACTIVITY on track/state changes. Inert unless the user enables it
   and provides their Discord application client ID in Settings. */
let discordSocket = null;
let discordReady = false;
let discordConnecting = false;
let discordRetryAt = 0;
let discordActivityKey = '';
let discordBuffer = Buffer.alloc(0);
function discordEnabled() {
  const st = loadSettings();
  return st.discordPresence === true && /^[0-9]{5,}$/.test(String(st.discordClientId || ''));
}
function discordPipePath(i) {
  return process.platform === 'win32'
    ? `\\\\.\\pipe\\discord-ipc-${i}`
    : path.join(process.env.XDG_RUNTIME_DIR || '/tmp', `discord-ipc-${i}`);
}
function discordFrame(op, data) {
  const payload = Buffer.from(JSON.stringify(data));
  const head = Buffer.alloc(8);
  head.writeInt32LE(op, 0);
  head.writeInt32LE(payload.length, 4);
  return Buffer.concat([head, payload]);
}
function discordSendFrame(op, data) {
  if (!discordSocket || discordSocket.destroyed) return false;
  try { discordSocket.write(discordFrame(op, data)); return true; } catch { return false; }
}
function discordStr(s, fallback) {
  const txt = String(s || fallback || '').slice(0, 128);
  return txt.length === 1 ? `${txt} ` : txt;
}
function discordActivity() {
  const s = lastState;
  if (!s || !s.videoId || !s.title) return null;
  const activity = {
    details: discordStr(s.title, 'Lunar Music'),
    state: s.artist ? discordStr(s.artist) : undefined,
    instance: false,
    buttons: [{ label: 'Lunar Music', url: 'https://github.com/AYULAR/Lunar-Music' }]
  };
  if (s.artwork) {
    activity.assets = { large_image: s.artwork, large_text: discordStr(s.album || s.title, 'Lunar Music') };
  }
  if (!s.paused && s.duration > 0) {
    const now = Date.now();
    activity.timestamps = {
      start: Math.floor((now - (s.currentTime || 0) * 1000) / 1000),
      end: Math.floor((now + (s.duration - (s.currentTime || 0)) * 1000) / 1000)
    };
  }
  return activity;
}
function discordPushActivity(force) {
  if (!discordReady || !discordSocket) return;
  const activity = discordActivity();
  const s = lastState;
  const identity = activity ? `${s.videoId}|${!!s.paused}` : '';
  if (!force && identity === discordActivityKey) return;
  discordActivityKey = identity;
  discordSendFrame(1, { cmd: 'SET_ACTIVITY', args: { pid: process.pid, activity }, nonce: String(Date.now()) });
}
function discordHandleData(chunk) {
  discordBuffer = Buffer.concat([discordBuffer, chunk]);
  while (discordBuffer.length >= 8) {
    const op = discordBuffer.readInt32LE(0);
    const len = discordBuffer.readInt32LE(4);
    if (len < 0 || len > 1048576) {
      discordBuffer = Buffer.alloc(0);
      if (discordSocket) { try { discordSocket.destroy(); } catch {} }
      return;
    }
    if (discordBuffer.length < 8 + len) break;
    const payload = discordBuffer.subarray(8, 8 + len).toString();
    discordBuffer = discordBuffer.subarray(8 + len);
    try {
      const msg = JSON.parse(payload);
      if (op === 1 && msg.evt === 'READY') {
        discordReady = true;
        console.log('[lunar] discord rpc ready');
        discordPushActivity(true);
      }
    } catch { /* ignore malformed frames */ }
  }
}
function discordConnect() {
  if (discordSocket || discordConnecting || !discordEnabled()) return;
  discordConnecting = true;
  const clientId = String(loadSettings().discordClientId || '');
  let idx = 0;
  const tryNext = () => {
    if (!discordEnabled()) { discordConnecting = false; return; }
    if (idx > 9) { discordConnecting = false; discordRetryAt = Date.now() + 15000; return; }
    const sock = net.createConnection(discordPipePath(idx++));
    const onError = () => { try { sock.destroy(); } catch {} tryNext(); };
    sock.once('error', onError);
    sock.once('connect', () => {
      sock.removeListener('error', onError);
      discordConnecting = false;
      discordSocket = sock;
      discordBuffer = Buffer.alloc(0);
      sock.on('data', discordHandleData);
      sock.on('close', () => {
        if (discordSocket === sock) {
          discordSocket = null;
          discordReady = false;
          discordActivityKey = '';
          discordRetryAt = Date.now() + 5000;
        }
      });
      sock.on('error', () => { try { sock.destroy(); } catch {} });
      discordSendFrame(0, { v: 1, client_id: clientId });
    });
  };
  tryNext();
}
function discordDisconnect() {
  discordConnecting = false;
  if (discordSocket) { try { discordSocket.destroy(); } catch {} }
  discordSocket = null;
  discordReady = false;
  discordActivityKey = '';
  discordBuffer = Buffer.alloc(0);
}
function maybeUpdateDiscord() {
  if (!discordEnabled()) {
    if (discordSocket) discordDisconnect();
    return;
  }
  if (!discordSocket) {
    if (Date.now() >= discordRetryAt) discordConnect();
    return;
  }
  if (discordReady) discordPushActivity(false);
}

/* ---- Local HTTP API: Pear Desktop compatible surface (/api/v1), loopback only ----
   Control/state response shapes mirror Pear Desktop's API Server plugin
   (default http://127.0.0.1:26538) so existing Pear tooling can talk to Lunar.
   Lunar extensions: /state, /play-song, /focus. Volume POST accepts 0-100
   (Pear style) or a 0-1 fraction. No auth: the server binds 127.0.0.1 only. */
let apiServer = null;
let apiBoundPort = 0;
let apiStartingPort = 0;
function apiRepeatMode() {
  const s = lastState;
  if (!s || !s.videoId) return null;
  const label = String(s.repeatLabel || '');
  if (/one|1\s*曲|この曲/i.test(label)) return 'ONE';
  if (/all|すべて|全曲/i.test(label)) return 'ALL';
  return 'NONE';
}
function apiSongInfo() {
  const s = lastState;
  if (!s || !s.videoId) return null;
  return {
    title: s.title || '', artist: s.artist || '', views: 0,
    imageSrc: s.artwork || null, isPaused: !!s.paused,
    songDuration: Math.round(s.duration || 0), elapsedSeconds: Math.round(s.currentTime || 0),
    url: `https://music.youtube.com/watch?v=${s.videoId}`,
    album: s.album || null, videoId: s.videoId, playlistId: '',
    mediaType: 'AUDIO'
  };
}
function apiQueueItem(i) {
  return {
    videoId: i.id || '', title: i.title || '',
    artist: i.artistName || i.subtitle || '', duration: i.duration || '',
    thumbnail: i.thumbnail || '', kind: i.kind || 'song'
  };
}
function apiVolumeTo01(v) {
  const n = Number(v);
  if (!isFinite(n)) return 0;
  if (n > 0 && n < 1) return n;
  return Math.max(0, Math.min(1, n / 100));
}
function apiCorsHeaders(req) {
  const origin = req && req.headers && req.headers.origin;
  if (origin && /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/i.test(origin)) {
    return { 'Access-Control-Allow-Origin': origin, Vary: 'Origin' };
  }
  return {};
}
function apiSend(res, code, body, type, req) {
  const headers = apiCorsHeaders(req);
  if (type) headers['Content-Type'] = type;
  res.writeHead(code, headers);
  res.end(body || '');
}
function apiJson(res, code, obj, req) { apiSend(res, code, JSON.stringify(obj), 'application/json', req); }
function apiNoContent(res, req) { apiSend(res, 204, '', null, req); }
function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let settled = false;
    const done = (val) => { if (!settled) { settled = true; resolve(val); } };
    const fail = (err) => { if (!settled) { settled = true; reject(err); } };
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > 1048576) {
        const err = new Error('payload too large');
        err.statusCode = 413;
        fail(err);
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const raw = chunks.length ? Buffer.concat(chunks).toString('utf8') : '';
        const parsed = raw ? JSON.parse(raw) : {};
        done(parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {});
      } catch { done({}); }
    });
    req.on('close', () => done({}));
    req.on('error', () => done({}));
  });
}
async function handleApiRequest(req, res) {
  const method = req.method || 'GET';
  let path = '/';
  try { path = new URL(req.url || '/', 'http://127.0.0.1').pathname.replace(/\/+$/, '') || '/'; } catch { /* keep / */ }
  if (method === 'OPTIONS') {
    const headers = { ...apiCorsHeaders(req), 'Access-Control-Allow-Methods': 'GET,POST,PATCH,DELETE,OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type' };
    res.writeHead(204, headers);
    res.end();
    return;
  }
  if (path === '/') {
    return apiJson(res, 200, {
      name: 'Lunar Music API', version: 'v1', compat: 'Pear Desktop API Server',
      endpoints: ['/api/v1/song', '/api/v1/state', '/api/v1/play', '/api/v1/pause', '/api/v1/toggle-play', '/api/v1/next', '/api/v1/previous', '/api/v1/seek-to', '/api/v1/volume', '/api/v1/shuffle', '/api/v1/repeat-mode', '/api/v1/switch-repeat', '/api/v1/like', '/api/v1/dislike', '/api/v1/like-state', '/api/v1/toggle-mute', '/api/v1/queue', '/api/v1/queue/next', '/api/v1/search', '/api/v1/play-song', '/api/v1/focus']
    }, req);
  }
  if (!path.startsWith('/api/v1/')) return apiJson(res, 404, { error: 'not found', path }, req);
  const name = path.slice('/api/v1/'.length);
  let body = {};
  if (method === 'POST' || method === 'PATCH' || method === 'DELETE') {
    try { body = await readJsonBody(req); }
    catch (err) { return apiJson(res, err.statusCode || 400, { error: err.message }, req); }
  }
  const route = `${method} ${name}`;
  if (route === 'GET song' || route === 'GET song-info') {
    const info = apiSongInfo();
    if (!info) return apiNoContent(res, req);
    return apiJson(res, 200, info, req);
  }
  if (route === 'GET state') return apiJson(res, 200, lastState || {}, req);
  if (route === 'POST play') { await playerPlay(); return apiNoContent(res, req); }
  if (route === 'POST pause') { await playerPause(); return apiNoContent(res, req); }
  if (route === 'POST toggle-play') { await playerToggle(); return apiNoContent(res, req); }
  if (route === 'POST next') { await playerNext(); return apiNoContent(res, req); }
  if (route === 'POST previous') { await playerPrev(); return apiNoContent(res, req); }
  if (route === 'POST like') { if (lastState && !lastState.liked) await playerLikeToggle(); return apiNoContent(res, req); }
  if (route === 'POST dislike') { if (lastState && lastState.liked) await playerLikeToggle(); return apiNoContent(res, req); }
  if (route === 'GET like-state') {
    return apiJson(res, 200, { state: lastState && lastState.videoId ? (lastState.liked ? 'LIKE' : 'INDIFFERENT') : null }, req);
  }
  if (route === 'POST seek-to') { await playerSeek(Number(body.seconds) || 0); return apiNoContent(res, req); }
  if (route === 'POST go-back' || route === 'POST go-forward') {
    const delta = Math.abs(Number(body.seconds) || 0);
    const cur = (lastState && lastState.currentTime) || 0;
    const target = route === 'POST go-back' ? Math.max(0, cur - delta) : cur + delta;
    await playerSeek(target);
    return apiNoContent(res, req);
  }
  if (route === 'GET shuffle') return apiJson(res, 200, { state: lastState ? !!lastState.shuffleActive : null }, req);
  if (route === 'POST shuffle') { await playerShuffleToggle(); return apiNoContent(res, req); }
  if (route === 'GET repeat-mode') return apiJson(res, 200, { mode: apiRepeatMode() }, req);
  if (route === 'POST switch-repeat') {
    const raw = body.iteration === undefined ? 1 : Number(body.iteration);
    const clicks = ((Math.floor(isFinite(raw) ? raw : 1) % 3) + 3) % 3;
    for (let i = 0; i < clicks; i++) await playerRepeatClick();
    return apiNoContent(res, req);
  }
  if (route === 'GET volume') {
    const s = lastState || {};
    const v01 = s.volume != null ? s.volume : (loadSettings().volume != null ? loadSettings().volume : 0);
    return apiJson(res, 200, { state: Math.round(Math.max(0, Math.min(1, v01)) * 100), isMuted: !!s.muted }, req);
  }
  if (route === 'POST volume') { await playerSetVolume01(apiVolumeTo01(body.volume)); return apiNoContent(res, req); }
  if (route === 'POST toggle-mute') { await playerMuteToggle(); return apiNoContent(res, req); }
  if (route === 'GET fullscreen') return apiJson(res, 200, { state: win && !win.isDestroyed() ? win.isFullScreen() : false }, req);
  if (route === 'POST fullscreen') { if (win && !win.isDestroyed()) win.setFullScreen(!!body.state); return apiNoContent(res, req); }
  if (route === 'POST focus') { if (win && !win.isDestroyed()) { win.show(); win.focus(); } return apiNoContent(res, req); }
  if (route === 'POST search') {
    const q = String(body.query || '').trim();
    if (!q) return apiJson(res, 400, { error: 'query required' });
    const data = await withYt(async (yt) => mergedSearch(yt, q));
    const topHit = data && data.top && (data.top.kind === 'song' || data.top.kind === 'video') ? [data.top] : [];
    const seenIds = new Set(topHit.map((i) => i.id));
    const results = [...topHit, ...((data && data.groups && data.groups.songs) || []), ...((data && data.groups && data.groups.videos) || [])]
      .filter((i) => i && !seenIds.has(i.id) && seenIds.add(i.id))
      .slice(0, 10)
      .map((i) => ({ videoId: i.id, title: i.title || '', artist: i.artistName || i.subtitle || '', duration: i.duration || '', thumbnail: i.thumbnail || '', kind: i.kind || 'song', playlistId: i.playlistId || '' }));
    return apiJson(res, 200, { query: q, results });
  }
  if (route === 'POST play-song') {
    const videoId = String(body.videoId || '');
    if (!/^[A-Za-z0-9_-]{11}$/.test(videoId)) return apiJson(res, 400, { error: 'invalid videoId' });
    await requestPlayVideo(videoId, String(body.playlistId || ''), body.meta && typeof body.meta === 'object' ? body.meta : null);
    return apiNoContent(res);
  }
  if (route === 'GET queue' || route === 'GET queue-info') {
    const items = await fetchGuestQueueItems(lastState && lastState.videoId);
    const guestItems = (items || []).map(apiQueueItem);
    const currentIndex = lastState ? guestItems.findIndex((i) => i.videoId === lastState.videoId) : -1;
    const customItems = queueIndex >= 0 ? queueList.slice(queueIndex + 1).map(apiQueueItem) : [];
    return apiJson(res, 200, { items: guestItems, customItems, currentIndex, seededIndex: queueIndex });
  }
  if (route === 'GET queue/next') {
    if (queueIndex >= 0 && queueList[queueIndex + 1]) {
      const next = queueList[queueIndex + 1];
      return apiJson(res, 200, { title: next.title || '', videoId: next.id, lengthText: next.duration || '', shortBylineText: next.subtitle || '', thumbnail: next.thumbnail || '' });
    }
    const items = await fetchGuestQueueItems(lastState && lastState.videoId);
    const guestItems = items || [];
    const idx = lastState ? guestItems.findIndex((i) => i.id === lastState.videoId) : -1;
    const next = idx >= 0 ? guestItems[idx + 1] : null;
    if (!next) return apiNoContent(res);
    return apiJson(res, 200, { title: next.title || '', videoId: next.id, lengthText: next.duration || '', shortBylineText: next.subtitle || '', thumbnail: next.thumbnail || '' });
  }
  if (route === 'POST queue') {
    const videoId = String(body.videoId || '');
    if (!/^[A-Za-z0-9_-]{11}$/.test(videoId)) return apiJson(res, 400, { error: 'invalid videoId' });
    const item = { kind: 'song', id: videoId, title: String(body.title || ''), subtitle: String(body.artist || ''), thumbnail: String(body.thumbnail || ''), playlistId: String(body.playlistId || '') };
    if (body.insertPosition === 'INSERT_AFTER_CURRENT_VIDEO') await queuePlayNext(item);
    else await queueEnqueue(item);
    return apiNoContent(res);
  }
  if (route === 'PATCH queue') {
    const items = await fetchGuestQueueItems(lastState && lastState.videoId) || [];
    const target = items[Math.max(0, Math.floor(Number(body.index) || 0))];
    if (!target) return apiJson(res, 404, { error: 'queue index out of range' });
    const qi = queueList.findIndex((i) => i.id === target.id);
    if (qi >= 0) queueIndex = qi;
    else resetQueueSeed();
    await requestPlayVideo(target.id, target.playlistId || '', target);
    return apiNoContent(res);
  }
  if (route === 'DELETE queue') { resetQueueSeed(); return apiNoContent(res); }
  const queueIndexMatch = name.match(/^queue\/(\d+)$/);
  if (queueIndexMatch && method === 'DELETE') {
    // Index into the effective remainder after the current track.
    await seedQueueFromGuest();
    const abs = queueIndex + 1 + Number(queueIndexMatch[1]);
    if (queueIndex >= 0 && abs > queueIndex && abs < queueList.length) queueList.splice(abs, 1);
    return apiNoContent(res);
  }
  if (queueIndexMatch && method === 'PATCH') {
    await seedQueueFromGuest();
    const from = queueIndex + 1 + Number(queueIndexMatch[1]);
    const to = queueIndex + 1 + Math.floor(Number(body.toIndex));
    if (queueIndex >= 0 && from > queueIndex && from < queueList.length && isFinite(to) && to > queueIndex && to < queueList.length) {
      const [moved] = queueList.splice(from, 1);
      queueList.splice(to, 0, moved);
    }
    return apiNoContent(res);
  }
  return apiJson(res, 404, { error: 'not found', path });
}
let apiServerGen = 0;
function stopApiServer(cb) {
  apiServerGen++;
  if (!apiServer) { if (cb) cb(); return; }
  const srv = apiServer;
  apiServer = null;
  apiBoundPort = 0;
  apiStartingPort = 0;
  try {
    srv.close(() => { if (cb) cb(); });
    if (typeof srv.closeAllConnections === 'function') srv.closeAllConnections();
  } catch { if (cb) cb(); }
}
function startApiServer(port) {
  const srv = http.createServer((req, res) => {
    handleApiRequest(req, res).catch((err) => {
      try { apiJson(res, 500, { error: String((err && err.message) || err) }, req); } catch { /* ignore */ }
    });
  });
  apiStartingPort = port;
  srv.on('error', (err) => {
    console.log('[lunar] api server error:', err.message);
    if (apiServer === srv) { apiServer = null; apiBoundPort = 0; apiStartingPort = 0; }
  });
  srv.listen(port, '127.0.0.1', () => {
    apiBoundPort = port;
    apiStartingPort = 0;
    console.log(`[lunar] api server listening on http://127.0.0.1:${port}/api/v1`);
  });
  apiServer = srv;
}
function syncApiServer() {
  let st;
  try { st = loadSettings(); } catch { return; }
  const port = Math.max(1024, Math.min(65535, Math.floor(Number(st.apiPort) || 26538)));
  if (!st.apiEnabled) { stopApiServer(); return; }
  if (apiServer && (apiBoundPort === port || apiStartingPort === port)) return;
  const gen = apiServerGen + 1;
  stopApiServer(() => {
    if (apiServerGen === gen) startApiServer(port);
  });
}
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
    return { ok: true, page: { title: 'ライブラリ', subtitle: '', thumbnail: '', kind: 'library', sections: parseSections(lib.sections || lib.contents) } };
  });
}
ipcMain.handle('get-library', async () => {
  try {
    return await fetchLibraryPage();
  } catch (err) {
    return { ok: false, error: err.message };
  }
});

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
    syncApiServer();
  });
}
app.on('will-quit', () => {
  try { globalShortcut.unregisterAll(); } catch { /* ignore */ }
  if (vizSampleTimer) { clearTimeout(vizSampleTimer); vizSampleTimer = null; }
  clearSleepFade();
  if (activeDownloadProc) { try { activeDownloadProc.kill(); } catch {} activeDownloadProc = null; }
  if (mpvProc) {
    try { mpvSend(['quit']); } catch {}
    try { mpvProc.kill(); } catch {}
    mpvProc = null;
  }
  if (mpvClient) { try { mpvClient.destroy(); } catch {} mpvClient = null; }
  if (process.platform !== 'win32') { try { fs.unlinkSync(mpvSocketPath()); } catch {} }
  savePlaybackStateNow(true);
  discordDisconnect();
  stopApiServer();
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
