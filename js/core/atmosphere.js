// World bend + directional fog, shared by EVERY material in the game.
// Gameplay happens in a straight corridor along -Z; the vertex shader curves it so the player flies a winding canyon.
import * as THREE from 'three';

export const atmo = {
  uBendV: { value: new THREE.Vector3() },             // curvature, view space
  uFwdV: { value: new THREE.Vector3(0, 0, -1) },      // world -Z, view space
  uUpV: { value: new THREE.Vector3(0, 1, 0) },        // world +Y, view space
  uGlowV: { value: new THREE.Vector3(0, 0, -1) },     // direction of the bent vanishing point, view space
  uFogDensity: { value: 0.0024 },
  uFogColor: { value: new THREE.Color(0x24343c) },
  uFogLow: { value: new THREE.Color(0x2a1a10) },      // tint looking down
  uFogHigh: { value: new THREE.Color(0x30424a) },     // tint looking up
  uGlowColor: { value: new THREE.Color(0xb8d4d0) },   // light at the end of the Seam
  uTime: { value: 0 },
};

const DECL = /* glsl */`
uniform vec3 uBendV, uFwdV;
vec3 vrBend(vec3 v) { float d = max(0.0, dot(v, uFwdV)); return v + uBendV * d * d; }
`;
const FOG = /* glsl */`
uniform vec3 uUpV, uGlowV, uFogColor, uFogLow, uFogHigh, uGlowColor;
uniform float uFogDensity;
vec3 vrSky(vec3 dir) {
  float up = dot(dir, uUpV);
  vec3 c = mix(uFogColor, uFogLow, smoothstep(0.02, -0.45, up));
  c = mix(c, uFogHigh, smoothstep(0.02, 0.5, up));
  float g = max(dot(dir, uGlowV), 0.0);
  return c + uGlowColor * (0.55 * pow(g, 90.0) + 0.22 * pow(g, 14.0));
}
float vrFogAmount(vec3 v) { float d = length(v) * uFogDensity; return 1.0 - exp(-d * sqrt(d)); }
vec3 vrFog(vec3 rgb, vec3 v) { return mix(rgb, vrSky(normalize(v)), vrFogAmount(v)); }
`;
/** GLSL for custom ShaderMaterials. Vertex: viewPos.xyz = vrBend(viewPos.xyz). Fragment: vrFog(rgb, viewPos); additive: rgb *= 1.0 - vrFogAmount(viewPos). */
export const GLSL_BEND = DECL;
export const GLSL_FOG = FOG;

/** Makes a built-in three material bend and fog like the rest of the world. Call once per material. */
export function patchMaterial(mat) {
  mat.fog = false;
  mat.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, atmo);
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vVr;\n' + DECL)
      .replace('#include <project_vertex>', THREE.ShaderChunk.project_vertex.replace(
        'gl_Position = projectionMatrix * mvPosition;',
        'mvPosition.xyz = vrBend(mvPosition.xyz); vVr = mvPosition.xyz; gl_Position = projectionMatrix * mvPosition;'));
    if (mat.userData.orb) s.fragmentShader = s.fragmentShader.replace('#include <emissivemap_fragment>', // hot centre, deep rim: a glowing volume, not a flat disc
      '#include <emissivemap_fragment>\nfloat vrN = max(dot(normal, normalize(vViewPosition)), 0.0); totalEmissiveRadiance *= mix(0.12, 1.5, vrN * vrN * vrN);');
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vVr;\n' + FOG)
      .replace('#include <opaque_fragment>', '#include <opaque_fragment>\n' + (mat.blending === THREE.AdditiveBlending
        ? 'gl_FragColor.rgb *= 1.0 - vrFogAmount(vVr);' : 'gl_FragColor.rgb = vrFog(gl_FragColor.rgb, vVr);'));
  };
  mat.customProgramCacheKey = () => 'vr' + mat.blending + !!mat.userData.orb;
  return mat;
}

const bendW = new THREE.Vector3(), m3 = new THREE.Matrix3(), v = new THREE.Vector3();
/** Set curvature (world x/y, about ±0.00025) then refresh view-space uniforms. Call after the camera moves, before render. */
export function updateAtmosphere(camera, bx, by, time) {
  camera.updateMatrixWorld();
  m3.setFromMatrix4(camera.matrixWorldInverse);
  bendW.set(bx, by, 0);
  atmo.uBendV.value.copy(bendW).applyMatrix3(m3);
  atmo.uFwdV.value.set(0, 0, -1).applyMatrix3(m3);
  atmo.uUpV.value.set(0, 1, 0).applyMatrix3(m3);
  const D = 420;
  atmo.uGlowV.value.set(bx * D * D, by * D * D, -D).applyMatrix3(m3).normalize();
  atmo.uTime.value = time;
}

/** World position -> NDC including the bend. Returns out (z>1 or w<0 means behind: out.z = 2). */
export function projectBent(pos, camera, out) {
  v.copy(pos).applyMatrix4(camera.matrixWorldInverse);
  const d = Math.max(0, v.dot(atmo.uFwdV.value));
  v.addScaledVector(atmo.uBendV.value, d * d);
  const behind = v.z > -0.1;
  out.copy(v).applyMatrix4(camera.projectionMatrix);
  if (behind) out.z = 2;
  return out;
}

/** Big inward-facing sphere drawing the same sky the fog fades to, so geometry dissolves seamlessly. */
export function createSky() {
  const mat = new THREE.ShaderMaterial({
    uniforms: atmo, side: THREE.BackSide, depthWrite: false, depthTest: false,
    vertexShader: 'varying vec3 vV; void main(){ vV = mat3(viewMatrix) * position; gl_Position = projectionMatrix * vec4(vV, 1.0); }',
    fragmentShader: `varying vec3 vV; uniform float uTime; ${FOG}
      void main(){ gl_FragColor = vec4(vrSky(normalize(vV)), 1.0); }`,
  });
  const m = new THREE.Mesh(new THREE.IcosahedronGeometry(50, 4), mat);
  m.frustumCulled = false; m.renderOrder = -1000;
  return m;
}
