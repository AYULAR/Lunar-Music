const { spawn } = require('node:child_process');

const VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;

/**
 * Resolve direct YouTube Music audio stream URLs via youtubei.js (`IOS` client)
 * with in-memory TTL caching, concurrency deduplication, prefetching, and `yt-dlp` fallback.
 */
function createStreamResolver({ getInnertube, ytDlpPath, ttlMs = 20 * 60 * 1000 }) {
  const cache = new Map();
  const inFlight = new Map();

  function resolveViaYtDlp(videoId) {
    return new Promise((resolve, reject) => {
      const bin = ytDlpPath();
      const url = `https://music.youtube.com/watch?v=${videoId}`;
      const args = ['-f', 'bestaudio', '-g', '--no-playlist', '--no-warnings', url];
      let out = '';
      let errOut = '';
      let settled = false;
      let proc;
      try {
        proc = spawn(bin, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
      } catch (err) {
        reject(err);
        return;
      }
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        try { proc.kill(); } catch { /* ignore */ }
        reject(new Error('yt-dlp resolve timeout'));
      }, 15000);
      proc.stdout.on('data', (d) => { out += d.toString(); });
      proc.stderr.on('data', (d) => { errOut += d.toString(); });
      proc.on('error', (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(err);
      });
      proc.on('exit', (code) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        const line = out.split(/\r?\n/).map((s) => s.trim()).find((s) => /^https?:\/\//.test(s));
        if (code === 0 && line) {
          resolve({
            url: line,
            loudnessDb: null,
            duration: 0,
            title: '',
            artist: '',
            mime: '',
            source: 'yt-dlp'
          });
        } else {
          reject(new Error(errOut.trim() || `yt-dlp exited with code ${code}`));
        }
      });
    });
  }

  async function resolveViaInnertube(videoId) {
    const yt = await getInnertube();
    const info = await yt.getBasicInfo(videoId, { client: 'IOS' });
    const fmt = info && typeof info.chooseFormat === 'function'
      ? info.chooseFormat({ type: 'audio', quality: 'best' })
      : null;
    if (!fmt) throw new Error('No audio format found');
    const url = fmt.url || (typeof fmt.decipher === 'function' ? await fmt.decipher(yt.session && yt.session.player) : '');
    if (!url) throw new Error('No stream URL available');
    const rawLoudness = fmt.loudness_db != null
      ? fmt.loudness_db
      : info.player_config && info.player_config.audio_config && info.player_config.audio_config.loudness_db;
    const loudnessDb = Number.isFinite(Number(rawLoudness)) ? Number(rawLoudness) : null;
    return {
      url,
      loudnessDb,
      duration: Number(info.basic_info && info.basic_info.duration) || 0,
      title: String((info.basic_info && info.basic_info.title) || ''),
      artist: String((info.basic_info && info.basic_info.author) || ''),
      mime: String(fmt.mime_type || ''),
      source: 'ios'
    };
  }

  async function resolve(videoId, { skipCache = false, forceYtDlp = false } = {}) {
    const id = String(videoId || '');
    if (!VIDEO_ID_RE.test(id)) throw new Error('Invalid videoId');
    if (!skipCache && !forceYtDlp) {
      const hit = cache.get(id);
      if (hit && Date.now() - hit.at < ttlMs) return hit.value;
    }
    const flightKey = forceYtDlp ? `ytdlp:${id}` : id;
    if (inFlight.has(flightKey)) return inFlight.get(flightKey);

    const p = (async () => {
      let result;
      if (forceYtDlp) {
        result = await resolveViaYtDlp(id);
      } else {
        try {
          result = await resolveViaInnertube(id);
        } catch (primaryErr) {
          result = await resolveViaYtDlp(id).catch(() => { throw primaryErr; });
        }
      }
      cache.set(id, { at: Date.now(), value: result });
      if (cache.size > 80) {
        const oldest = cache.keys().next().value;
        cache.delete(oldest);
      }
      return result;
    })().finally(() => {
      inFlight.delete(flightKey);
    });
    inFlight.set(flightKey, p);
    return p;
  }

  function prefetch(videoId) {
    const id = String(videoId || '');
    if (!VIDEO_ID_RE.test(id)) return;
    resolve(id).catch(() => {});
  }

  function invalidate(videoId) {
    cache.delete(String(videoId || ''));
  }

  return { resolve, prefetch, invalidate };
}

module.exports = { createStreamResolver };
