// Microwave stream server.
//   • serves the 3D page (static files) with the CORS headers the sandboxed iframe needs
//   • POST /api/request {name, by}   ← n8n (or anything) sends one viewer message here
//   • WS   /ws                        → the stream page receives {type:'item'|'status'|'rejected', ...}
// Pipeline per request: guard (cheap model) → cache → agent (builds + previews + submits) → broadcast.
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { Renderer } from './renderer.js';

const MOCK = process.env.MOCK_AI === '1';
const PORT = Number(process.env.PORT || 8123);
const HOST = process.env.HOST || '127.0.0.1';              // keep local; expose via a tunnel/n8n on the same machine
const TOKEN = process.env.REQUEST_TOKEN || '';              // optional shared secret for POST /api/request
const COOLDOWN_MS = Number(process.env.USER_COOLDOWN_S ?? 20) * 1000;
const MAX_PENDING = Number(process.env.MAX_PENDING || 10);
const CONCURRENCY = Number(process.env.BUILD_CONCURRENCY || 1);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CACHE_DIR = path.join(ROOT, 'server', 'cache');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml' };

const { guard } = MOCK ? { guard: null } : await import('./guard.js');
const { buildItemCode } = MOCK ? { buildItemCode: null } : await import('./agent.js');
const { mockGuard, mockAgent } = await import('./mock.js');
const runGuard = MOCK ? mockGuard : guard, runAgent = MOCK ? mockAgent : buildItemCode;

const clients = new Set();
let undelivered = [];                                       // items produced while no stage page was connected
const send = (msg) => { const s = JSON.stringify(msg); for (const c of clients) if (c.readyState === 1) c.send(s); };

// ── static files ──
const BLOCKED = /^\/(server|node_modules|\.git|\.claude)(\/|$)|(^|\/)\.[^/]|package(-lock)?\.json$/;
async function serveStatic(req, res, url) {
  let p = decodeURIComponent(url.pathname); if (p === '/') p = '/index.html';
  const file = path.join(ROOT, p);
  if (!file.startsWith(ROOT + path.sep) || BLOCKED.test(p)) { res.writeHead(404); return res.end('not found'); }
  try {
    const buf = await fs.readFile(file);
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache', 'Access-Control-Allow-Origin': '*' });
    res.end(buf);
  } catch { res.writeHead(404, { 'Access-Control-Allow-Origin': '*' }); res.end('not found'); }
}

// ── request pipeline ──
const lastByUser = new Map();
let pending = 0, active = 0; const waiting = [];
const slot = () => new Promise((r) => { const go = () => { active++; r(); }; active < CONCURRENCY ? go() : waiting.push(go); });
const release = () => { active--; waiting.shift()?.(); };

async function readCache(slug) { try { return JSON.parse(await fs.readFile(path.join(CACHE_DIR, slug + '.json'), 'utf8')); } catch { return null; } }
async function writeCache(slug, item) { await fs.mkdir(CACHE_DIR, { recursive: true }); await fs.writeFile(path.join(CACHE_DIR, slug + '.json'), JSON.stringify(item)); }

function deliver(item) { if (clients.size) send({ type: 'item', ...item }); else { undelivered.push(item); undelivered = undelivered.slice(-20); } }

async function handle(rawName, by) {
  const log = (...a) => console.log(`[${by}]`, ...a);
  try {
    send({ type: 'status', by, text: 'Checking…' });
    const g = await runGuard(rawName);
    if (!g.allowed) { log('rejected:', g.reason); return send({ type: 'rejected', by, reason: g.reason }); }
    log('allowed:', g.name);
    let item = MOCK ? null : await readCache(g.slug);
    if (item) log('cache hit');
    else {
      await slot();
      try {
        send({ type: 'status', by, name: g.name, text: `Modeling ${g.name}…` });
        const t0 = Date.now();
        item = await runAgent(g.name, (code) => renderer.render(code), (text) => send({ type: 'status', by, name: g.name, text }));
        log(`built in ${((Date.now() - t0) / 1000).toFixed(1)}s`, item.stats);
        delete item.png; if (!MOCK) await writeCache(g.slug, item);
      } finally { release(); }
    }
    deliver({ name: item.name, by, code: item.code, tags: item.tags, hints: item.hints });
  } catch (e) {
    console.error(`[${by}] failed:`, e?.status ? `${e.status} ${e.message}` : e);
    send({ type: 'rejected', by, reason: "Couldn't build that one - try another item." });
  } finally { pending--; }
}

function body(req, max = 4096) {
  return new Promise((resolve, reject) => { let n = 0; const ch = []; req.on('data', (d) => { n += d.length; if (n > max) { reject(new Error('too large')); req.destroy(); } else ch.push(d); }); req.on('end', () => resolve(Buffer.concat(ch).toString('utf8'))); req.on('error', reject); });
}
const json = (res, code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' }); res.end(JSON.stringify(obj)); };

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  if (req.method === 'OPTIONS') { res.writeHead(204, { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'content-type,x-token', 'Access-Control-Allow-Methods': 'GET,POST' }); return res.end(); }
  if (url.pathname === '/api/health') return json(res, 200, { ok: true, mock: MOCK, clients: clients.size, pending, active });
  if (url.pathname === '/api/request' && req.method === 'POST') {
    if (TOKEN && req.headers['x-token'] !== TOKEN) return json(res, 401, { error: 'bad token' });
    let d; try { d = JSON.parse(await body(req)); } catch { return json(res, 400, { error: 'bad json' }); }
    const name = String(d.name ?? '').slice(0, 80), by = String(d.by ?? 'chat').replace(/[^\w .\-@]/g, '').slice(0, 24) || 'chat';
    if (!name.trim()) return json(res, 400, { error: 'name required' });
    if (pending >= MAX_PENDING) return json(res, 429, { error: 'queue full' });
    const now = Date.now(), last = lastByUser.get(by) || 0;
    if (COOLDOWN_MS && now - last < COOLDOWN_MS) return json(res, 429, { error: 'cooldown', retry_in_s: Math.ceil((COOLDOWN_MS - (now - last)) / 1000) });
    lastByUser.set(by, now); pending++;
    handle(name, by);
    return json(res, 202, { status: 'accepted' });
  }
  if (req.method === 'GET') return serveStatic(req, res, url);
  res.writeHead(405); res.end();
});

const wss = new WebSocketServer({ noServer: true });
server.on('upgrade', (req, socket, head) => {
  if (new URL(req.url, 'http://x').pathname !== '/ws') return socket.destroy();
  wss.handleUpgrade(req, socket, head, (ws) => {
    clients.add(ws); ws.on('close', () => clients.delete(ws)); ws.on('error', () => {});
    ws.send(JSON.stringify({ type: 'hello', mock: MOCK }));
    const flush = undelivered; undelivered = []; for (const it of flush) ws.send(JSON.stringify({ type: 'item', ...it }));
  });
});

const renderer = new Renderer(`http://127.0.0.1:${PORT}`);
await new Promise((r) => server.listen(PORT, HOST, r));
console.log(`microwave server on http://${HOST}:${PORT}  ${MOCK ? '(MOCK AI - no API calls)' : '(live AI)'}`);
await renderer.start();
console.log('renderer ready');
if (!MOCK) {
  const { MODELS } = await import('./llm.js');
  console.log(`models: guard=${MODELS.guard} agent=${MODELS.agent}`);
}
process.on('SIGINT', async () => { await renderer.stop(); process.exit(0); });
