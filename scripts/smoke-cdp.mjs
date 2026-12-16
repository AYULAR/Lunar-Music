import assert from 'node:assert/strict';
import http from 'node:http';

const port = Number(process.env.AURA_REMOTE_DEBUGGING_PORT || 9222);

function getTargets() {
  return new Promise((resolve, reject) => {
    http.get(`http://127.0.0.1:${port}/json/list`, (res) => {
      let data = '';
      res.on('data', (c) => { data += c; });
      res.on('end', () => { try { resolve(JSON.parse(data)); } catch (e) { reject(e); } });
    }).on('error', reject);
  });
}

async function waitForTargets() {
  for (let i = 0; i < 40; i++) {
    try {
      const list = await getTargets();
      const renderer = list.find((t) => (t.url || '').includes('renderer/index.html'));
      const guest = list.find((t) => (t.url || '').includes('music.youtube.com'));
      if (renderer && guest) return { renderer, guest };
    } catch {}
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`Timed out waiting for renderer & guest CDP targets on port ${port}`);
}

function connectCdp(wsUrl, name) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    let nextId = 1;
    const pending = new Map();
    const events = [];
    ws.addEventListener('open', () => {
      const send = (method, params = {}) => new Promise((res, rej) => {
        const id = nextId++;
        const timer = setTimeout(() => { pending.delete(id); rej(new Error(`${name}: ${method} timed out`)); }, 10000);
        pending.set(id, { res: (v) => { clearTimeout(timer); res(v); }, rej: (e) => { clearTimeout(timer); rej(e); } });
        ws.send(JSON.stringify({ id, method, params }));
      });
      const evalJs = async (expression) => {
        const out = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
        if (out.exceptionDetails) {
          const msg = (out.exceptionDetails.exception && (out.exceptionDetails.exception.description || out.exceptionDetails.exception.value)) || out.exceptionDetails.text;
          throw new Error(msg);
        }
        return out.result && out.result.value;
      };
      resolve({ ws, send, evalJs, events, close: () => { try { ws.close(); } catch {} } });
    });
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(String(ev.data));
      if (msg.id && pending.has(msg.id)) {
        const p = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) p.rej(new Error(msg.error.message || JSON.stringify(msg.error)));
        else p.res(msg.result);
      } else if (msg.method) events.push({ method: msg.method, params: msg.params });
    });
    ws.addEventListener('error', reject);
  });
}

