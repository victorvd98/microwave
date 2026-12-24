// MOCK_AI=1: no API calls. Lets you test the whole pipeline (sandbox → render → websocket → stage) without credentials.
import { GAME } from './games.js';
const MT = GAME.mock;
const LIB = {
  mug: [MT.mug, `const c=0x2f6f8f;
const body=T.lathe([[0,0],[0.36,0],[0.4,0.03],[0.42,0.5],[0.43,0.9],[0.4,0.9],[0.38,0.88],[0.37,0.1],[0,0.08]],T.ceramic(c));
const coffee=T.at(T.cyl(0.37,0.37,0.01,T.food(0x3b2314,0.9)),{y:0.78});
const handle=T.tube([[0.41,0.75,0],[0.65,0.72,0],[0.68,0.45,0],[0.44,0.2,0]],0.045,T.ceramic(c));
return T.group(body,handle,coffee);`],
  'soup can': [MT['soup can'], `const lab=T.label('SOUP',{bg:'#c8321f',fg:'#fff4dc',stripe:'#f2e6c4',font:'bold 90px sans-serif'});
const body=T.cyl(0.5,0.5,1.1,T.metal(0xd7d9de,0.3));
const wrap=T.cyl(0.505,0.505,0.8,T.matte(0xffffff,0.6,{map:lab}));
const rim=(y)=>T.at(T.torus(0.5,0.025,T.metal(0xc4c7cc,0.25)),{y,rx:Math.PI/2});
return T.group(body,T.at(wrap,{y:0}),rim(0.55),rim(-0.55));`],
  'chocolate bar': [MT['chocolate bar'], `const bar=T.box(1.1,0.12,0.55,T.food(0x4a2615,0.7),0.02);
const g=T.group(bar);
for(let i=-2;i<=2;i++)for(let j=-1;j<=1;j++){const sq=T.box(0.2,0.04,0.15,T.food(0x5a301b,0.8),0.02);g.add(T.at(sq,{x:i*0.21,z:j*0.17,y:0.08}));}
return g;`],
};
export async function mockGuard(text) {
  const t = String(text).toLowerCase().trim().replace(/[^a-z\- ]/g, '').slice(0, 40);
  if (!t || /(dog|cat|baby|person|gun|bomb)/.test(t)) return { allowed: false, reason: 'Mock guard: not allowed.' };
  return { allowed: true, name: t, slug: t.replace(/ /g, '-') };
}
export async function mockAgent(name, render, onStatus) {
  onStatus(`Modeling ${name} (mock)`);
  const hit = LIB[name] || null;
  const [tags, code] = hit || [MT.other, `const box=T.box(1,0.7,0.8,T.plastic(0xd0463b),0.06);
const lid=T.at(T.box(1.04,0.18,0.84,T.plastic(0xb8352c),0.05),{y:0.42});
const rib=T.at(T.box(0.14,0.88,0.86,T.fabric(0xf2d16b),0.01),{y:0.1});
return T.group(box,lid,rib);`];
  const r = await render(code);
  if (!r.ok) throw new Error(r.error);
  return { name, code, tags, hints: {}, png: r.png, stats: r.stats };
}
