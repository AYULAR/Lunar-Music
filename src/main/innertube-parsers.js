const KIND_MAP = { song: 'song', video: 'video', album: 'album', artist: 'artist', playlist: 'playlist' };

function searchTextOf(t) {
  if (!t) return '';
  if (typeof t === 'string') return t;
  if (t.text) return t.text;
  if (Array.isArray(t.runs)) return t.runs.map((r) => r.text || '').join('');
  return '';
}

function thumbUrlOfLast(node) {
  if (!node) return '';
  const t = node.thumbnail;
  if (!t) return '';
  if (Array.isArray(t)) return (t[t.length - 1] && t[t.length - 1].url) || '';
  if (Array.isArray(t.contents)) return (t.contents[t.contents.length - 1] && t.contents[t.contents.length - 1].url) || '';
  return t.url || '';
}

function thumbUrlOf(node) {
  if (!node) return '';
  const t = node.thumbnail;
  if (!t) return '';
  if (Array.isArray(t)) return (t[0] && t[0].url) || '';
  if (Array.isArray(t.contents)) return (t.contents[0] && t.contents[0].url) || '';
  return t.url || '';
}

function payloadOf(...sources) {
  for (const s of sources) {
    if (s && s.endpoint && s.endpoint.payload) return s.endpoint.payload;
    if (s && s.payload) return s.payload;
  }
  return {};
}

function parseListItem(node) {
  let kind = KIND_MAP[node.item_type];
  if (!kind || !node.flex_columns) return null;
  const cols = node.flex_columns;
  const titleCol = cols[0] && cols[0].title;
  const payload = payloadOf(titleCol, node);
  // Library channel rows arrive typed as songs/videos but carry a channel
  // id (UC…, 24 chars) instead of an 11-char videoId — treat as artists.
  if ((kind === 'song' || kind === 'video') && !payload.videoId && payload.browseId) kind = 'artist';
  if ((kind === 'song' || kind === 'video') && /^UC[A-Za-z0-9_-]{22}$/.test(payload.videoId || '')) kind = 'artist';
  if ((kind === 'song' || kind === 'video') && /^UC[A-Za-z0-9_-]{22}$/.test(node.id || '')) kind = 'artist';
  const isPlayable = kind === 'song' || kind === 'video';
  const id = isPlayable ? (payload.videoId || node.id) : (payload.browseId || payload.videoId || node.id);
  if (!id || !searchTextOf(titleCol)) return null;
  const metaTexts = cols.slice(1).map((c) => searchTextOf(c.title)).filter(Boolean);
  const fixedText = node.fixed_columns && node.fixed_columns[0] ? searchTextOf(node.fixed_columns[0].title) : '';
  const joined = [fixedText, ...metaTexts].join(' • ');
  const duration = (joined.match(/\b\d{1,2}:\d{2}(?::\d{2})?\b/) || [''])[0];
  let artistId = '';
  let albumId = '';
  let artistName = '';
  let albumName = '';
  for (const col of cols.slice(1)) {
    for (const run of (col.title && col.title.runs) || []) {
      const bid = run.endpoint && run.endpoint.payload && run.endpoint.payload.browseId;
      if (!bid) continue;
      if (bid.startsWith('UC') && !artistId) { artistId = bid; artistName = run.text === 'null' ? '' : (run.text || ''); }
      else if (bid.startsWith('MPRE') && !albumId) { albumId = bid; albumName = run.text === 'null' ? '' : (run.text || ''); }
    }
  }
  return {
    kind, id, title: searchTextOf(titleCol),
    subtitle: metaTexts.join(' • '), duration,
    thumbnail: thumbUrlOf(node), playlistId: payload.playlistId || '',
    artistId, albumId, artistName, albumName
  };
}

