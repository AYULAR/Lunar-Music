const fs = require('node:fs');
const path = require('node:path');

const SETTINGS_DEFAULTS = {
  eqEnabled: false, eqGains: [0, 0, 0, 0, 0], preampDb: 0, limiter: true, loudnessNormalize: false,
  fadeInSec: 0, crossfadeSec: 0, outputDeviceId: '', skipSilence: false,
  toastEnabled: true, startView: 'home', playbackEngine: 'guest', directAutoFallback: true, autoCheckUpdates: true,
  sponsorBlockEnabled: false, sponsorBlockCategories: ['music_offtopic', 'sponsor', 'intro', 'outro'],
  lastfmEnabled: false, lastfmApiKey: '', lastfmApiSecret: '', lastfmSessionKey: '', lastfmUsername: '',
  volume: 0.8, recordYtmHistory: true, notifyOnTrackChange: false,
  accentColor: '', lyricsAutoScroll: true, lyricsOffsets: {}, recordSearchHistory: true,
  showRecentPlays: true, downloadDir: '', playbackRate: 1, pitchSemitones: 0, pitchPreserveFormant: false, mediaKeys: false, lyricsFontSize: 15,
  apiEnabled: false, apiPort: 26538, apiToken: '', auddToken: '', theme: 'dark', resumePlayback: true, playbackState: null, reduceMotion: false, lowPowerMode: false,
  discordPresence: false, discordClientId: '', discordStatusDisplay: 'app', discordHideWhenPaused: false, discordShowButtons: true, visualizer: true, vizIntensity: 0.8, vizBarWidth: 0.66, vizBarHeight: 0.26, vizBarCount: 64, vizSensitivity: 1.15, vizResponse: 65, vizContrast: 1.15, vizCeiling: 1.0, vizColorMode: 'accent', vizCustomColor: '#c05f8e', vizStyle: 'bars', vizPreset: 'standard', showUnofficialNote: true, showAmbientClock: true, showMoonPhase: false, sidebarPlaylistsCollapsed: false
};

/**
 * Create an atomic JSON settings store backed by `<userData>/settings.json`.
 */
function createSettingsStore(getUserDataDir) {
  let appSettings = null;
  function settingsFile() {
    return path.join(getUserDataDir(), 'settings.json');
  }
  function loadSettings() {
    if (appSettings) return appSettings;
    try {
      appSettings = { ...SETTINGS_DEFAULTS, ...JSON.parse(fs.readFileSync(settingsFile(), 'utf8')) };
    } catch {
      appSettings = { ...SETTINGS_DEFAULTS };
    }
    return appSettings;
  }
  function saveSettings(patch) {
    const next = { ...loadSettings(), ...patch };
    appSettings = next;
    try {
      const file = settingsFile();
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const tmp = `${file}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(next));
      fs.renameSync(tmp, file);
    } catch { /* ignore */ }
    return next;
  }
  return { settingsFile, loadSettings, saveSettings };
}

module.exports = { SETTINGS_DEFAULTS, createSettingsStore };
