/**
 * Bounded in-memory TTL cache with in-flight promise deduplication.
 */
function createTtlCache({ maxEntries = 200 } = {}) {
  const map = new Map();

  function prune(now = Date.now()) {
    for (const [k, v] of map) {
      if (!v.promise && v.ttl && now - v.at >= v.ttl) map.delete(k);
    }
    while (map.size > maxEntries) {
      const oldest = map.keys().next().value;
      if (oldest === undefined) break;
      map.delete(oldest);
    }
  }

  async function cached(key, ttlMs, factory) {
    const now = Date.now();
    const hit = map.get(key);
    if (hit && now - hit.at < ttlMs) {
      if (hit.promise) return hit.promise;
      if (hit.value !== undefined) return hit.value;
    }
    prune(now);
    const promise = (async () => factory())();
    map.set(key, { at: now, ttl: ttlMs, promise });
    try {
      const value = await promise;
      map.set(key, { at: Date.now(), ttl: ttlMs, value });
      prune();
      return value;
    } catch (err) {
      map.delete(key);
      throw err;
    }
  }

  function setValue(key, ttlMs, value) {
    prune();
    map.set(key, { at: Date.now(), ttl: ttlMs, value });
    prune();
  }

  return {
    map,
    prune,
    cached,
    setValue,
    delete: (key) => map.delete(key),
    keys: () => map.keys()
  };
}

module.exports = { createTtlCache };
