import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createTtlCache } = require('../src/main/cache.js');
const { parseLrc } = require('../src/main/lyrics.js');

test('createTtlCache caches values, deduplicates concurrent calls, evicts oldest, and clears errors', async () => {
  const c = createTtlCache({ maxEntries: 2 });
  let calls = 0;
  const [a, b] = await Promise.all([
    c.cached('k1', 5000, async () => {
      calls++;
      await new Promise((r) => setTimeout(r, 15));
      return 'v1';
    }),
    c.cached('k1', 5000, async () => {
      calls++;
      return 'v1-dup';
    })
  ]);
  assert.equal(a, 'v1');
  assert.equal(b, 'v1');
  assert.equal(calls, 1);

  await c.cached('k2', 5000, async () => 'v2');
  await c.cached('k3', 5000, async () => 'v3');
  assert.equal(c.map.has('k1'), false);
  assert.equal(c.map.has('k2'), true);
  assert.equal(c.map.has('k3'), true);

  let failCount = 0;
  await assert.rejects(
    () => c.cached('errKey', 5000, async () => { failCount++; throw new Error('boom'); }),
    /boom/
  );
  assert.equal(c.map.has('errKey'), false);
  const recovered = await c.cached('errKey', 5000, async () => { failCount++; return 'ok'; });
  assert.equal(recovered, 'ok');
  assert.equal(failCount, 2);
});

test('parseLrc parses single and multi-timestamp lines and sorts chronologically', () => {
  const parsed = parseLrc([
    '[00:10.50]Second',
    '[00:02.00][01:05.250]Repeated Chorus',
    'Plain line without timestamp',
    '[00:05.5]First fractional'
  ].join('\n'));

  assert.deepEqual(parsed, [
    { t: 2, text: 'Repeated Chorus' },
    { t: 5.5, text: 'First fractional' },
    { t: 10.5, text: 'Second' },
    { t: 65.25, text: 'Repeated Chorus' }
  ]);
});
