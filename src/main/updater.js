const RELEASES_URL = 'https://github.com/AYULAR/Lunar-Music/releases/latest';
const RELEASES_API_URL = 'https://api.github.com/repos/AYULAR/Lunar-Music/releases/latest';

function parseVersion(ver) {
  const cleaned = String(ver || '').trim().replace(/^v/i, '');
  const [basePart, ...preParts] = cleaned.split('-');
  const nums = basePart.split('.').slice(0, 3).map((n) => {
    const parsed = Number.parseInt(n, 10);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
  });
  while (nums.length < 3) nums.push(0);
  return { nums, pre: preParts.join('-') };
}

/**
 * Compare two semver-like version strings. Returns -1, 0, or 1.
 */
function compareVersions(a, b) {
  const pa = parseVersion(a);
  const pb = parseVersion(b);
  for (let i = 0; i < 3; i++) {
    if (pa.nums[i] !== pb.nums[i]) return pa.nums[i] < pb.nums[i] ? -1 : 1;
  }
  if (!pa.pre && !pb.pre) return 0;
  if (!pa.pre && pb.pre) return 1;
  if (pa.pre && !pb.pre) return -1;
  if (pa.pre === pb.pre) return 0;
  return pa.pre < pb.pre ? -1 : 1;
}

function sanitizeReleaseUrl(url) {
  if (typeof url === 'string' && url.startsWith('https://github.com/AYULAR/Lunar-Music/')) {
    return url;
  }
  return RELEASES_URL;
}

/**
 * Create an auto-updater controller backed by `electron-updater` when packaged,
 * falling back to GitHub Releases API checks and manual browser download on failure
 * or in unpackaged/dev builds.
 */
