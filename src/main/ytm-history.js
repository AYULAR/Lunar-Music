const DEFAULT_CLIENT_VERSION = '1.20250101.01.00';

/**
 * Extract `videostats_playback_url` and `videostats_watchtime_url` from a
 * `youtubei.js` TrackInfo / VideoInfo object (or raw playbackTracking object).
 */
function extractPlaybackTracking(info) {
  const pt =
    (info && info.page && info.page[0] && info.page[0].playback_tracking) ||
    (info && info.playback_tracking) ||
    (info && info.playbackTracking) ||
    null;
  if (!pt) return null;
  const playbackUrl = pt.videostats_playback_url || pt.videostatsPlaybackUrl?.baseUrl || '';
  const watchtimeUrl = pt.videostats_watchtime_url || pt.videostatsWatchtimeUrl?.baseUrl || '';
  if (!playbackUrl || !watchtimeUrl) return null;
  return { playbackUrl, watchtimeUrl };
}

function rewriteStatsHost(rawUrl, host = 'https://music.youtube.com') {
  const u = new URL(rawUrl);
  const target = new URL(host);
  u.protocol = target.protocol;
  u.host = target.host;
  return u;
}

function applyCommonParams(u, { cpn, clientVersion, videoId }) {
  u.searchParams.set('ver', '2');
  u.searchParams.set('el', 'detailpage');
  u.searchParams.set('c', 'WEB_REMIX');
  u.searchParams.set('cver', clientVersion || DEFAULT_CLIENT_VERSION);
  u.searchParams.set('cplayer', 'UNIPLAYER');
  u.searchParams.set('cplatform', 'DESKTOP');
  u.searchParams.set('cpn', cpn);
  u.searchParams.set('ns', 'yt');
  u.searchParams.set('afmt', '251');
  if (videoId) {
    u.searchParams.set('referrer', `https://music.youtube.com/watch?v=${videoId}`);
  }
}

/**
 * Build a `music.youtube.com/api/stats/playback` URL matching the official
 * YouTube Music web client (`WEB_REMIX`).
 */
function buildPlaybackStatsUrl({
  baseUrl,
  cpn,
  videoId = '',
  clientVersion = DEFAULT_CLIENT_VERSION,
  currentTime = 0,
  duration = 0,
  volume = null,
  muted = false,
  host = 'https://music.youtube.com'
}) {
  const u = rewriteStatsHost(baseUrl, host);
  applyCommonParams(u, { cpn, clientVersion, videoId });
  u.searchParams.set('cmt', Math.max(0, Number(currentTime) || 0).toFixed(3));
  u.searchParams.set('rt', '0.5');
  u.searchParams.set('rtn', '13');
  if (Number(duration) > 0) u.searchParams.set('len', Number(duration).toFixed(3));
  if (volume != null && Number.isFinite(Number(volume))) {
    const volPct = Math.max(0, Math.min(100, Math.round(Number(volume) <= 1 ? Number(volume) * 100 : Number(volume))));
    u.searchParams.set('volume', String(volPct));
  }
  if (muted) u.searchParams.set('muted', '1');
  return u.toString();
}

/**
 * Build a `music.youtube.com/api/stats/watchtime` URL with a proper `[st, et]`
 * media-time interval, real elapsed `rt`, `state`, and optional `final=1`.
 */
function buildWatchtimeStatsUrl({
  baseUrl,
  cpn,
  videoId = '',
  clientVersion = DEFAULT_CLIENT_VERSION,
  st = 0,
  et = 0,
  cmt = et,
  rt = 0,
  duration = 0,
  state = 'playing',
  isFinal = false,
  host = 'https://music.youtube.com'
}) {
  const u = rewriteStatsHost(baseUrl, host);
  const startSec = Math.max(0, Number(st) || 0);
  let endSec = Math.max(startSec, Number(et) || 0);
  if (state === 'playing' && endSec <= startSec) {
    endSec = startSec + 0.1;
  }
  const cmtSec = Math.max(0, Number(cmt != null ? cmt : endSec) || 0);
  const rtSec = Math.max(0.1, Number(rt) || 0);

  applyCommonParams(u, { cpn, clientVersion, videoId });
  u.searchParams.set('st', startSec.toFixed(3));
  u.searchParams.set('et', endSec.toFixed(3));
  u.searchParams.set('cmt', cmtSec.toFixed(3));
  u.searchParams.set('rt', rtSec.toFixed(3));
  u.searchParams.set('state', state === 'paused' ? 'paused' : 'playing');
  if (Number(duration) > 0) u.searchParams.set('len', Number(duration).toFixed(3));
  if (isFinal) u.searchParams.set('final', '1');
  else u.searchParams.delete('final');
  return u.toString();
}

