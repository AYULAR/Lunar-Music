const fs = require('node:fs');
const path = require('node:path');

/**
 * Persistent JSON disk cache with atomic writes, TTL freshness checks,
 * stale offline fallback, and bounded entry count.
 */
function createDiskCache(getCacheDir, { maxEntries = 200 } = {}) {
  function fileFor(key) {
    const safe = String(key || '').replace(/[^A-Za-z0-9._-]/g, '_');
    return path.join(getCacheDir(), `${safe}.json`);
  }

  function readRaw(file) {
    try {
      const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (!raw || typeof raw !== 'object' || !Number.isFinite(raw.savedAt) || raw.value === undefined) {
        return null;
      }
      return raw;
    } catch {
      return null;
    }
  }

  function get(key, maxAgeMs) {
    const raw = readRaw(fileFor(key));
    if (!raw) return null;
    const fresh = Number.isFinite(maxAgeMs) ? (Date.now() - raw.savedAt) < maxAgeMs : true;
    return { value: raw.value, savedAt: raw.savedAt, fresh };
  }

  function getStale(key) {
    const raw = readRaw(fileFor(key));
    if (!raw) return null;
    return { value: raw.value, savedAt: raw.savedAt };
  }

  function prune() {
    try {
      const dir = getCacheDir();
      if (!fs.existsSync(dir)) return;
      const files = fs.readdirSync(dir)
        .filter((f) => f.endsWith('.json'))
        .map((f) => {
          const full = path.join(dir, f);
          try {
            return { full, mtimeMs: fs.statSync(full).mtimeMs };
          } catch {
            return null;
          }
        })
        .filter(Boolean);
      if (files.length <= maxEntries) return;
      files.sort((a, b) => a.mtimeMs - b.mtimeMs);
      const removeCount = files.length - maxEntries;
      for (let i = 0; i < removeCount; i++) {
        try { fs.unlinkSync(files[i].full); } catch { /* ignore */ }
      }
    } catch { /* ignore */ }
  }

  function set(key, value) {
    try {
      const dir = getCacheDir();
      fs.mkdirSync(dir, { recursive: true });
      const file = fileFor(key);
      const tmp = `${file}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify({ savedAt: Date.now(), value }));
      fs.renameSync(tmp, file);
      prune();
      return true;
    } catch {
      return false;
    }
  }

  function del(key) {
    try {
      fs.unlinkSync(fileFor(key));
      return true;
    } catch {
      return false;
    }
  }

  return { get, getStale, set, delete: del, prune };
}

module.exports = { createDiskCache };
