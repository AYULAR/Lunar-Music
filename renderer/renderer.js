const $ = (id) => document.getElementById(id);
const els = {
  title: $('trackTitle'), titleInner: $('trackTitleInner'), artist: $('trackArtist'), album: $('trackAlbum'),
  art: $('art'), artFrame: $('artFrame'), artStage: $('artStage'),
  playBtn: $('playBtn'),
  seek: $('seek'), curTime: $('curTime'), durTime: $('durTime'),
  volume: $('volume'), status: $('statusText'),
  shuffleBtn: $('shuffleBtn'), repeatBtn: $('repeatBtn'),
  modeBtn: $('modeBtn'), homeBtn: $('homeBtn'), libraryBtn: $('libraryBtn'), historyBtn: $('historyBtn'), settingsBtn: $('settingsBtn'),
  playerDownloadBtn: $('playerDownloadBtn'), downloadStatus: $('downloadStatus'), playerAddBtn: $('playerAddBtn'), sleepBtn: $('sleepBtn'), sleepBtnLabel: $('sleepBtnLabel'),
  nextUp: $('nextUp'), nextUpThumb: $('nextUpThumb'), nextUpTitle: $('nextUpTitle'), nextUpArtist: $('nextUpArtist'),
  queueBtn: $('queueBtn'), lyricsBtn: $('lyricsBtn'), theaterBtn: $('theaterBtn'), speedBtn: $('speedBtn'),
  shareBtn: $('shareBtn'), abLoopBtn: $('abLoopBtn'), abLoopLabel: $('abLoopLabel'), pitchBtn: $('pitchBtn'), pitchBtnLabel: $('pitchBtnLabel'),
  trackToast: $('trackToast'), toastArt: $('toastArt'), toastTitle: $('toastTitle'), toastArtist: $('toastArtist'),
  winMin: $('winMin'), winMax: $('winMax'), winClose: $('winClose'),
  playerView: $('playerView'), playerDetails: $('playerDetails'),
  searchView: $('searchView'), searchList: $('searchList'),
  searchStatus: $('searchStatus'), searchTitle: $('searchTitle'),
  filterChips: $('filterChips'),
  pageView: $('pageView'), pageStatus: $('pageStatus'),
  pageThumb: $('pageThumb'), pageTitle: $('pageTitle'), pageSubtitle: $('pageSubtitle'), pageDescription: $('pageDescription'),
  pagePlayAll: $('pagePlayAll'), pageShuffle: $('pageShuffle'), pageSections: $('pageSections'),
  pageHero: $('pageHero'), libraryChips: $('libraryChips'),
  homeExtras: $('homeExtras'), quickPicks: $('quickPicks'),
  sidePanel: $('sidePanel'), sidePanelTitle: $('sidePanelTitle'), sidePanelClose: $('sidePanelClose'),
  sidePanelStatus: $('sidePanelStatus'), sidePanelBody: $('sidePanelBody'),
  contextMenu: $('contextMenu'), searchSuggest: $('searchSuggest'), searchInput: $('searchInput'),
  playerClose: $('playerClose'), likeBtn: $('likeBtn'), barLike: $('barLike'), miniPlayer: $('miniPlayer'),
  blurA: $('blurArtA'), blurB: $('blurArtB'),
  miniArt: $('miniArt'), miniTitle: $('miniTitle'), miniArtist: $('miniArtist'),
  miniSeekFill: $('miniSeekFill'), miniMain: $('miniMain'),
  miniPlay: $('miniPlay'), miniPrev: $('miniPrev'), miniNext: $('miniNext'),
  barShuffle: $('barShuffle'), barRepeat: $('barRepeat'), barVolume: $('barVolume'),
  barQueue: $('barQueue'), barLyrics: $('barLyrics'), barSeek: $('barSeek'), miniModeBtn: $('miniModeBtn'),
  navBack: $('navBack'), navForward: $('navForward'),
  sidebarPlaylists: $('sidebarPlaylists'), sidebarPlaylistItems: $('sidebarPlaylistItems'),
  modalOverlay: $('modalOverlay'), modalTitle: $('modalTitle'), modalBody: $('modalBody'), modalClose: $('modalClose'),
  pageManageBtn: $('pageManageBtn'), pageSaveBtn: $('pageSaveBtn'), newPlaylistBtn: $('newPlaylistBtn'), sidebarNewPlaylistBtn: $('sidebarNewPlaylistBtn'),
  mediaToggle: $('mediaToggle'),
  searchNavBtn: $('searchNavBtn'),
  stars: $('stars')
};

let duration = 0;
let seeking = false;
let mode = 'player';
let currentArtwork = '';
let currentVideoId = '';
let currentArtistId = '';
let currentAlbumId = '';
let currentTitleText = '';
let currentArtistText = '';
let currentDurationSec = 0;
let currentTimeSec = 0;
let lastStateAt = 0;
let currentRate = 1;
let isPlayingState = false;
let panelLyricsSynced = null;
let currentView = 'player';
let viewStack = [];
let lastQuery = '';
let currentFilter = 'all';
let lastLyricsId = '';
let currentSettings = null;
let lyricsManualAt = 0;
let libraryItems = [];
const savedPageScrolls = new Map();
let savedSearchScroll = 0;
let savedSearchQuery = '';
let navSeq = 0;
let panelSeq = 0;
let modalSeq = 0;
let pendingOptimisticId = '';
let pendingOptimisticAt = 0;
let settingsSaveTimer = null;
let pendingSettingsPatch = {};
function mergeSettings(next) {
  if (!next || typeof next !== 'object') return currentSettings;
  if (currentSettings && typeof currentSettings === 'object') Object.assign(currentSettings, next);
  else currentSettings = { ...next };
  return currentSettings;
}
function pageScrollKey(nav) {
  if (!nav || nav.type !== 'page') return '';
  return `${nav.kind || ''}:${nav.id || ''}`;
}

