// The stage: queue → item drops onto the press bed → platen descends and crushes it (effects) → platen lifts →
// item vanishes. Items arrive as { name, by, object, tags }.
//
//   stage.enqueue('egg')                         // built-in test item (see items.js)
//   stage.enqueue({ name, by, object, tags })    // any Object3D + physical tags (this is what the AI will send)
import * as THREE from './three.module.js';
import { Fx, planEffects, prepareItem } from './effects.js';
import { Sfx } from './sfx.js';
import { builders, resolveBuilder } from './items.js';

const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const ease = (k) => k * k * (3 - 2 * k);

class Stage {
  constructor(ctx) {
    this.ctx = ctx; this.queue = []; this.busy = false; this.time = 0;
    this.timers = []; this.tweens = [];
    this.maxQueue = 12;
    this.sfx = new Sfx();
    const { bedTop, bedW, bedD } = ctx;
    this.bed = new THREE.Group(); this.bed.position.set(0, bedTop, 0); ctx.scene.add(this.bed);
    // particles roam a little beyond the bed; shards stay on it. Their ceiling (y max) follows the platen during a crush.
    // the platen's underside is the ceiling; splashes may fly a little past the bed's front edge before they die
    const bounds = new THREE.Box3(new THREE.Vector3(-bedW / 2 - 0.1, bedTop, -bedD / 2), new THREE.Vector3(bedW / 2 + 0.1, ctx.platRest, bedD / 2 + 0.35));
    const fragBounds = new THREE.Box3(new THREE.Vector3(-bedW / 2 + 0.05, bedTop, -bedD / 2 + 0.05), new THREE.Vector3(bedW / 2 - 0.05, ctx.platRest, bedD / 2 - 0.05));
    this.fx = new Fx({ ...ctx, sfx: this.sfx, bounds, fragBounds, cx: 0, cy: bedTop + 0.4 });
    ctx.tickHooks.push((dt) => this.tick(dt));
    this.buildHud();
    this.refreshHud();
  }

  // ── timing helpers (driven by the render loop, so they stay in sync with animation) ──
  sleep(s) { return new Promise((res) => this.timers.push({ t: this.time + s, res })); }
  tween(dur, fn) { return new Promise((res) => this.tweens.push({ e: 0, dur, fn, res })); }

  tick(dt) {
    if (this.paused) dt = 0;   // debug: freeze the whole show
    this.time += dt;
    for (const t of [...this.timers]) if (this.time >= t.t) { this.timers.splice(this.timers.indexOf(t), 1); t.res(); }
    for (const tw of [...this.tweens]) {
      tw.e += dt; const k = clamp(tw.e / tw.dur, 0, 1); tw.fn(k);
      if (k >= 1) { this.tweens.splice(this.tweens.indexOf(tw), 1); tw.res(); }
    }
    this.fx.update(dt);
  }

  shadowTex() {
    if (this._st) return this._st;
    const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d');
    const gr = g.createRadialGradient(64, 64, 8, 64, 64, 64); gr.addColorStop(0, 'rgba(30,22,14,0.55)'); gr.addColorStop(1, 'rgba(30,22,14,0)');
    g.fillStyle = gr; g.fillRect(0, 0, 128, 128); return (this._st = new THREE.CanvasTexture(c));
  }

  camTo(k, dur = 1.2) {
    const f = this.ctx.camFx, from = { ...f }, to = k ? { az: 0.0, el: 0.11, dist: -1.15, tx: 0, ty: -0.38 } : { az: 0, el: 0, dist: 0, tx: 0, ty: 0 };
    return this.tween(dur, (p) => { const e = ease(p); for (const key of Object.keys(to)) f[key] = from[key] + (to[key] - from[key]) * e; });
  }

  // ── public API ──
  enqueue(job, by = 'chat') {
    if (typeof job === 'string') job = { name: job };
    job = { by, ...job };
    if (this.queue.length >= this.maxQueue) return false;
    this.queue.push(job); this.refreshHud();
    if (!this.busy) this.next();
    return true;
  }

  async next() {
    const job = this.queue.shift(); this.refreshHud();
    if (!job) return;
    this.busy = true; this.ctx.locked = true;
    try { await this.run(job); } catch (err) { console.error('stage run failed', err); this.reset(); }
    this.sfx.silence(); this.busy = false; this.ctx.locked = false; this.current = null; this.refreshHud();
    if (this.queue.length) this.next();
  }

  reset() {
    this.fx.reset(); this.sfx.silence();
    this.bed.clear?.(); while (this.bed.children.length) this.bed.remove(this.bed.children[0]);
    const c = this.ctx; c.setPlaten(c.platRest); c.setGauge(0); c.setBeacon(false); this.fx.c.bounds.max.y = c.platRest; this.fx.c.fragBounds.max.y = c.platRest; this.camTo(0, 0.6);
  }

