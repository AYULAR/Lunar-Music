const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

/**
 * Parse a raw 16-bit LE mono `cava` frame into normalized visualizer levels.
 */
function parseCavaFrame(buf, barCount = 48) {
  if (!Buffer.isBuffer(buf) || buf.length < barCount * 2) return null;
  const bands = new Array(barCount);
  for (let i = 0; i < barCount; i++) {
    const raw = buf.readUInt16LE(i * 2);
    bands[i] = Math.round(Math.min(1, raw / 65535) * 10000) / 10000;
  }
  return { bands, bass: bands[0] || 0 };
}

/**
 * Manage a background `cava` process streaming PipeWire raw FFT bands for mpv playback.
 */
function createMpvVisualizer({ getUserDataDir, onLevels, barCount = 48, fps = 30 }) {
  const frameBytes = barCount * 2;
  let proc = null;
  let buf = Buffer.alloc(0);

  function confPath() {
    return path.join(getUserDataDir(), 'cava-lunar.conf');
  }

  function writeConfig(file) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const conf = [
      '[general]',
      `framerate = ${fps}`,
      `bars = ${barCount}`,
      'autosens = 1',
      'sensitivity = 100',
      '',
      '[input]',
      'method = pipewire',
      'source = auto',
      '',
      '[output]',
      'method = raw',
      'raw_target = /dev/stdout',
      'data_format = binary',
      'bit_format = 16bit',
      'channels = mono',
      '',
      '[smoothing]',
      'noise_reduction = 35',
      ''
    ].join('\n');
    fs.writeFileSync(file, conf, 'utf8');
  }

  function stop() {
    if (proc) {
      const target = proc;
      proc = null;
      try { target.kill('SIGTERM'); } catch { /* ignore */ }
    }
    buf = Buffer.alloc(0);
  }

  function start() {
    if (proc) return true;
    try {
      const file = confPath();
      writeConfig(file);
      const bin = process.env.CAVA_PATH || 'cava';
      const child = spawn(bin, ['-p', file], {
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'ignore']
      });
      proc = child;
      buf = Buffer.alloc(0);

      child.stdout.on('data', (chunk) => {
        if (proc !== child) return;
        buf = buf.length ? Buffer.concat([buf, chunk]) : chunk;
        let latest = null;
        while (buf.length >= frameBytes) {
          latest = parseCavaFrame(buf.subarray(0, frameBytes), barCount);
          buf = buf.subarray(frameBytes);
        }
        if (latest && typeof onLevels === 'function') {
          onLevels(latest);
        }
      });

      child.on('error', () => {
        if (proc === child) stop();
      });
      child.on('exit', () => {
        if (proc === child) {
          proc = null;
          buf = Buffer.alloc(0);
        }
      });
      return true;
    } catch {
      stop();
      return false;
    }
  }

  function sync(want) {
    if (want) return start();
    stop();
    return false;
  }

  function isRunning() {
    return !!proc;
  }

  return { start, stop, sync, isRunning };
}

module.exports = { parseCavaFrame, createMpvVisualizer };