function fmt(sec) {
  if (!isFinite(sec) || sec < 0) sec = 0;
  return `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;
}

/* Decorative starfield (deterministic-ish, generated once). */
(function makeStars() {
  let seed = 42;
  const rand = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
  const frag = document.createDocumentFragment();
  for (let i = 0; i < 56; i++) {
    const s = document.createElement('i');
    s.className = 'star';
    const size = rand() < 0.85 ? 1.5 : 2.6;
    s.style.width = `${size}px`;
    s.style.height = `${size}px`;
    s.style.left = `${rand() * 100}%`;
    s.style.top = `${rand() * 100}%`;
    s.style.opacity = String(0.12 + rand() * 0.45);
    frag.appendChild(s);
  }
  els.stars.appendChild(frag);
})();

function sampleArtworkRgb(url, onRgb) {
  if (!url) return;
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.onload = () => {
    try {
      const c = document.createElement('canvas');
      c.width = 24; c.height = 24;
      const ctx = c.getContext('2d');
      ctx.drawImage(img, 0, 0, 24, 24);
      const d = ctx.getImageData(0, 0, 24, 24).data;
      let r = 0, g = 0, b = 0, n = 0;
      for (let i = 0; i < d.length; i += 16) {
        const lum = (d[i] + d[i + 1] + d[i + 2]) / 3;
        if (lum > 26 && lum < 228) { r += d[i]; g += d[i + 1]; b += d[i + 2]; n++; }
      }
      if (!n) return;
      onRgb(`${Math.round(r / n)}, ${Math.round(g / n)}, ${Math.round(b / n)}`);
    } catch { /* cross-origin sample failed; keep previous accent */ }
  };
  img.src = url;
}

function applyAccentFromArtwork(url) {
  if (currentSettings && currentSettings.accentColor) return; // manual override wins
  sampleArtworkRgb(url, (rgb) => {
    if (currentSettings && currentSettings.accentColor) return;
    const root = document.documentElement.style;
    root.setProperty('--accent-rgb', rgb);
    root.setProperty('--accent', `rgb(${rgb})`);
  });
}
const themeMedia = window.matchMedia('(prefers-color-scheme: light)');
let themeMode = 'dark';
function applyTheme(mode) {
  themeMode = mode || 'dark';
  const effective = themeMode === 'light' || (themeMode === 'system' && themeMedia.matches) ? 'light' : 'dark';
  document.body.classList.toggle('light', effective === 'light');
}
themeMedia.addEventListener('change', () => {
  if (themeMode === 'system') applyTheme('system');
});
// Reduced motion is an app setting (default off), independent of the OS.
let reduceMotionSetting = false;
function applyReduceMotion(on) {
  reduceMotionSetting = !!on;
  document.body.classList.toggle('reduced-motion', reduceMotionSetting);
  syncVizState();
  if (reduceMotionSetting && typeof hideSplash === 'function') hideSplash();
}
let visualizerSetting = true;
let vizTarget = { bass: 0, level: 0 };
let vizBarWidthRatio = 0.66;
let vizBarMaxH = 0.26;
let vizBarCount = 64;
let vizSensitivity = 1.15;
let vizResponse = 65;
let vizContrast = 1.15;
let vizCeiling = 1.0;
let vizColorMode = 'accent';
let vizStyle = 'bars';
let vizCustomColor = [192, 95, 142];
let vizSamples = [];
let vizCurrent = { bass: 0, level: 0 };
let vizRaf = null;
let vizLastT = 0;
function setVizVars(bass, level) {
  const de = document.documentElement.style;
  de.setProperty('--viz-bass', bass.toFixed(3));
  de.setProperty('--viz-level', level.toFixed(3));
}
function vizLoop() {
  vizRaf = requestAnimationFrame(vizLoop);
  const now = performance.now();
  const dt = vizLastT ? Math.min(100, now - vizLastT) : 16;
  vizLastT = now;
  const k = 1 - Math.exp(-dt / 90);
  vizCurrent.bass += (vizTarget.bass - vizCurrent.bass) * k;
  vizCurrent.level += (vizTarget.level - vizCurrent.level) * k;
  setVizVars(vizCurrent.bass, vizCurrent.level);
  if (document.body.classList.contains('expanded') && !document.body.classList.contains('closing')) {
    sizeVizCanvas();
    drawVizCanvas(dt);
  }
}
function syncVizState() {
  const active = visualizerSetting && !reduceMotionSetting && document.body.classList.contains('expanded');
  document.body.classList.toggle('viz-on', visualizerSetting && !reduceMotionSetting);
  if (active) {
    if (!vizRaf) vizLoop();
  } else {
    if (vizRaf) cancelAnimationFrame(vizRaf);
    vizRaf = null;
    if (!visualizerSetting || reduceMotionSetting) {
      vizTarget = { bass: 0, level: 0 };
      vizCurrent = { bass: 0, level: 0 };
      vizSamples.length = 0;
      setVizVars(0, 0);
    }
  }
}
function applyVisualizer(on) {
  visualizerSetting = !!on;
  syncVizState();
}
function applyUnofficialNote(on) {
  document.body.classList.toggle('hide-unofficial', !on);
}
function applyAmbientClock(on) {
  document.body.classList.toggle('hide-clock', !on);
}
function applyMoonPhase(on) {
  document.body.classList.toggle('hide-moon', !on);
}
function applyVizIntensity(v) {
  const n = Number(v);
  document.documentElement.style.setProperty('--viz-alpha', Number.isFinite(n) ? String(n) : '0.8');
}
function applyVizBars(w, h, count) {
  const wn = Number(w), hn = Number(h), cn = Number(count);
  if (Number.isFinite(wn)) vizBarWidthRatio = Math.max(0.1, Math.min(1, wn));
  if (Number.isFinite(hn)) vizBarMaxH = Math.max(0.05, Math.min(0.6, hn));
  if (Number.isFinite(cn) && [16, 32, 64].includes(cn)) vizBarCount = cn;
}
function applyVizParams(st) {
  if (!st) return;
  const s = Number(st.vizSensitivity), r = Number(st.vizResponse), c = Number(st.vizContrast), ce = Number(st.vizCeiling);
  if (Number.isFinite(s)) vizSensitivity = Math.max(0.3, Math.min(3, s));
  if (Number.isFinite(r)) vizResponse = Math.max(0, Math.min(100, r));
  if (Number.isFinite(c)) vizContrast = Math.max(0.6, Math.min(2.2, c));
  if (Number.isFinite(ce)) vizCeiling = Math.max(0.3, Math.min(3.0, ce));
  if (st.vizColorMode === 'gaming' || st.vizColorMode === 'accent' || st.vizColorMode === 'custom') vizColorMode = st.vizColorMode;
  if (st.vizStyle === 'wave' || st.vizStyle === 'bars') vizStyle = st.vizStyle;
  const rgb = parseHexRgb(st.vizCustomColor);
  if (rgb) vizCustomColor = rgb;
}
const VIZ_BANDS = 48;
function vizResample(src) {
  const out = new Float32Array(VIZ_BANDS);
  if (!src || !src.length) return out;
  for (let i = 0; i < VIZ_BANDS; i++) {
    const pos = (i / (VIZ_BANDS - 1)) * (src.length - 1);
    const lo = Math.floor(pos);
    const hi = Math.min(src.length - 1, lo + 1);
    out[i] = src[lo] + (src[hi] - src[lo]) * (pos - lo);
  }
  return out;
}
window.lunar.onVisualizer((lv) => {
  if (!visualizerSetting || reduceMotionSetting || !lv) return;
  const bands = vizResample(lv.bands || []);
  vizSamples.push({ bands, at: performance.now() });
  if (vizSamples.length > 2) vizSamples.splice(0, vizSamples.length - 2);
  vizTarget.bass = (bands[0] + bands[1] + bands[2] + bands[3]) / 4;
  let sum = 0;
  for (let i = 0; i < bands.length; i++) sum += bands[i];
  vizTarget.level = sum / bands.length;
});
const vizCanvas = document.getElementById('vizCanvas');
const vizCtx = vizCanvas ? vizCanvas.getContext('2d') : null;
let vizBandCurrent = new Float32Array(VIZ_BANDS);
let vizSmooth = new Float32Array(VIZ_BANDS);
// cava core state (cavacore.c): gravity fall, integral memory, peak.
let vizMem = new Float32Array(VIZ_BANDS);
let vizPeak = new Float32Array(VIZ_BANDS);
let vizFall = new Float32Array(VIZ_BANDS);
let vizPrevOut = new Float32Array(VIZ_BANDS);
let vizAutosens = 1;
let vizSensInit = true;
let vizParticles = [];
let vizCanvasW = 0;
let vizCanvasH = 0;
function sizeVizCanvas() {
  if (!vizCanvas) return;
  const dpr = Math.min(1.5, window.devicePixelRatio || 1);
  vizCanvasW = Math.floor(window.innerWidth * dpr);
  vizCanvasH = Math.floor(window.innerHeight * dpr);
  if (vizCanvas.width !== vizCanvasW || vizCanvas.height !== vizCanvasH) {
    vizCanvas.width = vizCanvasW;
    vizCanvas.height = vizCanvasH;
  }
}
window.addEventListener('resize', sizeVizCanvas);
function rgbToHsl([r, g, b]) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const d = max - min;
  const l = (max + min) / 2;
  const s = d === 0 ? 0 : (l > 0.5 ? d / (2 - max - min) : d / (max + min));
  let h = 0;
  if (d !== 0) {
    if (max === r) h = ((g - b) / d + (g < b ? 6 : 0));
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
  }
  return [h, s, l];
}
function hslToRgb(h, s, l) {
  h = (((h % 360) + 360) % 360) / 360;
  if (s === 0) { const v = Math.round(l * 255); return [v, v, v]; }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const f = (t) => {
    let tt = t;
    if (tt < 0) tt += 1;
    if (tt > 1) tt -= 1;
    if (tt < 1 / 6) return p + (q - p) * 6 * tt;
    if (tt < 1 / 2) return q;
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
    return p;
  };
  return [Math.round(f(h + 1 / 3) * 255), Math.round(f(h) * 255), Math.round(f(h - 1 / 3) * 255)];
}
function drawVizCanvas(dtMs) {
  if (!vizCtx || !vizCanvasW) return;
  const dt = dtMs || 16;
  const now = performance.now();
  const resp = vizResponse / 100;
  // cava core (cavacore.c), run per frame on the interpolated input:
  // gravity fall (peak hangs, then drops quadratically), integral
  // smoothing, and autosens that backs off while anything overshoots
  // the sensitivity ceiling and creeps up while there's headroom.
  {
    const fps = Math.max(1, 1000 / Math.max(1, dt));
    const framerateMod = 66 / fps;
    const nr = 0.77;
    const gravityMod = Math.pow(framerateMod, 2.5) * 2 / nr * (0.6 + 1.2 * resp);
    const integralMod = Math.pow(framerateMod, 0.1);
    const clipLevel = (0.75 + 0.35 * vizSensitivity) * vizCeiling;
    let s0 = null, s1 = null, t = 1, span = 1;
    if (vizSamples.length) {
      s1 = vizSamples[vizSamples.length - 1];
      s0 = vizSamples.length > 1 ? vizSamples[vizSamples.length - 2] : s1;
      span = Math.max(8, s1.at - s0.at);
      t = Math.min(1, Math.max(0, (now - s1.at) / span));
    }
    let overshoot = false;
    let bassSum = 0, levelSum = 0;
    for (let i = 0; i < VIZ_BANDS; i++) {
      const rawIn = s1 ? s0.bands[i] + (s1.bands[i] - s0.bands[i]) * t : vizBandCurrent[i];
      const scaled = Math.pow(Math.max(0, rawIn), vizContrast) * vizAutosens;
      let out;
      if (scaled < vizPrevOut[i]) {
        out = vizPeak[i] * (1 - vizFall[i] * vizFall[i] * gravityMod);
        if (out < 0) out = 0;
        vizFall[i] += 0.028 * (dt / 16.667);
      } else {
        vizPeak[i] = scaled;
        vizFall[i] = 0;
        out = scaled;
      }
      vizPrevOut[i] = out;
      out = vizMem[i] * nr / integralMod + out;
      vizMem[i] = out;
      if (out > clipLevel) overshoot = true;
      const clipped = Math.min(vizCeiling, out);
      vizBandCurrent[i] = clipped;
      levelSum += clipped;
      if (i < 4) bassSum += clipped;
    }
    if (overshoot) {
      vizAutosens *= (1 - 0.02 * framerateMod);
      vizSensInit = false;
    } else {
      vizAutosens *= (1 + (vizSensInit ? 0.1 : 0.001) * framerateMod);
    }
    vizAutosens = Math.max(0.02, Math.min(30, vizAutosens));
    vizSmooth.set(vizBandCurrent);
    vizTarget.bass = Math.min(1, bassSum / 4);
    vizTarget.level = Math.min(1, levelSum / VIZ_BANDS);
  }
  const rgb = document.documentElement.style.getPropertyValue('--accent-rgb') || '167, 139, 250';
  const ctx = vizCtx;
  ctx.clearRect(0, 0, vizCanvasW, vizCanvasH);
  const dpr = Math.min(1.5, window.devicePixelRatio || 1);
  const sideEl = document.getElementById('sidebar');
  const left = Math.round((sideEl ? sideEl.getBoundingClientRect().right : 0) * dpr);
  const availW = Math.max(0, vizCanvasW - left);
  // cava-style bars: bottom-anchored rounded bars, one per log band,
  // vertical accent gradient. The shared pipeline (48 log bands,
  // slow autosens in the guest, sample interpolation + dt smoothing,
  // soft-knee shaping here) keeps spectral shape and dynamics —
  // none of the pegged, flat-topped "box" look.
  const maxH = vizCanvasH * vizBarMaxH;
  const idle = 1 - vizCurrent.level;
  const bars = vizBarCount;
  const slot = availW / bars;
  const bw = Math.max(2, slot * vizBarWidthRatio);
  const partsRgb = vizColorMode === 'gaming'
    ? hslToRgb((now * 0.045) % 360, 0.85, 0.6)
    : vizColorMode === 'custom'
      ? vizCustomColor
      : rgb.split(',').map((s) => parseInt(s.trim(), 10) || 0);
  const [baseHue, baseSat, baseLight] = rgbToHsl(partsRgb);
  const isGaming = vizColorMode === 'gaming';
  const gBot = isGaming
    ? hslToRgb(baseHue, 1, 0.5)
    : hslToRgb(baseHue, Math.min(1, Math.max(baseSat * 1.3, 0.5)), baseLight * 0.55);
  const gMid = isGaming
    ? hslToRgb(baseHue + 45, 1, 0.55)
    : hslToRgb(baseHue, Math.min(1, Math.max(baseSat * 1.2, 0.42)), Math.min(0.72, baseLight * 1.05));
  const gTop = isGaming
    ? hslToRgb(baseHue + 90, 1, 0.65)
    : hslToRgb(baseHue + 38, Math.min(1, Math.max(baseSat, 0.4)), Math.min(0.82, baseLight + 0.22));
  const grad = ctx.createLinearGradient(0, vizCanvasH, 0, vizCanvasH - maxH);
  grad.addColorStop(0, `rgba(${gBot[0]}, ${gBot[1]}, ${gBot[2]}, ${isGaming ? '.95' : '.9'})`);
  grad.addColorStop(0.55, `rgba(${gMid[0]}, ${gMid[1]}, ${gMid[2]}, ${isGaming ? '.75' : '.6'})`);
  grad.addColorStop(1, `rgba(${gTop[0]}, ${gTop[1]}, ${gTop[2]}, ${isGaming ? '.55' : '.45'})`);
    ctx.fillStyle = grad;
  if (vizStyle === 'wave') {
    const pts = [];
    for (let i = 0; i < bars; i++) {
      const breathe = 0.016 + 0.011 * Math.sin(now * 0.0011 + i * 0.42);
      const pos = (i / Math.max(1, bars - 1)) * (VIZ_BANDS - 1);
      const loI = Math.floor(pos);
      const hiI = Math.min(VIZ_BANDS - 1, loI + 1);
      const bandV = vizSmooth[loI] + (vizSmooth[hiI] - vizSmooth[loI]) * (pos - loI);
      const v = Math.min(vizCeiling, Math.max(0, bandV) + breathe * idle);
      pts.push({ x: left + (availW * i) / Math.max(1, bars - 1), y: vizCanvasH - Math.max(2, v * maxH) });
    }
    const traceWave = (arr, close) => {
      const p = (idx) => arr[Math.max(0, Math.min(arr.length - 1, idx))];
      ctx.beginPath();
      ctx.moveTo(arr[0].x, arr[0].y);
      for (let i = 0; i < arr.length - 1; i++) {
        const p0 = p(i - 1), p1 = p(i), p2 = p(i + 1), p3 = p(i + 2);
        ctx.bezierCurveTo(
          p1.x + (p2.x - p0.x) / 6, p1.y + (p2.y - p0.y) / 6,
          p2.x - (p3.x - p1.x) / 6, p2.y - (p3.y - p1.y) / 6,
          p2.x, p2.y
        );
      }
      if (close) {
        ctx.lineTo(arr[arr.length - 1].x, vizCanvasH);
        ctx.lineTo(arr[0].x, vizCanvasH);
        ctx.closePath();
      }
    };
    traceWave(pts, true);
    ctx.fill();
    const crestGrad = ctx.createLinearGradient(left, 0, left + availW, 0);
    const cA = hslToRgb(baseHue, Math.min(1, Math.max(baseSat * 1.2, 0.45)), Math.min(0.75, baseLight * 1.05));
    const cB = hslToRgb(baseHue + 55, Math.min(1, Math.max(baseSat * 1.15, 0.45)), 0.6);
    const cC = hslToRgb(baseHue + 110, Math.min(1, Math.max(baseSat * 1.1, 0.45)), Math.min(0.8, baseLight + 0.15));
    crestGrad.addColorStop(0, `rgba(${cA[0]}, ${cA[1]}, ${cA[2]}, .85)`);
    crestGrad.addColorStop(0.55, `rgba(${cB[0]}, ${cB[1]}, ${cB[2]}, .8)`);
    crestGrad.addColorStop(1, `rgba(${cC[0]}, ${cC[1]}, ${cC[2]}, .75)`);
    traceWave(pts, false);
    ctx.strokeStyle = crestGrad;
    ctx.lineWidth = Math.max(1.5, vizCanvasW * 0.0016);
    ctx.lineJoin = 'round';
    ctx.stroke();
  } else {
ctx.fillStyle = grad;
  for (let i = 0; i < bars; i++) {
    const breathe = 0.016 + 0.011 * Math.sin(now * 0.0011 + i * 0.42);
    const pos = (i / (bars - 1)) * (VIZ_BANDS - 1);
    const loI = Math.floor(pos);
    const hiI = Math.min(VIZ_BANDS - 1, loI + 1);
    const bandV = vizSmooth[loI] + (vizSmooth[hiI] - vizSmooth[loI]) * (pos - loI);
    const v = Math.min(vizCeiling, Math.max(0, bandV) + breathe * idle);
    const h = Math.max(2, v * maxH);
    const x = left + i * slot + (slot - bw) / 2;
    const y = vizCanvasH - h;
    // Bars penetrate through the bottom edge: extending the rect below
    // the canvas puts the rounded bottom corners off-screen, so only
    // the rounded tops are visible.
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(x, y, bw, h + bw, Math.min(bw / 2, 6 * dpr));
    else ctx.rect(x, y, bw, h + bw);
    ctx.fill();
    // Frequency hue ramp: tint toward a hue-rotated accent across the
    // spectrum (bass near accent, treble shifted) for richer color.
    const tintRgb = isGaming
      ? hslToRgb(baseHue + (i / Math.max(1, bars - 1)) * 110, 1, 0.55)
      : hslToRgb(baseHue + (i / Math.max(1, bars - 1)) * 110, Math.min(1, Math.max(baseSat * 1.2, 0.55)), 0.55);
    ctx.fillStyle = `rgba(${tintRgb[0]}, ${tintRgb[1]}, ${tintRgb[2]}, ${isGaming ? '.35' : '.28'})`;
    ctx.fill();
    ctx.fillStyle = grad;
  }
  }
  // Slow drifting dust motes (ambient second-screen feel), dt-based so
  // their speed no longer depends on the frame rate.
  if (!vizParticles.length) {
    for (let i = 0; i < 30; i++) {
      vizParticles.push({
        fx: Math.random(),
        y: Math.random() * vizCanvasH,
        r: (0.7 + Math.random() * 1.3) * dpr,
        s: (5 + Math.random() * 13) * dpr,
        ph: Math.random() * Math.PI * 2
      });
    }
  }
  const nowSec = now / 1000;
  for (const p of vizParticles) {
    p.y -= p.s * (dt / 1000);
    if (p.y < -4) { p.y = vizCanvasH + 4; p.fx = Math.random(); }
    const tw = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(nowSec * 0.9 + p.ph));
    const sway = Math.sin(nowSec * 0.4 + p.ph) * 6 * dpr;
    ctx.fillStyle = `rgba(${rgb}, ${(0.2 * tw).toFixed(3)})`;
    ctx.beginPath();
    ctx.arc(left + p.fx * availW + sway, p.y, p.r, 0, Math.PI * 2);
    ctx.fill();
  }
}
const ambientTimeEl = document.getElementById('ambientTime');
const ambientDateEl = document.getElementById('ambientDate');
function updateAmbientClock() {
  if (!ambientTimeEl) return;
  const d = new Date();
  ambientTimeEl.textContent = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  if (ambientDateEl) {
    ambientDateEl.textContent = d.toLocaleDateString('ja-JP', { month: 'long', day: 'numeric', weekday: 'short' });
  }
}
updateAmbientClock();
setInterval(updateAmbientClock, 5000);
function setRepeatMode(btn, label) {
  if (!btn) return;
  const text = label || '';
  const mode = /one|1\s*曲|この曲/i.test(text) ? 'one' : (/all|すべて|全曲/i.test(text) ? 'all' : 'off');
  btn.classList.toggle('active', mode !== 'off');
  btn.classList.toggle('rep-one', mode === 'one');
  btn.classList.toggle('rep-all', mode === 'all');
  btn.title = mode === 'one' ? '1曲リピート' : mode === 'all' ? 'すべてリピート' : 'リピート';
}
function repeatModeOf(btn) {
  if (!btn) return 'off';
  if (btn.classList.contains('rep-one')) return 'one';
  if (btn.classList.contains('rep-all')) return 'all';
  return 'off';
}
// Optimistic repeat: advance the UI immediately, then let the next
// real state packet confirm (or correct) it.
function cycleRepeatOptimistic() {
  const cur = repeatModeOf(els.repeatBtn);
  const next = cur === 'off' ? 'all' : cur === 'all' ? 'one' : 'off';
  const label = next === 'one' ? 'Repeat one' : next === 'all' ? 'Repeat all' : 'Repeat off';
  setRepeatMode(els.repeatBtn, label);
  setRepeatMode(els.barRepeat, label);
  window.lunar.repeat();
}
function applyLyricsSize(px) {
  const v = Math.max(12, Math.min(22, Number(px) || 15));
  document.documentElement.style.setProperty('--lyrics-size', `${v}px`);
}
function parseHexRgb(hex) {
  if (!hex || !/^#[0-9a-f]{6}$/i.test(hex)) return null;
  return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
}
function applyManualAccent(hex) {
  const rgb = parseHexRgb(hex);
  if (!rgb) return;
  const [r, g, b] = rgb;
  const root = document.documentElement.style;
  root.setProperty('--accent-rgb', `${r}, ${g}, ${b}`);
  root.setProperty('--accent', `rgb(${r}, ${g}, ${b})`);
}

let activeBlur = els.blurA;
const rejectedArtUrls = new Set();
let currentArtVideoId = '';
function ytimgDowngrade(url) {
  if (/\/maxresdefault\.jpg/.test(url)) return url.replace('/maxresdefault.jpg', '/sddefault.jpg');
  if (/\/sddefault\.jpg/.test(url)) return url.replace('/sddefault.jpg', '/hqdefault.jpg');
  return '';
}
function showArtworkUrl(url) {
  currentArtwork = url;
  document.body.classList.add('has-art');
  els.art.src = url;
  applyAccentFromArtwork(url);
  setBlurArtwork(url);
}
function rejectArtwork(bad) {
  if (bad) rejectedArtUrls.add(bad);
  const down = bad ? ytimgDowngrade(bad) : '';
  if (down && !rejectedArtUrls.has(down)) { showArtworkUrl(down); return; }
  if (optimisticThumbUrl && optimisticThumbForId && optimisticThumbForId === currentArtVideoId && !rejectedArtUrls.has(optimisticThumbUrl)) { showArtworkUrl(optimisticThumbUrl); return; }
  currentArtwork = '';
  els.art.removeAttribute('src');
  document.body.classList.remove('has-art');
}
els.art.addEventListener('load', () => {
  // i.ytimg.com serves a 120x90 "three dots" placeholder for missing
  // thumbnail sizes; never let it stand in for real artwork.
  const img = els.art;
  if (img.naturalWidth === 120 && img.naturalHeight === 90) {
    rejectArtwork(img.src);
    return;
  }
  if (img.naturalWidth > 0 && img.naturalHeight > 0) {
    // Frame follows the actual image aspect so object-fit: cover
    // never crops the thumbnail (4:3 thumbs included).
    els.artStage.style.setProperty('--art-aspect', `${img.naturalWidth} / ${img.naturalHeight}`);
    document.body.classList.toggle('video-track', img.naturalWidth / img.naturalHeight > 1.2);
  }
});
els.art.addEventListener('error', () => {
  if (els.art.src) rejectArtwork(els.art.src);
});
function setBlurArtwork(url) {
  const next = activeBlur === els.blurA ? els.blurB : els.blurA;
  next.src = url;
  next.classList.add('active');
  activeBlur.classList.remove('active');
  activeBlur = next;
}

let abLoop = null;
function updateSeekFill(pct) {
  let bg;
  if (abLoop && duration > 0) {
    const aPct = Math.min(100, Math.max(0, (abLoop.a / duration) * 100));
    const bPct = abLoop.b != null ? Math.min(100, Math.max(0, (abLoop.b / duration) * 100)) : 100;
    const clampPct = Math.min(100, Math.max(0, pct));
    const segColor = document.body.classList.contains('light') ? 'rgba(var(--accent-rgb),.65)' : 'rgba(var(--accent-rgb),.45)';
    const pts = [...new Set([0, 100, clampPct, aPct, bPct])].sort((x, y) => x - y);
    const stops = [];
    for (let i = 0; i < pts.length - 1; i++) {
      const from = pts[i], to = pts[i + 1];
      const mid = (from + to) / 2;
      const color = mid <= clampPct ? 'var(--accent)'
        : (mid >= aPct && mid <= bPct ? segColor : 'var(--seek-track)');
      stops.push(`${color} ${from}% ${to}%`);
    }
    bg = `linear-gradient(90deg, ${stops.join(', ')})`;
  } else {
    bg = `linear-gradient(90deg, var(--accent) ${pct}%, var(--seek-track) ${pct}%)`;
  }
  els.seek.style.setProperty('--seek-fill', bg);
}

/* ---------------- view navigation ---------------- */
const VIEWS = { search: els.searchView, page: els.pageView };
let currentNav = { type: 'player' };
let panelType = '';
let forwardStack = [];
let expandedMedia = 'song';
let currentTrackKind = 'song';
let optimisticThumbUrl = '';
let optimisticThumbForId = '';
let lastStateArtwork = '';
let pendingOptimisticKind = '';
let panelLyricsLines = [];
let lastActiveLineIdx = -1;
function setNav(name) {
  document.querySelectorAll('.nav-item').forEach((b) => {
    b.classList.toggle('active', b.dataset.nav === name);
  });
}
let expandedCloseTimer = null;
function syncTheaterBtn() {
  const on = document.body.classList.contains('theater');
  if (els.theaterBtn) {
    els.theaterBtn.classList.toggle('active', on);
    els.theaterBtn.title = on ? 'シアターモードを終了 (T)' : 'シアターモード (T)';
  }
}
let theaterCameFromExpanded = true;
function toggleTheater(force) {
  const wasOn = document.body.classList.contains('theater');
  const on = force !== undefined ? force : !wasOn;
  if (on) {
    // Remember where theater was entered from: exiting returns there
    // (expanded player, or the browse/search view underneath it).
    theaterCameFromExpanded = document.body.classList.contains('expanded');
    if (!theaterCameFromExpanded) openExpanded();
    document.body.classList.toggle('theater', true);
    syncTheaterBtn();
    requestAnimationFrame(updateTheaterTitleScroll);
    return;
  }
  if (wasOn && !theaterCameFromExpanded) {
    // Keep the theater layout during the close fade so the expanded
    // layout never flashes; closeExpanded removes both classes after.
    closeExpanded();
    setTimeout(updateTheaterTitleScroll, 260);
    return;
  }
  document.body.classList.toggle('theater', false);
  syncTheaterBtn();
  requestAnimationFrame(updateTheaterTitleScroll);
}
function openExpanded() {
  if (expandedCloseTimer) { clearTimeout(expandedCloseTimer); expandedCloseTimer = null; }
  document.body.classList.remove('closing');
  document.body.classList.add('expanded');
  syncVizState();
  window.lunar.setVizActive(true).catch(() => {});
  if (currentTrackKind === 'video') setTimeout(() => setVideoMode(true), 60);
}
function closeExpanded() {
  if (!document.body.classList.contains('expanded') || document.body.classList.contains('closing')) return;
  document.body.classList.add('closing');
  window.lunar.setVizActive(false).catch(() => {});
  const dur = reduceMotionSetting ? 0 : 190;
  expandedCloseTimer = setTimeout(() => {
    expandedCloseTimer = null;
    document.body.classList.remove('expanded', 'closing', 'theater');
    syncTheaterBtn();
    syncVizState();
    if (expandedMedia === 'video') setVideoMode(false);
  }, dur);
}
function toggleExpanded() {
  if (document.body.classList.contains('expanded')) closeExpanded();
  else openExpanded();
}
function setTrackTitle(text) {
  els.titleInner.textContent = text;
  els.titleInner.dataset.text = text;
  requestAnimationFrame(updateTheaterTitleScroll);
}
// Theater title is a single fixed-height line; titles wider than
// the box marquee horizontally instead of changing layout.
function updateTheaterTitleScroll() {
  const inner = els.titleInner;
  if (!inner || !els.title) return;
  const clear = () => {
    inner.classList.remove('title-scroll');
    inner.style.removeProperty('--title-scroll-dist');
    inner.style.animationDuration = '';
    inner.removeAttribute('aria-hidden');
    els.title.removeAttribute('aria-label');
    delete inner.dataset.titleScrollDist;
    delete inner.dataset.titleScrollText;
  };
  const text = inner.dataset.text || inner.textContent;
  inner.dataset.text = text;
  if (!document.body.classList.contains('theater') || reduceMotionSetting) { clear(); return; }
  const boxW = els.title.clientWidth;
  // The scrolling copy is duplicated via ::after (data-text), so the
  // loop distance is one copy plus the gap between copies: at the loop
  // point the second copy sits exactly where the first started.
  const gapPx = (parseFloat(getComputedStyle(inner).fontSize) || 16) * 2.5;
  const copyW = inner.classList.contains('title-scroll')
    ? (inner.scrollWidth - gapPx) / 2
    : inner.scrollWidth;
  if (!boxW || copyW - boxW - 2 <= 4) { clear(); return; }
  const loopDist = copyW + gapPx;
  // State packets repeat the same title frequently; don't restart
  // the marquee for an unchanged title/box combination.
  const distKey = String(Math.round(loopDist));
  if (inner.classList.contains('title-scroll')
      && inner.dataset.titleScrollDist === distKey
      && inner.dataset.titleScrollText === text) return;
  inner.classList.remove('title-scroll');
  void inner.offsetWidth;
  inner.style.setProperty('--title-scroll-dist', loopDist + 'px');
  inner.style.animationDuration = Math.max(7, loopDist / 42) + 's';
  inner.dataset.titleScrollDist = distKey;
  inner.dataset.titleScrollText = text;
  inner.setAttribute('aria-hidden', 'true');
  els.title.setAttribute('aria-label', text);
  inner.classList.add('title-scroll');
}
window.addEventListener('resize', () => requestAnimationFrame(updateTheaterTitleScroll));
function setView(name) {
  if (name === 'player') { openExpanded(); return; }
  closeExpanded();
  if (currentView === 'page') {
    const key = pageScrollKey(currentNav);
    if (key) savedPageScrolls.set(key, els.pageSections.scrollTop);
  }
  if (currentView === 'search') {
    savedSearchScroll = els.searchList.scrollTop;
    savedSearchQuery = lastQuery;
  }
  currentView = name;
  document.body.classList.toggle('browsing', true);
  if (name === 'search') setNav('search');
  for (const [key, el] of Object.entries(VIEWS)) el.hidden = key !== name;
  if (expandedMedia === 'video') setVideoMode(false);
  updateNavButtons();
}
function setVideoMode(on) {
  // Disabled: the guest song stream carries no video track until the
  // player-page video toggle (inside shadow DOM) is activated; forcing
  // that from the hidden engine proved unreliable. Artwork-only for now.
  if (on) return;
  expandedMedia = 'song';
  els.mediaToggle.querySelectorAll('button').forEach((b) => {
    b.classList.toggle('active', b.dataset.media === expandedMedia);
  });
  window.lunar.setVideoMode(on);
}
function pushCurrentNav() {
  viewStack.push({ ...currentNav });
  forwardStack = [];
  updateNavButtons();
}
function updateNavButtons() {
  els.navBack.disabled = !viewStack.length;
  els.navForward.disabled = !forwardStack.length;
}
function forwardView() {
  const nxt = forwardStack.pop();
  if (!nxt) return;
  viewStack.push({ ...currentNav });
  restoreNav(nxt);
  updateNavButtons();
}
async function restoreNav(entry) {
  if (!entry || entry.type === 'player') {
    currentNav = { type: 'player' };
    setView('player');
    return;
  }
  if (entry.type === 'search') {
    currentNav = { ...entry };
    setView('search');
    if (entry.query) {
      els.searchTitle.textContent = `「${entry.query}」の検索結果`;
      doSearch(entry.query, entry.filter || 'all');
    }
    return;
  }
  if (entry.type === 'page') {
    const factories = {
      home: () => window.lunar.getHome(),
      library: () => window.lunar.getLibrary(),
      history: () => window.lunar.getHistory(),
      artist: () => window.lunar.openArtist(entry.id),
      album: () => window.lunar.openAlbum(entry.id),
      playlist: () => window.lunar.openPlaylist(entry.id),
      queue: () => window.lunar.getQueue(entry.id),
      settings: async () => {
        const st = await window.lunar.getSettings().catch(() => null);
        mergeSettings(st);
        return { ok: true, page: { title: '設定', subtitle: '', thumbnail: '', kind: 'settings', sections: [] } };
      }
    };
    const titles = {
      home: greeting(), library: 'ライブラリ', history: '履歴', settings: '設定',
      artist: 'アーティスト', album: 'アルバム', playlist: 'プレイリスト', queue: 'Up next'
    };
    await openPage(titles[entry.kind] || entry.title || '', factories[entry.kind] || factories.home, { kind: entry.kind, id: entry.id, push: false });
  }
}
function backView() {
  if (document.body.classList.contains('expanded')) { closeExpanded(); return; }
  const prev = viewStack.pop();
  if (prev) {
    forwardStack.push({ ...currentNav });
    restoreNav(prev);
    updateNavButtons();
  } else openPage(greeting(), () => window.lunar.getHome(), { kind: 'home', push: false });
}
function goPlayer() {
  if (document.body.classList.contains('closing')) openExpanded();
  else if (document.body.classList.contains('expanded')) closeExpanded();
  else openExpanded();
}

/* ---------------- rows & pages ---------------- */
function hiResThumb(url, size = 1200) {
  if (!url) return url;
  if (/i\.ytimg\.com\//.test(url)) {
    // sddefault is the safe ceiling: maxresdefault is missing for many
    // videos and YouTube answers with a 120x90 placeholder image.
    return url.replace(/\/(mqdefault|hqdefault|sddefault|default)\.jpg/, '/sddefault.jpg');
  }
  return url.replace(/=([sw])\d+(?:-h\d+)?/, (m, kind) => (kind === 's' ? `=s${size}` : `=w${size}-h${size}`));
}
function optimisticPlay(item) {
  if (!item || !item.id) return;
  clearABLoop();
  currentVideoId = item.id;
  pendingOptimisticId = item.id;
  pendingOptimisticAt = Date.now();
  pendingOptimisticKind = item.kind || 'song';
  currentTrackKind = pendingOptimisticKind;
  document.body.classList.toggle('video-track', pendingOptimisticKind === 'video');
  const artistText = (item.subtitle || '').split(' • ')[0] || item.artist || '';
  if (item.title) { els.miniTitle.textContent = item.title; setTrackTitle(item.title); }
  if (artistText) { els.miniArtist.textContent = artistText; els.artist.textContent = artistText; }
  els.album.textContent = item.album || '';
  els.seek.value = 0;
  updateSeekFill(0);
  els.curTime.textContent = '0:00';
  els.miniSeekFill.style.width = '0%';
  // Stop the progress interpolation from advancing along the OLD track
  // while the new one loads: reset the timebase until fresh state arrives.
  const durParts = String(item.duration || '').split(':').map(Number);
  const itemDur = durParts.length && durParts.every((n) => isFinite(n)) ? durParts.reduce((a, b) => a * 60 + b, 0) : 0;
  currentTimeSec = 0;
  currentDurationSec = itemDur;
  duration = itemDur;
  lastStateAt = Date.now();
  isPlayingState = false;
  els.durTime.textContent = fmt(itemDur);
  optimisticThumbForId = item.id;
  els.artStage.style.removeProperty('--art-aspect');
  currentArtVideoId = item.id;
  optimisticThumbUrl = item.thumbnail ? hiResThumb(item.thumbnail) : '';
  if (item.thumbnail) {
    els.miniArt.src = item.thumbnail;
    // Provisional artwork shows instantly in the expanded frame. For
    // video tracks the same full-frame image is kept after loading, so
    // nothing changes size or crop when the real artwork arrives.
    currentArtwork = optimisticThumbUrl;
    els.art.src = optimisticThumbUrl;
    document.body.classList.add('has-art');
    applyAccentFromArtwork(optimisticThumbUrl);
    setBlurArtwork(optimisticThumbUrl);
  } else {
    currentArtwork = '';
    els.art.removeAttribute('src');
    document.body.classList.remove('has-art');
  }
  document.body.classList.add('playing');
  els.status.textContent = '読み込み中';
  document.querySelectorAll('.search-row.current, .card-item.current').forEach((el) => el.classList.remove('current'));
  document.querySelectorAll(`[data-vid="${CSS.escape(item.id)}"]`).forEach((el) => el.classList.add('current'));
}

function openItem(item) {
  if (!item) return;
  if (item.kind === 'song' || item.kind === 'video') {
    // Stay on the current view; only the bottom player bar updates.
    // The expanded player opens only when the bar/artwork is clicked.
    optimisticPlay(item);
    window.lunar.playVideo(item.id, item.playlistId || '', serializeQueueItem(item));
  } else if (item.kind === 'artist') {
    openPage('アーティスト', () => window.lunar.openArtist(item.id), { kind: 'artist', id: item.id });
  } else if (item.kind === 'album') {
    openPage('アルバム', () => window.lunar.openAlbum(item.id), { kind: 'album', id: item.id });
  } else if (item.kind === 'playlist') {
    openPage('プレイリスト', () => window.lunar.openPlaylist(item.id), { kind: 'playlist', id: item.id });
  }
}

function makeMenuButton(item) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'row-menu-btn';
  b.title = 'メニュー';
  b.setAttribute('aria-label', 'メニュー');
  b.innerHTML = '<svg viewBox="0 0 24 24"><circle cx="12" cy="5" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="12" cy="19" r="2"/></svg>';
  b.addEventListener('click', (e) => {
    e.stopPropagation();
    openContextMenu(item, b);
  });
  return b;
}

function serializeQueueItem(item) {
  return {
    kind: item.kind || 'song', id: item.id, title: item.title || '',
    subtitle: item.subtitle || '', duration: item.duration || '',
    thumbnail: item.thumbnail || '', playlistId: item.playlistId || '',
    artistId: item.artistId || '', albumId: item.albumId || ''
  };
}

function hideContextMenu() {
  if (els.contextMenu) els.contextMenu.hidden = true;
}
function openContextMenu(item, anchor, pos) {
  const menu = els.contextMenu;
  menu.textContent = '';
  menu.hidden = false;
  const playable = item.kind === 'song' || item.kind === 'video';
  const add = (label, fn) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.addEventListener('click', () => { hideContextMenu(); fn(); });
    menu.appendChild(b);
  };
  if (playable) {
    add('再生', () => { optimisticPlay(item); window.lunar.playVideo(item.id, item.playlistId || '', serializeQueueItem(item)); });
    add('ラジオを開始', () => { optimisticPlay(item); window.lunar.playVideo(item.id, `RDAMVM${item.id}`, serializeQueueItem(item)); });
    add('次に再生', async () => {
      panelQueue = await window.lunar.playNextQueue(serializeQueueItem(item));
      queueFlashId = item.id;
      showToast({ title: '次に再生に追加しました', artist: item.title, artwork: item.thumbnail });
      if (panelType === 'queue') renderQueuePanelContent();
    });
    add('キューに追加', async () => {
      panelQueue = await window.lunar.enqueueQueue(serializeQueueItem(item));
      queueFlashId = item.id;
      showToast({ title: 'キューに追加しました', artist: item.title, artwork: item.thumbnail });
      if (panelType === 'queue') renderQueuePanelContent();
    });
    add('プレイリストに追加', () => openPlaylistPicker(item));
    const qDispIdx = panelQueue.index >= 0 && panelQueue.items[panelQueue.index] && panelQueue.items[panelQueue.index].id === currentVideoId
      ? panelQueue.items.findIndex((i) => i.id === item.id)
      : panelOfficialItems.findIndex((i) => i.id === item.id);
    if (panelType === 'queue' && qDispIdx > panelCurrentIndex) {
      add('先頭に移動', async () => {
        panelQueue = await window.lunar.moveQueueFront(item.id).catch(() => panelQueue);
        queueFlashId = item.id;
        renderQueuePanelContent();
      });
      add('キューから削除', async () => {
        panelQueue = await window.lunar.removeFromQueue(item.id).catch(() => panelQueue);
        renderQueuePanelContent();
      });
    }
    if (panelType !== 'queue' && currentPlaylistOwned()) {
      add('プレイリストから削除', async () => {
        const res = await window.lunar.removeFromPlaylist(currentNav.id, [item.id]).catch((err) => ({ ok: false, error: err.message }));
        showToast({
          title: res && res.ok ? 'プレイリストから削除しました' : '削除できませんでした',
          artist: res && res.ok ? item.title : (res && res.error) || item.title,
          artwork: item.thumbnail || ''
        });
        if (res && res.ok) refreshCurrentPlaylistPage();
      });
    }
    add('ダウンロード', async () => {
      setDownloadStatus('ダウンロード中…');
      const res = await window.lunar.downloadTrack(item.id).catch((err) => ({ ok: false, error: err.message }));
      setDownloadStatus(res.ok ? `保存しました: ${res.dir}` : `ダウンロード失敗: ${res.error || ''}`, { autoClear: res.ok });
      showToast({
        title: res.ok ? 'ダウンロード完了' : 'ダウンロード失敗',
        artist: res.ok ? item.title : (res.error || item.title),
        artwork: item.thumbnail
      });
    });
  }
  const artistId = item.kind === 'artist' ? item.id : item.artistId;
  if (artistId) add('アーティストへ移動', () => openItem({ kind: 'artist', id: artistId }));
  const albumId = item.kind === 'album' ? item.id : item.albumId;
  if (albumId) add('アルバムへ移動', () => openItem({ kind: 'album', id: albumId }));
  if (item.kind === 'playlist') {
    add('プレイリストを開く', () => openItem(item));
    const inLib = myPlaylistIds.has(barePlId(item.id));
    add(inLib ? 'ライブラリから削除' : 'ライブラリに追加', () => togglePlaylistLibrary(item.id, item.title, item.thumbnail || ''));
  }
  add('リンクをコピー', async () => {
    const url = playable
      ? `https://music.youtube.com/watch?v=${item.id}`
      : item.kind === 'playlist'
        ? `https://music.youtube.com/playlist?list=${item.id}`
        : `https://music.youtube.com/channel/${item.id}`;
    const copied = await copyTextToClipboard(url);
    setDownloadStatus(copied ? 'リンクをコピーしました' : 'コピーできませんでした', { autoClear: copied });
  });
  const mh = menu.offsetHeight || 240;
  if (pos) {
    menu.style.left = `${Math.max(8, Math.min(pos.x, window.innerWidth - 230))}px`;
    menu.style.top = `${Math.max(8, Math.min(pos.y, window.innerHeight - mh - 8))}px`;
  } else {
    const r = anchor.getBoundingClientRect();
    menu.style.top = `${Math.max(8, Math.min(r.bottom + 6, window.innerHeight - mh - 8))}px`;
    menu.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - 230))}px`;
  }
}
document.addEventListener('click', (e) => {
  if (els.contextMenu && !els.contextMenu.hidden && !e.target.closest('#contextMenu') && !e.target.closest('.row-menu-btn')) {
    hideContextMenu();
  }
}, true);
document.addEventListener('click', (e) => {
  if (panelType && !e.target.closest('#sidePanel') && !e.target.closest('#contextMenu') && !e.target.closest('#modalOverlay') && !e.target.closest('#queueBtn, #barQueue, #lyricsBtn, #barLyrics')) {
    closeSidePanel();
  }
}, true);

/* ---------------- modal ---------------- */
function openModal(title) {
  modalSeq++;
  els.modalTitle.textContent = title || '';
  els.modalBody.textContent = '';
  els.modalOverlay.hidden = false;
}
function closeModal() {
  modalSeq++;
  capturingKeyAction = null;
  keySettingsStatusEl = null;
  keySettingsRenderRows = null;
  els.modalOverlay.hidden = true;
}
els.modalClose.addEventListener('click', closeModal);
els.modalOverlay.addEventListener('click', (e) => { if (e.target === els.modalOverlay) closeModal(); });
function modalStatus(parent, text) {
  const st = document.createElement('p');
  st.className = 'modal-status';
  st.textContent = text || '';
  parent.appendChild(st);
  return st;
}
function fieldRow(parent, labelText, control) {
  const wrap = document.createElement('div');
  wrap.className = 'modal-field';
  const lab = document.createElement('label');
  lab.textContent = labelText;
  wrap.append(lab, control);
  parent.appendChild(wrap);
  return wrap;
}
function actionRow(parent) {
  const row = document.createElement('div');
  row.className = 'modal-actions';
  parent.appendChild(row);
  return row;
}
function modalButton(parent, label, cls, fn) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'modal-btn' + (cls ? ' ' + cls : '');
  b.textContent = label;
  b.addEventListener('click', fn);
  parent.appendChild(b);
  return b;
}

/* ---------------- own playlists ---------------- */
let myPlaylists = [];
let myPlaylistIds = new Set();
// Playlists created this session may take a while to show up in the server
// library listing; keep them locally so they appear in the UI immediately.
let localPlaylists = [];
// Last save/remove intent per playlist, kept on top of the server listing
// while it lags behind a just-performed toggle.
const libraryToggleOverrides = new Map();
let currentPageDescription = '';
function barePlId(id) {
  const s = String(id || '');
  return s.startsWith('VLPL') ? s.slice(2) : s;
}
async function refreshMyPlaylists() {
  const res = await window.lunar.listMyPlaylists().catch(() => null);
  if (res && res.ok && Array.isArray(res.items)) {
    const serverIds = new Set(res.items.map((i) => barePlId(i.id)));
    localPlaylists = localPlaylists.filter((lp) => !serverIds.has(barePlId(lp.id)));
    myPlaylists = [...res.items, ...localPlaylists];
    myPlaylistIds = new Set(myPlaylists.map((i) => barePlId(i.id)));
    for (const [pid, entry] of libraryToggleOverrides) {
      if (!entry || Date.now() - entry.at > 60000) { libraryToggleOverrides.delete(pid); continue; }
      if (entry.saved === myPlaylistIds.has(pid)) libraryToggleOverrides.delete(pid);
      else if (entry.saved) myPlaylistIds.add(pid);
      else myPlaylistIds.delete(pid);
    }
  }
  updateManageBtn();
  return myPlaylists;
}
function currentPlaylistId() {
  return currentNav && currentNav.type === 'page' && currentNav.kind === 'playlist' ? barePlId(currentNav.id) : '';
}
let currentPageOwned = null;
function currentPlaylistOwned() {
  const id = currentPlaylistId();
  if (!id) return false;
  if (currentPageOwned === true) return true;
  if (currentPageOwned === false) return false;
  return myPlaylistIds.has(id);
}
function updateManageBtn() {
  const isPl = !!(currentNav && currentNav.type === 'page' && currentNav.kind === 'playlist');
  if (els.pageManageBtn) els.pageManageBtn.hidden = !currentPlaylistOwned();
  if (els.pageSaveBtn) {
    const saved = isPl && myPlaylistIds.has(currentPlaylistId());
    els.pageSaveBtn.hidden = !(isPl && currentPageOwned !== true);
    els.pageSaveBtn.textContent = saved ? '✓ ライブラリに追加済み' : '＋ ライブラリに追加';
    els.pageSaveBtn.classList.toggle('active', saved);
  }
}
async function togglePlaylistLibrary(playlistId, title, artwork) {
  const saved = myPlaylistIds.has(barePlId(playlistId));
  const res = await (saved
    ? window.lunar.removePlaylistFromLibrary(playlistId)
    : window.lunar.addPlaylistToLibrary(playlistId)).catch((err) => ({ ok: false, error: err.message }));
  if (res && res.ok) {
    // Reflect immediately; the server library listing can lag a few
    // seconds behind the toggle.
    libraryToggleOverrides.set(barePlId(playlistId), { saved: !saved, at: Date.now() });
    if (saved) myPlaylistIds.delete(barePlId(playlistId));
    else myPlaylistIds.add(barePlId(playlistId));
    updateManageBtn();
    showToast({ title: saved ? 'ライブラリから削除しました' : 'ライブラリに追加しました', artist: title || '', artwork: artwork || '' });
    refreshPlaylistsUI();
    return true;
  }
  showToast({ title: saved ? '削除できませんでした' : '追加できませんでした', artist: (res && res.error) || '', artwork: artwork || '' });
  return false;
}
async function refreshPlaylistsUI() {
  await refreshMyPlaylists();
  loadSidebarPlaylists();
  if (currentView === 'page' && currentNav && currentNav.kind === 'library') {
    openPage('ライブラリ', () => window.lunar.getLibrary(), { kind: 'library', push: false });
  }
}
function refreshCurrentPlaylistPage() {
  if (currentView === 'page' && currentNav && currentNav.kind === 'playlist') {
    openPage('プレイリスト', () => window.lunar.openPlaylist(currentNav.id), { kind: 'playlist', id: currentNav.id, push: false });
  }
}
function openPlaylistCreateModal(prefillVideoId, prefillMeta) {
  openModal('新しいプレイリスト');
  const body = els.modalBody;
  const titleInp = document.createElement('input');
  titleInp.type = 'text';
  titleInp.placeholder = 'プレイリスト名';
  fieldRow(body, '名前', titleInp);
  const descInp = document.createElement('textarea');
  descInp.placeholder = '説明（任意・プレイリストページに表示されます）';
  fieldRow(body, '説明', descInp);
  const privSel = document.createElement('select');
  for (const [v, l] of [['PRIVATE', '非公開'], ['UNLISTED', '限定公開'], ['PUBLIC', '公開']]) {
    const o = document.createElement('option');
    o.value = v;
    o.textContent = l;
    privSel.appendChild(o);
  }
  fieldRow(body, '公開設定', privSel);
  const status = modalStatus(body, '');
  const actions = actionRow(body);
  modalButton(actions, 'キャンセル', '', () => closeModal());
  const createBtn = modalButton(actions, '作成', 'primary', async () => {
    const title = titleInp.value.trim();
    if (!title) { status.textContent = '名前を入力してください'; status.className = 'modal-status error'; return; }
    createBtn.disabled = true;
    status.textContent = '作成中…';
    status.className = 'modal-status';
    const res = await window.lunar.createPlaylist({ title, description: descInp.value.trim(), privacy: privSel.value, videoIds: prefillVideoId ? [prefillVideoId] : [] }).catch((err) => ({ ok: false, error: err.message }));
    if (!res || !res.ok) {
      createBtn.disabled = false;
      status.textContent = `作成できませんでした: ${(res && res.error) || ''}`;
      status.className = 'modal-status error';
      return;
    }
    if (res.id && !localPlaylists.some((lp) => barePlId(lp.id) === barePlId(res.id))) {
      localPlaylists.push({ id: res.id, title, thumbnail: '' });
    }
    closeModal();
    showToast({ title: 'プレイリストを作成しました', artist: title, artwork: (prefillMeta && prefillMeta.thumbnail) || '' });
    refreshPlaylistsUI();
  });
  setTimeout(() => titleInp.focus(), 30);
}
async function openPlaylistPicker(item) {
  openModal('プレイリストに追加');
  const seq = modalSeq;
  const body = els.modalBody;
  const status = modalStatus(body, '読み込み中…');
  const list = document.createElement('div');
  body.appendChild(list);
  const playlists = await refreshMyPlaylists();
  if (seq !== modalSeq || els.modalOverlay.hidden) return;
  status.remove();
  if (!playlists.length) {
    const p = document.createElement('p');
    p.className = 'modal-status';
    p.textContent = 'プレイリストがありません';
    list.appendChild(p);
  }
  for (const pl of playlists) {
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'playlist-picker-row';
    if (pl.thumbnail) {
      const img = document.createElement('img');
      img.alt = '';
      img.loading = 'lazy';
      img.src = pl.thumbnail;
      row.appendChild(img);
    }
    const name = document.createElement('span');
    name.textContent = pl.title;
    row.appendChild(name);
    row.addEventListener('click', async () => {
      row.disabled = true;
      const res = await window.lunar.addToPlaylist(pl.id, [item.id]).catch((err) => ({ ok: false, error: err.message }));
      if (res && res.ok) {
        closeModal();
        showToast({ title: 'プレイリストに追加しました', artist: `${item.title} → ${pl.title}`, artwork: item.thumbnail || '' });
        if (currentPlaylistId() === barePlId(pl.id)) refreshCurrentPlaylistPage();
      } else {
        row.disabled = false;
        showToast({ title: '追加できませんでした', artist: (res && res.error) || '', artwork: item.thumbnail || '' });
      }
    });
    list.appendChild(row);
  }
  const actions = actionRow(body);
  modalButton(actions, '新しいプレイリストを作成', '', () => openPlaylistCreateModal(item.id, item));
  modalButton(actions, 'キャンセル', '', () => closeModal());
}
function openPlaylistManageModal() {
  if (!currentPlaylistOwned()) return;
  openModal('プレイリストを管理');
  const body = els.modalBody;
  const nameInp = document.createElement('input');
  nameInp.type = 'text';
  nameInp.value = els.pageTitle.textContent || '';
  fieldRow(body, '名前', nameInp);
  const descInp = document.createElement('textarea');
  descInp.placeholder = '説明（任意・プレイリストページに表示されます）';
  descInp.value = currentPageDescription || '';
  fieldRow(body, '説明', descInp);
  const status = modalStatus(body, '');
  const actions = actionRow(body);
  modalButton(actions, '閉じる', '', () => closeModal());
  const saveBtn = modalButton(actions, '保存', 'primary', async () => {
    const name = nameInp.value.trim();
    const desc = descInp.value.trim();
    const nameChanged = !!name && name !== els.pageTitle.textContent;
    const descChanged = desc !== (currentPageDescription || '');
    if (!nameChanged && !descChanged) { closeModal(); return; }
    saveBtn.disabled = true;
    let res = { ok: true };
    if (nameChanged) {
      res = await window.lunar.renamePlaylist(currentNav.id, name).catch((err) => ({ ok: false, error: err.message }));
    }
    if (res && res.ok && descChanged) {
      res = await window.lunar.setPlaylistDescription(currentNav.id, desc).catch((err) => ({ ok: false, error: err.message }));
    }
    saveBtn.disabled = false;
    if (res && res.ok) {
      if (nameChanged) {
        els.pageTitle.textContent = name;
        currentNav = { ...currentNav, title: name };
        for (const lp of localPlaylists) {
          if (barePlId(lp.id) === barePlId(currentNav.id)) lp.title = name;
        }
      }
      if (descChanged) {
        currentPageDescription = desc;
        els.pageDescription.textContent = desc;
        els.pageDescription.hidden = !desc;
      }
      closeModal();
      showToast({ title: '保存しました', artist: name || els.pageTitle.textContent, artwork: '' });
      refreshPlaylistsUI();
    } else {
      status.textContent = `保存できませんでした: ${(res && res.error) || ''}`;
      status.className = 'modal-status error';
    }
  });
  const delRow = actionRow(body);
  let armed = false;
  const delBtn = modalButton(delRow, 'このプレイリストを削除', 'danger', async () => {
    if (!armed) {
      armed = true;
      delBtn.textContent = '本当に削除しますか？（もう一度クリック）';
      return;
    }
    delBtn.disabled = true;
    const res = await window.lunar.deletePlaylist(currentNav.id).catch((err) => ({ ok: false, error: err.message }));
    if (res && res.ok) {
      localPlaylists = localPlaylists.filter((lp) => barePlId(lp.id) !== barePlId(currentNav.id));
      closeModal();
      showToast({ title: 'プレイリストを削除しました', artist: nameInp.value, artwork: '' });
      backView();
      refreshPlaylistsUI();
    } else {
      delBtn.disabled = false;
      armed = false;
      delBtn.textContent = 'このプレイリストを削除';
      status.textContent = `削除できませんでした: ${(res && res.error) || ''}`;
      status.className = 'modal-status error';
    }
  });
}
const KEY_ACTIONS = [
  { id: 'toggle', label: '再生／一時停止', defaults: ['Space', 'k'] },
  { id: 'seekBack', label: '5秒戻る', defaults: ['j'] },
  { id: 'seekForward', label: '5秒進む', defaults: ['l'] },
  { id: 'mute', label: 'ミュート切替', defaults: ['m'] },
  { id: 'next', label: '次の曲', defaults: ['n'] },
  { id: 'prev', label: '前の曲', defaults: ['p'] },
  { id: 'queue', label: 'キューを開く', defaults: ['q'] },
  { id: 'expanded', label: '拡大プレイヤー切替', defaults: ['f'] },
  { id: 'theater', label: 'シアターモード切替', defaults: ['t'] },
  { id: 'abLoop', label: 'A-Bリピート切替', defaults: [] },
  { id: 'share', label: 'リンクをコピー', defaults: [] },
  { id: 'search', label: '検索にフォーカス', defaults: ['/'] },
  { id: 'shortcuts', label: 'ショートカット一覧', defaults: ['?'] }
];
let keyBindings = {};
function bindingFor(id) {
  const action = KEY_ACTIONS.find((a) => a.id === id);
  const bound = keyBindings && keyBindings[id];
  if (Array.isArray(bound) && bound.length) return bound.slice();
  return action ? action.defaults.slice() : [];
}
function displayKey(desc) {
  if (!desc) return '';
  if (desc.length === 1) return desc.toUpperCase();
  return desc;
}
function keyDescriptor(e) {
  if (!e || !e.key) return null;
  if (e.key === ' ') return 'Space';
  if (e.key === 'Escape') return 'Escape';
  if (e.key.length === 1) return e.key.toLowerCase();
  if (['Control', 'Shift', 'Alt', 'Meta', 'CapsLock', 'Tab'].includes(e.key)) return null;
  return e.key;
}
function applyKeyBindings(bindings) {
  keyBindings = (bindings && typeof bindings === 'object') ? bindings : {};
}
function openShortcutsModal() {
  openModal('キーボードショートカット');
  const appendKbdList = (td, tokens, fallbackText) => {
    if (!tokens || !tokens.length) { td.textContent = fallbackText || '—（未設定）'; return; }
    for (const tok of tokens) {
      const k = document.createElement('kbd');
      k.textContent = tok;
      td.appendChild(k);
    }
  };
  const rows = KEY_ACTIONS.map((a) => ({
    label: a.label,
    tokens: bindingFor(a.id).map((d) => displayKey(d))
  }));
  rows.push({ label: '検索にフォーカス（固定）', tokens: ['Ctrl/⌘ K'] });
  rows.push({ label: '戻る／進む', tokens: ['Alt ←', 'Alt →'] });
  rows.push({ label: 'マウスサイドボタン', tokens: null, fallback: '戻る／進む' });
  rows.push({ label: '閉じる', tokens: ['Esc'] });
  const table = document.createElement('table');
  table.className = 'shortcut-table';
  for (const r of rows) {
    const tr = document.createElement('tr');
    const td1 = document.createElement('td');
    td1.textContent = r.label;
    const td2 = document.createElement('td');
    appendKbdList(td2, r.tokens, r.fallback);
    tr.append(td1, td2);
    table.appendChild(tr);
  }
  els.modalBody.appendChild(table);
  const actions = actionRow(els.modalBody);
  modalButton(actions, 'キーを変更する', '', () => openKeySettingsModal());
  modalButton(actions, '閉じる', 'primary', () => closeModal());
}
let capturingKeyAction = null;
let keySettingsStatusEl = null;
let keySettingsRenderRows = null;
function setKeySettingsStatus(text, isError) {
  if (!keySettingsStatusEl) return;
  keySettingsStatusEl.textContent = text || '';
  keySettingsStatusEl.classList.toggle('error', !!isError);
}
function openKeySettingsModal() {
  openModal('キー設定');
  const status = modalStatus(els.modalBody, '「変更」を押してキーを押すと、そのキーに割り当てます。');
  keySettingsStatusEl = status;
  const note = document.createElement('p');
  note.className = 'modal-status';
  note.textContent = 'Esc（閉じる）・Alt+←→（戻る／進む）・Ctrl/⌘+K（検索）は固定です。';
  els.modalBody.appendChild(note);
  const list = document.createElement('div');
  els.modalBody.appendChild(list);
  const renderRows = () => {
    list.textContent = '';
    for (const action of KEY_ACTIONS) {
      const row = document.createElement('div');
      row.className = 'keybind-row' + (capturingKeyAction === action.id ? ' capturing' : '');
      const lab = document.createElement('span');
      lab.className = 'kb-label';
      lab.textContent = action.label;
      const keys = document.createElement('span');
      keys.className = 'kb-keys';
      const binds = bindingFor(action.id);
      if (binds.length) {
        for (const d of binds) {
          const k = document.createElement('kbd');
          k.textContent = displayKey(d);
          keys.appendChild(k);
        }
      } else {
        const s = document.createElement('span');
        s.className = 'modal-status';
        s.textContent = '未設定';
        keys.appendChild(s);
      }
      const changeBtn = document.createElement('button');
      changeBtn.type = 'button';
      changeBtn.className = 'chip' + (capturingKeyAction === action.id ? ' active' : '');
      changeBtn.textContent = capturingKeyAction === action.id ? 'キー入力待ち…' : '変更';
      changeBtn.addEventListener('click', () => {
        capturingKeyAction = capturingKeyAction === action.id ? null : action.id;
        setKeySettingsStatus(capturingKeyAction ? `${action.label}: キーを押してください（Escでキャンセル）` : '');
        renderRows();
      });
      const resetBtn = document.createElement('button');
      resetBtn.type = 'button';
      resetBtn.className = 'chip';
      resetBtn.textContent = '初期';
      resetBtn.title = 'デフォルトに戻す';
      resetBtn.addEventListener('click', () => {
        if (capturingKeyAction === action.id) capturingKeyAction = null;
        keyBindings[action.id] = action.defaults.slice();
        window.lunar.setSettings({ keyBindings: { ...keyBindings } }).catch(() => {});
        setKeySettingsStatus(`${action.label} をデフォルトに戻しました`);
        renderRows();
      });
      row.append(lab, keys, changeBtn, resetBtn);
      list.appendChild(row);
    }
  };
  keySettingsRenderRows = renderRows;
  renderRows();
  const actions = actionRow(els.modalBody);
  modalButton(actions, 'すべてデフォルトに戻す', '', () => {
    capturingKeyAction = null;
    keyBindings = {};
    window.lunar.setSettings({ keyBindings: {} }).catch(() => {});
    setKeySettingsStatus('すべてのキーをデフォルトに戻しました');
    renderRows();
  });
  modalButton(actions, '閉じる', 'primary', () => closeModal());
}
window.addEventListener('keydown', (e) => {
  if (!capturingKeyAction) return;
  e.preventDefault();
  e.stopPropagation();
  if (e.key === 'Escape') {
    capturingKeyAction = null;
    setKeySettingsStatus('キャンセルしました');
    if (keySettingsRenderRows) keySettingsRenderRows();
    return;
  }
  if (e.ctrlKey || e.metaKey || e.altKey || /^F\d+$/.test(e.key)) {
    setKeySettingsStatus('修飾キーとFキーは割り当てられません', true);
    return;
  }
  const desc = keyDescriptor(e);
  if (!desc || desc === 'Escape') return;
  const actionId = capturingKeyAction;
  const conflict = KEY_ACTIONS.find((a) => a.id !== actionId && bindingFor(a.id).includes(desc));
  capturingKeyAction = null;
  if (conflict) {
    setKeySettingsStatus(`「${displayKey(desc)}」は「${conflict.label}」で使われています`, true);
  } else {
    keyBindings[actionId] = [desc];
    window.lunar.setSettings({ keyBindings: { ...keyBindings } }).catch(() => {});
    const action = KEY_ACTIONS.find((a) => a.id === actionId);
    setKeySettingsStatus(`${action.label} に ${displayKey(desc)} を割り当てました`);
  }
  if (keySettingsRenderRows) keySettingsRenderRows();
}, true);
function openPitchModal() {
  openModal('音程（キー変更）');
  const status = modalStatus(els.modalBody, '');
  const readout = document.createElement('div');
  readout.className = 'pitch-readout';
  els.modalBody.appendChild(readout);
  const renderReadout = () => {
    readout.textContent = pitchSemitones === 0 ? '±0（原曲）' : `${fmtSemis(pitchSemitones)}半音`;
  };
  renderReadout();
  const slider = document.createElement('input');
  slider.type = 'range';
  slider.min = '-12';
  slider.max = '12';
  slider.step = '1';
  slider.value = String(pitchSemitones);
  slider.className = 'pitch-slider';
  slider.setAttribute('aria-label', '音程（半音）');
  slider.addEventListener('input', () => {
    pitchSemitones = Math.round(parseFloat(slider.value));
    renderReadout();
    refreshPitchBtn();
  });
  slider.addEventListener('change', () => {
    setPitchSemitones(parseFloat(slider.value));
    renderReadout();
    status.textContent = pitchSemitones === 0 ? '原曲に戻しました' : `音程を ${fmtSemis(pitchSemitones)}半音に設定しました`;
  });
  fieldRow(els.modalBody, '音程（半音）', slider);
  const presets = document.createElement('div');
  presets.className = 'pitch-presets';
  for (const v of [-2, -1, 0, 1, 2]) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'chip';
    b.textContent = v === 0 ? '原曲' : fmtSemis(v);
    b.addEventListener('click', () => {
      slider.value = String(v);
      setPitchSemitones(v);
      renderReadout();
      status.textContent = v === 0 ? '原曲に戻しました' : `音程を ${fmtSemis(v)}半音に設定しました`;
    });
    presets.appendChild(b);
  }
  els.modalBody.appendChild(presets);
  const formantRow = document.createElement('label');
  formantRow.style.cssText = 'display:flex;align-items:center;justify-content:center;gap:8px;margin:12px 0 6px;font-size:13px;color:var(--fg);cursor:pointer;';
  const cb = document.createElement('input');
  cb.type = 'checkbox';
  cb.checked = Boolean(currentSettings && currentSettings.pitchPreserveFormant);
  cb.style.accentColor = 'var(--accent)';
  const cbLabel = document.createElement('span');
  cbLabel.textContent = '声質を保つ（フォルマント補正）';
  cb.addEventListener('change', () => {
    const enabled = cb.checked;
    mergeSettings({ pitchPreserveFormant: enabled });
    window.lunar.setSettings({ pitchPreserveFormant: enabled }).then((st) => { mergeSettings(st); }).catch(() => {});
    status.textContent = enabled ? 'フォルマント補正を有効にしました' : 'フォルマント補正を無効にしました';
  });
  formantRow.append(cb, cbLabel);
  els.modalBody.appendChild(formantRow);
  const note = document.createElement('p');
  note.className = 'modal-status';
  note.textContent = '音質を保ちながらリアルタイムでキーを変更します。ボーカルの声質変化を抑えたい場合はフォルマント補正をオンにしてください。';
  els.modalBody.appendChild(note);
  const actions = actionRow(els.modalBody);
  modalButton(actions, '閉じる', 'primary', () => closeModal());
}
els.pageManageBtn.addEventListener('click', () => openPlaylistManageModal());
els.pageSaveBtn.addEventListener('click', () => {
  if (currentNav && currentNav.kind === 'playlist') {
    togglePlaylistLibrary(currentNav.id, els.pageTitle.textContent, pageThumbSrcForSave());
  }
});
function pageThumbSrcForSave() {
  const img = els.pageThumb;
  return img && img.style.display !== 'none' ? (img.getAttribute('src') || '') : '';
}
els.newPlaylistBtn.addEventListener('click', () => openPlaylistCreateModal());
els.sidebarNewPlaylistBtn.addEventListener('click', () => openPlaylistCreateModal());

function makeRow(item, index, opts = {}) {
  const btn = document.createElement('div');
  btn.className = 'search-row';
  btn.setAttribute('role', 'button');
  btn.tabIndex = 0;
  if (item.id) btn.dataset.vid = item.id;
  if (typeof index === 'number') btn.style.animationDelay = `${Math.min(index * 35, 400)}ms`;
  if (item.thumbnail) {
    const wrap = document.createElement('span');
    wrap.className = 'thumb-wrap' + (item.kind === 'artist' ? ' circle' : '') + (item.kind === 'video' ? ' video' : '');
    const img = document.createElement('img');
    img.alt = '';
    img.loading = 'lazy';
    if (item.kind === 'artist') img.className = 'circle';
    img.src = item.thumbnail;
    const play = document.createElement('span');
    play.className = 'thumb-play';
    play.innerHTML = '<svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg>';
    wrap.append(img, play);
    btn.appendChild(wrap);
  } else {
    const idx = document.createElement('span');
    idx.className = 'r-index';
    idx.textContent = typeof index === 'number' ? String(index + 1) : '♪';
    btn.appendChild(idx);
  }
  const meta = document.createElement('span');
  meta.className = 'r-meta';
  const title = document.createElement('span');
  title.className = 'r-title';
  title.textContent = item.title;
  const sub = document.createElement('span');
  sub.className = 'r-sub';
  fillSubtitleSegments(sub, item, false);
  meta.append(title, sub);
  btn.appendChild(meta);
  if (item.kind !== 'song' && item.kind !== 'video') {
    const badge = document.createElement('span');
    badge.className = 'kind-badge';
    badge.textContent = item.kind;
    btn.appendChild(badge);
  } else if (item.duration) {
    const dur = document.createElement('span');
    dur.className = 'r-duration';
    dur.textContent = item.duration;
    btn.appendChild(dur);
  }
  const eq = document.createElement('span');
  eq.className = 'eq';
  eq.innerHTML = '<i></i><i></i><i></i>';
  btn.appendChild(eq);
  if (opts.onDeleteItem) {
    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'row-delete';
    del.textContent = '×';
    del.title = '履歴から削除';
    del.setAttribute('aria-label', '履歴から削除');
    del.addEventListener('click', (e) => {
      e.stopPropagation();
      opts.onDeleteItem(item, btn);
    });
    btn.appendChild(del);
  }
  btn.appendChild(makeMenuButton(item));
  btn.addEventListener('click', () => openItem(item));
  btn.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    openContextMenu(item, btn, { x: e.clientX, y: e.clientY });
  });
  btn.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); openItem(item); }
  });
  return btn;
}

function makeCard(item, index) {
  const btn = document.createElement('div');
  btn.className = 'card-item';
  btn.setAttribute('role', 'button');
  btn.tabIndex = 0;
  if (item.id) btn.dataset.vid = item.id;
  if (typeof index === 'number') btn.style.animationDelay = `${Math.min(index * 40, 480)}ms`;
  if (item.thumbnail) {
    const img = document.createElement('img');
    img.alt = '';
    img.loading = 'lazy';
    if (item.kind === 'artist') img.className = 'circle';
    img.src = item.thumbnail;
    btn.appendChild(img);
  } else {
    const ph = document.createElement('div');
    ph.className = 'card-ph';
    ph.textContent = (item.title || '♪').charAt(0);
    btn.appendChild(ph);
  }
  const title = document.createElement('span');
  title.className = 'card-title';
  title.textContent = item.title;
  const sub = document.createElement('span');
  sub.className = 'card-sub';
  sub.textContent = item.subtitle || item.kind || '';
  btn.append(title, sub);
  btn.appendChild(makeMenuButton(item));
  btn.addEventListener('click', () => openItem(item));
  btn.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    openContextMenu(item, btn, { x: e.clientX, y: e.clientY });
  });
  btn.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); openItem(item); }
  });
  return btn;
}

function renderSkeletons(container, count = 6) {
  container.textContent = '';
  const widths = [88, 62, 74, 50, 81, 66, 58, 77];
  for (let i = 0; i < count; i++) {
    const row = document.createElement('div');
    row.className = 'skeleton-row';
    const thumb = document.createElement('div');
    thumb.className = 'sk-thumb';
    const lines = document.createElement('div');
    lines.className = 'sk-lines';
    const l1 = document.createElement('div');
    l1.className = 'sk-line';
    l1.style.width = `${widths[i % widths.length]}%`;
    const l2 = document.createElement('div');
    l2.className = 'sk-line short';
    l2.style.width = `${Math.max(34, widths[(i + 3) % widths.length] - 18)}%`;
    lines.append(l1, l2);
    row.append(thumb, lines);
    container.appendChild(row);
  }
}
function renderLyricsSkeleton() {
  els.sidePanelBody.textContent = '';
  const widths = [82, 64, 75, 48, 70, 58, 85, 52, 68, 44, 76, 60];
  for (const w of widths) {
    const line = document.createElement('div');
    line.className = 'sk-line lyrics-sk';
    line.style.width = `${w}%`;
    els.sidePanelBody.appendChild(line);
  }
}

function makeCarousel(items) {
  const car = document.createElement('div');
  car.className = 'card-carousel';
  items.forEach((item, i) => car.appendChild(makeCard(item, i)));
  return car;
}
function sectionHead(title, scroller) {
  const head = document.createElement('div');
  head.className = 'section-head';
  const h = document.createElement('h3');
  h.className = 'section-title';
  h.textContent = title;
  head.appendChild(h);
  if (scroller) {
    const nav = document.createElement('div');
    nav.className = 'carousel-nav';
    for (const dir of [-1, 1]) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'glass-btn';
      b.textContent = dir < 0 ? '‹' : '›';
      b.title = dir < 0 ? '前へ' : '次へ';
      b.addEventListener('click', () => scroller.scrollBy({ left: dir * 560, behavior: 'smooth' }));
      nav.appendChild(b);
    }
    head.appendChild(nav);
  }
  return head;
}

function renderSections(container, sections, opts = {}) {
  const numbered = !!opts.numbered;
  const cards = !!opts.cards;
  if (!opts.append) container.textContent = '';
  for (const sec of sections || []) {
    if (!sec.items || !sec.items.length) continue;
    const block = document.createElement('div');
    block.className = 'section-block';
    const songItems = sec.items.filter((i) => i.kind === 'song' || i.kind === 'video');
    const cardItems = sec.items.filter((i) => i.kind !== 'song' && i.kind !== 'video');
    if (cards && cardItems.length && opts.grid) {
      if (sec.title) {
        const h = document.createElement('h3');
        h.className = 'section-title';
        h.textContent = sec.title;
        block.appendChild(h);
      }
      const grid = document.createElement('div');
      grid.className = 'card-grid';
      cardItems.forEach((item, i) => grid.appendChild(makeCard(item, i)));
      block.appendChild(grid);
    } else if (cards && cardItems.length) {
      const car = makeCarousel(cardItems);
      block.appendChild(sectionHead(sec.title || '', car));
      block.appendChild(car);
    } else if (sec.title) {
      const h = document.createElement('h3');
      h.className = 'section-title';
      h.textContent = sec.title;
      block.appendChild(h);
    }
    if (songItems.length || !cards) {
      const list = document.createElement('div');
      list.className = 'section-items' + (opts.twoCol ? ' two-col' : '');
      const rows = cards ? songItems : sec.items;
      rows.forEach((item, i) => list.appendChild(makeRow(item, numbered ? i : undefined, opts)));
      block.appendChild(list);
    }
    container.appendChild(block);
  }
}

/* Home infinite scroll: appends continuation sections as the sentinel
   approaches the viewport (mirrors the official client's home feed). */
let homeMoreObserver = null;
let homeMoreLoading = false;
let homeHasMore = false;
let homeSeenSectionKeys = new Set();
function homeSecKey(sec) {
  const items = sec.items || [];
  const first = items[0];
  return `${sec.title || ''}|${first ? first.id : ''}|${items.length}`;
}
function stopHomeMore() {
  if (homeMoreObserver) { homeMoreObserver.disconnect(); homeMoreObserver = null; }
  homeMoreLoading = false;
  homeHasMore = false;
}
function setupHomeMore(page) {
  stopHomeMore();
  const setupNavSeq = navSeq;
  homeSeenSectionKeys = new Set((page.sections || []).map(homeSecKey));
  homeHasMore = !!page.hasMore;
  if (!homeHasMore) return;
  const sentinel = document.createElement('div');
  sentinel.className = 'home-more-sentinel';
  els.pageSections.appendChild(sentinel);
  homeMoreObserver = new IntersectionObserver(async (entries) => {
    if (!entries.some((e) => e.isIntersecting) || homeMoreLoading || !homeHasMore) return;
    homeMoreLoading = true;
    try {
      const res = await window.lunar.getHomeMore();
      if (setupNavSeq !== navSeq) return;
      if (res && res.ok) {
        const fresh = (res.sections || []).filter((s) => {
          const k = homeSecKey(s);
          if (homeSeenSectionKeys.has(k)) return false;
          homeSeenSectionKeys.add(k);
          return true;
        });
        if (fresh.length) renderSections(els.pageSections, fresh, { cards: true, twoCol: true, grid: true, append: true });
        homeHasMore = !!res.hasMore;
      } else {
        homeHasMore = false;
      }
    } catch {
      if (setupNavSeq !== navSeq) return;
      homeHasMore = false;
    } finally {
      if (setupNavSeq === navSeq) homeMoreLoading = false;
    }
    if (setupNavSeq !== navSeq) return;
    if (homeHasMore) els.pageSections.appendChild(sentinel);
    else sentinel.remove();
  }, { root: els.pageSections, rootMargin: '800px' });
  homeMoreObserver.observe(sentinel);
}
function greeting() {
  const h = new Date().getHours();
  if (h >= 4 && h < 11) return 'おはようございます';
  if (h >= 11 && h < 17) return 'こんにちは';
  return 'こんばんは';
}
function restorePageScroll() {
  const saved = savedPageScrolls.get(pageScrollKey(currentNav));
  if (saved) els.pageSections.scrollTop = saved;
}
function renderSettingsPage() {
  const st = currentSettings || { eqEnabled: false, eqGains: [0, 0, 0, 0, 0], preampDb: 0, limiter: true, fadeInSec: 0, outputDeviceId: '' };
  els.pageSections.textContent = '';
  const save = (patch) => {
    Object.assign(pendingSettingsPatch, patch || {});
    if (patch && patch.theme) applyTheme(patch.theme);
    clearTimeout(settingsSaveTimer);
    settingsSaveTimer = setTimeout(async () => {
      const mergedPatch = pendingSettingsPatch;
      pendingSettingsPatch = {};
      settingsSaveTimer = null;
      const next = await window.lunar.setSettings(mergedPatch).catch(() => null);
      mergeSettings(next);
    }, 200);
  };
  const group = (title) => {
    const g = document.createElement('div');
    g.className = 'settings-group';
    const h = document.createElement('h3');
    h.className = 'section-title';
    h.textContent = title;
    g.appendChild(h);
    els.pageSections.appendChild(g);
    return g;
  };
  const row = (parent, label) => {
    const r = document.createElement('div');
    r.className = 'setting-row';
    const l = document.createElement('span');
    l.className = 's-label';
    l.textContent = label;
    r.appendChild(l);
    parent.appendChild(r);
    return r;
  };
  const toggle = (parent, label, val, onChange) => {
    const r = row(parent, label);
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'chip' + (val ? ' active' : '');
    b.textContent = val ? '有効' : '無効';
    b.addEventListener('click', () => {
      const nv = !b.classList.contains('active');
      b.classList.toggle('active', nv);
      b.textContent = nv ? '有効' : '無効';
      onChange(nv);
    });
    r.appendChild(b);
  };
  const slider = (parent, label, min, max, step, val, fmtFn, onInput) => {
    const r = row(parent, label);
    const inp = document.createElement('input');
    inp.type = 'range';
    inp.min = min; inp.max = max; inp.step = step; inp.value = val;
    const v = document.createElement('span');
    v.className = 's-val';
    v.textContent = fmtFn(Number(val));
    inp.addEventListener('input', () => { v.textContent = fmtFn(Number(inp.value)); onInput(Number(inp.value)); });
    r.append(inp, v);
  };
  const audio = group('オーディオ');
  toggle(audio, 'イコライザー', st.eqEnabled, (v) => { st.eqEnabled = v; save({ eqEnabled: v }); });
  const presetRow = row(audio, 'プリセット');
  for (const [label, gains] of [['フラット', [0, 0, 0, 0, 0]], ['低音ブースト', [6, 4, 1, -1, -2]], ['ボーカル', [-2, 1, 4, 3, 1]], ['高音ブースト', [-2, -1, 1, 4, 6]]]) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'chip';
    b.textContent = label;
    b.addEventListener('click', () => {
      const tgt = currentSettings || st;
      tgt.eqGains = [...gains];
      tgt.eqEnabled = true;
      save({ eqGains: [...gains], eqEnabled: true });
      renderSettingsPage();
    });
    presetRow.appendChild(b);
  }
  ['60 Hz', '230 Hz', '910 Hz', '3.4 kHz', '10 kHz'].forEach((f, i) => {
    slider(audio, f, -12, 12, 1, st.eqGains[i] || 0, (v) => `${v} dB`, (v) => { st.eqGains[i] = v; save({ eqGains: [...st.eqGains] }); });
  });
  slider(audio, 'プリエンプ', -12, 12, 1, st.preampDb || 0, (v) => `${v} dB`, (v) => { st.preampDb = v; save({ preampDb: v }); });
  toggle(audio, 'リミッター', st.limiter, (v) => { st.limiter = v; save({ limiter: v }); });
  const viz = group('ビジュアライザー');
  toggle(viz, 'ビジュアライザー', st.visualizer !== false, (v) => { st.visualizer = v; save({ visualizer: v }); applyVisualizer(v); });
  const vizPresetRow = row(viz, 'プリセット');
  const VIZ_PRESETS = {
    calm: { label: '控えめ', vizSensitivity: 0.85, vizResponse: 25, vizContrast: 1.05, vizCeiling: 0.85 },
    standard: { label: '標準', vizSensitivity: 1.15, vizResponse: 65, vizContrast: 1.15, vizCeiling: 1.0 },
    aggressive: { label: '激しい', vizSensitivity: 2.2, vizResponse: 92, vizContrast: 1.05, vizCeiling: 1.35 }
  };
  for (const [key, preset] of Object.entries(VIZ_PRESETS)) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'chip' + ((st.vizPreset || 'standard') === key ? ' active' : '');
    b.textContent = preset.label;
    b.addEventListener('click', () => {
      const { label, ...patch } = preset;
      Object.assign(st, patch);
      st.vizPreset = key;
      save({ ...patch, vizPreset: key });
      applyVizParams(st);
      vizAutosens = 1;
      vizSensInit = true;
      renderSettingsPage();
    });
    vizPresetRow.appendChild(b);
  }
  const colorRow = row(viz, 'カラー');
  for (const [mode, label] of [['accent', 'アクセント'], ['gaming', 'ゲーミング'], ['custom', 'カスタム']]) {
    const b = document.createElement('button');
    b.type = 'button';
    b.dataset.mode = mode;
    b.className = 'chip' + ((st.vizColorMode || 'accent') === mode ? ' active' : '');
    b.textContent = label;
    b.addEventListener('click', () => { st.vizColorMode = mode; save({ vizColorMode: mode }); applyVizParams(st); renderSettingsPage(); });
    colorRow.appendChild(b);
  }
  const customColorInp = document.createElement('input');
  customColorInp.type = 'color';
  customColorInp.className = 'settings-color';
  customColorInp.value = (typeof st.vizCustomColor === 'string' && /^#[0-9a-f]{6}$/i.test(st.vizCustomColor)) ? st.vizCustomColor : '#c05f8e';
  customColorInp.title = 'カスタムカラー';
  customColorInp.addEventListener('input', () => {
    st.vizColorMode = 'custom';
    st.vizCustomColor = customColorInp.value;
    save({ vizColorMode: 'custom', vizCustomColor: customColorInp.value });
    applyVizParams(st);
    colorRow.querySelectorAll('.chip').forEach((c) => c.classList.toggle('active', c.dataset.mode === 'custom'));
  });
  colorRow.appendChild(customColorInp);
  const styleRow = row(viz, '表示方式');
  for (const [mode, label] of [['bars', 'バー'], ['wave', '波']]) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'chip' + ((st.vizStyle || 'bars') === mode ? ' active' : '');
    b.textContent = label;
    b.addEventListener('click', () => { st.vizStyle = mode; save({ vizStyle: mode }); applyVizParams(st); renderSettingsPage(); });
    styleRow.appendChild(b);
  }
  const vizManual = () => {
    st.vizPreset = 'custom';
    vizPresetRow.querySelectorAll('.chip').forEach((c) => c.classList.remove('active'));
  };
  slider(viz, '強さ', 0.2, 1.4, 0.05, st.vizIntensity != null ? st.vizIntensity : 0.8, (v) => `${Math.round(v * 100)}%`, (v) => { st.vizIntensity = v; vizManual(); save({ vizIntensity: v, vizPreset: 'custom' }); applyVizIntensity(v); });
  slider(viz, '感度', 0.5, 2.5, 0.05, st.vizSensitivity != null ? st.vizSensitivity : 1.15, (v) => `${Math.round(v * 100)}%`, (v) => { st.vizSensitivity = v; vizManual(); save({ vizSensitivity: v, vizPreset: 'custom' }); applyVizParams(st); });
  slider(viz, '応答スピード', 0, 100, 1, st.vizResponse != null ? st.vizResponse : 65, (v) => `${Math.round(v)}%`, (v) => { st.vizResponse = v; vizManual(); save({ vizResponse: v, vizPreset: 'custom' }); applyVizParams(st); });
  slider(viz, 'コントラスト', 0.8, 1.8, 0.05, st.vizContrast != null ? st.vizContrast : 1.15, (v) => `${Math.round(v * 100)}%`, (v) => { st.vizContrast = v; vizManual(); save({ vizContrast: v, vizPreset: 'custom' }); applyVizParams(st); });
  slider(viz, '上限', 0.5, 3.0, 0.05, st.vizCeiling != null ? st.vizCeiling : 1.0, (v) => `${Math.round(v * 100)}%`, (v) => { st.vizCeiling = v; vizManual(); save({ vizCeiling: v, vizPreset: 'custom' }); applyVizParams(st); });
  slider(viz, 'バーの高さ', 0.1, 0.45, 0.01, st.vizBarHeight != null ? st.vizBarHeight : 0.26, (v) => `${Math.round(v * 100)}%`, (v) => { st.vizBarHeight = v; vizManual(); save({ vizBarHeight: v, vizPreset: 'custom' }); applyVizBars(st.vizBarWidth, v); });
  slider(viz, 'バーの太さ', 0.3, 1.0, 0.02, st.vizBarWidth != null ? st.vizBarWidth : 0.66, (v) => `${Math.round(v * 100)}%`, (v) => { st.vizBarWidth = v; vizManual(); save({ vizBarWidth: v, vizPreset: 'custom' }); applyVizBars(v, st.vizBarHeight); });
  const countRow = row(viz, 'バンド数');
  for (const n of [64, 32, 16]) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'chip' + ((st.vizBarCount || 64) === n ? ' active' : '');
    b.textContent = `${n}本`;
    b.addEventListener('click', () => { st.vizBarCount = n; vizManual(); save({ vizBarCount: n, vizPreset: 'custom' }); applyVizBars(st.vizBarWidth, st.vizBarHeight, n); renderSettingsPage(); });
    countRow.appendChild(b);
  }
  toggle(audio, '無音をスキップ', !!st.skipSilence, (v) => { st.skipSilence = v; save({ skipSilence: v }); });
  slider(audio, 'フェードイン', 0, 3, 0.5, st.fadeInSec || 0, (v) => `${v}秒`, (v) => { st.fadeInSec = v; save({ fadeInSec: v }); });
  const outRow = row(audio, '出力デバイス');
  const sel = document.createElement('select');
  sel.className = 'settings-select';
  const def = document.createElement('option');
  def.value = '';
  def.textContent = 'デフォルト';
  sel.appendChild(def);
  outRow.appendChild(sel);
  window.lunar.listAudioOutputs().then((list) => {
    for (const d of list || []) {
      const o = document.createElement('option');
      o.value = d.deviceId;
      o.textContent = d.label;
      sel.appendChild(o);
    }
    sel.value = st.outputDeviceId || '';
  }).catch(() => {});
  sel.addEventListener('change', () => { st.outputDeviceId = sel.value; save({ outputDeviceId: sel.value }); });
  const general = group('一般');
  toggle(general, '曲切り替え通知', st.toastEnabled !== false, (v) => { st.toastEnabled = v; save({ toastEnabled: v }); });
  const startRow = row(general, '起動時の画面');
  for (const [view, label] of [['home', 'ホーム'], ['player', 'プレイヤー']]) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'chip' + ((st.startView || 'home') === view ? ' active' : '');
    b.textContent = label;
    b.addEventListener('click', () => {
      st.startView = view;
      save({ startView: view });
      startRow.querySelectorAll('.chip').forEach((c) => c.classList.toggle('active', c === b));
    });
    startRow.appendChild(b);
  }
  const themeRow = row(general, 'テーマ');
  for (const [mode, label] of [['dark', 'ダーク'], ['light', 'ライト'], ['system', '自動（OS連動）']]) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'chip' + (((st.theme || 'dark') === mode) ? ' active' : '');
    b.textContent = label;
    b.addEventListener('click', () => {
      st.theme = mode;
      save({ theme: mode });
      applyTheme(mode);
      themeRow.querySelectorAll('.chip').forEach((c) => c.classList.toggle('active', c === b));
    });
    themeRow.appendChild(b);
  }
  toggle(general, '視差を減らす', st.reduceMotion === true, (v) => { st.reduceMotion = v; save({ reduceMotion: v }); applyReduceMotion(v); });
  const speedRow = row(general, '再生速度（既定）');
  for (const v of [0.5, 0.75, 1, 1.25, 1.5, 2]) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'chip' + (Math.abs((st.playbackRate || 1) - v) < 0.001 ? ' active' : '');
    b.textContent = `${v}x`;
    b.addEventListener('click', () => {
      st.playbackRate = v;
      save({ playbackRate: v });
      window.lunar.setSpeed(v);
      speedRow.querySelectorAll('.chip').forEach((c) => c.classList.toggle('active', c === b));
    });
    speedRow.appendChild(b);
  }
  const engineRow = row(general, '再生エンジン');
  const engineSel = document.createElement('select');
  engineSel.className = 'settings-select';
  for (const [val, label] of [['guest', 'ゲストエンジン（公式ページで再生・推奨）'], ['mpv', 'mpvエンジン（軽量・直接再生）']]) {
    const o = document.createElement('option');
    o.value = val;
    o.textContent = label;
    engineSel.appendChild(o);
  }
  engineSel.value = st.playbackEngine === 'mpv' ? 'mpv' : 'guest';
  engineSel.addEventListener('change', () => { st.playbackEngine = engineSel.value; save({ playbackEngine: engineSel.value }); });
  engineRow.appendChild(engineSel);
  const engineNote = document.createElement('p');
  engineNote.className = 'modal-status';
  engineNote.textContent = 'ゲストエンジン（推奨）：公式ページで再生します。ログイン・履歴の同期やビジュアライザーがそのまま効きます。mpvは軽量な直接再生で音程だけを変えられますが、ビジュアライザー等のゲスト側機能は使えません。切り替えは次の曲から適用されます。';
  general.appendChild(engineNote);
  toggle(general, '曲切り替え時にOS通知', !!st.notifyOnTrackChange, (v) => { st.notifyOnTrackChange = v; save({ notifyOnTrackChange: v }); });
  toggle(general, 'メディアキー（アプリ外でも有効）', !!st.mediaKeys, (v) => { st.mediaKeys = v; save({ mediaKeys: v }); });
  toggle(general, '「Unofficial client」表記', st.showUnofficialNote !== false, (v) => { st.showUnofficialNote = v; save({ showUnofficialNote: v }); applyUnofficialNote(v); });
  toggle(general, '時計表示（拡大プレイヤー／シアター）', st.showAmbientClock !== false, (v) => { st.showAmbientClock = v; save({ showAmbientClock: v }); applyAmbientClock(v); });
  toggle(general, '月齢表示（サイドバー）', st.showMoonPhase === true, (v) => { st.showMoonPhase = v; save({ showMoonPhase: v }); applyMoonPhase(v); });
  toggle(general, 'APIサーバー（127.0.0.1 / Pear互換 /api/v1）', !!st.apiEnabled, (v) => { st.apiEnabled = v; save({ apiEnabled: v }); });
  const apiPortRow = row(general, 'APIポート');
  const apiPortSel = document.createElement('select');
  apiPortSel.className = 'settings-select';
  for (const p of [26538, 26539, 8080, 8765, 9000, 10000]) {
    const o = document.createElement('option');
    o.value = String(p);
    o.textContent = p === 26538 ? '26538（Pear互換・既定）' : String(p);
    apiPortSel.appendChild(o);
  }
  if (st.apiPort && ![26538, 26539, 8080, 8765, 9000, 10000].includes(Number(st.apiPort))) {
    const o = document.createElement('option');
    o.value = String(st.apiPort);
    o.textContent = String(st.apiPort);
    apiPortSel.appendChild(o);
  }
  apiPortSel.value = String(st.apiPort || 26538);
  apiPortSel.addEventListener('change', () => { st.apiPort = Number(apiPortSel.value); save({ apiPort: st.apiPort }); });
  apiPortRow.appendChild(apiPortSel);
  const shortcutsRow = row(general, 'キーボードショートカット');
  const shortcutsBtn = document.createElement('button');
  shortcutsBtn.type = 'button';
  shortcutsBtn.className = 'chip';
  shortcutsBtn.textContent = '一覧を表示';
  shortcutsBtn.addEventListener('click', () => openShortcutsModal());
  shortcutsRow.appendChild(shortcutsBtn);
  toggle(general, '歌詞を自動で追従スクロール', st.lyricsAutoScroll !== false, (v) => { st.lyricsAutoScroll = v; save({ lyricsAutoScroll: v }); });
  slider(general, '歌詞のフォントサイズ', 12, 22, 1, st.lyricsFontSize || 15, (v) => `${v}px`, (v) => { st.lyricsFontSize = v; applyLyricsSize(v); save({ lyricsFontSize: v }); });
  const accentRow = row(general, 'アクセントカラー（手動）');
  const colorInp = document.createElement('input');
  colorInp.type = 'color';
  colorInp.className = 'settings-color';
  colorInp.value = st.accentColor || '#a78bfa';
  colorInp.addEventListener('input', () => {
    st.accentColor = colorInp.value;
    if (currentSettings) currentSettings.accentColor = colorInp.value;
    applyManualAccent(colorInp.value);
    save({ accentColor: colorInp.value });
  });
  const accentReset = document.createElement('button');
  accentReset.type = 'button';
  accentReset.className = 'chip';
  accentReset.textContent = '自動に戻す';
  accentReset.addEventListener('click', () => {
    st.accentColor = '';
    if (currentSettings) currentSettings.accentColor = '';
    save({ accentColor: '' });
    if (currentArtwork) applyAccentFromArtwork(currentArtwork);
  });
  accentRow.append(colorInp, accentReset);
  const dlRow = row(general, 'ダウンロード先');
  const dlLabel = document.createElement('span');
  dlLabel.className = 's-val';
  dlLabel.textContent = st.downloadDir || 'ミュージック / LunarMusic（既定）';
  const dlBtn = document.createElement('button');
  dlBtn.type = 'button';
  dlBtn.className = 'chip';
  dlBtn.textContent = 'フォルダを選択';
  dlBtn.addEventListener('click', async () => {
    const res = await window.lunar.pickDownloadDir().catch(() => null);
    if (res && res.ok) {
      st.downloadDir = res.dir;
      save({ downloadDir: res.dir });
      dlLabel.textContent = res.dir;
    }
  });
  dlRow.append(dlLabel, dlBtn);
  const privacy = group('履歴・プライバシー');
  toggle(privacy, '再生をYouTube Music履歴に記録', st.recordYtmHistory !== false, (v) => { st.recordYtmHistory = v; save({ recordYtmHistory: v }); });
  toggle(privacy, '前回の再生状況を復元', st.resumePlayback !== false, (v) => { st.resumePlayback = v; save({ resumePlayback: v }); });
  toggle(privacy, 'Discordのステータスに表示', st.discordPresence === true, (v) => { st.discordPresence = v; save({ discordPresence: v }); });
  const discordRow = row(privacy, 'Discord Client ID');
  const discordInp = document.createElement('input');
  discordInp.type = 'text';
  discordInp.className = 'settings-select';
  discordInp.placeholder = 'DiscordアプリのClient ID（数字）';
  discordInp.value = st.discordClientId || '';
  discordInp.addEventListener('change', () => { st.discordClientId = discordInp.value.trim(); save({ discordClientId: st.discordClientId }); });
  discordRow.appendChild(discordInp);
  toggle(privacy, '検索履歴を保存', st.recordSearchHistory !== false, (v) => {
    st.recordSearchHistory = v;
    save({ recordSearchHistory: v });
    if (!v) { try { localStorage.removeItem('lunar-recent-searches'); } catch { /* ignore */ } }
  });
  toggle(privacy, '検索候補に最近再生した曲を表示', st.showRecentPlays !== false, (v) => { st.showRecentPlays = v; save({ showRecentPlays: v }); });
}

function renderLibraryFilter(kind, restore) {
  const items = libraryItems.filter((i) => kind === 'all' || i.kind === kind);
  renderSections(els.pageSections, [{ title: '', items }], { cards: true, grid: true });
  if (restore) restorePageScroll();
}
let pageShuffleTimer = null;
function renderPage(page) {
  setNav(page.kind === 'home' ? 'home' : page.kind === 'library' ? 'library' : page.kind === 'history' ? 'history' : page.kind === 'settings' ? 'settings' : '');
  els.pageHero.classList.toggle('artist-hero', page.kind === 'artist');
  els.pageHero.classList.toggle('root-hero', ['home', 'library', 'history', 'settings'].includes(page.kind));
  els.pageTitle.textContent = page.kind === 'home' ? greeting() : (page.title || '');
  els.pageSubtitle.textContent = page.kind === 'home' ? 'あなたへのおすすめ' : (page.subtitle || '');
  currentPageDescription = page.description || '';
  els.pageDescription.textContent = currentPageDescription;
  els.pageDescription.hidden = !currentPageDescription;
  if (page.thumbnail) {
    els.pageThumb.src = hiResThumb(page.thumbnail, 1600);
    els.pageThumb.style.display = '';
    els.pageThumb.style.borderRadius = page.kind === 'artist' ? '' : '16px';
  } else {
    els.pageThumb.removeAttribute('src');
    els.pageThumb.style.display = 'none';
  }
  if (page.playAll && page.playAll.id) {
    els.pagePlayAll.hidden = false;
    els.pagePlayAll.onclick = () => {
      optimisticPlay(page.playAll);
      window.lunar.playVideo(page.playAll.id, page.playAll.playlistId || '', page.playAll);
    };
    els.pageShuffle.hidden = false;
    els.pageShuffle.onclick = () => {
      const id = page.playAll.id;
      if (pageShuffleTimer) clearTimeout(pageShuffleTimer);
      optimisticPlay(page.playAll);
      window.lunar.playVideo(id, page.playAll.playlistId || '', page.playAll);
      pageShuffleTimer = setTimeout(() => {
        pageShuffleTimer = null;
        if (currentVideoId === id) window.lunar.shuffle();
      }, 2600);
    };
  } else {
    els.pagePlayAll.hidden = true;
    els.pagePlayAll.onclick = null;
    els.pageShuffle.hidden = true;
    els.pageShuffle.onclick = null;
  }
  currentPageOwned = page.kind === 'playlist' && 'owned' in page ? page.owned : null;
  els.libraryChips.hidden = page.kind !== 'library';
  updateManageBtn();
  if (page.kind === 'playlist') refreshMyPlaylists();
  if (page.kind === 'settings') {
    renderSettingsPage();
    return;
  }
  els.homeExtras.hidden = page.kind !== 'home';
  if (page.kind === 'home') {
    const picks = page.quickPicks && page.quickPicks.length
      ? page.quickPicks
      : (page.sections || []).flatMap((s) => s.items || []).filter((i) => i.kind === 'song' || i.kind === 'video').slice(0, 6);
    els.quickPicks.textContent = '';
    picks.forEach((item, i) => {
      const tile = document.createElement('button');
      tile.type = 'button';
      tile.className = 'quick-tile';
      tile.dataset.vid = item.id || '';
      tile.style.animationDelay = `${Math.min(i * 45, 400)}ms`;
      if (item.thumbnail) {
        const img = document.createElement('img');
        img.alt = '';
        img.loading = 'lazy';
        img.src = item.thumbnail;
        tile.appendChild(img);
      }
      const meta = document.createElement('span');
      meta.className = 'r-meta';
      const t = document.createElement('span');
      t.className = 'r-title';
      t.textContent = item.title;
      const sub = document.createElement('span');
      sub.className = 'r-sub';
      sub.textContent = item.subtitle || '';
      meta.append(t, sub);
      tile.appendChild(meta);
      tile.addEventListener('click', () => openItem(item));
      els.quickPicks.appendChild(tile);
    });
    const sections = [...(page.sections || [])];
    // Drop the feed's own quick-picks shelf only when the tiles above
    // already cover most of it (history-based picks leave it intact).
    const pickIds = new Set(picks.map((i) => i.id));
    const firstSongsIdx = sections.findIndex((s) => (s.items || []).some((i) => i.kind === 'song' || i.kind === 'video'));
    if (firstSongsIdx >= 0) {
      const secItems = sections[firstSongsIdx].items || [];
      const overlap = secItems.filter((i) => pickIds.has(i.id)).length;
      if (secItems.length && overlap >= Math.max(3, secItems.length / 2)) sections.splice(firstSongsIdx, 1);
    }
    renderSections(els.pageSections, sections, { cards: true, twoCol: true, grid: true });
    setupHomeMore(page);
    restorePageScroll();
    return;
  }
  if (page.kind === 'library') {
    libraryItems = (page.sections || []).flatMap((s) => s.items || []);
    const libSeen = new Set(libraryItems.map((i) => barePlId(i.id)));
    for (const lp of localPlaylists) {
      if (!libSeen.has(barePlId(lp.id))) {
        libraryItems.push({ kind: 'playlist', id: lp.id, title: lp.title, thumbnail: lp.thumbnail || '', subtitle: 'プレイリスト' });
      }
    }
    els.libraryChips.querySelectorAll('.chip[data-kind]').forEach((c) => {
      c.classList.toggle('active', c.dataset.kind === 'all');
    });
    renderLibraryFilter('all', true);
    return;
  }
  if (page.kind === 'history') {
    renderSections(els.pageSections, page.sections, {
      onDeleteItem: async (item, rowEl) => {
        rowEl.remove();
        const res = await window.lunar.deleteHistoryItem(item.id).catch((err) => ({ ok: false, error: err.message }));
        if (!res || !res.ok) {
          showToast({
            title: '履歴から削除できませんでした',
            artist: (res && res.error) || item.title
          });
          openPage('履歴', () => window.lunar.getHistory(), { kind: 'history', push: false });
        }
      }
    });
    restorePageScroll();
    return;
  }
  const numbered = page.kind === 'album' || page.kind === 'playlist';
  renderSections(els.pageSections, page.sections, { numbered, cards: page.kind === 'home' || page.kind === 'artist' });
  restorePageScroll();
}

async function openPage(title, factory, opts = {}) {
  const seq = ++navSeq;
  if (opts.push !== false) pushCurrentNav();
  currentNav = { type: 'page', kind: opts.kind || '', id: opts.id || '', title };
  setView('page');
  els.pageTitle.textContent = title;
  els.pageSubtitle.textContent = '';
  els.pageDescription.hidden = true;
  els.pageDescription.textContent = '';
  els.pageThumb.style.display = 'none';
  els.pagePlayAll.hidden = true;
  els.pageShuffle.hidden = true;
  els.pageManageBtn.hidden = true;
  els.pageSaveBtn.hidden = true;
  els.libraryChips.hidden = true;
  els.homeExtras.hidden = true;
  stopHomeMore();
  els.pageHero.classList.remove('artist-hero');
  els.pageHero.classList.remove('root-hero');
  els.pageSections.textContent = '';
  els.pageStatus.textContent = '';
  renderSkeletons(els.pageSections, 6);
  const res = await factory().catch((err) => ({ ok: false, error: (err && err.message) || '不明なエラー' }));
  if (seq !== navSeq) return;
  if (!res || !res.ok) {
    if (res && res.needsLogin) {
      els.pageStatus.textContent = 'ログインが必要です。公式ページでログインしてから戻ってきてください。';
      window.lunar.setMode('browse');
    } else {
      els.pageStatus.textContent = `読み込みに失敗しました: ${(res && res.error) || '不明なエラー'}`;
    }
    return;
  }
  els.pageStatus.textContent = '';
  renderPage(res.page);
}

/* ---------------- search ---------------- */
const KIND_LABELS = { song: '曲', video: 'ビデオ', artist: 'アーティスト', album: 'アルバム', playlist: 'プレイリスト' };
function fillSubtitleSegments(el, item, includeDuration = true) {
  const segments = (item.subtitle || '').split(' • ').map((s) => s.trim()).filter(Boolean);
  if (includeDuration && item.duration && !segments.includes(item.duration)) segments.push(item.duration);
  if (!segments.length) {
    el.textContent = item.kind || '';
    return;
  }
  segments.forEach((text, idx) => {
    let target = null;
    if (item.artistId && item.artistName && text === item.artistName) {
      target = { kind: 'artist', id: item.artistId };
    } else if (item.albumId && item.albumName && text === item.albumName) {
      target = { kind: 'album', id: item.albumId };
    }
    if (target) {
      const link = document.createElement('span');
      link.className = 'sub-link';
      link.textContent = text;
      link.addEventListener('click', (e) => { e.stopPropagation(); openItem(target); });
      el.appendChild(link);
    } else {
      el.appendChild(document.createTextNode(text));
    }
    if (idx < segments.length - 1) el.appendChild(document.createTextNode(' • '));
  });
}

function renderTopCard(item) {
  const playable = item.kind === 'song' || item.kind === 'video';
  const card = document.createElement('div');
  card.className = 'top-card top-card--' + item.kind;
  card.setAttribute('role', 'button');
  card.tabIndex = 0;
  card.setAttribute('aria-label', `${item.title}（${KIND_LABELS[item.kind] || item.kind}）`);

  if (item.thumbnail) {
    const thumbWrap = document.createElement('span');
    thumbWrap.className = 'top-thumb-wrap';
    const img = document.createElement('img');
    img.className = 'top-thumb' + (item.kind === 'artist' ? ' circle' : '');
    img.alt = '';
    img.src = hiResThumb(item.thumbnail, 480);
    thumbWrap.appendChild(img);
    if (playable) {
      const thumbPlay = document.createElement('button');
      thumbPlay.type = 'button';
      thumbPlay.className = 'top-thumb-play';
      thumbPlay.title = '再生';
      thumbPlay.setAttribute('aria-label', '再生');
      thumbPlay.innerHTML = '<svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg>';
      thumbPlay.addEventListener('click', (e) => { e.stopPropagation(); openItem(item); });
      thumbWrap.appendChild(thumbPlay);
    }
    card.appendChild(thumbWrap);
    sampleArtworkRgb(item.thumbnail, (rgb) => card.style.setProperty('--top-rgb', rgb));
  }

  const body = document.createElement('div');
  body.className = 'top-body';
  const eyebrow = document.createElement('span');
  eyebrow.className = 'top-eyebrow';
  eyebrow.textContent = KIND_LABELS[item.kind] || item.kind;
  const title = document.createElement('span');
  title.className = 'top-title';
  title.textContent = item.title;
  const sub = document.createElement('span');
  sub.className = 'top-sub';
  fillSubtitleSegments(sub, item);
  body.append(eyebrow, title, sub);
  card.appendChild(body);

  const actions = document.createElement('div');
  actions.className = 'top-actions';
  if (playable) {
    const save = document.createElement('button');
    save.type = 'button';
    save.className = 'glass-btn top-save';
    save.innerHTML = '<svg viewBox="0 0 24 24"><path d="M6 3h12v18l-6-4.2L6 21z"/></svg><span>保存</span>';
    const saveLabel = save.querySelector('span');
    save.addEventListener('click', async (e) => {
      e.stopPropagation();
      save.disabled = true;
      const res = await window.lunar.saveTrack(item.id).catch(() => null);
      save.disabled = false;
      if (res && res.ok) {
        saveLabel.textContent = '保存済み';
        save.classList.add('active');
        save.setAttribute('aria-pressed', 'true');
      } else {
        els.searchStatus.textContent = res && res.error ? res.error : '保存できませんでした（ログインが必要です）';
      }
    });
    actions.appendChild(save);
  }
  const play = document.createElement('button');
  play.type = 'button';
  play.className = 'top-play-btn';
  play.innerHTML = playable
    ? '<svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg><span>再生</span>'
    : '<svg viewBox="0 0 24 24"><path d="M5 12h14M13 5l7 7-7 7" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg><span>開く</span>';
  play.addEventListener('click', (e) => { e.stopPropagation(); openItem(item); });
  actions.appendChild(play);
  const menu = makeMenuButton(item);
  menu.classList.add('top-menu-btn');
  actions.appendChild(menu);
  card.appendChild(actions);

  card.addEventListener('click', () => openItem(item));
  card.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openItem(item); }
  });
  return card;
}

function renderSearchAll(data) {
  els.searchList.textContent = '';
  if (data.top) els.searchList.appendChild(renderTopCard(data.top));
  const groups = [
    ['songs', '曲'], ['videos', 'ビデオ'], ['albums', 'アルバム'],
    ['artists', 'アーティスト'], ['playlists', 'プレイリスト']
  ];
  let total = data.top ? 1 : 0;
  for (const [key, label] of groups) {
    const items = (data.groups && data.groups[key]) || [];
    total += items.length;
    if (!items.length) continue;
    const block = document.createElement('div');
    block.className = 'section-block';
    if (key === 'albums' || key === 'playlists') {
      const car = makeCarousel(items);
      block.append(sectionHead(label, car), car);
    } else {
      const h = document.createElement('h3');
      h.className = 'section-title';
      h.textContent = label;
      const list = document.createElement('div');
      list.className = 'section-items';
      items.forEach((item) => list.appendChild(makeRow(item)));
      block.append(h, list);
    }
    els.searchList.appendChild(block);
  }
  return total;
}

async function doSearch(q, filter) {
  const seq = ++navSeq;
  lastQuery = q;
  currentFilter = filter;
  if (currentNav.type === 'search') currentNav = { ...currentNav, query: q, filter };
  els.filterChips.querySelectorAll('.chip').forEach((c) => {
    c.classList.toggle('active', c.dataset.filter === filter);
  });
  els.searchStatus.textContent = '';
  renderSkeletons(els.searchList, 8);
  const res = await window.lunar.searchAll(q, filter).catch((err) => ({ ok: false, error: (err && err.message) || '不明なエラー' }));
  if (seq !== navSeq) return;
  if (!res || !res.ok) {
    els.searchStatus.textContent = `検索に失敗しました: ${(res && res.error) || '不明なエラー'}（Browse表示で公式検索も使えます）`;
    return;
  }
  const total = renderSearchAll(res.data);
  els.searchStatus.textContent = total ? `${total}件` : '結果が見つかりませんでした';
  if (q === savedSearchQuery && savedSearchScroll) els.searchList.scrollTop = savedSearchScroll;
}

function startSearch(q) {
  if (!q) return;
  pushRecentSearch(q);
  hideSuggestions();
  if (currentView !== 'search') pushCurrentNav();
  currentNav = { type: 'search', query: q, filter: 'all' };
  setView('search');
  els.searchTitle.textContent = `「${q}」の検索結果`;
  doSearch(q, 'all');
}
$('searchForm').addEventListener('submit', (e) => {
  e.preventDefault();
  startSearch($('searchInput').value.trim());
});

/* Search suggestions: recent searches + recent plays (empty query),
   live suggestions while typing. */
let suggestSeq = 0;
let suggestTimer = null;
function hideSuggestions() { els.searchSuggest.hidden = true; }
function recentSearches() {
  try {
    const a = JSON.parse(localStorage.getItem('lunar-recent-searches') || '[]');
    return Array.isArray(a) ? a : [];
  } catch { return []; }
}
function pushRecentSearch(q) {
  if (currentSettings && currentSettings.recordSearchHistory === false) return;
  try {
    const next = [q, ...recentSearches().filter((x) => x !== q)].slice(0, 8);
    localStorage.setItem('lunar-recent-searches', JSON.stringify(next));
  } catch { /* storage unavailable */ }
}
function suggestLabel(text) {
  const d = document.createElement('div');
  d.className = 'suggest-label';
  d.textContent = text;
  return d;
}
function suggestRow(label, sub, thumb, onClick, opts = {}) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'suggest-row';
  if (opts.icon) {
    const ic = document.createElement('span');
    ic.className = 'suggest-icon';
    ic.textContent = opts.icon;
    b.appendChild(ic);
  }
  if (thumb) {
    const img = document.createElement('img');
    img.alt = '';
    img.src = thumb;
    b.appendChild(img);
  }
  const meta = document.createElement('span');
  meta.className = 'r-meta';
  const t = document.createElement('span');
  t.className = 'r-title';
  t.textContent = label;
  meta.appendChild(t);
  if (sub) {
    const s = document.createElement('span');
    s.className = 'r-sub';
    s.textContent = sub;
    meta.appendChild(s);
  }
  b.appendChild(meta);
  if (opts.onDelete) {
    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'suggest-delete';
    del.textContent = '×';
    del.title = '履歴から削除';
    del.setAttribute('aria-label', '履歴から削除');
    del.addEventListener('mousedown', (e) => e.preventDefault());
    del.addEventListener('click', (e) => {
      e.stopPropagation();
      opts.onDelete();
    });
    b.appendChild(del);
  }
  b.addEventListener('mousedown', (e) => e.preventDefault());
  b.addEventListener('click', onClick);
  return b;
}
function deleteRecentSearch(term) {
  try {
    const next = recentSearches().filter((x) => x !== term);
    localStorage.setItem('lunar-recent-searches', JSON.stringify(next));
  } catch { /* storage unavailable */ }
  showSuggestions();
}
function clearRecentSearches() {
  try { localStorage.removeItem('lunar-recent-searches'); } catch { /* ignore */ }
  showSuggestions();
}
async function showSuggestions() {
  const seq = ++suggestSeq;
  const q = els.searchInput.value.trim();
  const panel = els.searchSuggest;
  panel.textContent = '';
  if (!q) {
    const recents = currentSettings && currentSettings.recordSearchHistory === false ? [] : recentSearches();
    if (recents.length) {
      const head = document.createElement('div');
      head.className = 'suggest-label suggest-label-row';
      const lab = document.createElement('span');
      lab.textContent = '検索履歴';
      const clear = document.createElement('button');
      clear.type = 'button';
      clear.className = 'suggest-clear';
      clear.textContent = 'すべて削除';
      clear.addEventListener('mousedown', (e) => e.preventDefault());
      clear.addEventListener('click', clearRecentSearches);
      head.append(lab, clear);
      panel.appendChild(head);
      recents.forEach((term) => panel.appendChild(suggestRow(term, '', null, () => startSearch(term), {
        icon: '◷',
        onDelete: () => deleteRecentSearch(term)
      })));
      panel.hidden = false;
    } else {
      panel.hidden = true;
    }
    try {
      if (!(currentSettings && currentSettings.showRecentPlays === false)) {
        const h = await window.lunar.getHistory();
        if (seq !== suggestSeq) return;
        const items = ((h.page && h.page.sections && h.page.sections[0] && h.page.sections[0].items) || []).slice(0, 5);
        if (items.length) {
          panel.appendChild(suggestLabel('最近再生した曲'));
          items.forEach((it) => panel.appendChild(suggestRow(it.title, it.subtitle || '', it.thumbnail, () => {
            hideSuggestions();
            optimisticPlay(it);
            window.lunar.playVideo(it.id, it.playlistId || '', serializeQueueItem(it));
          })));
        }
      }
    } catch { /* history unavailable */ }
    panel.hidden = !panel.children.length;
    return;
  }
  const res = await window.lunar.searchSuggestions(q).catch(() => ({ suggestions: [], rich: [] }));
  if (seq !== suggestSeq) return;
  const list = res.suggestions || [];
  const rich = res.rich || [];
  if (!list.length && !rich.length) { panel.hidden = true; return; }
  list.forEach((term) => panel.appendChild(suggestRow(term, '', null, () => startSearch(term), { icon: '⌕' })));
  rich.forEach((item) => panel.appendChild(suggestRow(item.title, item.subtitle || '', item.thumbnail, () => {
    hideSuggestions();
    openItem(item);
  })));
  panel.hidden = false;
}
els.searchInput.addEventListener('focus', () => showSuggestions());
els.searchInput.addEventListener('input', () => {
  clearTimeout(suggestTimer);
  suggestTimer = setTimeout(showSuggestions, 250);
});
els.searchInput.addEventListener('blur', () => setTimeout(hideSuggestions, 180));
els.filterChips.addEventListener('click', (e) => {
  const chip = e.target.closest('.chip');
  if (!chip || !lastQuery) return;
  doSearch(lastQuery, chip.dataset.filter);
});
els.navBack.addEventListener('click', backView);
els.navForward.addEventListener('click', forwardView);
els.mediaToggle.addEventListener('click', (e) => {
  const b = e.target.closest('button[data-media]');
  if (!b) return;
  setVideoMode(b.dataset.media === 'video');
});
els.libraryChips.addEventListener('click', (e) => {
  const chip = e.target.closest('.chip');
  if (!chip || !chip.dataset.kind) return;
  els.libraryChips.querySelectorAll('.chip[data-kind]').forEach((c) => c.classList.toggle('active', c === chip));
  renderLibraryFilter(chip.dataset.kind);
});
/* ---------------- playback state ---------------- */
function applyMode(m) {
  mode = m;
  els.modeBtn.textContent = m === 'browse' ? 'Player' : 'Browse';
  els.playerView.style.visibility = m === 'browse' ? 'hidden' : 'visible';
}

function syncPanelBtnStates() {
  els.queueBtn.classList.toggle('active', panelType === 'queue');
  els.barQueue.classList.toggle('active', panelType === 'queue');
  els.lyricsBtn.classList.toggle('active', panelType === 'lyrics');
  els.barLyrics.classList.toggle('active', panelType === 'lyrics');
}
let sidePanelCloseTimer = null;
function closeSidePanel() {
  panelType = '';
  els.sidePanel.classList.remove('lyrics-mode');
  syncPanelBtnStates();
  if (els.sidePanel.hidden) return;
  els.sidePanel.classList.add('closing');
  clearTimeout(sidePanelCloseTimer);
  sidePanelCloseTimer = setTimeout(() => {
    sidePanelCloseTimer = null;
    els.sidePanel.hidden = true;
    els.sidePanel.classList.remove('closing');
  }, reduceMotionSetting ? 0 : 260);
}
function openSidePanelShell(type, title) {
  panelType = type;
  if (sidePanelCloseTimer) { clearTimeout(sidePanelCloseTimer); sidePanelCloseTimer = null; }
  els.sidePanel.classList.remove('closing');
  els.sidePanel.hidden = false;
  els.sidePanel.classList.toggle('lyrics-mode', type === 'lyrics');
  els.sidePanelTitle.textContent = title;
  els.sidePanelStatus.textContent = '';
  syncPanelBtnStates();
}
function updateLyricsActive(force, posSec) {
  if (panelType !== 'lyrics' || !panelLyricsSynced || !panelLyricsSynced.length) return;
  const cur = posSec != null ? posSec : currentTimeSec;
  let idx = -1;
  for (let i = 0; i < panelLyricsSynced.length; i++) {
    if (panelLyricsSynced[i].t <= cur) idx = i;
    else break;
  }
  if (idx < 0) idx = 0;
  if (idx === lastActiveLineIdx && !force) return;
  lastActiveLineIdx = idx;
  const lines = els.sidePanelBody.querySelectorAll('.lyric-line');
  lines.forEach((el, i) => el.classList.toggle('active', i === idx));
  if (force || (currentSettings && currentSettings.lyricsAutoScroll === false)) {
    // manual setting off: only position once when the panel opens (force)
    if (!force) return;
  }
  if (force || Date.now() - lyricsManualAt > 4000) {
    const el = lines[idx];
    if (el) els.sidePanelBody.scrollTop = el.offsetTop - els.sidePanelBody.clientHeight / 2;
  }
}
let panelQueue = { items: [], index: -1 };
let sidebarPlaylistsCollapsed = false;
function applySidebarCollapse() {
  if (els.sidebarPlaylists) els.sidebarPlaylists.classList.toggle('collapsed', sidebarPlaylistsCollapsed);
}
let panelOfficialItems = [];
let panelCurrentIndex = -1;
function makeCurrentQueueRow(item) {
  const row = document.createElement('div');
  row.className = 'search-row current';
  row.title = '再生中';
  if (item.id) row.dataset.vid = item.id;
  const wrap = document.createElement('span');
  wrap.className = 'thumb-wrap' + (item.kind === 'video' ? ' video' : '');
  if (item.thumbnail) {
    const img = document.createElement('img');
    img.alt = '';
    img.src = item.thumbnail;
    wrap.appendChild(img);
  }
  const meta = document.createElement('span');
  meta.className = 'r-meta';
  const t = document.createElement('span');
  t.className = 'r-title';
  t.textContent = item.title || '';
  const s = document.createElement('span');
  s.className = 'r-sub';
  s.textContent = item.subtitle || '';
  meta.append(t, s);
  row.append(wrap, meta);
  return row;
}
// One unified queue list showing the full sequence (already-played prefix,
// current track in place, then upcoming tracks) and scrolling the current
// track into view. Every row except the current one can be drag-reordered
// in the seeded queue; in guest mode the list is display-only.
let queueFlashId = '';
let queueScrollToCurrentPending = false;
let lastQueueSig = '';
let queueDragActive = false;
let queueRerenderPending = false;
let lastQueueRows = [];
let lastQueueCustomActive = false;
let queueDragState = null;
function queueDragResetVisual(st) {
  if (st.placeholder) st.placeholder.remove();
  if (st.row) {
    st.row.classList.remove('queue-row-dragging');
    st.row.style.cssText = '';
  }
}
function queueDragFinish(commit) {
  const st = queueDragState;
  queueDragState = null;
  queueDragActive = false;
  if (!st) return;
  document.removeEventListener('click', st.suppressClick, true);
  if (!commit) {
    queueDragResetVisual(st);
    if (queueRerenderPending) {
      queueRerenderPending = false;
      renderQueuePanelContent();
    }
  }
}
async function queueDragPointerDown(e) {
  if (e.button !== undefined && e.button !== 0) return;
  const row = e.target.closest ? e.target.closest('.search-row') : null;
  if (!row || !els.sidePanelBody.contains(row)) return;
  if (e.target.closest && e.target.closest('button')) return;
  const cidx = Number(row.dataset.cidx);
  if (Number.isNaN(cidx)) return;
  // Recover from any stale drag state (lost pointerup, etc.).
  if (queueDragState) queueDragFinish(false);
  queueDragActive = true;
  const st = {
    row,
    wrap: row.parentElement,
    fromIndex: cidx,
    currentId: panelQueue.items[panelQueue.index] && panelQueue.items[panelQueue.index].id,
    startY: e.clientY,
    rect0: row.getBoundingClientRect(),
    dragging: false,
    placeholder: null,
    suppressClick: (ev) => { ev.preventDefault(); ev.stopPropagation(); }
  };
  queueDragState = st;
  try { row.setPointerCapture(e.pointerId); } catch { /* not critical */ }
  // In guest (official) queue mode there is no custom queue yet:
  // seed one from the displayed rows so dragging works there too.
  if (!lastQueueCustomActive && lastQueueRows.length) {
    st.seedPromise = (async () => {
      try {
        panelQueue = await window.lunar.setCustomQueue({ items: lastQueueRows.slice(), index: panelCurrentIndex });
        lastQueueCustomActive = true;
      } catch { /* keep dragging against panelQueue as-is */ }
      st.currentId = panelQueue.items[panelQueue.index] && panelQueue.items[panelQueue.index].id;
      st.fromIndex = Number(row.dataset.cidx);
    })();
    await st.seedPromise;
  }
}
function queueDragMove(e) {
  const st = queueDragState;
  if (!st || !st.row) return;
  if (!document.contains(st.row)) { queueDragFinish(false); return; }
  const dy = e.clientY - st.startY;
  if (!st.dragging && Math.abs(dy) < 6) return;
  const body = els.sidePanelBody;
  const bodyRect = body.getBoundingClientRect();
  if (e.clientY < bodyRect.top + 36) body.scrollTop -= 14;
  else if (e.clientY > bodyRect.bottom - 36) body.scrollTop += 14;
  if (!st.dragging) {
    st.dragging = true;
    // Capture row centers in the ORIGINAL layout: insertion follows
    // the standard center-crossing rule against these fixed points
    // (live rects shift mid-drag and made small drags unreliable).
    st.mids = Array.from(st.wrap.children)
      .filter((el) => el.classList && el.classList.contains('search-row') && el !== st.row)
      .map((el) => { const r = el.getBoundingClientRect(); return { el, mid: r.top + r.height / 2 }; });
    st.startScrollTop = body.scrollTop;
    const placeholder = document.createElement('div');
    placeholder.className = 'queue-drop-placeholder';
    placeholder.style.height = `${st.rect0.height}px`;
    placeholder.style.pointerEvents = 'none';
    st.row.after(placeholder);
    st.placeholder = placeholder;
    st.row.classList.add('queue-row-dragging');
    st.row.style.width = `${st.rect0.width}px`;
    st.row.style.position = 'fixed';
    st.row.style.left = `${st.rect0.left}px`;
    st.row.style.top = `${st.rect0.top}px`;
    st.row.style.margin = '0';
    st.row.style.pointerEvents = 'none';
    document.addEventListener('click', st.suppressClick, true);
  }
  st.row.style.transform = `translateY(${e.clientY - st.startY}px) scale(1.01)`;
  const y = e.clientY + (body.scrollTop - (st.startScrollTop || 0));
  // Direction-aware crossing: equality at the target row's center
  // must count as "reached" (down: pass it, up: reach it), otherwise
  // one-slot drags ending exactly on the neighbour never swap.
  const upward = e.clientY - st.startY < 0;
  let inserted = false;
  for (const m of st.mids || []) {
    if (upward ? y <= m.mid : y < m.mid) { st.wrap.insertBefore(st.placeholder, m.el); inserted = true; break; }
  }
  if (!inserted) st.wrap.appendChild(st.placeholder);
}
async function queueDragUp() {
  const st = queueDragState;
  if (!st) return;
  const wasDragging = st.dragging;
  const placeholder = st.placeholder;
  const row = st.row;
  const wrap = st.wrap;
  queueDragState = null;
  queueDragActive = false;
  setTimeout(() => document.removeEventListener('click', st.suppressClick, true), 80);
  if (st.seedPromise) await st.seedPromise;
  const fromIndex = st.fromIndex;
  if (!wasDragging) {
    if (queueRerenderPending) { queueRerenderPending = false; renderQueuePanelContent(); }
    return;
  }
  let insertIdx = 0;
  for (const el of wrap.children) {
    if (el === placeholder) break;
    if (el !== row && el.classList && el.classList.contains('search-row')) insertIdx++;
  }
  const items = panelQueue.items.slice();
  const moved = items.splice(fromIndex, 1)[0];
  if (!moved) {
    queueDragResetVisual(st);
    if (queueRerenderPending) { queueRerenderPending = false; renderQueuePanelContent(); }
    return;
  }
  const finalIdx = Math.min(insertIdx, items.length);
  if (finalIdx === fromIndex) {
    queueDragResetVisual(st);
    if (queueRerenderPending) { queueRerenderPending = false; renderQueuePanelContent(); }
    return;
  }
  items.splice(finalIdx, 0, moved);
  const oldIndex = panelQueue.index;
  let newIndex = oldIndex;
  if (oldIndex >= 0) {
    if (oldIndex === fromIndex) newIndex = finalIdx;
    else if (fromIndex < oldIndex && finalIdx >= oldIndex) newIndex = oldIndex - 1;
    else if (fromIndex > oldIndex && finalIdx <= oldIndex) newIndex = oldIndex + 1;
  }
  // Commit in place: drop the dragged row where the placeholder is
  // instead of re-rendering the whole list (no refresh/flicker).
  if (placeholder && placeholder.parentNode === wrap) placeholder.replaceWith(row);
  else wrap.appendChild(row);
  row.classList.remove('queue-row-dragging');
  row.style.cssText = '';
  let pos = 0;
  for (const el of wrap.querySelectorAll('.search-row')) {
    el.dataset.cidx = String(pos);
    el.classList.toggle('q-played', newIndex >= 0 && pos < newIndex);
    const idxEl = el.querySelector('.q-index');
    if (idxEl) idxEl.textContent = String(pos + 1).padStart(2, '0');
    pos++;
  }
  try {
    panelQueue = await window.lunar.setCustomQueue({ items, index: newIndex >= 0 ? newIndex : panelQueue.index });
    row.classList.add('queue-flash');
    setTimeout(() => row.classList.remove('queue-flash'), 3200);
  } catch {
    queueRerenderPending = true;
  }
  if (queueRerenderPending) {
    queueRerenderPending = false;
    renderQueuePanelContent();
  }
}
function queueDragCancel() {
  queueDragFinish(false);
}
els.sidePanelBody.addEventListener('pointerdown', queueDragPointerDown);
window.addEventListener('pointermove', queueDragMove);
window.addEventListener('pointerup', queueDragUp);
window.addEventListener('pointercancel', queueDragCancel);
window.addEventListener('blur', queueDragCancel);
function renderUnifiedQueue(container, rows, currentIndex, customActive) {
  panelCurrentIndex = currentIndex;
  lastQueueRows = rows;
  lastQueueCustomActive = customActive;
  const prevScroll = els.sidePanelBody.scrollTop;
  container.textContent = '';
  const head = document.createElement('div');
  head.className = 'section-head';
  const h = document.createElement('h3');
  h.className = 'section-title';
  h.textContent = 'キュー';
  head.appendChild(h);
  if (customActive) {
    const clearBtn = document.createElement('button');
    clearBtn.type = 'button';
    clearBtn.className = 'suggest-clear';
    clearBtn.textContent = 'すべて削除';
    clearBtn.addEventListener('click', async () => {
      panelQueue = await window.lunar.clearCustomQueue();
      renderQueuePanelContent();
    });
    head.appendChild(clearBtn);
  }
  container.appendChild(head);
  const wrap = document.createElement('div');
  wrap.className = 'section-items';
  let flashRow = null;
  rows.forEach((item, i) => {
    const row = i === currentIndex ? makeCurrentQueueRow(item) : makeRow(item, i);
    if (queueFlashId && item.id === queueFlashId) {
      row.classList.add('queue-flash');
      flashRow = row;
    }
    const lead = document.createElement('span');
    if (i === currentIndex) {
      lead.className = 'q-eq';
      lead.innerHTML = '<i></i><i></i><i></i>';
    } else {
      lead.className = 'q-index';
      lead.textContent = String(i + 1).padStart(2, '0');
      if (i < currentIndex) row.classList.add('q-played');
    }
    row.prepend(lead);
    row.dataset.cidx = String(i);
    row.classList.add('queue-draggable');
    if (customActive) row.title = 'ドラッグで並べ替え';
    wrap.appendChild(row);
  });
  if (queueFlashId) queueFlashId = '';
  container.appendChild(wrap);
  const currentRow = currentIndex >= 0 ? wrap.children[currentIndex] : null;
  return { prevScroll, flashRow, currentRow };
}
async function renderQueuePanelContent() {
  // A drag in progress owns the DOM; defer re-renders until it ends
  // (replacing rows mid-drag is what made drags intermittently die).
  if (queueDragActive) { queueRerenderPending = true; return; }
  const seq = ++panelSeq;
  const qs = await window.lunar.getCustomQueue().catch(() => null);
  if (qs && Array.isArray(qs.items)) panelQueue = qs;
  if (seq !== panelSeq || panelType !== 'queue') return;
  const scrollToCurrent = queueScrollToCurrentPending;
  queueScrollToCurrentPending = false;
  const applyScroll = (info) => {
    requestAnimationFrame(() => {
      const body = els.sidePanelBody;
      const centerRow = (rowEl) => {
        if (!rowEl) return;
        const bodyRect = body.getBoundingClientRect();
        const rowRect = rowEl.getBoundingClientRect();
        body.scrollTop += rowRect.top - bodyRect.top - 90;
      };
      if (info && info.flashRow) centerRow(info.flashRow);
      else if (scrollToCurrent && info && info.currentRow) centerRow(info.currentRow);
      else if (info) body.scrollTop = info.prevScroll;
    });
  };
  const swapIn = (rows, currentIndex, customActive) => {
    const sig = `${customActive}|${currentIndex}|${rows.map((i) => i.id).join(',')}`;
    const hasContent = !!els.sidePanelBody.querySelector('.section-block');
    if (sig === lastQueueSig && hasContent && !queueFlashId && !scrollToCurrent) return;
    lastQueueSig = sig;
    const box = document.createElement('div');
    box.className = 'section-block';
    const info = renderUnifiedQueue(box, rows, currentIndex, customActive);
    els.sidePanelBody.textContent = '';
    els.sidePanelBody.appendChild(box);
    applyScroll(info);
  };
  if (!currentVideoId) {
    if (panelQueue.items.length) swapIn(panelQueue.items, panelQueue.index, panelQueue.index >= 0);
    return;
  }
  if (!els.sidePanelBody.querySelector('.section-block')) {
    const skel = document.createElement('div');
    els.sidePanelBody.textContent = '';
    els.sidePanelBody.appendChild(skel);
    renderSkeletons(skel, 6);
  }
  const res = await window.lunar.getQueue(currentVideoId).catch((err) => ({ ok: false, error: (err && err.message) || '不明なエラー' }));
  if (seq !== panelSeq || panelType !== 'queue') return;
  if (!res || !res.ok) {
    els.sidePanelStatus.textContent = `読み込みに失敗しました: ${(res && res.error) || '不明なエラー'}`;
    return;
  }
  const official = (res.page.sections || []).flatMap((s) => s.items || []);
  panelOfficialItems = official;
  const seeded = panelQueue.index >= 0 && panelQueue.items.length > 0
    && panelQueue.items[panelQueue.index] && panelQueue.items[panelQueue.index].id === currentVideoId;
  if (seeded) {
    swapIn(panelQueue.items, panelQueue.index, true);
  } else {
    swapIn(official, official.findIndex((i) => i.id === currentVideoId), false);
  }
}
async function openQueuePanel() {
  if (panelType === 'queue') { closeSidePanel(); return; }
  openSidePanelShell('queue', 'Up next');
  if (!currentVideoId) {
    els.sidePanelStatus.textContent = '曲を再生してください';
    const qs = await window.lunar.getCustomQueue().catch(() => null);
    if (qs && Array.isArray(qs.items)) panelQueue = qs;
    if (panelQueue.items.length) {
      const box = document.createElement('div');
      box.className = 'section-block';
      els.sidePanelBody.appendChild(box);
      const info = renderUnifiedQueue(box, panelQueue.items, panelQueue.index, panelQueue.index >= 0);
      if (info && info.currentRow) {
        requestAnimationFrame(() => {
          const body = els.sidePanelBody;
          body.scrollTop += info.currentRow.getBoundingClientRect().top - body.getBoundingClientRect().top - 90;
        });
      }
    }
    return;
  }
  queueScrollToCurrentPending = true;
  renderQueuePanelContent();
}
function renderLyricsLines(lines) {
  els.sidePanelBody.textContent = '';
  for (const line of lines) {
    const p = document.createElement('div');
    p.className = 'lyric-line';
    p.textContent = line;
    els.sidePanelBody.appendChild(p);
  }
  if (!lines.length) els.sidePanelStatus.textContent = '歌詞が見つかりませんでした';
}
async function openLyricsPanel(forceOpen) {
  if (!forceOpen && panelType === 'lyrics') { closeSidePanel(); return; }
  const seq = ++panelSeq;
  openSidePanelShell('lyrics', 'Lyrics');
  if (!currentVideoId) {
    els.sidePanelStatus.textContent = '曲を再生してください';
    els.sidePanelBody.textContent = '';
    panelLyricsLines = [];
    panelLyricsSynced = null;
    return;
  }
  if (lastLyricsId === currentVideoId && panelLyricsLines.length) {
    renderLyricsLines(panelLyricsSynced ? panelLyricsSynced.map((x) => x.text) : panelLyricsLines);
    updateLyricsActive(true);
    return;
  }
  renderLyricsSkeleton();
  const res = await window.lunar.getLyrics(currentVideoId, currentTitleText, currentArtistText, currentDurationSec)
    .catch((err) => ({ ok: false, error: (err && err.message) || '不明なエラー' }));
  if (seq !== panelSeq || panelType !== 'lyrics') return;
  if (!res || !res.ok) {
    els.sidePanelStatus.textContent = `歌詞の取得に失敗しました: ${(res && res.error) || '不明なエラー'}`;
    els.sidePanelBody.textContent = '';
    return;
  }
  panelLyricsLines = res.lines || [];
  panelLyricsSynced = res.synced && res.synced.length ? res.synced : null;
  lastLyricsId = currentVideoId;
  lastActiveLineIdx = -1;
  const displayLines = panelLyricsSynced ? panelLyricsSynced.map((x) => x.text) : panelLyricsLines;
  renderLyricsLines(displayLines);
  lyricsManualAt = 0;
  updateLyricsActive(true);
}

let lastToastId = '';
let pendingToast = null;
let toastTimer = null;
function showToast(s) {
  if (currentSettings && currentSettings.toastEnabled === false) return;
  els.toastTitle.textContent = s.title || '';
  els.toastArtist.textContent = s.artist || '';
  if (s.artwork) {
    els.toastArt.src = s.artwork;
    els.toastArt.hidden = false;
  } else {
    els.toastArt.removeAttribute('src');
    els.toastArt.hidden = true;
  }
  els.trackToast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { els.trackToast.hidden = true; }, 4500);
}
function fmtSpeed(r) {
  const v = Math.round((Number(r) || 1) * 100) / 100;
  return v === 1 ? '1.0x' : `${v}x`;
}

window.lunar.onState((s) => {
  if (!s) return;
  if (pendingOptimisticId && Date.now() - pendingOptimisticAt > 8000) {
    pendingOptimisticId = '';
  }
  const prevVideoIdForState = currentVideoId;
  const staleForPending = !!pendingOptimisticId && s.videoId !== pendingOptimisticId;
  if (s.videoId && !staleForPending) currentVideoId = s.videoId;
  if (s.videoId && !staleForPending && s.videoId !== lastToastId) {
    const firstToast = !lastToastId;
    lastToastId = s.videoId;
    lastLyricsId = '';
    panelLyricsSynced = null;
    panelLyricsLines = [];
    lastActiveLineIdx = -1;
    if (abLoop) clearABLoop();
    if (panelType === 'queue') {
      queueScrollToCurrentPending = true;
      renderQueuePanelContent();
    } else if (panelType === 'lyrics') {
      openLyricsPanel(true);
    }
    // On auto-advance the first packet for the new track can still carry
    // the previous track's MediaSession title; toasting that shows the
    // wrong song for 4.5s. Defer until the title actually changes.
    if (!firstToast && s.title && s.title !== currentTitleText) showToast(s);
    else if (!firstToast) pendingToast = { id: s.videoId, title: s.title || '', at: Date.now() };
    const wantRate = currentSettings && currentSettings.playbackRate;
    if (wantRate && Math.abs((s.playbackRate || 1) - wantRate) > 0.01 && !s.isAd) {
      window.lunar.setSpeed(wantRate);
    }
  } else if (pendingToast && s.videoId === pendingToast.id) {
    if (s.title && s.title !== pendingToast.title) {
      pendingToast = null;
      showToast(s);
    } else if (Date.now() - pendingToast.at > 3000) {
      pendingToast = null;
      if (s.title) showToast(s);
    }
  }
  // While the guest is away from the watch page (e.g. library-save
  // toggle), its state packets carry no videoId; ignoring them keeps
  // the player's title/artwork/play state frozen instead of blanking.
  if (!s.videoId && prevVideoIdForState) return;
  els.speedBtn.textContent = fmtSpeed(s.playbackRate);
  if (!staleForPending) {
    currentArtistId = s.artistId || '';
    currentAlbumId = s.albumId || '';
    els.artist.classList.toggle('clickable', !!currentArtistId);
    els.album.classList.toggle('clickable', !!currentAlbumId);
  }
  // While a clicked track is still loading, guest state may briefly keep
  // reporting the previous track; don't let it overwrite the optimistic
  // title/artwork/progress that were shown instantly on click.
  if (!els.nextUp.hidden && nextUpFromId && s.videoId && s.videoId !== nextUpFromId) hideNextUp();
  else if (!els.nextUp.hidden && s.duration && s.currentTime < s.duration - 12) hideNextUp();
  if (s.title && !staleForPending) { setTrackTitle(s.title); els.miniTitle.textContent = s.title; currentTitleText = s.title; }
  if (s.artist && !staleForPending) { els.artist.textContent = s.artist; els.miniArtist.textContent = s.artist; currentArtistText = s.artist; }
  if (!staleForPending) {
    currentTimeSec = s.currentTime || 0;
    currentDurationSec = s.duration || 0;
    lastStateAt = Date.now();
    currentRate = s.playbackRate || 1;
    isPlayingState = !s.paused && !s.isAd;
    els.album.textContent = s.album || '';
  }

  const art = staleForPending ? lastStateArtwork : (s.artwork || '');
  if (art && art !== lastStateArtwork) {
    lastStateArtwork = art;
    currentArtVideoId = s.videoId || '';
    if (!rejectedArtUrls.has(art)) els.miniArt.src = art;
    // Keep the item's own full-frame thumbnail when we have one for
    // this track: the MediaSession artwork is a cropped variant, which
    // made the picture appear cropped when it replaced the preview at
    // playback start (landscape thumbnails on song-kind items too).
    // Without an optimistic thumbnail (auto-advance, restore, API),
    // derive the plain full-frame sddefault for ytimg artwork instead
    // of the cropped signed MediaSession variant.
    const displayArt = (optimisticThumbUrl && optimisticThumbForId === s.videoId)
      ? optimisticThumbUrl
      : (/i\.ytimg\.com\/vi\//.test(art) && s.videoId)
        ? `https://i.ytimg.com/vi/${s.videoId}/sddefault.jpg`
        : hiResThumb(art);
    if (displayArt !== currentArtwork && !rejectedArtUrls.has(displayArt)) {
      const alreadyShowing = els.art.src === displayArt;
      currentArtwork = displayArt;
      document.body.classList.add('has-art');
      if (!alreadyShowing) {
        els.art.src = displayArt;
        els.artFrame.classList.remove('swap');
        void els.artFrame.offsetWidth; // restart the entrance animation
        els.artFrame.classList.add('swap');
      }
      applyAccentFromArtwork(displayArt);
      setBlurArtwork(displayArt);
    }
  } else if (!art && s.videoId && s.videoId !== prevVideoIdForState && optimisticThumbForId !== s.videoId) {
    // Keep the previous artwork during transient empty-art packets for
    // the same track (e.g. while the guest reloads); only clear it
    // when the track actually changed without artwork.
    document.body.classList.remove('has-art');
  }

  const playing = !s.paused && !s.isAd;
  if (pendingOptimisticId && s.videoId === pendingOptimisticId && !s.paused) {
    currentTrackKind = pendingOptimisticKind || currentTrackKind;
    pendingOptimisticId = '';
    if (document.body.classList.contains('expanded')) setTimeout(() => setVideoMode(currentTrackKind === 'video'), 60);
  }
  const playingForUi = playing || !!(pendingOptimisticId && s.videoId === pendingOptimisticId);
  document.body.classList.toggle('playing', playingForUi);
  els.status.textContent = s.isAd ? '広告を再生中' : (playing ? '再生中' : (pendingOptimisticId && s.videoId === pendingOptimisticId ? '読み込み中' : '一時停止中'));
  els.shuffleBtn.classList.toggle('active', !!s.shuffleActive);
  setRepeatMode(els.repeatBtn, s.repeatLabel);
  els.barShuffle.classList.toggle('active', !!s.shuffleActive);
  setRepeatMode(els.barRepeat, s.repeatLabel);
  els.likeBtn.classList.toggle('active', !!s.liked);
  els.barLike.classList.toggle('active', !!s.liked);

  if (!staleForPending) {
    duration = s.duration || 0;
    els.durTime.textContent = fmt(duration);
    els.curTime.textContent = fmt(s.currentTime);
    const pct = duration > 0 ? (s.currentTime / duration) * 100 : 0;
    if (!seeking) {
      els.seek.value = String(Math.round(pct * 10));
      updateSeekFill(pct);
    }
    els.miniSeekFill.style.width = `${pct}%`;
    document.querySelectorAll('.search-row.current, .card-item.current').forEach((el) => el.classList.remove('current'));
    if (s.videoId) {
      document.querySelectorAll(`[data-vid="${CSS.escape(s.videoId)}"]`).forEach((el) => el.classList.add('current'));
    }
  }
  if (panelType === 'lyrics') updateLyricsActive(false);
  if (document.activeElement !== els.volume) els.volume.value = String(Math.round((s.volume ?? 0.8) * 100));
  if (document.activeElement !== els.barVolume) els.barVolume.value = String(Math.round((s.volume ?? 0.8) * 100));
});
// Smooth progress between state polls (main polls every 500ms while playing):
// interpolate from the last received position instead of stepping.
function estimatedPositionSec() {
  if (!isPlayingState) return currentTimeSec || 0;
  const est = currentTimeSec + ((Date.now() - lastStateAt) / 1000) * currentRate;
  return duration ? Math.min(duration, est) : est;
}
setInterval(() => {
  if (!isPlayingState || !duration || seeking) return;
  const est = estimatedPositionSec();
  els.curTime.textContent = fmt(est);
  const pct = (est / duration) * 100;
  els.seek.value = String(Math.round(pct * 10));
  updateSeekFill(pct);
  els.miniSeekFill.style.width = `${pct}%`;
  if (panelType === 'lyrics') updateLyricsActive(false, est);
}, 200);
function applyAllSettings(st) {
  if (!st) return;
  mergeSettings(st);
  if (st.accentColor) applyManualAccent(st.accentColor);
  if (st.lyricsFontSize) applyLyricsSize(st.lyricsFontSize);
  applyTheme(st.theme);
  applyReduceMotion(st.reduceMotion === true);
  visualizerSetting = st.visualizer !== false;
  syncVizState();
  applyVizIntensity(st.vizIntensity);
  applyVizBars(st.vizBarWidth, st.vizBarHeight, st.vizBarCount);
  applyVizParams(st);
  applyUnofficialNote(st.showUnofficialNote !== false);
  applyAmbientClock(st.showAmbientClock !== false);
  applyKeyBindings(st.keyBindings);
  applyPitchSettings(st);
  applyMoonPhase(st.showMoonPhase === true);
  sidebarPlaylistsCollapsed = st.sidebarPlaylistsCollapsed === true;
  applySidebarCollapse();
}
window.lunar.onMode(applyMode);
window.lunar.onMiniMode((m) => document.body.classList.toggle('mini-mode', m));
window.lunar.getMode().then(applyMode);

