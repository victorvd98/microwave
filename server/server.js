// Stream server for the show picked by GAME (microwave | press). See server/games.js.
//   • serves the 3D page (static files) with the CORS headers the sandboxed iframe needs
//   • POST /api/request {name, by}   ← n8n (or anything) sends one viewer message here
//   • WS   /ws                        → the stream page receives {type:'item'|'status'|'rejected', ...}
// Pipeline per request: guard (cheap model) → cache → agent (builds + previews + submits) → broadcast.
import http from 'node:http';
import fs from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { Renderer } from './renderer.js';
import { GAME } from './games.js';

const MOCK = process.env.MOCK_AI === '1';
const PORT = Number(process.env.PORT || GAME.port);
const HOST = process.env.HOST || '127.0.0.1';              // keep local; expose via a tunnel/n8n on the same machine
const TOKEN = process.env.REQUEST_TOKEN || '';              // optional shared secret for POST /api/request
const COOLDOWN_MS = Number(process.env.USER_COOLDOWN_S ?? 20) * 1000;
const MAX_BUILDS_PER_DAY = Number(process.env.MAX_BUILDS_PER_DAY || 0);   // 0 = unlimited; cached items always play
const PREFIX = process.env.CHAT_PREFIX ?? GAME.prefix;
const MAX_PENDING = Number(process.env.MAX_PENDING || 10);
const CONCURRENCY = Number(process.env.BUILD_CONCURRENCY || 1);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CACHE_DIR = path.join(ROOT, 'server', 'cache', GAME.id);     // one cache per show (the physical tags differ)
const GAME_DIR = path.join(ROOT, 'games', GAME.id);
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml' };

if (GAME.id === 'microwave') {   // legacy layout: server/cache/*.json belonged to the microwave
  const legacy = path.join(ROOT, 'server', 'cache');
  try { const old = (await fs.readdir(legacy)).filter((f) => f.endsWith('.json')); if (old.length) { await fs.mkdir(CACHE_DIR, { recursive: true }); for (const f of old) await fs.rename(path.join(legacy, f), path.join(CACHE_DIR, f)); console.log(`moved ${old.length} cached items to server/cache/microwave/`); } } catch {}
}
if (!MOCK) (await import('./llm.js')).assertCredentials();
const { guard } = MOCK ? { guard: null } : await import('./guard.js');
const { buildItemCode } = MOCK ? { buildItemCode: null } : await import('./agent.js');
const { mockGuard, mockAgent } = await import('./mock.js');
const runGuard = MOCK ? mockGuard : guard, runAgent = MOCK ? mockAgent : buildItemCode;

const clients = new Set();
let undelivered = [];                                       // items produced while no stage page was connected
const send = (msg) => { const s = JSON.stringify(msg); for (const c of clients) if (c.readyState === 1) c.send(s); };

// ── static files ──
const BLOCKED = /^\/(server|scripts|node_modules|\.git|\.claude)(\/|$)|(^|\/)\.[^/]|package(-lock)?\.json$/;
async function serveStatic(req, res, url) {
  let p = decodeURIComponent(url.pathname); if (p === '/') p = '/index.html';
  if (BLOCKED.test(p) || /^\/games(\/|$)/.test(p)) { res.writeHead(404); return res.end('not found'); }
  // the show's own files (games/<id>/) win over the shared ones in the project root
  for (const base of [GAME_DIR, ROOT]) {
    const file = path.join(base, p);
    if (!file.startsWith(base + path.sep)) continue;
    try {
      const buf = await fs.readFile(file);
      res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache', 'Access-Control-Allow-Origin': '*' });
      return res.end(buf);
    } catch { /* try the next base */ }
  }
  res.writeHead(404, { 'Access-Control-Allow-Origin': '*' }); res.end('not found');
}

// ── request pipeline ──
const lastByUser = new Map();
let pending = 0, active = 0, buildsToday = 0, buildDay = '', spentToday = 0;
const today = () => new Date().toISOString().slice(0, 10); const waiting = [];
const slot = () => new Promise((r) => { const go = () => { active++; r(); }; active < CONCURRENCY ? go() : waiting.push(go); });
const release = () => { active--; waiting.shift()?.(); };

