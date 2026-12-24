// Launcher:  node scripts/run.mjs <game> [preset]      (see the "scripts" in package.json)
//   game:    microwave | press   (hydraulic-press works too)
//   preset:  (none) | mock | cheap | claude | stream
// Presets only set environment variables the server already understands; anything you export or put in .env
// (OPENAI_API_KEY, TWITCH_CHANNEL, ...) still applies, and explicitly exported variables win over a preset.
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const [game = 'microwave', preset = ''] = process.argv.slice(2);
const PRESETS = {
  '': {},
  mock: { MOCK_AI: '1' },
  // testing: cheapest OpenAI model, no per-user cooldown, small daily cap
  cheap: { LLM_PROVIDER: 'openai', AGENT_MAX_PREVIEWS: '2', AGENT_MAX_TURNS: '5', MAX_BUILDS_PER_DAY: '30', USER_COOLDOWN_S: '0' },
  claude: { LLM_PROVIDER: 'anthropic', GUARD_MODEL: 'claude-haiku-5-5', AGENT_MODEL: 'claude-haiku-5-5', AGENT_EFFORT: 'low', AGENT_MAX_PREVIEWS: '2', AGENT_MAX_TURNS: '5', FALLBACKS: '0', MAX_BUILDS_PER_DAY: '30', USER_COOLDOWN_S: '0' },
  // going live: better builder model for NEW items (about $0.05 each), repeats are free from the cache
  stream: { LLM_PROVIDER: 'openai', AGENT_MODEL: 'gpt-6.1-terra', AGENT_MAX_PREVIEWS: '3', AGENT_MAX_TURNS: '6', MAX_BUILDS_PER_DAY: '40' },
};
if (!(preset in PRESETS)) { console.error(`Unknown preset "${preset}". Options: ${Object.keys(PRESETS).filter(Boolean).join(', ')}`); process.exit(1); }

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const env = { ...PRESETS[preset], ...process.env, GAME: game };   // exported variables beat the preset
const child = spawn(process.execPath, ['--env-file-if-exists=.env', path.join(root, 'server', 'server.js')], { cwd: root, env, stdio: 'inherit' });
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => child.kill(sig));
child.on('exit', (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
