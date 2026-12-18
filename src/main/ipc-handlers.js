'use strict';

/**
 * Register grouped main-process IPC handlers for window, playback, queue,
 * sleep timer, updater, downloads, stats, settings, and home/library views.
 */
function registerIpcHandlers(ipcMain, deps) {
  const {
    dialog,
    getWin,
    getLastState,
    windowManager,
    queue,
    sabrEngine,
    useDirect,
    loadSettings,
    saveSettings,
    applyPlaybackRate,
    playerToggle,
    playerNext,
    playerPrev,
    playerShuffleToggle,
    playerRepeatClick,
    playerSetABLoop,
    playerLikeToggle,
    playerMuteToggle,
    playerSeek,
    playerSetVolume01,
    requestPlayVideo,
    sleepTimerCtrl,
    updater,
    lastfm,
    downloadManager,
    statsStore,
    resolveArtistAvatar,
    fetchHomePage,
    fetchHomeMore,
    fetchLibraryPage,
    setVizActive
  } = deps;

  // Window, mode, and video controls
  ipcMain.handle('window:mini-mode', () => windowManager.toggleMiniMode());
  ipcMain.on('mode:set', (_e, next) => windowManager.setMode(next));
  ipcMain.handle('mode:get', () => windowManager.getMode());
  ipcMain.on('video-mode', (_e, on) => windowManager.setVideoMode(on));
  ipcMain.on('video-bounds', (_e, bounds) => windowManager.setVideoBounds(bounds));
  ipcMain.on('win:minimize', () => windowManager.minimize());
  ipcMain.on('win:toggle-maximize', () => windowManager.toggleMaximize());
  ipcMain.on('win:close', () => windowManager.close());

  // Playback and queue controls
  ipcMain.handle('player:toggle', () => playerToggle());
  ipcMain.handle('player:next', () => playerNext());
  ipcMain.handle('player:prev', () => playerPrev());
  ipcMain.handle('player:shuffle', () => playerShuffleToggle());
  ipcMain.handle('player:repeat', () => playerRepeatClick());
  ipcMain.handle('player:ab-loop', (_e, range) => playerSetABLoop(range));
  ipcMain.handle('player:like', () => playerLikeToggle());
  ipcMain.handle('player:speed', (_e, rate) => {
    saveSettings({ playbackRate: Number(rate) || 1 });
    return applyPlaybackRate();
  });
  ipcMain.handle('player:pitch', (_e, semis) => {
    const v = Math.max(-12, Math.min(12, Math.round(Number(semis) || 0)));
    saveSettings({ pitchSemitones: v });
    return applyPlaybackRate();
  });
  ipcMain.handle('player:mute', () => playerMuteToggle());
  ipcMain.handle('player:seek', (_e, sec) => playerSeek(sec));
  ipcMain.handle('player:volume', (_e, vol) => playerSetVolume01(vol));
  ipcMain.handle('player:play-video', async (_e, videoId, playlistId, meta) => {
    const id = String(videoId || '');
    if (!/^[A-Za-z0-9_-]{11}$/.test(id)) return false;
    // Explicit user picks resync the seeded queue: keep only the tail after
    // the picked item when it came from our queue, otherwise drop the seed
    // (the guest generates a fresh queue around the picked track).
    const qIdx = queue.getIndex();
    const qList = queue.getList();
    let ci = qIdx >= 0 ? qList.findIndex((i, ix) => ix >= qIdx && i.id === id) : -1;
    if (ci < 0) ci = qList.findIndex((i) => i.id === id);
    if (ci >= 0) queue.setIndex(ci);
    else queue.reset();
    await requestPlayVideo(id, playlistId, meta);
    return true;
  });

  ipcMain.handle('queue:get', () => queue.stateNow());
  ipcMain.handle('queue:set', (_e, state) => queue.set(state));
  ipcMain.handle('queue:enqueue', async (_e, item) => {
    if (item && item.id) await queue.enqueue(item);
    return queue.stateNow();
  });
  ipcMain.handle('queue:play-next', async (_e, item) => {
    if (item && item.id) {
      await queue.playNext(item);
      if (useDirect()) sabrEngine.prefetch(item.id);
    }
    return queue.stateNow();
  });
  ipcMain.handle('queue:remove-video', async (_e, videoId) => queue.removeVideo(videoId));
  ipcMain.handle('queue:move-front', async (_e, videoId) => queue.moveFront(videoId));
  ipcMain.handle('queue:clear', () => { queue.reset(); return queue.stateNow(); });

  // Sleep timer
  ipcMain.handle('sleep-timer:set-minutes', (_e, minutes) => sleepTimerCtrl.setMinutes(minutes));
  ipcMain.handle('sleep-timer:set-track-end', () => sleepTimerCtrl.setTrackEnd());
  ipcMain.handle('sleep-timer:clear', () => sleepTimerCtrl.clear());

  // Updater
  ipcMain.handle('updater:get-state', () => updater.getState());
  ipcMain.handle('updater:check', () => updater.checkForUpdates());
  ipcMain.handle('updater:download', () => updater.downloadUpdate());
  ipcMain.handle('updater:install', () => updater.installUpdate());
  ipcMain.handle('updater:open-release', () => updater.openReleasePage());

  // Last.fm Scrobbler (opt-in)
  ipcMain.handle('lastfm:auth-start', () => lastfm.startAuth());
  ipcMain.handle('lastfm:auth-complete', () => lastfm.completeAuth());
  ipcMain.handle('lastfm:disconnect', () => lastfm.disconnect());
  ipcMain.handle('lastfm:status', () => lastfm.getStatus());

  // Downloads
  ipcMain.handle('download-current', async () => {
    const lastState = getLastState();
    const id = lastState && lastState.videoId;
    if (!id) return { ok: false, error: 'no track is playing yet (open a track first)' };
    return downloadManager.downloadById(id);
  });
  ipcMain.handle('download-track', (_e, id) => downloadManager.downloadById(String(id || '')));

  // Stats
  ipcMain.handle('stats:get', async (_e, range) => {
    const stats = statsStore.getSummary(range || '30d');
    if (Array.isArray(stats.topArtists) && stats.topArtists.length) {
      await Promise.all(stats.topArtists.map(async (ar) => {
        const av = await resolveArtistAvatar(ar).catch(() => null);
        if (av && av.thumbnail) {
          ar.thumbnail = av.thumbnail;
          if (!ar.artistId && av.artistId) ar.artistId = av.artistId;
        } else {
          ar.thumbnail = '';
        }
      }));
    }
    return { ok: true, stats };
  });
  ipcMain.handle('stats:clear', () => { statsStore.clear(); return { ok: true }; });

  // Home, library, visualizer active, settings, dialog
  ipcMain.handle('get-home', () => fetchHomePage());
  ipcMain.handle('get-home-more', () => fetchHomeMore());
  ipcMain.handle('get-library', async () => {
    try {
      return await fetchLibraryPage();
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });
  ipcMain.handle('viz-active', (_e, on) => {
    setVizActive(on);
    return true;
  });
  ipcMain.handle('get-settings', () => loadSettings());
  ipcMain.handle('dialog:pick-download-dir', async () => {
    try {
      const res = await dialog.showOpenDialog(getWin(), { properties: ['openDirectory', 'createDirectory'] });
      if (res.canceled || !res.filePaths.length) return { ok: false };
      return { ok: true, dir: res.filePaths[0] };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });
}

module.exports = { registerIpcHandlers };