function parseCardShelf(node) {
  const parts = searchTextOf(node.subtitle).split(' • ');
  let kind = (parts[0] || '').toLowerCase();
  if (kind === 'profile') kind = 'artist';
  if (!KIND_MAP[kind]) kind = 'song';
  const runPayload = (node.subtitle && node.subtitle.runs || []).map((r) => (r.endpoint && r.endpoint.payload) || {}).find((p) => p.browseId || p.videoId) || {};
  const payload = { ...payloadOf(node.title, node), ...runPayload };
  const isPlayable = kind === 'song' || kind === 'video';
  const id = isPlayable ? payload.videoId : payload.browseId;
  if (!id || !searchTextOf(node.title)) return null;
  const duration = (parts[parts.length - 1] || '').match(/^\d{1,2}:\d{2}(:\d{2})?$/) ? parts[parts.length - 1] : '';
  return {
    kind, id, title: searchTextOf(node.title), top: true,
    subtitle: parts.slice(1).join(' • '), duration,
    thumbnail: thumbUrlOf(node), playlistId: payload.playlistId || ''
  };
}

function parseTwoRowItem(node) {
  const payload = payloadOf(node, node.title);
  let kind = KIND_MAP[node.item_type] || (payload.videoId ? 'song' : 'playlist');
  if ((kind === 'song' || kind === 'video') && /^UC[A-Za-z0-9_-]{22}$/.test(payload.videoId || '')) kind = 'artist';
  if ((kind === 'song' || kind === 'video') && /^UC[A-Za-z0-9_-]{22}$/.test(node.id || '')) kind = 'artist';
  const isPlayable = kind === 'song' || kind === 'video';
  const id = isPlayable ? (payload.videoId || node.id) : (payload.browseId || payload.videoId || node.id);
  if (!id || !searchTextOf(node.title)) return null;
  const artistNames = (node.artists || []).map((a) => a.name).filter((n) => n && n !== 'null').join(', ');
  return {
    kind, id, title: searchTextOf(node.title),
    subtitle: [searchTextOf(node.subtitle), artistNames].filter(Boolean).join(' • '),
    duration: (node.duration && searchTextOf(node.duration)) || '',
    thumbnail: thumbUrlOf(node), playlistId: payload.playlistId || ''
  };
}

function parseRawTwoRowItems(data) {
  const out = [];
  const seen = new Set();
  const walk = (node) => {
    if (!node || typeof node !== 'object') return;
    const r = node.musicTwoRowItemRenderer;
    if (r) {
      const nav = r.navigationEndpoint
        || (r.title && r.title.runs && r.title.runs[0] && r.title.runs[0].navigationEndpoint)
        || {};
      const plId = (nav.watchPlaylistEndpoint && nav.watchPlaylistEndpoint.playlistId) || '';
      const browseId = (nav.browseEndpoint && nav.browseEndpoint.browseId) || '';
      const videoId = (nav.watchEndpoint && nav.watchEndpoint.videoId) || '';
      let kind = 'playlist';
      let id = plId || browseId;
      if (videoId) { kind = 'song'; id = videoId; }
      else if (browseId.startsWith('MPRE')) { kind = 'album'; id = browseId; }
      else if (browseId.startsWith('UC')) { kind = 'artist'; id = browseId; }
      const title = searchTextOf(r.title);
      const thumbs = (((r.thumbnailRenderer || {}).musicThumbnailRenderer || {}).thumbnail || {}).thumbnails || [];
      const thumbnail = thumbs.length ? thumbs[thumbs.length - 1].url || '' : '';
      if (id && title && !seen.has(`${kind}:${id}`)) {
        seen.add(`${kind}:${id}`);
        out.push({ kind, id, title, subtitle: searchTextOf(r.subtitle), duration: '', thumbnail, playlistId: plId || '' });
      }
      return;
    }
    for (const v of Object.values(node)) walk(v);
  };
  walk(data);
  return out;
}

