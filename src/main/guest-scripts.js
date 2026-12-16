const fs = require('node:fs');
const path = require('node:path');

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
function guestSetHeadlessUi(headless) {
  var id = '__lunarHeadlessCss';
  var el = document.getElementById(id);
  if (!el) {
    el = document.createElement('style');
    el.id = id;
    el.textContent =
      'body.lunar-headless ytmusic-app { visibility: hidden !important; } ' +
      'body.lunar-headless *, body.lunar-headless *::before, body.lunar-headless *::after { ' +
      'animation: none !important; transition: none !important; }';
    (document.head || document.documentElement).appendChild(el);
  }
  if (document.body) document.body.classList.toggle('lunar-headless', !!headless);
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
    window.__lunarVizRaf = 0;
    if (!window.__lunarVizOn) return;
    window.__lunarVizRaf = requestAnimationFrame(tick);
    var v = document.querySelector('video');
    if (v && v.paused) { window.__lunarViz = null; return; }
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
  window.__lunarVizStart = function () {
    if (!window.__lunarVizRaf && window.__lunarVizOn) {
      window.__lunarVizRaf = requestAnimationFrame(tick);
    }
  };
  if (window.__lunarVizOn) window.__lunarVizStart();
  return true;
}
function guestSetVisualizer(on) {
  window.__lunarVizOn = !!on;
  if (on) {
    if (window.__lunarVizStart) window.__lunarVizStart();
  } else {
    if (window.__lunarVizRaf) {
      cancelAnimationFrame(window.__lunarVizRaf);
      window.__lunarVizRaf = 0;
    }
    window.__lunarViz = null;
  }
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
  if (!st.eqEnabled && !st.skipSilence && st.visualizer !== true && !Number(st.pitchSemitones) && !st.loudnessNormalize && !st.outputDeviceId && !window.__lunarGraph) return true;
  if (!window.__lunarGraph && !st.eqEnabled && !st.skipSilence && st.visualizer !== true && !Number(st.pitchSemitones) && !st.loudnessNormalize && st.outputDeviceId) {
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
      var norm = ac.createGain();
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
      node.connect(norm);
      norm.connect(comp);
      comp.connect(vol);
      vol.connect(ac.destination);
      comp.connect(an);
      window.__lunarGraph = {
        ac: ac, src: src, pre: pre, norm: norm, vol: vol, comp: comp, bands: bands, an: an,
        bypass: bypass, shiftGain: shiftGain, shifter: null, _video: v,
        _pitchWired: false, _shifterPromise: null, _pitchStopTimer: null
      };
      window.__lunarMuted = !!v.muted;
      window.__lunarVol = v.volume;
      vol.gain.value = window.__lunarMuted ? 0 : window.__lunarVol;
      v.volume = 1;
      v.muted = false;
    } catch (e) { return false; }
  }
  var g = window.__lunarGraph;
  if (st.skipSilence) {
    if (!window.__lunarSilenceTimer) {
      window.__lunarSilenceTimer = setInterval(function () {
        var s2 = window.__lunarSettings || {};
        if (!s2.skipSilence) return;
        var vv = document.querySelector('video');
        var gg = window.__lunarGraph;
        if (!vv || vv.paused || !gg || !gg.an) return;
        var nearIntro = vv.currentTime < 15;
        var nearOutro = isFinite(vv.duration) && vv.duration > 0 && vv.currentTime > vv.duration - 20;
        if (!nearIntro && !nearOutro) {
          window.__lunarSilenceCount = 0;
          return;
        }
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
  } else if (window.__lunarSilenceTimer) {
    clearInterval(window.__lunarSilenceTimer);
    window.__lunarSilenceTimer = null;
    window.__lunarSilenceCount = 0;
  }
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
  if (g.norm) {
    var normGain = 1;
    if (st.loudnessNormalize) {
      var curVid = new URLSearchParams(location.search).get('v') || '';
      var ldb = window.__lunarLoudnessMap && curVid ? window.__lunarLoudnessMap[curVid] : undefined;
      if (typeof ldb !== 'number' || !isFinite(ldb)) {
        try {
          var mp = document.querySelector('#movie_player');
          var pr = mp && mp.getPlayerResponse && mp.getPlayerResponse();
          var pdb = pr && pr.playerConfig && pr.playerConfig.audioConfig && pr.playerConfig.audioConfig.loudnessDb;
          if (typeof pdb === 'number' && isFinite(pdb)) {
            ldb = pdb;
            if (curVid) {
              window.__lunarLoudnessMap = window.__lunarLoudnessMap || {};
              window.__lunarLoudnessMap[curVid] = pdb;
            }
          }
        } catch (e) {}
      }
      if (typeof ldb === 'number' && isFinite(ldb)) {
        var normDb = Math.max(-12, Math.min(9, -ldb));
        normGain = Math.pow(10, normDb / 20);
      }
    }
    g.norm.gain.setTargetAtTime(normGain, now, 0.25);
  }
  if (st.limiter) {
    g.comp.threshold.setTargetAtTime(-14, now, 0.05);
    g.comp.ratio.setTargetAtTime(12, now, 0.05);
  } else {
    g.comp.threshold.setTargetAtTime(0, now, 0.05);
    g.comp.ratio.setTargetAtTime(1, now, 0.05);
  }
  if (st.skipSilence) {
    if (!window.__lunarSilenceTimer) {
      window.__lunarSilenceTimer = setInterval(function () {
        var s2 = window.__lunarSettings || {};
        if (!s2.skipSilence) return;
        var vv = document.querySelector('video');
        var gg = window.__lunarGraph;
        if (!vv || vv.paused || !gg || !gg.an) return;
        var nearIntro = vv.currentTime < 15;
        var nearOutro = isFinite(vv.duration) && vv.duration > 0 && vv.currentTime > vv.duration - 20;
        if (!nearIntro && !nearOutro) {
          window.__lunarSilenceCount = 0;
          return;
        }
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
  } else if (window.__lunarSilenceTimer) {
    clearInterval(window.__lunarSilenceTimer);
    window.__lunarSilenceTimer = null;
    window.__lunarSilenceCount = 0;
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
            try {
              var lvid = data && data.videoDetails && data.videoDetails.videoId;
              var ldb = data && data.playerConfig && data.playerConfig.audioConfig && data.playerConfig.audioConfig.loudnessDb;
              if (lvid && typeof ldb === 'number' && isFinite(ldb)) {
                window.__lunarLoudnessMap = window.__lunarLoudnessMap || {};
                window.__lunarLoudnessMap[lvid] = ldb;
              }
            } catch (e) {}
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
    var ad = isAd();
    if (v.paused && !ad && !saved) return;
    if (ad) {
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
  setInterval(tick, 800);
  tick();
  return true;
}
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
  const bundlePath = path.join(__dirname, '..', '..', 'node_modules/signalsmith-stretch/SignalsmithStretch.js');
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

module.exports = {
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
  guestInstallTrustedWorkletShim,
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
  loadSignalsmithBundle,
  ensureGuestPitchShifter
};
