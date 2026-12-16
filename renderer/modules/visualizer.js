import { parseHexRgb, rgbToHsl, hslToRgb } from './utils.js';

export const VIZ_BANDS = 48;

export const VIZ_PRESETS = {
  calm: { label: '控えめ', vizSensitivity: 0.85, vizResponse: 25, vizContrast: 1.05, vizCeiling: 0.85 },
  standard: { label: '標準', vizSensitivity: 1.15, vizResponse: 65, vizContrast: 1.15, vizCeiling: 1.0 },
  aggressive: { label: '激しい', vizSensitivity: 2.2, vizResponse: 92, vizContrast: 1.05, vizCeiling: 1.35 }
};

export function vizResample(src, count = VIZ_BANDS) {
  const out = new Float32Array(count);
  if (!src || !src.length) return out;
  if (count === 1) { out[0] = Number(src[0]) || 0; return out; }
  for (let i = 0; i < count; i++) {
    const pos = (i / (count - 1)) * (src.length - 1);
    const lo = Math.floor(pos);
    const hi = Math.min(src.length - 1, lo + 1);
    out[i] = src[lo] + (src[hi] - src[lo]) * (pos - lo);
  }
  return out;
}

export function createVisualizer({ canvas, getExpanded, getAccentRgb, getSidebarEl, artGlowEl }) {
  const ctx = canvas ? canvas.getContext('2d') : null;
  let visualizerSetting = true;
  let reduceMotionSetting = false;
  let lowPowerSetting = false;
  let isPlaying = false;
  let cachedSidebarRight = 0;
  let cachedGradKey = '';
  let cachedGrad = null;
  let lastDrawAt = 0;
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
  const vizSamples = [];
  let vizCurrent = { bass: 0, level: 0 };
  let vizRaf = null;
  let vizLastT = 0;
  const vizBandCurrent = new Float32Array(VIZ_BANDS);
  const vizSmooth = new Float32Array(VIZ_BANDS);
  // cava core state (cavacore.c): gravity fall, integral memory, peak.
  const vizMem = new Float32Array(VIZ_BANDS);
  const vizPeak = new Float32Array(VIZ_BANDS);
  const vizFall = new Float32Array(VIZ_BANDS);
  const vizPrevOut = new Float32Array(VIZ_BANDS);
  let vizAutosens = 1;
  let vizSensInit = true;
  const vizParticles = [];
  let vizCanvasW = 0;
  let vizCanvasH = 0;

  function setVizVars(bass, level) {
    if (!artGlowEl) return;
    if (bass > 0.001 || level > 0.001) {
      artGlowEl.style.transform = `scale(${(1 + bass * 0.14).toFixed(3)})`;
      artGlowEl.style.opacity = (0.72 + Math.min(0.28, bass * 0.35)).toFixed(3);
    } else {
      artGlowEl.style.transform = '';
      artGlowEl.style.opacity = '';
    }
  }

  function updateSidebarLeft() {
    const sideEl = getSidebarEl ? getSidebarEl() : null;
    cachedSidebarRight = sideEl ? sideEl.getBoundingClientRect().right : 0;
  }

  function sizeVizCanvas() {
    if (!canvas || typeof window === 'undefined') return;
    const dpr = Math.min(1.5, window.devicePixelRatio || 1);
    vizCanvasW = Math.floor(window.innerWidth * dpr);
    vizCanvasH = Math.floor(window.innerHeight * dpr);
    if (canvas.width !== vizCanvasW || canvas.height !== vizCanvasH) {
      canvas.width = vizCanvasW;
      canvas.height = vizCanvasH;
    }
    cachedGradKey = '';
  }

  if (typeof window !== 'undefined') {
    window.addEventListener('resize', () => {
      sizeVizCanvas();
      updateSidebarLeft();
    });
  }
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => syncVizState());
  }

  function drawVizCanvas(dtMs) {
    if (!ctx || !vizCanvasW) return;
    const dt = dtMs || 16;
    const now = performance.now();
    const resp = vizResponse / 100;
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
    const rgb = (getAccentRgb && getAccentRgb()) || '167, 139, 250';
    ctx.clearRect(0, 0, vizCanvasW, vizCanvasH);
    const dpr = Math.min(1.5, window.devicePixelRatio || 1);
    const left = Math.round(cachedSidebarRight * dpr);
    const availW = Math.max(0, vizCanvasW - left);
    const maxH = vizCanvasH * vizBarMaxH;
    const idle = 1 - vizCurrent.level;
    const bars = vizBarCount;
    const slot = availW / bars;
    const bw = Math.max(2, slot * vizBarWidthRatio);
    const isGaming = vizColorMode === 'gaming';
    const partsRgb = isGaming
      ? hslToRgb((now * 0.045) % 360, 0.85, 0.6)
      : vizColorMode === 'custom'
        ? vizCustomColor
        : rgb.split(',').map((s) => parseInt(s.trim(), 10) || 0);
    const [baseHue, baseSat, baseLight] = rgbToHsl(partsRgb);
    const gradKey = `${vizCanvasH}:${Math.round(maxH)}:${vizColorMode}:${rgb}:${isGaming ? Math.floor(now / 120) : ''}`;
    let grad = cachedGrad;
    if (!grad || cachedGradKey !== gradKey) {
      const gBot = isGaming
        ? hslToRgb(baseHue, 1, 0.5)
        : hslToRgb(baseHue, Math.min(1, Math.max(baseSat * 1.3, 0.5)), baseLight * 0.55);
      const gMid = isGaming
        ? hslToRgb(baseHue + 45, 1, 0.55)
        : hslToRgb(baseHue, Math.min(1, Math.max(baseSat * 1.2, 0.42)), Math.min(0.72, baseLight * 1.05));
      const gTop = isGaming
        ? hslToRgb(baseHue + 90, 1, 0.65)
        : hslToRgb(baseHue + 38, Math.min(1, Math.max(baseSat, 0.4)), Math.min(0.82, baseLight + 0.22));
      grad = ctx.createLinearGradient(0, vizCanvasH, 0, vizCanvasH - maxH);
      grad.addColorStop(0, `rgba(${gBot[0]}, ${gBot[1]}, ${gBot[2]}, ${isGaming ? '.95' : '.9'})`);
      grad.addColorStop(0.55, `rgba(${gMid[0]}, ${gMid[1]}, ${gMid[2]}, ${isGaming ? '.75' : '.6'})`);
      grad.addColorStop(1, `rgba(${gTop[0]}, ${gTop[1]}, ${gTop[2]}, ${isGaming ? '.55' : '.45'})`);
      cachedGrad = grad;
      cachedGradKey = gradKey;
    }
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
        ctx.beginPath();
        if (ctx.roundRect) ctx.roundRect(x, y, bw, h + bw, Math.min(bw / 2, 6 * dpr));
        else ctx.rect(x, y, bw, h + bw);
        ctx.fill();
        const tintRgb = isGaming
          ? hslToRgb(baseHue + (i / Math.max(1, bars - 1)) * 110, 1, 0.55)
          : hslToRgb(baseHue + (i / Math.max(1, bars - 1)) * 110, Math.min(1, Math.max(baseSat * 1.2, 0.55)), 0.55);
        ctx.fillStyle = `rgba(${tintRgb[0]}, ${tintRgb[1]}, ${tintRgb[2]}, ${isGaming ? '.35' : '.28'})`;
        ctx.fill();
        ctx.fillStyle = grad;
      }
    }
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

  function vizLoop() {
    vizRaf = requestAnimationFrame(vizLoop);
    const now = performance.now();
    if (lastDrawAt && now - lastDrawAt < 30) return;
    lastDrawAt = now;
    const dt = vizLastT ? Math.min(100, now - vizLastT) : 33;
    vizLastT = now;
    const k = 1 - Math.exp(-dt / 90);
    vizCurrent.bass += (vizTarget.bass - vizCurrent.bass) * k;
    vizCurrent.level += (vizTarget.level - vizCurrent.level) * k;
    setVizVars(vizCurrent.bass, vizCurrent.level);
    if (getExpanded() && !document.body.classList.contains('closing')) {
      drawVizCanvas(dt);
    }
  }

  function syncVizState() {
    const hidden = typeof document !== 'undefined' && document.hidden;
    const enabled = visualizerSetting && !reduceMotionSetting && !lowPowerSetting;
    const active = enabled && getExpanded() && isPlaying && !hidden;
    if (typeof document !== 'undefined') {
      document.body.classList.toggle('viz-on', enabled);
    }
    if (active) {
      sizeVizCanvas();
      updateSidebarLeft();
      if (!vizRaf) {
        lastDrawAt = 0;
        vizLastT = 0;
        vizLoop();
      }
    } else {
      if (vizRaf) cancelAnimationFrame(vizRaf);
      vizRaf = null;
      if (ctx && canvas && canvas.width && canvas.height) {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
      }
      if (!enabled || !isPlaying) {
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

  function setReduceMotion(on) {
    reduceMotionSetting = !!on;
    syncVizState();
  }

  function setLowPower(on) {
    lowPowerSetting = !!on;
    syncVizState();
  }

  function setPlaying(playing) {
    const next = !!playing;
    if (next === isPlaying) return;
    isPlaying = next;
    syncVizState();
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

  function setLevels(lv) {
    if (!visualizerSetting || reduceMotionSetting || !lv) return;
    const bands = vizResample(lv.bands || [], VIZ_BANDS);
    vizSamples.push({ bands, at: performance.now() });
    if (vizSamples.length > 2) vizSamples.splice(0, vizSamples.length - 2);
    vizTarget.bass = (bands[0] + bands[1] + bands[2] + bands[3]) / 4;
    let sum = 0;
    for (let i = 0; i < bands.length; i++) sum += bands[i];
    vizTarget.level = sum / bands.length;
  }

  function resetAutosens() {
    vizAutosens = 1;
    vizSensInit = true;
    cachedGradKey = '';
  }

  return {
    syncVizState,
    setVizVars,
    applyVisualizer,
    setReduceMotion,
    setLowPower,
    setPlaying,
    applyVizIntensity,
    applyVizBars,
    applyVizParams,
    setLevels,
    resetAutosens,
    sizeVizCanvas
  };
}
