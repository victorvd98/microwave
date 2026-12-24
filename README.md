# Microwave stream

A 3D microwave (three.js) where stream viewers name an object, an AI agent models it live, and the microwave does the rest.

## Run
```bash
npm install
cp .env.example .env      # then put your key in .env (git-ignored). OPENAI_API_KEY=...  (or ANTHROPIC_API_KEY / `ant auth login`)
npm run cheap             # testing preset: OpenAI gpt-6-luna, 2 previews, max 30 NEW items/day, no per-user cooldown
npm run cheap:claude      # same idea on Claude Haiku
npm start                 # no caps, provider defaults (OpenAI if only OPENAI_API_KEY is set, else Claude Opus)
npm run mock              # no API calls: canned items, to test the pipeline
```
Open http://127.0.0.1:8123 in Chrome. That is the stream view (graphics only, nothing clickable); add `?dev` for the test controls (text box, item buttons, sound toggles, orbit/click the microwave). `?music=0` turns the elevator music off. `npm run stream` uses `gpt-6.1-terra` for building (about $0.05 per NEW item, noticeably better models; max 40 new items/day); repeats are free from the cache (`server/cache`). Needs Node 22.9+ and Google Chrome or Chromium (previews render in headless Chrome; set `CHROME_PATH` if it isn't found automatically). Works on macOS and Linux.

## Going live (chat)
Set `TWITCH_CHANNEL=yourchannel` in `.env` (Twitch chat is read anonymously, no key needed), or `YOUTUBE_API_KEY` + `YOUTUBE_VIDEO_ID` for YouTube. Then `npm run stream`.
Viewers type `!mw rubber duck` (change with `CHAT_PREFIX`; empty = every message). OBS: Browser Source → `http://127.0.0.1:8123/`, 1920x1080.

## Feeding it (n8n or anything)
`POST http://127.0.0.1:8123/api/request` with `{"name": "rubber duck", "by": "viewer_name"}` (header `x-token` if `REQUEST_TOKEN` is set).
Pipeline: guard (is it a safe, small, physical object?) → cache → agent builds + previews + submits → WebSocket `/ws` → stage plays the show.

## Config (env)
`LLM_PROVIDER` (openai|anthropic) · `GUARD_MODEL` / `AGENT_MODEL` (OpenAI: gpt-6-luna for both (run `npm run models` to see what your key can use); Claude: haiku-5-5 / opus-5-5) · `AGENT_EFFORT` · `FALLBACKS=0` (Claude only) · `USER_COOLDOWN_S` (20) · `MAX_PENDING` (10) · `PORT` · `REQUEST_TOKEN` · `AGENT_MAX_TURNS` · `AGENT_MAX_PREVIEWS` (5) · `MAX_BUILDS_PER_DAY` (0 = unlimited; cached items always play). The log prints an estimated cost per build.

AI-written item code runs only inside a sandboxed, network-less iframe and comes back as plain JSON. Built items are cached in `server/cache/`.
