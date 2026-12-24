// YouTube live chat → item requests. Uses the YouTube Data API v3 with a plain API key (no OAuth) on a PUBLIC live stream.
// Viewers type:  !mw rubber duck   (prefix configurable via CHAT_PREFIX; empty prefix = every chat message is a request)
// Quota note: each chat poll costs API quota units (about 5 per call as of writing; default daily quota is 10,000),
// so we never poll faster than CHAT_POLL_MS (default 15 s) even if YouTube says we may.
const API = process.env.YT_API_BASE || 'https://www.googleapis.com/youtube/v3';
import { prefixMatcher } from './chatutil.js';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function startYouTubeChat({ videoId, apiKey, prefix = '!mw', submit, pollMs = 15000, skipBacklog = true, log = console.log }) {
  let stopped = false;
  const get = async (path, params) => {
    const url = new URL(API + path); for (const [k, v] of Object.entries(params)) if (v != null && v !== '') url.searchParams.set(k, v);
    const res = await fetch(url, { headers: { 'x-goog-api-key': apiKey } });   // key in a header, not the URL, so it never shows up in logs
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { const err = new Error(data?.error?.message || `HTTP ${res.status}`); err.status = res.status; err.reason = data?.error?.errors?.[0]?.reason; throw err; }
    return data;
  };
  const match = prefixMatcher(prefix);

  (async () => {
    const seen = new Set(); let chatId = null, token = null, first = true;
    while (!stopped) {
      try {
        if (!chatId) {
          const v = await get('/videos', { part: 'liveStreamingDetails', id: videoId });
          chatId = v.items?.[0]?.liveStreamingDetails?.activeLiveChatId;
          if (!chatId) { log(`[youtube] no active live chat for video ${videoId} yet (is the stream live and public?) - retrying in 30s`); await sleep(30000); continue; }
          log('[youtube] connected to live chat'); token = null; first = true;
        }
        const d = await get('/liveChat/messages', { liveChatId: chatId, part: 'snippet,authorDetails', maxResults: 200, pageToken: token });
        token = d.nextPageToken;
        for (const m of d.items || []) {
          if (seen.has(m.id)) continue; seen.add(m.id); if (seen.size > 5000) seen.delete(seen.values().next().value);
          if (first && skipBacklog) continue;                                   // don't replay chat history after a restart
          if (m.snippet?.type !== 'textMessageEvent') continue;
          const text = match(String(m.snippet.textMessageDetails?.messageText ?? m.snippet.displayMessage ?? ''));
          if (text) submit(text, m.authorDetails?.displayName || 'viewer');
        }
        first = false;
        await sleep(Math.max(d.pollingIntervalMillis || 0, pollMs));
      } catch (e) {
        if (e.reason === 'quotaExceeded' || e.reason === 'rateLimitExceeded') { log('[youtube] API quota exceeded - pausing 10 min'); await sleep(600000); }
        else if (e.reason === 'liveChatEnded' || e.reason === 'liveChatNotFound' || e.status === 404) { log('[youtube] live chat ended or not found - re-checking in 30s'); chatId = null; await sleep(30000); }
        else if (e.status === 400 || e.status === 401 || e.reason === 'keyInvalid' || e.reason === 'forbidden' || e.status === 403) { log(`[youtube] API rejected the request: ${e.message} (check YOUTUBE_API_KEY and that "YouTube Data API v3" is enabled) - retrying in 60s`); await sleep(60000); }
        else { log('[youtube] error:', e.message, '- retrying in 30s'); await sleep(30000); }
      }
    }
  })();
  return { stop: () => { stopped = true; } };
}
