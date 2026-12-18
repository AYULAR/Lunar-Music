import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  apiVolumeTo01,
  apiCorsHeaders,
  isAllowedHostHeader,
  isAuthorizedApiRequest,
  createApiServer
} = require('../src/main/api-server.js');
const { discordFrame, discordStr, statusDisplayType, buildDiscordActivity, shouldPushDiscordActivity } = require('../src/main/discord.js');

test('apiVolumeTo01 treats 1..100 as percentages and (0,1) as fractions', () => {
  assert.equal(apiVolumeTo01(0), 0);
  assert.equal(apiVolumeTo01(1), 0.01);
  assert.equal(apiVolumeTo01(50), 0.5);
  assert.equal(apiVolumeTo01(100), 1);
  assert.equal(apiVolumeTo01(150), 1);
  assert.equal(apiVolumeTo01(0.42), 0.42);
  assert.equal(apiVolumeTo01(NaN), 0);
});

test('apiCorsHeaders allows only loopback origins', () => {
  assert.deepEqual(
    apiCorsHeaders({ headers: { origin: 'http://127.0.0.1:5173' } }),
    { 'Access-Control-Allow-Origin': 'http://127.0.0.1:5173', Vary: 'Origin' }
  );
  assert.deepEqual(
    apiCorsHeaders({ headers: { origin: 'http://localhost:3000' } }),
    { 'Access-Control-Allow-Origin': 'http://localhost:3000', Vary: 'Origin' }
  );
  assert.deepEqual(apiCorsHeaders({ headers: { origin: 'https://evil.example' } }), {});
  assert.deepEqual(apiCorsHeaders({ headers: {} }), {});
});

test('discordFrame encodes op, payload byte length, and JSON body', () => {
  const frame = discordFrame(1, { ok: true });
  assert.equal(frame.readInt32LE(0), 1);
  const len = frame.readInt32LE(4);
  assert.equal(frame.subarray(8, 8 + len).toString('utf8'), '{"ok":true}');
});

test('discordStr pads 1-char values and truncates at 128 chars', () => {
  assert.equal(discordStr('A'), 'A ');
  assert.equal(discordStr('AB'), 'AB');
  assert.equal(discordStr('x'.repeat(200)).length, 128);
});

test('statusDisplayType maps app/artist/track modes', () => {
  assert.equal(statusDisplayType('app'), 0);
  assert.equal(statusDisplayType('artist'), 1);
  assert.equal(statusDisplayType('track'), 2);
  assert.equal(statusDisplayType(undefined), 0);
});

test('buildDiscordActivity uses Listening type, track links, pause handling, and options', () => {
  const track = {
    videoId: 'abc12345678',
    title: 'Song',
    artist: 'Artist',
    album: 'Album',
    artwork: 'https://example.com/art.jpg',
    paused: false,
    currentTime: 10,
    duration: 100
  };
  const playing = buildDiscordActivity(track, 1_700_000_000_000, { statusDisplay: 'track', showButtons: true });
  assert.equal(playing.type, 2);
  assert.equal(playing.status_display_type, 2);
  assert.equal(playing.details_url, 'https://music.youtube.com/watch?v=abc12345678');
  assert.deepEqual(playing.buttons, [
    { label: 'Listen on YouTube Music', url: 'https://music.youtube.com/watch?v=abc12345678' },
    { label: 'Lunar Music', url: 'https://github.com/AYULAR/Lunar-Music' }
  ]);
  assert.equal(playing.assets.large_text, 'Album');
  assert.equal(playing.assets.large_url, 'https://music.youtube.com/watch?v=abc12345678');
  assert.deepEqual(playing.timestamps, { start: 1699999990, end: 1700000090 });

  const noButtons = buildDiscordActivity(track, 1_700_000_000_000, { statusDisplay: 'artist', showButtons: false });
  assert.equal(noButtons.status_display_type, 1);
  assert.equal(noButtons.buttons, undefined);

  const pausedVisible = buildDiscordActivity({ ...track, paused: true }, 1_700_000_000_000, { hideWhenPaused: false });
  assert.equal(pausedVisible.timestamps, undefined);
  assert.equal(pausedVisible.assets.large_text, 'Album (Paused)');

  const noAlbum = buildDiscordActivity({ ...track, album: '' }, 1_700_000_000_000);
  assert.equal(noAlbum.assets.large_text, undefined);
  const sameAlbum = buildDiscordActivity({ ...track, album: 'Song' }, 1_700_000_000_000);
  assert.equal(sameAlbum.assets.large_text, undefined);
  const noAlbumPaused = buildDiscordActivity({ ...track, album: '', paused: true }, 1_700_000_000_000);
  assert.equal(noAlbumPaused.assets.large_text, 'Paused');

  const pausedHidden = buildDiscordActivity({ ...track, paused: true }, 1_700_000_000_000, { hideWhenPaused: true });
  assert.equal(pausedHidden, null);
});

