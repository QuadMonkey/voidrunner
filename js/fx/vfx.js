// All particles, trails, beams and explosions. Particle motion is computed in the vertex shader from spawn data.
// Positions are plain float32 world coordinates: at z = -20000 the error is about 2 mm, below anything visible.
import * as THREE from 'three';
import { atmo, GLSL_BEND, GLSL_FOG, patchMaterial } from '../core/atmosphere.js';

const { random: rnd, min, max } = Math;
const range = (a, b) => a + (b - a) * rnd();
const TAU = Math.PI * 2;

// ---------------------------------------------------------------- noise texture
/** Tileable 256^2: r,g = two fbm fields, b = billowed fbm, a = fine grain. */
function makeNoise() {
  const N = 256, data = new Uint8Array(N * N * 4);
  const lattice = Array.from({ length: 4 }, () => Float32Array.from({ length: 4096 }, rnd));
  const value = (l, x, y, p) => {
    const xi = x | 0, yi = y | 0, fx = x - xi, fy = y - yi;
    const u = fx * fx * (3 - 2 * fx), w = fy * fy * (3 - 2 * fy);
    const at = (i, j) => l[((j % p) * 64 + (i % p)) & 4095];
    const a = at(xi, yi), b = at(xi + 1, yi), c = at(xi, yi + 1), d = at(xi + 1, yi + 1);
    return a + (b - a) * u + (c - a + (a - b + d - c) * u) * w;
  };
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    for (let c = 0; c < 4; c++) {
      let sum = 0, amp = 0.5, p = c === 3 ? 32 : 4;
      for (let o = 0; o < 5 && p <= 64; o++, p *= 2, amp *= 0.55) {
        let n = value(lattice[c], x / N * p, y / N * p, p);
        if (c === 2) n = Math.abs(n * 2 - 1);
        sum += (n - 0.5) * amp;
      }
      data[(y * N + x) * 4 + c] = max(0, min(255, ((c === 2 ? 0.55 : 0.5) + sum * 1.25) * 255));
    }
  }
  const t = new THREE.DataTexture(data, N, N);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

// ---------------------------------------------------------------- shared GLSL
const MOTION = /* glsl */`
attribute vec4 aA, aB, aC, aD, aE, aF; // pos+t0, vel+life, size0 size1 drag gravity, colour+seed, colour2+extra, colour3+alpha
uniform float uT;
vec3 motion(float t) {
  float k = max(aC.z, 0.01), e = (1.0 - exp(-k * t)) / k;
  return aA.xyz + aB.xyz * e + vec3(0.0, aC.w * (t - e) / k, 0.0);
}
`;
const VHEAD = GLSL_BEND + MOTION + 'const vec4 DEAD = vec4(2.0, 2.0, 2.0, 1.0);\n';

const PUFF_V = VHEAD + /* glsl */`
varying vec2 vUv; varying vec3 vP, vHot, vMid, vSmoke; varying vec4 vI;
void main() {
  float t = uT - aA.w, a = t / aB.w;
  if (t < 0.0 || a >= 1.0) { gl_Position = DEAD; return; }
  vec4 mv = viewMatrix * vec4(motion(t), 1.0);
  mv.xyz = vrBend(mv.xyz);
  float size = mix(aC.x, aC.y, 1.0 - pow(1.0 - a, 3.0));
  float ang = aD.w * 40.0 + (fract(aD.w * 7.0) - 0.5) * a * 2.2;
  float c = cos(ang), s = sin(ang);
  vec2 q = position.xy;
  mv.xy += mat2(c, s, -s, c) * q * size;
  vUv = q; vP = mv.xyz; vHot = aD.rgb; vSmoke = aE.rgb; vMid = aF.rgb;
  // fade out close to the camera so a puff never slaps the whole screen
  vI = vec4(a, aE.w, aF.w * smoothstep(1.0, 6.0 + size, -mv.z), aD.w);
  gl_Position = projectionMatrix * mv;
}`;
const PUFF_F = GLSL_FOG + /* glsl */`
uniform sampler2D uNoise;
varying vec2 vUv; varying vec3 vP, vHot, vMid, vSmoke; varying vec4 vI;
void main() {
  float a = vI.x, heat = vI.y, seed = vI.w;
  vec2 off = vec2(seed * 13.1, seed * 7.7);
  vec2 warp = texture2D(uNoise, vUv * 0.17 + off + a * 0.07).rg - 0.5;
  vec2 q = vUv + warp * 0.75;
  vec2 st = q * 0.23 + off.yx - warp * a * 0.2;
  float n = texture2D(uNoise, st).b, fine = texture2D(uNoise, st * 2.7 + 0.37).b;
  n = n * 0.82 + fine * 0.18;
  float body = (1.0 - length(q) * 1.08) + (n - 0.55) * 1.8 - a * a * 0.75;
  float d = smoothstep(0.0, 0.26 + a * 0.35, body) * smoothstep(1.0, 0.72, length(vUv));
  float fade = smoothstep(0.0, 0.04, a) * (1.0 - smoothstep(0.55, 1.0, a)) * vI.z;
  if (d * fade < 0.004) discard;
  // self shadow: compare with the density a step towards the light (screen up)
  float lit = clamp((n - texture2D(uNoise, st + vec2(0.0, 0.045)).b * 0.7 - fine * 0.3) * 2.2 + 0.45 + vUv.y * 0.25, 0.0, 1.0);
  float temp = heat * pow(1.0 - a, 1.6) * (0.25 + n * 1.25 + body * 0.35);
  float e = smoothstep(0.12, 0.6, temp);
  vec3 fire = mix(vMid, vHot, smoothstep(0.42, 0.9, temp)) * e;
  fire += vec3(dot(vHot, vec3(0.3))) * smoothstep(0.88, 1.25, temp);
  fire *= 0.3 + 0.8 * fine * fine + 0.6 * lit * lit;
  float al = d * fade * mix(0.92, 0.7, e);
  vec3 smoke = vSmoke * (0.3 + 1.25 * lit) * mix(1.0, 0.25, min(heat, 1.0) * (1.0 - smoothstep(0.15, 0.55, a))) + vMid * heat * 0.05 * (1.0 - lit) * (1.0 - a);
  float f = vrFogAmount(vP);
  gl_FragColor = vec4(mix(smoke * (1.0 - e), vrSky(normalize(vP)), f) * al + fire * d * fade * (1.0 - f), al);
}`;

