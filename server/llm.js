// Provider selection + thin request helpers.
//   LLM_PROVIDER=openai|anthropic   (default: openai if only OPENAI_API_KEY is set, else anthropic)
// Credentials are never stored in the repo: OPENAI_API_KEY / ANTHROPIC_API_KEY (or `ant auth login`) from the environment / a git-ignored .env.
import Anthropic from '@anthropic-ai/sdk';
import OpenAI from 'openai';

export const PROVIDER = process.env.LLM_PROVIDER || (process.env.OPENAI_API_KEY && !process.env.ANTHROPIC_API_KEY ? 'openai' : 'anthropic');
const DEFAULTS = PROVIDER === 'openai' ? { guard: 'gpt-6-luna', agent: 'gpt-6-luna' } : { guard: 'claude-haiku-5-5', agent: 'claude-opus-5-5' };
export const MODELS = { guard: process.env.GUARD_MODEL || DEFAULTS.guard, agent: process.env.AGENT_MODEL || DEFAULTS.agent };
// Anthropic: effort low..max.  OpenAI (reasoning models): minimal|low|medium|high.
export const EFFORT = PROVIDER === 'openai'
  ? { guard: process.env.GUARD_EFFORT || 'minimal', agent: process.env.AGENT_EFFORT || 'low' }
  : { guard: process.env.GUARD_EFFORT || 'low', agent: process.env.AGENT_EFFORT || 'medium' };

// ── Anthropic ──
const FALLBACKS = process.env.FALLBACKS !== '0';          // refusal fallbacks (Anthropic only)
let _a; export const client = () => (_a ??= new Anthropic());
export async function createMessage(params, { fallbacks = false } = {}) {
  const c = client();
  if (fallbacks && FALLBACKS && !createMessage._noFallbacks) {
    try { return await c.beta.messages.create({ ...params, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' }); }
    catch (e) {
      if (e?.status !== 400) throw e;
      createMessage._noFallbacks = true;
      console.warn('[llm] server-side fallbacks rejected, continuing without:', String(e.message).slice(0, 160));
    }
  }
  return c.messages.create(params);
}

// ── OpenAI (Chat Completions) ──
let _o; export const openai = () => (_o ??= new OpenAI());
const effortMemo = new Map();                              // model → reasoning_effort that this model accepted ('' = omit)
/** chat.completions.create with reasoning_effort negotiation: some models reject 'minimal'/'low', or reject tools unless effort is 'none'. */
export async function oaCreate(params) {
  const want = params.reasoning_effort;
  const tries = effortMemo.has(params.model) ? [effortMemo.get(params.model)] : [...new Set([want, 'none', ''])];
  let lastErr;
  for (const eff of tries) {
    const p = { ...params }; if (eff) p.reasoning_effort = eff; else delete p.reasoning_effort;
    try { const r = await openai().chat.completions.create(p); effortMemo.set(params.model, eff || ''); if (eff !== want) console.warn(`[llm] ${params.model}: using reasoning_effort=${eff || '(default)'}`); return r; }
    catch (e) { lastErr = e; if (!(e?.status === 400 && /reasoning/i.test(String(e.message)))) throw e; }
  }
  throw lastErr;
}

export function assertCredentials() {
  if (PROVIDER === 'openai' && !process.env.OPENAI_API_KEY) {
    console.error('\nOPENAI_API_KEY is not set. Put it in a .env file (see .env.example) or export it, then restart.\n'); process.exit(1);
  }
}
