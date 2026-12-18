#!/usr/bin/env node
import { spawn, execSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TRACK_ID = 'by4SYYWlhEs';
const CDP_PORT = 9229;
const CONFIG_PATH = path.join(os.homedir(), '.config', 'lunar-music', 'settings.json');

let clkTck = 100;
try {
  const v = Number(execSync('getconf CLK_TCK', { encoding: 'utf8' }).trim());
  if (Number.isFinite(v) && v > 0) clkTck = v;
} catch { /* default 100 */ }

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function readProcSnapshot() {
  const entries = fs.readdirSync('/proc');
  const procs = new Map();
  for (const name of entries) {
    if (!/^\d+$/.test(name)) continue;
    const pid = Number(name);
    try {
      const stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
      const rparen = stat.lastIndexOf(')');
      if (rparen < 0) continue;
      const fields = stat.slice(rparen + 2).trim().split(/\s+/);
      const ppid = Number(fields[1]) || 0;
      const utime = Number(fields[11]) || 0;
      const stime = Number(fields[12]) || 0;
      let rssKb = 0;
      const status = fs.readFileSync(`/proc/${pid}/status`, 'utf8');
      const m = status.match(/^VmRSS:\s+(\d+)\s+kB/m);
      if (m) rssKb = Number(m[1]) || 0;
      procs.set(pid, { pid, ppid, ticks: utime + stime, rssKb });
    } catch { /* process exited */ }
  }
  return procs;
}

function getTreePids(rootPid, procs) {
  const children = new Map();
  for (const p of procs.values()) {
    if (!children.has(p.ppid)) children.set(p.ppid, []);
    children.get(p.ppid).push(p.pid);
  }
  const result = new Set();
  const stack = [rootPid];
  while (stack.length) {
    const cur = stack.pop();
    if (!procs.has(cur) || result.has(cur)) continue;
    result.add(cur);
    for (const ch of (children.get(cur) || [])) stack.push(ch);
  }
  return result;
}

function measureTreeMemory(rootPid) {
  const procs = readProcSnapshot();
  const pids = getTreePids(rootPid, procs);
  let totalKb = 0;
  for (const pid of pids) totalKb += procs.get(pid).rssKb;
  return { rssMb: Math.round((totalKb / 1024) * 10) / 10, procCount: pids.size, procs, pids };
}

async function measureTreeCpuAndMem(rootPid, sampleMs = 10000) {
  const t0 = Date.now();
  const snap0 = measureTreeMemory(rootPid);
  await sleep(sampleMs);
  const t1 = Date.now();
  const snap1 = measureTreeMemory(rootPid);

  let deltaTicks = 0;
  for (const pid of snap1.pids) {
    const p0 = snap0.procs.get(pid);
    const p1 = snap1.procs.get(pid);
    if (p0 && p1) deltaTicks += Math.max(0, p1.ticks - p0.ticks);
  }
  const elapsedSec = Math.max(0.1, (t1 - t0) / 1000);
  const cpuPct = Math.round(((deltaTicks / clkTck) / elapsedSec) * 1000) / 10;
  return { cpuPct, rssMb: snap1.rssMb, procCount: snap1.procCount };
}

function applyTempHyprRules() {
  try {
    execSync(`hyprctl eval 'hl.window_rule({ match = { class = "^(lunar-music|pear-desktop|YouTube Music|youtube-music)$" }, workspace = "5" })'`, { stdio: 'ignore' });
  } catch { /* non-Hyprland environment */ }
}

function reloadHyprRules() {
  try {
    execSync('hyprctl reload', { stdio: 'ignore' });
  } catch { /* ignore */ }
}

async function fetchCdpTargets(port) {
  const res = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(1500) });
  return res.json();
}

async function waitForCdpTarget(port, predicate, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const list = await fetchCdpTargets(port);
      const hit = Array.isArray(list) ? list.find(predicate) : null;
      if (hit && hit.webSocketDebuggerUrl) return hit;
    } catch { /* retry */ }
    await sleep(150);
  }
  return null;
}

