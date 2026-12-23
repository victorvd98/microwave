// Lists the model IDs your OpenAI key can use (free call). Usage: npm run models
import OpenAI from 'openai';
const list = await new OpenAI().models.list();
const ids = list.data.map((m) => m.id).filter((id) => /^(gpt|o\d|chatgpt)/.test(id) && !/(audio|realtime|tts|transcribe|image|embedding|moderation|search|codex|instruct)/.test(id)).sort();
console.log(ids.join('\n'));
