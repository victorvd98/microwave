# Chat-driven 3D shows (three.js + AI)

Stream viewers name an object, an AI agent models it live in three.js, and a physical machine deals with it. One repo, two shows that share the whole pipeline:

| Show | Command | Chat | Port | What happens to the item |
|---|---|---|---|---|
| **Microwave** | `npm run microwave` | `!mw <item>` | 8123 | sparks, explodes, melts, burns, pops... |
| **Hydraulic press** | `npm run hydraulic-press` | `!hp <item>` | 8130 | flattens, crumples, shatters, squirts, bounces back, or resists |

Both can run at the same time (different ports and chat prefixes), even on one Twitch channel.

## Run
```bash
npm install
cp .env.example .env              # then put your key in .env (git-ignored). OPENAI_API_KEY=...  (or ANTHROPIC_API_KEY / `ant auth login`)

npm run microwave                 # or: npm run hydraulic-press
npm run microwave:cheap           # testing: gpt-6-luna, 2 previews, max 30 NEW items/day, no per-user cooldown
npm run microwave:stream          # going live: gpt-6.1-terra builder (~$0.05 per NEW item), max 40 new items/day
npm run microwave:mock            # no API calls: canned items, to test the pipeline
npm run microwave:claude          # cheap preset on Claude Haiku
```
Every `microwave*` script has a `hydraulic-press*` twin (`npm run hydraulic-press:stream`, ...). The old short names (`npm start`, `npm run cheap`, `npm run stream`, `npm run mock`) still work and run the microwave.

Open http://127.0.0.1:8123 (microwave) or http://127.0.0.1:8130 (press) in Chrome. That is the stream view (graphics only, nothing clickable); add `?dev` for the test controls (text box, item buttons, sound toggles, orbit the camera). `?music=0` turns the elevator music off. Needs Node 22.9+ and Google Chrome or Chromium (previews render in headless Chrome; set `CHROME_PATH` if it isn't found automatically). Works on macOS and Linux.

## Going live (chat)
Set `TWITCH_CHANNEL=yourchannel` in `.env` (Twitch chat is read anonymously, no key needed), or `YOUTUBE_API_KEY` + `YOUTUBE_VIDEO_ID` for YouTube. Then `npm run microwave:stream` (or `hydraulic-press:stream`).
Viewers type `!mw rubber duck` / `!hp rubber duck` (override with `CHAT_PREFIX`; empty = every message). OBS: Browser Source -> the show's address above, 1920x1080, "Control audio via OBS" ticked.

## Feeding it (n8n or anything)
`POST http://127.0.0.1:<port>/api/request` with `{"name": "rubber duck", "by": "viewer_name"}` (header `x-token` if `REQUEST_TOKEN` is set).
Pipeline: guard (is it a safe, physical object that fits the show?) -> cache -> agent builds + previews + submits -> WebSocket `/ws` -> stage plays the show.

## How it is organised
- `games/<show>/` - that show's scene (`index.html`), stage sequence, effects and built-in test items.
- Project root - everything shared: `toolkit.js` (helpers the AI uses), the item sandbox, `sfx.js` (synthesised sounds + music), `client.js`, three.js.
- `server/` - the shared server. `server/games.js` holds what differs per show (physical tags, prompt wording, port, chat prefix). Pick the show with the `GAME` env var (the npm scripts do it for you).
- `server/cache/<show>/` - built items, so repeats cost nothing. Each show has its own cache because the physical tags differ.
- Adding a third show = a new `games/<id>/` folder plus an entry in `server/games.js`.

Physical tags: the microwave uses metal, foil, sealed_liquid, pressurized, explosive, flammable, meltable, popping, water_rich. The press uses one body behaviour (soft, hollow, brittle, springy, hard) plus extras (liquid, pressurized, powdery, metal).

## Config (env)
`GAME` (microwave|press) · `LLM_PROVIDER` (openai|anthropic) · `GUARD_MODEL` / `AGENT_MODEL` (OpenAI: gpt-6-luna for both by default (run `npm run models` to see what your key can use); Claude: haiku-5-5 / opus-5-5) · `AGENT_EFFORT` · `FALLBACKS=0` (Claude only) · `USER_COOLDOWN_S` (20; requests typed on the page itself skip it) · `MAX_PENDING` (10) · `PORT` · `REQUEST_TOKEN` · `AGENT_MAX_TURNS` · `AGENT_MAX_PREVIEWS` (5) · `MAX_BUILDS_PER_DAY` (0 = unlimited; cached items always play). The log prints an estimated cost per build.

AI-written item code runs only inside a sandboxed, network-less iframe and comes back as plain JSON.
