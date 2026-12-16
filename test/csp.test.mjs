import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { patchMusicCspHeaders } = require('../src/main/csp.js');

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