  async run(job) {
    const ctx = this.ctx, fx = this.fx, sfx = this.sfx;
    this.current = job; this.status = 'Preparing'; this.refreshHud();
    let built = job.object ? { object: job.object, tags: job.tags || [] } : (job.build ? await job.build() : resolveBuilder(job.name).build());
    if (!job.object && !job.build) job.name = job.name || 'item';
    const it = prepareItem(built.object, { maxDim: 1.3, maxHeight: 0.72, maxDiag: 1.45, ...(built.limits || {}) });
    const plan = planEffects(built.tags, built.hints);

    // 1 — camera in, item drops onto the bed
    this.status = 'Placing the item'; this.refreshHud();
    this.camTo(1, 1.3); this.bed.add(it.anchor); it.anchor.visible = true;
    const fp = Math.max(it.size.x, it.size.z) * 1.5, sh = new THREE.Mesh(new THREE.PlaneGeometry(fp, fp), new THREE.MeshBasicMaterial({ map: this.shadowTex(), transparent: true, depthWrite: false }));
    sh.rotation.x = -Math.PI / 2; sh.position.y = 0.003; sh.renderOrder = 1; it.anchor.add(sh); it.shadow = sh;
    // tossed in low from the camera side: the platen hangs right above the bed, so nothing can drop from the top
    const spin = Math.random() < 0.5 ? -1 : 1;
    it.anchor.position.set(0.2, 0.05, 3.2); it.anchor.rotation.set(0, 0.5 + spin * 2.4, 0);
    await this.sleep(0.4);
    await this.tween(0.7, (k) => {
      const e = 1 - (1 - k) * (1 - k);
      it.anchor.position.set(0.2 * (1 - e), 0.05 * (1 - k) + 0.18 * 4 * k * (1 - k), 3.2 * (1 - e));
      it.anchor.rotation.y = 0.5 + spin * 2.4 * (1 - e); it.anchor.rotation.x = 0.15 * Math.sin(k * Math.PI) * spin;
    });
    it.anchor.position.set(0, 0, 0); it.anchor.rotation.set(0, 0.5, 0); sfx.thud(1.3); await this.sleep(0.6);

    // 2 — the press does its thing
    this.status = 'Crushing'; this.refreshHud();
    await fx.start(it, plan);

    // 3 — done: hiss, platen is up, show the result, then the item vanishes
    sfx.silence(); sfx.hiss();
    this.status = { hard: 'Unbroken', brittle: 'Shattered', springy: 'Bounced back' }[plan.events[0].kind] || 'Flattened'; this.refreshHud();
    await this.sleep(1.8);
    fx.vanish(it); await this.sleep(1.0);
    this.bed.remove(it.anchor);
    it.anchor.traverse((o) => { if (o.isMesh) { o.geometry.dispose(); o.material.dispose(); } });
    fx.reset(); await this.camTo(0, 1.2);
  }