const SPARK_V = VHEAD + /* glsl */`
varying vec2 vUv; varying vec3 vCol;
void main() {
  float t = uT - aA.w, a = t / aB.w;
  if (t < 0.0 || a >= 1.0) { gl_Position = DEAD; return; }
  vec3 h = vrBend((viewMatrix * vec4(motion(t), 1.0)).xyz);
  vec3 tl = vrBend((viewMatrix * vec4(motion(max(t - aC.y, 0.0)), 1.0)).xyz);
  vec3 axis = h - tl; float len = length(axis);
  axis = len > 1e-4 ? axis / len : vec3(1.0, 0.0, 0.0);
  float w = max(aC.x, -h.z * 0.0011); // never thinner than a pixel, or it shimmers
  vec3 side = normalize(cross(axis, h)) * w;
  vec3 p = mix(tl - axis * w, h + axis * w, position.x * 0.5 + 0.5) + side * position.y;
  vUv = position.xy;
  vCol = mix(aD.rgb, aE.rgb, a) * (1.0 - a * a) * (0.75 + 0.25 * sin(uT * 40.0 + aD.w * 50.0)) * smoothstep(0.5, 4.0, -h.z);
  gl_Position = projectionMatrix * vec4(p, 1.0);
  vCol *= 1.0 - 0.7 * min(length(h) / 600.0, 1.0);
}`;
const SPARK_F = /* glsl */`
varying vec2 vUv; varying vec3 vCol;
void main() {
  float m = max(0.0, 1.0 - vUv.y * vUv.y) * max(0.0, 1.0 - vUv.x * vUv.x);
  gl_FragColor = vec4(vCol * m * (0.35 + 0.65 * smoothstep(-1.0, 0.8, vUv.x)), 1.0);
}`;

// aE.w: 0 = flash, 1 = shock ring
const GLOW_V = VHEAD + /* glsl */`
varying vec2 vUv; varying vec3 vCol, vP; varying vec3 vI;
void main() {
  float t = uT - aA.w, a = t / aB.w;
  if (t < 0.0 || a >= 1.0) { gl_Position = DEAD; return; }
  vec4 mv = viewMatrix * vec4(motion(t), 1.0);
  mv.xyz = vrBend(mv.xyz);
  float size = mix(aC.x, aC.y, 1.0 - pow(1.0 - a, 3.0));
  mv.xy += position.xy * size;
  vUv = position.xy; vP = mv.xyz; vCol = aD.rgb; vI = vec3(a, aE.w, aD.w);
  gl_Position = projectionMatrix * mv;
}`;
const GLOW_F = GLSL_FOG + /* glsl */`
uniform sampler2D uNoise;
varying vec2 vUv; varying vec3 vCol, vP; varying vec3 vI;
void main() {
  float d = length(vUv); if (d >= 1.0) discard;
  float a = vI.x, ang = atan(vUv.y, vUv.x) / 6.2831853;
  vec3 c;
  if (vI.y < 0.5) {
    float ray = texture2D(uNoise, vec2(ang * 3.0 + vI.z, vI.z * 3.0 + a * 0.1)).g;
    float core = exp(-d * d * 30.0);
    float halo = exp(-d * 5.0) * 0.35 + pow(ray, 6.0) * exp(-d * 2.6) * 1.6;
    float k = (1.0 - a) * (1.0 - a);
    c = (vCol * (core + halo) + vec3(max(vCol.r, max(vCol.g, vCol.b))) * core * core * 0.8) * k * smoothstep(1.0, 0.55, d);
  } else {
    float n = texture2D(uNoise, vec2(ang * 4.0 + vI.z, d * 0.4 - a * 0.3)).r;
    float r = 0.9 + (n - 0.5) * 0.07, w = 0.006 + 0.016 * (1.0 - a);
    vec3 x = (vec3(d) - r - vec3(0.006, 0.0, -0.006)) / w; // slight colour fringe reads as refraction
    vec3 band = exp(-x * x);
    float wake = smoothstep(0.45, r, d) * step(d, r) * smoothstep(0.45, 0.85, n) * 0.07;
    c = vCol * (band * (0.2 + 0.7 * smoothstep(0.25, 0.75, n)) + wake) * pow(1.0 - a, 2.2) * smoothstep(1.0, 0.96, d);
  }
  gl_FragColor = vec4(c * (1.0 - vrFogAmount(vP)) * smoothstep(0.5, 5.0, -vP.z), 1.0);
}`;