function loadSidebarPlaylists() {
  window.lunar.getLibrary().then((res) => {
    if (!res || !res.ok || !res.page) return;
    const items = (res.page.sections || []).flatMap((s) => s.items || [])
      .filter((i) => i.kind === 'playlist');
    const seenIds = new Set(items.map((i) => barePlId(i.id)));
    for (const lp of localPlaylists) {
      if (!seenIds.has(barePlId(lp.id))) items.push({ kind: 'playlist', id: lp.id, title: lp.title, thumbnail: lp.thumbnail || '' });
    }
    if (!items.length) {
      els.sidebarPlaylistItems.textContent = '';
      els.sidebarPlaylists.hidden = true;
      return;
    }
    els.sidebarPlaylistItems.textContent = '';
    items.slice(0, 16).forEach((item) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'sidebar-playlist-item';
      if (item.thumbnail) {
        const img = document.createElement('img');
        img.alt = '';
        img.src = item.thumbnail;
        b.appendChild(img);
      } else {
        const ph = document.createElement('span');
        ph.className = 'pl-ph';
        ph.textContent = '♪';
        b.appendChild(ph);
      }
      const name = document.createElement('span');
      name.className = 'pl-name';
      name.textContent = item.title;
      b.appendChild(name);
      b.title = item.title;
      b.addEventListener('click', () => openItem(item));
      els.sidebarPlaylistItems.appendChild(b);
    });
    els.sidebarPlaylists.hidden = false;
  }).catch(() => {});
}
loadSidebarPlaylists();
refreshMyPlaylists();
document.getElementById('sidebarPlaylistsToggle')?.addEventListener('click', (e) => {
  if (e.target.closest('#sidebarNewPlaylistBtn')) return;
  sidebarPlaylistsCollapsed = !sidebarPlaylistsCollapsed;
  applySidebarCollapse();
  window.lunar.setSettings({ sidebarPlaylistsCollapsed }).then((st) => {
    mergeSettings(st);
  }).catch(() => {});
});

