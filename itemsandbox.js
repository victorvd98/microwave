// Parent side of the item sandbox. Untrusted code runs in an iframe with:
//   sandbox="allow-scripts"  → opaque origin: no access to this page, cookies, storage
//   CSP default-src 'none'   → no network at all (fetch/XHR/WebSocket/images are blocked)
// and only plain JSON comes back, which we turn into three.js objects with ObjectLoader
// (a data parser: it never executes code).
import * as THREE from './three.module.js';

export function buildItem(code, { timeout = 8000, base = location.origin } = {}) {
  return new Promise((resolve, reject) => {
    const iframe = document.createElement('iframe');
    iframe.setAttribute('sandbox', 'allow-scripts');
    iframe.style.cssText = 'position:fixed;width:0;height:0;border:0;visibility:hidden';
    const csp = `default-src 'none'; script-src 'unsafe-eval' ${base}; img-src data: blob:; style-src 'unsafe-inline'`;
    iframe.srcdoc = `<!doctype html><meta http-equiv="Content-Security-Policy" content="${csp}"><script type="module" src="${base}/sandbox-inner.js"><\/script>`;
    const id = Math.random().toString(36).slice(2);
    let done = false;
    const finish = (fn, v) => { if (done) return; done = true; clearTimeout(timer); removeEventListener('message', onMsg); iframe.remove(); fn(v); };
    const timer = setTimeout(() => finish(reject, new Error('item code timed out')), timeout);
    async function onMsg(e) {
      if (e.source !== iframe.contentWindow) return;
      const d = e.data || {};
      if (d.ready) return iframe.contentWindow.postMessage({ id, code }, '*');
      if (d.id !== id) return;
      if (!d.ok) return finish(reject, new Error(d.error || 'item code failed'));
      try { const object = await new THREE.ObjectLoader().parseAsync(d.json); finish(resolve, { object, stats: d.stats }); }
      catch (err) { finish(reject, err); }
    }
    addEventListener('message', onMsg);
    document.body.appendChild(iframe);
  });
}