const DUST_V = GLSL_BEND + GLSL_FOG + /* glsl */`
attribute vec4 aSeed;
uniform vec3 uCentre; uniform float uStretch, uT;
varying vec2 vUv; varying float vA;
void main() {
  const vec3 box = vec3(70.0, 40.0, 90.0);
  vec3 drift = vec3(sin(uT * 0.3 + aSeed.w * 30.0), cos(uT * 0.23 + aSeed.w * 17.0), 0.0) * 0.8;
  vec3 p = mod(aSeed.xyz * box + drift - uCentre, box) - 0.5 * box;
  float edge = 1.0 - smoothstep(0.7, 1.0, max(abs(p.x) * 2.0 / box.x, max(abs(p.y) * 2.0 / box.y, abs(p.z) * 2.0 / box.z)));
  p += uCentre;
  vec3 h = vrBend((viewMatrix * vec4(p, 1.0)).xyz);
  vec3 tl = vrBend((viewMatrix * vec4(p - vec3(0.0, 0.0, uStretch), 1.0)).xyz);
  vec3 axis = h - tl; float len = length(axis);
  axis = len > 1e-4 ? axis / len : vec3(1.0, 0.0, 0.0);
  float w = max(0.008 + 0.022 * fract(aSeed.w * 9.0), -h.z * 0.0009);
  vec3 q = mix(tl - axis * w, h + axis * w, position.x * 0.5 + 0.5) + normalize(cross(axis, h)) * w * position.y;
  vUv = position.xy;
  vA = edge * smoothstep(2.0, 9.0, -h.z) * (1.0 - vrFogAmount(h)) * (0.15 + 0.5 * aSeed.w) / (1.0 + len * 0.4);
  gl_Position = projectionMatrix * vec4(q, 1.0);
}`;
const DUST_F = /* glsl */`
varying vec2 vUv; varying float vA;
void main() {
  float m = max(0.0, 1.0 - vUv.y * vUv.y) * max(0.0, 1.0 - vUv.x * vUv.x);
  gl_FragColor = vec4(vec3(0.5, 0.62, 0.68) * m * vA, 1.0);
}`;

const BEAM_V = GLSL_BEND + /* glsl */`
uniform vec3 uFrom, uTo; uniform float uWidth;
varying vec2 vUv; varying vec3 vP; varying float vLen;
void main() {
  vec3 a = (viewMatrix * vec4(uFrom, 1.0)).xyz, b = (viewMatrix * vec4(uTo, 1.0)).xyz;
  vec3 p = vrBend(mix(a, b, position.x));
  vec3 axis = vrBend(mix(a, b, min(position.x + 0.04, 1.0))) - vrBend(mix(a, b, max(position.x - 0.04, 0.0)));
  p += normalize(cross(axis, p) + vec3(0.0, 1e-5, 0.0)) * position.y * uWidth * 2.2;
  vUv = position.xy; vP = p; vLen = distance(uFrom, uTo);
  gl_Position = projectionMatrix * vec4(p, 1.0);
}`;
const BEAM_F = GLSL_FOG + /* glsl */`
uniform sampler2D uNoise; uniform vec3 uColor; uniform float uI, uT;
varying vec2 vUv; varying vec3 vP; varying float vLen;
void main() {
  float x = vUv.x * vLen, y = vUv.y;
  float n = texture2D(uNoise, vec2(x * 0.022 - uT * 1.7, y * 0.12 + uT * 0.3)).r;
  float m = texture2D(uNoise, vec2(x * 0.11 - uT * 4.1, y * 0.35)).g;
  float wob = y + (n - 0.5) * 0.22;
  float core = exp(-wob * wob * 55.0) * (0.75 + 0.55 * m);
  float glow = exp(-abs(y) * 5.5) * (0.35 + 1.3 * n);
  float strands = exp(-pow((abs(y + (m - 0.5) * 0.9) - 0.08) * 16.0, 2.0)) * n;
  float ends = smoothstep(0.0, min(0.5, 1.0 / vLen), vUv.x) * smoothstep(1.0, 1.0 - min(0.5, 1.5 / vLen), vUv.x);
  vec3 c = uColor * (core * 3.0 + glow * 0.8 + strands * 2.4) + vec3(2.0) * core * core;
  gl_FragColor = vec4(c * uI * ends * smoothstep(1.0, 0.7, abs(y)) * (1.0 - vrFogAmount(vP)) * smoothstep(0.3, 3.0, -vP.z), 1.0);
}`;

const TRAIL_V = GLSL_BEND + /* glsl */`
attribute vec3 aTan; attribute vec2 aUv; uniform float uWidth;
varying vec2 vUv; varying vec3 vP;
void main() {
  vec3 p = vrBend((viewMatrix * vec4(position, 1.0)).xyz);
  vec3 t = mat3(viewMatrix) * aTan;
  vec3 s = cross(t, p); float l = length(s);
  p += (l > 1e-5 ? s / l : vec3(0.0)) * aUv.y * uWidth * 0.5 * (1.0 - aUv.x * 0.8);
  vUv = aUv; vP = p;
  gl_Position = projectionMatrix * vec4(p, 1.0);
}`;
const TRAIL_F = GLSL_FOG + /* glsl */`
uniform vec3 uColor; uniform float uAlpha;
varying vec2 vUv; varying vec3 vP;
void main() {
  float e = max(0.0, 1.0 - vUv.y * vUv.y), k = pow(1.0 - vUv.x, 1.7);
  vec3 c = uColor * (e * e * 0.9 + pow(e, 8.0) * 1.3 * k) * k;
  gl_FragColor = vec4(c * uAlpha * (1.0 - vrFogAmount(vP)) * smoothstep(0.5, 6.0, -vP.z), 1.0);
}`;