  // ── on-screen graphics ──
  // Default = broadcast view for OBS: purely visual, nothing clickable, no inputs. `?dev` adds the test controls
  // (text box, item buttons, sound toggles) and lets you orbit the camera.
  buildHud() {
    const dev = new URLSearchParams(location.search).has('dev');
    const css = document.createElement('style');
    css.textContent = `
      #hudNow, #hudNext, #hudCmd, #hudNote { position: fixed; pointer-events: none; z-index: 5; font-family: 'Trebuchet MS', 'Segoe UI', system-ui, sans-serif; color: #fff; transition: opacity .35s, transform .35s; }
      #hudNow { left: 36px; bottom: 96px; display: flex; max-width: 46vw; filter: drop-shadow(0 6px 14px rgba(40,22,8,.35)); }
      #hudNow .bar { width: 9px; background: #ffb347; border-radius: 5px 0 0 5px; }
      #hudNow .body { padding: 12px 24px 14px 18px; background: rgba(48,30,16,.88); border-radius: 0 12px 12px 0; min-width: 260px; }
      #hudNow .lbl { font-size: 14px; letter-spacing: .22em; text-transform: uppercase; color: #ffcf8a; font-weight: 700; }
      #hudNow .nm { font-size: 44px; line-height: 1.05; font-weight: 800; text-transform: capitalize; margin-top: 2px; overflow-wrap: anywhere; }
      #hudNow .by { font-size: 20px; color: #f0dcc0; margin-top: 4px; }
      #hudNow.idle { opacity: 0; transform: translateX(-30px); }
      #hudNext { right: 36px; top: 32px; text-align: right; max-width: 30vw; }
      #hudNext .lbl { font-size: 14px; letter-spacing: .22em; text-transform: uppercase; color: #6b4a2a; font-weight: 700; margin-bottom: 6px; }
      #hudNext .it { display: inline-block; clear: both; margin: 3px 0 0 auto; padding: 5px 14px; border-radius: 999px; background: rgba(48,30,16,.82); font-size: 20px; font-weight: 600; text-transform: capitalize; }
      #hudNext .it i { font-style: normal; color: #ffcf8a; margin-left: 8px; font-weight: 400; font-size: 16px; }
      #hudNext .more { font-size: 15px; color: #6b4a2a; margin-top: 6px; }
      #hudNext div.row { display: block; }
      #hudNext.empty { opacity: 0; }
      #hudCmd { left: 0; right: 0; bottom: 26px; text-align: center; }
      #hudCmd span { display: inline-block; padding: 10px 30px; border-radius: 999px; background: rgba(48,30,16,.88); font-size: 26px; font-weight: 700; letter-spacing: .02em; }
      #hudCmd b { color: #ffb347; }
      #hudNote { left: 0; right: 0; top: 30px; text-align: center; }
      #hudNote span { display: inline-block; padding: 8px 22px; border-radius: 12px; background: rgba(48,30,16,.85); font-size: 20px; font-weight: 600; max-width: 60vw; }
      #hudNote.off { opacity: 0; transform: translateY(-10px); }
      #stageCtl { position: fixed; left: 50%; bottom: 8px; transform: translateX(-50%); display: flex; gap: 8px; flex-wrap: wrap; justify-content: center; max-width: 92vw; z-index: 9; }
      #stageCtl input { padding: 9px 14px; border-radius: 999px; border: 1px solid #cdbb9c; background: rgba(255,250,240,.92); font: 14px system-ui; width: 220px; outline: none; }
      #stageCtl button { padding: 8px 14px; border-radius: 999px; border: 1px solid #cdbb9c; background: rgba(255,250,240,.85); color: #5a4630; font: 13px system-ui; cursor: pointer; }`;
    document.head.appendChild(css);
    const mk = (id) => { const d = document.createElement('div'); d.id = id; document.body.appendChild(d); return d; };
    this.hudNow = mk('hudNow'); this.hudNext = mk('hudNext'); this.hudCmd = mk('hudCmd'); this.hudNote = mk('hudNote');
    if (!dev) { document.getElementById('hint')?.remove(); return; }
    const ctl = document.createElement('div'); ctl.id = 'stageCtl';
    const input = document.createElement('input'); input.placeholder = 'Put something in the press…';
    const go = () => { const v = input.value.trim(); if (v) { this.submit(v, 'you'); input.value = ''; } };
    input.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') go(); });
    ctl.appendChild(input);
    for (const n of Object.keys(builders)) { const b = document.createElement('button'); b.textContent = n; b.onclick = () => this.enqueue(n, 'you'); ctl.appendChild(b); }
    const mq = document.createElement('button'); mq.textContent = '🔊'; mq.onclick = () => { this.sfx.unlock(); mq.textContent = mq.textContent === '🔊' ? '🔇' : '🔊'; this.sfx.setMuted(mq.textContent === '🔇'); };
    const mu = document.createElement('button'); mu.textContent = '🎵'; mu.style.opacity = this.sfx.musicOn ? 1 : 0.4;
    mu.onclick = () => { this.sfx.unlock(); this.sfx.setMusic(!this.sfx.musicOn); mu.style.opacity = this.sfx.musicOn ? 1 : 0.4; };
    ctl.appendChild(mq); ctl.appendChild(mu);
    document.body.appendChild(ctl);
  }
  // Viewer text goes to the AI server when one is connected (see client.js), else to the built-in test items.
  submit(text, by) { if (this.remote) this.remote(text, by); else this.enqueue(text, by); }
  setCommand(prefix) { this.cmdText = prefix ? `Type <b>${esc(prefix)} &lt;item&gt;</b> in chat to crush it` : 'Type an item in chat to crush it'; this.refreshHud(); }
  /** short message under the HUD (status / rejections) that fades after `sec` */
  setNote(text, sec = 0) {
    this.note = text; this.refreshHud(); clearTimeout(this._noteT);
    if (sec) this._noteT = setTimeout(() => { this.note = ''; this.refreshHud(); }, sec * 1000);
  }
  refreshHud() {
    const j = this.current;
    this.hudNow.className = j ? '' : 'idle';
    if (j) this.hudNow.innerHTML = `<div class="bar"></div><div class="body"><div class="lbl">${esc(this.status || 'Now crushing')}</div><div class="nm">${esc(j.name)}</div><div class="by">requested by ${esc(j.by)}</div></div>`;
    const q = this.queue;
    this.hudNext.className = q.length ? '' : 'empty';
    this.hudNext.innerHTML = q.length ? `<div class="lbl">Up next</div>${q.slice(0, 4).map((x) => `<div class="row"><span class="it">${esc(x.name)}<i>${esc(x.by)}</i></span></div>`).join('')}${q.length > 4 ? `<div class="more">+${q.length - 4} more</div>` : ''}` : '';
    this.hudCmd.innerHTML = this.cmdText ? `<span>${this.cmdText}</span>` : '';
    this.hudNote.className = this.note ? '' : 'off';
    if (this.note) this.hudNote.innerHTML = `<span>${esc(this.note)}</span>`;
  }
}
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export function initStage(ctx) { const s = new Stage(ctx); window.stage = s; return s; }
