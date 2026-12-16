import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
function listJs(relDir) {
  const dir = path.join(root, relDir);
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((f) => f.endsWith('.js')).sort().map((f) => path.join(relDir, f));
}

const targets = [
  'main.js',
  'preload.js',
  ...listJs(path.join('src', 'main')),
  ...listJs(path.join('renderer', 'modules')),
  'renderer/renderer.js',
  'scripts/smoke-cdp.mjs',
  'tools/lunarctl.mjs'
];

for (const rel of targets) {
  execFileSync(process.execPath, ['--check', path.join(root, rel)], { stdio: 'inherit' });
}
console.log(`Syntax OK (${targets.length} files)`);