// Raymarched plume in nozzle units: radius 1 at z = 0, exhaust along +z.
const JET_V = GLSL_BEND + /* glsl */`
varying vec3 vL, vP;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  mv.xyz = vrBend(mv.xyz);
  vL = position; vP = mv.xyz;
  gl_Position = projectionMatrix * mv;
}`;
const JET_F = GLSL_FOG + /* glsl */`
uniform sampler2D uNoise; uniform vec3 uColor, uCam; uniform float uPower, uT, uSteps;
varying vec3 vL, vP;
void main() {
  vec3 rd = normalize(vL - uCam);
  float len = 2.0 + 8.0 * uPower;
  float A = max(dot(rd.xy, rd.xy), 1e-5), B = dot(vL.xy, rd.xy), C = dot(vL.xy, vL.xy) - 1.7;
  float h = B * B - A * C; if (h <= 0.0) discard;
  h = sqrt(h);
  float rz = abs(rd.z) < 1e-5 ? 1e-5 : rd.z;
  float za = (-0.1 - vL.z) / rz, zb = (len - vL.z) / rz;
  float t0 = max(max((-B - h) / A, min(za, zb)), 0.0), t1 = min((-B + h) / A, max(za, zb));
  if (t1 <= t0) discard;
  float ds = (t1 - t0) / uSteps;
  float t = t0 + ds * fract(52.98 * fract(dot(gl_FragCoord.xy, vec2(0.0671, 0.00584))));
  vec3 col = vec3(0.0); float T = 1.0;
  for (int i = 0; i < 24; i++) {
    if (float(i) >= uSteps) break;
    vec3 p = vL + rd * t; t += ds;
    float z = max(p.z, 0.0), zn = clamp(z / len, 0.0, 1.0);
    float R = mix(1.0, 0.3, sqrt(zn));
    float r2 = dot(p.xy, p.xy) / (R * R);
    float n = texture2D(uNoise, vec2(p.x * 0.17 + p.y * 0.07, z * 0.085 - uT * 2.3)).g
            + texture2D(uNoise, vec2(p.y * 0.19 - p.x * 0.05, z * 0.14 - uT * 3.7)).r - 1.0;
    float fall = pow(1.0 - zn, 1.5);
    float sheath = exp(-r2 * 2.8) * clamp(0.55 + n * 3.0, 0.0, 2.0);
    float core = exp(-r2 * 11.0);
    float dia = pow(0.5 + 0.5 * cos((z - 1.0) * 3.6 - n * 0.5), 5.0) * exp(-r2 * 8.0) * fall * fall * step(0.45, z);
    float noz = exp(-z * z * 3.0) * exp(-r2 * 2.5);
    vec3 e = uColor * (sheath * 0.42 * fall + noz * 1.0)
           + mix(uColor, vec3(1.0), 0.55) * (core * fall * 1.0 + dia * 1.7 + noz * core * 1.2);
    col += T * e * ds;
    T *= exp(-ds * (sheath * 0.12 + core * 0.3) * fall);
  }
  col *= 0.35 + 0.65 * min(uPower, 1.6);
  col = col / (1.0 + col * 0.22); // soft ceiling: on screen all game, must not blind
  gl_FragColor = vec4(col * (1.0 - vrFogAmount(vP)), 1.0);
}`;

// ---------------------------------------------------------------- pools
const STRIDE = 24;
/** Fixed ring buffer of instances in one interleaved buffer: one draw call, uploads only what changed. */
class Pool {
  constructor(scene, base, cap, material, order) {
    this.cap = cap; this.next = 0; this.used = 0; this.until = 0;
    this.data = new Float32Array(cap * STRIDE);
    this.buf = new THREE.InstancedInterleavedBuffer(this.data, STRIDE).setUsage(THREE.DynamicDrawUsage);
    const g = this.geo = new THREE.InstancedBufferGeometry();
    g.index = base.index;
    for (const k in base.attributes) g.setAttribute(k, base.attributes[k]);
    'ABCDEF'.split('').forEach((k, i) => g.setAttribute('a' + k, new THREE.InterleavedBufferAttribute(this.buf, 4, i * 4)));
    g.instanceCount = 0;
    this.mesh = new THREE.Mesh(g, material);
    this.mesh.frustumCulled = false; this.mesh.renderOrder = order; this.mesh.visible = false;
    scene.add(this.mesh);
  }
  add(x, y, z, t0, vx, vy, vz, life, s0, s1, drag, grav, r, g, b, seed, r2, g2, b2, ex, r3 = 0, g3 = 0, b3 = 0, al = 1) {
    const i = this.next, d = this.data;
    let o = i * STRIDE;
    d[o++] = x; d[o++] = y; d[o++] = z; d[o++] = t0; d[o++] = vx; d[o++] = vy; d[o++] = vz; d[o++] = life;
    d[o++] = s0; d[o++] = s1; d[o++] = drag; d[o++] = grav; d[o++] = r; d[o++] = g; d[o++] = b; d[o++] = seed;
    d[o++] = r2; d[o++] = g2; d[o++] = b2; d[o++] = ex; d[o++] = r3; d[o++] = g3; d[o++] = b3; d[o] = al;
    this.next = (i + 1) % this.cap;
    if (i >= this.used) this.geo.instanceCount = this.used = i + 1;
    // one growing range per upload; the renderer clears it after sending it
    const u = this.buf.updateRanges;
    if (!u.length) this.buf.addUpdateRange(i * STRIDE, STRIDE);
    else {
      const lo = min(u[0].start, i * STRIDE), hi = max(u[0].start + u[0].count, (i + 1) * STRIDE);
      u[0].start = lo; u[0].count = hi - lo;
    }
    this.buf.needsUpdate = true;
    this.until = max(this.until, t0 + life);
    this.mesh.visible = true;
  }
  clear() { this.next = this.used = this.until = 0; this.geo.instanceCount = 0; this.mesh.visible = false; }
}

function quad() {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  return g;
}

/** Jagged lump: an icosahedron with pushed-in and pulled-out corners, flat shaded. */
function chunkGeometry() {
  const g = new THREE.IcosahedronGeometry(1, 0), p = g.attributes.position, seen = new Map();
  for (let i = 0; i < p.count; i++) {
    const key = `${p.getX(i).toFixed(3)},${p.getY(i).toFixed(3)},${p.getZ(i).toFixed(3)}`;
    if (!seen.has(key)) seen.set(key, range(0.45, 1.5));
    const s = seen.get(key);
    p.setXYZ(i, p.getX(i) * s, p.getY(i) * s, p.getZ(i) * s);
  }
  g.computeVertexNormals();
  return g;
}