function parseLockupView(node) {
  const meta = node.metadata || {};
  const title = searchTextOf(meta.title);
  if (!node.content_id || !title) return null;
  const ct = String(node.content_type || '').toUpperCase();
  let kind = 'video';
  if (ct === 'CHANNEL') kind = 'artist';
  else if (ct === 'PLAYLIST') kind = 'playlist';
  else if (ct !== 'VIDEO') kind = 'video';
  const rowTexts = [];
  for (const row of (meta.metadata && meta.metadata.metadata_rows) || []) {
    for (const part of row.metadata_parts || []) {
      const t = searchTextOf(part.text);
      if (t) rowTexts.push(t);
    }
  }
  let thumbnail = '';
  let bestW = 0;
  for (const img of (node.content_image && node.content_image.image) || []) {
    if (img.url && (img.width || 0) >= bestW) { bestW = img.width || 0; thumbnail = img.url; }
  }
  let duration = '';
  for (const ov of (node.content_image && node.content_image.overlays) || []) {
    for (const b of ov.badges || []) {
      const t = searchTextOf(b.text);
      if (/^\d{1,2}:\d{2}(:\d{2})?$/.test(t)) duration = t;
    }
  }
  return { kind, id: node.content_id, title, subtitle: rowTexts.join(' • '), duration, thumbnail, playlistId: '' };
}

