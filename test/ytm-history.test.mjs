import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  extractPlaybackTracking,
  buildPlaybackStatsUrl,
  buildWatchtimeStatsUrl,
  createYtmHistoryTracker
} = require('../src/main/ytm-history.js');

const SAMPLE_INFO = {
  cpn: 'cpn1234567890abc',
  basic_info: { duration: 185 },
  actions: {
    session: {
      account_index: 0,
      context: { client: { clientVersion: '1.20260101.01.00', visitorData: 'CgtestVisitor' } }
    }
  },
  page: [
    {
      playback_tracking: {
        videostats_playback_url: 'https://s.youtube.com/api/stats/playback?cl=123&docid=abc123&ns=yt',
        videostats_watchtime_url: 'https://s.youtube.com/api/stats/watchtime?cl=123&docid=abc123&ns=yt'
      }
    }
  ]
};

test('extractPlaybackTracking extracts playback and watchtime URLs', () => {
  const pt = extractPlaybackTracking(SAMPLE_INFO);
  assert.ok(pt);
  assert.match(pt.playbackUrl, /api\/stats\/playback/);
  assert.match(pt.watchtimeUrl, /api\/stats\/watchtime/);
  assert.equal(extractPlaybackTracking({}), null);
});

test('buildPlaybackStatsUrl formats WEB_REMIX playback ping parameters', () => {
  const url = new URL(buildPlaybackStatsUrl({
    baseUrl: SAMPLE_INFO.page[0].playback_tracking.videostats_playback_url,
    cpn: SAMPLE_INFO.cpn,
    videoId: 'abc123',
    clientVersion: '1.20260101.01.00',
    currentTime: 0.5,
    duration: 185,
    volume: 0.75,
    muted: false
  }));
  assert.equal(url.origin, 'https://music.youtube.com');
  assert.equal(url.pathname, '/api/stats/playback');
  assert.equal(url.searchParams.get('el'), 'detailpage');
  assert.equal(url.searchParams.get('c'), 'WEB_REMIX');
  assert.equal(url.searchParams.get('cver'), '1.20260101.01.00');
  assert.equal(url.searchParams.get('cplayer'), 'UNIPLAYER');
  assert.equal(url.searchParams.get('cplatform'), 'DESKTOP');
  assert.equal(url.searchParams.get('cpn'), 'cpn1234567890abc');
  assert.equal(url.searchParams.get('ver'), '2');
  assert.equal(url.searchParams.get('afmt'), '251');
  assert.equal(url.searchParams.get('cmt'), '0.500');
  assert.equal(url.searchParams.get('rt'), '0.5');
  assert.equal(url.searchParams.get('rtn'), '13');
  assert.equal(url.searchParams.get('referrer'), 'https://music.youtube.com/watch?v=abc123');
  assert.equal(url.searchParams.get('len'), '185.000');
  assert.equal(url.searchParams.get('volume'), '75');
  assert.equal(url.searchParams.has('muted'), false);
});

test('buildWatchtimeStatsUrl ensures st < et while playing and sets final=1 only when final', () => {
  const u1 = new URL(buildWatchtimeStatsUrl({
    baseUrl: SAMPLE_INFO.page[0].playback_tracking.videostats_watchtime_url,
    cpn: SAMPLE_INFO.cpn,
    videoId: 'abc123',
    st: 0,
    et: 0,
    rt: 5.2,
    duration: 185,
    state: 'playing',
    isFinal: false
  }));
  assert.equal(u1.searchParams.get('el'), 'detailpage');
  assert.equal(u1.searchParams.get('c'), 'WEB_REMIX');
  assert.equal(u1.searchParams.get('afmt'), '251');
  assert.equal(u1.searchParams.get('cplayer'), 'UNIPLAYER');
  assert.equal(u1.searchParams.get('referrer'), 'https://music.youtube.com/watch?v=abc123');
  assert.equal(u1.searchParams.get('st'), '0.000');
  assert.equal(u1.searchParams.get('et'), '0.100');
  assert.equal(u1.searchParams.get('rt'), '5.200');
  assert.equal(u1.searchParams.get('state'), 'playing');
  assert.equal(u1.searchParams.has('final'), false);

  const u2 = new URL(buildWatchtimeStatsUrl({
    baseUrl: SAMPLE_INFO.page[0].playback_tracking.videostats_watchtime_url,
    cpn: SAMPLE_INFO.cpn,
    videoId: 'abc123',
    st: 5.0,
    et: 12.345,
    rt: 12.5,
    duration: 185,
    state: 'paused',
    isFinal: true
  }));
  assert.equal(u2.searchParams.get('st'), '5.000');
  assert.equal(u2.searchParams.get('et'), '12.345');
  assert.equal(u2.searchParams.get('state'), 'paused');
  assert.equal(u2.searchParams.get('final'), '1');
});

test('createYtmHistoryTracker sends POST playback start, advancing watchtime, and single final pause ping', async () => {
  const calls = [];
  let clock = 10000;
  const tracker = createYtmHistoryTracker({
    fetchFn: async (url, init) => {
      calls.push({ url, init });
      return { ok: true, status: 204 };
    },
    now: () => clock,
    log: () => {}
  });

  await tracker.startTrack({ videoId: 'abc123', info: SAMPLE_INFO, currentTime: 0, duration: 185, volume: 0.8 });
  assert.equal(calls.length, 1);
  assert.match(calls[0].url, /\/api\/stats\/playback\?/);
  assert.equal(calls[0].init.method, 'POST');
  assert.equal(calls[0].init.headers.Origin, 'https://music.youtube.com');
  assert.equal(calls[0].init.headers['X-YouTube-Client-Name'], '67');
  assert.equal(calls[0].init.headers['X-YouTube-Client-Version'], '1.20260101.01.00');
  assert.equal(calls[0].init.headers['X-Goog-AuthUser'], '0');
  assert.equal(calls[0].init.headers['X-Goog-Visitor-Id'], 'CgtestVisitor');

  clock += 6000;
  await tracker.sendWatchtime({ currentTime: 6.0, state: 'playing', isFinal: false });
  assert.equal(calls.length, 2);
  assert.equal(calls[1].init.method, 'POST');
  const w1 = new URL(calls[1].url);
  assert.equal(w1.searchParams.get('st'), '0.000');
  assert.equal(w1.searchParams.get('et'), '6.000');
  assert.equal(w1.searchParams.get('rt'), '6.000');
  assert.equal(w1.searchParams.has('final'), false);

  clock += 4000;
  await tracker.sendWatchtime({ currentTime: 10.0, state: 'paused', isFinal: true });
  assert.equal(calls.length, 3);
  assert.equal(calls[2].init.method, 'POST');
  const w2 = new URL(calls[2].url);
  assert.equal(w2.searchParams.get('st'), '6.000');
  assert.equal(w2.searchParams.get('et'), '10.000');
  assert.equal(w2.searchParams.get('final'), '1');

  // Duplicate final ping should be skipped
  await tracker.sendWatchtime({ currentTime: 10.0, state: 'paused', isFinal: true });
  assert.equal(calls.length, 3);
});
