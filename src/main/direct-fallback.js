function classifyDirectError(message) {
  const msg = String(message || '');
  if (/po\s*token|botguard|mint/i.test(msg)) {
    return 'PO Token の取得に失敗しました';
  }
  if (/sabr|format|stream|403|410|status\s*(4|5)\d\d|fetch|network|econn|etimedout/i.test(msg)) {
    return '音声ストリームの取得に失敗しました';
  }
  if (/mse|media error|sourcebuffer|decode|unsupported/i.test(msg)) {
    return '音声のデコードに失敗しました';
  }
  return 'Direct Engine で再生エラーが発生しました';
}

function createDirectFallbackTracker({
  threshold = 2,
  windowMs = 60000,
  dedupeMs = 1500,
  now = () => Date.now()
} = {}) {
  let failures = [];
  let lastSeen = { videoId: '', streamId: 0, at: 0 };

  function prune(t) {
    failures = failures.filter((ts) => t - ts <= windowMs);
  }

  function recordFailure({ videoId = '', streamId = 0, message = '' } = {}) {
    const t = now();
    prune(t);
    const vid = String(videoId || '');
    const sid = Number(streamId) || 0;
    const reason = classifyDirectError(message);

    const sameStream = sid > 0 && lastSeen.streamId === sid;
    const sameVideoSoon = vid && lastSeen.videoId === vid && (t - lastSeen.at) < dedupeMs;
    if (sameStream || sameVideoSoon) {
      return {
        deduplicated: true,
        count: failures.length,
        threshold,
        reachedThreshold: false,
        reason
      };
    }

    failures.push(t);
    lastSeen = { videoId: vid, streamId: sid, at: t };
    return {
      deduplicated: false,
      count: failures.length,
      threshold,
      reachedThreshold: failures.length >= threshold,
      reason
    };
  }

  function reset() {
    failures = [];
    lastSeen = { videoId: '', streamId: 0, at: 0 };
  }

  return {
    recordFailure,
    recordSuccess: reset,
    reset
  };
}

module.exports = { classifyDirectError, createDirectFallbackTracker };
