import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createStreamResolver } = require('../src/main/stream-resolver.js');

test('createStreamResolver caches IOS URLs, deduplicates concurrent calls, and invalidates cleanly', async () => {
  let calls = 0;
  const resolver = createStreamResolver({
    getInnertube: async () => ({
      session: { player: null },
      async getBasicInfo(id, opts) {
        assert.equal(opts.client, 'IOS');
        calls++;
        await new Promise((r) => setTimeout(r, 10));
        return {
          basic_info: { duration: 240, title: `Song ${id}`, author: 'Artist' },
          player_config: { audio_config: { loudness_db: -3.5 } },
          chooseFormat: () => ({
            url: `https://example.googlevideo.com/audio?id=${id}&n=${calls}`,
            mime_type: 'audio/mp4',
            loudness_db: -3.5
          })
        };
      }
    }),
    ytDlpPath: () => 'nonexistent-yt-dlp-bin'
  });

  const [a, b] = await Promise.all([resolver.resolve('by4SYYWlhEs'), resolver.resolve('by4SYYWlhEs')]);
  assert.equal(calls, 1, 'concurrent calls must share one resolution');
  assert.equal(a.url, b.url);
  assert.equal(a.loudnessDb, -3.5);
  assert.equal(a.source, 'ios');

  const cached = await resolver.resolve('by4SYYWlhEs');
  assert.equal(calls, 1, 'cached entry should skip Innertube');
  assert.equal(cached.url, a.url);

  resolver.invalidate('by4SYYWlhEs');
  const refreshed = await resolver.resolve('by4SYYWlhEs');
  assert.equal(calls, 2, 'invalidate must clear cache');
  assert.notEqual(refreshed.url, a.url);
});

test('createStreamResolver validates videoId and surfaces clean error when all resolvers fail', async () => {
  const resolver = createStreamResolver({
    getInnertube: async () => ({
      async getBasicInfo() { throw new Error('upstream 403'); }
    }),
    ytDlpPath: () => '/nonexistent-yt-dlp-binary'
  });

  await assert.rejects(() => resolver.resolve('bad-id'), /Invalid videoId/);
  await assert.rejects(() => resolver.resolve('by4SYYWlhEs'), /upstream 403/);
});
