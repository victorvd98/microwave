// The item-building agent: one provider-neutral tool loop (preview_item / submit_item) with an adapter per provider.
import { PROVIDER, MODELS, EFFORT, createMessage, oaCreate } from './llm.js';
import { SYSTEM_PROMPT, TOOLS } from './prompt.js';

const MAX_TURNS = Number(process.env.AGENT_MAX_TURNS || 8);
const MAX_PREVIEWS = Number(process.env.AGENT_MAX_PREVIEWS || 5);
const TAGS = new Set(['metal', 'foil', 'sealed_liquid', 'pressurized', 'explosive', 'flammable', 'meltable', 'popping', 'water_rich']);
// Rough list prices, $ per million tokens [input, output]. Only used for the cost estimate in the log.
const PRICE = { 'claude-opus-5-5': [4, 20], 'claude-sonnet-5-5': [2, 10], 'claude-haiku-5-5': [0.1, 0.5], 'gpt-6-luna': [0.2, 1.0], 'gpt-5.6-luna': [0.2, 1.2], 'gpt-6.1-terra': [1.0, 5.0] };
const price = () => PRICE[MODELS.agent];

// ── adapters: step() → {calls:[{id,name,input}], text, ended, refusal}; addResults([{id,text,error,png}]); nudge(text); cost ──
function anthropicAdapter(first) {
  const messages = [{ role: 'user', content: first }];
  const a = {
    cost: 0,
    async step() {
      const res = await createMessage({
        model: MODELS.agent, max_tokens: 16000, output_config: { effort: EFFORT.agent },
        system: [{ type: 'text', text: SYSTEM_PROMPT, cache_control: { type: 'ephemeral' } }],
        tools: TOOLS, tool_choice: { type: 'auto' }, messages,
      }, { fallbacks: true });
      const u = res.usage || {}, p = price();
      if (p) a.cost += (((u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) * 1.25 + (u.cache_read_input_tokens || 0) * 0.1) * p[0] + (u.output_tokens || 0) * p[1]) / 1e6;
      messages.push({ role: 'assistant', content: res.content });
      return {
        refusal: res.stop_reason === 'refusal', ended: res.stop_reason === 'end_turn',
        text: res.content.find((b) => b.type === 'text')?.text || '',
        calls: res.content.filter((b) => b.type === 'tool_use').map((b) => ({ id: b.id, name: b.name, input: b.input || {} })),
      };
    },
    addResults(rs) {
      messages.push({ role: 'user', content: rs.map((r) => ({
        type: 'tool_result', tool_use_id: r.id, ...(r.error ? { is_error: true } : {}),
        content: r.png ? [{ type: 'text', text: r.text }, { type: 'image', source: { type: 'base64', media_type: 'image/png', data: r.png } }] : r.text,
      })) });
    },
    nudge(t) { messages.push({ role: 'user', content: t }); },
  };
  return a;
}

function openaiAdapter(first) {
  const messages = [{ role: 'system', content: SYSTEM_PROMPT }, { role: 'user', content: first }];
  const tools = TOOLS.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.input_schema } }));
  const a = {
    cost: 0,
    async step() {
      const res = await oaCreate({ model: MODELS.agent, max_completion_tokens: 16000, reasoning_effort: EFFORT.agent, tools, messages });
      const u = res.usage || {}, p = price();
      a.tin = (a.tin || 0) + (u.prompt_tokens || 0); a.tout = (a.tout || 0) + (u.completion_tokens || 0);
      if (p) a.cost += ((u.prompt_tokens || 0) * p[0] + (u.completion_tokens || 0) * p[1]) / 1e6;   // completion includes reasoning tokens
      const ch = res.choices?.[0], m = ch?.message || {};
      messages.push(m.tool_calls?.length ? { role: 'assistant', content: m.content ?? null, tool_calls: m.tool_calls } : { role: 'assistant', content: m.content ?? '' });
      const calls = (m.tool_calls || []).filter((c) => c.type === 'function').map((c) => {
        let input; try { input = JSON.parse(c.function.arguments || '{}'); } catch { input = { __badjson: true }; }
        return { id: c.id, name: c.function.name, input };
      });
      return { refusal: !!m.refusal || ch?.finish_reason === 'content_filter', ended: ch?.finish_reason === 'stop', text: m.content || '', calls };
    },
    addResults(rs) {
      // Tool messages must directly follow the assistant tool_calls; images go in one user message after them.
      for (const r of rs) messages.push({ role: 'tool', tool_call_id: r.id, content: r.text });
      const pics = rs.filter((r) => r.png);
      if (pics.length) messages.push({ role: 'user', content: pics.flatMap((r) => [{ type: 'text', text: 'Preview render for the preview_item call above (2x2: front, side, back-left, top):' }, { type: 'image_url', image_url: { url: 'data:image/png;base64,' + r.png, detail: 'high' } }]) });
    },
    nudge(t) { messages.push({ role: 'user', content: t }); },
  };
  return a;
}

