// Connects the stage to the AI server (server/server.js) over WebSocket.
// If the page is opened without that server (e.g. plain static hosting) this quietly does nothing
// and the stage keeps using its built-in test items.
import { buildItem } from './itemsandbox.js';

const stage = window.stage;
const origin = location.origin;
const wsUrl = (new URLSearchParams(location.search).get('ws')) || origin.replace(/^http/, 'ws') + '/ws';
let ws, retry = 1000, everConnected = false;

function connect() {
  try { ws = new WebSocket(wsUrl); } catch { return; }
  ws.onopen = () => { retry = 1000; };
  ws.onmessage = (e) => {
    let m; try { m = JSON.parse(e.data); } catch { return; }
    if (m.type === 'hello') {
      everConnected = true;
      stage.remote = (text, by) => fetch(origin + '/api/request', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: text, by }) })
        .then((r) => { if (r.status === 429) stage.setNote('Slow down a little - try again in a moment', 4); else if (!r.ok) stage.setNote('Request failed', 4); })
        .catch(() => stage.setNote('Server unreachable', 4));
      if (new URLSearchParams(location.search).has('clean')) stage.hintText = m.prefix ? `Type  ${m.prefix} <item>  in chat` : 'Type an item in chat';   // stream view: tell viewers how to play
      stage.setNote(m.mock ? 'AI connected (mock mode)' : 'AI connected', 3);
    } else if (m.type === 'status') {
      if (!stage.current) stage.setNote(`${m.by}: ${m.text}`);
    } else if (m.type === 'rejected') {
      stage.setNote(`${m.by}: ${m.reason}`, 6);
    } else if (m.type === 'item') {
      stage.setNote('', 0);
      stage.enqueue({
        name: m.name, by: m.by,
        build: async () => { const { object } = await buildItem(m.code, { base: origin }); return { object, tags: m.tags || [], hints: m.hints || {} }; },
      });
    }
  };
  ws.onclose = () => { stage.remote = null; if (everConnected) stage.setNote('AI server disconnected - retrying…'); setTimeout(connect, retry); retry = Math.min(retry * 1.7, 10000); };
  ws.onerror = () => ws.close();
}
if (location.protocol.startsWith('http')) connect();