(async () => {
  const { renderer, guest } = await waitForTargets();
  const rCdp = await connectCdp(renderer.webSocketDebuggerUrl, 'renderer');
  const gCdp = await connectCdp(guest.webSocketDebuggerUrl, 'guest');
  await rCdp.send('Runtime.enable');
  await gCdp.send('Runtime.enable');
  await gCdp.send('Log.enable');

  try {
    await new Promise((r) => setTimeout(r, 1200));

    const mod = await rCdp.evalJs(`(() => {
      const s = document.querySelector('script[src="renderer.js"]');
      return {
        type: s ? s.getAttribute('type') : null,
        hasApplyTheme: typeof window.applyTheme === 'function',
        hasLunarDebug: typeof window.lunarDebug === 'object'
      };
    })()`);
    assert.equal(mod.type, 'module', 'renderer.js should load as an ES module');
    assert.equal(mod.hasApplyTheme, true, 'window.applyTheme should be exposed');
    assert.equal(mod.hasLunarDebug, true, 'window.lunarDebug should be exposed');

    const settings = await rCdp.evalJs(`window.lunar.getSettings()`);
    assert.ok(settings && settings.theme, 'settings should load');

    const customQ = await rCdp.evalJs(`window.lunar.getCustomQueue()`);
    assert.ok(customQ && Array.isArray(customQ.items), 'custom queue should be an array');

    const upNext = await rCdp.evalJs(`window.lunar.getQueue('4ZUPu4n_PYU')`);
    assert.ok(upNext && upNext.ok && upNext.page && Array.isArray(upNext.page.sections), 'getQueue should return sections');

    // Settings UI smoke check
    await rCdp.evalJs(`document.getElementById('settingsBtn').click()`);
    await new Promise((r) => setTimeout(r, 400));
    const groupCount = await rCdp.evalJs(`document.querySelectorAll('#pageSections .settings-group').length`);
    assert.ok(groupCount >= 4, `expected >= 4 settings groups, got ${groupCount}`);

    // Pitch modal + SignalsmithStretch worklet smoke check
    await rCdp.evalJs(`document.getElementById('pitchBtn').click()`);
    await new Promise((r) => setTimeout(r, 200));
    const pitchModal = await rCdp.evalJs(`(() => {
      const o = document.getElementById('modalOverlay');
      return { open: !o.hidden, hasCheckbox: !!o.querySelector('input[type="checkbox"]') };
    })()`);
    assert.equal(pitchModal.open, true, 'pitch modal should open');
    assert.equal(pitchModal.hasCheckbox, true, 'pitch modal should render formant checkbox');
    await rCdp.evalJs(`document.getElementById('modalClose').click()`);

    await rCdp.evalJs(`window.lunar.setPitch(2)`);
    await new Promise((r) => setTimeout(r, 800));
    const shifted = await gCdp.evalJs(`(() => {
      var g = window.__lunarGraph;
      return g ? {
        isWorklet: typeof AudioWorkletNode !== 'undefined' && g.shifter instanceof AudioWorkletNode,
        bypassGain: g.bypass ? g.bypass.gain.value : null,
        shiftGain: g.shiftGain ? g.shiftGain.gain.value : null
      } : null;
    })()`);
    assert.ok(shifted && shifted.isWorklet, 'SignalsmithStretch AudioWorkletNode should be created');
    assert.ok(shifted.bypassGain < 0.05, `expected bypassGain < 0.05, got ${shifted.bypassGain}`);
    assert.ok(shifted.shiftGain > 0.95, `expected shiftGain > 0.95, got ${shifted.shiftGain}`);

    await rCdp.evalJs(`window.lunar.setPitch(0)`);
    await new Promise((r) => setTimeout(r, 400));
    const reset = await gCdp.evalJs(`(() => {
      var g = window.__lunarGraph;
      return g ? { bypassGain: g.bypass.gain.value, shiftGain: g.shiftGain.gain.value } : null;
    })()`);
    assert.ok(reset.bypassGain > 0.95, `expected bypassGain > 0.95 after reset, got ${reset.bypassGain}`);
    assert.ok(reset.shiftGain < 0.05, `expected shiftGain < 0.05 after reset, got ${reset.shiftGain}`);

    const rErrors = rCdp.events.filter((e) => (e.method === 'Runtime.consoleAPICalled' && e.params.type === 'error') || e.method === 'Runtime.exceptionThrown');
    assert.equal(rErrors.length, 0, `expected zero renderer console errors, got ${rErrors.length}`);

    const gErrors = gCdp.events.filter((e) =>
      (e.method === 'Runtime.consoleAPICalled' && e.params.type === 'error')
      || (e.method === 'Log.entryAdded' && /security|csp|trusted|worklet|lunar/i.test((e.params.entry && e.params.entry.text) || ''))
    );
    assert.equal(gErrors.length, 0, `expected zero guest CSP/worklet errors, got ${gErrors.length}`);

    console.log('CDP smoke check OK');
  } finally {
    await rCdp.evalJs(`window.lunar.setPitch(0)`).catch(() => {});
    rCdp.close();
    gCdp.close();
  }
  process.exit(0);
})().catch((err) => {
  console.error('CDP smoke check FAILED:', err);
  process.exit(1);
});

setTimeout(() => {
  console.error('CDP smoke check TIMED OUT');
  process.exit(1);
}, 30000);