test('shouldPushDiscordActivity detects key changes and >= 3s seek drift while ignoring <= 2s jitter', () => {
  assert.equal(shouldPushDiscordActivity('a|false', 'b|false', 100, 100), true);
  assert.equal(shouldPushDiscordActivity('a|false', 'a|false', 100, 101), false);
  assert.equal(shouldPushDiscordActivity('a|false', 'a|false', 100, 102), false);
  assert.equal(shouldPushDiscordActivity('a|false', 'a|false', 100, 103), true);
  assert.equal(shouldPushDiscordActivity('a|false', 'a|false', 100, 97), true);
  assert.equal(shouldPushDiscordActivity('a|true', 'a|true', null, null), false);
});

test('isAllowedHostHeader rejects missing, spoofed, and wrong-port Host headers', () => {
  assert.equal(isAllowedHostHeader('127.0.0.1:26538', 26538), true);
  assert.equal(isAllowedHostHeader('localhost:26538', 26538), true);
  assert.equal(isAllowedHostHeader('LOCALHOST:26538', 26538), true);
  assert.equal(isAllowedHostHeader('[::1]:26538', 26538), true);

  assert.equal(isAllowedHostHeader('evil.com:26538', 26538), false);
  assert.equal(isAllowedHostHeader('127.0.0.1.evil.com:26538', 26538), false);
  assert.equal(isAllowedHostHeader('127.0.0.1:9999', 26538), false);
  assert.equal(isAllowedHostHeader('', 26538), false);
  assert.equal(isAllowedHostHeader('   ', 26538), false);
  assert.equal(isAllowedHostHeader(undefined, 26538), false);
});

test('isAuthorizedApiRequest allows unset tokens and enforces Bearer token when configured', () => {
  assert.equal(isAuthorizedApiRequest({ headers: {} }, ''), true);
  assert.equal(isAuthorizedApiRequest({ headers: {} }, '   '), true);

  assert.equal(isAuthorizedApiRequest({ headers: {} }, 'secret-123'), false);
  assert.equal(isAuthorizedApiRequest({ headers: { authorization: 'Basic c2VjcmV0' } }, 'secret-123'), false);
  assert.equal(isAuthorizedApiRequest({ headers: { authorization: 'Bearer wrong' } }, 'secret-123'), false);
  assert.equal(isAuthorizedApiRequest({ headers: { authorization: 'Bearer secret-123' } }, 'secret-123'), true);
  assert.equal(isAuthorizedApiRequest({ headers: { authorization: 'bearer   secret-123' } }, 'secret-123'), true);
});

function rawLoopbackRequest(port, { method = 'GET', path = '/', headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path, headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') });
      });
    });
    req.on('error', reject);
    req.end();
  });
}

test('createApiServer enforces Host validation and optional Bearer auth on loopback', async () => {
  let apiToken = '';
  const srv = createApiServer({
    loadSettings: () => ({ apiToken }),
    getLastState: () => null,
    getWin: () => null,
    queue: { getList: () => [], getIndex: () => -1 }
  });
  srv.start(0);
  try {
    let port = 0;
    for (let i = 0; i < 50 && !port; i++) {
      port = srv.getBoundPort();
      if (!port) await new Promise((r) => setTimeout(r, 10));
    }
    assert.ok(port > 0, 'API server should bind to an ephemeral loopback port');

    const okNoToken = await rawLoopbackRequest(port, { path: '/', headers: { Host: `127.0.0.1:${port}` } });
    assert.equal(okNoToken.status, 200);

    const badHost = await rawLoopbackRequest(port, { path: '/', headers: { Host: `evil.example:${port}` } });
    assert.equal(badHost.status, 403);

    apiToken = 'lunar-test-token';
    const missingAuth = await rawLoopbackRequest(port, { path: '/', headers: { Host: `localhost:${port}` } });
    assert.equal(missingAuth.status, 401);
    assert.equal(missingAuth.headers['www-authenticate'], 'Bearer');

    const wrongAuth = await rawLoopbackRequest(port, {
      path: '/api/v1/state',
      headers: { Host: `127.0.0.1:${port}`, Authorization: 'Bearer nope' }
    });
    assert.equal(wrongAuth.status, 401);

    const validAuth = await rawLoopbackRequest(port, {
      path: '/api/v1/state',
      headers: { Host: `127.0.0.1:${port}`, Authorization: 'Bearer lunar-test-token' }
    });
    assert.equal(validAuth.status, 200);

    const preflight = await rawLoopbackRequest(port, {
      method: 'OPTIONS',
      path: '/api/v1/state',
      headers: { Host: `127.0.0.1:${port}`, Origin: 'http://127.0.0.1:5173' }
    });
    assert.equal(preflight.status, 204);
    assert.match(String(preflight.headers['access-control-allow-headers'] || ''), /Authorization/i);
  } finally {
    await new Promise((resolve) => srv.stop(resolve));
  }
});
