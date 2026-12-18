#!/usr/bin/env node
// lunarctl — command-line control for Lunar Music via its local HTTP API
// (Pear Desktop compatible /api/v1, http://127.0.0.1:26538 by default).
// Enable "APIサーバー" in Lunar Music settings first.
const args = process.argv.slice(2);
let port = Number(process.env.LUNAR_API_PORT) || 26538;
let token = String(process.env.LUNAR_API_TOKEN || '').trim();
const rest = [];
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--port' && args[i + 1]) {
    const p = Number(args[++i]);
    if (Number.isInteger(p) && p >= 1 && p <= 65535) port = p;
    continue;
  }
  if (args[i].startsWith('--port=')) {
    const p = Number(args[i].slice('--port='.length));
    if (Number.isInteger(p) && p >= 1 && p <= 65535) port = p;
    continue;
  }
  if (args[i] === '--token' && args[i + 1]) {
    token = String(args[++i]).trim();
    continue;
  }
  if (args[i].startsWith('--token=')) {
    token = args[i].slice('--token='.length).trim();
    continue;
  }
  rest.push(args[i]);
}
const [cmdRaw, ...cmdArgs] = rest;
const cmd = (cmdRaw || 'status').toLowerCase();
const BASE = `http://127.0.0.1:${port}/api/v1`;

const USAGE = `lunarctl — Lunar Music コマンドライン操作

使い方: lunarctl [--port 26538] <command> [args...]

コマンド:
  status                  再生状態を表示 (曲/アーティスト/位置/音量/シャッフル/リピート)
  now                     現在の曲情報 (JSON)
  state                   内部再生状態 (JSON)
  play | pause | toggle   再生 / 一時停止 / 再生・停止切替
  next | prev             次の曲 / 前の曲
  seek <秒>               位置へ移動 (+10 / -10 で相対移動も可)
  volume [0-100]          音量を表示 / 設定
  mute                    ミュート切替
  like | dislike          いいね / いいね解除
  shuffle                 シャッフル切替
  repeat [none|all|one]   リピートモードを表示 / 設定
  queue                   キューを表示 (カスタム + ゲスト)
  queue add <動画ID|URL|検索ワード>  キューに追加 (先頭: "queue add-next ...")
  queue clear             カスタムキューをクリア
  search <ワード>         検索して候補を表示
  play <ワード>           検索して1曲目を再生
  open                    アプリウィンドウを前面に表示

環境変数 LUNAR_API_PORT / LUNAR_API_TOKEN でも指定できます (既定 26538 / 認証なし)。`;

async function api(pathname, { method = 'GET', body } = {}) {
  let res;
  try {
    const headers = {};
    if (body) headers['Content-Type'] = 'application/json';
    if (token) headers.Authorization = `Bearer ${token}`;
    res = await fetch(BASE + pathname, {
      method,
      headers: Object.keys(headers).length ? headers : undefined,
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(10000)
    });
  } catch (err) {
    throw new Error(`Lunar Music に接続できません (${BASE})。アプリは起動していますか？設定で「APIサーバー」を有効にしていますか？\n${String(err.message || err)}`);
  }
  if (res.status === 204) return null;
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!res.ok) {
    throw new Error(`API エラー (${res.status}): ${text.slice(0, 300)}`);
  }
  return data;
}

