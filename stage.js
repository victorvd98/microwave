// The stage: queue → door opens → item flies in → door closes → cook (effects) → ding →
// door opens → item vanishes → door closes. Items arrive as { name, by, object, tags }.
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
    this.timers = []; this.tweens = []; this.spin = 0; this.spinTarget = 0; this.lampBase = 0.5; this.glassTarget = 1;
    this.maxQueue = 12;
    this.sfx = new Sfx();
    const { cavityCx, cavityW, cavityH, floorY, plateTopY, D, fz } = ctx;
    this.turntable = new THREE.Group(); this.turntable.position.set(cavityCx, plateTopY, ctx.cavityZ); ctx.mw.add(this.turntable);
    const bounds = new THREE.Box3(
      new THREE.Vector3(cavityCx - cavityW / 2 + 0.02, plateTopY, -D / 2 + 0.05),
      new THREE.Vector3(cavityCx + cavityW / 2 - 0.02, floorY + cavityH - 0.02, fz - 0.04));
    this.fx = new Fx({ scene: ctx.scene, camera: ctx.camera, renderer: ctx.renderer, camFx: ctx.camFx, sfx: this.sfx, bounds, cx: cavityCx, cy: ctx.cavityCy });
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
    this.spin += (this.spinTarget - this.spin) * (1 - Math.exp(-dt * 3));
    this.turntable.rotation.y += this.spin * dt;
    this.fx.update(dt);
    const lamp = this.ctx.lamp, target = this.lampBase * this.fx.lampMul;
    lamp.intensity += (target - lamp.intensity) * (1 - Math.exp(-dt * 14));
    const gm = this.ctx.glass.material; gm.opacity += (this.glassTarget - gm.opacity) * (1 - Math.exp(-dt * 5));
  }

  shadowTex() {
    if (this._st) return this._st;
    const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d');
    const gr = g.createRadialGradient(64, 64, 8, 64, 64, 64); gr.addColorStop(0, 'rgba(30,22,14,0.55)'); gr.addColorStop(1, 'rgba(30,22,14,0)');
    g.fillStyle = gr; g.fillRect(0, 0, 128, 128); return (this._st = new THREE.CanvasTexture(c));
  }

  camTo(k, dur = 1.2) {
    const f = this.ctx.camFx, from = { ...f }, to = k ? { az: 0.0, el: 0.1, dist: -2.9, tx: this.ctx.cavityCx, ty: this.ctx.cavityCy - 0.65 + 0.02 } : { az: 0, el: 0, dist: 0, tx: 0, ty: 0 };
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
    this.busy = false; this.ctx.locked = false; this.current = null; this.refreshHud();
    if (this.queue.length) this.next();
  }

  reset() {
    this.fx.reset(); this.sfx.hum(false); this.sfx.crackle(false); this.spinTarget = 0; this.lampBase = 0.5; this.glassTarget = 1;
    while (this.turntable.children.length) this.turntable.remove(this.turntable.children[0]);
    this.ctx.setDoor(0); this.ctx.setKnob('timer', 0); this.ctx.setKnob('power', 0); this.camTo(0, 0.6);
  }

  async run(job) {
    const ctx = this.ctx, fx = this.fx, sfx = this.sfx;
    this.current = job; this.status = 'Preparing'; this.refreshHud();
    let built = job.object ? { object: job.object, tags: job.tags || [] } : (job.build ? await job.build() : resolveBuilder(job.name).build());
    if (!job.object && !job.build) job.name = job.name || 'item';
    const it = prepareItem(built.object, built.limits);
    const plan = planEffects(built.tags, built.hints);

    // 1 — camera in, door open
    this.turntable.rotation.y = 0; this.spin = this.spinTarget = 0;
    this.status = 'Opening the door'; this.refreshHud();
    this.lampBase = 1.0; this.camTo(1, 1.3); ctx.setDoor(1); sfx.doorOpen(); await this.sleep(1.2);

    // 2 — item flies in
    this.turntable.add(it.anchor); it.anchor.visible = true;
    const fp = Math.max(it.size.x, it.size.z) * 1.5, sh = new THREE.Mesh(new THREE.PlaneGeometry(fp, fp), new THREE.MeshBasicMaterial({ map: this.shadowTex(), transparent: true, depthWrite: false }));
    sh.rotation.x = -Math.PI / 2; sh.position.y = 0.003; sh.renderOrder = 1; it.anchor.add(sh); it.shadow = sh;
    const from = new THREE.Vector3(0.1, 0.32, 0.95), to = new THREE.Vector3(0, 0, 0);
    await this.tween(0.75, (k) => {
      const e = ease(k); it.anchor.position.lerpVectors(from, to, e); it.anchor.position.y += Math.sin(Math.PI * k) * 0.22;
      it.anchor.scale.setScalar(0.55 + 0.45 * e); it.anchor.rotation.y = (1 - e) * 1.2;
    });
    it.anchor.scale.setScalar(1); sfx.thud(); await this.sleep(0.35);

    // 3 — door closes, microwave starts
    ctx.setDoor(0); sfx.doorClose(); await this.sleep(0.85);
    sfx.beep(); ctx.setKnob('power', 100); this.glassTarget = 0.26;
    this.status = 'Cooking'; this.refreshHud();
    this.lampBase = 2.1; this.spinTarget = 1.25; sfx.hum(true);

    // 4 — cook: timer knob counts down while the effect plan plays
    const total = plan.duration + 0.6;
    const timerRun = this.tween(total, (k) => ctx.setKnob('timer', 230 * (1 - k)));
    await fx.start(it, plan);
    await timerRun;

    // 5 — done
    sfx.hum(false); sfx.crackle(false); this.spinTarget = 0; this.lampBase = 1.0; this.glassTarget = 1;
    ctx.setKnob('power', 0); ctx.setKnob('timer', 0); sfx.ding();
    this.status = it.exploded ? 'Finished (rest in pieces)' : 'Finished'; this.refreshHud();
    await this.sleep(0.9);
    ctx.setDoor(1); sfx.doorOpen(); await this.sleep(1.1);

    // 6 — item vanishes, door closes
    fx.vanish(it); await this.sleep(1.0);
    this.turntable.remove(it.anchor);
    it.anchor.traverse((o) => { if (o.isMesh) { o.geometry.dispose(); o.material.dispose(); } });
    fx.reset(); this.lampBase = 0.5; ctx.setDoor(0); sfx.doorClose(); await this.camTo(0, 1.2);
  }

  // ── HUD + test controls ──
  buildHud() {
    const clean = new URLSearchParams(location.search).has('clean');
    const css = document.createElement('style');
    css.textContent = `
      #stageHud { position: fixed; top: 16px; left: 16px; min-width: 210px; padding: 12px 16px; border-radius: 14px; background: rgba(250,243,230,0.82);
        color: #4a3a28; font: 14px/1.35 system-ui, sans-serif; backdrop-filter: blur(6px); box-shadow: 0 6px 24px rgba(60,40,20,0.15); z-index: 5; pointer-events: none; }
      #stageHud .lbl { font-size: 11px; letter-spacing: .12em; text-transform: uppercase; color: #9a8366; }
      #stageHud .nm { font-size: 20px; font-weight: 650; text-transform: capitalize; }
      #stageHud .by { color: #7d6a52; font-size: 13px; }
      #stageHud .q { margin-top: 8px; font-size: 12px; color: #8a7558; }
      #stageCtl { position: fixed; left: 50%; bottom: 36px; transform: translateX(-50%); display: flex; gap: 8px; flex-wrap: wrap; justify-content: center; max-width: 92vw; z-index: 6; }
      #stageCtl input { padding: 9px 14px; border-radius: 999px; border: 1px solid #cdbb9c; background: rgba(255,250,240,.92); font: 14px system-ui; width: 220px; outline: none; }
      #stageCtl button { padding: 8px 14px; border-radius: 999px; border: 1px solid #cdbb9c; background: rgba(255,250,240,.85); color: #5a4630; font: 13px system-ui; cursor: pointer; }
      #stageCtl button:hover { background: #fff; }`;
    document.head.appendChild(css);
    this.hud = document.createElement('div'); this.hud.id = 'stageHud'; document.body.appendChild(this.hud);
    if (clean) { document.getElementById('hint')?.remove(); return; }
    const ctl = document.createElement('div'); ctl.id = 'stageCtl';
    const input = document.createElement('input'); input.placeholder = 'Put something in the microwave…';
    const go = () => { const v = input.value.trim(); if (v) { this.submit(v, 'you'); input.value = ''; } };
    input.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') go(); });
    ctl.appendChild(input);
    for (const n of Object.keys(builders)) { const b = document.createElement('button'); b.textContent = n; b.onclick = () => this.enqueue(n, 'you'); ctl.appendChild(b); }
    const mq = document.createElement('button'); mq.textContent = '🔊'; mq.onclick = () => { this.sfx.unlock(); mq.textContent = mq.textContent === '🔊' ? '🔇' : '🔊'; this.sfx.setMuted(mq.textContent === '🔇'); };
    const mu = document.createElement('button'); mu.textContent = this.sfx.musicOn ? '🎵' : '🎵̸'; mu.style.opacity = this.sfx.musicOn ? 1 : 0.4;
    mu.onclick = () => { this.sfx.unlock(); this.sfx.setMusic(!this.sfx.musicOn); mu.style.opacity = this.sfx.musicOn ? 1 : 0.4; };
    ctl.appendChild(mq); ctl.appendChild(mu);
    document.body.appendChild(ctl);
    document.getElementById('hint')?.remove();
  }
  // Viewer text goes to the AI server when one is connected (see client.js), else to the built-in test items.
  submit(text, by) { if (this.remote) this.remote(text, by); else this.enqueue(text, by); }
  /** short message under the HUD (status / rejections) that fades after `sec` */
  setNote(text, sec = 0) {
    this.note = text; this.refreshHud(); clearTimeout(this._noteT);
    if (sec) this._noteT = setTimeout(() => { this.note = ''; this.refreshHud(); }, sec * 1000);
  }
  refreshHud() {
    const j = this.current;
    this.hud.innerHTML = j
      ? `<div class="lbl">${this.status || 'Now cooking'}</div><div class="nm">${esc(j.name)}</div><div class="by">requested by ${esc(j.by)}</div>${this.note ? `<div class="q">${esc(this.note)}</div>` : ''}${this.queue.length ? `<div class="q">Up next: ${this.queue.slice(0, 3).map((q) => esc(q.name)).join(', ')}${this.queue.length > 3 ? ` +${this.queue.length - 3}` : ''}</div>` : ''}`
      : `<div class="lbl">Microwave</div><div class="nm">Waiting for an item</div>${this.hintText ? `<div class="by">${esc(this.hintText)}</div>` : ''}${this.queue.length ? `<div class="q">${this.queue.length} in queue</div>` : ''}${this.note ? `<div class="q">${esc(this.note)}</div>` : ''}`;
  }
}
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export function initStage(ctx) { const s = new Stage(ctx); window.stage = s; return s; }