async function readCache(slug) { try { return JSON.parse(await fs.readFile(path.join(CACHE_DIR, slug + '.json'), 'utf8')); } catch { return null; } }
async function writeCache(slug, item) { await fs.mkdir(CACHE_DIR, { recursive: true }); await fs.writeFile(path.join(CACHE_DIR, slug + '.json'), JSON.stringify(item)); }

function deliver(item) { if (clients.size) send({ type: 'item', ...item }); else { undelivered.push(item); undelivered = undelivered.slice(-20); } }

// Wording variants ("a carrot", "Carrots", "the carrot!") all resolve to one cached item. The aliases file remembers
// every raw wording the guard has ever mapped to a canonical name, so a repeat of ANY phrasing skips the guard and the agent.
const ALIAS_FILE = path.join(CACHE_DIR, '_aliases.json');
let aliases = {}; try { aliases = JSON.parse(readFileSync(ALIAS_FILE, 'utf8')); } catch {}
const rawSlug = (t) => t.toLowerCase().replace(/^\s*(?:a|an|the|some|my|one|two|three)\s+/, '').replace(/[^a-z]+/g, '-').replace(/^-|-$/g, '');
const slugVariants = (slug) => { const v = [slug]; if (slug.endsWith('ies')) v.push(slug.slice(0, -3) + 'y'); else if (slug.endsWith('es')) v.push(slug.slice(0, -2)); if (slug.endsWith('s') && !slug.endsWith('ss')) v.push(slug.slice(0, -1)); return v; };
async function remember(raw, slug) { if (!raw || raw === slug || aliases[raw] === slug) return; aliases[raw] = slug; try { await fs.mkdir(CACHE_DIR, { recursive: true }); await fs.writeFile(ALIAS_FILE, JSON.stringify(aliases)); } catch {} }
async function findCached(raw) {
  for (const v of slugVariants(raw)) { const slug = aliases[v] || v; const item = await readCache(slug); if (item) return { item, slug }; }
  return null;
}

async function handle(rawName, by) {
  const log = (...a) => console.log(`[${by}]`, ...a);
  try {
    // Fast path: wording we've seen before (or an exact cached name) skips the guard call too - only guard-approved names are ever cached.
    const quick = /^[a-z][a-z \-]{1,38}[a-z]$/i.test(rawName.trim()) ? rawSlug(rawName.trim()) : '';
    const hit = !MOCK && quick ? await findCached(quick) : null;
    let item = hit?.item, g;
    if (item) g = { name: item.name, slug: hit.slug };
    else {
      send({ type: 'status', by, text: 'Checking…' });
      g = await runGuard(rawName);
      if (!g.allowed) { log('rejected:', g.reason); return send({ type: 'rejected', by, reason: g.reason }); }
      log('allowed:', g.name);
      item = MOCK ? null : await readCache(g.slug);
    }
    if (item) log('cache hit' + (hit ? ' (no AI call at all)' : ' (guard only)'));
    else {
      if (buildDay !== today()) { buildDay = today(); buildsToday = 0; spentToday = 0; }
      if (MAX_BUILDS_PER_DAY && buildsToday >= MAX_BUILDS_PER_DAY) { log('daily build cap reached'); return send({ type: 'rejected', by, reason: "Today's new-item budget is used up - try something already seen, or come back tomorrow." }); }
      buildsToday++;
      await slot();
      try {
        send({ type: 'status', by, name: g.name, text: `Modeling ${g.name}…` });
        const t0 = Date.now();
        item = await runAgent(g.name, (code) => renderer.render(code), (text) => send({ type: 'status', by, name: g.name, text }));
        spentToday += item.cost || 0;
        log(`built in ${((Date.now() - t0) / 1000).toFixed(1)}s, ~$${(item.cost || 0).toFixed(3)}${item.tokens ? ` [${item.tokens} tokens]` : ''} (today: ${buildsToday} builds, ~$${spentToday.toFixed(2)})`);
        delete item.png; delete item.cost; delete item.tokens; if (!MOCK) await writeCache(g.slug, item);
      } finally { release(); }
    }
    if (!MOCK && quick && !hit) await remember(quick, g.slug);
    deliver({ name: item.name, by, code: item.code, tags: item.tags, hints: item.hints });
  } catch (e) {
    console.error(`[${by}] failed:`, e?.status ? `${e.status} ${e.message}` : e);
    send({ type: 'rejected', by, reason: "Couldn't build that one - try another item." });
  } finally { pending--; }
}

