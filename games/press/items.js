// Hand-written test items so the stage and effects can be developed without any AI in the loop.
// Later, the AI agent produces the same shape of result: { object: Object3D, tags: [...] }.
import * as THREE from './three.module.js';
import { RoundedBoxGeometry } from './RoundedBoxGeometry.js';

const canvasTex = (w, h, draw, srgb = true) => {
  const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c); if (srgb) t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t;
};

function egg() {
  const pts = [];
  for (let i = 0; i <= 40; i++) { const t = (i / 40) * Math.PI; pts.push(new THREE.Vector2(Math.max(0.0001, 0.37 * Math.sin(t) * (1 + 0.15 * Math.cos(t))), -Math.cos(t) * 0.52)); }
  const map = canvasTex(256, 256, (g, w, h) => {
    g.fillStyle = '#ead7bb'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 700; i++) { g.fillStyle = `rgba(${150 + Math.random() * 40},${110 + Math.random() * 30},${70},${Math.random() * 0.35})`; g.fillRect(Math.random() * w, Math.random() * h, 1 + Math.random() * 2, 1 + Math.random() * 2); }
  });
  const m = new THREE.Mesh(new THREE.LatheGeometry(pts, 48), new THREE.MeshPhysicalMaterial({ map, roughness: 0.5, clearcoat: 0.15 }));
  m.name = 'shell'; const g = new THREE.Group(); g.add(m); return { object: g, tags: ['brittle', 'liquid'], hints: { goo: [[1, 0.78, 0.12], [1, 0.97, 0.9]] } };
}

function fork() {
  const s = new THREE.Shape(), X = (i) => [-0.17 + i * 0.095, -0.17 + i * 0.095 + 0.055];
  s.moveTo(-0.055, -0.66); s.quadraticCurveTo(-0.06, -0.72, 0, -0.72); s.quadraticCurveTo(0.06, -0.72, 0.055, -0.66);
  s.bezierCurveTo(0.05, -0.4, 0.028, -0.2, 0.026, -0.05); s.bezierCurveTo(0.03, 0.02, 0.17, 0.04, 0.17, 0.15);
  for (let i = 3; i >= 0; i--) {
    const [x0, x1] = X(i), xm = (x0 + x1) / 2;
    s.lineTo(x1, 0.54); s.quadraticCurveTo(x1, 0.585, xm, 0.585); s.quadraticCurveTo(x0, 0.585, x0, 0.54); s.lineTo(x0, 0.27);
    if (i > 0) { const nx1 = X(i - 1)[1]; s.quadraticCurveTo((x0 + nx1) / 2, 0.22, nx1, 0.27); }
  }
  s.lineTo(-0.17, 0.15); s.bezierCurveTo(-0.17, 0.04, -0.03, 0.02, -0.026, -0.05); s.bezierCurveTo(-0.028, -0.2, -0.05, -0.4, -0.055, -0.66);
  const geo = new THREE.ExtrudeGeometry(s, { depth: 0.016, bevelEnabled: true, bevelSize: 0.006, bevelThickness: 0.006, bevelSegments: 3, curveSegments: 18 });
  const m = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: 0xf2f3f6, metalness: 1, roughness: 0.14, emissive: 0x2a2b30 }));
  m.name = 'fork'; m.rotation.x = -Math.PI / 2 + 0.95; const g = new THREE.Group(); g.add(m); g.rotation.y = 0.5; return { object: g, tags: ['hard', 'metal'] };
}

function banana() {
  const seg = 56, radial = 20, up = new THREE.Vector3(0, 1, 0), R0 = 0.62, span = 1.5;
  const rf = (t) => 0.088 * (0.32 + 0.68 * Math.pow(Math.sin(Math.PI * Math.min(Math.max(t, 0), 1)), 0.45));
  const rings = []; // include collapsed cap rings at both ends
  const centre = (t) => { const a = (t - 0.5) * span; return new THREE.Vector3(R0 * Math.sin(a), 0, R0 * (1 - Math.cos(a))); };
  const specs = [{ t: -0.012, r: 0 }];
  for (let i = 0; i <= seg; i++) { const t = i / seg; specs.push({ t, r: t > 0.93 ? 0.03 : rf(t) }); }
  specs.push({ t: 1.03, r: 0 });
  const pos = [], col = [], idx = [];
  for (const sp of specs) {
    const c = centre(sp.t), c2 = centre(sp.t + 0.001), T = c2.clone().sub(centre(sp.t - 0.001)).normalize();
    const N = new THREE.Vector3().crossVectors(up, T).normalize(); const y0 = rf(Math.min(Math.max(sp.t, 0.02), 0.5)) * 0.95;
    let cc = [0.96, 0.8, 0.18];
    if (sp.t < 0.05) cc = [0.25, 0.17, 0.09]; else if (sp.t > 0.93) cc = [0.42, 0.4, 0.17]; else if (sp.t < 0.14 || sp.t > 0.86) cc = [0.78, 0.8, 0.25];
    for (let j = 0; j <= radial; j++) {
      const a = (j / radial) * Math.PI * 2, rr = sp.r * (1 + 0.09 * Math.cos(5 * a));
      const p = c.clone().addScaledVector(N, Math.cos(a) * rr).addScaledVector(up, Math.sin(a) * rr + y0);
      pos.push(p.x, p.y, p.z); col.push(...cc);
    }
  }
  for (let i = 0; i < specs.length - 1; i++) for (let j = 0; j < radial; j++) { const a = i * (radial + 1) + j, b = a + radial + 1; idx.push(a, a + 1, b, b, a + 1, b + 1); }
  const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.setIndex(idx); geo.computeVertexNormals();
  const m = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, side: THREE.DoubleSide }));
  m.name = 'peel'; const g = new THREE.Group(); g.add(m); g.rotation.y = 0.35; return { object: g, tags: ['soft'] };
}

