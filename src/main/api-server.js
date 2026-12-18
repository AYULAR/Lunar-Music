const crypto = require('node:crypto');
const http = require('node:http');

function apiRepeatModeOf(state) {
  if (!state || !state.videoId) return null;
  const label = String(state.repeatLabel || '');
  if (/one|1\s*曲|この曲/i.test(label)) return 'ONE';
  if (/all|すべて|全曲/i.test(label)) return 'ALL';
  return 'NONE';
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

function isAllowedHostHeader(hostHeader, expectedPort) {
  if (typeof hostHeader !== 'string') return false;
  const h = hostHeader.trim().toLowerCase();
  if (!h) return false;
  const port = Number(expectedPort);
  if (Number.isInteger(port) && port > 0) {
    return h === `127.0.0.1:${port}` || h === `localhost:${port}` || h === `[::1]:${port}`;
  }
  return /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/.test(h);
}

function isAuthorizedApiRequest(req, expectedToken) {
  const token = String(expectedToken || '').trim();
  if (!token) return true;
  const auth = req && req.headers && req.headers.authorization;
  if (typeof auth !== 'string') return false;
  const m = auth.match(/^Bearer\s+(.+)$/i);
  if (!m) return false;
  const a = Buffer.from(m[1].trim(), 'utf8');
  const b = Buffer.from(token, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/**
 * Local loopback-only HTTP API server (Pear Desktop `/api/v1` compatible + Lunar extensions).
 */
function createApiServer({
  loadSettings,
  getLastState,
  getWin,
  queue,
  fetchGuestQueueItems,
  withYt,
  mergedSearch,
  requestPlayVideo,
  playerPlay,
  playerPause,
  playerToggle,
  playerNext,
  playerPrev,
  playerLikeToggle,
  playerSeek,
  playerShuffleToggle,
  playerRepeatClick,
  playerSetVolume01,
  playerMuteToggle
}) {
  let apiServer = null;
  let apiBoundPort = 0;
  let apiStartingPort = 0;
  let apiServerGen = 0;

  function apiSongInfo() {
    const s = getLastState();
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
    const expectedPort = apiBoundPort || apiStartingPort || (req.socket && req.socket.localPort) || 0;
    if (!isAllowedHostHeader(req.headers && req.headers.host, expectedPort)) {
      return apiJson(res, 403, { error: 'forbidden host' }, req);
    }
    const method = req.method || 'GET';
    let pathname = '/';
    try { pathname = new URL(req.url || '/', 'http://127.0.0.1').pathname.replace(/\/+$/, '') || '/'; } catch { /* keep / */ }
    if (method === 'OPTIONS') {
      const headers = { ...apiCorsHeaders(req), 'Access-Control-Allow-Methods': 'GET,POST,PATCH,DELETE,OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type, Authorization' };
      res.writeHead(204, headers);
      res.end();
      return;
    }
    const st = loadSettings ? loadSettings() : {};
    if (!isAuthorizedApiRequest(req, st && st.apiToken)) {
      const headers = { ...apiCorsHeaders(req), 'Content-Type': 'application/json', 'WWW-Authenticate': 'Bearer' };
      res.writeHead(401, headers);
      res.end(JSON.stringify({ error: 'unauthorized' }));
      return;
    }
    if (pathname === '/') {
      return apiJson(res, 200, {
        name: 'Lunar Music API', version: 'v1', compat: 'Pear Desktop API Server',
        endpoints: ['/api/v1/song', '/api/v1/state', '/api/v1/play', '/api/v1/pause', '/api/v1/toggle-play', '/api/v1/next', '/api/v1/previous', '/api/v1/seek-to', '/api/v1/volume', '/api/v1/shuffle', '/api/v1/repeat-mode', '/api/v1/switch-repeat', '/api/v1/like', '/api/v1/dislike', '/api/v1/like-state', '/api/v1/toggle-mute', '/api/v1/queue', '/api/v1/queue/next', '/api/v1/search', '/api/v1/play-song', '/api/v1/focus']
      }, req);
    }
    if (!pathname.startsWith('/api/v1/')) return apiJson(res, 404, { error: 'not found', path: pathname }, req);
    const name = pathname.slice('/api/v1/'.length);
    let body = {};
    if (method === 'POST' || method === 'PATCH' || method === 'DELETE') {
      try { body = await readJsonBody(req); }
      catch (err) { return apiJson(res, err.statusCode || 400, { error: err.message }, req); }
    }
    const lastState = getLastState();
    const win = getWin();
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
    if (route === 'GET repeat-mode') return apiJson(res, 200, { mode: apiRepeatModeOf(lastState) }, req);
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
      if (!q) return apiJson(res, 400, { error: 'query required' }, req);
      const data = await withYt(async (yt) => mergedSearch(yt, q));
      const topHit = data && data.top && (data.top.kind === 'song' || data.top.kind === 'video') ? [data.top] : [];
      const seenIds = new Set(topHit.map((i) => i.id));
      const results = [...topHit, ...((data && data.groups && data.groups.songs) || []), ...((data && data.groups && data.groups.videos) || [])]
        .filter((i) => i && !seenIds.has(i.id) && seenIds.add(i.id))
        .slice(0, 10)
        .map((i) => ({ videoId: i.id, title: i.title || '', artist: i.artistName || i.subtitle || '', duration: i.duration || '', thumbnail: i.thumbnail || '', kind: i.kind || 'song', playlistId: i.playlistId || '' }));
      return apiJson(res, 200, { query: q, results }, req);
    }
    if (route === 'POST play-song') {
      const videoId = String(body.videoId || '');
      if (!/^[A-Za-z0-9_-]{11}$/.test(videoId)) return apiJson(res, 400, { error: 'invalid videoId' }, req);
      await requestPlayVideo(videoId, String(body.playlistId || ''), body.meta && typeof body.meta === 'object' ? body.meta : null);
      return apiNoContent(res, req);
    }
    if (route === 'GET queue' || route === 'GET queue-info') {
      const items = await fetchGuestQueueItems(lastState && lastState.videoId);
      const guestItems = (items || []).map(apiQueueItem);
      const currentIndex = lastState ? guestItems.findIndex((i) => i.videoId === lastState.videoId) : -1;
      const qList = queue.getList();
      const qIdx = queue.getIndex();
      const customItems = qIdx >= 0 ? qList.slice(qIdx + 1).map(apiQueueItem) : [];
      return apiJson(res, 200, { items: guestItems, customItems, currentIndex, seededIndex: qIdx }, req);
    }
    if (route === 'GET queue/next') {
      const qList = queue.getList();
      const qIdx = queue.getIndex();
      if (qIdx >= 0 && qList[qIdx + 1]) {
        const next = qList[qIdx + 1];
        return apiJson(res, 200, { title: next.title || '', videoId: next.id, lengthText: next.duration || '', shortBylineText: next.subtitle || '', thumbnail: next.thumbnail || '' }, req);
      }
      const items = await fetchGuestQueueItems(lastState && lastState.videoId);
      const guestItems = items || [];
      const idx = lastState ? guestItems.findIndex((i) => i.id === lastState.videoId) : -1;
      const next = idx >= 0 ? guestItems[idx + 1] : null;
      if (!next) return apiNoContent(res, req);
      return apiJson(res, 200, { title: next.title || '', videoId: next.id, lengthText: next.duration || '', shortBylineText: next.subtitle || '', thumbnail: next.thumbnail || '' }, req);
    }
    if (route === 'POST queue') {
      const videoId = String(body.videoId || '');
      if (!/^[A-Za-z0-9_-]{11}$/.test(videoId)) return apiJson(res, 400, { error: 'invalid videoId' }, req);
      const item = { kind: 'song', id: videoId, title: String(body.title || ''), subtitle: String(body.artist || ''), thumbnail: String(body.thumbnail || ''), playlistId: String(body.playlistId || '') };
      if (body.insertPosition === 'INSERT_AFTER_CURRENT_VIDEO') await queue.playNext(item);
      else await queue.enqueue(item);
      return apiNoContent(res, req);
    }
    if (route === 'PATCH queue') {
      const items = await fetchGuestQueueItems(lastState && lastState.videoId) || [];
      const target = items[Math.max(0, Math.floor(Number(body.index) || 0))];
      if (!target) return apiJson(res, 404, { error: 'queue index out of range' }, req);
      const qList = queue.getList();
      const qi = qList.findIndex((i) => i.id === target.id);
      if (qi >= 0) queue.setIndex(qi);
      else queue.reset();
      await requestPlayVideo(target.id, target.playlistId || '', target);
      return apiNoContent(res, req);
    }
    if (route === 'DELETE queue') { queue.reset(); return apiNoContent(res, req); }
    const queueIndexMatch = name.match(/^queue\/(\d+)$/);
    if (queueIndexMatch && method === 'DELETE') {
      // Index into the effective remainder after the current track.
      await queue.seedFromGuest();
      const qList = queue.getList();
      const qIdx = queue.getIndex();
      const abs = qIdx + 1 + Number(queueIndexMatch[1]);
      if (qIdx >= 0 && abs > qIdx && abs < qList.length) qList.splice(abs, 1);
      return apiNoContent(res, req);
    }
    if (queueIndexMatch && method === 'PATCH') {
      await queue.seedFromGuest();
      const qList = queue.getList();
      const qIdx = queue.getIndex();
      const from = qIdx + 1 + Number(queueIndexMatch[1]);
      const to = qIdx + 1 + Math.floor(Number(body.toIndex));
      if (qIdx >= 0 && from > qIdx && from < qList.length && isFinite(to) && to > qIdx && to < qList.length) {
        const [moved] = qList.splice(from, 1);
        qList.splice(to, 0, moved);
      }
      return apiNoContent(res, req);
    }
    return apiJson(res, 404, { error: 'not found', path: pathname }, req);
  }

  function stop(cb) {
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

  function start(port) {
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
      const addr = srv.address();
      apiBoundPort = (addr && typeof addr === 'object' && addr.port) ? addr.port : port;
      apiStartingPort = 0;
      console.log(`[lunar] api server listening on http://127.0.0.1:${apiBoundPort}/api/v1`);
    });
    apiServer = srv;
  }

  function sync() {
    let st;
    try { st = loadSettings(); } catch { return; }
    const port = Math.max(1024, Math.min(65535, Math.floor(Number(st.apiPort) || 26538)));
    if (!st.apiEnabled) { stop(); return; }
    if (apiServer && (apiBoundPort === port || apiStartingPort === port)) return;
    const gen = apiServerGen + 1;
    stop(() => {
      if (apiServerGen === gen) start(port);
    });
  }

  return { start, stop, sync, getBoundPort: () => apiBoundPort };
}

module.exports = {
  apiRepeatModeOf,
  apiVolumeTo01,
  apiCorsHeaders,
  isAllowedHostHeader,
  isAuthorizedApiRequest,
  createApiServer
};