/** aC = size, elongation, drag, gravity; aD = albedo+seed; aE = glow+spin. */
function debrisMaterial(uT) {
  const mat = patchMaterial(new THREE.MeshStandardMaterial({ roughness: 0.62, metalness: 0.25, flatShading: true }));
  const base = mat.onBeforeCompile;
  mat.onBeforeCompile = (s) => {
    base(s);
    s.uniforms.uT = uT;
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\n' + MOTION + 'varying vec3 vCol, vGlow;\nmat3 vrRot; vec3 vrScale; float vrAge;')
      .replace('#include <beginnormal_vertex>', /* glsl */`
        vrAge = uT - aA.w;
        float a01 = vrAge / aB.w;
        float live = step(0.0, vrAge) * step(a01, 1.0) * (1.0 - smoothstep(0.7, 1.0, a01));
        vrScale = aC.x * live * vec3(1.0, 0.8, aC.y);
        vec3 ax = normalize(fract(aD.w * vec3(11.3, 27.7, 41.9)) - 0.5);
        float an = aD.w * 20.0 + aE.w * vrAge, c = cos(an), sn = sin(an);
        vrRot = mat3(c) + (1.0 - c) * outerProduct(ax, ax) + sn * mat3(0.0, ax.z, -ax.y, -ax.z, 0.0, ax.x, ax.y, -ax.x, 0.0);
        vec3 objectNormal = vrRot * normalize(normal / max(vrScale, vec3(1e-4)));
        vCol = aD.rgb; vGlow = aE.rgb * pow(max(1.0 - a01, 0.0), 3.0) + aD.rgb * 0.07;`)
      .replace('#include <begin_vertex>', 'vec3 transformed = vrRot * (position * vrScale) + motion(max(vrAge, 0.0));');
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vCol, vGlow;')
      .replace('#include <color_fragment>', 'diffuseColor.rgb *= vCol;')
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += vGlow;');
  };
  mat.customProgramCacheKey = () => 'vrDebris';
  return mat;
}

const shader = (vertexShader, fragmentShader, uniforms, extra) => new THREE.ShaderMaterial({
  vertexShader, fragmentShader, uniforms: { ...atmo, ...uniforms }, transparent: true, depthWrite: false,
  blending: THREE.AdditiveBlending, ...extra,
});

// ---------------------------------------------------------------- explosion styles (linear HDR)
const KINDS = {
  choir: { hot: [2.0, 0.1, 0.008], mid: [0.6, 0.004, 0.0], smoke: [0.36, 0.3, 0.21], spark: [5, 0.55, 0.12], debris: [0.78, 0.7, 0.55], long: 3.6, puff: 1.3, light: 0xff5a30 },
  ember: { hot: [6.5, 4.2, 1.4], mid: [2.4, 1.05, 0.1], smoke: [0.11, 0.08, 0.045], spark: [7, 4.2, 1.1], debris: [0.5, 0.36, 0.14], long: 1.4, light: 0xffc050 },
  iron: { hot: [6.5, 3.0, 0.9], mid: [2.0, 0.42, 0.04], smoke: [0.01, 0.009, 0.0085], spark: [7, 2.4, 0.4], debris: [0.14, 0.11, 0.095], long: 1.3, light: 0xff8a30 },
  player: { hot: [0.35, 2.4, 3.8], mid: [2.4, 0.75, 0.09], smoke: [0.045, 0.05, 0.058], spark: [2, 3.8, 4.6], debris: [0.4, 0.4, 0.38], long: 1.8, light: 0x9fe8ff },
};

const ZERO = new THREE.Vector3();
const tint = [0, 0, 0];
const hdr = (hex, k, add = 0) => { col.set(hex); tint[0] = col.r * k + add; tint[1] = col.g * k + add; tint[2] = col.b * k + add; return tint; };
const dir = new THREE.Vector3(), v1 = new THREE.Vector3(), v2 = new THREE.Vector3();
const col = new THREE.Color();
const randomDir = () => {
  const z = rnd() * 2 - 1, a = rnd() * TAU, r = Math.sqrt(1 - z * z);
  return dir.set(r * Math.cos(a), r * Math.sin(a), z);
};

