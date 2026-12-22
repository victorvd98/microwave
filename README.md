# Microwave stream

A 3D microwave (three.js) where stream viewers name an object, an AI agent models it live, and the microwave does the rest.

## Run
```bash
npm install
ant auth login            # or: export ANTHROPIC_API_KEY=...   (never commit a key)
npm start                 # http://127.0.0.1:8123  (add ?clean for the OBS browser source)
MOCK_AI=1 npm start       # no API calls: canned items, to test the pipeline
```
Needs Node 20+ and Google Chrome (the server renders previews in headless Chrome).

## Feeding it (n8n or anything)
`POST http://127.0.0.1:8123/api/request` with `{"name": "rubber duck", "by": "viewer_name"}` (header `x-token` if `REQUEST_TOKEN` is set).
Pipeline: guard (is it a safe, small, physical object?) → cache → agent builds + previews + submits → WebSocket `/ws` → stage plays the show.

## Config (env)
`GUARD_MODEL` (claude-haiku-5-5) · `AGENT_MODEL` (claude-opus-5-5; try claude-sonnet-5-5 for cheaper) · `AGENT_EFFORT` (medium) · `FALLBACKS=0` to disable refusal fallbacks · `USER_COOLDOWN_S` (20) · `MAX_PENDING` (10) · `PORT` · `REQUEST_TOKEN` · `AGENT_MAX_TURNS`.

AI-written item code runs only inside a sandboxed, network-less iframe and comes back as plain JSON. Built items are cached in `server/cache/`.
