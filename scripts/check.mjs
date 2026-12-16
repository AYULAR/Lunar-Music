import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const mainDir = path.join(root, 'src', 'main');
const mainFiles = fs.existsSync(mainDir)
  ? fs.readdirSync(mainDir).filter((f) => f.endsWith('.js')).sort().map((f) => path.join('src', 'main', f))
  : [];

const targets = [
  'main.js',
  'preload.js',
  ...mainFiles,
  'renderer/renderer.js',
  'tools/lunarctl.mjs'
];

for (const rel of targets) {
  execFileSync(process.execPath, ['--check', path.join(root, rel)], { stdio: 'inherit' });
}
console.log(`Syntax OK (${targets.length} files)`);
