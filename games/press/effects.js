// Effect library for the hydraulic press: the crush handler (platen kinematics + how the item deforms, shatters,
// bursts or resists), particles (goo, dust, sparks, mist), shard physics, decals. Everything works on ANY
// Object3D, so it doesn't matter how an item was built.
import * as THREE from './three.module.js';

export const R = (a = 0, b = 1) => a + Math.random() * (b - a);
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const lerp = THREE.MathUtils.lerp;
const smooth = (x) => { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); };

// ───────────────────────── textures ─────────────────────────
function discTexture(soft) {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d');
  const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  if (soft) { gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.4, 'rgba(255,255,255,0.55)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); }
  else { gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.8, 'rgba(255,255,255,1)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); }
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}
function splatTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d'); g.fillStyle = '#fff';
  g.beginPath(); g.arc(64, 64, 30 + Math.random() * 8, 0, 7); g.fill();
  for (let i = 0; i < 12; i++) {
    const a = Math.random() * 7, d = 28 + Math.random() * 26;
    g.beginPath(); g.arc(64 + Math.cos(a) * d, 64 + Math.sin(a) * d, 3 + Math.random() * 9, 0, 7); g.fill();
  }
  return new THREE.CanvasTexture(c);
}

// ───────────────────────── particles ─────────────────────────
const VS = `
attribute float aSize; attribute float aAlpha; attribute vec3 aColor;
varying float vA; varying vec3 vC; uniform float uScale;
void main() {
  vA = aAlpha; vC = aColor;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = max(aSize * uScale / -mv.z, 0.0);
  gl_Position = projectionMatrix * mv;
}`;
const FS = `
uniform sampler2D map; varying float vA; varying vec3 vC;
void main() { vec4 t = texture2D(map, gl_PointCoord); gl_FragColor = vec4(vC, t.a * vA); }`;

class Particles {
  constructor(parent, o) {
    const max = this.max = o.max; this.n = 0;
    this.gravity = o.gravity ?? -3; this.drag = o.drag ?? 0; this.bounds = o.bounds;
    this.rest = o.restitution ?? 0.3; this.stick = !!o.stick; this.onHit = o.onHit; this.hold = !!o.hold;
    const f = (k) => new Float32Array(max * k);
    this.pos = f(3); this.vel = f(3); this.c0 = f(3); this.c1 = f(3); this.col = f(3);
    this.size = f(1); this.alpha = f(1); this.s0 = f(1); this.s1 = f(1); this.a0 = f(1);
    this.life = f(1); this.maxLife = f(1); this.gm = f(1);
    this.geo = new THREE.BufferGeometry();
    for (const [name, arr, n] of [['position', this.pos, 3], ['aColor', this.col, 3], ['aSize', this.size, 1], ['aAlpha', this.alpha, 1]]) {
      const a = new THREE.BufferAttribute(arr, n); a.setUsage(THREE.DynamicDrawUsage); this.geo.setAttribute(name, a);
    }
    this.geo.setDrawRange(0, 0);
    this.mat = new THREE.ShaderMaterial({
      uniforms: { map: { value: discTexture(o.soft ?? true) }, uScale: { value: 600 } },
      vertexShader: VS, fragmentShader: FS, transparent: true, depthWrite: false,
      blending: o.blending ?? THREE.NormalBlending,
    });
    this.points = new THREE.Points(this.geo, this.mat);
    this.points.frustumCulled = false; this.points.renderOrder = 5;
    parent.add(this.points);
  }
  emit(o) {
    if (this.n >= this.max) return;
    const i = this.n++, i3 = i * 3, p = o.pos, v = o.vel;
    this.pos[i3] = p.x; this.pos[i3 + 1] = p.y; this.pos[i3 + 2] = p.z;
    this.vel[i3] = v.x; this.vel[i3 + 1] = v.y; this.vel[i3 + 2] = v.z;
    this.c0.set(o.color[0], i3); this.c1.set(o.color[1], i3);
    this.s0[i] = o.size[0]; this.s1[i] = o.size[1]; this.a0[i] = o.alpha ?? 1;
    this.life[i] = this.maxLife[i] = o.life; this.gm[i] = o.gm ?? 1;
  }
  kill(i) {
    const l = --this.n; if (i === l) return;
    const cp3 = (a) => { for (let k = 0; k < 3; k++) a[i * 3 + k] = a[l * 3 + k]; };
    [this.pos, this.vel, this.c0, this.c1].forEach(cp3);
    for (const a of [this.s0, this.s1, this.a0, this.life, this.maxLife, this.gm]) a[i] = a[l];
  }
  clear() { this.n = 0; this.geo.setDrawRange(0, 0); }
  update(dt, scale) {
    this.mat.uniforms.uScale.value = scale;
    const b = this.bounds, g = this.gravity, dr = Math.exp(-this.drag * dt);
    const lo = b ? [b.min.x, b.min.y, b.min.z] : null, hi = b ? [b.max.x, b.max.y, b.max.z] : null;
    for (let i = 0; i < this.n;) {
      this.life[i] -= dt;
      if (this.life[i] <= 0) { this.kill(i); continue; }
      const i3 = i * 3, P = this.pos, V = this.vel;
      V[i3 + 1] += g * this.gm[i] * dt;
      V[i3] *= dr; V[i3 + 1] *= dr; V[i3 + 2] *= dr;
      P[i3] += V[i3] * dt; P[i3 + 1] += V[i3 + 1] * dt; P[i3 + 2] += V[i3 + 2] * dt;
      const t = 1 - this.life[i] / this.maxLife[i];
      let dead = false, hitN = null;
      if (b) {
        for (let a = 0; a < 3; a++) {
          const k = i3 + a;
          if (P[k] < lo[a]) {
            P[k] = lo[a];
            if (V[k] < 0) { if (this.stick) { dead = true; hitN = [0, 0, 0]; hitN[a] = 1; } else { V[k] = -V[k] * this.rest; if (a === 1) { V[i3] *= 0.8; V[i3 + 2] *= 0.8; } } }
          } else if (P[k] > hi[a]) {
            P[k] = hi[a];
            if (V[k] > 0) { if (this.stick) { dead = true; hitN = [0, 0, 0]; hitN[a] = -1; } else V[k] = -V[k] * this.rest; }
          }
        }
      }
      if (dead) {
        if (this.onHit) {
          const c = new THREE.Color(lerp(this.c0[i3], this.c1[i3], t), lerp(this.c0[i3 + 1], this.c1[i3 + 1], t), lerp(this.c0[i3 + 2], this.c1[i3 + 2], t));
          this.onHit(new THREE.Vector3(P[i3], P[i3 + 1], P[i3 + 2]), new THREE.Vector3(...hitN), c);
        }
        this.kill(i); continue;
      }
      for (let k = 0; k < 3; k++) this.col[i3 + k] = lerp(this.c0[i3 + k], this.c1[i3 + k], t);
      this.size[i] = lerp(this.s0[i], this.s1[i], t);
      this.alpha[i] = this.hold ? this.a0[i] * (t > 0.85 ? (1 - t) / 0.15 : 1) : this.a0[i] * Math.min(1, t * 10) * (1 - t);
      i++;
    }
    for (const n of ['position', 'aColor', 'aSize', 'aAlpha']) this.geo.attributes[n].needsUpdate = true;
    this.geo.setDrawRange(0, this.n);
  }
}

// ───────────────────────── item helpers ─────────────────────────
/** Fit an arbitrary Object3D into the cavity: scaled, centred, resting on y=0, materials cloned. */
export function prepareItem(object, limits = {}) {
  const root = new THREE.Group(); root.add(object);
  const box = new THREE.Box3().setFromObject(root);
  const size = box.getSize(new THREE.Vector3());
  const maxDim = Math.max(size.x, size.y, size.z) || 1;
  let s = (limits.maxDim ?? 0.72) / maxDim;
  s = Math.min(s, (limits.maxHeight ?? 0.5) / (size.y || 1));
  s = Math.min(s, (limits.maxDiag ?? 0.78) / (Math.hypot(size.x, size.z) || 1));
  object.scale.multiplyScalar(s);
  root.updateMatrixWorld(true);
  const b2 = new THREE.Box3().setFromObject(root);
  const c = b2.getCenter(new THREE.Vector3());
  object.position.set(-c.x, -b2.min.y, -c.z);
  root.updateMatrixWorld(true);
  const sz = new THREE.Box3().setFromObject(root).getSize(new THREE.Vector3());
  const anchor = new THREE.Group(); anchor.add(root);
  const mats = [], avg = new THREE.Color(0, 0, 0); let nm = 0;
  root.traverse((m) => {
    if (!m.isMesh) return;
    m.castShadow = m.receiveShadow = true;
    m.material = m.material.clone();
    const mat = m.material;
    if (mat.isMeshStandardMaterial) mat.envMapIntensity = mat.metalness > 0.5 ? 2.4 : 0.6;
    mats.push({ mat, base: mat.color.clone(), baseEm: mat.emissive ? mat.emissive.clone() : new THREE.Color(0) });
    const ac = mat.color.clone();
    if (mat.map && mat.map.image) { try { const cv = document.createElement('canvas'); cv.width = cv.height = 1; const g2 = cv.getContext('2d'); g2.drawImage(mat.map.image, 0, 0, 1, 1); const d = g2.getImageData(0, 0, 1, 1).data; ac.multiply(new THREE.Color().setRGB(d[0] / 255, d[1] / 255, d[2] / 255, THREE.SRGBColorSpace)); } catch (e) { /* tainted or video: keep plain colour */ } }
    avg.add(ac); nm++;
  });
  if (nm) avg.multiplyScalar(1 / nm);
  const it = { anchor, root, size: sz, mats, avgColor: avg, exploded: false, sampler: null };
  it.center = (v) => { v.set(0, it.size.y * 0.5 * it.root.scale.y, 0); return it.anchor.localToWorld(v); };
  return it;
}

function makeSampler(root) {
  root.updateWorldMatrix(true, true);
  const meshes = []; let total = 0;
  root.traverse((m) => {
    if (!m.isMesh || !m.geometry.attributes.position) return;
    const g = m.geometry, tris = Math.floor((g.index ? g.index.count : g.attributes.position.count) / 3);
    if (tris) { total += tris; meshes.push({ m, tris, cum: total }); }
  });
  const A = new THREE.Vector3(), B = new THREE.Vector3(), C = new THREE.Vector3();
  return {
    point() {
      const r = Math.random() * total;
      const e = meshes.find((x) => x.cum > r) || meshes[meshes.length - 1];
      if (!e) return { p: new THREE.Vector3(), n: new THREE.Vector3(0, 1, 0) };
      const g = e.m.geometry, t = Math.floor(Math.random() * e.tris);
      const ix = (k) => (g.index ? g.index.getX(t * 3 + k) : t * 3 + k);
      A.fromBufferAttribute(g.attributes.position, ix(0)); B.fromBufferAttribute(g.attributes.position, ix(1)); C.fromBufferAttribute(g.attributes.position, ix(2));
      let u = Math.random(), v = Math.random(); if (u + v > 1) { u = 1 - u; v = 1 - v; }
      const p = new THREE.Vector3().copy(A).multiplyScalar(1 - u - v).addScaledVector(B, u).addScaledVector(C, v).applyMatrix4(e.m.matrixWorld);
      const n = new THREE.Vector3().subVectors(B, A).cross(new THREE.Vector3().subVectors(C, A)).transformDirection(e.m.matrixWorld).normalize();
      return { p, n };
    },
  };
}

// ───────────────────────── effect plan (tags → how the press treats it) ─────────────────────────
/** Turn physical tags into a crush timeline. This is the "visual logic".
 *  kind (how the body deforms): hard > brittle > hollow > springy > soft (default).
 *  extras (can combine with any kind): liquid, pressurized, powdery. */
export function planEffects(tags = [], hints = {}) {
  const has = (t) => tags.includes(t);
  const kind = has('hard') ? 'hard' : has('brittle') ? 'brittle' : has('hollow') ? 'hollow' : has('springy') ? 'springy' : 'soft';
  const P = { // approach, compress, hold, release (seconds) and the platen's final height as a fraction of the item's height
    soft: { tc: 3.6, th: 1.0, minR: 0.07 }, hollow: { tc: 3.6, th: 1.0, minR: 0.1 }, springy: { tc: 3.0, th: 0.9, minR: 0.16 },
    brittle: { tc: 2.8, th: 0.8, minR: 0.07 }, hard: { tc: 2.4, th: 2.2, minR: 0.97 },
  }[kind];
  const ta = 1.5, tr = 1.5, dur = ta + P.tc + P.th + tr;
  const ev = [{
    type: 'crush', at: 0.2, dur, kind, ta, tc: P.tc, th: P.th, tr, minR: P.minR,
    liquid: has('liquid'), pressurized: has('pressurized') || has('explosive'), powdery: has('powdery'), metal: has('metal'),
    goo: hints.goo || null,
  }];
  return { duration: dur + 0.2, events: ev };
}

// ───────────────────────── the effect engine ─────────────────────────
export class Fx {
  constructor(c) {
    // c: { scene, camera, renderer, camFx, sfx, bounds: Box3, cx, cy }
    this.c = c;
    const P = c.scene;
    this.soft = new Particles(P, { max: 900, soft: true, drag: 0.6, bounds: c.bounds, restitution: 0 });
    this.glow = new Particles(P, { max: 1600, soft: true, blending: THREE.AdditiveBlending, drag: 0.2, bounds: c.bounds, restitution: 0.35 });
    this.hard = new Particles(P, { max: 800, soft: false, drag: 0.05, bounds: c.bounds, stick: true, hold: true, onHit: (p, n, col) => { if (n.y > 0.5 && Math.abs(p.x) < (c.bedW ?? 2) / 2 - 0.02 && Math.abs(p.z) < (c.bedD ?? 1.1) / 2 - 0.02) this.addDecal(p, n, col); } });   // splats only stick to the bed plate
    this.light = new THREE.PointLight(0xffffff, 0, 3.2, 1.4);
    this.light.position.set(c.cx, c.cy, 0.35); P.add(this.light);
    this.decals = []; this.frags = []; this.arcs = []; this.run = null;
    this.lampMul = 1; this.flash = 0; this.shake = 0; this.lightTarget = 0;
    // translucent dark liner on the cavity walls so glowing effects (sparks, fire) read against the white enamel
    const bb = c.bounds, sz = bb.getSize(new THREE.Vector3()).addScalar(0.03), ctr = bb.getCenter(new THREE.Vector3());
    const sm = new THREE.MeshBasicMaterial({ color: 0x07060a, transparent: true, opacity: 0, side: THREE.BackSide, depthWrite: false });
    const off = new THREE.MeshBasicMaterial({ visible: false });
    this.shadeMat = sm; this.shade = 0; this.shadeTarget = 0;
    this.shadeBox = new THREE.Mesh(new THREE.BoxGeometry(sz.x, sz.y, sz.z), [sm, sm, sm, sm, off, sm]);
    this.shadeBox.position.copy(ctr); this.shadeBox.renderOrder = 2; c.scene.add(this.shadeBox);
    this.splat = splatTexture();
    this.splatGeo = new THREE.PlaneGeometry(1, 1);
  }

  // —— running a plan ——
  start(it, plan) {
    it.sampler = makeSampler(it.root);
    return new Promise((resolve) => {
      this.run = { it, plan, t: 0, resolve };
      for (const e of plan.events) { e.started = false; e.done = false; e.s = {}; }
    });
  }

  update(dt) {
    const c = this.c;
    const fov = THREE.MathUtils.degToRad(c.camera.fov / 2);
    const scale = c.renderer.domElement.height / (2 * Math.tan(fov));
    this.lampMul = 1; this.lightTarget = 0; this.shadeTarget = 0;
    if (this.run) {
      const run = this.run, it = run.it; run.t += dt;
      for (const e of run.plan.events) {
        if (!e.started && run.t >= e.at) { e.started = true; H[e.type]?.start?.(this, e, it); }
        if (e.started && !e.done) {
          const k = clamp((run.t - e.at) / Math.max(e.dur, 1e-3), 0, 1);
          H[e.type]?.update?.(this, e, k, dt, it);
          if (run.t >= e.at + e.dur) { e.done = true; H[e.type]?.end?.(this, e, it); }
        }
      }
      if (run.t >= run.plan.duration + 0.6) { this.run = null; run.resolve(); }
    }
    this.soft.update(dt, scale); this.glow.update(dt, scale); this.hard.update(dt, scale);
    this.updateFrags(dt); this.updateDecals(dt);
    this.shade += (this.shadeTarget - this.shade) * (1 - Math.exp(-dt * 6)); this.shadeMat.opacity = this.shade;
    this.flash = Math.max(0, this.flash - dt * 4);
    this.light.intensity = Math.max(this.lightTarget, this.flash * 14);
    this.shake *= Math.exp(-dt * 5);
    c.camFx.jx = (Math.random() - 0.5) * this.shake; c.camFx.jy = (Math.random() - 0.5) * this.shake;
  }

  // —— helpers used by handlers ——
  rnd(v) { return v.set(R(-1, 1), R(-1, 1), R(-1, 1)); }
  makeArc() {
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(14 * 3), 3));
    const l = new THREE.Line(g, new THREE.LineBasicMaterial({ color: 0xcfe0ff, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false }));
    l.frustumCulled = false; l.renderOrder = 6; this.c.scene.add(l); return l;
  }
  wallPoint() {
    const b = this.c.bounds, r = Math.random();
    if (r < 0.3) return new THREE.Vector3(b.min.x, R(b.min.y, b.max.y), R(b.min.z, b.max.z));
    if (r < 0.6) return new THREE.Vector3(b.max.x, R(b.min.y, b.max.y), R(b.min.z, b.max.z));
    if (r < 0.8) return new THREE.Vector3(R(b.min.x, b.max.x), b.max.y, R(b.min.z, b.max.z));
    return new THREE.Vector3(R(b.min.x, b.max.x), R(b.min.y, b.max.y), b.min.z);
  }
  addDecal(p, n, color) {
    const m = new THREE.Mesh(this.splatGeo, new THREE.MeshStandardMaterial({
      color, alphaMap: this.splat, transparent: true, roughness: 0.25, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -2 - (this.decals.length % 8),
    }));
    m.position.copy(p).addScaledVector(n, 0.004);
    m.lookAt(p.clone().add(n)); m.rotateZ(R(0, 6.28));
    const s = R(0.07, 0.2); m.scale.setScalar(0.001);
    this.c.scene.add(m);
    this.decals.push({ m, s, age: 0, fade: false, drip: Math.abs(n.y) < 0.5 ? R(0.02, 0.07) : 0 });
    if (this.decals.length > 110) this.removeDecal(this.decals[0]);
  }
  removeDecal(d) { this.c.scene.remove(d.m); d.m.material.dispose(); this.decals.splice(this.decals.indexOf(d), 1); }
  updateDecals(dt) {
    for (const d of [...this.decals]) {
      d.age += dt;
      const g = smooth(d.age / 0.18);
      d.m.scale.set(d.s * g, d.s * g * (1 + d.age * d.drip * 6), 1);
      if (d.drip) d.m.position.y -= d.drip * dt * 0.3;
      if (d.fade) { d.m.material.opacity -= dt * 1.4; if (d.m.material.opacity <= 0) this.removeDecal(d); }
    }
  }
  shatter(it, center) {
    it.root.updateWorldMatrix(true, true);
    const size = Math.max(it.size.x, it.size.y, it.size.z);
    let cell = size / 3.4, parts = [];
    for (let attempt = 0; attempt < 6; attempt++) {
      parts = [];
      it.root.traverse((m) => {
        if (!m.isMesh) return;
        const g = (m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone());
        g.applyMatrix4(m.matrixWorld);
        const pos = g.attributes.position, nor = g.attributes.normal, uv = g.attributes.uv, col = g.attributes.color;
        const groups = new Map();
        for (let t = 0; t < pos.count / 3; t++) {
          const cx = (pos.getX(t * 3) + pos.getX(t * 3 + 1) + pos.getX(t * 3 + 2)) / 3, cy = (pos.getY(t * 3) + pos.getY(t * 3 + 1) + pos.getY(t * 3 + 2)) / 3, cz = (pos.getZ(t * 3) + pos.getZ(t * 3 + 1) + pos.getZ(t * 3 + 2)) / 3;
          const key = `${Math.floor(cx / cell)},${Math.floor(cy / cell)},${Math.floor(cz / cell)}`;
          if (!groups.has(key)) groups.set(key, []); groups.get(key).push(t);
        }
        for (const tris of groups.values()) parts.push({ m, g, pos, nor, uv, col, tris });
      });
      if (parts.length <= 150) break; cell *= 1.4;
    }
    for (const { m, pos, nor, uv, col, tris } of parts) {
      const P = [], N = [], U = [], C = [], cen = new THREE.Vector3();
      for (const t of tris) for (let k = 0; k < 3; k++) {
        const i = t * 3 + k; P.push(pos.getX(i), pos.getY(i), pos.getZ(i)); cen.set(cen.x + pos.getX(i), cen.y + pos.getY(i), cen.z + pos.getZ(i));
        if (nor) N.push(nor.getX(i), nor.getY(i), nor.getZ(i)); if (uv) U.push(uv.getX(i), uv.getY(i)); if (col) C.push(col.getX(i), col.getY(i), col.getZ(i));
      }
      cen.multiplyScalar(1 / (tris.length * 3));
      for (let i = 0; i < P.length; i += 3) { P[i] -= cen.x; P[i + 1] -= cen.y; P[i + 2] -= cen.z; }
      const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
      if (uv) geo.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2));
      if (col) geo.setAttribute('color', new THREE.Float32BufferAttribute(C, 3));
      geo.computeVertexNormals(); geo.computeBoundingSphere();
      const mat = m.material.clone(); mat.side = THREE.DoubleSide;
      const mesh = new THREE.Mesh(geo, mat); mesh.position.copy(cen); mesh.castShadow = true; this.c.scene.add(mesh);
      const dir = cen.clone().sub(center); if (dir.lengthSq() < 1e-6) dir.set(R(-1, 1), 0.5, R(-1, 1)); dir.normalize();
      const vel = dir.multiplyScalar(R(1.1, 2.6)).add(new THREE.Vector3(R(-0.4, 0.4), R(0.3, 1.1), R(-0.4, 0.4)));
      this.frags.push({ mesh, vel, ang: new THREE.Vector3(R(-9, 9), R(-9, 9), R(-9, 9)), r: Math.max(geo.boundingSphere.radius, 0.01), rest: false });
    }
  }
  updateFrags(dt) {
    const b = this.c.fragBounds || this.c.bounds;
    for (const f of this.frags) {
      if (f.rest) continue;
      const p = f.mesh.position, v = f.vel;
      v.y -= 4.8 * dt; p.addScaledVector(v, dt);
      f.mesh.rotation.x += f.ang.x * dt; f.mesh.rotation.y += f.ang.y * dt; f.mesh.rotation.z += f.ang.z * dt;
      const r = f.r * 0.4;
      if (p.y < b.min.y + r) { p.y = b.min.y + r; if (v.y < 0) { v.y *= -0.28; v.x *= 0.7; v.z *= 0.7; f.ang.multiplyScalar(0.55); } if (Math.abs(v.y) < 0.3 && v.lengthSq() < 0.08) f.rest = true; }
      if (p.y > b.max.y - r) { p.y = b.max.y - r; v.y *= -0.3; }
      if (p.x < b.min.x + r) { p.x = b.min.x + r; v.x *= -0.35; } if (p.x > b.max.x - r) { p.x = b.max.x - r; v.x *= -0.35; }
      if (p.z < b.min.z + r) { p.z = b.min.z + r; v.z *= -0.35; } if (p.z > b.max.z - r) { p.z = b.max.z - r; v.z *= -0.35; }
    }
  }
  clearFrags() { for (const f of this.frags) { this.c.scene.remove(f.mesh); f.mesh.geometry.dispose(); f.mesh.material.dispose(); } this.frags = []; }

  /** end-of-cook cleanup: item pops out of existence, mess evaporates */
  vanish(it) {
    const c = it.center(new THREE.Vector3());
    for (let i = 0; i < 40; i++) this.soft.emit({ pos: c.clone().add(this.rnd(new THREE.Vector3()).multiplyScalar(0.1)), vel: this.rnd(new THREE.Vector3()).multiplyScalar(0.5), life: R(0.6, 1.1), size: [0.08, R(0.22, 0.34)], color: [[1, 1, 1], [0.9, 0.9, 0.95]], alpha: 0.5, gm: -0.02 });
    for (let i = 0; i < 36; i++) this.glow.emit({ pos: c.clone(), vel: this.rnd(new THREE.Vector3()).multiplyScalar(R(0.4, 1.2)), life: R(0.6, 1.1), size: [0.022, 0.005], color: [[1, 0.95, 0.65], [1, 0.8, 0.3]], alpha: 1, gm: 0.15 });
    for (const f of this.frags) for (let k = 0; k < 2; k++) this.soft.emit({ pos: f.mesh.position.clone(), vel: new THREE.Vector3(R(-0.2, 0.2), R(0.1, 0.4), R(-0.2, 0.2)), life: R(0.5, 0.9), size: [0.05, 0.15], color: [[1, 1, 1], [0.9, 0.9, 0.9]], alpha: 0.4, gm: -0.02 });
    this.clearFrags();
    it.root.visible = false;
    for (const d of this.decals) d.fade = true;
    this.c.sfx.poof();
  }
  reset() {
    this.run = null; this.clearFrags(); for (const d of [...this.decals]) this.removeDecal(d);
    for (const a of this.arcs) { this.c.scene.remove(a); a.geometry.dispose(); } this.arcs = [];
    this.soft.clear(); this.glow.clear(); this.hard.clear(); this.flash = 0; this.lightTarget = 0; this.light.intensity = 0; this.shade = this.shadeTarget = 0; this.shadeMat.opacity = 0;
  }
}

