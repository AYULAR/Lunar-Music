const fs = require('node:fs');
const path = require('node:path');

const YT_REQUEST_KEY = 'O43z0dpjhgX20SCx4KAo';
const POT_HOST = 'music.youtube.com';
const POT_PAGE_PATH = '/__lunar_pot.html';
const POT_BG_PREFIX = '/__lunar_pot_bg/';

const POT_HTML = `<!doctype html>
<html>
<head><meta charset="utf-8"><title>Lunar PO</title></head>
<body>
<script type="module">
import { BotGuardClient, getChallenge } from '${POT_BG_PREFIX}exports/botguard.js';
import { WebPoMinter, createColdStartToken } from '${POT_BG_PREFIX}exports/webpo.js';
import { base64ToU8 } from '${POT_BG_PREFIX}exports/utils.js';

let minterPromise = null;
let expiresAt = 0;

async function initMinter(requestKey) {
  const challenge = await getChallenge({
    requestKey,
    fetchFunction: window.fetch.bind(window)
  });
  let interpreterJavascript = challenge.interpreterJavascript && challenge.interpreterJavascript.privateDoNotAccessOrElseSafeScriptWrappedValue;
  if (!interpreterJavascript && challenge.interpreterUrl && challenge.interpreterUrl.privateDoNotAccessOrElseTrustedResourceUrlWrappedValue) {
    const url = challenge.interpreterUrl.privateDoNotAccessOrElseTrustedResourceUrlWrappedValue;
    const resp = await fetch(url.startsWith('//') ? 'https:' + url : url);
    interpreterJavascript = await resp.text();
  }
  const { program, globalName, interpreterHash } = challenge;
  if (!interpreterJavascript) throw new Error('Missing BotGuard interpreter script');

  const scriptId = interpreterHash || 'bg-vm';
  if (!document.getElementById(scriptId)) {
    const script = document.createElement('script');
    script.type = 'text/javascript';
    script.id = scriptId;
    script.textContent = interpreterJavascript;
    document.head.appendChild(script);
  }

  const client = await BotGuardClient.create({
    globalObject: window,
    globalName,
    program
  });

  const webPoSignalOutput = [];
  const botguardResponse = await client.snapshot({ webPoSignalOutput });

  const resp = await fetch('https://jnn-pa.googleapis.com/$rpc/google.internal.waa.v1.Waa/GenerateIT', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json+protobuf',
      'x-goog-api-key': 'AIzaSyDyT5W0Jh49F30Pqqtyfdf7pDLFKLJoAnw',
      'x-user-agent': 'grpc-web-javascript/0.1'
    },
    body: JSON.stringify([requestKey, botguardResponse])
  });
  if (!resp.ok) throw new Error('GenerateIT HTTP ' + resp.status);
  const [integrityToken, estimatedTtlSecs, mintRefreshThreshold, websafeFallbackToken] = await resp.json();
  const ttl = Number(estimatedTtlSecs) || 43200;
  expiresAt = Date.now() + Math.max(60, ttl * 0.8) * 1000;

  if (!integrityToken) {
    return { minter: null, websafeFallbackToken: websafeFallbackToken || null };
  }
  const minter = await WebPoMinter.create(
    { integrityToken, estimatedTtlSecs: ttl, mintRefreshThreshold, websafeFallbackToken },
    webPoSignalOutput
  );
  return { minter, websafeFallbackToken: websafeFallbackToken || null };
}

window.__lunarPot = {
  async mint(contentBinding) {
    if (!minterPromise || Date.now() >= expiresAt) {
      minterPromise = initMinter(${JSON.stringify(YT_REQUEST_KEY)}).catch((err) => {
        minterPromise = null;
        throw err;
      });
    }
    const { minter, websafeFallbackToken } = await minterPromise;
    if (!minter) {
      const str = websafeFallbackToken || createColdStartToken(contentBinding);
      return { bytes: Array.from(base64ToU8(str)), str };
    }
    const tokenBytes = await minter.mint(contentBinding);
    const tokenStr = await minter.mintAsWebsafeString(contentBinding);
    return { bytes: Array.from(tokenBytes), str: tokenStr };
  }
};
</script>
</body>
</html>`;

/**
 * Create a lazy, minimal-overhead PO Token minter backed by an isolated
 * in-memory Electron session on `https://music.youtube.com` without loading
 * the heavy YouTube Music web app.
 */
