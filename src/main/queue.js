/**
 * Seeded playback queue model (current track + upcoming remainder)
 * shared by guest mode, mpv mode, IPC queue handlers, and the local HTTP API.
 */
function createQueueManager({ fetchGuestQueueItems, getLastState }) {
  let queueList = [];
  let queueIndex = -1;
  let seedQueuePromise = Promise.resolve();

  function stateNow() {
    return { items: [...queueList], index: queueIndex };
  }

  function reset() {
    queueList = [];
    queueIndex = -1;
  }

  function normItem(it) {
    return {
      kind: it.kind || 'song',
      id: it.id,
      title: it.title || '',
      subtitle: it.subtitle || '',
      thumbnail: it.thumbnail || '',
      playlistId: it.playlistId || ''
    };
  }

  function set(state) {
    const lastState = getLastState();
    if (Array.isArray(state)) {
      queueList = state.filter((i) => i && i.id).map(normItem);
      queueIndex = lastState && lastState.videoId ? queueList.findIndex((i) => i.id === lastState.videoId) : -1;
    } else if (state && Array.isArray(state.items)) {
      queueList = state.items.filter((i) => i && i.id).map(normItem);
      queueIndex = queueList.length ? Math.max(-1, Math.min(queueList.length - 1, Number(state.index) || 0)) : -1;
    } else {
      reset();
    }
    return stateNow();
  }

  function seedFromGuest() {
    seedQueuePromise = seedQueuePromise.catch(() => {}).then(async () => {
      const lastState = getLastState();
      const curId = lastState && lastState.videoId;
      if (queueIndex >= 0 && queueList[queueIndex] && curId && queueList[queueIndex].id === curId) return;
      const items = await fetchGuestQueueItems(curId).catch(() => null);
      queueList = [];
      queueIndex = -1;
      if (!items || !items.length) {
        if (curId) {
          queueList = [{
            kind: 'song',
            id: curId,
            title: (lastState && lastState.title) || '',
            subtitle: (lastState && lastState.artist) || '',
            thumbnail: (lastState && lastState.artwork) || '',
            playlistId: ''
          }];
          queueIndex = 0;
        }
        return;
      }
      const norm = items.map(normItem);
      let idx = curId ? norm.findIndex((i) => i.id === curId) : -1;
      if (idx < 0 && curId) {
        norm.unshift({
          kind: 'song',
          id: curId,
          title: lastState.title || '',
          subtitle: lastState.artist || '',
          thumbnail: lastState.artwork || '',
          playlistId: ''
        });
        idx = 0;
      }
      queueList = norm;
      queueIndex = idx;
    });
    return seedQueuePromise;
  }

  function advanceItem() {
    if (queueIndex + 1 >= queueList.length) return null;
    queueIndex++;
    return queueList[queueIndex];
  }

  function removeExistingAfterCurrent(id) {
    for (let i = queueList.length - 1; i > queueIndex; i--) {
      if (queueList[i].id === id) queueList.splice(i, 1);
    }
  }

  async function playNext(item) {
    await seedFromGuest();
    removeExistingAfterCurrent(item.id);
    queueList.splice(queueIndex + 1, 0, normItem(item));
    return stateNow();
  }

  async function enqueue(item) {
    await seedFromGuest();
    removeExistingAfterCurrent(item.id);
    queueList.push(normItem(item));
    return stateNow();
  }

  async function removeVideo(videoId) {
    await seedFromGuest();
    const id = String(videoId || '');
    queueList = queueList.filter((i, ix) => !(ix > queueIndex && i.id === id));
    return stateNow();
  }

  async function moveFront(videoId) {
    await seedFromGuest();
    const id = String(videoId || '');
    const idx = queueList.findIndex((i, ix) => ix > queueIndex && i.id === id);
    if (idx > queueIndex + 1) {
      const [it] = queueList.splice(idx, 1);
      queueList.splice(queueIndex + 1, 0, it);
    }
    return stateNow();
  }

  return {
    stateNow,
    reset,
    normItem,
    set,
    seedFromGuest,
    advanceItem,
    removeExistingAfterCurrent,
    playNext,
    enqueue,
    removeVideo,
    moveFront,
    getList: () => queueList,
    getIndex: () => queueIndex,
    setIndex: (idx) => { queueIndex = idx; }
  };
}

module.exports = { createQueueManager };