// ───────────────────────── effect handlers ─────────────────────────
const ramp = (k) => Math.min(1, k * 4) * (k > 0.85 ? (1 - k) / 0.15 : 1);
const V3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);

const H = {
  sparks: {
    start(fx, e) { e.s.acc = 0; e.s.arcT = 0; e.s.arcs = e.arcs ? [fx.makeArc(), fx.makeArc()] : []; fx.arcs.push(...e.s.arcs); fx.c.sfx.crackle(true); },
    update(fx, e, k, dt, it) {
      const I = ramp(k); e.s.acc += dt * e.rate * I;
      while (e.s.acc >= 1) {
        e.s.acc--; const { p, n } = it.sampler.point();
        fx.glow.emit({ pos: p, vel: n.multiplyScalar(R(0.5, 1.6)).add(V3(R(-0.5, 0.5), R(0.2, 1.1), R(-0.5, 0.5))), life: R(0.2, 0.55), size: [R(0.03, 0.05), 0.006], color: [[1, 0.97, 0.8], [1, 0.5, 0.12]], alpha: 1, gm: 1 });
      }
      e.s.arcT -= dt;
      if (e.s.arcT <= 0 && e.s.arcs.length) {
        e.s.arcT = R(0.04, 0.09);
        for (const l of e.s.arcs) {
          l.visible = Math.random() < 0.85 * I + 0.1;
          const a = it.sampler.point().p, b = fx.wallPoint(), arr = l.geometry.attributes.position.array, N = 14;
          for (let i = 0; i < N; i++) {
            const t = i / (N - 1), j = (i === 0 || i === N - 1) ? 0 : 0.05;
            arr[i * 3] = lerp(a.x, b.x, t) + R(-j, j); arr[i * 3 + 1] = lerp(a.y, b.y, t) + R(-j, j); arr[i * 3 + 2] = lerp(a.z, b.z, t) + R(-j, j);
          }
          l.geometry.attributes.position.needsUpdate = true;
          if (l.visible) for (let i = 1; i < N - 1; i += 2) fx.glow.emit({ pos: V3(arr[i * 3], arr[i * 3 + 1], arr[i * 3 + 2]), vel: V3(), life: 0.09, size: [0.07, 0.04], color: [[0.8, 0.9, 1], [0.6, 0.75, 1]], alpha: 0.85, gm: 0 });
        }
      }
      fx.shadeTarget = 0.62 * I; fx.light.color.setRGB(0.75, 0.85, 1); fx.lightTarget = Math.max(fx.lightTarget, I * R(0.5, 4));
      fx.lampMul = 1 - I * (0.75 - R(0, 0.55)); if (Math.random() < dt * 5 * I) fx.c.sfx.zap();
    },
    end(fx, e) { for (const l of e.s.arcs) l.visible = false; fx.c.sfx.crackle(false); },
  },
  steam: {
    update(fx, e, k, dt, it) {
      e.s.acc = (e.s.acc || 0) + dt * e.rate * Math.min(1, k * 4) * (k > 0.9 ? 0.3 : 1);
      while (e.s.acc >= 1) {
        e.s.acc--; const { p } = it.sampler.point();
        fx.soft.emit({ pos: p, vel: V3(R(-0.04, 0.04), R(0.1, 0.24), R(-0.04, 0.04)), life: R(1.3, 2.3), size: [0.05, R(0.16, 0.27)], color: [[0.96, 0.96, 0.98], [0.82, 0.84, 0.9]], alpha: 0.24, gm: -0.03 });
      }
    },
  },
  smoke: {
    update(fx, e, k, dt, it) {
      e.s.acc = (e.s.acc || 0) + dt * e.rate * Math.min(1, k * 3) * (k > 0.85 ? 0.4 : 1);
      while (e.s.acc >= 1) {
        e.s.acc--; const { p } = it.sampler.point();
        fx.soft.emit({ pos: p, vel: V3(R(-0.05, 0.05), R(0.12, 0.3), R(-0.05, 0.05)), life: R(1.6, 2.7), size: [0.06, R(0.22, 0.34)], color: [[0.16, 0.15, 0.15], [0.4, 0.4, 0.42]], alpha: 0.55, gm: -0.02 });
      }
    },
  },
  fire: {
    update(fx, e, k, dt, it) {
      const I = ramp(k); e.s.acc = (e.s.acc || 0) + dt * e.rate * I;
      while (e.s.acc >= 1) {
        e.s.acc--; let s = it.sampler.point(); for (let t = 0; t < 4 && s.n.y < -0.2; t++) s = it.sampler.point();
        fx.glow.emit({ pos: s.p, vel: V3(R(-0.06, 0.06), R(0.25, 0.6), R(-0.06, 0.06)), life: R(0.35, 0.8), size: [R(0.06, 0.1), 0.015], color: [[1, 0.78, 0.28], [0.9, 0.1, 0.02]], alpha: 0.95, gm: -0.12 });
      }
      fx.shadeTarget = 0.5 * I; fx.light.color.setRGB(1, 0.5, 0.15); fx.lightTarget = Math.max(fx.lightTarget, I * R(1.5, 4));
      fx.lampMul = 0.5 + R(0, 0.6);
    },
  },
  burn: {
    update(fx, e, k, dt, it) {
      const m = smooth(k) * e.amount, char = new THREE.Color(0x1a120c);
      for (const x of it.mats) {
        x.mat.color.copy(x.base).lerp(char, m);
        x.mat.emissive.copy(x.baseEm).add(new THREE.Color(1, 0.3, 0.04).multiplyScalar(0.3 * Math.sin(Math.PI * Math.min(1, k * 1.6)) * e.amount));
        if (x.mat.roughness !== undefined) x.mat.roughness = Math.min(1, x.mat.roughness + m * 0.02);
      }
    },
    end(fx, e, it) { for (const x of it.mats) x.mat.emissive.copy(x.baseEm); },
  },
  shake: {
    update(fx, e, k, dt, it) {
      const a = e.amp * smooth(k);
      it.anchor.position.x = R(-a, a); it.anchor.position.z = R(-a, a); it.anchor.rotation.z = R(-a, a) * 2.5;
    },
    end(fx, e, it) { it.anchor.position.x = it.anchor.position.z = 0; it.anchor.rotation.z = 0; },
  },
  swell: {
    update(fx, e, k, dt, it) {
      const s = 1 + (e.to - 1) * smooth(k) + Math.sin(k * 90) * 0.01 * k;
      it.root.scale.setScalar(s);
    },
  },
  glow: {
    update(fx, e, k, dt, it) { const g = 0.12 + 0.05 * Math.sin(k * 40); for (const x of it.mats) x.mat.emissive.copy(x.baseEm).add(new THREE.Color(1, 0.55, 0.25).multiplyScalar(g * ramp(k))); },
    end(fx, e, it) { for (const x of it.mats) x.mat.emissive.copy(x.baseEm); },
  },
  melt: {
    start(fx, e, it) {
      const rad = Math.min(0.4, Math.max(it.size.x, it.size.z) * 0.5 * e.spread * 0.8);
      const p = new THREE.Mesh(new THREE.CircleGeometry(1, 56), new THREE.MeshPhysicalMaterial({ color: it.avgColor.clone().multiplyScalar(0.85), roughness: 0.08, clearcoat: 1, clearcoatRoughness: 0.05, envMapIntensity: 2.2, side: THREE.DoubleSide }));
      p.rotation.x = -Math.PI / 2; p.position.y = 0.005; p.scale.setScalar(0.001); it.anchor.add(p); e.s.puddle = p; e.s.rad = rad;
      for (const x of it.mats) { x.mat.transparent = true; x.bump0 = x.mat.bumpScale; }
    },
    update(fx, e, k, dt, it) {
      const m = smooth(k), sp = 1 + (e.spread - 1) * 0.55 * m, w = Math.sin(k * 30) * 0.015 * (1 - m);
      it.root.scale.set(sp + w, lerp(1, e.to, m), sp - w);
      it.root.rotation.z = Math.sin(k * 6) * 0.05 * (1 - m);
      const pm = smooth(k * 1.25);
      e.s.puddle.scale.set(e.s.rad * pm, e.s.rad * pm * 0.85, 1);
      const sink = smooth((k - 0.45) / 0.55);                      // the leftover chunk sinks into the puddle
      it.root.position.y = -it.size.y * e.to * 0.8 * sink;
      for (const x of it.mats) { x.mat.opacity = 1 - 0.9 * smooth((k - 0.6) / 0.4); if (x.bump0 !== undefined) x.mat.bumpScale = x.bump0 * (1 - m); if (x.mat.roughness !== undefined) x.mat.roughness = lerp(x.mat.roughness, 0.1, 0.02); }
      e.s.acc = (e.s.acc || 0) + dt * 14 * pm;
      while (e.s.acc >= 1) { e.s.acc--; const c = V3(R(-1, 1), 0.01, R(-1, 1)).multiplyScalar(e.s.rad * pm * 0.7); fx.soft.emit({ pos: it.anchor.localToWorld(c), vel: V3(0, R(0.05, 0.12), 0), life: 0.6, size: [0.02, 0.06], color: [it.avgColor.toArray(), [1, 1, 1]], alpha: 0.5, gm: 0 }); }
    },
  },
  pop: {
    start(fx, e, it) {
      e.s.y = 0; e.s.vy = 0; e.s.spin = V3(); e.s.times = Array.from({ length: e.count }, () => Math.random()).sort();
      e.s.next = 0; e.s.maxY = Math.max(0.05, fx.c.bounds.max.y - fx.c.bounds.min.y - it.size.y - 0.04);
    },
    update(fx, e, k, dt, it) {
      const s = e.s;
      while (s.next < s.times.length && k >= s.times[s.next]) {
        s.next++; s.vy = R(1.7, 2.5) * e.power; s.spin.set(R(-9, 9), R(-9, 9), R(-9, 9));
        const c = it.center(V3());
        for (let i = 0; i < 16; i++) fx.glow.emit({ pos: c.clone(), vel: fx.rnd(V3()).multiplyScalar(R(0.4, 1.2)), life: R(0.25, 0.5), size: [0.02, 0.006], color: [[1, 0.9, 0.5], [1, 0.5, 0.15]], alpha: 1, gm: 0.6 });
        for (let i = 0; i < 4; i++) fx.soft.emit({ pos: c.clone(), vel: fx.rnd(V3()).multiplyScalar(0.25), life: 0.8, size: [0.05, 0.14], color: [[1, 1, 1], [0.85, 0.85, 0.9]], alpha: 0.3, gm: -0.02 });
        fx.c.sfx.pop(); fx.shake = Math.max(fx.shake, 0.004);
      }
      s.vy -= 7.5 * dt; s.y += s.vy * dt;
      if (s.y > s.maxY) { s.y = s.maxY; s.vy = -Math.abs(s.vy) * 0.3; }
      if (s.y < 0) { s.y = 0; if (Math.abs(s.vy) > 0.6) { s.vy = -s.vy * 0.35; fx.c.sfx.thud(0.5); } else s.vy = 0; s.spin.multiplyScalar(0.4); }
      it.anchor.position.y = s.y;
      it.root.rotation.x += s.spin.x * dt; it.root.rotation.y += s.spin.y * dt; it.root.rotation.z += s.spin.z * dt;
      if (s.y === 0) { it.root.rotation.x *= 0.9; it.root.rotation.z *= 0.9; }
    },
    end(fx, e, it) { it.anchor.position.y = 0; it.root.rotation.set(0, 0, 0); },
  },
  explode: {
    start(fx, e, it) {
      const c = it.center(V3());
      it.root.visible = false; it.exploded = true;
      fx.shatter(it, c);
      const cols = e.goo;
      if (cols) for (let i = 0; i < 420; i++) {
        const d = fx.rnd(V3()).normalize(), col = cols[Math.floor(Math.random() * cols.length)];
        fx.hard.emit({ pos: c.clone().addScaledVector(d, 0.04), vel: d.multiplyScalar(R(0.9, 3.4)), life: R(1.8, 3.2), size: [R(0.02, 0.05), R(0.02, 0.04)], color: [col, col], alpha: 0.95, gm: 1.1 });
      }
      for (let i = 0; i < 40; i++) fx.soft.emit({ pos: c.clone(), vel: fx.rnd(V3()).multiplyScalar(R(0.2, 0.9)), life: R(1, 2), size: [0.1, R(0.3, 0.5)], color: [[0.9, 0.9, 0.9], [0.5, 0.5, 0.5]], alpha: 0.45, gm: -0.02 });
      for (let i = 0; i < 30; i++) fx.glow.emit({ pos: c.clone(), vel: fx.rnd(V3()).multiplyScalar(R(0.3, 1.6)), life: R(0.15, 0.35), size: [R(0.2, 0.4), 0.05], color: [[1, 0.95, 0.8], [1, 0.6, 0.2]], alpha: 0.7, gm: 0 });
      fx.flash = 1; fx.light.color.setRGB(1, 0.92, 0.8); fx.shake = 0.05; fx.c.sfx.boom();
    },
  },
};

