// Runs INSIDE a sandboxed, network-less iframe (see itemsandbox.js). Untrusted AI-written code
// executes here: it cannot reach the parent page, cookies, storage, or the network (CSP + sandbox).
// The only thing that leaves is plain JSON describing the 3D object.
import * as THREE from './three.module.js';
import { makeToolkit } from './toolkit.js';

const MAX_TRIS = 150000, MAX_MESHES = 400;
const mulberry32 = (a) => () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

function inspect(root) {
  root.updateMatrixWorld(true);
  let tris = 0, meshes = 0; const names = new Set(), mats = new Set();
  root.traverse((o) => {
    if (o.name) names.add(o.name);
    if (!o.isMesh) return;
    meshes++; const g = o.geometry; tris += Math.floor((g.index ? g.index.count : g.attributes.position.count) / 3);
    (Array.isArray(o.material) ? o.material : [o.material]).forEach((m) => mats.add(m.uuid));
    const p = g.attributes.position.array; for (let i = 0; i < p.length; i += Math.max(1, Math.floor(p.length / 300))) if (!Number.isFinite(p[i])) throw new Error('geometry contains NaN/Infinity positions');
  });
  const box = new THREE.Box3().setFromObject(root), size = box.getSize(new THREE.Vector3());
  if (!meshes) throw new Error('the returned object contains no meshes');
  if (![size.x, size.y, size.z].every(Number.isFinite) || Math.max(size.x, size.y, size.z) <= 0) throw new Error('object has an invalid bounding box');
  if (tris > MAX_TRIS) throw new Error(`too many triangles (${tris}, max ${MAX_TRIS}) - reduce segment counts`);
  if (meshes > MAX_MESHES) throw new Error(`too many meshes (${meshes}, max ${MAX_MESHES})`);
  return { tris, meshes, materials: mats.size, names: [...names], size: [size.x, size.y, size.z].map((v) => +v.toFixed(3)) };
}

addEventListener('message', (e) => {
  if (e.source !== parent) return;
  const { id, code } = e.data || {};
  if (typeof code !== 'string' || code.length > 60000) return parent.postMessage({ id, ok: false, error: 'code missing or too long' }, '*');
  try {
    const rnd = mulberry32(1337); Math.random = rnd;           // deterministic: same code → same item everywhere
    const T = makeToolkit(rnd);
    const root = new Function('THREE', 'T', '"use strict";\n' + code)(THREE, T);
    if (!root || !root.isObject3D) throw new Error('your code must `return` a THREE.Object3D (use T.group(...))');
    const stats = inspect(root);
    parent.postMessage({ id, ok: true, json: root.toJSON(), stats }, '*');
  } catch (err) {
    parent.postMessage({ id, ok: false, error: String((err && err.message) || err).slice(0, 600) }, '*');
  }
});
parent.postMessage({ ready: true }, '*');
