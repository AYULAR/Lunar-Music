export function createDirectPlayer({ onState, onEnded, onError, onVizLevels, isVizWanted, onSeekStream }) {
  const audio = new Audio();
  audio.preload = 'auto';
  audio.preservesPitch = true;

  let active = false;
  let currentVideoId = '';
  let currentMeta = null;
  let currentLoudnessDb = null;
  let currentSettings = {};
  let abLoop = null;
  let graph = null;
  let shifterPromise = null;
  let desiredRate = 1;
  let desiredVol01 = 0.8;
  let isMuted = false;
  let fadeTimer = null;
  let silenceTimer = null;
  let suspendTimer = null;
  let silenceCount = 0;
  let vizRaf = 0;
  let lastEmitAt = 0;
  let ignoreErrors = false;
  let pausedByUser = false;
  let knownDurationSec = 0;
  let seekOffsetSec = 0;

  // MSE state
  let activeStreamId = 0;
  let mediaSource = null;
  let mediaSourceUrl = '';
  let sourceBuffer = null;
  let chunkQueue = [];
  let streamEnded = false;
  let endOfStreamCalled = false;
  let firstChunkAppended = false;
  let seekAligned = false;

  // cava EQ shape for in-process 48-band visualizer sampling.
  const n0 = 48;
  const maxBin0 = 256;
  const bandRanges = [];
  const eqNorm = [];
  {
    let logs = 0;
    const tmp = [];
    for (let i = 0; i < n0; i++) {
      const lo = Math.max(1, Math.floor(Math.pow(maxBin0, i / n0)));
      const hi = Math.max(lo + 1, Math.floor(Math.pow(maxBin0, (i + 1) / n0)));
      bandRanges.push([lo, hi]);
      const freq = 50 * Math.pow(200, (i + 1) / n0);
      const eq = Math.pow(freq, 0.85) / Math.max(1, hi - lo);
      tmp.push(eq);
      logs += Math.log(eq);
    }
    const geo = Math.exp(logs / n0);
    for (let j = 0; j < n0; j++) eqNorm.push(tmp[j] / geo);
  }
  let freqBuf = null;
  const vizBandsOut = new Float32Array(n0);

  function cancelSuspend() {
    if (suspendTimer) {
      clearTimeout(suspendTimer);
      suspendTimer = null;
    }
  }

  function scheduleSuspend() {
    cancelSuspend();
    suspendTimer = setTimeout(() => {
      suspendTimer = null;
      if (graph && graph.ac && graph.ac.state === 'running' && audio.paused) {
        graph.ac.suspend().catch(() => {});
      }
    }, 2500);
  }

  function ensurePitchShifterScript() {
    if (typeof window.SignalsmithStretch === 'function') {
      return Promise.resolve(window.SignalsmithStretch);
    }
    if (shifterPromise) return shifterPromise;
    shifterPromise = (async () => {
      const jsUrl = new URL('../../node_modules/signalsmith-stretch/SignalsmithStretch.js', import.meta.url).href;
      const res = await fetch(jsUrl);
      if (!res.ok) throw new Error(`Failed to fetch SignalsmithStretch (${res.status})`);
      const src = await res.text();
      const moduleUrl = URL.createObjectURL(new Blob([src], { type: 'text/javascript' }));
      if (typeof window.SignalsmithStretch !== 'function') {
        await new Promise((resolve, reject) => {
          const s = document.createElement('script');
          s.src = moduleUrl;
          s.onload = () => resolve();
          s.onerror = () => reject(new Error('SignalsmithStretch script error'));
          document.head.appendChild(s);
        });
      }
      if (typeof window.SignalsmithStretch === 'function' && !window.SignalsmithStretch.moduleUrl) {
        window.SignalsmithStretch.moduleUrl = moduleUrl;
      }
      return window.SignalsmithStretch;
    })().catch((err) => {
      shifterPromise = null;
      throw err;
    });
    return shifterPromise;
  }

  function ensureGraph() {
    if (graph) return graph;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    const ac = new AC();
    const src = ac.createMediaElementSource(audio);
    const bypass = ac.createGain();
    const shiftGain = ac.createGain();
    shiftGain.gain.value = 0;
    const pre = ac.createGain();
    const norm = ac.createGain();
    const comp = ac.createDynamicsCompressor();
    comp.knee.value = 18;
    comp.attack.value = 0.005;
    comp.release.value = 0.15;
    const vol = ac.createGain();
    vol.gain.value = isMuted ? 0 : desiredVol01;

    const freqs = [60, 230, 910, 3400, 10000];
    const bands = freqs.map((f) => {
      const b = ac.createBiquadFilter();
      b.type = f < 200 ? 'lowshelf' : f > 3000 ? 'highshelf' : 'peaking';
      b.frequency.value = f;
      b.Q.value = 0.9;
      return b;
    });
    const an = ac.createAnalyser();
    an.fftSize = 512;
    an.smoothingTimeConstant = 0.55;

    src.connect(bypass);
    bypass.connect(pre);
    let node = pre;
    for (const b of bands) {
      node.connect(b);
      node = b;
    }
    node.connect(norm);
    norm.connect(comp);
    comp.connect(vol);
    vol.connect(ac.destination);
    comp.connect(an);

    audio.volume = 1;
    audio.muted = false;

    graph = {
      ac, src, bypass, shiftGain, pre, bands, norm, comp, vol, an,
      shifter: null, _shifterInit: null, _pitchWired: false, _pitchStopTimer: null, _sinkId: ''
    };
    return graph;
  }

  function stopVizLoop() {
    if (vizRaf) {
      cancelAnimationFrame(vizRaf);
      vizRaf = 0;
    }
  }

  function syncVizLoop() {
    const want = active && !audio.paused && (typeof isVizWanted === 'function' ? !!isVizWanted() : false);
    if (!want) {
      stopVizLoop();
      return;
    }
    const g = ensureGraph();
    if (!g || !g.an || vizRaf) return;
    const tick = () => {
      vizRaf = 0;
      if (!active || audio.paused || (typeof isVizWanted === 'function' && !isVizWanted())) return;
      vizRaf = requestAnimationFrame(tick);
      if (!freqBuf || freqBuf.length !== g.an.frequencyBinCount) {
        freqBuf = new Float32Array(g.an.frequencyBinCount);
      }
      g.an.getFloatFrequencyData(freqBuf);
      for (let i = 0; i < n0; i++) {
        const lo = bandRanges[i][0];
        const hi = Math.min(bandRanges[i][1], freqBuf.length);
        let sum = 0;
        for (let j = lo; j < hi; j++) {
          sum += Math.pow(10, freqBuf[j] / 20);
        }
        vizBandsOut[i] = Math.round(Math.min(3, sum * eqNorm[i]) * 10000) / 10000;
      }
      if (typeof onVizLevels === 'function') {
        onVizLevels({ bands: vizBandsOut, bass: vizBandsOut[0] || 0 });
      }
    };
    vizRaf = requestAnimationFrame(tick);
  }

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', syncVizLoop);
  }

  function syncSilenceTimer() {
    if (active && currentSettings && currentSettings.skipSilence) {
      if (!silenceTimer) {
        silenceTimer = setInterval(() => {
          if (!active || audio.paused || !graph || !graph.an) return;
          const dur = getDurationSec();
          const cur = audio.currentTime || 0;
          const nearIntro = cur < 15;
          const nearOutro = dur > 0 && cur > dur - 20;
          if (!nearIntro && !nearOutro) {
            silenceCount = 0;
            return;
          }
          const d = new Uint8Array(graph.an.frequencyBinCount);
          graph.an.getByteFrequencyData(d);
          let avg = 0;
          for (let i = 0; i < d.length; i++) avg += d[i];
          avg /= d.length;
          if (avg < 6) {
            silenceCount++;
            if (silenceCount >= 4 && cur > 2) {
              try { audio.currentTime += 1.0; } catch { /* ignore */ }
              silenceCount = 0;
            }
          } else {
            silenceCount = 0;
          }
        }, 250);
      }
    } else if (silenceTimer) {
      clearInterval(silenceTimer);
      silenceTimer = null;
      silenceCount = 0;
    }
  }

  function clearFade() {
    if (fadeTimer) {
      clearInterval(fadeTimer);
      fadeTimer = null;
    }
  }

  async function applyAudioGraphSettings(st) {
    if (st) currentSettings = { ...st };
    const g = ensureGraph();
    if (!g) return;
    if (g.ac.state === 'suspended') {
      g.ac.resume().catch(() => {});
    }
    const pitchSemis = Math.max(-12, Math.min(12, Math.round(Number(currentSettings.pitchSemitones) || 0)));
    if (pitchSemis !== 0) {
      if (g._pitchStopTimer) { clearTimeout(g._pitchStopTimer); g._pitchStopTimer = null; }
      if (!g.shifter) {
        if (!g._shifterInit) {
          g._shifterInit = ensurePitchShifterScript().then((createStretch) => createStretch(g.ac, {
            numberOfInputs: 1,
            numberOfOutputs: 1,
            outputChannelCount: [2]
          })).then((node) => {
            if (!g._pitchWired) {
              g.src.connect(node);
              node.connect(g.shiftGain);
              g.shiftGain.connect(g.pre);
              g._pitchWired = true;
            }
            g.shifter = node;
            return node;
          }).catch(() => {
            g._shifterInit = null;
            return null;
          });
        }
        try { await g._shifterInit; } catch { /* ignore */ }
      }
      const useShift = pitchSemis !== 0 && !!g.shifter;
      if (useShift) {
        try {
          await g.shifter.schedule({
            active: true,
            semitones: pitchSemis,
            tonalityHz: 8000,
            formantCompensation: !!currentSettings.pitchPreserveFormant,
            formantSemitones: 0,
            formantBaseHz: 0
          });
        } catch { /* ignore */ }
      }
      const nowShift = g.ac.currentTime;
      g.bypass.gain.setTargetAtTime(useShift ? 0 : 1, nowShift, 0.03);
      g.shiftGain.gain.setTargetAtTime(useShift ? 1 : 0, nowShift, 0.03);
    } else {
      const nowBypass = g.ac.currentTime;
      g.bypass.gain.setTargetAtTime(1, nowBypass, 0.03);
      g.shiftGain.gain.setTargetAtTime(0, nowBypass, 0.03);
      if (g.shifter && !g._pitchStopTimer) {
        g._pitchStopTimer = setTimeout(() => {
          g._pitchStopTimer = null;
          if (Math.round(Number(currentSettings.pitchSemitones) || 0) === 0 && g.shifter) {
            g.shifter.schedule({ active: false }).catch(() => {});
          }
        }, 180);
      }
    }

    const now = g.ac.currentTime;
    const gains = Array.isArray(currentSettings.eqGains) ? currentSettings.eqGains : [];
    g.bands.forEach((b, i) => {
      const gdb = currentSettings.eqEnabled ? (Number(gains[i]) || 0) : 0;
      b.gain.setTargetAtTime(gdb, now, 0.05);
    });
    const preLin = Math.pow(10, (currentSettings.eqEnabled ? (Number(currentSettings.preampDb) || 0) : 0) / 20);
    g.pre.gain.setTargetAtTime(preLin, now, 0.05);

    let normGain = 1;
    if (currentSettings.loudnessNormalize && currentLoudnessDb != null && Number.isFinite(Number(currentLoudnessDb))) {
      const normDb = Math.max(-12, Math.min(9, -Number(currentLoudnessDb)));
      normGain = Math.pow(10, normDb / 20);
    }
    g.norm.gain.setTargetAtTime(normGain, now, 0.25);

    if (currentSettings.limiter !== false) {
      g.comp.threshold.setTargetAtTime(-14, now, 0.05);
      g.comp.ratio.setTargetAtTime(12, now, 0.05);
    } else {
      g.comp.threshold.setTargetAtTime(0, now, 0.05);
      g.comp.ratio.setTargetAtTime(1, now, 0.05);
    }

    if (currentSettings.outputDeviceId && g._sinkId !== currentSettings.outputDeviceId) {
      g._sinkId = currentSettings.outputDeviceId;
      if (typeof g.ac.setSinkId === 'function') {
        g.ac.setSinkId(currentSettings.outputDeviceId).catch(() => {});
      }
    }

    syncSilenceTimer();
    syncVizLoop();
  }

  function getDurationSec() {
    if (knownDurationSec > 0) return knownDurationSec;
    if (Number.isFinite(audio.duration) && audio.duration > 0) return audio.duration;
    return Number(currentMeta && currentMeta.durationSec) || 0;
  }

  function buildStatePacket() {
    if (!currentVideoId) return null;
    const meta = currentMeta || {};
    const subtitleParts = String(meta.subtitle || '').split(' • ');
    return {
      videoId: currentVideoId,
      title: meta.title || '',
      artist: subtitleParts[0] || '',
      album: subtitleParts[1] || '',
      artwork: meta.thumbnail || '',
      artistId: meta.artistId || '',
      albumId: meta.albumId || '',
      liked: !!meta.liked,
      paused: audio.paused,
      currentTime: Number.isFinite(audio.currentTime) ? audio.currentTime : 0,
      duration: getDurationSec(),
      volume: desiredVol01,
      muted: isMuted,
      playbackRate: desiredRate,
      isAd: false
    };
  }

  function emitState(force = false) {
    if (!active) return;
    const now = Date.now();
    if (!force && now - lastEmitAt < 350) return;
    lastEmitAt = now;
    const pkt = buildStatePacket();
    if (pkt && typeof onState === 'function') onState(pkt);
  }

  function teardownMse() {
    chunkQueue = [];
    streamEnded = false;
    endOfStreamCalled = false;
    firstChunkAppended = false;
    seekAligned = false;
    if (sourceBuffer) {
      try {
        if (mediaSource && mediaSource.readyState === 'open') {
          sourceBuffer.abort();
        }
      } catch { /* ignore */ }
      sourceBuffer = null;
    }
    if (mediaSource) {
      try {
        if (mediaSource.readyState === 'open') mediaSource.endOfStream();
      } catch { /* ignore */ }
      mediaSource = null;
    }
    if (mediaSourceUrl) {
      try { URL.revokeObjectURL(mediaSourceUrl); } catch { /* ignore */ }
      mediaSourceUrl = '';
    }
  }

  function pumpQueue() {
    if (!active || !sourceBuffer || sourceBuffer.updating || !mediaSource || mediaSource.readyState !== 'open') {
      return;
    }
    if (chunkQueue.length > 0) {
      if (sourceBuffer.buffered && sourceBuffer.buffered.length > 0) {
        const cur = audio.currentTime || 0;
        const bStart = sourceBuffer.buffered.start(0);
        if (cur - bStart > 75) {
          const removeEnd = Math.max(bStart, cur - 45);
          if (removeEnd > bStart + 1) {
            try {
              sourceBuffer.remove(bStart, removeEnd);
              return;
            } catch { /* ignore */ }
          }
        }
      }
      const next = chunkQueue.shift();
      try {
        sourceBuffer.appendBuffer(next);
        if (!firstChunkAppended) {
          firstChunkAppended = true;
          if (!pausedByUser) {
            if (graph && graph.ac.state === 'suspended') graph.ac.resume().catch(() => {});
            audio.play().catch(() => {});
          }
        }
      } catch (err) {
        if (err && err.name === 'QuotaExceededError' && sourceBuffer.buffered && sourceBuffer.buffered.length > 0) {
          chunkQueue.unshift(next);
          const cur = audio.currentTime || 0;
          const start = sourceBuffer.buffered.start(0);
          const removeEnd = Math.max(start, cur - 30);
          if (removeEnd > start + 1) {
            try { sourceBuffer.remove(start, removeEnd); } catch { /* ignore */ }
          }
          return;
        }
        if (typeof onError === 'function') {
          onError(currentVideoId, (err && err.message) || 'MSE append failed');
        }
      }
      return;
    }
    if (streamEnded && !endOfStreamCalled) {
      endOfStreamCalled = true;
      try { mediaSource.endOfStream(); } catch { /* ignore */ }
    }
  }

  audio.addEventListener('play', () => {
    cancelSuspend();
    if (graph && graph.ac && graph.ac.state === 'suspended') graph.ac.resume().catch(() => {});
    syncVizLoop();
    emitState(true);
  });
  audio.addEventListener('pause', () => {
    stopVizLoop();
    scheduleSuspend();
    emitState(true);
  });
  audio.addEventListener('seeked', () => emitState(true));
  audio.addEventListener('timeupdate', () => {
    if (!active) return;
    if (abLoop && abLoop.b > abLoop.a && audio.currentTime >= abLoop.b) {
      seek(abLoop.a);
    }
    emitState(false);
  });
  audio.addEventListener('ended', () => {
    stopVizLoop();
    emitState(true);
    if (active && currentVideoId && typeof onEnded === 'function') {
      onEnded(currentVideoId);
    }
  });
  audio.addEventListener('error', () => {
    if (ignoreErrors || !active || !currentVideoId) return;
    stopVizLoop();
    const err = audio.error;
    const msg = err ? `Media error ${err.code}` : 'Audio load error';
    if (typeof onError === 'function') onError(currentVideoId, msg);
  });

  async function prepare({ videoId, meta, settings, startPaused = false, seekSec = 0 }) {
    active = true;
    ignoreErrors = true;
    teardownMse();
    audio.pause();
    audio.removeAttribute('src');
    try { audio.load(); } catch { /* ignore */ }
    ignoreErrors = false;

    currentVideoId = String(videoId || '');
    activeStreamId = 0;
    currentMeta = meta ? { ...meta } : null;
    currentLoudnessDb = null;
    knownDurationSec = Number(meta && meta.durationSec) || 0;
    pausedByUser = !!startPaused;
    seekOffsetSec = Number(seekSec) > 0 ? Number(seekSec) : 0;
    abLoop = null;
    clearFade();

    if (settings) {
      desiredVol01 = settings.volume != null ? Math.max(0, Math.min(1, Number(settings.volume))) : desiredVol01;
      desiredRate = Number(settings.playbackRate) || 1;
      audio.playbackRate = desiredRate;
    }

    const g = ensureGraph();
    await applyAudioGraphSettings(settings);
    if (pausedByUser) scheduleSuspend();
    else cancelSuspend();
    if (g && g.vol) {
      const targetGain = isMuted ? 0 : desiredVol01;
      const fadeSec = Number(currentSettings.fadeInSec) || 0;
      if (!pausedByUser && fadeSec > 0) {
        g.vol.gain.cancelScheduledValues(g.ac.currentTime);
        g.vol.gain.setValueAtTime(0.001, g.ac.currentTime);
        const steps = Math.max(4, Math.min(40, Math.round(fadeSec * 15)));
        const stepMs = Math.max(30, Math.round((fadeSec * 1000) / steps));
        let i = 0;
        fadeTimer = setInterval(() => {
          i++;
          const gain = targetGain * Math.min(1, i / steps);
          g.vol.gain.setTargetAtTime(gain, g.ac.currentTime, 0.02);
          if (i >= steps) clearFade();
        }, stepMs);
      } else {
        g.vol.gain.setTargetAtTime(targetGain, g.ac.currentTime, 0.02);
      }
    }
    emitState(true);
  }

  function handleStreamMeta(meta) {
    if (!active || !meta || meta.videoId !== currentVideoId) return;
    ignoreErrors = true;
    teardownMse();
    ignoreErrors = false;

    activeStreamId = meta.streamId;
    if (meta.duration > 0) knownDurationSec = meta.duration;
    if (meta.loudnessDb != null && Number.isFinite(Number(meta.loudnessDb))) {
      currentLoudnessDb = Number(meta.loudnessDb);
      applyAudioGraphSettings(null).catch(() => {});
    }
    if (meta.startTimeMs > 0) {
      seekOffsetSec = meta.startTimeMs / 1000;
    }

    const ms = new MediaSource();
    mediaSource = ms;
    mediaSourceUrl = URL.createObjectURL(ms);
    audio.src = mediaSourceUrl;
    audio.playbackRate = desiredRate;

    const mime = meta.mimeType || 'audio/webm; codecs="opus"';
    ms.addEventListener('sourceopen', () => {
      if (mediaSource !== ms || ms.readyState !== 'open') return;
      if (knownDurationSec > 0) {
        try { ms.duration = knownDurationSec; } catch { /* ignore */ }
      }
      try {
        const sb = ms.addSourceBuffer(mime);
        try { sb.mode = 'segments'; } catch { /* ignore */ }
        sourceBuffer = sb;
        sb.addEventListener('updateend', () => {
          if (sourceBuffer !== sb) return;
          if (!seekAligned && seekOffsetSec > 0 && sb.buffered && sb.buffered.length > 0) {
            seekAligned = true;
            const bStart = sb.buffered.start(0);
            try { audio.currentTime = Math.max(seekOffsetSec, bStart); } catch { /* ignore */ }
            seekOffsetSec = 0;
          }
          pumpQueue();
        });
        pumpQueue();
      } catch (err) {
        if (typeof onError === 'function') {
          onError(currentVideoId, (err && err.message) || `Unsupported MSE mime: ${mime}`);
        }
      }
    });
    emitState(true);
  }

  function handleStreamChunk(streamId, chunk) {
    if (!active || streamId !== activeStreamId || !chunk) return;
    const u8 = chunk instanceof Uint8Array
      ? chunk
      : new Uint8Array(chunk.buffer || chunk, chunk.byteOffset || 0, chunk.byteLength || chunk.length || 0);
    if (!u8.byteLength) return;
    chunkQueue.push(u8);
    pumpQueue();
  }

  function handleStreamEnd(streamId) {
    if (!active || streamId !== activeStreamId) return;
    streamEnded = true;
    pumpQueue();
  }

  function handleStreamError(streamId, message) {
    if (!active || (activeStreamId && streamId !== activeStreamId)) return;
    stopVizLoop();
    if (typeof onError === 'function') {
      onError(currentVideoId, message || 'Stream error', streamId);
    }
  }

  function play() {
    if (!active || !currentVideoId) return;
    pausedByUser = false;
    cancelSuspend();
    if (graph && graph.ac.state === 'suspended') graph.ac.resume().catch(() => {});
    audio.play().catch(() => {});
  }

  function pause() {
    pausedByUser = true;
    clearFade();
    audio.pause();
    scheduleSuspend();
  }

  function toggle() {
    if (!active || !currentVideoId) return;
    if (audio.paused) play();
    else pause();
  }

  function isBuffered(sec) {
    if (!sourceBuffer || !sourceBuffer.buffered) return false;
    const ranges = sourceBuffer.buffered;
    for (let i = 0; i < ranges.length; i++) {
      if (sec >= ranges.start(i) && sec <= ranges.end(i)) return true;
    }
    return false;
  }

  function seek(sec) {
    if (!active || !currentVideoId) return;
    const dur = getDurationSec();
    const s = Math.max(0, dur > 0 ? Math.min(Number(sec) || 0, dur) : (Number(sec) || 0));
    if (isBuffered(s)) {
      try { audio.currentTime = s; } catch { /* ignore */ }
      emitState(true);
    } else if (typeof onSeekStream === 'function') {
      seekOffsetSec = s;
      onSeekStream(s);
    }
  }

  function setVolume(vol01) {
    clearFade();
    desiredVol01 = Math.max(0, Math.min(1, Number(vol01) || 0));
    isMuted = false;
    if (graph && graph.vol) {
      graph.vol.gain.cancelScheduledValues(graph.ac.currentTime);
      graph.vol.gain.setTargetAtTime(desiredVol01, graph.ac.currentTime, 0.02);
    }
    emitState(true);
  }

  function toggleMute() {
    clearFade();
    isMuted = !isMuted;
    if (graph && graph.vol) {
      graph.vol.gain.cancelScheduledValues(graph.ac.currentTime);
      graph.vol.gain.setTargetAtTime(isMuted ? 0 : desiredVol01, graph.ac.currentTime, 0.02);
    }
    emitState(true);
  }

  function setRate(rate) {
    desiredRate = Math.max(0.25, Math.min(4, Number(rate) || 1));
    audio.playbackRate = desiredRate;
    emitState(true);
  }

  function setABLoop(range) {
    if (range && Number.isFinite(Number(range.a)) && Number.isFinite(Number(range.b)) && Number(range.b) > Number(range.a)) {
      abLoop = { a: Number(range.a), b: Number(range.b) };
    } else {
      abLoop = null;
    }
  }

  function fadeOut(seconds) {
    clearFade();
    const g = graph;
    if (!g || !g.vol) return;
    const secs = Math.max(0.2, Number(seconds) || 1);
    const steps = 20;
    const stepMs = Math.max(40, (secs * 1000) / steps);
    const startGain = isMuted ? 0 : desiredVol01;
    let i = 0;
    fadeTimer = setInterval(() => {
      i++;
      const t = Math.max(0, 1 - i / steps);
      g.vol.gain.setTargetAtTime(startGain * t, g.ac.currentTime, 0.02);
      if (i >= steps) clearFade();
    }, stepMs);
  }

  function stop() {
    active = false;
    ignoreErrors = true;
    activeStreamId++;
    clearFade();
    cancelSuspend();
    stopVizLoop();
    if (silenceTimer) { clearInterval(silenceTimer); silenceTimer = null; }
    audio.pause();
    teardownMse();
    audio.removeAttribute('src');
    try { audio.load(); } catch { /* ignore */ }
    currentVideoId = '';
    currentMeta = null;
    currentLoudnessDb = null;
    knownDurationSec = 0;
    abLoop = null;
    setTimeout(() => { ignoreErrors = false; }, 50);
  }

  function handleCommand(cmd) {
    if (!cmd || !cmd.type) return;
    switch (cmd.type) {
      case 'prepare': prepare(cmd); break;
      case 'play': play(); break;
      case 'pause': pause(); break;
      case 'toggle': toggle(); break;
      case 'seek': seek(cmd.sec); break;
      case 'volume': setVolume(cmd.volume); break;
      case 'mute': toggleMute(); break;
      case 'rate': setRate(cmd.rate); break;
      case 'ab-loop': setABLoop(cmd.range); break;
      case 'fade-out': fadeOut(cmd.seconds); break;
      case 'stop': stop(); break;
      case 'settings': applyAudioGraphSettings(cmd.settings); break;
    }
  }

  return {
    handleCommand,
    handleStreamMeta,
    handleStreamChunk,
    handleStreamEnd,
    handleStreamError,
    prepare,
    play,
    pause,
    toggle,
    seek,
    setVolume,
    toggleMute,
    setRate,
    setABLoop,
    applySettings: applyAudioGraphSettings,
    syncVizLoop,
    fadeOut,
    stop
  };
}