async function cdpEval(wsUrl, expression) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    const timer = setTimeout(() => {
      try { ws.close(); } catch {}
      reject(new Error('CDP eval timeout'));
    }, 10000);
    ws.addEventListener('open', () => {
      ws.send(JSON.stringify({
        id: 1,
        method: 'Runtime.evaluate',
        params: { expression, awaitPromise: true, returnByValue: true }
      }));
    });
    ws.addEventListener('message', (ev) => {
      try {
        const msg = JSON.parse(String(ev.data));
        if (msg.id === 1) {
          clearTimeout(timer);
          ws.close();
          if (msg.error) reject(new Error(msg.error.message || 'CDP error'));
          else resolve(msg.result && msg.result.result ? msg.result.result.value : undefined);
        }
      } catch (err) {
        clearTimeout(timer);
        ws.close();
        reject(err);
      }
    });
    ws.addEventListener('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

async function killTree(child) {
  if (!child || !child.pid) return;
  const procs = readProcSnapshot();
  const pids = [...getTreePids(child.pid, procs)];
  for (const pid of pids) {
    try { process.kill(pid, 'SIGTERM'); } catch {}
  }
  await sleep(1200);
  const procs2 = readProcSnapshot();
  const alive = [...getTreePids(child.pid, procs2)];
  for (const pid of alive) {
    try { process.kill(pid, 'SIGKILL'); } catch {}
  }
  await sleep(400);
}

async function runCase({ name, cmd, args, env = {}, targetMatch, startPlayback }) {
  applyTempHyprRules();
  const startedAt = Date.now();
  const child = spawn(cmd, args, {
    env: { ...process.env, ...env },
    stdio: 'ignore',
    detached: false
  });

  try {
    const target = await waitForCdpTarget(CDP_PORT, targetMatch, 25000);
    const startupSec = target ? Math.round(((Date.now() - startedAt) / 1000) * 100) / 100 : null;
    if (!target) {
      await sleep(8000);
    }

    await sleep(10000);
    const idle = measureTreeMemory(child.pid);

    let play = null;
    if (target && startPlayback) {
      await startPlayback(target.webSocketDebuggerUrl);
      await sleep(25000);
      play = await measureTreeCpuAndMem(child.pid, 10000);
    }

    return {
      name,
      startupSec,
      idleRamMb: idle.rssMb,
      idleProcs: idle.procCount,
      playRamMb: play ? play.rssMb : null,
      playCpuPct: play ? play.cpuPct : null,
      playProcs: play ? play.procCount : null
    };
  } finally {
    await killTree(child);
    reloadHyprRules();
  }
}

async function main() {
  const hasSettings = fs.existsSync(CONFIG_PATH);
  const origSettings = hasSettings ? fs.readFileSync(CONFIG_PATH, 'utf8') : null;
  const results = [];

  try {
    const setEngine = (engine) => {
      const base = origSettings ? JSON.parse(origSettings) : {};
      base.playbackEngine = engine;
      base.resumePlayback = false;
      fs.mkdirSync(path.dirname(CONFIG_PATH), { recursive: true });
      fs.writeFileSync(CONFIG_PATH, JSON.stringify(base));
    };

    const electronBin = path.resolve('node_modules', '.bin', 'electron');

    for (const [label, engine] of [
      ['Lunar Music (Direct Engine)', 'direct'],
      ['Lunar Music (Guest Engine)', 'guest']
    ]) {
      setEngine(engine);
      const res = await runCase({
        name: label,
        cmd: electronBin,
        args: ['.'],
        env: { AURA_REMOTE_DEBUGGING_PORT: String(CDP_PORT) },
        targetMatch: (t) => t.type === 'page' && String(t.url || '').includes('renderer/index.html'),
        startPlayback: async (wsUrl) => {
          await cdpEval(wsUrl, `window.lunar.playVideo('${TRACK_ID}', '', { kind: 'song', title: 'Benchmark Track' })`);
        }
      });
      results.push(res);
    }

    if (fs.existsSync('/usr/bin/pear-desktop')) {
      const res = await runCase({
        name: 'Pear Desktop (Official WebView)',
        cmd: '/usr/bin/pear-desktop',
        args: [`--remote-debugging-port=${CDP_PORT}`],
        targetMatch: (t) => t.type === 'page' && String(t.url || '').includes('music.youtube.com'),
        startPlayback: async (wsUrl) => {
          await cdpEval(wsUrl, `location.href = 'https://music.youtube.com/watch?v=${TRACK_ID}'`);
          await sleep(5000);
          await cdpEval(wsUrl, `(() => { const v = document.querySelector('video'); if (v && v.paused) v.play().catch(() => {}); })()`);
        }
      });
      results.push(res);
    }
  } finally {
    if (hasSettings && origSettings !== null) {
      fs.writeFileSync(CONFIG_PATH, origSettings);
    }
  }

  console.log(JSON.stringify({
    date: new Date().toISOString().slice(0, 10),
    platform: `${os.type()} ${os.release()} (${os.arch()})`,
    cpu: os.cpus()[0]?.model || 'unknown',
    trackId: TRACK_ID,
    results
  }, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
