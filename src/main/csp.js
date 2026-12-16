const AUTH_OR_CAPTCHA_RE = /(?:^|\.)(?:accounts\.google\.com|accounts\.youtube\.com)$/i;
const RECAPTCHA_RE = /(?:gstatic\.com|google\.com)\/recaptcha/i;

/**
 * Determine whether a hidden guest resource request can be safely skipped while headless.
 * Never blocks main/sub documents, media, scripts, XHR, or Google auth/captcha flows.
 */
function shouldBlockGuestResource(details, isHeadless) {
  if (!isHeadless || !details) return false;
  const type = details.resourceType;
  if (type !== 'image' && type !== 'font') return false;
  const rawUrl = String(details.url || '');
  if (!/^https?:\/\//i.test(rawUrl)) return false;
  try {
    const parsed = new URL(rawUrl);
    if (AUTH_OR_CAPTCHA_RE.test(parsed.hostname) || RECAPTCHA_RE.test(rawUrl)) {
      return false;
    }
  } catch {
    return false;
  }
  return true;
}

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
 * Chain optional adblocker `onHeadersReceived` and `onBeforeRequest` hooks
 * with `patchMusicCspHeaders` and headless resource blocking on one session.
 */
function createSessionHeadersController(opts = {}) {
  let adblockHeadersHandler = null;
  let adblockBeforeRequestHandler = null;
  const isHeadlessFn = typeof opts.isHeadless === 'function' ? opts.isHeadless : () => false;

  function setAdblockHandler(fn) {
    adblockHeadersHandler = typeof fn === 'function' ? fn : null;
  }
  function setAdblockBeforeRequestHandler(fn) {
    adblockBeforeRequestHandler = typeof fn === 'function' ? fn : null;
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
    sess.webRequest.onBeforeRequest({ urls: ['<all_urls>'] }, (details, callback) => {
      if (shouldBlockGuestResource(details, isHeadlessFn())) {
        callback({ cancel: true });
        return;
      }
      if (adblockBeforeRequestHandler) {
        adblockBeforeRequestHandler(details, callback);
      } else {
        callback({});
      }
    });
  }
  return { setAdblockHandler, setAdblockBeforeRequestHandler, install };
}

module.exports = { shouldBlockGuestResource, patchMusicCspHeaders, createSessionHeadersController };
