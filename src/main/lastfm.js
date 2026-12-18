'use strict';

const crypto = require('node:crypto');

const LASTFM_API_URL = 'https://ws.audioscrobbler.com/2.0/';
const REQUEST_TIMEOUT_MS = 8000;

/**
 * Compute Last.fm API MD5 signature (`api_sig`) from sorted request parameters
 * (excluding `format` and `callback`) plus the shared API secret.
 */
function signLastfmParams(params, secret) {
  const keys = Object.keys(params || {})
    .filter((k) => k !== 'format' && k !== 'callback' && params[k] !== undefined && params[k] !== null)
    .sort();
  let base = '';
  for (const k of keys) {
    base += `${k}${String(params[k])}`;
  }
  base += String(secret || '');
  return crypto.createHash('md5').update(base, 'utf8').digest('hex');
}

/**
 * Strip YouTube Music auto-generated " - Topic" suffix from artist names.
 */
function cleanArtistForScrobble(artist) {
  return String(artist || '').trim().replace(/\s*-\s*Topic$/i, '').trim();
}

/**
 * Last.fm scrobble threshold: track must be >= 30s and played for at least
 * half its duration or 240s, whichever is shorter.
 */
function scrobbleThresholdSec(duration) {
  const d = Number(duration);
  if (!Number.isFinite(d) || d < 30) return Infinity;
  return Math.min(240, d / 2);
}

/**
 * Create a Last.fm desktop auth + scrobbling controller.
 * Strictly opt-in: never performs network requests unless enabled and authenticated.
 */
