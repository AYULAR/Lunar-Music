const VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;

function isValidVideoId(id) {
  return VIDEO_ID_RE.test(String(id || ''));
}

/**
 * Pick the highest-quality SABR audio format, preferring Opus (251/250/249)
 * and falling back to AAC (140) or any audio format with a MIME type.
 */
function selectBestAudioFormat(sabrFormats) {
  const list = Array.isArray(sabrFormats) ? sabrFormats : [];
  if (!list.length) return null;
  for (const itag of [251, 250, 249, 140]) {
    const hit = list.find((f) => f && f.itag === itag && f.mimeType);
    if (hit) return hit;
  }
  const opus = list.find((f) => f && /opus/i.test(String(f.mimeType || '')));
  if (opus) return opus;
  const aac = list.find((f) => f && /mp4a|aac/i.test(String(f.mimeType || '')));
  if (aac) return aac;
  return list.find((f) => f && f.mimeType) || list[0] || null;
}

/**
 * Extract normalized track metadata from an Innertube `getBasicInfo` response
 * and selected `SabrFormat`.
 */
function extractTrackMeta(info, chosenFormat) {
  const basic = (info && info.basic_info) || {};
  const audioFormats = (info && info.streaming_data && Array.isArray(info.streaming_data.adaptive_formats))
    ? info.streaming_data.adaptive_formats
    : [];
  const rawChosen = chosenFormat
    ? audioFormats.find((f) => f && f.itag === chosenFormat.itag)
    : null;
  const rawLoudness = rawChosen && rawChosen.loudness_db != null
    ? rawChosen.loudness_db
    : info && info.player_config && info.player_config.audio_config && info.player_config.audio_config.loudness_db;
  const loudnessDb = rawLoudness != null && Number.isFinite(Number(rawLoudness))
    ? Number(rawLoudness)
    : null;
  const duration = Number(basic.duration)
    || (chosenFormat && chosenFormat.approxDurationMs ? Math.round(chosenFormat.approxDurationMs / 1000) : 0);

  return {
    duration,
    loudnessDb,
    title: String(basic.title || ''),
    artist: String(basic.author || ''),
    mimeType: String((chosenFormat && chosenFormat.mimeType) || ''),
    itag: Number((chosenFormat && chosenFormat.itag) || 0)
  };
}

/**
 * Create a direct SABR audio streaming engine powered by `youtubei.js`,
 * `googlevideo` (`SabrStream`), and `potProvider`.
 */