function createUpdater({
  app,
  shell,
  loadSettings,
  sendStatus,
  autoUpdaterFactory,
  fetchImpl
}) {
  const currentVersion = (app && typeof app.getVersion === 'function' && app.getVersion()) || '0.0.0';
  let state = {
    status: 'idle',
    currentVersion,
    availableVersion: '',
    progress: 0,
    message: '',
    releaseUrl: RELEASES_URL,
    canInstall: false,
    fallbackToManual: false
  };
  let autoCheckTimer = null;
  let checkingPromise = null;

  function setState(patch) {
    state = { ...state, ...patch };
    if (typeof sendStatus === 'function') {
      sendStatus({ ...state });
    }
    return { ...state };
  }

  function getState() {
    return { ...state };
  }

  function openReleasePage() {
    const url = sanitizeReleaseUrl(state.releaseUrl);
    if (shell && typeof shell.openExternal === 'function') {
      Promise.resolve(shell.openExternal(url)).catch(() => {});
    }
    return { ok: true, url };
  }

  let autoUpdater = null;
  if (app && app.isPackaged) {
    try {
      autoUpdater = typeof autoUpdaterFactory === 'function'
        ? autoUpdaterFactory()
        : require('electron-updater').autoUpdater;
    } catch {
      autoUpdater = null;
    }
  }

  if (autoUpdater) {
    autoUpdater.autoDownload = false;
    autoUpdater.autoInstallOnAppQuit = true;

    autoUpdater.on('checking-for-update', () => {
      setState({ status: 'checking', message: '', fallbackToManual: false });
    });
    autoUpdater.on('update-available', (info) => {
      const ver = String((info && info.version) || '').replace(/^v/i, '');
      setState({
        status: 'available',
        availableVersion: ver,
        progress: 0,
        message: '',
        canInstall: true,
        fallbackToManual: false
      });
    });
    autoUpdater.on('update-not-available', () => {
      setState({
        status: 'not-available',
        availableVersion: '',
        progress: 0,
        message: '',
        canInstall: false,
        fallbackToManual: false
      });
    });
    autoUpdater.on('download-progress', (p) => {
      const pct = Math.max(0, Math.min(100, Math.round(Number(p && p.percent) || 0)));
      setState({ status: 'downloading', progress: pct, message: '' });
    });
    autoUpdater.on('update-downloaded', (info) => {
      const ver = String((info && info.version) || state.availableVersion || '').replace(/^v/i, '');
      setState({
        status: 'downloaded',
        availableVersion: ver,
        progress: 100,
        message: '',
        canInstall: true,
        fallbackToManual: false
      });
    });
    autoUpdater.on('error', (err) => {
      setState({
        status: 'error',
        canInstall: false,
        fallbackToManual: true,
        message: (err && err.message) || String(err || 'Update error')
      });
    });
  }

  async function checkViaGitHubApi() {
    setState({ status: 'checking', message: '', fallbackToManual: false });
    const f = fetchImpl || globalThis.fetch;
    if (typeof f !== 'function') {
      return setState({
        status: 'error',
        canInstall: false,
        fallbackToManual: true,
        message: 'Fetch is unavailable'
      });
    }
    try {
      const res = await f(RELEASES_API_URL, {
        headers: {
          Accept: 'application/vnd.github+json',
          'User-Agent': `Lunar-Music/${currentVersion}`
        }
      });
      if (!res || !res.ok) {
        throw new Error(`GitHub Releases check failed (${res ? res.status : 'no response'})`);
      }
      const data = await res.json();
      const rawTag = String((data && data.tag_name) || '').trim();
      const cleanTag = rawTag.replace(/^v/i, '');
      const releaseUrl = sanitizeReleaseUrl(data && data.html_url);
      if (cleanTag && compareVersions(currentVersion, cleanTag) < 0) {
        return setState({
          status: 'available',
          availableVersion: cleanTag,
          progress: 0,
          message: '',
          releaseUrl,
          canInstall: false,
          fallbackToManual: true
        });
      }
      return setState({
        status: 'not-available',
        availableVersion: '',
        progress: 0,
        message: '',
        releaseUrl,
        canInstall: false,
        fallbackToManual: false
      });
    } catch (err) {
      return setState({
        status: 'error',
        canInstall: false,
        fallbackToManual: true,
        message: (err && err.message) || String(err || 'Update check failed')
      });
    }
  }

  async function checkForUpdates() {
    if (checkingPromise) return checkingPromise;
    checkingPromise = (async () => {
      if (autoUpdater) {
        setState({ status: 'checking', message: '', fallbackToManual: false });
        try {
          await autoUpdater.checkForUpdates();
          return getState();
        } catch (err) {
          return setState({
            status: 'error',
            canInstall: false,
            fallbackToManual: true,
            message: (err && err.message) || String(err || 'Update check failed')
          });
        }
      }
      return checkViaGitHubApi();
    })().finally(() => {
      checkingPromise = null;
    });
    return checkingPromise;
  }

  async function downloadUpdate() {
    if (!autoUpdater || !state.canInstall) {
      return openReleasePage();
    }
    setState({ status: 'downloading', progress: 0, message: '' });
    try {
      await autoUpdater.downloadUpdate();
      return getState();
    } catch (err) {
      return setState({
        status: 'error',
        canInstall: false,
        fallbackToManual: true,
        message: (err && err.message) || String(err || 'Update download failed')
      });
    }
  }

  function installUpdate() {
    if (!autoUpdater || state.status !== 'downloaded') {
      return openReleasePage();
    }
    try {
      autoUpdater.quitAndInstall(false, true);
      return { ok: true };
    } catch (err) {
      setState({
        status: 'error',
        canInstall: false,
        fallbackToManual: true,
        message: (err && err.message) || String(err || 'Install failed')
      });
      openReleasePage();
      return { ok: false, fallbackToManual: true };
    }
  }

  function scheduleAutoCheck(delayMs = 12000) {
    if (autoCheckTimer) {
      clearTimeout(autoCheckTimer);
      autoCheckTimer = null;
    }
    autoCheckTimer = setTimeout(() => {
      autoCheckTimer = null;
      const st = typeof loadSettings === 'function' ? loadSettings() : null;
      if (!st || st.autoCheckUpdates !== false) {
        checkForUpdates().catch(() => {});
      }
    }, delayMs);
    if (autoCheckTimer && typeof autoCheckTimer.unref === 'function') {
      autoCheckTimer.unref();
    }
  }

  return {
    getState,
    checkForUpdates,
    downloadUpdate,
    installUpdate,
    openReleasePage,
    scheduleAutoCheck
  };
}

module.exports = {
  RELEASES_URL,
  RELEASES_API_URL,
  compareVersions,
  createUpdater
};
