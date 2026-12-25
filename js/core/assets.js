import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { materials } from './materials.js';

const models = new Map();

/** Load GLBs by name from assets/models/. Missing or broken files throw: a game with holes in it is worse than an error. */
export async function loadModels(names, onProgress = () => {}) {
  const loader = new GLTFLoader();
  let done = 0;
  await Promise.all(names.map(async (name) => {
    const g = await loader.loadAsync(new URL(`../../assets/models/${name}.glb`, import.meta.url).href);
    g.scene.traverse((o) => {
      if (!o.isMesh) return;
      const m = materials[o.material.name];
      if (!m) throw new Error(`${name}.glb uses unknown material "${o.material.name}"`);
      o.material = m;
      if (!o.geometry.attributes.color) {
        const c = new Float32Array(o.geometry.attributes.position.count * 3).fill(1);
        o.geometry.setAttribute('color', new THREE.BufferAttribute(c, 3));
      }
    });
    g.scene.updateMatrixWorld(true);
    models.set(name, g.scene);
    onProgress(++done / names.length);
  }));
}

/** Cloned scene graph for articulated things. Named nodes: P_* moving parts, HP_* hardpoints. */
export function spawnModel(name) {
  const src = models.get(name);
  if (!src) throw new Error(`Model not loaded: ${name}`);
  const root = src.clone(true);
  root.nodes = {};
  root.traverse((o) => { if (o.name) root.nodes[o.name] = o; });
  return root;
}

const flat = new Map();
/** Model baked down to one geometry per material, for InstancedMesh. */
export function flattenModel(name) {
  if (flat.has(name)) return flat.get(name);
  const byMat = new Map();
  models.get(name).traverse((o) => {
    if (!o.isMesh) return;
    let g = o.geometry.clone().applyMatrix4(o.matrixWorld);
    for (const a of Object.keys(g.attributes)) if (!['position', 'normal', 'uv', 'color'].includes(a)) g.deleteAttribute(a);
    if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
    // Exporters may emit RGBA or normalised integer colour; merge needs one layout.
    const c = g.attributes.color, n = c.count, rgb = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { rgb[i * 3] = c.getX(i); rgb[i * 3 + 1] = c.getY(i); rgb[i * 3 + 2] = c.getZ(i); }
    g.setAttribute('color', new THREE.BufferAttribute(rgb, 3));
    if (!g.index) g.setIndex([...Array(g.attributes.position.count).keys()]);
    if (!byMat.has(o.material)) byMat.set(o.material, []);
    byMat.get(o.material).push(g);
  });
  const parts = [...byMat].map(([material, gs]) => ({ material, geometry: gs.length > 1 ? mergeGeometries(gs) : gs[0] }));
  flat.set(name, parts);
  return parts;
}