/**
 * Create a YouTube Music history tracker that sends authenticated
 * `api/stats/playback` and `api/stats/watchtime` POST pings via `fetchFn`.
 */
function createYtmHistoryTracker({ fetchFn, log = console.log, now = () => Date.now(), host = 'https://music.youtube.com' }) {
  if (typeof fetchFn !== 'function') throw new Error('fetchFn is required');

  let active = null;

  async function sendPing(kind, url, extraHeaders = {}) {
    const res = await fetchFn(url, {
      method: 'POST',
      headers: {
        Referer: 'https://music.youtube.com/',
        Origin: 'https://music.youtube.com',
        'X-YouTube-Client-Name': '67',
        ...extraHeaders
      }
    });
    if (!res || (!res.ok && res.status !== 204)) {
      const status = res ? res.status : 'no-response';
      throw new Error(`YTM ${kind} ping HTTP ${status}`);
    }
    return res;
  }

  function buildPingHeaders({ clientVersion, accountIndex, visitorData }) {
    const headers = {
      'X-YouTube-Client-Name': '67',
      'X-YouTube-Client-Version': clientVersion || DEFAULT_CLIENT_VERSION,
      'X-Goog-AuthUser': String(accountIndex != null ? accountIndex : 0)
    };
    if (visitorData) headers['X-Goog-Visitor-Id'] = visitorData;
    return headers;
  }

  async function startTrack({ videoId, info, currentTime = 0, duration = 0, volume = null, muted = false }) {
    const tracking = extractPlaybackTracking(info);
    if (!tracking) throw new Error('Playback tracking URLs unavailable');
    const cpn = (info && info.cpn) || '';
    if (!cpn) throw new Error('Missing CPN for playback tracking');
    const session = info && info.actions && info.actions.session;
    const clientCtx = session && session.context && session.context.client;
    const clientVersion = (clientCtx && clientCtx.clientVersion) || DEFAULT_CLIENT_VERSION;
    const visitorData = (clientCtx && clientCtx.visitorData) || '';
    const accountIndex = session && session.account_index != null ? String(session.account_index) : '0';
    const trackDuration = Number(duration) || Number(info && info.basic_info && info.basic_info.duration) || 0;
    const startSec = Math.max(0, Number(currentTime) || 0);
    const headers = buildPingHeaders({ clientVersion, accountIndex, visitorData });

    const url = buildPlaybackStatsUrl({
      baseUrl: tracking.playbackUrl,
      cpn,
      videoId,
      clientVersion,
      currentTime: startSec,
      duration: trackDuration,
      volume,
      muted,
      host
    });
    await sendPing('playback', url, headers);

    const ts = now();
    active = {
      videoId,
      cpn,
      clientVersion,
      visitorData,
      accountIndex,
      headers,
      watchtimeUrl: tracking.watchtimeUrl,
      duration: trackDuration,
      startedAt: ts,
      lastMediaTime: startSec,
      lastPingAt: ts,
      firstWatchSent: false,
      finalSent: false
    };
    return active;
  }

  async function sendWatchtime({ currentTime = 0, state = 'playing', isFinal = false } = {}) {
    if (!active) return null;
    if (isFinal && active.finalSent) return null;

    const cur = Math.max(0, Number(currentTime) || 0);
    const st = active.lastMediaTime;
    const et = Math.max(st, cur);
    const rt = Math.max(0.1, (now() - active.startedAt) / 1000);

    const url = buildWatchtimeStatsUrl({
      baseUrl: active.watchtimeUrl,
      cpn: active.cpn,
      videoId: active.videoId,
      clientVersion: active.clientVersion,
      st,
      et,
      cmt: cur,
      rt,
      duration: active.duration,
      state,
      isFinal,
      host
    });

    active.lastMediaTime = et;
    active.lastPingAt = now();
    active.firstWatchSent = true;
    active.finalSent = Boolean(isFinal);

    try {
      return await sendPing('watchtime', url, active.headers);
    } catch (err) {
      log('[lunar] history watchtime failed:', err.message);
      return null;
    }
  }

  function getActive() {
    return active;
  }

  function clear() {
    active = null;
  }

  return {
    startTrack,
    sendWatchtime,
    getActive,
    clear
  };
}

module.exports = {
  extractPlaybackTracking,
  buildPlaybackStatsUrl,
  buildWatchtimeStatsUrl,
  createYtmHistoryTracker
};
