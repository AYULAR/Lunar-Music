import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function readRel(rel) {
  return fs.readFileSync(path.join(root, rel), 'utf8');
}

function readDirJs(relDir) {
  const dir = path.join(root, relDir);
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir)
    .filter((f) => f.endsWith('.js'))
    .map((f) => readRel(path.join(relDir, f)));
}

test('all preload IPC channels match main process handlers and senders', () => {
  const preload = readRel('preload.js');
  const mainSources = [readRel('main.js'), ...readDirJs(path.join('src', 'main'))].join('\n');

  const invokeChannels = [...preload.matchAll(/ipcRenderer\.invoke\('([^']+)'/g)].map((m) => m[1]);
  assert.ok(invokeChannels.length > 0);
  for (const ch of invokeChannels) {
    assert.ok(
      mainSources.includes(`ipcMain.handle('${ch}'`),
      `Missing ipcMain.handle('${ch}') in main process`
    );
  }

  const handleCounts = new Map();
  for (const m of mainSources.matchAll(/ipcMain\.handle\('([^']+)'/g)) {
    handleCounts.set(m[1], (handleCounts.get(m[1]) || 0) + 1);
  }
  for (const [ch, count] of handleCounts) {
    assert.equal(count, 1, `Duplicate ipcMain.handle('${ch}') registration (${count} times)`);
  }

  const sendChannels = [...preload.matchAll(/ipcRenderer\.send\('([^']+)'/g)].map((m) => m[1]);
  assert.ok(sendChannels.length > 0);
  for (const ch of sendChannels) {
    assert.ok(
      mainSources.includes(`ipcMain.on('${ch}'`),
      `Missing ipcMain.on('${ch}') in main process`
    );
  }

  const onChannels = [...preload.matchAll(/ipcRenderer\.on\('([^']+)'/g)].map((m) => m[1]);
  assert.ok(onChannels.length > 0);
  for (const ch of onChannels) {
    assert.ok(
      mainSources.includes(`safeSend('${ch}'`) || mainSources.includes(`.send('${ch}'`),
      `Missing sender for '${ch}' in main process`
    );
  }
});

test('every window.lunar.<method> used by renderer is exposed in preload.js', () => {
  const preload = readRel('preload.js');
  const exposed = new Set([...preload.matchAll(/^  ([A-Za-z0-9_]+):/gm)].map((m) => m[1]));
  assert.ok(exposed.size > 20);

  const rendererSources = [readRel('renderer/renderer.js'), ...readDirJs(path.join('renderer', 'modules'))].join('\n');
  const used = new Set([...rendererSources.matchAll(/window\.lunar\.([A-Za-z0-9_]+)/g)].map((m) => m[1]));
  assert.ok(used.size > 20);

  for (const prop of used) {
    assert.ok(exposed.has(prop), `window.lunar.${prop} is used in renderer but not exposed in preload.js`);
  }
});
