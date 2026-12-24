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
    this.sfx.silence(); this.busy = false; this.ctx.locked = false; this.current = null; this.refreshHud();
    if (this.queue.length) this.next();
  }

  reset() {
    this.fx.reset(); this.sfx.silence(); this.spinTarget = 0; this.lampBase = 0.5; this.glassTarget = 1;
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
    sfx.silence(); this.spinTarget = 0; this.lampBase = 1.0; this.glassTarget = 1;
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

  // ── on-screen graphics ──
  // Default = broadcast view for OBS: purely visual, nothing clickable, no inputs. `?dev` adds the test controls
  // (text box, item buttons, sound toggles) and lets you orbit / click the microwave.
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
    const input = document.createElement('input'); input.placeholder = 'Put something in the microwave…';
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
  setCommand(prefix) { this.cmdText = prefix ? `Type <b>${esc(prefix)} &lt;item&gt;</b> in chat to microwave it` : 'Type an item in chat to microwave it'; this.refreshHud(); }
  /** short message under the HUD (status / rejections) that fades after `sec` */
  setNote(text, sec = 0) {
    this.note = text; this.refreshHud(); clearTimeout(this._noteT);
    if (sec) this._noteT = setTimeout(() => { this.note = ''; this.refreshHud(); }, sec * 1000);
  }
  refreshHud() {
    const j = this.current;
    this.hudNow.className = j ? '' : 'idle';
    if (j) this.hudNow.innerHTML = `<div class="bar"></div><div class="body"><div class="lbl">${esc(this.status || 'Now cooking')}</div><div class="nm">${esc(j.name)}</div><div class="by">requested by ${esc(j.by)}</div></div>`;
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