function createLastfmScrobbler({
  getSettings,
  saveSettings,
  openExternal = () => {},
  fetchFn = fetch,
  now = () => Date.now()
}) {
  let pendingToken = '';
  let active = null;
  let lastScrobbled = null;
  let lastError = '';

  async function callApi(params, { post = false } = {}) {
    const st = getSettings ? getSettings() : {};
    const apiKey = String(st.lastfmApiKey || '').trim();
    const secret = String(st.lastfmApiSecret || '').trim();
    if (!apiKey || !secret) {
      throw new Error('Last.fm API Key と Shared Secret を設定してください');
    }

    const signedPayload = { ...params, api_key: apiKey };
    const apiSig = signLastfmParams(signedPayload, secret);
    const fullParams = { ...signedPayload, api_sig: apiSig, format: 'json' };
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(fullParams)) {
      if (v !== undefined && v !== null) qs.set(k, String(v));
    }

    const ac = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = ac ? setTimeout(() => ac.abort(), REQUEST_TIMEOUT_MS) : null;
    try {
      const res = post
        ? await fetchFn(LASTFM_API_URL, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=utf-8' },
          body: qs.toString(),
          signal: ac ? ac.signal : undefined
        })
        : await fetchFn(`${LASTFM_API_URL}?${qs.toString()}`, {
          method: 'GET',
          signal: ac ? ac.signal : undefined
        });
      const json = await res.json().catch(() => null);
      if (json && json.error) {
        throw new Error(json.message || `Last.fm error ${json.error}`);
      }
      if (!res || !res.ok) {
        throw new Error(`Last.fm HTTP ${res ? res.status : 'error'}`);
      }
      return json || {};
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async function startAuth() {
    try {
      const st = getSettings ? getSettings() : {};
      const apiKey = String(st.lastfmApiKey || '').trim();
      const secret = String(st.lastfmApiSecret || '').trim();
      if (!apiKey || !secret) {
        return { ok: false, error: 'Last.fm API Key と Shared Secret を先に入力してください' };
      }
      const data = await callApi({ method: 'auth.getToken' });
      const token = data && data.token ? String(data.token) : '';
      if (!token) throw new Error('認証トークンを取得できませんでした');
      pendingToken = token;
      lastError = '';
      const authUrl = `https://www.last.fm/api/auth/?api_key=${encodeURIComponent(apiKey)}&token=${encodeURIComponent(token)}`;
      await Promise.resolve(openExternal(authUrl));
      return { ok: true, authUrl };
    } catch (err) {
      lastError = err.message || '認証の開始に失敗しました';
      return { ok: false, error: lastError };
    }
  }

  async function completeAuth() {
    try {
      if (!pendingToken) {
        return { ok: false, error: '先に「認証を開始」を押してブラウザで承認してください' };
      }
      const data = await callApi({ method: 'auth.getSession', token: pendingToken });
      const session = data && data.session;
      if (!session || !session.key) {
        throw new Error('セッションを取得できませんでした（ブラウザで承認済みか確認してください）');
      }
      saveSettings({
        lastfmSessionKey: String(session.key),
        lastfmUsername: String(session.name || '')
      });
      pendingToken = '';
      lastError = '';
      return { ok: true, username: String(session.name || '') };
    } catch (err) {
      lastError = err.message || '認証の完了に失敗しました';
      return { ok: false, error: lastError };
    }
  }

  function disconnect() {
    pendingToken = '';
    lastError = '';
    saveSettings({ lastfmSessionKey: '', lastfmUsername: '' });
    return { ok: true };
  }

  function getStatus() {
    const st = getSettings ? getSettings() : {};
    return {
      connected: Boolean(st && st.lastfmSessionKey),
      username: (st && st.lastfmUsername) || '',
      pendingAuth: Boolean(pendingToken),
      lastScrobbled,
      lastError
    };
  }

  function reset() {
    active = null;
  }

  function sendNowPlaying(track, sessionKey) {
    const params = {
      method: 'track.updateNowPlaying',
      sk: sessionKey,
      artist: track.artist,
      track: track.title
    };
    if (track.album) params.album = track.album;
    if (track.duration >= 1) params.duration = Math.round(track.duration);
    callApi(params, { post: true })
      .then(() => { lastError = ''; })
      .catch((err) => { lastError = err.message || 'Now Playing送信エラー'; });
  }

  function sendScrobble(track, sessionKey) {
    const params = {
      method: 'track.scrobble',
      sk: sessionKey,
      artist: track.artist,
      track: track.title,
      timestamp: String(track.startTimestamp)
    };
    if (track.album) params.album = track.album;
    if (track.duration >= 1) params.duration = Math.round(track.duration);
    callApi(params, { post: true })
      .then(() => {
        lastError = '';
        lastScrobbled = {
          artist: track.artist,
          track: track.title,
          at: now()
        };
      })
      .catch((err) => { lastError = err.message || 'Scrobble送信エラー'; });
  }

  function onState(state) {
    const st = getSettings ? getSettings() : null;
    if (!st || st.lastfmEnabled !== true || !st.lastfmApiKey || !st.lastfmApiSecret || !st.lastfmSessionKey) {
      active = null;
      return;
    }
    if (!state || state.isAd) return;

    const videoId = String(state.videoId || '');
    const title = String(state.title || '').trim();
    const artist = cleanArtistForScrobble(state.artist);
    if (!videoId || !title || !artist) return;

    const nowMs = now();
    if (!active || active.videoId !== videoId) {
      active = {
        videoId,
        title,
        artist,
        album: String(state.album || '').trim(),
        duration: Number(state.duration) || 0,
        startTimestamp: Math.floor(nowMs / 1000),
        lastTickAt: state.paused ? 0 : nowMs,
        playedSec: 0,
        nowPlayingSent: false,
        scrobbled: false
      };
      return;
    }

    if (Number(state.duration) > 0) active.duration = Number(state.duration);
    if (title) active.title = title;
    if (artist) active.artist = artist;
    if (state.album) active.album = String(state.album).trim();

    if (state.paused) {
      active.lastTickAt = 0;
      return;
    }

    if (active.lastTickAt > 0) {
      const dt = (nowMs - active.lastTickAt) / 1000;
      if (dt > 0 && dt <= 5) {
        active.playedSec += dt;
      }
    }
    active.lastTickAt = nowMs;

    if (!active.nowPlayingSent && active.playedSec >= 3) {
      active.nowPlayingSent = true;
      sendNowPlaying(active, st.lastfmSessionKey);
    }

    const threshold = scrobbleThresholdSec(active.duration);
    if (!active.scrobbled && active.duration >= 30 && active.playedSec >= threshold) {
      active.scrobbled = true;
      sendScrobble(active, st.lastfmSessionKey);
    }
  }

  return {
    startAuth,
    completeAuth,
    disconnect,
    getStatus,
    onState,
    reset
  };
}

module.exports = {
  signLastfmParams,
  cleanArtistForScrobble,
  scrobbleThresholdSec,
  createLastfmScrobbler
};
