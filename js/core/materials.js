// GLB files carry geometry, UVs, vertex-colour AO and material NAMES only.
// The real materials live here so every mesh shares textures, shaders and per-sector colour.
import * as THREE from 'three';
import { patchMaterial } from './atmosphere.js';

// set: texture set in assets/textures/<set>_{alb,nrm,orm}. e: emissive strength.
const SPEC = {
  M_Hull:      { set: 'hull', color: 0x3a4148, metal: 0.75, rough: 0.55 },
  M_HullLight: { set: 'hull', color: 0xc9cdc8, metal: 0.25, rough: 0.55 },
  M_Accent:    { set: 'hull', color: 0xe8501a, metal: 0.2, rough: 0.5 },
  M_Glass:     { color: 0x0a1418, metal: 0.9, rough: 0.08 },
  M_Engine:    { color: 0x061014, emissive: 0x58d8ff, e: 5 },
  M_Iron:      { set: 'iron', color: 0x57524c, metal: 0.7, rough: 0.8 },
  M_IronDark:  { set: 'iron', color: 0x26262a, metal: 0.8, rough: 0.7 },
  M_Bone:      { set: 'bone', color: 0xcfc8ba, metal: 0.0, rough: 0.6 },
  M_BoneDark:  { set: 'bone', color: 0x3b3a40, metal: 0.35, rough: 0.5 },
  M_Core:      { color: 0x1a0402, emissive: 0xff1c0a, e: 4.5, orb: true },
  M_Lamp:      { color: 0x140a04, emissive: 0xffa040, e: 4 },
  M_Glow:      { color: 0x081012, emissive: 0x9fe8dc, e: 2.2 },
  M_Hazard:    { set: 'iron', color: 0xd89018, metal: 0.3, rough: 0.7 },
  M_Gold:      { set: 'hull', color: 0xe0a848, metal: 0.95, rough: 0.35 },
  M_Molten:    { color: 0x1a0500, emissive: 0xff5a10, e: 3.5 },
};
export const MATERIAL_NAMES = Object.keys(SPEC);
export const materials = {};

export async function createMaterials(maxAniso = 8) {
  const loader = new THREE.TextureLoader();
  const sets = {};
  const load = async (set, kind) => {
    const t = await loader.loadAsync(new URL(`../../assets/textures/${set}_${kind}.jpg`, import.meta.url).href);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = maxAniso;
    if (kind === 'alb') t.colorSpace = THREE.SRGBColorSpace;
    return t;
  };
  await Promise.all(['hull', 'iron', 'bone'].map(async (s) => {
    const [alb, nrm, orm] = await Promise.all(['alb', 'nrm', 'orm'].map((k) => load(s, k)));
    sets[s] = { alb, nrm, orm };
  }));
  for (const [name, s] of Object.entries(SPEC)) {
    const t = sets[s.set];
    const m = new THREE.MeshStandardMaterial({
      name, color: s.color, metalness: s.metal ?? 0, roughness: s.rough ?? 0.6, vertexColors: true,
      ...(t && { map: t.alb, normalMap: t.nrm, roughnessMap: t.orm, metalnessMap: t.orm }),
      ...(s.e && { emissive: s.emissive, emissiveIntensity: s.e }),
    });
    m.userData.orb = s.orb;
    materials[name] = patchMaterial(m);
  }
  return materials;
}

/** Independent copy for one entity (hit flash, dissolve). Dispose it with the entity. */
export function cloneMaterial(mat) { const m = mat.clone(); return patchMaterial(m); }