/* ---------------- controls ---------------- */
async function playNextAction() {
  const r = await window.lunar.next().catch(() => null);
  if (r && r.custom && r.item) {
    optimisticPlay(r.item);
    queueScrollToCurrentPending = true;
    if (panelType === 'queue') renderQueuePanelContent();
  }
}

function optimisticToggle() {
  document.body.classList.toggle('playing');
  window.lunar.toggle();
}
els.playBtn.addEventListener('click', () => optimisticToggle());
els.miniPlay.addEventListener('click', (e) => { e.stopPropagation(); optimisticToggle(); });
async function prevAction() {
  const r = await window.lunar.prev().catch(() => null);
  if (r && r.custom && r.item) optimisticPlay(r.item);
}
els.miniPrev.addEventListener('click', (e) => { e.stopPropagation(); prevAction(); });
els.miniNext.addEventListener('click', (e) => { e.stopPropagation(); playNextAction(); });
els.miniMain.addEventListener('click', () => {
  if (document.body.classList.contains('mini-mode')) { window.lunar.miniMode(); return; }
  goPlayer();
});
els.miniModeBtn.addEventListener('click', (e) => { e.stopPropagation(); window.lunar.miniMode(); });
els.miniPlayer.addEventListener('click', (e) => {
  if (document.body.classList.contains('mini-mode')) return;
  if (e.target.closest('button, input')) return;
  goPlayer();
});
els.playerClose.addEventListener('click', () => closeExpanded());
els.likeBtn.addEventListener('click', () => window.lunar.like());
els.trackToast.addEventListener('click', () => {
  els.trackToast.hidden = true;
  if (!document.body.classList.contains('expanded')) openExpanded();
});
const SPEEDS = [1, 1.25, 1.5, 2, 0.5];
els.speedBtn.addEventListener('click', () => {
  const cur = (currentSettings && currentSettings.playbackRate) || 1;
  const curIdx = SPEEDS.findIndex((v) => Math.abs(v - cur) < 0.001);
  const next = SPEEDS[(curIdx + 1) % SPEEDS.length];
  window.lunar.setSpeed(next);
  els.speedBtn.textContent = fmtSpeed(next);
  if (currentSettings) currentSettings.playbackRate = next;
  window.lunar.setSettings({ playbackRate: next }).then((st) => { mergeSettings(st); }).catch(() => {});
});
els.winMin.addEventListener('click', () => window.lunar.minimize());
els.winMax.addEventListener('click', () => window.lunar.toggleMaximize());
els.winClose.addEventListener('click', () => window.lunar.close());
document.getElementById('toolbar').addEventListener('dblclick', (e) => {
  if (e.target.closest('button, input, .search-suggest')) return;
  window.lunar.toggleMaximize();
});
window.addEventListener('mousedown', (e) => {
  if (e.button === 3) { e.preventDefault(); backView(); }
  else if (e.button === 4) { e.preventDefault(); forwardView(); }
}, true);
window.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    els.searchInput.focus();
    els.searchInput.select();
    return;
  }
  if (e.key === 'Escape') {
    if (els.modalOverlay && !els.modalOverlay.hidden) { closeModal(); return; }
    if (els.contextMenu && !els.contextMenu.hidden) { hideContextMenu(); return; }
    if (!els.searchSuggest.hidden) { hideSuggestions(); return; }
    if (panelType) { closeSidePanel(); return; }
    if (document.body.classList.contains('theater')) { toggleTheater(false); return; }
    if (document.body.classList.contains('expanded')) closeExpanded();
    return;
  }
  if (els.modalOverlay && !els.modalOverlay.hidden) return;
  const t = e.target;
  if (t && t.matches && t.matches('input, textarea, select, [contenteditable]')) return;
  if (e.altKey && e.key === 'ArrowLeft') { e.preventDefault(); backView(); return; }
  if (e.altKey && e.key === 'ArrowRight') { e.preventDefault(); forwardView(); return; }
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const desc = keyDescriptor(e);
  if (!desc) return;
  const action = KEY_ACTIONS.find((a) => bindingFor(a.id).includes(desc));
  if (!action) return;
  switch (action.id) {
    case 'toggle':
      if (desc === 'Space' && t && t.closest && t.closest('button, [role="button"], a')) return;
      if (desc === 'Space') e.preventDefault();
      optimisticToggle();
      break;
    case 'seekBack': {
      const nextPos = Math.max(0, estimatedPositionSec() - 5);
      currentTimeSec = nextPos;
      lastStateAt = Date.now();
      window.lunar.seek(nextPos);
      break;
    }
    case 'seekForward': {
      const rawNext = estimatedPositionSec() + 5;
      const nextPos = duration ? Math.min(duration, rawNext) : rawNext;
      currentTimeSec = nextPos;
      lastStateAt = Date.now();
      if (abLoop && abLoop.b != null && (nextPos < abLoop.a || nextPos > abLoop.b)) {
        clearABLoop('シークしたためA-Bリピートを解除しました');
      }
      window.lunar.seek(nextPos);
      break;
    }
    case 'mute': window.lunar.mute(); break;
    case 'next': playNextAction(); break;
    case 'prev': prevAction(); break;
    case 'queue': openQueuePanel(); break;
    case 'expanded': toggleExpanded(); break;
    case 'theater': toggleTheater(); break;
    case 'abLoop': onABLoopClicked(); break;
    case 'share': copyCurrentLink(); break;
    case 'search': e.preventDefault(); els.searchInput.focus(); els.searchInput.select(); break;
    case 'shortcuts': openShortcutsModal(); break;
  }
});
els.artist.addEventListener('click', async () => {
  if (currentArtistId) {
    openItem({ kind: 'artist', id: currentArtistId });
    return;
  }
  const name = els.artist.textContent.trim();
  if (!name) return;
  const res = await window.lunar.searchAll(name, 'artist').catch(() => null);
  const found = res && res.ok && res.data && ((res.data.top && res.data.top.kind === 'artist' && res.data.top) || (res.data.groups.artists || [])[0]);
  if (found) openItem(found);
});
els.album.addEventListener('click', () => {
  if (currentAlbumId) openItem({ kind: 'album', id: currentAlbumId });
});
els.barLike.addEventListener('click', () => window.lunar.like());
els.playerAddBtn.addEventListener('click', () => {
  if (!currentVideoId) return;
  openPlaylistPicker({
    kind: currentTrackKind || 'song',
    id: currentVideoId,
    title: currentTitleText,
    subtitle: currentArtistText,
    thumbnail: els.art && els.art.src ? els.art.src : ''
  });
});
let nextUpFromId = '';
let nextUpHideTimer = null;
function hideNextUp() {
  if (!els.nextUp || els.nextUp.hidden) return;
  els.nextUp.classList.remove('show');
  if (nextUpHideTimer) clearTimeout(nextUpHideTimer);
  nextUpHideTimer = setTimeout(() => { nextUpHideTimer = null; els.nextUp.hidden = true; }, 520);
}
window.lunar.onNextUp((info) => {
  if (!info || !els.nextUp) return;
  if (nextUpHideTimer) { clearTimeout(nextUpHideTimer); nextUpHideTimer = null; }
  nextUpFromId = currentVideoId || '';
  els.nextUpThumb.src = info.artwork || '';
  els.nextUpTitle.textContent = info.title || '';
  els.nextUpArtist.textContent = info.artist || '';
  els.nextUp.hidden = false;
  requestAnimationFrame(() => els.nextUp.classList.add('show'));
});
let sleepTimerState = null;
function refreshSleepBtn() {
  const b = els.sleepBtn;
  if (!b) return;
  const label = els.sleepBtnLabel;
  if (!sleepTimerState) {
    if (label) { label.textContent = ''; label.hidden = true; }
    b.classList.remove('on');
    b.title = 'スリープタイマー';
    return;
  }
  b.classList.add('on');
  if (sleepTimerState.mode === 'trackEnd') {
    if (label) { label.textContent = '曲の終わりまで'; label.hidden = false; }
    b.title = 'スリープタイマー（曲の終わりまで）';
  } else {
    const s = Math.max(0, Math.ceil((sleepTimerState.deadline - Date.now()) / 1000));
    const text = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
    if (label) { label.textContent = text; label.hidden = false; }
    b.title = `スリープタイマー（あと ${text}）`;
  }
}
setInterval(() => {
  if (sleepTimerState && sleepTimerState.mode === 'minutes') refreshSleepBtn();
}, 500);
window.lunar.onSleepTimer((s) => {
  sleepTimerState = s || null;
  refreshSleepBtn();
});
els.sleepBtn.addEventListener('click', () => {
  openModal('スリープタイマー');
  const body = els.modalBody;
  const mkRow = (label, fn) => {
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'playlist-picker-row';
    const name = document.createElement('span');
    name.textContent = label;
    row.appendChild(name);
    row.addEventListener('click', async () => {
      sleepTimerState = await fn();
      refreshSleepBtn();
      closeModal();
    });
    body.appendChild(row);
  };
  for (const mins of [15, 30, 45, 60, 90]) {
    mkRow(`${mins}分`, () => window.lunar.setSleepTimerMinutes(mins));
  }
  mkRow('この曲の終わりまで', () => window.lunar.setSleepTimerTrackEnd());
  const actions = actionRow(body);
  if (sleepTimerState) {
    modalButton(actions, 'タイマーを解除', 'danger', async () => {
      sleepTimerState = await window.lunar.clearSleepTimer();
      refreshSleepBtn();
      closeModal();
    });
  }
  modalButton(actions, '閉じる', '', () => closeModal());
});
els.barShuffle.addEventListener('click', () => window.lunar.shuffle());
els.barRepeat.addEventListener('click', () => cycleRepeatOptimistic());
els.barQueue.addEventListener('click', () => els.queueBtn.click());
els.barLyrics.addEventListener('click', () => els.lyricsBtn.click());
els.barVolume.addEventListener('input', () => {
  els.volume.value = els.barVolume.value;
  window.lunar.volume(els.barVolume.value / 100);
});
function barSeekToClientX(x, checkABLoop = false) {
  if (!duration) return;
  const r = els.barSeek.getBoundingClientRect();
  const pct = Math.max(0, Math.min(1, (x - r.left) / r.width));
  const target = pct * duration;
  if (checkABLoop && abLoop && abLoop.b != null && (target < abLoop.a || target > abLoop.b)) {
    clearABLoop('シークしたためA-Bリピートを解除しました');
  }
  window.lunar.seek(target);
}
let barSeeking = false;
let barSeekLast = 0;
els.barSeek.addEventListener('pointerdown', (e) => {
  if (!duration) return;
  barSeeking = true;
  try { els.barSeek.setPointerCapture(e.pointerId); } catch { /* ignore */ }
  barSeekToClientX(e.clientX);
  barSeekLast = Date.now();
});
els.barSeek.addEventListener('pointermove', (e) => {
  if (!barSeeking) return;
  const now = Date.now();
  if (now - barSeekLast < 120) return;
  barSeekLast = now;
  barSeekToClientX(e.clientX);
});
const endBarSeek = (e) => {
  if (!barSeeking) return;
  barSeeking = false;
  barSeekToClientX(e.clientX, true);
};
els.barSeek.addEventListener('pointerup', endBarSeek);
els.barSeek.addEventListener('pointercancel', endBarSeek);
els.searchNavBtn.addEventListener('click', () => {
  if (lastQuery && currentView !== 'search') {
    pushCurrentNav();
    currentNav = { type: 'search', query: lastQuery, filter: currentFilter };
    setView('search');
    doSearch(lastQuery, currentFilter);
  }
  els.searchInput.focus();
});
$('nextBtn').addEventListener('click', () => playNextAction());
$('prevBtn').addEventListener('click', () => prevAction());
els.shuffleBtn.addEventListener('click', () => window.lunar.shuffle());
els.repeatBtn.addEventListener('click', () => cycleRepeatOptimistic());
els.volume.addEventListener('input', () => {
  els.barVolume.value = els.volume.value;
  window.lunar.volume(els.volume.value / 100);
});
document.querySelectorAll('.volume svg.icon').forEach((icon) => {
  icon.setAttribute('title', 'ミュート切替');
  icon.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    window.lunar.mute();
  });
});
function bindVolumeWheel(el) {
  if (!el) return;
  el.addEventListener('wheel', (e) => {
    e.preventDefault();
    const step = e.deltaY < 0 ? 2 : -2;
    el.value = Math.max(0, Math.min(100, Number(el.value) + step));
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }, { passive: false });
}
bindVolumeWheel(els.volume);
bindVolumeWheel(els.barVolume);
els.seek.addEventListener('pointerdown', () => { seeking = true; });
els.seek.addEventListener('pointerup', () => { seeking = false; });
els.seek.addEventListener('pointercancel', () => { seeking = false; });
window.addEventListener('pointerup', () => { if (seeking) seeking = false; });
els.seek.addEventListener('input', () => {
  const pct = els.seek.value / 10;
  els.curTime.textContent = fmt((pct / 100) * duration);
  updateSeekFill(pct);
});
els.seek.addEventListener('change', () => {
  const target = (els.seek.value / 1000) * duration;
  if (abLoop && abLoop.b != null && (target < abLoop.a || target > abLoop.b)) {
    clearABLoop('シークしたためA-Bリピートを解除しました');
  }
  window.lunar.seek(target);
  seeking = false;
});
els.modeBtn.addEventListener('click', () => {
  window.lunar.setMode(mode === 'browse' ? 'player' : 'browse');
});
els.homeBtn.addEventListener('click', () => openPage(greeting(), () => window.lunar.getHome(), { kind: 'home' }));
els.libraryBtn.addEventListener('click', () => openPage('ライブラリ', () => window.lunar.getLibrary(), { kind: 'library' }));
els.historyBtn.addEventListener('click', () => openPage('履歴', () => window.lunar.getHistory(), { kind: 'history' }));
els.settingsBtn.addEventListener('click', () => openPage('設定', async () => {
  const st = await window.lunar.getSettings().catch(() => null);
  mergeSettings(st);
  return { ok: true, page: { title: '設定', subtitle: '', thumbnail: '', kind: 'settings', sections: [] } };
}, { kind: 'settings' }));
els.queueBtn.addEventListener('click', () => openQueuePanel());
els.theaterBtn.addEventListener('click', () => toggleTheater());
els.shareBtn.addEventListener('click', () => copyCurrentLink());
els.abLoopBtn.addEventListener('click', () => onABLoopClicked());
els.pitchBtn.addEventListener('click', () => openPitchModal());
els.lyricsBtn.addEventListener('click', () => openLyricsPanel());
els.sidePanelClose.addEventListener('click', closeSidePanel);
els.sidePanelBody.addEventListener('wheel', () => { lyricsManualAt = Date.now(); }, { passive: true });