function chocolate() {
  const map = canvasTex(256, 192, (g, w, h) => {
    g.fillStyle = '#3b2114'; g.fillRect(0, 0, w, h);
    for (let x = 0; x < 4; x++) for (let y = 0; y < 3; y++) {
      const px = x * 64 + 5, py = y * 64 + 5, grad = g.createLinearGradient(px, py, px + 54, py + 54); grad.addColorStop(0, '#5a3620'); grad.addColorStop(1, '#3a2012');
      g.fillStyle = grad; g.beginPath(); g.roundRect(px, py, 54, 54, 6); g.fill();
    }
  });
  const m = new THREE.Mesh(new RoundedBoxGeometry(0.64, 0.07, 0.48, 3, 0.014), new THREE.MeshPhysicalMaterial({ map, bumpMap: map, bumpScale: 2, roughness: 0.4, clearcoat: 0.5, clearcoatRoughness: 0.3 }));
  m.name = 'bar'; const g = new THREE.Group(); g.add(m); g.rotation.y = 0.25; return { object: g, tags: ['brittle'] };
}

function hotdog() {
  const g = new THREE.Group();
  const bun = new THREE.Mesh(new THREE.CapsuleGeometry(0.16, 0.6, 10, 20), new THREE.MeshStandardMaterial({ color: 0xe0b06a, roughness: 0.85 }));
  bun.rotation.z = Math.PI / 2; bun.scale.set(1, 1, 1.05); bun.scale.y = 1; bun.name = 'bun';
  const bunWrap = new THREE.Group(); bunWrap.add(bun); bunWrap.scale.set(1, 0.42, 1.05);
  const sausage = new THREE.Mesh(new THREE.CapsuleGeometry(0.095, 0.74, 10, 20), new THREE.MeshPhysicalMaterial({ color: 0xb6452c, roughness: 0.4, clearcoat: 0.35 }));
  sausage.rotation.z = Math.PI / 2; sausage.position.y = 0.105; sausage.position.z = 0; sausage.name = 'sausage';
  g.add(bunWrap, sausage); g.rotation.y = 0.3; return { object: g, tags: ['soft', 'liquid'], hints: { goo: [[0.75, 0.2, 0.1], [0.9, 0.75, 0.2]] } };
}

function mystery() {
  const map = canvasTex(128, 128, (g, w, h) => { g.fillStyle = '#7b6fb0'; g.fillRect(0, 0, w, h); g.fillStyle = '#fff'; g.font = 'bold 90px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('?', 64, 70); });
  const m = new THREE.Mesh(new RoundedBoxGeometry(0.4, 0.4, 0.4, 4, 0.05), new THREE.MeshStandardMaterial({ map, roughness: 0.5 }));
  const g = new THREE.Group(); g.add(m); g.rotation.y = 0.5; return { object: g, tags: [] };
}

export const builders = { egg, fork, banana, 'chocolate bar': chocolate, 'hot dog': hotdog };
const aliases = { eggs: 'egg', forks: 'fork', 'metal fork': 'fork', bananas: 'banana', chocolate: 'chocolate bar', 'chocolate bars': 'chocolate bar', hotdog: 'hot dog', 'hot dogs': 'hot dog', hotdogs: 'hot dog', sausage: 'hot dog' };
export function resolveBuilder(name) {
  const n = name.toLowerCase().trim().replace(/^(a|an|the|some)\s+/, '');
  const key = aliases[n] || n;
  return builders[key] ? { key, build: builders[key] } : { key: n, build: mystery };
}
