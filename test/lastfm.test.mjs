import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  signLastfmParams,
  cleanArtistForScrobble,
  scrobbleThresholdSec,
  createLastfmScrobbler
} = require('../src/main/lastfm');

test('signLastfmParams sorts keys, excludes format/callback, and computes MD5', () => {
  const sig = signLastfmParams({
    track: 'Song',
    artist: 'Artist',
    format: 'json',
    callback: 'cb',
    api_key: 'KEY'
  }, 'SECRET');
  const expected = crypto.createHash('md5').update('api_keyKEYartistArtisttrackSongSECRET', 'utf8').digest('hex');
  assert.equal(sig, expected);
});

test('cleanArtistForScrobble strips trailing - Topic suffix', () => {
  assert.equal(cleanArtistForScrobble('Saba - Topic'), 'Saba');
  assert.equal(cleanArtistForScrobble('  YOASOBI-topic  '), 'YOASOBI');
  assert.equal(cleanArtistForScrobble('Normal Artist'), 'Normal Artist');
});

test('scrobbleThresholdSec requires >= 30s and caps at 240s', () => {
  assert.equal(scrobbleThresholdSec(29), Infinity);
  assert.equal(scrobbleThresholdSec(120), 60);
  assert.equal(scrobbleThresholdSec(600), 240);
});

test('createLastfmScrobbler never fetches when disabled or unauthenticated (opt-in guard)', async () => {
  let fetchCalls = 0;
  const scrobbler = createLastfmScrobbler({
    getSettings: () => ({ lastfmEnabled: false, lastfmApiKey: 'k', lastfmApiSecret: 's', lastfmSessionKey: 'sk' }),
    saveSettings: () => {},
    fetchFn: async () => {
      fetchCalls += 1;
      return { ok: true, status: 200, json: async () => ({}) };
    }
  });
  scrobbler.onState({ videoId: 'dQw4w9WgXcQ', title: 'Track', artist: 'Artist', duration: 200, paused: false, isAd: false });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(fetchCalls, 0);
});

test('createLastfmScrobbler sends Now Playing after 3s and Scrobble at threshold, ignoring pause/short tracks', async () => {
  let clock = 1000000;
  const calls = [];
  const scrobbler = createLastfmScrobbler({
    getSettings: () => ({ lastfmEnabled: true, lastfmApiKey: 'k', lastfmApiSecret: 's', lastfmSessionKey: 'sk1' }),
    saveSettings: () => {},
    now: () => clock,
    fetchFn: async (url, init) => {
      const body = init && init.body ? new URLSearchParams(init.body) : new URLSearchParams();
      calls.push({ url, method: body.get('method'), artist: body.get('artist'), track: body.get('track') });
      return { ok: true, status: 200, json: async () => ({}) };
    }
  });

  // Start 100s track (threshold = 50s)
  scrobbler.onState({ videoId: 'vid00000001', title: 'Song A', artist: 'Artist A - Topic', duration: 100, paused: false, isAd: false });
  clock += 3500;
  scrobbler.onState({ videoId: 'vid00000001', title: 'Song A', artist: 'Artist A - Topic', duration: 100, paused: false, isAd: false });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, 'track.updateNowPlaying');
  assert.equal(calls[0].artist, 'Artist A');

  // Pause gap of 60s must not count toward playedSec
  scrobbler.onState({ videoId: 'vid00000001', title: 'Song A', artist: 'Artist A - Topic', duration: 100, paused: true, isAd: false });
  clock += 60000;
  scrobbler.onState({ videoId: 'vid00000001', title: 'Song A', artist: 'Artist A - Topic', duration: 100, paused: false, isAd: false });
  assert.equal(calls.length, 1);

  // Advance in 2s ticks up to > 50s
  for (let i = 0; i < 24; i++) {
    clock += 2000;
    scrobbler.onState({ videoId: 'vid00000001', title: 'Song A', artist: 'Artist A - Topic', duration: 100, paused: false, isAd: false });
  }
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(calls.length, 2);
  assert.equal(calls[1].method, 'track.scrobble');

  // Short track (< 30s) sends Now Playing but never scrobbles
  scrobbler.onState({ videoId: 'vid00000002', title: 'Short', artist: 'Artist B', duration: 20, paused: false, isAd: false });
  for (let i = 0; i < 10; i++) {
    clock += 2000;
    scrobbler.onState({ videoId: 'vid00000002', title: 'Short', artist: 'Artist B', duration: 20, paused: false, isAd: false });
  }
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(calls.filter((c) => c.track === 'Short').map((c) => c.method).join(','), 'track.updateNowPlaying');
});

test('createLastfmScrobbler startAuth -> completeAuth -> disconnect flow', async () => {
  let settings = { lastfmApiKey: 'KEY', lastfmApiSecret: 'SEC', lastfmSessionKey: '', lastfmUsername: '' };
  const openedUrls = [];
  const scrobbler = createLastfmScrobbler({
    getSettings: () => settings,
    saveSettings: (patch) => { settings = { ...settings, ...patch }; },
    openExternal: (url) => { openedUrls.push(url); },
    fetchFn: async (url) => {
      if (url.includes('auth.getToken')) {
        return { ok: true, status: 200, json: async () => ({ token: 'TOK123' }) };
      }
      if (url.includes('auth.getSession')) {
        return { ok: true, status: 200, json: async () => ({ session: { key: 'SK999', name: 'yukari' } }) };
      }
      return { ok: true, status: 200, json: async () => ({}) };
    }
  });

  const startRes = await scrobbler.startAuth();
  assert.equal(startRes.ok, true);
  assert.equal(openedUrls.length, 1);
  assert.ok(openedUrls[0].includes('token=TOK123'));
  assert.equal(scrobbler.getStatus().pendingAuth, true);

  const compRes = await scrobbler.completeAuth();
  assert.equal(compRes.ok, true);
  assert.equal(compRes.username, 'yukari');
  assert.equal(settings.lastfmSessionKey, 'SK999');
  assert.equal(scrobbler.getStatus().connected, true);

  scrobbler.disconnect();
  assert.equal(settings.lastfmSessionKey, '');
  assert.equal(scrobbler.getStatus().connected, false);
});