let pitchSemitones = 0;
function fmtSemis(v) {
  const x = Math.round(Number(v) || 0);
  return `${x > 0 ? '+' : ''}${x}`;
}
function refreshPitchBtn() {
  const b = els.pitchBtn;
  const label = els.pitchBtnLabel;
  if (!b) return;
  b.classList.toggle('on', pitchSemitones !== 0);
  if (label) {
    label.textContent = pitchSemitones !== 0 ? fmtSemis(pitchSemitones) : '';
    label.hidden = pitchSemitones === 0;
  }
  b.title = pitchSemitones !== 0 ? `音程（キー変更）: ${fmtSemis(pitchSemitones)}半音` : '音程（キー変更）';
}
function applyPitchSettings(st) {
  pitchSemitones = st && isFinite(Number(st.pitchSemitones)) ? Math.round(Number(st.pitchSemitones)) : 0;
  refreshPitchBtn();
}
function setPitchSemitones(v) {
  const val = Math.max(-12, Math.min(12, Math.round(Number(v) || 0)));
  pitchSemitones = val;
  if (currentSettings) currentSettings.pitchSemitones = val;
  window.lunar.setPitch(val).catch(() => {});
  refreshPitchBtn();
  return val;
}
async function copyTextToClipboard(text) {
  try { await navigator.clipboard.writeText(text); return true; }
  catch {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch { return false; }
  }
}
async function copyCurrentLink() {
  if (!currentVideoId) { setDownloadStatus('曲を選んでください'); return; }
  const url = `https://music.youtube.com/watch?v=${currentVideoId}`;
  const ok = await copyTextToClipboard(url);
  setDownloadStatus(ok ? 'リンクをコピーしました' : 'コピーできませんでした', { autoClear: ok });
  if (ok) showToast({ title: 'リンクをコピーしました', artist: currentTitleText || '', artwork: currentArtwork || '' });
}
function refreshABBtn() {
  const b = els.abLoopBtn;
  const label = els.abLoopLabel;
  if (!b) return;
  if (!abLoop) {
    if (label) { label.textContent = ''; label.hidden = true; }
    b.classList.remove('on');
    b.title = 'A-Bリピート';
    return;
  }
  b.classList.add('on');
  if (abLoop.b == null) {
    if (label) { label.textContent = `A ${fmt(abLoop.a)}`; label.hidden = false; }
    b.title = `A-Bリピート: A=${fmt(abLoop.a)}（もう一度押してBを設定）`;
  } else {
    if (label) { label.textContent = `${fmt(abLoop.a)}–${fmt(abLoop.b)}`; label.hidden = false; }
    b.title = `A-Bリピート: ${fmt(abLoop.a)}–${fmt(abLoop.b)}（クリックで解除）`;
  }
}
function clearABLoop(reason) {
  if (!abLoop) return;
  abLoop = null;
  window.lunar.setABLoop(null).catch(() => {});
  refreshABBtn();
  updateSeekFill(duration > 0 ? (currentTimeSec / duration) * 100 : 0);
  if (reason) setDownloadStatus(reason, { autoClear: true });
}
function onABLoopClicked() {
  if (!currentVideoId) { setDownloadStatus('曲を選んでください'); return; }
  const now = currentTimeSec || 0;
  if (!abLoop) {
    abLoop = { a: now, b: null };
    refreshABBtn();
    updateSeekFill(duration > 0 ? (now / duration) * 100 : 0);
    setDownloadStatus(`Aを設定しました: ${fmt(now)}（もう一度押してBを設定）`, { autoClear: true });
    return;
  }
  if (abLoop.b == null) {
    if (now <= abLoop.a + 2) {
      // Pressing again while still at (nearly) the A position cancels
      // the pending A instead of setting a micro-loop B.
      clearABLoop('A-Bリピートを解除しました');
      return;
    }
    abLoop.b = now;
    window.lunar.setABLoop({ a: abLoop.a, b: abLoop.b }).catch(() => {});
    refreshABBtn();
    updateSeekFill(duration > 0 ? (now / duration) * 100 : 0);
    setDownloadStatus(`A-Bリピート: ${fmt(abLoop.a)}–${fmt(abLoop.b)}`, { autoClear: true });
    return;
  }
  clearABLoop('A-Bリピートを解除しました');
}
let downloadStatusTimer = null;
function setDownloadStatus(text, { autoClear = false } = {}) {
  const st = els.downloadStatus;
  if (!st) return;
  if (downloadStatusTimer) { clearTimeout(downloadStatusTimer); downloadStatusTimer = null; }
  st.textContent = text;
  if (autoClear && text) {
    downloadStatusTimer = setTimeout(() => {
      downloadStatusTimer = null;
      if (els.downloadStatus) els.downloadStatus.textContent = '';
    }, 5000);
  }
}
els.playerDownloadBtn.addEventListener('click', async () => {
  if (!currentVideoId) {
    setDownloadStatus('曲を選んでください');
    return;
  }
  els.playerDownloadBtn.disabled = true;
  setDownloadStatus('ダウンロードを開始しています…');
  const res = await window.lunar.downloadCurrent().catch((err) => ({ ok: false, error: err.message }));
  els.playerDownloadBtn.disabled = false;
  setDownloadStatus(res.ok
    ? `保存しました: ${res.dir}`
    : `ダウンロード失敗: ${res.error || '不明なエラー'}`, { autoClear: res.ok });
});
window.lunar.onDownloadProgress((p) => {
  if (p < 100) setDownloadStatus(`ダウンロード中… ${Math.round(p)}%`);
});