function fmtTime(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function videoIdFrom(text) {
  const m = String(text || '').match(/(?:v=|youtu\.be\/|\/shorts\/)([A-Za-z0-9_-]{11})/);
  if (m) return m[1];
  return /^[A-Za-z0-9_-]{11}$/.test(String(text || '').trim()) ? String(text).trim() : null;
}

async function printStatus() {
  const [song, vol, rep, shf] = await Promise.all([
    api('/song'), api('/volume').catch(() => null),
    api('/repeat-mode').catch(() => null), api('/shuffle').catch(() => null)
  ]);
  if (!song) { console.log('再生中の曲はありません'); return; }
  const state = song.isPaused ? '⏸ 停止中' : '▶ 再生中';
  console.log(`${state} ${song.title} — ${song.artist}`);
  console.log(`  ${fmtTime(song.elapsedSeconds)} / ${fmtTime(song.songDuration)}` +
    (vol ? `  音量 ${vol.state}%${vol.isMuted ? ' (ミュート)' : ''}` : '') +
    (shf && shf.state != null ? `  シャッフル ${shf.state ? 'ON' : 'OFF'}` : '') +
    (rep && rep.mode ? `  リピート ${rep.mode}` : ''));
  if (song.album) console.log(`  アルバム: ${song.album}`);
  console.log(`  ${song.url || ''}`);
}

async function doSearch(query) {
  const res = await api('/search', { method: 'POST', body: { query } });
  return (res && res.results) || [];
}

async function main() {
  switch (cmd) {
    case 'help': case '-h': case '--help':
      console.log(USAGE);
      return;
    case 'status':
      await printStatus();
      return;
    case 'now': {
      const song = await api('/song');
      console.log(song ? JSON.stringify(song, null, 2) : '(再生中の曲はありません)');
      return;
    }
    case 'state': {
      const s = await api('/state');
      console.log(JSON.stringify(s, null, 2));
      return;
    }
    case 'play':
    case 'pause':
    case 'toggle':
    case 'next':
    case 'prev':
    case 'like':
    case 'dislike':
    case 'shuffle': {
      // "play <ワード>" は検索して再生 (引数ありの場合)
      if (cmd === 'play' && cmdArgs.length) {
        const q = cmdArgs.join(' ');
        const results = await doSearch(q);
        if (!results.length) { console.log(`「${q}」の検索結果がありません`); return; }
        const first = results[0];
        await api('/play-song', { method: 'POST', body: { videoId: first.videoId, playlistId: first.playlistId || '', meta: { title: first.title, subtitle: first.artist } } });
        console.log(`再生開始: ${first.title} — ${first.artist}`);
        return;
      }
      const map = { play: '/play', pause: '/pause', toggle: '/toggle-play', next: '/next', prev: '/previous', like: '/like', dislike: '/dislike', shuffle: '/shuffle' };
      await api(map[cmd], { method: 'POST', body: {} });
      await printStatus().catch(() => {});
      return;
    }
    case 'seek': {
      const raw = cmdArgs[0] || '';
      const num = Number(raw);
      if (!raw || !Number.isFinite(num)) { console.error(USAGE); process.exit(2); }
      if (raw.startsWith('+') || raw.startsWith('-')) {
        await api(raw.startsWith('-') ? '/go-back' : '/go-forward', { method: 'POST', body: { seconds: Math.abs(num) } });
      } else {
        await api('/seek-to', { method: 'POST', body: { seconds: num } });
      }
      await printStatus().catch(() => {});
      return;
    }
    case 'volume': {
      if (cmdArgs.length === 0) {
        const v = await api('/volume');
        console.log(`音量 ${v.state}%${v.isMuted ? ' (ミュート)' : ''}`);
        return;
      }
      const vol = Number(cmdArgs[0]);
      if (!Number.isFinite(vol) || vol < 0 || vol > 100) { console.error(USAGE); process.exit(2); }
      await api('/volume', { method: 'POST', body: { volume: vol } });
      const v = await api('/volume');
      console.log(`音量 ${v.state}%${v.isMuted ? ' (ミュート)' : ''}`);
      return;
    }
    case 'mute':
      await api('/toggle-mute', { method: 'POST', body: {} });
      await printStatus().catch(() => {});
      return;
    case 'repeat': {
      const cur = (await api('/repeat-mode'))?.mode || 'NONE';
      const target = (cmdArgs[0] || '').toUpperCase();
      if (!target) { console.log(`リピート ${cur}`); return; }
      const order = ['NONE', 'ALL', 'ONE'];
      if (!order.includes(target)) { console.error(USAGE); process.exit(2); }
      const diff = (order.indexOf(target) - order.indexOf(cur) + 3) % 3;
      if (diff) await api('/switch-repeat', { method: 'POST', body: { iteration: diff } });
      console.log(`リピート ${target}`);
      return;
    }
    case 'queue': {
      const sub = (cmdArgs[0] || '').toLowerCase();
      if (sub === 'add' || sub === 'add-next') {
        const targetText = cmdArgs.slice(1).join(' ').trim();
        if (!targetText) { console.error(USAGE); process.exit(2); }
        let item = null;
        const id = videoIdFrom(targetText);
        if (id) item = { videoId: id };
        else {
          const results = await doSearch(targetText);
          if (!results.length) { console.log(`「${targetText}」の検索結果がありません`); return; }
          const f = results[0];
          item = { videoId: f.videoId, title: f.title, artist: f.artist, thumbnail: f.thumbnail };
        }
        await api('/queue', { method: 'POST', body: { ...item, insertPosition: sub === 'add-next' ? 'INSERT_AFTER_CURRENT_VIDEO' : 'INSERT_AT_END' } });
        console.log(`キューに追加: ${item.title || item.videoId}`);
        return;
      }
      if (sub === 'clear') {
        await api('/queue', { method: 'DELETE', body: {} });
        console.log('カスタムキューをクリアしました');
        return;
      }
      const q = await api('/queue');
      const printItems = (label, items, markIndex) => {
        console.log(`${label} (${items.length})`);
        items.forEach((it, i) => {
          const mark = markIndex === i ? '▶' : ' ';
          console.log(` ${mark} ${i + 1}. ${it.title || '(無題)'}${it.artist ? ` — ${it.artist}` : ''}${it.duration ? ` (${it.duration})` : ''}`);
        });
      };
      if (q.customItems && q.customItems.length) printItems('カスタムキュー', q.customItems, -1);
      printItems('次の曲', q.items || [], q.currentIndex);
      return;
    }
    case 'search': {
      const q = cmdArgs.join(' ').trim();
      if (!q) { console.error(USAGE); process.exit(2); }
      const results = await doSearch(q);
      if (!results.length) { console.log('検索結果がありません'); return; }
      results.forEach((r, i) => {
        console.log(`${i + 1}. ${r.title} — ${r.artist}${r.duration ? ` (${r.duration})` : ''}  [${r.videoId}]`);
      });
      return;
    }
    case 'open':
      await api('/focus', { method: 'POST', body: {} });
      console.log('ウィンドウを表示しました');
      return;
    default:
      console.error(`不明なコマンド: ${cmd}\n`);
      console.error(USAGE);
      process.exit(2);
  }
}

main().catch((err) => {
  console.error(String((err && err.message) || err));
  process.exit(1);
});
