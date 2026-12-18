'use strict';

const crypto = require('node:crypto');

const ALL_CATEGORIES = [
  'music_offtopic',
  'sponsor',
  'intro',
  'outro',
  'selfpromo',
  'interaction'
];

const DEFAULT_CATEGORIES = [
  'music_offtopic',
  'sponsor',
  'intro',
  'outro'
];

const CACHE_TTL_MS = 30 * 60 * 1000;
const CACHE_MAX_ENTRIES = 200;
const FETCH_TIMEOUT_MS = 4000;
const SKIP_COOLDOWN_MS = 1500;
const VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;

/**
 * Compute the 4-hex-char SHA-256 prefix for SponsorBlock's privacy-preserving
 * hash-prefix lookup API.
 */
function hashPrefix(videoId) {
  return crypto.createHash('sha256').update(String(videoId || '')).digest('hex').slice(0, 4);
}

/**
 * Parse a SponsorBlock `/api/skipSegments/<prefix>` JSON array for a specific
 * videoId and allowed category list.
 */
function parseHashPrefixResponse(json, videoId, allowedCategories) {
  if (!Array.isArray(json) || !videoId) return [];
  const allowed = new Set(Array.isArray(allowedCategories) && allowedCategories.length ? allowedCategories : DEFAULT_CATEGORIES);
  const entry = json.find((item) => item && item.videoID === videoId);
  if (!entry || !Array.isArray(entry.segments)) return [];
  const out = [];
  for (const seg of entry.segments) {
    if (!seg || !Array.isArray(seg.segment) || seg.segment.length !== 2) continue;
    if (!allowed.has(seg.category)) continue;
    const start = Number(seg.segment[0]);
    const end = Number(seg.segment[1]);
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start) continue;
    out.push({
      id: seg.UUID || `${seg.category}:${start}:${end}`,
      category: seg.category,
      start,
      end
    });
  }
  out.sort((a, b) => a.start - b.start);
  return out;
}

/**
 * Find the first unskipped segment covering `currentTime` and compute the
 * safe seek target (clamped near track end for outro segments).
 */
function findSegmentToSkip(segments, currentTime, skippedIds, duration) {
  if (!Array.isArray(segments) || !segments.length) return null;
  const t = Number(currentTime);
  if (!Number.isFinite(t) || t < 0) return null;
  const dur = Number(duration) || 0;
  for (const seg of segments) {
    if (skippedIds && skippedIds.has(seg.id)) continue;
    if (t >= seg.start && t < seg.end - 0.5) {
      const targetSec = dur > 0 && seg.end >= dur - 1
        ? Math.max(seg.start, dur - 0.5)
        : seg.end;
      return { seg, targetSec };
    }
  }
  return null;
}

/**
 * Create a SponsorBlock skip controller for Main-process playback polling.
 */
function createSponsorBlockController({
  getSettings,
  seekTo,
  hasABLoop = () => false,
  onSkipped = () => {},
  fetchFn = fetch,
  now = () => Date.now()
}) {
  const cache = new Map();
  const inflight = new Map();
  let currentVideoId = '';
  let skippedIds = new Set();
  let lastSkipAt = 0;

  function normalizedCategories(st) {
    const raw = Array.isArray(st && st.sponsorBlockCategories) ? st.sponsorBlockCategories : DEFAULT_CATEGORIES;
    const filtered = raw.filter((c) => ALL_CATEGORIES.includes(c));
    return filtered.length ? [...filtered].sort() : [...DEFAULT_CATEGORIES].sort();
  }

  function setCache(key, segments) {
    if (cache.has(key)) cache.delete(key);
    cache.set(key, { segments, exp: now() + CACHE_TTL_MS });
    while (cache.size > CACHE_MAX_ENTRIES) {
      const oldestKey = cache.keys().next().value;
      cache.delete(oldestKey);
    }
  }

  function getCached(key) {
    const hit = cache.get(key);
    if (!hit) return null;
    if (hit.exp <= now()) {
      cache.delete(key);
      return null;
    }
    return hit.segments;
  }

  function fetchSegments(videoId, categories) {
    const key = `${videoId}|${categories.join(',')}`;
    if (inflight.has(key)) return inflight.get(key);

    const p = (async () => {
      const ac = typeof AbortController === 'function' ? new AbortController() : null;
      const timer = ac ? setTimeout(() => ac.abort(), FETCH_TIMEOUT_MS) : null;
      try {
        const prefix = hashPrefix(videoId);
        const url = `https://sponsor.ajay.app/api/skipSegments/${prefix}?categories=${encodeURIComponent(JSON.stringify(categories))}`;
        const res = await fetchFn(url, {
          method: 'GET',
          headers: { Accept: 'application/json' },
          signal: ac ? ac.signal : undefined
        });
        if (res && res.status === 404) {
          setCache(key, []);
          return [];
        }
        if (!res || !res.ok) return [];
        const json = await res.json();
        const segs = parseHashPrefixResponse(json, videoId, categories);
        setCache(key, segs);
        return segs;
      } catch {
        return [];
      } finally {
        if (timer) clearTimeout(timer);
        inflight.delete(key);
      }
    })();

    inflight.set(key, p);
    return p;
  }

  function reset() {
    currentVideoId = '';
    skippedIds = new Set();
    lastSkipAt = 0;
  }

  function onState(state) {
    const st = getSettings ? getSettings() : null;
    if (!st || st.sponsorBlockEnabled !== true) return;
    if (!state || state.paused || state.isAd) return;
    if (hasABLoop()) return;
    const videoId = String(state.videoId || '');
    if (!VIDEO_ID_RE.test(videoId)) return;

    if (videoId !== currentVideoId) {
      currentVideoId = videoId;
      skippedIds = new Set();
      lastSkipAt = 0;
    }

    if (now() - lastSkipAt < SKIP_COOLDOWN_MS) return;

    const categories = normalizedCategories(st);
    const key = `${videoId}|${categories.join(',')}`;
    const segments = getCached(key);
    if (!segments) {
      fetchSegments(videoId, categories);
      return;
    }

    const match = findSegmentToSkip(segments, state.currentTime, skippedIds, state.duration);
    if (!match) return;

    skippedIds.add(match.seg.id);
    lastSkipAt = now();
    Promise.resolve(seekTo(match.targetSec)).catch(() => {});
    try {
      onSkipped({
        videoId,
        category: match.seg.category,
        from: match.seg.start,
        to: match.targetSec
      });
    } catch { /* ignore */ }
  }

  return { onState, reset };
}

module.exports = {
  ALL_CATEGORIES,
  DEFAULT_CATEGORIES,
  hashPrefix,
  parseHashPrefixResponse,
  findSegmentToSkip,
  createSponsorBlockController
};
