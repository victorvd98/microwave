// Twitch chat → item requests. Reads chat anonymously over Twitch's IRC-over-WebSocket interface:
// no account, token or API key needed (read-only). Viewers type:  !mw rubber duck
import WebSocket from 'ws';
import { prefixMatcher } from './chatutil.js';

const URL_ = process.env.TWITCH_IRC_URL || 'wss://irc-ws.chat.twitch.tv:443';
const unescapeTag = (v) => v.replace(/\\s/g, ' ').replace(/\\:/g, ';').replace(/\\\\/g, '\\');
const MSG = /^(?:@(\S+) )?:([^!\s]+)![^ ]+ PRIVMSG #\S+ :(.*)$/;

export function startTwitchChat({ channel, prefix = '!mw', submit, log = console.log }) {
  channel = channel.replace(/^#/, '').trim().toLowerCase();
  const match = prefixMatcher(prefix);
  let stopped = false, backoff = 2000, ws;
  const connect = () => {
    ws = new WebSocket(URL_);
    ws.on('open', () => {
      ws.send('CAP REQ :twitch.tv/tags');                     // gives us display names
      ws.send('PASS SCHMOOPIIE');                             // placeholder password: anonymous logins are read-only
      ws.send('NICK justinfan' + Math.floor(10000 + Math.random() * 89999));
      ws.send('JOIN #' + channel);
    });
    ws.on('message', (data) => {
      for (const line of data.toString().split('\r\n')) {
        if (!line) continue;
        if (line.startsWith('PING')) { ws.send('PONG :tmi.twitch.tv'); continue; }
        if (/ 366 /.test(line)) { backoff = 2000; log(`[twitch] connected to #${channel}`); continue; }
        if (/ NOTICE /.test(line) && /(Login unsuccessful|Improperly formatted)/i.test(line)) { log('[twitch] notice:', line.slice(0, 120)); continue; }
        const m = MSG.exec(line); if (!m) continue;
        const [, tagStr = '', nick, text] = m;
        if (text.startsWith('\x01ACTION')) continue;           // /me messages
        const name = match(text); if (!name) continue;
        const tag = tagStr.split(';').find((t) => t.startsWith('display-name='));
        submit(name, (tag && unescapeTag(tag.slice(13))) || nick);
      }
    });
    ws.on('error', (e) => log('[twitch] connection error:', e.message));
    ws.on('close', () => { if (stopped) return; log(`[twitch] disconnected - reconnecting in ${backoff / 1000}s`); setTimeout(connect, backoff); backoff = Math.min(backoff * 2, 60000); });
  };
  connect();
  return { stop: () => { stopped = true; ws?.close(); } };
}