function createPoTokenProvider({ BrowserWindow, session, net, idleDestroyMs = 90000 }) {
  let potWin = null;
  let readyPromise = null;
  let protocolInstalled = false;
  let idleTimer = null;
  let inFlight = 0;
  const tokenCache = new Map();
  const TOKEN_CACHE_TTL_MS = 30 * 60 * 1000;
  const TOKEN_CACHE_MAX = 30;

  const bgDistDir = path.resolve(path.dirname(require.resolve('bgutils-js/botguard')), '..');

  function ensureProtocol(ses) {
    if (protocolInstalled) return;
    protocolInstalled = true;
    ses.protocol.handle('https', (req) => {
      try {
        const u = new URL(req.url);
        if (u.hostname === POT_HOST && u.pathname === POT_PAGE_PATH) {
          return new Response(POT_HTML, {
            headers: { 'content-type': 'text/html; charset=utf-8' }
          });
        }
        if (u.hostname === POT_HOST && u.pathname.startsWith(POT_BG_PREFIX)) {
          const rel = u.pathname.slice(POT_BG_PREFIX.length);
          const resolved = path.resolve(bgDistDir, rel);
          if (!resolved.startsWith(bgDistDir + path.sep) || !fs.existsSync(resolved)) {
            return new Response('Not Found', { status: 404 });
          }
          return new Response(fs.readFileSync(resolved), {
            headers: { 'content-type': 'application/javascript; charset=utf-8' }
          });
        }
      } catch {
        // Fall through to network fetch
      }
      return net && typeof net.fetch === 'function' ? net.fetch(req) : fetch(req);
    });
  }

  function clearIdleTimer() {
    if (idleTimer) {
      clearTimeout(idleTimer);
      idleTimer = null;
    }
  }

  function scheduleIdleDestroy() {
    clearIdleTimer();
    if (!idleDestroyMs || idleDestroyMs <= 0) return;
    idleTimer = setTimeout(() => {
      idleTimer = null;
      if (inFlight > 0) return;
      readyPromise = null;
      if (potWin && !potWin.isDestroyed()) {
        try { potWin.destroy(); } catch { /* ignore */ }
      }
      potWin = null;
    }, idleDestroyMs);
  }

  async function ensureWindow() {
    clearIdleTimer();
    if (potWin && !potWin.isDestroyed() && readyPromise) {
      await readyPromise;
      return potWin;
    }
    const ses = session.fromPartition('direct-pot-mem', { cache: false });
    ensureProtocol(ses);
    potWin = new BrowserWindow({
      show: false,
      width: 1,
      height: 1,
      skipTaskbar: true,
      webPreferences: {
        session: ses,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false,
        backgroundThrottling: false
      }
    });
    potWin.on('closed', () => {
      potWin = null;
      readyPromise = null;
    });
    readyPromise = potWin.loadURL(`https://${POT_HOST}${POT_PAGE_PATH}`);
    await readyPromise;
    return potWin;
  }

  async function mint(contentBinding) {
    const binding = String(contentBinding || '');
    if (!binding) throw new Error('PO token contentBinding is required');
    const cached = tokenCache.get(binding);
    if (cached && cached.expiresAt > Date.now()) {
      return {
        bytes: new Uint8Array(cached.bytes),
        str: cached.str
      };
    }
    inFlight++;
    clearIdleTimer();
    try {
      const win = await ensureWindow();
      const res = await win.webContents.executeJavaScript(
        `window.__lunarPot.mint(${JSON.stringify(binding)})`
      );
      const out = {
        bytes: new Uint8Array(res.bytes),
        str: String(res.str || '')
      };
      if (out.str) {
        tokenCache.delete(binding);
        tokenCache.set(binding, {
          bytes: new Uint8Array(out.bytes),
          str: out.str,
          expiresAt: Date.now() + TOKEN_CACHE_TTL_MS
        });
        while (tokenCache.size > TOKEN_CACHE_MAX) {
          const oldest = tokenCache.keys().next().value;
          if (!oldest) break;
          tokenCache.delete(oldest);
        }
      }
      return out;
    } finally {
      inFlight = Math.max(0, inFlight - 1);
      if (inFlight === 0) scheduleIdleDestroy();
    }
  }

  async function warmUp() {
    inFlight++;
    clearIdleTimer();
    try {
      await ensureWindow();
    } finally {
      inFlight = Math.max(0, inFlight - 1);
      if (inFlight === 0) scheduleIdleDestroy();
    }
  }

  function destroy() {
    clearIdleTimer();
    tokenCache.clear();
    readyPromise = null;
    if (potWin && !potWin.isDestroyed()) {
      try { potWin.destroy(); } catch { /* ignore */ }
    }
    potWin = null;
  }

  return { mint, warmUp, destroy };
}

module.exports = { createPoTokenProvider };
