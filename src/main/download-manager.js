const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

/**
 * Create a `yt-dlp` MP3 download manager with concurrency guard,
 * progress reporting, and clean child-process teardown.
 */
function createDownloadManager({
  app,
  loadSettings,
  ytDlpPath,
  sendProgress,
  spawnImpl = spawn
}) {
  let downloading = false;
  let activeDownloadProc = null;

  async function downloadById(id) {
    if (downloading) return { ok: false, error: 'download already in progress' };
    if (!id || !/^[A-Za-z0-9_-]{11}$/.test(id)) {
      return { ok: false, error: 'invalid track id' };
    }
    downloading = true;
    const outDir = loadSettings().downloadDir || path.join(app.getPath('music'), 'LunarMusic');
    try { fs.mkdirSync(outDir, { recursive: true }); } catch { /* ignore */ }
    const template = path.join(outDir, '%(artist)s - %(title)s.%(ext)s');
    const url = `https://music.youtube.com/watch?v=${id}`;
    const args = [
      '-x', '--audio-format', 'mp3', '--audio-quality', '0',
      '--embed-metadata', '--embed-thumbnail', '--restrict-filenames',
      '-o', template, url
    ];
    const ytDlpBin = ytDlpPath();
    const ffmpegExe = path.join(path.dirname(ytDlpBin), process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg');
    if (fs.existsSync(ffmpegExe)) args.unshift('--ffmpeg-location', path.dirname(ffmpegExe));
    try {
      await new Promise((resolve, reject) => {
        const proc = spawnImpl(ytDlpBin, args, { windowsHide: true });
        activeDownloadProc = proc;
        let tail = '';
        const onData = (buf) => {
          const text = buf.toString();
          tail = (tail + text).slice(-4000);
          const m = text.match(/(\d+(?:\.\d+)?)%/);
          if (m && typeof sendProgress === 'function') sendProgress(Number(m[1]));
        };
        proc.stdout.on('data', onData);
        proc.stderr.on('data', onData);
        proc.on('error', (err) => { activeDownloadProc = null; reject(err); });
        proc.on('close', (code) => {
          activeDownloadProc = null;
          code === 0 ? resolve() : reject(new Error(tail.trim().split('\n').pop() || `yt-dlp exited ${code}`));
        });
      });
      if (typeof sendProgress === 'function') sendProgress(100);
      return { ok: true, dir: outDir };
    } catch (err) {
      return { ok: false, error: err.message };
    } finally {
      downloading = false;
    }
  }

  function kill() {
    if (activeDownloadProc) {
      try { activeDownloadProc.kill(); } catch { /* ignore */ }
      activeDownloadProc = null;
    }
  }

  return { downloadById, kill };
}

module.exports = { createDownloadManager };