/** Shared by POST /api/request and the YouTube chat poller. Applies sanitising, queue cap and per-user cooldown. */
function accept(rawName, rawBy, { local = false } = {}) {
  const name = String(rawName ?? '').slice(0, 80), by = String(rawBy ?? 'chat').replace(/[^\w .\-@]/g, '').slice(0, 24).trim() || 'chat';
  if (!name.trim()) return { status: 400, body: { error: 'name required' } };
  if (pending >= MAX_PENDING) return { status: 429, body: { error: 'queue full' } };
  const now = Date.now(), last = lastByUser.get(by) || 0;
  if (COOLDOWN_MS && !local && now - last < COOLDOWN_MS) return { status: 429, body: { error: 'cooldown', retry_in_s: Math.ceil((COOLDOWN_MS - (now - last)) / 1000) } };
  lastByUser.set(by, now); pending++;
  handle(name, by);
  return { status: 202, body: { status: 'accepted' } };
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
    const r = accept(d.name, d.by, { local: true });   // typed on the page itself (?dev box): no viewer cooldown; chat readers below still get it
    return json(res, r.status, r.body);
  }
  if (req.method === 'GET') return serveStatic(req, res, url);
  res.writeHead(405); res.end();
});

const wss = new WebSocketServer({ noServer: true });
server.on('upgrade', (req, socket, head) => {
  if (new URL(req.url, 'http://x').pathname !== '/ws') return socket.destroy();
  wss.handleUpgrade(req, socket, head, (ws) => {
    clients.add(ws); ws.on('close', () => clients.delete(ws)); ws.on('error', () => {});
    ws.send(JSON.stringify({ type: 'hello', mock: MOCK, prefix: PREFIX }));
    const flush = undelivered; undelivered = []; for (const it of flush) ws.send(JSON.stringify({ type: 'item', ...it }));
  });
});

const renderer = new Renderer(`http://127.0.0.1:${PORT}`);
await new Promise((r) => server.listen(PORT, HOST, r));
console.log(`${GAME.title} server on http://${HOST}:${PORT}  ${MOCK ? '(MOCK AI - no API calls)' : '(live AI)'}`);
await renderer.start();
console.log('renderer ready');
if (!MOCK) {
  const { MODELS, PROVIDER } = await import('./llm.js');
  console.log(`provider=${PROVIDER} models: guard=${MODELS.guard} agent=${MODELS.agent}`);
}
// Ctrl+C and a plain `kill` both shut down cleanly (closing the preview browser too)
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, async () => { await renderer.stop(); process.exit(0); });

if (process.env.YOUTUBE_VIDEO_ID && process.env.YOUTUBE_API_KEY) {
  const { startYouTubeChat } = await import('./youtube.js');
  startYouTubeChat({
    videoId: process.env.YOUTUBE_VIDEO_ID.trim(), apiKey: process.env.YOUTUBE_API_KEY.trim(), prefix: PREFIX,
    pollMs: Number(process.env.CHAT_POLL_MS || 15000), skipBacklog: process.env.CHAT_REPLAY !== '1',
    submit: (text, by) => { const r = accept(text, by); console.log(`[youtube] ${by}: ${text.slice(0, 40)} -> ${r.status}`); },
  });
  console.log(`youtube chat: video ${process.env.YOUTUBE_VIDEO_ID.trim()}, requests start with "${PREFIX}"`);
}

if (process.env.TWITCH_CHANNEL) {
  const { startTwitchChat } = await import('./twitch.js');
  startTwitchChat({
    channel: process.env.TWITCH_CHANNEL, prefix: PREFIX,
    submit: (text, by) => { const r = accept(text, by); console.log(`[twitch] ${by}: ${text.slice(0, 40)} -> ${r.status}`); },
  });
  console.log(`twitch chat: #${process.env.TWITCH_CHANNEL.replace(/^#/, '')}, requests start with "${PREFIX}"`);
}
if (!process.env.TWITCH_CHANNEL && !(process.env.YOUTUBE_VIDEO_ID && process.env.YOUTUBE_API_KEY)) console.log('chat: off (set TWITCH_CHANNEL in .env to read Twitch chat). You can still type in the page or POST /api/request.');
