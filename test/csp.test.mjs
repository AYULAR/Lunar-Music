import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { patchMusicCspHeaders, shouldBlockGuestResource, shouldBypassAdblockForStats } = require('../src/main/csp.js');

test('shouldBlockGuestResource blocks images and fonts only while headless and preserves auth/captcha', () => {
  assert.equal(
    shouldBlockGuestResource({ resourceType: 'image', url: 'https://lh3.googleusercontent.com/art=w544' }, true),
    true
  );
  assert.equal(
    shouldBlockGuestResource({ resourceType: 'font', url: 'https://fonts.gstatic.com/s/roboto/v30.woff2' }, true),
    true
  );
  assert.equal(
    shouldBlockGuestResource({ resourceType: 'image', url: 'https://lh3.googleusercontent.com/art=w544' }, false),
    false
  );
  assert.equal(
    shouldBlockGuestResource({ resourceType: 'media', url: 'https://rr1---sn.googlevideo.com/videoplayback' }, true),
    false
  );
  assert.equal(
    shouldBlockGuestResource({ resourceType: 'script', url: 'https://music.youtube.com/s/player/base.js' }, true),
    false
  );
  assert.equal(
    shouldBlockGuestResource({ resourceType: 'image', url: 'https://accounts.google.com/SignIn/avatar.png' }, true),
    false
  );
  assert.equal(
    shouldBlockGuestResource({ resourceType: 'image', url: 'https://www.gstatic.com/recaptcha/api2/logo.png' }, true),
    false
  );
});

test('patchMusicCspHeaders adds blob: and wasm-unsafe-eval on music.youtube.com mainFrame', () => {
  const res = patchMusicCspHeaders(
    { resourceType: 'mainFrame', url: 'https://music.youtube.com/watch?v=abc' },
    { 'Content-Security-Policy': ["script-src 'self' https://example.com; object-src 'none'"] }
  );
  assert.ok(res);
  const csp = res['Content-Security-Policy'][0];
  assert.match(csp, /\bblob:/);
  assert.match(csp, /'wasm-unsafe-eval'/);
  assert.match(csp, /object-src 'none'/);
});

test('patchMusicCspHeaders does not duplicate wasm-unsafe-eval when unsafe-eval is present', () => {
  const res = patchMusicCspHeaders(
    { resourceType: 'mainFrame', url: 'https://music.youtube.com/' },
    { 'content-security-policy': ["script-src 'self' 'unsafe-eval'"] }
  );
  const csp = res['content-security-policy'][0];
  assert.match(csp, /\bblob:/);
  assert.equal(csp.includes("'wasm-unsafe-eval'"), false);
});

test('patchMusicCspHeaders ignores non-mainFrame and non-music hosts', () => {
  const headers = { 'content-security-policy': ["script-src 'self'"] };
  assert.equal(
    patchMusicCspHeaders({ resourceType: 'script', url: 'https://music.youtube.com/app.js' }, headers),
    null
  );
  assert.equal(
    patchMusicCspHeaders({ resourceType: 'mainFrame', url: 'https://www.youtube.com/watch?v=abc' }, headers),
    null
  );
});

test('shouldBypassAdblockForStats allows YTM stats URLs only when allowYtmStats is true', () => {
  assert.equal(
    shouldBypassAdblockForStats('https://music.youtube.com/api/stats/playback?cpn=abc', true),
    true
  );
  assert.equal(
    shouldBypassAdblockForStats('https://s.youtube.com/api/stats/watchtime?cpn=abc', true),
    true
  );
  assert.equal(
    shouldBypassAdblockForStats('https://music.youtube.com/api/stats/playback?cpn=abc', false),
    false
  );
  assert.equal(
    shouldBypassAdblockForStats('https://music.youtube.com/youtubei/v1/log_event', true),
    false
  );
});