/**
 * @param {string} name canonical, already-validated item name
 * @param {(code:string)=>Promise<{ok:boolean,error?:string,png?:string,stats?:object,warnings?:string[]}>} render
 * @param {(msg:string)=>void} onStatus
 */
export async function buildItemCode(name, render, onStatus = () => {}) {
  const first = `Build this item: ${name}\n\nStart by deciding what makes a "${name}" recognisable, then write the code and preview it.`;
  const ad = PROVIDER === 'openai' ? openaiAdapter(first) : anthropicAdapter(first);
  let nudged = false, previews = 0;
  for (let turn = 0; turn < MAX_TURNS; turn++) {
    const r = await ad.step();
    if (r.refusal) throw new Error('model declined to build this item');
    if (!r.calls.length) {
      if (nudged || !r.ended) throw new Error('agent finished without submitting an item: ' + r.text.slice(0, 200));
      nudged = true; ad.nudge('Please call submit_item now with your best version.'); continue;
    }
    const results = []; let submitted = null;
    for (const c of r.calls) {
      const code = String(c.input?.code ?? '');
      if (c.input?.__badjson) { results.push({ id: c.id, error: true, text: 'Your tool arguments were not valid JSON. Try again.' }); continue; }
      if (c.name === 'preview_item') {
        if (++previews > MAX_PREVIEWS) { results.push({ id: c.id, error: true, text: 'Preview limit reached. Call submit_item with your best version now.' }); continue; }
        onStatus(`Modeling ${name} (preview ${previews})`);
        const v = await render(code);
        if (!v.ok) { results.push({ id: c.id, error: true, text: `Code error: ${v.error}` }); continue; }
        results.push({ id: c.id, png: v.png, text: `Stats: ${JSON.stringify(v.stats)}${v.warnings?.length ? `\nWarnings: ${v.warnings.join('; ')}` : ''}\nTiles: top-left front, top-right side, bottom-left back-left, bottom-right top.` });
      } else if (c.name === 'submit_item') {
        const v = await render(code);
        if (!v.ok) { results.push({ id: c.id, error: true, text: `Submission failed validation: ${v.error}. Fix it and submit again.` }); continue; }
        const tags = (Array.isArray(c.input.tags) ? c.input.tags : []).filter((t) => TAGS.has(t));
        const goo = Array.isArray(c.input.goo) ? c.input.goo.slice(0, 2).filter((x) => Array.isArray(x) && x.length === 3 && x.every((n) => Number.isFinite(n))).map((x) => x.map((n) => Math.min(1, Math.max(0, n)))) : [];
        submitted = { name, code, tags, hints: goo.length ? { goo } : {}, png: v.png, stats: v.stats };
        results.push({ id: c.id, text: 'Accepted.' });
      } else results.push({ id: c.id, error: true, text: `Unknown tool ${c.name}` });
    }
    if (submitted) return { ...submitted, cost: ad.cost, tokens: ad.tin != null ? `${ad.tin} in / ${ad.tout} out` : undefined };
    ad.addResults(results);
  }
  throw new Error('agent ran out of turns without a valid submission');
}