/* Optional deep link for testing: ?view=home|library. Default: home. */
const startView = new URLSearchParams(location.search).get('view');
window.lunar.getSettings().then((st) => {
  applyAllSettings(st);
  if (startView === 'library') openPage('ライブラリ', () => window.lunar.getLibrary(), { kind: 'library', push: false });
  else if (startView === 'settings') openPage('設定', async () => ({ ok: true, page: { title: '設定', subtitle: '', thumbnail: '', kind: 'settings', sections: [] } }), { kind: 'settings', push: false });
  else if (startView === 'queue') {
    openPage(greeting(), () => window.lunar.getHome(), { kind: 'home', push: false });
    setTimeout(() => els.barQueue.click(), 6000);
  } else if (startView === 'player' || (st && st.startView === 'player')) {
    openExpanded();
  } else {
    openPage(greeting(), () => window.lunar.getHome(), { kind: 'home', push: false });
  }
}).catch(() => {
  openPage(greeting(), () => window.lunar.getHome(), { kind: 'home', push: false });
});

/* Tonight's moon phase (astronomical approximation), shown in sidebar. */
function updateLunarPhase() {
  const synodic = 29.530588853;
  const knownNewMoon = Date.UTC(2000, 0, 6, 18, 14);
  const age = (((Date.now() - knownNewMoon) / 86400000) % synodic + synodic) % synodic;
  const frac = age / synodic;
  const illum = (1 - Math.cos(2 * Math.PI * frac)) / 2;
  let name;
  if (frac < 0.03 || frac > 0.97) name = '新月';
  else if (frac < 0.22) name = '三日月';
  else if (frac < 0.28) name = '上弦の月';
  else if (frac < 0.47) name = '満ちゆく月';
  else if (frac < 0.53) name = '満月';
  else if (frac < 0.72) name = '欠けゆく月';
  else if (frac < 0.78) name = '下弦の月';
  else name = '細い月';
  const a = document.getElementById('phaseStopA');
  const b = document.getElementById('phaseStopB');
  if (a && b) {
    if (frac < 0.5) {
      a.setAttribute('offset', `${Math.round((1 - illum) * 100)}%`);
      a.setAttribute('stop-color', 'rgba(255,255,255,.14)');
      b.setAttribute('offset', '100%');
      b.setAttribute('stop-color', '#f2e3bb');
    } else {
      a.setAttribute('offset', '0%');
      a.setAttribute('stop-color', '#f2e3bb');
      b.setAttribute('offset', `${Math.round(illum * 100)}%`);
      b.setAttribute('stop-color', 'rgba(255,255,255,.14)');
    }
  }
  const label = document.getElementById('lunarPhaseLabel');
  if (label) label.textContent = `${name} — 照明 ${Math.round(illum * 100)}%`;
}
updateLunarPhase();

/* Startup splash: brief moonlit intro, skippable, respects reduced motion. */
const splashEl = document.getElementById('splash');
let splashHidden = false;
function hideSplash() {
  if (splashHidden || !splashEl) return;
  splashHidden = true;
  splashEl.classList.add('done');
  setTimeout(() => { splashEl.remove(); }, 750);
}
if (splashEl) {
  setTimeout(hideSplash, 1100);
  splashEl.addEventListener('click', hideSplash);
  window.addEventListener('keydown', hideSplash, { once: true });
}

/* Small handle for automated UI simulation/verification. */
window.lunarDebug = {
  getView: () => currentView,
  getNav: () => ({ ...currentNav }),
  getStack: () => viewStack.map((e) => `${e.type}:${e.kind || e.query || ''}`),
  getPanel: () => panelType,
  getSuggestHidden: () => els.searchSuggest.hidden
};
if (!/Win/.test(navigator.platform)) {
  const wc = document.querySelector('.win-controls');
  if (wc) wc.style.display = 'none';
}