function collectTyped(root) {
  const out = [];
  const seen = new Set();
  const visited = new Set();
  const push = (item) => {
    if (!item) return;
    const key = `${item.kind}:${item.id}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push(item);
  };
  const walk = (node) => {
    if (!node || typeof node !== 'object' || visited.has(node)) return;
    visited.add(node);
    if (Array.isArray(node)) { node.forEach(walk); return; }
    if (node.type === 'MusicCardShelf') push(parseCardShelf(node));
    else if (node.type === 'MusicResponsiveListItem') push(parseListItem(node));
    else if (node.type === 'MusicTwoRowItem') push(parseTwoRowItem(node));
    else if (node.type === 'LockupView') push(parseLockupView(node));
    Object.values(node).forEach(walk);
  };
  walk(root);
  return out;
}

function parseSections(sections) {
  if (!Array.isArray(sections)) return [];
  return sections.map((sec) => ({
    title: searchTextOf(sec.title || (sec.header && sec.header.title)) || '',
    items: collectTyped(sec).slice(0, 25)
  })).filter((sec) => sec.items.length);
}

function parseSearchAll(search) {
  const items = collectTyped(search && search.contents);
  const top = items.find((i) => i.top) || null;
  const groups = { songs: [], videos: [], albums: [], artists: [], playlists: [] };
  for (const item of items) {
    if (item === top) continue;
    if (item.kind === 'song') groups.songs.push(item);
    else if (item.kind === 'video') groups.videos.push(item);
    else if (item.kind === 'album') groups.albums.push(item);
    else if (item.kind === 'artist') groups.artists.push(item);
    else if (item.kind === 'playlist') groups.playlists.push(item);
  }
  return { top, groups };
}

function promoteExactMatch(q, data) {
  if (!data || !data.groups) return;
  const norm = (s) => String(s || '').toLowerCase().replace(/\s+/g, '');
  const tokens = String(q || '').split(/\s+/).filter(Boolean);
  if (!tokens.length) return;
  // Interpretations: whole query as title, or "<artist> <title...>" split.
  // The artist segment must match an item's artist segment exactly, so
  // generic multi-word queries are not accidentally promoted.
  const interps = [{ tp: norm(q), ap: '' }];
  if (tokens.length >= 2) interps.push({ tp: norm(tokens.slice(1).join(' ')), ap: norm(tokens[0]) });
  const score = (it) => {
    const t = norm(it && it.title);
    let bestScore = 0;
    for (const interp of interps) {
      if (!interp.tp) continue;
      let s = 0;
      if (t === interp.tp) s += 3;
      else if (t.startsWith(interp.tp)) s += 2;
      else if (t.includes(interp.tp)) s += 1;
      if (interp.ap) {
        const segs = String((it && (it.artistName || it.subtitle)) || '').split('•').map(norm);
        if (segs.includes(interp.ap)) s += 1;
      }
      if (s > bestScore) bestScore = s;
    }
    return bestScore;
  };
  let best = null;
  for (const g of ['songs', 'videos']) {
    for (const it of data.groups[g] || []) {
      const s = score(it);
      if (s >= 3 && (!best || s > best.s)) best = { it, g, s };
    }
  }
  if (!best) return;
  const topScore = data.top ? score(data.top) : -1;
  const group = data.groups[best.g];
  const rest = group.filter((x) => x.id !== best.it.id);
  if (data.top && best.s <= topScore) {
    data.groups[best.g] = [best.it, ...rest];
    return;
  }
  const oldTop = data.top;
  data.groups[best.g] = rest;
  data.top = best.it;
  if (oldTop && oldTop.id !== best.it.id) {
    const kindToGroup = { song: 'songs', video: 'videos', album: 'albums', artist: 'artists', playlist: 'playlists' };
    const g = kindToGroup[oldTop.kind];
    if (g && Array.isArray(data.groups[g]) && !data.groups[g].some((x) => x.id === oldTop.id)) {
      data.groups[g].unshift(oldTop);
    }
  }
}

function parsePlaylistPanel(panel) {
  return ((panel && panel.contents) || []).map((item) => ({
    kind: 'song',
    id: item.video_id || (item.endpoint && item.endpoint.payload && item.endpoint.payload.videoId) || '',
    title: searchTextOf(item.title),
    subtitle: [item.author || (item.artists || []).map((a) => a.name).join(', '), item.album && item.album.name].filter(Boolean).join(' • '),
    duration: (item.duration && item.duration.text) || '',
    thumbnail: thumbUrlOf(item),
    playlistId: (panel && panel.playlist_id) || ''
  })).filter((i) => i.id && i.title);
}

function headerInfo(header) {
  if (!header) return { title: '', subtitle: '', thumbnail: '', description: '' };
  const artists = (header.artists || []).map((a) => a.name).filter((n) => n && n !== 'null').join(', ');
  let description = '';
  if (header.description) {
    description = searchTextOf(header.description);
    if (!description && header.description.description) description = searchTextOf(header.description.description);
  }
  const subtitle = [artists, searchTextOf(header.subtitle)].filter(Boolean).join(' • ');
  return { title: searchTextOf(header.title), subtitle, thumbnail: thumbUrlOfLast(header), description };
}

function trackTotal(tracks) {
  let sec = 0;
  for (const t of tracks) {
    const m = String(t.duration || '').match(/^(?:(\d+):)?(\d{1,2}):(\d{2})$/);
    if (m) sec += (Number(m[1] || 0) * 3600) + (Number(m[2]) * 60) + Number(m[3]);
  }
  if (!sec) return '';
  const h = Math.floor(sec / 3600);
  const mm = String(Math.floor((sec % 3600) / 60)).padStart(2, '0');
  const ss = String(sec % 60).padStart(2, '0');
  return h ? `${h}:${mm}:${ss}` : `${Math.floor(sec / 60)}:${ss}`;
}

function runsText(runs) {
  return (runs || []).map((r) => r.text || '').join('');
}

function firstUrlDeep(node) {
  if (!node || typeof node !== 'object') return '';
  if (typeof node.url === 'string' && /^https?:/.test(node.url)) return node.url;
  for (const v of Object.values(node)) { const u = firstUrlDeep(v); if (u) return u; }
  return '';
}

function parseYtmHistoryItems(data) {
  const items = [];
  const seen = new Set();
  const walk = (node) => {
    if (!node || typeof node !== 'object') return;
    const r = node.musicResponsiveListItemRenderer;
    if (r) {
      const cols = (r.flexColumns || []).map((c) => {
        const col = c.musicResponsiveListItemFlexColumnRenderer;
        return (col && col.text && col.text.runs) || [];
      });
      const title = runsText(cols[0]);
      const runsAll = cols.flat();
      let videoId = '';
      for (const run of runsAll) {
        const ep = run.navigationEndpoint;
        if (ep && ep.watchEndpoint && ep.watchEndpoint.videoId) { videoId = ep.watchEndpoint.videoId; break; }
      }
      if (!videoId && r.overlay && r.overlay.musicItemThumbnailOverlayRenderer) {
        const play = r.overlay.musicItemThumbnailOverlayRenderer.content &&
          r.overlay.musicItemThumbnailOverlayRenderer.content.musicPlayButtonRenderer;
        const ep = play && play.navigationEndpoint;
        if (ep && ep.watchEndpoint) videoId = ep.watchEndpoint.videoId || '';
      }
      if (title && videoId && !seen.has(videoId)) {
        seen.add(videoId);
        let artistId = '', albumId = '', artistName = '', albumName = '';
        for (const run of runsAll) {
          const bid = run.navigationEndpoint && run.navigationEndpoint.browseEndpoint &&
            run.navigationEndpoint.browseEndpoint.browseId;
          if (bid && bid.startsWith('UC') && !artistId) { artistId = bid; artistName = run.text === 'null' ? '' : (run.text || ''); }
          else if (bid && bid.startsWith('MPRE') && !albumId) { albumId = bid; albumName = run.text === 'null' ? '' : (run.text || ''); }
        }
        const subtitle = cols.slice(1)
          .flatMap((c) => runsText(c).split(' • '))
          .map((s) => s.trim().replace(/^[•\s]+|[•\s]+$/g, ''))
          .filter((s) => s && !/^null$/i.test(s)).join(' • ');
        const fixed = (r.fixedColumns || []).map((c) => {
          const col = c.musicResponsiveListItemFixedColumnRenderer || c.musicResponsiveListItemFlexColumnRenderer;
          return runsText(col && col.text && col.text.runs);
        }).join('');
        let duration = fixed || (subtitle.match(/\d{1,2}:\d{2}(?::\d{2})?/) || [''])[0];
        if (!duration) {
          const findDur = (n) => {
            if (!n || typeof n !== 'object') return '';
            for (const [k, v] of Object.entries(n)) {
              if ((k === 'text' || k === 'simpleText') && typeof v === 'string' &&
                  /^\d{1,2}:\d{2}(:\d{2})?$/.test(v)) return v;
              if (v && typeof v === 'object') { const d = findDur(v); if (d) return d; }
            }
            return '';
          };
          duration = findDur(r.overlay) || findDur(r.thumbnail) || '';
        }
        let deleteToken = '';
        const menuObj = r.menu && (r.menu.musicMenuRenderer || r.menu.menuRenderer || r.menu);
        const menuItems = (menuObj && menuObj.items) || [];
        for (const miRaw of menuItems) {
          const mi = miRaw.menuNavigationItemRenderer || miRaw.menuServiceItemRenderer ||
            miRaw.toggleMenuServiceItemRenderer || miRaw;
          const svc = (mi.serviceEndpoint && mi.serviceEndpoint.feedbackEndpoint) ||
            (mi.defaultServiceEndpoint && mi.defaultServiceEndpoint.feedbackEndpoint);
          const txt = runsText(mi.text && mi.text.runs) || (mi.text && mi.text.simpleText) || '';
          const icon = mi.icon && mi.icon.iconType;
          if (svc && svc.feedbackToken &&
              (icon === 'DELETE' || /削除|Remove/i.test(txt) || svc.type === 'HISTORY_DELETE')) {
            deleteToken = svc.feedbackToken;
            break;
          }
        }
        items.push({
          kind: 'song', id: videoId, title, subtitle, duration,
          thumbnail: firstUrlDeep(r.thumbnail), playlistId: '',
          artistId, albumId, artistName, albumName, deleteToken
        });
      }
    }
    for (const v of Object.values(node)) walk(v);
  };
  walk(data);
  return items;
}

function findContinuationToken(node) {
  if (!node || typeof node !== 'object') return '';
  const cir = node.continuationItemRenderer;
  if (cir && cir.continuationEndpoint && cir.continuationEndpoint.continuationCommand &&
      cir.continuationEndpoint.continuationCommand.token) {
    return cir.continuationEndpoint.continuationCommand.token;
  }
  for (const v of Object.values(node)) {
    const t = findContinuationToken(v);
    if (t) return t;
  }
  return '';
}

function barePlaylistId(id) {
  const s = String(id || '');
  return s.startsWith('VLPL') ? s.slice(2) : s;
}

module.exports = {
  searchTextOf, thumbUrlOfLast, thumbUrlOf, payloadOf,
  parseListItem, parseCardShelf, parseTwoRowItem, parseRawTwoRowItems,
  parseLockupView, collectTyped, parseSections, parseSearchAll,
  promoteExactMatch, parsePlaylistPanel, headerInfo, trackTotal,
  runsText, firstUrlDeep, parseYtmHistoryItems, findContinuationToken,
  barePlaylistId
};