// ───────────────────────── the crush ─────────────────────────
const ease2 = (x) => { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); };
function squash(it, s, r, wob = 0) {
  it.root.scale.y = r;
  const sp = Math.min(Math.pow(1 / Math.max(r, 0.05), 0.5), s.maxS);
  it.root.scale.x = it.root.scale.z = sp * (1 + wob);
}
function goo(fx, it, e, s, n, power) {
  const cols = e.goo || [it.avgColor.clone().multiplyScalar(1.15).toArray(), it.avgColor.clone().lerp(new THREE.Color(1, 1, 1), 0.35).toArray()];
  const y = s.bed + Math.max(0.03, s.cur * s.h * 0.5);
  for (let i = 0; i < n; i++) {
    const a = R(0, 6.28), sp = R(0.9, 3.4) * power, col = cols[Math.floor(Math.random() * cols.length)];
    const hw = Math.max(it.size.x, it.size.z) * 0.3;
    fx.hard.emit({ pos: V3(Math.cos(a) * hw, y, Math.sin(a) * hw * 0.8), vel: V3(Math.cos(a) * sp, R(0.15, 1.1), Math.sin(a) * sp * 0.8), life: R(1.8, 3.2), size: [R(0.02, 0.05), R(0.02, 0.04)], color: [col, col], alpha: 0.95, gm: 1.1 });
  }
  for (let i = 0; i < Math.ceil(n / 12); i++) fx.soft.emit({ pos: V3(R(-0.2, 0.2), y, R(-0.15, 0.15)), vel: fx.rnd(V3()).multiplyScalar(0.5), life: R(0.6, 1.1), size: [0.08, R(0.2, 0.3)], color: [cols[0], cols[0]], alpha: 0.35, gm: 0 });
}
function dust(fx, it, s, n) {
  const c = it.avgColor.clone().lerp(new THREE.Color(1, 1, 1), 0.55).toArray();
  for (let i = 0; i < n; i++) { const { p } = it.sampler.point(); fx.soft.emit({ pos: p, vel: V3(R(-0.5, 0.5), R(0.03, 0.2), R(-0.4, 0.4)), life: R(1.0, 1.9), size: [0.05, R(0.14, 0.28)], color: [c, [0.75, 0.73, 0.7]], alpha: 0.3, gm: -0.04 }); }
}
H.crush = {
  start(fx, e, it) {
    const s = e.s, c = fx.c;
    s.h = it.size.y; s.bed = c.bedTop; s.top = s.bed + s.h; s.rest = c.platRest;
    s.maxS = Math.max(1, (c.platR ?? 0.72) * 0.95 / Math.max(Math.max(it.size.x, it.size.z) / 2, 0.05));   // spreads to the platen's edge, no further
    s.perm = 1; s.cur = 1; s.vel = 0; s.burst = false; s.shat = false; s.pres = false; s.crunchT = 0; s.kick = 0; s.squirt = 0; s.prevY = s.rest; s.dustAcc = 0;
    s.T1 = e.ta; s.T2 = s.T1 + e.tc; s.T3 = s.T2 + e.th;
    s.minY = s.bed + e.minR * s.h;
    c.setBeacon(true); c.sfx.pump(true); c.sfx.hiss();
  },
  update(fx, e, k, dt, it) {
    const s = e.s, c = fx.c, t = k * e.dur, hard = e.kind === 'hard';
    let y, prog = 0;
    if (t < s.T1) y = lerp(s.rest, s.top, ease2(t / s.T1));
    else if (t < s.T2) { const u = (t - s.T1) / e.tc; prog = hard ? 1 - Math.pow(1 - u, 2.4) : u * 0.65 + ease2(u) * 0.35; y = lerp(s.top, s.minY, prog); }
    else if (t < s.T3) { y = s.minY; prog = 1; }
    else { y = lerp(s.minY, s.rest, ease2((t - s.T3) / e.tr)); }
    const releasing = t >= s.T3, pushing = t >= s.T1 && t < s.T2;
    const speed = Math.abs(y - s.prevY) / Math.max(dt, 1e-3); s.prevY = y;
    // the platen is a solid ceiling for particles and shards
    const ceil = Math.max(s.bed + 0.05, y - 0.012); c.bounds.max.y = ceil; if (c.fragBounds) c.fragBounds.max.y = ceil;
    // hydraulics: gauge, pump pitch
    const load = releasing ? Math.max(0, 1 - (t - s.T3) / 0.8) * (hard ? 1 : 0.5) : t < s.T1 ? 0.08 : (hard ? 0.25 + 0.75 * prog : 0.2 + 0.55 * prog * prog);
    c.setGauge(load); c.sfx.pumpLoad(releasing ? 0.05 : pushing || t < s.T1 ? Math.max(0.1, load) : 0.0);
    const ratioP = clamp((y - s.bed) / s.h, 0.02, 1), contact = y < s.top - 1e-4;
    let r = 1, wob = 0;
    if (e.kind === 'hard') {
      r = clamp(ratioP, 0.965, 1);
      if (contact) {
        const strain = ease2(prog);
        fx.shake = Math.max(fx.shake, 0.0025 + 0.006 * strain);
        y += Math.sin(t * 90) * 0.0035 * strain;
        if (Math.random() < dt * 18 * strain) { const { p, n } = it.sampler.point(); if (n.y > -0.2) fx.glow.emit({ pos: p, vel: n.multiplyScalar(R(0.4, 1.4)).add(V3(R(-0.5, 0.5), R(0.2, 1), R(-0.5, 0.5))), life: R(0.25, 0.5), size: [R(0.03, 0.05), 0.006], color: [[1, 0.97, 0.8], [1, 0.5, 0.12]], alpha: 1, gm: 1 }); }
        s.crunchT -= dt; if (s.crunchT <= 0 && !releasing) { s.crunchT = R(0.35, 0.7); c.sfx.groan(); }
      }
      s.cur = r;
    } else if (e.kind === 'springy') {
      if (contact && y <= s.bed + s.cur * s.h + 0.002) { s.cur = Math.max(ratioP, e.minR); s.vel = 0; }
      else if (s.cur < 1 || s.vel) { const acc = (1 - s.cur) * 160 - s.vel * 6.5; s.vel += acc * dt; s.cur += s.vel * dt; if (s.cur > 1 && Math.abs(s.vel) < 0.02) { s.cur = 1; s.vel = 0; } }
      r = s.cur; if (contact) s.perm = Math.min(s.perm, r);
    } else if (e.kind === 'brittle') {
      if (!s.shat && ratioP <= 0.62) {
        s.shat = true; const cen = it.center(V3()); it.root.visible = false; it.exploded = true; fx.shatter(it, cen);
        dust(fx, it, s, 36); fx.shake = Math.max(fx.shake, 0.03); c.sfx.crack(); fx.flash = Math.max(fx.flash, 0.3); fx.light.color.setRGB(1, 0.95, 0.85);
      }
      r = ratioP;
    } else { // soft + hollow: plastic deformation, it stays squashed
      s.perm = Math.min(s.perm, ratioP);
      r = releasing ? lerp(s.perm, Math.min(1, s.perm + 0.05), ease2((t - s.T3) / e.tr)) : s.perm;
      if (e.kind === 'hollow' && contact && pushing) {
        s.crunchT -= dt; s.kick *= Math.exp(-dt * 6);
        if (s.crunchT <= 0 && ratioP > e.minR + 0.02) { s.crunchT = R(0.18, 0.42); s.kick = 0.07; it.root.rotation.y += R(-0.12, 0.12); it.root.rotation.z = R(-0.05, 0.05); it.root.rotation.x = R(-0.04, 0.04); c.sfx.crunch(); fx.shake = Math.max(fx.shake, 0.004); }
        wob = s.kick * Math.sin(t * 40) + Math.sin(t * 13) * 0.02 * prog;
      }
      if (e.kind === 'soft' && contact && pushing && Math.random() < dt * 4) c.sfx.squish();
      s.cur = r;
    }
    if (!(e.kind === 'brittle' && s.shat)) squash(it, s, r, wob);
    // bursts
    if (e.liquid && !s.burst && ratioP <= (e.kind === 'brittle' ? 0.62 : 0.5) && contact) {
      s.burst = true; s.squirt = 0.9; goo(fx, it, e, s, 260, 1); c.sfx.splat(); fx.shake = Math.max(fx.shake, 0.03);
    }
    if (s.squirt > 0 && pushing) { s.squirt -= dt; goo(fx, it, e, s, Math.ceil(dt * 120), 0.7); }
    if (e.pressurized && !s.pres && ratioP <= 0.45 && contact) {
      s.pres = true; const cen = it.center(V3());
      for (let i = 0; i < 34; i++) fx.glow.emit({ pos: cen.clone(), vel: fx.rnd(V3()).multiplyScalar(R(0.4, 2)), life: R(0.15, 0.35), size: [R(0.2, 0.4), 0.05], color: [[1, 0.95, 0.8], [1, 0.6, 0.2]], alpha: 0.6, gm: 0 });
      for (let i = 0; i < 26; i++) fx.soft.emit({ pos: cen.clone(), vel: fx.rnd(V3()).multiplyScalar(R(0.4, 1.4)), life: R(0.9, 1.7), size: [0.1, R(0.28, 0.45)], color: [[0.95, 0.95, 0.95], [0.6, 0.6, 0.6]], alpha: 0.4, gm: -0.02 });
      fx.flash = 1; fx.light.color.setRGB(1, 0.92, 0.8); fx.shake = 0.06; c.sfx.boom();
    }
    if (e.powdery && pushing && !(e.kind === 'brittle' && s.shat)) { s.dustAcc += dt * 55 * (0.3 + prog); const n = Math.floor(s.dustAcc); s.dustAcc -= n; dust(fx, it, s, n); }
    c.setPlaten(y);
  },
  end(fx, e, it) {
    const c = fx.c; c.setPlaten(e.s.rest); c.setGauge(0); c.setBeacon(false); c.sfx.pump(false); c.bounds.max.y = c.platRest; if (c.fragBounds) c.fragBounds.max.y = c.platRest;
    it.root.rotation.set(0, 0, 0);
  },
};
