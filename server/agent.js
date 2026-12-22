// The item-building agent: a manual tool loop with two tools (preview_item / submit_item).
import { MODELS, EFFORT, createMessage } from './llm.js';
import { SYSTEM_PROMPT, TOOLS } from './prompt.js';

const MAX_TURNS = Number(process.env.AGENT_MAX_TURNS || 8);
const TAGS = new Set(['metal', 'foil', 'sealed_liquid', 'pressurized', 'explosive', 'flammable', 'meltable', 'popping', 'water_rich']);

/**
 * @param {string} name canonical, already-validated item name
 * @param {(code:string)=>Promise<{ok:boolean,error?:string,png?:string,stats?:object,warnings?:string[]}>} render
 * @param {(msg:string)=>void} onStatus
 */
export async function buildItemCode(name, render, onStatus = () => {}) {
  const messages = [{ role: 'user', content: `Build this item: ${name}\n\nStart by deciding what makes a "${name}" recognisable, then write the code and preview it.` }];
  let nudged = false, previews = 0;
  for (let turn = 0; turn < MAX_TURNS; turn++) {
    const res = await createMessage({
      model: MODELS.agent, max_tokens: 16000,
      output_config: { effort: EFFORT.agent },
      system: [{ type: 'text', text: SYSTEM_PROMPT, cache_control: { type: 'ephemeral' } }],
      tools: TOOLS, tool_choice: { type: 'auto' },
      messages,
    }, { fallbacks: true });
    if (res.stop_reason === 'refusal') throw new Error('model declined to build this item');
    messages.push({ role: 'assistant', content: res.content });
    const uses = res.content.filter((b) => b.type === 'tool_use');
    if (!uses.length) {
      if (nudged || res.stop_reason !== 'end_turn') throw new Error('agent finished without submitting an item: ' + (res.content.find((b) => b.type === 'text')?.text || '').slice(0, 200));
      nudged = true; messages.push({ role: 'user', content: 'Please call submit_item now with your best version.' }); continue;
    }
    const results = []; let submitted = null;
    for (const u of uses) {
      const code = String(u.input?.code ?? '');
      if (u.name === 'preview_item') {
        if (++previews > 5) { results.push({ type: 'tool_result', tool_use_id: u.id, is_error: true, content: 'Preview limit reached. Call submit_item with your best version now.' }); continue; }
        onStatus(`Modeling ${name} (preview ${previews})`);
        const r = await render(code);
        if (!r.ok) { results.push({ type: 'tool_result', tool_use_id: u.id, is_error: true, content: `Code error: ${r.error}` }); continue; }
        const info = `Stats: ${JSON.stringify(r.stats)}${r.warnings?.length ? `\nWarnings: ${r.warnings.join('; ')}` : ''}\nTiles: top-left front, top-right side, bottom-left back-left, bottom-right top.`;
        results.push({ type: 'tool_result', tool_use_id: u.id, content: [{ type: 'text', text: info }, { type: 'image', source: { type: 'base64', media_type: 'image/png', data: r.png } }] });
      } else if (u.name === 'submit_item') {
        const r = await render(code);
        if (!r.ok) { results.push({ type: 'tool_result', tool_use_id: u.id, is_error: true, content: `Submission failed validation: ${r.error}. Fix it and submit again.` }); continue; }
        const tags = (Array.isArray(u.input.tags) ? u.input.tags : []).filter((t) => TAGS.has(t));
        const goo = Array.isArray(u.input.goo) ? u.input.goo.slice(0, 2).filter((c) => Array.isArray(c) && c.length === 3 && c.every((v) => Number.isFinite(v))).map((c) => c.map((v) => Math.min(1, Math.max(0, v)))) : [];
        submitted = { name, code, tags, hints: goo.length ? { goo } : {}, png: r.png, stats: r.stats };
        results.push({ type: 'tool_result', tool_use_id: u.id, content: 'Accepted.' });
      } else results.push({ type: 'tool_result', tool_use_id: u.id, is_error: true, content: `Unknown tool ${u.name}` });
    }
    if (submitted) return submitted;
    messages.push({ role: 'user', content: results });
  }
  throw new Error('agent ran out of turns without a valid submission');
}
