/**
 * Parse LRC-formatted synced lyrics into chronologically sorted `{ t, text }` entries.
 */
function parseLrc(lrc) {
  const out = [];
  const re = /\[(\d+):(\d{2})(?:\.(\d{1,3}))?\]/g;
  for (const rawLine of String(lrc || '').split('\n')) {
    const times = [];
    let m;
    re.lastIndex = 0;
    while ((m = re.exec(rawLine)) !== null) {
      const frac = m[3] ? Number(m[3].padEnd(3, '0')) / 1000 : 0;
      times.push((Number(m[1]) * 60) + Number(m[2]) + frac);
    }
    const text = rawLine.replace(re, '').trim();
    for (const t of times) out.push({ t, text });
  }
  out.sort((a, b) => a.t - b.t);
  return out;
}

module.exports = { parseLrc };
