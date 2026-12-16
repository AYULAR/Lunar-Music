import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { apiVolumeTo01, apiCorsHeaders } = require('../src/main/api-server.js');
const { discordFrame, discordStr, buildDiscordActivity } = require('../src/main/discord.js');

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

test('buildDiscordActivity computes Unix second timestamps only when playing', () => {
  const playing = buildDiscordActivity(
    { videoId: 'abc12345678', title: 'Song', artist: 'A', paused: false, currentTime: 10, duration: 100 },
    1_700_000_000_000
  );
  assert.deepEqual(playing.timestamps, { start: 1699999990, end: 1700000090 });

  const paused = buildDiscordActivity(
    { videoId: 'abc12345678', title: 'Song', artist: 'A', paused: true, currentTime: 10, duration: 100 },
    1_700_000_000_000
  );
  assert.equal(paused.timestamps, undefined);
});
