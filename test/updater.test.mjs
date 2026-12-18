import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  RELEASES_URL,
  compareVersions,
  createUpdater
} = require('../src/main/updater');

test('compareVersions handles prefixes, numeric parts, and prereleases', () => {
  assert.equal(compareVersions('0.3.0', 'v0.3.0'), 0);
  assert.equal(compareVersions('0.3.0', 'v0.3.1'), -1);
  assert.equal(compareVersions('0.10.0', '0.9.9'), 1);
  assert.equal(compareVersions('1.0.0-beta.1', '1.0.0'), -1);
  assert.equal(compareVersions('1.0.0', '1.0.0-rc.1'), 1);
  assert.equal(compareVersions('1.0.0-alpha', '1.0.0-beta'), -1);
});

test('unpackaged updater checks GitHub Releases API and falls back to manual open', async () => {
  const events = [];
  const opened = [];
  const updater = createUpdater({
    app: { isPackaged: false, getVersion: () => '0.3.0' },
    shell: { openExternal: (u) => opened.push(u) },
    loadSettings: () => ({ autoCheckUpdates: true }),
    sendStatus: (s) => events.push(s),
    fetchImpl: async () => ({
      ok: true,
      json: async () => ({
        tag_name: 'v0.4.0',
        html_url: 'https://github.com/AYULAR/Lunar-Music/releases/tag/v0.4.0'
      })
    })
  });

  const res = await updater.checkForUpdates();
  assert.equal(res.status, 'available');
  assert.equal(res.availableVersion, '0.4.0');
  assert.equal(res.canInstall, false);
  assert.equal(res.fallbackToManual, true);
  assert.equal(res.releaseUrl, 'https://github.com/AYULAR/Lunar-Music/releases/tag/v0.4.0');
  assert.ok(events.some((e) => e.status === 'checking'));

  updater.downloadUpdate();
  assert.deepEqual(opened, ['https://github.com/AYULAR/Lunar-Music/releases/tag/v0.4.0']);
});

test('unpackaged updater reports not-available when up to date and error on network failure', async () => {
  const updaterOk = createUpdater({
    app: { isPackaged: false, getVersion: () => '0.3.0' },
    shell: { openExternal: () => {} },
    loadSettings: () => ({ autoCheckUpdates: true }),
    sendStatus: () => {},
    fetchImpl: async () => ({
      ok: true,
      json: async () => ({ tag_name: 'v0.3.0', html_url: RELEASES_URL })
    })
  });
  const upToDate = await updaterOk.checkForUpdates();
  assert.equal(upToDate.status, 'not-available');
  assert.equal(upToDate.fallbackToManual, false);

  const updaterFail = createUpdater({
    app: { isPackaged: false, getVersion: () => '0.3.0' },
    shell: { openExternal: () => {} },
    loadSettings: () => ({ autoCheckUpdates: true }),
    sendStatus: () => {},
    fetchImpl: async () => { throw new Error('offline'); }
  });
  const errState = await updaterFail.checkForUpdates();
  assert.equal(errState.status, 'error');
  assert.equal(errState.fallbackToManual, true);
  assert.match(errState.message, /offline/);
});

test('packaged updater supports check -> download -> install and falls back on quitAndInstall failure', async () => {
  class MockAutoUpdater extends EventEmitter {
    constructor() {
      super();
      this.autoDownload = true;
      this.autoInstallOnAppQuit = false;
      this.failInstall = false;
    }
    async checkForUpdates() {
      this.emit('checking-for-update');
      this.emit('update-available', { version: '0.4.0' });
    }
    async downloadUpdate() {
      this.emit('download-progress', { percent: 42.4 });
      this.emit('update-downloaded', { version: '0.4.0' });
    }
    quitAndInstall() {
      if (this.failInstall) throw new Error('unsigned installer blocked');
    }
  }

  const mock = new MockAutoUpdater();
  const opened = [];
  const updater = createUpdater({
    app: { isPackaged: true, getVersion: () => '0.3.0' },
    shell: { openExternal: (u) => opened.push(u) },
    loadSettings: () => ({ autoCheckUpdates: true }),
    sendStatus: () => {},
    autoUpdaterFactory: () => mock
  });

  assert.equal(mock.autoDownload, false);
  assert.equal(mock.autoInstallOnAppQuit, true);

  const avail = await updater.checkForUpdates();
  assert.equal(avail.status, 'available');
  assert.equal(avail.canInstall, true);
  assert.equal(avail.availableVersion, '0.4.0');

  const dl = await updater.downloadUpdate();
  assert.equal(dl.status, 'downloaded');
  assert.equal(dl.progress, 100);
  assert.equal(dl.canInstall, true);

  mock.failInstall = true;
  const inst = updater.installUpdate();
  assert.equal(inst.ok, false);
  assert.equal(inst.fallbackToManual, true);
  assert.equal(updater.getState().status, 'error');
  assert.equal(updater.getState().fallbackToManual, true);
  assert.deepEqual(opened, [RELEASES_URL]);
});
