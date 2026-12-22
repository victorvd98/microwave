// Shared Anthropic client + request helper.
// Credentials: the SDK resolves them itself (ANTHROPIC_API_KEY, or `ant auth login`). Nothing is stored in the repo.
import Anthropic from '@anthropic-ai/sdk';

export const MODELS = {
  guard: process.env.GUARD_MODEL || 'claude-haiku-5-5',
  agent: process.env.AGENT_MODEL || 'claude-opus-5-5',
};
export const EFFORT = { guard: process.env.GUARD_EFFORT || 'low', agent: process.env.AGENT_EFFORT || 'medium' };
// Server-side fallbacks (a refusal by the primary model is retried on a fallback model). On by default for the agent.
const FALLBACKS = process.env.FALLBACKS !== '0';

let _client;
export const client = () => (_client ??= new Anthropic());

/** messages.create with refusal fallbacks when `fallbacks` is requested (and not disabled / not rejected by the API). */
export async function createMessage(params, { fallbacks = false } = {}) {
  const c = client();
  if (fallbacks && FALLBACKS && !createMessage._noFallbacks) {
    try { return await c.beta.messages.create({ ...params, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' }); }
    catch (e) {
      if (e?.status !== 400) throw e;
      createMessage._noFallbacks = true;                   // this org/model rejects it - stop trying
      console.warn('[llm] server-side fallbacks rejected, continuing without:', String(e.message).slice(0, 160));
    }
  }
  return c.messages.create(params);
}
