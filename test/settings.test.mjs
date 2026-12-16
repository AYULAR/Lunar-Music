import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { SETTINGS_DEFAULTS, createSettingsStore } = require('../src/main/settings.js');

test('createSettingsStore returns defaults when file does not exist', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lunar-settings-'));
  try {
    const store = createSettingsStore(() => dir);
    const loaded = store.loadSettings();
    assert.equal(loaded.theme, SETTINGS_DEFAULTS.theme);
    assert.equal(loaded.volume, SETTINGS_DEFAULTS.volume);
    assert.equal(loaded.pitchPreserveFormant, false);
    assert.equal(loaded.lowPowerMode, false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('saveSettings merges patches and persists atomically', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lunar-settings-'));
  try {
    const store1 = createSettingsStore(() => dir);
    const next = store1.saveSettings({ theme: 'light', pitchSemitones: 3, pitchPreserveFormant: true });
    assert.equal(next.theme, 'light');
    assert.equal(next.pitchSemitones, 3);
    assert.equal(next.pitchPreserveFormant, true);
    assert.equal(fs.existsSync(store1.settingsFile()), true);
    assert.equal(fs.existsSync(`${store1.settingsFile()}.tmp`), false);

    // Fresh store reads persisted state from disk.
    const store2 = createSettingsStore(() => dir);
    const reloaded = store2.loadSettings();
    assert.equal(reloaded.theme, 'light');
    assert.equal(reloaded.pitchSemitones, 3);
    assert.equal(reloaded.pitchPreserveFormant, true);
    assert.equal(reloaded.volume, SETTINGS_DEFAULTS.volume);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('loadSettings recovers with defaults if settings.json is corrupt', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lunar-settings-'));
  try {
    fs.writeFileSync(path.join(dir, 'settings.json'), '{not-valid-json');
    const store = createSettingsStore(() => dir);
    const loaded = store.loadSettings();
    assert.deepEqual(loaded, SETTINGS_DEFAULTS);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
