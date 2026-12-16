import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createDiskCache } = require('../src/main/disk-cache.js');

test('createDiskCache writes atomically, reads fresh/stale, and recovers from corrupt JSON', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lunar-disk-cache-'));
  try {
    const dc = createDiskCache(() => dir, { maxEntries: 10 });
    assert.equal(dc.get('missing', 1000), null);

    assert.equal(dc.set('home/feed', { sections: [1, 2] }), true);
    const hit = dc.get('home/feed', 60_000);
    assert.ok(hit);
    assert.equal(hit.fresh, true);
    assert.deepEqual(hit.value, { sections: [1, 2] });

    const expired = dc.get('home/feed', -1);
    assert.ok(expired);
    assert.equal(expired.fresh, false);

    const stale = dc.getStale('home/feed');
    assert.deepEqual(stale.value, { sections: [1, 2] });

    dc.delete('home/feed');
    assert.equal(dc.get('home/feed', 60_000), null);

    fs.writeFileSync(path.join(dir, 'bad.json'), '{broken');
    assert.equal(dc.get('bad', 60_000), null);
    assert.equal(dc.getStale('bad'), null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('createDiskCache prunes oldest entries when exceeding maxEntries', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lunar-disk-prune-'));
  try {
    const dc = createDiskCache(() => dir, { maxEntries: 3 });
    for (let i = 1; i <= 5; i++) {
      dc.set(`item-${i}`, { i });
      const file = path.join(dir, `item-${i}.json`);
      const t = new Date(1_700_000_000_000 + i * 1000);
      fs.utimesSync(file, t, t);
    }
    dc.prune();
    assert.equal(dc.getStale('item-1'), null);
    assert.equal(dc.getStale('item-2'), null);
    assert.ok(dc.getStale('item-3'));
    assert.ok(dc.getStale('item-4'));
    assert.ok(dc.getStale('item-5'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