function createSabrEngine({
  potProvider,
  getCookieString,
  onMeta,
  onChunk,
  onEnd,
  onError,
  ttlMs = 20 * 60 * 1000
}) {
  let evalRegistered = false;
  let ytCache = null;
  let ytPromise = null;
  let ytCookieKey = '';
  let activeStreamId = 0;
  let activeSabr = null;

  const metaCache = new Map();
  const inFlightMeta = new Map();

  async function ensureLibs() {
    const [ytMod, sabrMod, utilsMod] = await Promise.all([
      import('youtubei.js'),
      import('googlevideo/sabr-stream'),
      import('googlevideo/utils')
    ]);
    if (!evalRegistered) {
      evalRegistered = true;
      ytMod.Platform.shim.eval = async (data) => new Function(data.output)();
    }
    if (!ytCache) {
      ytCache = new ytMod.UniversalCache(false);
    }
    return {
      Innertube: ytMod.Innertube,
      SabrStream: sabrMod.SabrStream,
      buildSabrFormat: utilsMod.buildSabrFormat,
      EnabledTrackTypes: utilsMod.EnabledTrackTypes
    };
  }

  async function getInnertube({ forceAnonymous = false } = {}) {
    const { Innertube } = await ensureLibs();
    const cookie = forceAnonymous || typeof getCookieString !== 'function'
      ? ''
      : String((await getCookieString().catch(() => '')) || '');

    if (ytPromise && ytCookieKey === cookie) {
      return ytPromise;
    }

    ytCookieKey = cookie;
    ytPromise = Innertube.create({
      cache: ytCache,
      generate_session_locally: true,
      ...(cookie ? { cookie } : {})
    }).catch((err) => {
      ytPromise = null;
      if (cookie) {
        return getInnertube({ forceAnonymous: true });
      }
      throw err;
    });
    return ytPromise;
  }

  function buildClientInfo(yt) {
    const c = (yt && yt.session && yt.session.context && yt.session.context.client) || {};
    return {
      clientName: 1,
      clientVersion: c.clientVersion || '2.20250101.00.00',
      osName: c.osName || 'X11',
      osVersion: c.osVersion || '',
      userAgent: c.userAgent || ''
    };
  }

  async function fetchTrackInfo(videoId) {
    let yt = await getInnertube();
    let info;
    try {
      info = await yt.getBasicInfo(videoId);
    } catch (err) {
      if (ytCookieKey) {
        yt = await getInnertube({ forceAnonymous: true });
        info = await yt.getBasicInfo(videoId);
      } else {
        throw err;
      }
    }

    const sd = info && info.streaming_data;
    let serverAbrStreamingUrl = sd && sd.server_abr_streaming_url;
    const videoPlaybackUstreamerConfig =
      info && info.player_config && info.player_config.media_common_config
      && info.player_config.media_common_config.media_ustreamer_request_config
      && info.player_config.media_common_config.media_ustreamer_request_config.video_playback_ustreamer_config;

    if (!serverAbrStreamingUrl || !videoPlaybackUstreamerConfig) {
      throw new Error('Missing SABR streaming configuration');
    }

    if (yt.session && yt.session.player) {
      serverAbrStreamingUrl = await yt.session.player.decipher(serverAbrStreamingUrl);
    }

    const { buildSabrFormat } = await ensureLibs();
    const audioFormats = (sd.adaptive_formats || []).filter((f) => /audio/i.test(String(f.mime_type || '')));
    const sabrFormats = audioFormats.map((f) => buildSabrFormat(f));
    const chosen = selectBestAudioFormat(sabrFormats);
    if (!chosen) throw new Error('No audio format found');

    return {
      yt,
      serverAbrStreamingUrl,
      videoPlaybackUstreamerConfig,
      sabrFormats,
      chosen,
      meta: extractTrackMeta(info, chosen)
    };
  }

  async function resolveTrack(videoId, { skipCache = false } = {}) {
    if (!isValidVideoId(videoId)) throw new Error('Invalid videoId');
    if (!skipCache) {
      const hit = metaCache.get(videoId);
      if (hit && Date.now() - hit.at < ttlMs) return hit.value;
    }
    if (inFlightMeta.has(videoId)) return inFlightMeta.get(videoId);

    const p = fetchTrackInfo(videoId)
      .then((value) => {
        metaCache.set(videoId, { at: Date.now(), value });
        if (metaCache.size > 50) {
          const oldest = metaCache.keys().next().value;
          metaCache.delete(oldest);
        }
        return value;
      })
      .finally(() => {
        inFlightMeta.delete(videoId);
      });

    inFlightMeta.set(videoId, p);
    return p;
  }

  function prefetch(videoId) {
    if (!isValidVideoId(videoId)) return;
    resolveTrack(videoId).catch(() => {});
  }

  function invalidate(videoId) {
    metaCache.delete(String(videoId || ''));
  }

  function stopStream() {
    activeStreamId++;
    if (activeSabr) {
      const prev = activeSabr;
      activeSabr = null;
      prev.abort().catch(() => {});
    }
  }

  async function startStream(videoId, { startTimeMs = 0, skipCache = false } = {}) {
    if (!isValidVideoId(videoId)) throw new Error('Invalid videoId');
    stopStream();
    const streamId = activeStreamId;

    try {
      const [{ SabrStream, EnabledTrackTypes }, resolved, pot] = await Promise.all([
        ensureLibs(),
        resolveTrack(videoId, { skipCache }),
        potProvider.mint(videoId)
      ]);
      if (streamId !== activeStreamId) return;

      const sabr = new SabrStream({
        videoId,
        serverAbrStreamingUrl: resolved.serverAbrStreamingUrl,
        videoPlaybackUstreamerConfig: resolved.videoPlaybackUstreamerConfig,
        poToken: pot.str,
        clientInfo: buildClientInfo(resolved.yt),
        formats: resolved.sabrFormats,
        callbacks: {
          onMintPoToken: async () => (await potProvider.mint(videoId)).bytes,
          onReloadPlayerResponse: async () => {
            invalidate(videoId);
            const fresh = await resolveTrack(videoId, { skipCache: true });
            return {
              serverAbrStreamingUrl: fresh.serverAbrStreamingUrl,
              videoPlaybackUstreamerConfig: fresh.videoPlaybackUstreamerConfig
            };
          }
        }
      });

      activeSabr = sabr;
      sabr.on('error', (err) => {
        if (streamId !== activeStreamId) return;
        invalidate(videoId);
        if (typeof onError === 'function') onError(streamId, (err && err.message) || String(err));
      });

      const { audioStream } = sabr.start({
        audioFormat: resolved.chosen.itag,
        enabledTrackTypes: EnabledTrackTypes.AUDIO_ONLY,
        isPostLiveDvr: false,
        startTimeMs: Math.max(0, Math.round(Number(startTimeMs) || 0)),
        maxRetries: 3
      });

      if (typeof onMeta === 'function') {
        onMeta({
          streamId,
          videoId,
          ...resolved.meta,
          startTimeMs: Math.max(0, Math.round(Number(startTimeMs) || 0))
        });
      }

      const reader = audioStream.getReader();
      while (true) {
        const { done, value } = await reader.read();
        if (streamId !== activeStreamId) {
          reader.cancel().catch(() => {});
          return;
        }
        if (done) break;
        if (value && value.byteLength > 0 && typeof onChunk === 'function') {
          const u8 = value instanceof Uint8Array
            ? value
            : new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
          onChunk(streamId, u8);
        }
      }

      if (streamId === activeStreamId && typeof onEnd === 'function') {
        onEnd(streamId);
      }
    } catch (err) {
      if (streamId !== activeStreamId) return;
      invalidate(videoId);
      if (typeof onError === 'function') {
        onError(streamId, (err && err.message) || String(err));
      }
    }
  }

  function destroy() {
    stopStream();
    if (potProvider && typeof potProvider.destroy === 'function') {
      potProvider.destroy();
    }
  }

  return { startStream, stopStream, prefetch, invalidate, destroy };
}

module.exports = { isValidVideoId, selectBestAudioFormat, extractTrackMeta, createSabrEngine };