export class VFX {
  constructor(scene) {
    this.scene = scene;
    this.uT = { value: 0 };
    this.noise = { value: makeNoise() };
    this.camPos = new THREE.Vector3();
    this.speed = 0;
    this.q = 1;
    this.lightQueue = 0;

    const U = { uT: this.uT, uNoise: this.noise };
    const q = quad();
    this.puffs = new Pool(scene, q, 1024, shader(PUFF_V, PUFF_F, U, {
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, // premultiplied: fire and smoke share a draw
    }), 10);
    this.sparks = new Pool(scene, q, 2048, shader(SPARK_V, SPARK_F, U, { side: THREE.DoubleSide }), 12);
    this.glows = new Pool(scene, q, 160, shader(GLOW_V, GLOW_F, U), 13);
    this.debris = new Pool(scene, chunkGeometry(), 384, debrisMaterial(this.uT), 0);
    this.pools = [this.puffs, this.sparks, this.glows, this.debris];

    const seeds = new Float32Array(900 * 4).map(rnd);
    this.dustGeo = new THREE.InstancedBufferGeometry();
    this.dustGeo.index = q.index;
    this.dustGeo.setAttribute('position', q.attributes.position);
    this.dustGeo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seeds, 4));
    this.dustU = { uCentre: { value: new THREE.Vector3() }, uStretch: { value: 0 } };
    const dust = new THREE.Mesh(this.dustGeo, shader(DUST_V, DUST_F, { ...U, ...this.dustU }, { side: THREE.DoubleSide }));
    dust.frustumCulled = false; dust.renderOrder = 11;
    scene.add(dust);

    this.lights = Array.from({ length: 4 }, () => {
      const light = new THREE.PointLight(0xffffff, 0, 30, 2);
      scene.add(light);
      return { light, pos: new THREE.Vector3(), peak: 0, t: 0, dur: 0 };
    });

    this.blasts = Array.from({ length: 48 }, () => ({ at: -1, pos: new THREE.Vector3(), vel: new THREE.Vector3(), size: 1, kind: 'iron' }));

    // trails, beams and thrusters are recycled so spawning a missile never compiles or allocates twice
    this.free = { trail: {}, beam: [], jet: [] };
    this.trails = new Set();
    this.beams = new Set();
    const jg = new THREE.CylinderGeometry(1.3, 1.3, 15.2, 20, 4);
    jg.rotateX(Math.PI / 2).translate(0, 0, 7.5);
    this.jetGeo = jg;
    this.beamGeo = new THREE.PlaneGeometry(1, 2, 32, 1).translate(0.5, 0, 0);
    this.setQuality(2);
  }

  setQuality(level) {
    const l = max(0, min(3, level | 0));
    this.q = [0.4, 0.65, 1, 1.25][l];
    this.steps = [8, 12, 16, 22][l];
    this.dustGeo.instanceCount = [180, 350, 600, 900][l];
  }

  _n(k) { return max(1, Math.round(k * this.q)); }

  update(dt, camera, speed) {
    const t = this.uT.value += dt;
    this.speed = speed;
    camera.getWorldPosition(this.camPos);
    camera.getWorldDirection(v1);
    this.dustU.uCentre.value.copy(this.camPos).addScaledVector(v1, 38);
    this.dustU.uStretch.value = min(0.05 + speed * 0.016, 4);

    for (const b of this.blasts) if (b.at >= 0 && t >= b.at) { b.at = -1; this._blast(b.pos, b.vel, b.size, KINDS[b.kind], false); }
    for (const p of this.pools) if (p.mesh.visible && t > p.until) p.clear();

    // lights live in unbent space: nudge them by the same curve the geometry gets
    v2.copy(atmo.uBendV.value).applyQuaternion(camera.quaternion);
    for (const L of this.lights) {
      if (!L.peak) continue;
      L.t += dt;
      const k = 1 - L.t / L.dur;
      if (k <= 0) { L.peak = 0; L.light.intensity = 0; continue; }
      L.light.intensity = L.peak * k * k;
      const d = max(0, this.camPos.z - L.pos.z);
      L.light.position.copy(L.pos).addScaledVector(v2, d * d);
    }
  }

  clear() {
    for (const p of this.pools) p.clear();
    for (const b of this.blasts) b.at = -1;
    for (const L of this.lights) { L.peak = 0; L.light.intensity = 0; }
    for (const tr of this.trails) tr.reset();
    for (const b of this.beams) b.visible = false;
  }

  /** intensity: PointLight candela (inverse square); radius: cut-off distance. */
  flash(pos, color, intensity, radius, duration) {
    let best = this.lights[0], worst = Infinity;
    for (const L of this.lights) {
      const k = L.peak ? L.peak * (1 - L.t / L.dur) ** 2 : 0;
      if (k < worst) { worst = k; best = L; }
    }
    if (worst > intensity * 1.5) return; // a brighter flash already owns every light
    best.pos.copy(pos); best.t = 0; best.dur = max(duration, 0.02); best.peak = intensity;
    best.light.color.setHex(color);
    best.light.distance = radius;
    best.light.position.copy(pos);
    best.light.intensity = intensity;
  }

  _glow(p, vx, vy, vz, life, s0, s1, r, g, b, ring = 0, delay = 0) {
    this.glows.add(p.x, p.y, p.z, this.uT.value + delay, vx, vy, vz, life, s0, s1, 0.01, 0, r, g, b, rnd(), 0, 0, 0, ring);
  }

  _spark(p, vx, vy, vz, life, width, streak, drag, grav, c, k = 1) {
    this.sparks.add(p.x, p.y, p.z, this.uT.value, vx, vy, vz, life, width, streak, drag, grav,
      c[0] * k, c[1] * k, c[2] * k, rnd(), c[0] * k * 0.35, c[1] * k * 0.12, c[2] * k * 0.08, 0);
  }

  muzzle(pos, color, size = 1) {
    const c = hdr(color, 5);
    // a gun near the camera is riding along with the player: give the flash the same forward speed
    const vz = pos.distanceToSquared(this.camPos) < 1600 ? -this.speed : 0;
    this._glow(pos, 0, 0, vz, 0.07, size * 1.5, size * 2.2, c[0], c[1], c[2]);
    for (let i = this._n(3); i > 0; i--) {
      randomDir();
      this._spark(pos, dir.x * 8, dir.y * 8, vz - range(10, 40), range(0.06, 0.12), 0.035 * size, 0.02, 1, 0, c, 0.8);
    }
  }

  impact(pos, normal, color, size = 1) {
    const c = hdr(color, 5, 0.4);
    const s = Math.sqrt(size);
    this._glow(pos, 0, 0, 0, 0.11, size * 1.2, size * 2.6, c[0], c[1], c[2]);
    for (let i = this._n(14 * s); i > 0; i--) {
      randomDir().addScaledVector(normal, 0.9).normalize().multiplyScalar(range(8, 34) * s);
      this._spark(pos, dir.x, dir.y, dir.z, range(0.18, 0.5), 0.045 * s, 0.035, 2.5, -18, c);
    }
    this.puffs.add(pos.x, pos.y, pos.z, this.uT.value, normal.x * 4, normal.y * 4, normal.z * 4, 0.55, 0.3 * size, 1.6 * size, 3, 0.5,
      c[0], c[1], c[2], rnd(), 0.09, 0.09, 0.095, 0.85, col.r * 1.5, col.g * 1.5, col.b * 1.5, 0.7); // col still holds the tint
    this.flash(pos, color, 4 * size * size, 10 * s, 0.12);
  }

  smoke(pos, vel = ZERO, size = 1) {
    const g = range(0.03, 0.07);
    this.puffs.add(pos.x, pos.y, pos.z, this.uT.value, vel.x, vel.y, vel.z, range(1.1, 1.7), size * 0.45, size * range(2, 2.8), 2.2, 1.4,
      0, 0, 0, rnd(), g, g, g * 1.08, 0, 0, 0, 0, 0.75);
  }

  shockwave(pos, radius, color, duration = 0.6) {
    col.set(color);
    const k = 3.2;
    this._glow(pos, 0, 0, 0, duration, radius * 0.1, radius * 1.1, col.r * k + 0.15, col.g * k + 0.15, col.b * k + 0.15, 1);
  }

  explosion(pos, vel = ZERO, size = 1, kind = 'iron') {
    const style = KINDS[kind] || KINDS.iron;
    const boss = size >= 7;
    this._blast(pos, vel, boss ? size * 1.15 : size, style, true);
    if (!boss) return;
    const t = this.uT.value;
    let n = this._n(9);
    for (const b of this.blasts) {
      if (b.at >= 0) continue;
      if (n-- <= 0) break;
      b.at = t + 0.12 + rnd() * 1.6;
      b.pos.copy(pos).addScaledVector(randomDir(), range(0.6, 1.9) * size);
      b.vel.copy(vel);
      b.size = range(0.35, 0.7) * size;
      b.kind = KINDS[kind] ? kind : 'iron';
    }
    const [r, g, b] = style.spark;
    this._glow(pos, 0, 0, 0, 1.1, size, size * 9, r * 0.7, g * 0.7, b * 0.7, 1);
    this._glow(pos, 0, 0, 0, 1.6, size * 0.5, size * 6, 0.8, 0.85, 0.9, 1, 0.3);
    this.flash(pos, style.light, 37 * size * size, size * 14, 1.6);
  }

  _blast(pos, vel, size, k, primary) {
    const t = this.uT.value, { x, y, z } = pos, vx = vel.x, vy = vel.y, vz = vel.z;
    const [hr, hg, hb] = k.hot, [mr, mg, mb] = k.mid, [sr, sg, sb] = k.smoke;
    const s = Math.pow(size, 0.85), rs = Math.sqrt(size);
    const life = 0.75 + 0.25 * rs; // big things burn longer

    this._glow(pos, vx * 0.3, vy * 0.3, vz * 0.3, 0.16, s * 2, s * 6, hr + 0.6, hg + 0.6, hb + 0.6);
    this._glow(pos, vx * 0.3, vy * 0.3, vz * 0.3, 0.55 * life, s * 4, s * 7, mr * 0.25, mg * 0.25, mb * 0.25);

    // fireball: a dense slow core and faster outer lobes
    const fire = this._n(primary ? 16 : 10);
    for (let i = 0; i < fire; i++) {
      randomDir();
      const core = i < fire * 0.3, sp = core ? range(1, 4) : range(6, 15), off = core ? 0.25 : 0.55;
      this.puffs.add(x + dir.x * s * off, y + dir.y * s * off, z + dir.z * s * off, t + (core ? 0 : rnd() * 0.07),
        vx + dir.x * sp * s, vy + dir.y * sp * s, vz + dir.z * sp * s, range(0.65, 1.2) * life,
        s * 0.7, s * (k.puff || 1) * (core ? range(3, 3.8) : range(1.7, 2.9)), 4.2, 1.2,
        hr, hg, hb, rnd(), sr, sg, sb, core ? 1.15 : range(0.7, 1.05), mr, mg, mb, 1);
    }
    // lingering smoke, born as the fire dies
    for (let i = this._n(primary ? 9 : 5); i > 0; i--) {
      randomDir();
      const sp = range(2, 7) * s, j = range(0.75, 1.25);
      this.puffs.add(x + dir.x * s, y + dir.y * s, z + dir.z * s, t + range(0.1, 0.35),
        vx + dir.x * sp, vy + dir.y * sp, vz + dir.z * sp, range(1.8, 3.2) * life,
        s * 1.5, s * range(3.2, 4.6), 3.2, range(1, 2.5),
        hr, hg, hb, rnd(), sr * j, sg * j, sb * j, 0.25, mr, mg, mb, 0.9);
    }
    for (let i = this._n(34 * rs); i > 0; i--) {
      randomDir();
      const sp = range(12, 55) * rs;
      this._spark(pos, vx + dir.x * sp, vy + dir.y * sp + 4, vz + dir.z * sp, range(0.35, 1.3) * life,
        range(0.035, 0.085) * rs, range(0.025, 0.07), 2.0, -14, k.spark, range(0.5, 1.3));
    }
    const bone = k === KINDS.choir;
    const [dr, dg, db] = k.debris;
    for (let i = this._n(9 * rs); i > 0; i--) {
      randomDir();
      const sp = range(7, 24) * rs, shade = range(0.65, 1.15), hot = rnd() < 0.5 ? 0.45 : 0.03;
      const thin = bone && rnd() < 0.75;
      this.debris.add(x + dir.x * s, y + dir.y * s, z + dir.z * s, t,
        vx + dir.x * sp, vy + dir.y * sp + 3, vz + dir.z * sp, range(1.3, 2.6) * life,
        range(0.18, 0.46) * s * (thin ? 0.65 : 1), thin ? k.long : range(0.7, 1.4), 0.7, -16,
        dr * shade, dg * shade, db * shade, rnd(), mr * hot, mg * hot, mb * hot, range(-9, 9));
    }
    this._glow(pos, vx * 0.3, vy * 0.3, vz * 0.3, 0.42 * life, s, s * 11, hr * 0.18 + 0.05, hg * 0.18 + 0.05, hb * 0.18 + 0.05, 1);
    const reach = 16 * rs + 10 * size;
    this.flash(pos, k.light, 0.09 * rs * reach * reach, reach, 0.45 * life);
  }

  /** Object3D to parent to a ship at a nozzle. size 1 = 0.5 m nozzle radius, about 4 m of plume at power 1. */
  thruster(color, size = 1) {
    let obj = this.free.jet.pop();
    if (!obj) {
      const u = { uColor: { value: new THREE.Color() }, uCam: { value: new THREE.Vector3() }, uPower: { value: 1 }, uSteps: { value: 16 } };
      const mesh = new THREE.Mesh(this.jetGeo, shader(JET_V, JET_F, { ...u, uT: this.uT, uNoise: this.noise }));
      mesh.frustumCulled = false; mesh.renderOrder = 14;
      obj = new THREE.Object3D();
      obj.add(mesh);
      obj.u = u;
      const phase = rnd() * 7;
      mesh.onBeforeRender = (r, s, camera) => {
        u.uCam.value.setFromMatrixPosition(camera.matrixWorld);
        mesh.worldToLocal(u.uCam.value);
        const p = max(0, min(1.6, obj.power));
        u.uPower.value = p * (1 + 0.035 * Math.sin((this.uT.value + phase) * 47) * Math.sin((this.uT.value + phase) * 29));
        u.uSteps.value = this.steps;
        mesh.material.uniformsNeedUpdate = true;
      };
      obj.dispose = () => { obj.removeFromParent(); if (!this.free.jet.includes(obj)) this.free.jet.push(obj); };
    }
    obj.u.uColor.value.set(color).multiplyScalar(1.25);
    obj.children[0].scale.setScalar(size * 0.5);
    obj.position.set(0, 0, 0); obj.quaternion.identity(); obj.visible = true;
    obj.power = 1;
    return obj;
  }

  trail(color, width = 0.5, points = 24) {
    const list = this.free.trail[points] ||= [];
    const tr = list.pop() || this._makeTrail(points, list);
    tr.mesh.material.uniforms.uColor.value.set(color).multiplyScalar(2);
    tr.mesh.material.uniforms.uWidth.value = width;
    tr.alpha = 1;
    tr.reset();
    this.scene.add(tr.mesh);
    this.trails.add(tr);
    return tr;
  }

  _makeTrail(n, list) {
    const pos = new Float32Array(n * 6), tan = new Float32Array(n * 6), uv = new Float32Array(n * 4), index = [];
    for (let i = 0; i < n; i++) {
      uv.set([i / (n - 1), -1, i / (n - 1), 1], i * 4);
      if (i < n - 1) index.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
    }
    const g = new THREE.BufferGeometry();
    const aPos = new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage);
    const aTan = new THREE.BufferAttribute(tan, 3).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('position', aPos);
    g.setAttribute('aTan', aTan);
    g.setAttribute('aUv', new THREE.BufferAttribute(uv, 2));
    g.setIndex(index);
    const u = { uColor: { value: new THREE.Color() }, uWidth: { value: 1 }, uAlpha: { value: 1 } };
    const mesh = new THREE.Mesh(g, shader(TRAIL_V, TRAIL_F, u, { side: THREE.DoubleSide }));
    mesh.frustumCulled = false; mesh.renderOrder = 12;
    const setTan = (i) => {
      const a = max(0, i - 1) * 6, b = min(n - 1, i + 1) * 6, o = i * 6;
      for (let c = 0; c < 3; c++) tan[o + c] = tan[o + 3 + c] = pos[a + c] - pos[b + c];
    };
    let empty = true;
    const tr = {
      mesh,
      get alpha() { return u.uAlpha.value; },
      set alpha(v) { u.uAlpha.value = v; mesh.visible = !empty && v > 0; },
      reset() { empty = true; mesh.visible = false; },
      push(p) {
        if (empty) for (let i = 0; i < n * 2; i++) { pos[i * 3] = p.x; pos[i * 3 + 1] = p.y; pos[i * 3 + 2] = p.z; }
        else { pos.copyWithin(6, 0, (n - 1) * 6); tan.copyWithin(6, 0, (n - 1) * 6); }
        empty = false;
        pos[0] = pos[3] = p.x; pos[1] = pos[4] = p.y; pos[2] = pos[5] = p.z;
        setTan(0); setTan(1);
        aPos.needsUpdate = aTan.needsUpdate = true;
        mesh.visible = u.uAlpha.value > 0;
      },
      dispose: () => {
        if (!this.trails.delete(tr)) return;
        this.scene.remove(mesh);
        list.push(tr);
      },
    };
    return tr;
  }

  beam(color, width = 0.6) {
    let b = this.free.beam.pop();
    if (!b) {
      const u = { uFrom: { value: new THREE.Vector3() }, uTo: { value: new THREE.Vector3() }, uColor: { value: new THREE.Color() }, uWidth: { value: 1 }, uI: { value: 1 } };
      const mesh = new THREE.Mesh(this.beamGeo, shader(BEAM_V, BEAM_F, { ...u, uT: this.uT, uNoise: this.noise }, { side: THREE.DoubleSide }));
      mesh.frustumCulled = false; mesh.renderOrder = 12;
      b = {
        mesh, u,
        get visible() { return mesh.visible; },
        set visible(v) { mesh.visible = v; },
        set(from, to, intensity = 1) { u.uFrom.value.copy(from); u.uTo.value.copy(to); u.uI.value = intensity; mesh.visible = intensity > 0; },
        dispose: () => {
          if (!this.beams.delete(b)) return;
          this.scene.remove(mesh);
          this.free.beam.push(b);
        },
      };
    }
    b.u.uColor.value.set(color);
    b.u.uWidth.value = width;
    b.visible = false;
    this.scene.add(b.mesh);
    this.beams.add(b);
    return b;
  }
}
