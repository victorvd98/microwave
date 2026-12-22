// Helper library handed to AI-written item code as `T`. It runs INSIDE the sandboxed iframe
// (see sandbox-inner.js). The AI composes items from these helpers instead of raw three.js,
// which gives much better-looking results and keeps the generated code short.
import * as THREE from './three.module.js';
import { RoundedBoxGeometry } from './RoundedBoxGeometry.js';

export function makeToolkit(rnd) {
  const T = {};
  const V2 = (p) => new THREE.Vector2(p[0], p[1]);
  const clampN = (x, a, b) => Math.max(a, Math.min(b, x));
  const mesh = (geo, mat) => { const m = new THREE.Mesh(geo, mat); m.castShadow = m.receiveShadow = true; return m; };

  // ── random / noise ──
  T.rnd = (a = 0, b = 1) => a + rnd() * (b - a);
  const hash = (x, y, z) => { const h = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453; return h - Math.floor(h); };
  T.noise = (x, y = 0, z = 0) => {      // smooth value noise, returns -1..1
    const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z), fx = x - xi, fy = y - yi, fz = z - zi;
    const s = (t) => t * t * (3 - 2 * t), u = s(fx), v = s(fy), w = s(fz), L = THREE.MathUtils.lerp;
    const c = (a, b, d) => hash(xi + a, yi + b, zi + d);
    return L(L(L(c(0, 0, 0), c(1, 0, 0), u), L(c(0, 1, 0), c(1, 1, 0), u), v), L(L(c(0, 0, 1), c(1, 0, 1), u), L(c(0, 1, 1), c(1, 1, 1), u), v), w) * 2 - 1;
  };

  // ── textures ──
  T.tex = (w, h, draw) => {
    const c = document.createElement('canvas'); c.width = clampN(Math.round(w), 8, 1024); c.height = clampN(Math.round(h), 8, 1024);
    draw(c.getContext('2d'), c.width, c.height);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; t.wrapS = t.wrapT = THREE.RepeatWrapping; return t;
  };
  /** flat colour with random specks/spots - good for food, stone, skin, eggshell */
  T.speckle = (base, speck = '#00000033', count = 900, size = 3) => T.tex(256, 256, (g, w, h) => {
    g.fillStyle = base; g.fillRect(0, 0, w, h); g.fillStyle = speck;
    for (let i = 0; i < count; i++) g.fillRect(rnd() * w, rnd() * h, 1 + rnd() * size, 1 + rnd() * size);
  });
  /** printed label: text on a coloured background, for cans, boxes, bottles, packaging */
  T.label = (text, { bg = '#ffffff', fg = '#222222', w = 512, h = 256, font = 'bold 64px sans-serif', stripe = null } = {}) => T.tex(w, h, (g, W, H) => {
    g.fillStyle = bg; g.fillRect(0, 0, W, H);
    if (stripe) { g.fillStyle = stripe; g.fillRect(0, H * 0.78, W, H * 0.12); g.fillRect(0, H * 0.1, W, H * 0.06); }
    g.fillStyle = fg; g.font = font; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(String(text).slice(0, 24), W / 2, H / 2);
  });
  const woodTex = (c) => T.tex(256, 256, (g, w, h) => {
    const base = new THREE.Color(c); g.fillStyle = '#' + base.getHexString(); g.fillRect(0, 0, w, h);
    for (let i = 0; i < 60; i++) { g.strokeStyle = `rgba(60,35,15,${0.05 + rnd() * 0.12})`; g.lineWidth = 1 + rnd() * 2; g.beginPath(); const y = rnd() * h; g.moveTo(0, y); g.bezierCurveTo(w * 0.3, y + rnd() * 8 - 4, w * 0.7, y + rnd() * 8 - 4, w, y + rnd() * 6 - 3); g.stroke(); }
  });

  // ── materials (all double sided so open shells and thin parts look right) ──
  const phys = (o) => { for (const k of Object.keys(o)) if (o[k] === undefined) delete o[k]; return new THREE.MeshPhysicalMaterial({ side: THREE.DoubleSide, ...o }); };
  T.plastic = (c, o = {}) => phys({ color: c, roughness: o.rough ?? 0.38, clearcoat: o.coat ?? 0.4, clearcoatRoughness: 0.25, map: o.map });
  T.metal = (c = 0xd8dae0, rough = 0.2) => phys({ color: c, metalness: 1, roughness: rough });
  T.ceramic = (c, o = {}) => phys({ color: c, roughness: 0.3, clearcoat: 0.8, clearcoatRoughness: 0.1, map: o.map });
  T.glass = (c = 0xcfe8f0, opacity = 0.35) => phys({ color: c, roughness: 0.05, transparent: true, opacity, clearcoat: 1, depthWrite: false });
  T.matte = (c, rough = 0.85, o = {}) => phys({ color: c, roughness: rough, map: o.map, bumpMap: o.bump, bumpScale: o.bumpScale ?? 1 });
  T.rubber = (c = 0x222222) => phys({ color: c, roughness: 0.92 });
  T.wood = (c = 0xa9743f) => phys({ color: c, roughness: 0.62, map: woodTex(c) });
  T.fabric = (c) => phys({ color: c, roughness: 0.95, sheen: 1, sheenRoughness: 0.5, sheenColor: new THREE.Color(c).lerp(new THREE.Color(0xffffff), 0.4) });
  T.food = (c, gloss = 0.3, o = {}) => phys({ color: c, roughness: 1 - gloss * 0.7, clearcoat: gloss * 0.5, clearcoatRoughness: 0.4, map: o.map, bumpMap: o.bump, bumpScale: o.bumpScale ?? 1 });
  T.emissive = (c, intensity = 1) => phys({ color: c, emissive: c, emissiveIntensity: intensity, roughness: 0.4 });

  // ── geometry helpers: each returns a Mesh ──
  /** smooth 2D curve through points → many points. Feed to lathe/extrude for organic outlines. */
  T.smooth = (pts, n = 48) => new THREE.SplineCurve(pts.map(V2)).getPoints(n).map((p) => [p.x, p.y]);
  /** surface of revolution around the Y axis. profile = [[radius, y], ...] from bottom to top */
  T.lathe = (profile, mat, o = {}) => mesh(new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(Math.max(r, 1e-4), y)), o.segs ?? 56, 0, o.angle ?? Math.PI * 2), mat);
  /** flat outline [[x,y],...] pushed out along Z (centred). o.holes = [[[x,y],...],...], o.bevel = edge rounding */
  T.extrude = (pts, depth, mat, o = {}) => {
    const shape = new THREE.Shape(pts.map(V2));
    for (const h of o.holes || []) shape.holes.push(new THREE.Path(h.map(V2)));
    const b = o.bevel ?? Math.min(depth * 0.2, 0.012);
    const geo = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: b > 0, bevelSize: b, bevelThickness: b, bevelSegments: 3, curveSegments: 14 });
    geo.translate(0, 0, -depth / 2); return mesh(geo, mat);
  };
  /** tube along a 3D path [[x,y,z],...]; radius is a number or a function of t (0..1) for tapers */
  T.tube = (path, radius, mat, o = {}) => {
    const curve = new THREE.CatmullRomCurve3(path.map((p) => new THREE.Vector3(...p)));
    const seg = o.segs ?? 80, radial = o.radial ?? 16, fr = curve.computeFrenetFrames(seg, false), pos = [], idx = [];
    const rf = typeof radius === 'function' ? radius : () => radius;
    const rings = [{ t: 0, r: 0 }]; for (let i = 0; i <= seg; i++) rings.push({ t: i / seg, r: rf(i / seg) }); rings.push({ t: 1, r: 0 });
    rings.forEach((ring, k) => {
      const i = clampN(k - 1, 0, seg), c = curve.getPointAt(ring.t);
      for (let j = 0; j <= radial; j++) {
        const a = (j / radial) * Math.PI * 2, n = fr.normals[i].clone().multiplyScalar(Math.cos(a)).add(fr.binormals[i].clone().multiplyScalar(Math.sin(a)));
        pos.push(c.x + n.x * ring.r, c.y + n.y * ring.r, c.z + n.z * ring.r);
      }
    });
    for (let i = 0; i < rings.length - 1; i++) for (let j = 0; j < radial; j++) { const a = i * (radial + 1) + j, b = a + radial + 1; idx.push(a, b, a + 1, b, b + 1, a + 1); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
    return mesh(g, mat);
  };
  T.box = (w, h, d, mat, r = 0.02) => mesh(new RoundedBoxGeometry(w, h, d, 4, Math.min(r, Math.min(w, h, d) / 2 - 1e-3)), mat);
  T.sphere = (r, mat, o = {}) => { const m = mesh(new THREE.SphereGeometry(r, o.w ?? 48, o.h ?? 32), mat); m.scale.set(o.sx ?? 1, o.sy ?? 1, o.sz ?? 1); return m; };
  T.cyl = (rTop, rBottom, h, mat, seg = 48) => mesh(new THREE.CylinderGeometry(rTop, rBottom, h, seg), mat);
  T.cone = (r, h, mat, seg = 48) => mesh(new THREE.ConeGeometry(r, h, seg), mat);
  T.torus = (R, r, mat) => mesh(new THREE.TorusGeometry(R, r, 20, 64), mat);
  T.capsule = (r, len, mat) => mesh(new THREE.CapsuleGeometry(r, len, 12, 28), mat);
  T.plane = (w, h, mat) => mesh(new THREE.PlaneGeometry(w, h), mat);

  // ── composition ──
  T.group = (...kids) => { const g = new THREE.Group(); for (const k of kids.flat()) if (k) g.add(k); return g; };
  /** position / rotate (radians) / uniform scale an object; returns it */
  T.at = (obj, { x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, s = 1 } = {}) => { obj.position.set(x, y, z); obj.rotation.set(rx, ry, rz); obj.scale.multiplyScalar(s); return obj; };
  /** name a part so cooking effects can target it (e.g. 'shell', 'yolk', 'tine') */
  T.name = (obj, n) => { obj.name = String(n).slice(0, 32); return obj; };
  /** n copies around the Y axis at radius R. fn(i, angle) builds each child pointing along +X (it ends up facing outward) */
  T.ring = (n, R, fn) => { const g = new THREE.Group(); for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI * 2, o = fn(i, a); o.position.x += R; const w = new THREE.Group(); w.add(o); w.rotation.y = -a; g.add(w); } return g; };
  /** push a mesh's vertices along their normals by fn(x,y,z)*amount (fn returns about -1..1). Use T.noise for lumpy organic surfaces */
  T.displace = (m, fn, amount = 0.02) => {
    const g = m.geometry, p = g.attributes.position, n = g.attributes.normal, v = new THREE.Vector3(), nn = new THREE.Vector3();
    for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i); nn.fromBufferAttribute(n, i); const d = fn(v.x, v.y, v.z) * amount; p.setXYZ(i, v.x + nn.x * d, v.y + nn.y * d, v.z + nn.z * d); }
    p.needsUpdate = true; g.computeVertexNormals(); return m;
  };
  return T;
}
