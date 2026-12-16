/**
 * Relax YouTube Music main-frame CSP `script-src` just enough to allow
 * `blob:` AudioWorklet module loading (and WASM execution) for SignalsmithStretch.
 */
function patchMusicCspHeaders(details, responseHeaders) {
  if (!details || details.resourceType !== 'mainFrame') return null;
  if (!/^https:\/\/music\.youtube\.com(\/|$)/.test(details.url || '')) return null;
  const srcHeaders = responseHeaders || details.responseHeaders;
  if (!srcHeaders) return null;
  const cloned = { ...srcHeaders };
  let modified = false;
  for (const [name, values] of Object.entries(cloned)) {
    if (name.toLowerCase() !== 'content-security-policy' || !Array.isArray(values)) continue;
    cloned[name] = values.map((policy) => {
      if (!/\bscript-src\b/.test(policy)) return policy;
      modified = true;
      return policy.replace(/\bscript-src\b([^;]*)/g, (_m, body) => {
        let next = body;
        if (!/\bblob:/.test(next)) next += ' blob:';
        if (!/'wasm-unsafe-eval'/.test(next) && !/'unsafe-eval'/.test(next)) next += " 'wasm-unsafe-eval'";
        return `script-src${next}`;
      });
    });
  }
  return modified ? cloned : null;
}

/**
 * Chain an optional adblocker `onHeadersReceived` hook with `patchMusicCspHeaders`
 * on a single Electron session listener slot.
 */
function createSessionHeadersController() {
  let adblockHeadersHandler = null;
  function setAdblockHandler(fn) {
    adblockHeadersHandler = typeof fn === 'function' ? fn : null;
  }
  function install(sess) {
    sess.webRequest.onHeadersReceived({ urls: ['<all_urls>'] }, (details, callback) => {
      const finish = (res) => {
        const baseHeaders = (res && res.responseHeaders) || details.responseHeaders;
        const patched = patchMusicCspHeaders(details, baseHeaders);
        if (patched) callback({ ...(res || {}), responseHeaders: patched });
        else callback(res || {});
      };
      if (adblockHeadersHandler) adblockHeadersHandler(details, finish);
      else finish({});
    });
  }
  return { setAdblockHandler, install };
}

module.exports = { patchMusicCspHeaders, createSessionHeadersController };
