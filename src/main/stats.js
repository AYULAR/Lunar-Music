const fs = require('node:fs');
const path = require('node:path');

const MIN_PLAY_SEC = 10;
const MAX_TICK_DELTA_SEC = 5;
const MAX_EVENTS = 25000;
const PAUSE_COMMIT_MS = 5 * 60 * 1000;
const IDLE_COMMIT_MS = 60 * 1000;

const RANGE_DAYS = { '7d': 7, '30d': 30, '365d': 365 };

function localDayKey(ms) {
  const d = new Date(ms);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function computeStreakDays(events, nowMs = Date.now()) {
  if (!events || !events.length) return 0;
  const days = new Set();
  for (const ev of events) {
    if (ev && Number.isFinite(ev.at)) days.add(localDayKey(ev.at));
  }
  if (!days.size) return 0;
  const cursor = new Date(nowMs);
  cursor.setHours(12, 0, 0, 0);
  if (!days.has(localDayKey(cursor.getTime()))) {
    cursor.setDate(cursor.getDate() - 1);
    if (!days.has(localDayKey(cursor.getTime()))) return 0;
  }
  let streak = 0;
  while (days.has(localDayKey(cursor.getTime()))) {
    streak++;
    cursor.setDate(cursor.getDate() - 1);
  }
  return streak;
}

function computeStatsSummary(data, range = '30d', nowMs = Date.now(), activeSession = null) {
  const baseTracks = (data && data.tracks) || {};
  const baseEvents = Array.isArray(data && data.events) ? data.events : [];
  const validRange = RANGE_DAYS[range] ? range : (range === 'all' ? 'all' : '30d');
  const days = RANGE_DAYS[validRange];
  const cutoff = days ? (nowMs - days * 86400000) : 0;

  let allEvents = baseEvents;
  let tracksLookup = baseTracks;
  if (activeSession && activeSession.id && activeSession.listenedSec >= MIN_PLAY_SEC) {
    const activeSec = Math.round(activeSession.listenedSec);
    allEvents = [...baseEvents, { id: activeSession.id, at: activeSession.startedAt || nowMs, sec: activeSec }];
    const prevMeta = baseTracks[activeSession.id] || {};
    tracksLookup = {
      ...baseTracks,
      [activeSession.id]: {
        id: activeSession.id,
        title: activeSession.title || prevMeta.title || activeSession.id,
        artist: activeSession.artist || prevMeta.artist || '',
        album: activeSession.album || prevMeta.album || '',
        thumbnail: activeSession.thumbnail || prevMeta.thumbnail || ''
      }
    };
  }

  let totalPlays = 0;
  let totalSec = 0;
  const hourly = new Array(24).fill(0);
  const weekdays = new Array(7).fill(0);
  const trackAgg = new Map();
  const artistAgg = new Map();

  for (const ev of allEvents) {
    if (!ev || !ev.id || !Number.isFinite(ev.at) || ev.at < cutoff) continue;
    const sec = Math.max(0, Number(ev.sec) || 0);
    totalPlays++;
    totalSec += sec;

    const dt = new Date(ev.at);
    hourly[dt.getHours()] += sec;
    weekdays[dt.getDay()] += sec;

    const meta = tracksLookup[ev.id] || {};
    let tr = trackAgg.get(ev.id);
    if (!tr) {
      tr = {
        id: ev.id,
        title: meta.title || ev.id,
        artist: meta.artist || '',
        album: meta.album || '',
        thumbnail: meta.thumbnail || '',
        plays: 0,
        sec: 0
      };
      trackAgg.set(ev.id, tr);
    }
    tr.plays++;
    tr.sec += sec;

    const artistName = String(meta.artist || '').trim();
    if (artistName) {
      let ar = artistAgg.get(artistName);
      if (!ar) {
        ar = {
          name: artistName,
          artistId: meta.artistId || '',
          plays: 0,
          sec: 0,
          thumbnail: '',
          trackIds: new Set()
        };
        artistAgg.set(artistName, ar);
      }
      ar.plays++;
      ar.sec += sec;
      if (!ar.artistId && meta.artistId) ar.artistId = meta.artistId;
      ar.trackIds.add(ev.id);
    }
  }

  const topTracks = [...trackAgg.values()]
    .sort((a, b) => (b.plays - a.plays) || (b.sec - a.sec))
    .slice(0, 10);

  const topArtists = [...artistAgg.values()]
    .map((a) => ({
      name: a.name,
      artistId: a.artistId || '',
      plays: a.plays,
      sec: a.sec,
      thumbnail: a.thumbnail,
      trackCount: a.trackIds.size
    }))
    .sort((a, b) => (b.plays - a.plays) || (b.sec - a.sec))
    .slice(0, 8);

  let peakHour = null;
  let peakVal = 0;
  for (let h = 0; h < 24; h++) {
    if (hourly[h] > peakVal) {
      peakVal = hourly[h];
      peakHour = h;
    }
  }

  return {
    range: validRange,
    totalPlays,
    totalSec,
    uniqueTracks: trackAgg.size,
    uniqueArtists: artistAgg.size,
    streakDays: computeStreakDays(allEvents, nowMs),
    topTracks,
    topArtists,
    hourly,
    weekdays,
    peakHour
  };
}

function emptyStatsData() {
  return { version: 1, tracks: {}, events: [] };
}

/**
 * Local-only listening statistics store backed by `<userData>/listening-stats.json`.
 */
function createStatsStore(getUserDataDir) {
  let data = null;
  let active = null;
  let dirty = false;
  let saveTimer = null;

  function statsFile() {
    return path.join(getUserDataDir(), 'listening-stats.json');
  }

  function load() {
    if (data) return data;
    try {
      const parsed = JSON.parse(fs.readFileSync(statsFile(), 'utf8'));
      if (parsed && typeof parsed === 'object' && Array.isArray(parsed.events)) {
        data = {
          version: 1,
          tracks: (parsed.tracks && typeof parsed.tracks === 'object') ? parsed.tracks : {},
          events: parsed.events
        };
      } else {
        data = emptyStatsData();
      }
    } catch {
      data = emptyStatsData();
    }
    return data;
  }

  function writeSyncNow() {
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    if (!dirty || !data) return;
    try {
      const file = statsFile();
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const tmp = `${file}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(data));
      fs.renameSync(tmp, file);
      dirty = false;
    } catch { /* ignore */ }
  }

  function scheduleSave() {
    if (!dirty || saveTimer) return;
    saveTimer = setTimeout(() => {
      saveTimer = null;
      writeSyncNow();
    }, 4000);
    if (typeof saveTimer.unref === 'function') saveTimer.unref();
  }

  function commitActive(syncSave) {
    if (!active) return;
    const cur = active;
    active = null;
    if (cur.listenedSec < MIN_PLAY_SEC) return;
    const store = load();
    const prev = store.tracks[cur.id] || {};
    store.tracks[cur.id] = {
      id: cur.id,
      title: cur.title || prev.title || cur.id,
      artist: cur.artist || prev.artist || '',
      artistId: cur.artistId || prev.artistId || '',
      album: cur.album || prev.album || '',
      thumbnail: cur.thumbnail || prev.thumbnail || ''
    };
    store.events.push({
      id: cur.id,
      at: cur.startedAt,
      sec: Math.round(cur.listenedSec)
    });
    if (store.events.length > MAX_EVENTS) {
      store.events.splice(0, store.events.length - MAX_EVENTS);
    }
    dirty = true;
    if (syncSave) writeSyncNow();
    else scheduleSave();
  }

  function recordTick(state, nowMs = Date.now()) {
    if (!state || !state.videoId || state.isAd) {
      if (active) {
        if (active.idleSince == null) active.idleSince = nowMs;
        active.lastTickAt = null;
        if (nowMs - active.idleSince >= IDLE_COMMIT_MS) commitActive(false);
      }
      return;
    }

    if (state.paused) {
      if (active && active.id === state.videoId) {
        if (active.pausedSince == null) active.pausedSince = nowMs;
        active.lastTickAt = null;
        if (nowMs - active.pausedSince >= PAUSE_COMMIT_MS) commitActive(false);
      } else if (active && active.id !== state.videoId) {
        commitActive(false);
      }
      return;
    }

    if (active && active.id !== state.videoId) {
      commitActive(false);
    }

    if (!active) {
      active = {
        id: state.videoId,
        startedAt: nowMs,
        listenedSec: 0,
        lastTickAt: nowMs,
        pausedSince: null,
        idleSince: null,
        title: state.title || '',
        artist: state.artist || '',
        artistId: state.artistId || '',
        album: state.album || '',
        thumbnail: state.artwork || '',
        duration: state.duration || 0
      };
      return;
    }

    active.pausedSince = null;
    active.idleSince = null;
    if (active.lastTickAt != null) {
      const dt = (nowMs - active.lastTickAt) / 1000;
      if (dt > 0 && dt <= MAX_TICK_DELTA_SEC) {
        active.listenedSec += dt;
      }
    }
    active.lastTickAt = nowMs;
    if (state.title) active.title = state.title;
    if (state.artist) active.artist = state.artist;
    if (state.artistId) active.artistId = state.artistId;
    if (state.album) active.album = state.album;
    if (state.artwork) active.thumbnail = state.artwork;
    if (state.duration) active.duration = state.duration;
  }

  function flush() {
    commitActive(true);
    writeSyncNow();
  }

  function getSummary(range = '30d', nowMs = Date.now()) {
    return computeStatsSummary(load(), range, nowMs, active);
  }

  function clear() {
    active = null;
    data = emptyStatsData();
    dirty = true;
    writeSyncNow();
  }

  return { statsFile, recordTick, flush, getSummary, clear };
}

module.exports = {
  MIN_PLAY_SEC,
  MAX_TICK_DELTA_SEC,
  MAX_EVENTS,
  localDayKey,
  computeStreakDays,
  computeStatsSummary,
  createStatsStore
};
