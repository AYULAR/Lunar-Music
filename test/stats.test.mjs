import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fmtListeningDuration } from '../renderer/modules/stats-page.js';

const require = createRequire(import.meta.url);
const {
  MIN_PLAY_SEC,
  computeStreakDays,
  computeStatsSummary,
  createStatsStore
} = require('../src/main/stats.js');

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'lunar-stats-'));
}

test('createStatsStore ignores short plays, ads, paused ticks, and sleep gaps, then persists on switch/flush', () => {
  const dir = makeTempDir();
  try {
    const store = createStatsStore(() => dir);
    const t0 = new Date(2026, 11, 17, 20, 0, 0).getTime();

    // Short skip (< 10s) should not commit when switching tracks
    store.recordTick({ videoId: 'short1', title: 'Skip', artist: 'A', paused: false }, t0);
    store.recordTick({ videoId: 'short1', title: 'Skip', artist: 'A', paused: false }, t0 + 4000);
    store.recordTick({ videoId: 'short1', title: 'Skip', artist: 'A', paused: false }, t0 + 8000);

    // Valid track (>= 10s) with pause and a 12s sleep jump that should be ignored
    const t1 = t0 + 10000;
    store.recordTick({ videoId: 'vidA', title: 'Track A', artist: 'Artist X', album: 'Alb', artwork: 'artA', paused: false }, t1);
    store.recordTick({ videoId: 'vidA', title: 'Track A', artist: 'Artist X', paused: false }, t1 + 4000);
    store.recordTick({ videoId: 'vidA', title: 'Track A', artist: 'Artist X', paused: false }, t1 + 8000);
    // Paused for 20s -> time should not advance
    store.recordTick({ videoId: 'vidA', title: 'Track A', artist: 'Artist X', paused: true }, t1 + 12000);
    store.recordTick({ videoId: 'vidA', title: 'Track A', artist: 'Artist X', paused: true }, t1 + 28000);
    // Resume -> first resumed tick establishes lastTickAt without counting paused span
    store.recordTick({ videoId: 'vidA', title: 'Track A', artist: 'Artist X', paused: false }, t1 + 30000);
    store.recordTick({ videoId: 'vidA', title: 'Track A', artist: 'Artist X', paused: false }, t1 + 34000);
    // 12s sleep jump (> 5s MAX_TICK_DELTA_SEC) ignored
    store.recordTick({ videoId: 'vidA', title: 'Track A', artist: 'Artist X', paused: false }, t1 + 46000);
    // Ad ignored
    store.recordTick({ videoId: 'ad1', title: 'Ad', artist: 'Ad', paused: false, isAd: true }, t1 + 48000);

    // Current active session (12s) appears live in summary without flushing yet
    const liveSummary = store.getSummary('30d', t1 + 48000);
    assert.equal(liveSummary.totalPlays, 1);
    assert.equal(liveSummary.totalSec, 12);
    assert.equal(liveSummary.topTracks[0].id, 'vidA');

    // Switch to Track B -> commits vidA, records Track B for 11s, then flush()
    const t2 = t1 + 50000;
    store.recordTick({ videoId: 'vidB', title: 'Track B', artist: 'Artist X', artistId: 'UC_ARTIST_X', artwork: 'song-thumb-b', paused: false }, t2);
    store.recordTick({ videoId: 'vidB', title: 'Track B', artist: 'Artist X', artistId: 'UC_ARTIST_X', artwork: 'song-thumb-b', paused: false }, t2 + 4000);
    store.recordTick({ videoId: 'vidB', title: 'Track B', artist: 'Artist X', artistId: 'UC_ARTIST_X', artwork: 'song-thumb-b', paused: false }, t2 + 8000);
    store.recordTick({ videoId: 'vidB', title: 'Track B', artist: 'Artist X', artistId: 'UC_ARTIST_X', artwork: 'song-thumb-b', paused: false }, t2 + 11000);
    store.flush();

    // Reload from disk in a fresh store instance
    const reloaded = createStatsStore(() => dir);
    const saved = reloaded.getSummary('all', t2 + 15000);
    assert.equal(saved.totalPlays, 2);
    assert.equal(saved.totalSec, 23);
    assert.equal(saved.uniqueTracks, 2);
    assert.equal(saved.uniqueArtists, 1);
    assert.equal(saved.topArtists[0].name, 'Artist X');
    assert.equal(saved.topArtists[0].artistId, 'UC_ARTIST_X');
    assert.equal(saved.topArtists[0].thumbnail, '');
    assert.equal(saved.topArtists[0].trackCount, 2);

    // Clear removes all data and persists
    reloaded.clear();
    const afterClear = createStatsStore(() => dir).getSummary('all', t2 + 15000);
    assert.equal(afterClear.totalPlays, 0);
    assert.equal(afterClear.totalSec, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('createStatsStore recovers safely from corrupt JSON file', () => {
  const dir = makeTempDir();
  try {
    fs.writeFileSync(path.join(dir, 'listening-stats.json'), '{not-valid-json');
    const store = createStatsStore(() => dir);
    const summary = store.getSummary('all');
    assert.equal(summary.totalPlays, 0);
    assert.equal(summary.hourly.length, 24);
    assert.equal(summary.weekdays.length, 7);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('computeStatsSummary filters ranges, computes buckets/peakHour/streakDays, and sorts top lists', () => {
  const now = new Date(2026, 11, 17, 19, 0, 0).getTime();
  const dayMs = 86400000;
  const atHour = (daysAgo, hour) => new Date(2026, 11, 17 - daysAgo, hour, 30, 0).getTime();

  const data = {
    tracks: {
      t1: { id: 't1', title: 'Moonlight', artist: 'Luna', artistId: 'UC_LUNA', thumbnail: 'img1' },
      t2: { id: 't2', title: 'Starlight', artist: 'Nova', thumbnail: 'img2' },
      t3: { id: 't3', title: 'Eclipse', artist: 'Luna', thumbnail: 'img3' }
    },
    events: [
      { id: 't1', at: atHour(0, 18), sec: 180 },
      { id: 't1', at: atHour(1, 22), sec: 200 },
      { id: 't3', at: atHour(2, 22), sec: 240 },
      { id: 't2', at: atHour(10, 9), sec: 150 },
      { id: 't2', at: atHour(45, 9), sec: 300 },
      { id: 't2', at: atHour(400, 12), sec: 600 }
    ]
  };

  const week = computeStatsSummary(data, '7d', now);
  assert.equal(week.totalPlays, 3);
  assert.equal(week.totalSec, 620);
  assert.equal(week.peakHour, 22);
  assert.equal(week.topTracks[0].id, 't1');
  assert.equal(week.topTracks[0].plays, 2);
  assert.equal(week.topArtists[0].name, 'Luna');
  assert.equal(week.topArtists[0].artistId, 'UC_LUNA');
  assert.equal(week.topArtists[0].thumbnail, '');
  assert.equal(week.topArtists[0].plays, 3);
  assert.equal(week.topArtists[0].trackCount, 2);
  assert.equal(week.streakDays, 3);

  const month = computeStatsSummary(data, '30d', now);
  assert.equal(month.totalPlays, 4);

  const year = computeStatsSummary(data, '365d', now);
  assert.equal(year.totalPlays, 5);

  const all = computeStatsSummary(data, 'all', now);
  assert.equal(all.totalPlays, 6);

  // Active session below MIN_PLAY_SEC is ignored; >= MIN_PLAY_SEC is included
  const ignoredActive = computeStatsSummary(data, '7d', now, { id: 't2', startedAt: now - 5000, listenedSec: MIN_PLAY_SEC - 1 });
  assert.equal(ignoredActive.totalPlays, 3);

  const withActive = computeStatsSummary(data, '7d', now, { id: 't2', startedAt: now - 20000, listenedSec: 20 });
  assert.equal(withActive.totalPlays, 4);
  assert.equal(withActive.totalSec, 640);

  // Streak counts from yesterday if no event today yet
  const yesterdayStreak = computeStreakDays([
    { id: 't1', at: now - dayMs, sec: 60 },
    { id: 't1', at: now - 2 * dayMs, sec: 60 }
  ], now);
  assert.equal(yesterdayStreak, 2);
});

test('fmtListeningDuration formats seconds, minutes, and hours cleanly', () => {
  assert.equal(fmtListeningDuration(0), '0秒');
  assert.equal(fmtListeningDuration(42), '42秒');
  assert.equal(fmtListeningDuration(180), '3分');
  assert.equal(fmtListeningDuration(3600), '1時間');
  assert.equal(fmtListeningDuration(5460), '1時間 31分');
});
