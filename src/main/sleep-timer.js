/**
 * Create a sleep timer controller supporting timed (`minutes`) and end-of-track
 * (`trackEnd`) modes with fade-out and pause on expiration.
 */
function createSleepTimer({
  loadSettings,
  getLastState,
  getPendingPlayVideoId,
  broadcast,
  fadeOut,
  pause,
  setVolume01,
  now = () => Date.now()
}) {
  let sleepTimer = null; // { mode: 'minutes', deadline } | { mode: 'trackEnd' } | null
  let sleepPrevVideoId = '';
  let sleepFadeTimer = null;

  function clearFade() {
    if (sleepFadeTimer) {
      clearTimeout(sleepFadeTimer);
      sleepFadeTimer = null;
    }
  }

  function emit() {
    if (typeof broadcast === 'function') broadcast(sleepTimer);
  }

  function get() {
    return sleepTimer;
  }

  function isTrackEnd() {
    return !!(sleepTimer && sleepTimer.mode === 'trackEnd');
  }

  function clear() {
    clearFade();
    sleepTimer = null;
    emit();
    return sleepTimer;
  }

  function setMinutes(minutes) {
    const mins = Number(minutes);
    if (!Number.isFinite(mins) || mins <= 0) return sleepTimer;
    clearFade();
    sleepTimer = { mode: 'minutes', deadline: now() + mins * 60000 };
    emit();
    return sleepTimer;
  }

  function setTrackEnd() {
    clearFade();
    sleepTimer = { mode: 'trackEnd' };
    const lastState = typeof getLastState === 'function' ? getLastState() : null;
    sleepPrevVideoId = (lastState && lastState.videoId) || '';
    emit();
    return sleepTimer;
  }

  function onPlayRequested(videoId) {
    if (isTrackEnd()) {
      sleepPrevVideoId = String(videoId || '');
    }
  }

  function onDirectTrackChanged(videoId) {
    if (isTrackEnd() && sleepPrevVideoId && videoId && videoId !== sleepPrevVideoId) {
      clear();
      if (typeof pause === 'function') Promise.resolve(pause()).catch(() => {});
      return true;
    }
    return false;
  }

  function expire() {
    const mode = sleepTimer && sleepTimer.mode;
    sleepTimer = null;
    clearFade();
    emit();
    const st = typeof loadSettings === 'function' ? loadSettings() : null;
    const vol = st && st.volume != null ? st.volume : 0.8;
    if (typeof fadeOut === 'function') {
      Promise.resolve(fadeOut(mode === 'trackEnd' ? 1.2 : 4)).catch(() => {});
    }
    sleepFadeTimer = setTimeout(async () => {
      sleepFadeTimer = null;
      if (typeof pause === 'function') await Promise.resolve(pause()).catch(() => {});
      if (typeof setVolume01 === 'function') await Promise.resolve(setVolume01(vol)).catch(() => {});
    }, mode === 'trackEnd' ? 1300 : 4200);
    if (sleepFadeTimer && typeof sleepFadeTimer.unref === 'function') {
      sleepFadeTimer.unref();
    }
  }

  function check() {
    const lastState = typeof getLastState === 'function' ? getLastState() : null;
    if (!sleepTimer) {
      sleepPrevVideoId = (lastState && lastState.videoId) || sleepPrevVideoId;
      return;
    }
    if (sleepTimer.mode === 'minutes' && now() >= sleepTimer.deadline) {
      expire();
      return;
    }
    const pendingPlayVideoId = typeof getPendingPlayVideoId === 'function' ? getPendingPlayVideoId() : '';
    if (sleepTimer.mode === 'trackEnd' && lastState && lastState.videoId
        && sleepPrevVideoId && lastState.videoId !== sleepPrevVideoId
        && pendingPlayVideoId !== lastState.videoId) {
      expire();
      return;
    }
    if (lastState && lastState.videoId) sleepPrevVideoId = lastState.videoId;
  }

  return {
    get,
    isTrackEnd,
    clearFade,
    clear,
    setMinutes,
    setTrackEnd,
    onPlayRequested,
    onDirectTrackChanged,
    check
  };
}

module.exports = { createSleepTimer };
