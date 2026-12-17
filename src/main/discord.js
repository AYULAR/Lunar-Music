const net = require('node:net');
const path = require('node:path');

function discordFrame(op, data) {
  const payload = Buffer.from(JSON.stringify(data));
  const head = Buffer.alloc(8);
  head.writeInt32LE(op, 0);
  head.writeInt32LE(payload.length, 4);
  return Buffer.concat([head, payload]);
}

function discordStr(s, fallback) {
  const txt = String(s || fallback || '').slice(0, 128);
  return txt.length === 1 ? `${txt} ` : txt;
}

function statusDisplayType(mode) {
  if (mode === 'artist') return 1;
  if (mode === 'track') return 2;
  return 0;
}

function buildDiscordActivity(state, nowMs = Date.now(), opts = {}) {
  const s = state;
  if (!s || !s.videoId || !s.title) return null;
  if (opts.hideWhenPaused === true && s.paused) return null;
  const watchUrl = `https://music.youtube.com/watch?v=${encodeURIComponent(s.videoId)}`;
  const activity = {
    type: 2,
    status_display_type: statusDisplayType(opts.statusDisplay),
    details: discordStr(s.title, 'Lunar Music'),
    details_url: watchUrl,
    state: s.artist ? discordStr(s.artist) : undefined,
    instance: false
  };
  if (opts.showButtons !== false) {
    activity.buttons = [
      { label: 'Listen on YouTube Music', url: watchUrl },
      { label: 'Lunar Music', url: 'https://github.com/AYULAR/Lunar-Music' }
    ];
  }
  if (s.artwork) {
    const album = String(s.album || '').trim();
    const title = String(s.title || '').trim();
    const hasDistinctAlbum = album.length > 0 && album !== title;
    const assets = { large_image: s.artwork, large_url: watchUrl };
    if (hasDistinctAlbum) {
      assets.large_text = s.paused ? discordStr(`${album} (Paused)`, 'Paused') : discordStr(album);
    } else if (s.paused) {
      assets.large_text = 'Paused';
    }
    activity.assets = assets;
  }
  if (!s.paused && s.duration > 0) {
    activity.timestamps = {
      start: Math.floor((nowMs - (s.currentTime || 0) * 1000) / 1000),
      end: Math.floor((nowMs + (s.duration - (s.currentTime || 0)) * 1000) / 1000)
    };
  }
  return activity;
}

function shouldPushDiscordActivity(prevKey, nextKey, prevStartSec, nextStartSec) {
  if (prevKey !== nextKey) return true;
  if (Number.isFinite(prevStartSec) && Number.isFinite(nextStartSec) && Math.abs(nextStartSec - prevStartSec) >= 3) {
    return true;
  }
  return false;
}

/**
 * Discord Rich Presence client over local IPC (no external dependencies).
 * Inert unless `discordPresence` is enabled with a numeric client ID.
 */
function createDiscordClient({ loadSettings, getLastState }) {
  let discordSocket = null;
  let discordReady = false;
  let discordConnecting = false;
  let discordRetryAt = 0;
  let discordActivityKey = '';
  let discordLastStartSec = null;
  let discordBuffer = Buffer.alloc(0);

  function isEnabled() {
    const st = loadSettings();
    return st.discordPresence === true && /^[0-9]{5,}$/.test(String(st.discordClientId || ''));
  }

  function pipePath(i) {
    return process.platform === 'win32'
      ? `\\\\.\\pipe\\discord-ipc-${i}`
      : path.join(process.env.XDG_RUNTIME_DIR || '/tmp', `discord-ipc-${i}`);
  }

  function sendFrame(op, data) {
    if (!discordSocket || discordSocket.destroyed) return false;
    try { discordSocket.write(discordFrame(op, data)); return true; } catch { return false; }
  }

  function pushActivity(force) {
    if (!discordReady || !discordSocket) return;
    const s = getLastState();
    const st = loadSettings();
    const opts = {
      statusDisplay: st.discordStatusDisplay,
      hideWhenPaused: st.discordHideWhenPaused === true,
      showButtons: st.discordShowButtons !== false
    };
    const activity = buildDiscordActivity(s, Date.now(), opts);
    const identity = activity ? `${s.videoId}|${!!s.paused}|${opts.statusDisplay || 'app'}|${opts.showButtons ? 1 : 0}` : '';
    const nextStartSec = activity && activity.timestamps ? activity.timestamps.start : null;
    if (!force && !shouldPushDiscordActivity(discordActivityKey, identity, discordLastStartSec, nextStartSec)) return;
    discordActivityKey = identity;
    discordLastStartSec = nextStartSec;
    sendFrame(1, { cmd: 'SET_ACTIVITY', args: { pid: process.pid, activity }, nonce: String(Date.now()) });
  }

  function handleData(chunk) {
    if (discordBuffer.length + chunk.length > 1048576) {
      discordBuffer = Buffer.alloc(0);
      if (discordSocket) { try { discordSocket.destroy(); } catch {} }
      return;
    }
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
          pushActivity(true);
        }
      } catch { /* ignore malformed frames */ }
    }
  }

  function connect() {
    if (discordSocket || discordConnecting || !isEnabled()) return;
    discordConnecting = true;
    const clientId = String(loadSettings().discordClientId || '');
    let idx = 0;
    const tryNext = () => {
      if (!isEnabled()) { discordConnecting = false; return; }
      if (idx > 9) { discordConnecting = false; discordRetryAt = Date.now() + 15000; return; }
      const sock = net.createConnection(pipePath(idx++));
      const onError = () => { try { sock.destroy(); } catch {} tryNext(); };
      sock.once('error', onError);
      sock.once('connect', () => {
        sock.removeListener('error', onError);
        discordConnecting = false;
        discordSocket = sock;
        discordBuffer = Buffer.alloc(0);
        sock.on('data', handleData);
        sock.on('close', () => {
          if (discordSocket === sock) {
            discordSocket = null;
            discordReady = false;
            discordActivityKey = '';
            discordLastStartSec = null;
            discordRetryAt = Date.now() + 5000;
          }
        });
        sock.on('error', () => { try { sock.destroy(); } catch {} });
        sendFrame(0, { v: 1, client_id: clientId });
      });
    };
    tryNext();
  }

  function disconnect() {
    discordConnecting = false;
    if (discordSocket) { try { discordSocket.destroy(); } catch {} }
    discordSocket = null;
    discordReady = false;
    discordActivityKey = '';
    discordLastStartSec = null;
    discordBuffer = Buffer.alloc(0);
  }

  function maybeUpdate() {
    if (!isEnabled()) {
      if (discordSocket) disconnect();
      return;
    }
    if (!discordSocket) {
      if (Date.now() >= discordRetryAt) connect();
      return;
    }
    if (discordReady) pushActivity(false);
  }

  return { connect, disconnect, maybeUpdate };
}

module.exports = { discordFrame, discordStr, statusDisplayType, buildDiscordActivity, shouldPushDiscordActivity, createDiscordClient };
