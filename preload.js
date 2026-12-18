const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('lunar', {
  toggle: () => ipcRenderer.invoke('player:toggle'),
  next: () => ipcRenderer.invoke('player:next'),
  prev: () => ipcRenderer.invoke('player:prev'),
  shuffle: () => ipcRenderer.invoke('player:shuffle'),
  repeat: () => ipcRenderer.invoke('player:repeat'),
  setABLoop: (range) => ipcRenderer.invoke('player:ab-loop', range),
  setPitch: (semis) => ipcRenderer.invoke('player:pitch', semis),
  like: () => ipcRenderer.invoke('player:like'),
  setSpeed: (r) => ipcRenderer.invoke('player:speed', r),
  mute: () => ipcRenderer.invoke('player:mute'),
  seek: (sec) => ipcRenderer.invoke('player:seek', sec),
  volume: (vol) => ipcRenderer.invoke('player:volume', vol),
  playVideo: (id, playlistId, meta) => ipcRenderer.invoke('player:play-video', id, playlistId, meta),
  searchAll: (q, filter) => ipcRenderer.invoke('search-all', q, filter),
  openArtist: (id) => ipcRenderer.invoke('open-artist', id),
  openAlbum: (id) => ipcRenderer.invoke('open-album', id),
  openPlaylist: (id) => ipcRenderer.invoke('open-playlist', id),
  getHome: () => ipcRenderer.invoke('get-home'),
  getHomeMore: () => ipcRenderer.invoke('get-home-more'),
  getQueue: (id) => ipcRenderer.invoke('get-queue', id),
  getLyrics: (id, title, artist, duration) => ipcRenderer.invoke('get-lyrics', id, title, artist, duration),
  getLibrary: () => ipcRenderer.invoke('get-library'),
  getHistory: () => ipcRenderer.invoke('get-history'),
  getStats: (range) => ipcRenderer.invoke('stats:get', range),
  clearStats: () => ipcRenderer.invoke('stats:clear'),
  deleteHistoryItem: (id) => ipcRenderer.invoke('history:delete-item', id),
  saveTrack: (id) => ipcRenderer.invoke('library:save-track', id),
  listMyPlaylists: () => ipcRenderer.invoke('playlists:mine'),
  createPlaylist: (payload) => ipcRenderer.invoke('playlist:create', payload),
  addToPlaylist: (playlistId, videoIds) => ipcRenderer.invoke('playlist:add-videos', playlistId, videoIds),
  removeFromPlaylist: (playlistId, videoIds) => ipcRenderer.invoke('playlist:remove-videos', playlistId, videoIds),
  addPlaylistToLibrary: (playlistId) => ipcRenderer.invoke('playlist:add-to-library', playlistId),
  removePlaylistFromLibrary: (playlistId) => ipcRenderer.invoke('playlist:remove-from-library', playlistId),
  renamePlaylist: (playlistId, name) => ipcRenderer.invoke('playlist:rename', playlistId, name),
  setPlaylistDescription: (playlistId, description) => ipcRenderer.invoke('playlist:set-description', playlistId, description),
  deletePlaylist: (playlistId) => ipcRenderer.invoke('playlist:delete', playlistId),
  pickDownloadDir: () => ipcRenderer.invoke('dialog:pick-download-dir'),
  getSettings: () => ipcRenderer.invoke('get-settings'),
  setSettings: (patch) => ipcRenderer.invoke('set-settings', patch),
  listAudioOutputs: () => ipcRenderer.invoke('list-audio-outputs'),
  setMode: (m) => ipcRenderer.send('mode:set', m),
  getMode: () => ipcRenderer.invoke('mode:get'),
  downloadCurrent: () => ipcRenderer.invoke('download-current'),
  downloadTrack: (id) => ipcRenderer.invoke('download-track', id),
  searchSuggestions: (q) => ipcRenderer.invoke('search-suggestions', q),
  getCustomQueue: () => ipcRenderer.invoke('queue:get'),
  setCustomQueue: (items) => ipcRenderer.invoke('queue:set', items),
  enqueueQueue: (item) => ipcRenderer.invoke('queue:enqueue', item),
  playNextQueue: (item) => ipcRenderer.invoke('queue:play-next', item),
  removeFromQueue: (videoId) => ipcRenderer.invoke('queue:remove-video', videoId),
  moveQueueFront: (videoId) => ipcRenderer.invoke('queue:move-front', videoId),
  clearCustomQueue: () => ipcRenderer.invoke('queue:clear'),
  miniMode: () => ipcRenderer.invoke('window:mini-mode'),
  onMiniMode: (cb) => {
    const fn = (_e, m) => cb(m);
    ipcRenderer.on('mini-mode-changed', fn);
    return () => ipcRenderer.removeListener('mini-mode-changed', fn);
  },
  setVideoMode: (on) => ipcRenderer.send('video-mode', on),
  setVideoBounds: (b) => ipcRenderer.send('video-bounds', b),
  minimize: () => ipcRenderer.send('win:minimize'),
  toggleMaximize: () => ipcRenderer.send('win:toggle-maximize'),
  close: () => ipcRenderer.send('win:close'),
  onState: (cb) => {
    const fn = (_e, s) => cb(s);
    ipcRenderer.on('player-state', fn);
    return () => ipcRenderer.removeListener('player-state', fn);
  },
  onVisualizer: (cb) => {
    const fn = (_e, lv) => cb(lv);
    ipcRenderer.on('visualizer-levels', fn);
    return () => ipcRenderer.removeListener('visualizer-levels', fn);
  },
  setVizActive: (on) => ipcRenderer.invoke('viz-active', on),
  setSleepTimerMinutes: (m) => ipcRenderer.invoke('sleep-timer:set-minutes', m),
  setSleepTimerTrackEnd: () => ipcRenderer.invoke('sleep-timer:set-track-end'),
  clearSleepTimer: () => ipcRenderer.invoke('sleep-timer:clear'),
  onSleepTimer: (cb) => {
    const fn = (_e, s) => cb(s);
    ipcRenderer.on('sleep-timer-state', fn);
    return () => ipcRenderer.removeListener('sleep-timer-state', fn);
  },
  onNextUp: (cb) => {
    const fn = (_e, info) => cb(info);
    ipcRenderer.on('next-up-show', fn);
    return () => ipcRenderer.removeListener('next-up-show', fn);
  },
  onMode: (cb) => {
    const fn = (_e, m) => cb(m);
    ipcRenderer.on('mode-changed', fn);
    return () => ipcRenderer.removeListener('mode-changed', fn);
  },
  onDownloadProgress: (cb) => {
    const fn = (_e, p) => cb(p);
    ipcRenderer.on('download-progress', fn);
    return () => ipcRenderer.removeListener('download-progress', fn);
  },
  onDirectCmd: (cb) => {
    const fn = (_e, cmd) => cb(cmd);
    ipcRenderer.on('direct:cmd', fn);
    return () => ipcRenderer.removeListener('direct:cmd', fn);
  },
  onDirectStreamMeta: (cb) => {
    const fn = (_e, meta) => cb(meta);
    ipcRenderer.on('direct:stream-meta', fn);
    return () => ipcRenderer.removeListener('direct:stream-meta', fn);
  },
  onDirectStreamChunk: (cb) => {
    const fn = (_e, streamId, chunk) => cb(streamId, chunk);
    ipcRenderer.on('direct:stream-chunk', fn);
    return () => ipcRenderer.removeListener('direct:stream-chunk', fn);
  },
  onDirectStreamEnd: (cb) => {
    const fn = (_e, streamId) => cb(streamId);
    ipcRenderer.on('direct:stream-end', fn);
    return () => ipcRenderer.removeListener('direct:stream-end', fn);
  },
  onDirectStreamError: (cb) => {
    const fn = (_e, streamId, msg) => cb(streamId, msg);
    ipcRenderer.on('direct:stream-error', fn);
    return () => ipcRenderer.removeListener('direct:stream-error', fn);
  },
  onDirectFallback: (cb) => {
    const fn = (_e, info) => cb(info);
    ipcRenderer.on('direct:fallback', fn);
    return () => ipcRenderer.removeListener('direct:fallback', fn);
  },
  onSponsorBlockSkipped: (cb) => {
    const fn = (_e, info) => cb(info);
    ipcRenderer.on('sponsorblock:skipped', fn);
    return () => ipcRenderer.removeListener('sponsorblock:skipped', fn);
  },
  reportDirectState: (state) => ipcRenderer.send('direct:state', state),
  reportDirectEnded: (videoId) => ipcRenderer.send('direct:ended', videoId),
  reportDirectError: (info) => ipcRenderer.send('direct:error', info),
  reportDirectCrossfade: (info) => ipcRenderer.send('direct:crossfade', info),
  directSeekStream: (sec) => ipcRenderer.invoke('direct:seek-stream', sec),
  switchToGuestFallback: () => ipcRenderer.invoke('direct:fallback-to-guest'),
  getUpdateState: () => ipcRenderer.invoke('updater:get-state'),
  checkForUpdates: () => ipcRenderer.invoke('updater:check'),
  downloadUpdate: () => ipcRenderer.invoke('updater:download'),
  installUpdate: () => ipcRenderer.invoke('updater:install'),
  openReleasePage: () => ipcRenderer.invoke('updater:open-release'),
  onUpdateState: (cb) => {
    const fn = (_e, s) => cb(s);
    ipcRenderer.on('updater:state', fn);
    return () => ipcRenderer.removeListener('updater:state', fn);
  },
  lastfmStartAuth: () => ipcRenderer.invoke('lastfm:auth-start'),
  lastfmCompleteAuth: () => ipcRenderer.invoke('lastfm:auth-complete'),
  lastfmDisconnect: () => ipcRenderer.invoke('lastfm:disconnect'),
  lastfmGetStatus: () => ipcRenderer.invoke('lastfm:status')
});
