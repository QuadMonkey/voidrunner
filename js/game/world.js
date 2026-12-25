// The Seam: streams floor, ceiling, walls and obstacles ahead of the player and answers "how far is the nearest solid thing?".
import * as THREE from 'three';
import { flattenModel } from '../core/assets.js';

export const SEG = 48;
const AHEAD = 21, BEHIND = 1, HALF = 60;
const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), P = new THREE.Vector3(), S = new THREE.Vector3(1, 1, 1), E = new THREE.Euler();
const tmp = new THREE.Vector3();
const clamp = THREE.MathUtils.clamp, lerp = THREE.MathUtils.lerp;

/** All copies of one model as InstancedMeshes, refilled from scratch whenever the set changes. */
class Pool {
  constructor(scene, name, cap, shadow) {
    this.cap = cap; this.n = 0;
    this.meshes = flattenModel(name).map(({ geometry, material }) => {
      const m = new THREE.InstancedMesh(geometry, material, cap);
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      m.frustumCulled = false; m.count = 0; m.receiveShadow = true; m.castShadow = shadow && !(material.emissiveIntensity > 1);
      scene.add(m);
      return m;
    });
  }
  begin() { this.n = 0; }
  add(x, y, z, rx = 0, ry = 0, rz = 0) {
    if (this.n >= this.cap) return;
    M.compose(P.set(x, y, z), Q.setFromEuler(E.set(rx, ry, rz)), S);
    for (const m of this.meshes) m.setMatrixAt(this.n, M);
    this.n++;
  }
  end() { for (const m of this.meshes) { m.count = this.n; m.visible = this.n > 0; m.instanceMatrix.needsUpdate = true; } }
}

const boxSdf = (px, py, pz, hx, hy, hz) => {
  const x = Math.abs(px) - hx, y = Math.abs(py) - hy, z = Math.abs(pz) - hz;
  return Math.hypot(Math.max(x, 0), Math.max(y, 0), Math.max(z, 0)) + Math.min(Math.max(x, y, z), 0);
};
// Each obstacle kind: sdf in local space, where a crashed ship should be shoved (local xy), depth for broad phase, optional motion.
const KINDS = {
  obs_pillar: { sdf: (x, y, z) => Math.hypot(x, z) - 5, escape: (p) => { p.x = (p.x < 0 ? -1 : 1) * 9; }, reach: 5 },
  obs_spire_floor: { sdf: (x, y, z) => (y > 30 ? Math.hypot(x, z, y - 30) - 1 : (Math.hypot(x, z) - lerp(6, 1, clamp(y / 30, 0, 1))) * 0.985), escape: (p) => { p.x = (p.x < 0 ? -1 : 1) * 10; }, reach: 6 },
  obs_spire_ceil: { sdf: (x, y, z) => KINDS.obs_spire_floor.sdf(x, -y, z), escape: (p) => { p.x = (p.x < 0 ? -1 : 1) * 10; }, reach: 6 },
  obs_gate: {
    sdf: (x, y, z) => { // solid slab minus the 44 x 26 opening
      const dx = Math.abs(x) - 22, dy = Math.abs(y) - 13, dz = Math.abs(z) - 5;
      const hole = Math.max(dx, dy); // <0 inside the opening
      if (hole < 0) return dz < 0 ? -hole : Math.hypot(hole, dz);
      return dz;
    },
    escape: (p) => { p.x = clamp(p.x, -17, 17); p.y = clamp(p.y, -8, 8); }, reach: 5,
  },
  obs_beam: { sdf: (x, y, z) => boxSdf(x, y, z, 66, 3.5, 3.5), escape: (p) => { p.y = (p.y < 0 ? -1 : 1) * 8; }, reach: 4 },
  obs_piston: { sdf: (x, y, z) => boxSdf(x, y - 35, z, 8, 35, 8), escape: (p) => { p.x = (p.x < 0 ? -1 : 1) * 13; }, reach: 8, dynamic: true },
  obs_rotor: {
    sdf: (x, y, z, o) => {
      const c = Math.cos(-o.a), s = Math.sin(-o.a), lx = x * c - y * s, ly = x * s + y * c;
      return Math.min(boxSdf(lx, ly, z, 58, 4.5, 2), boxSdf(lx, ly, z, 4.5, 58, 2), Math.hypot(Math.max(Math.hypot(x, y) - 6, 0), Math.max(Math.abs(z) - 3, 0)));
    },
    escape: (p, o) => { // to the middle of the nearest open quadrant
      const r = Math.max(14, Math.hypot(p.x, p.y)), q = Math.PI / 2, a = Math.round((Math.atan2(p.y, p.x) - o.a - q / 2) / q) * q + q / 2 + o.a;
      p.x = Math.cos(a) * r; p.y = Math.sin(a) * r;
    }, reach: 4, dynamic: true,
  },
  wreck_a: { sdf: (x, y, z) => Math.hypot(x, y, z) - 9, escape: (p) => { p.x = (p.x < 0 ? -1 : 1) * 15; }, reach: 10, dynamic: true },
  wreck_b: { sdf: (x, y, z) => Math.hypot(x, y, z) - 9, escape: (p) => { p.x = (p.x < 0 ? -1 : 1) * 15; }, reach: 10, dynamic: true },
};
export const WORLD_MODELS = ['floor_a', 'floor_b', 'floor_c', 'floor_d', 'ceil_a', 'ceil_b', 'ceil_c', 'ceil_d', 'wall_a', 'wall_b', 'wall_c',
  ...Object.keys(KINDS), 'lm_arch', 'lm_colossus', 'lm_ark'];

export class World {
  constructor(scene) {
    this.pools = {};
    for (const n of WORLD_MODELS) {
      const cap = /^(floor|ceil)/.test(n) ? 72 : /^wall/.test(n) ? 48 : /^lm/.test(n) ? 6 : 24;
      this.pools[n] = new Pool(scene, n, cap, n.startsWith('obs') || n.startsWith('wreck'));
    }
    this.segs = new Map(); this.obs = []; this.marks = [];
  }

  /** sector: entry of sectors.js. rng: () => 0..1 */
  reset(sector, rng) {
    this.sector = sector; this.rng = rng; this.t = 0;
    this.segs.clear(); this.obs.length = 0; this.marks.length = 0;
    this.gen = 0; this.section = null; this.sectionAt = 0; this.sectionI = 0; this.mid = 28; this.gap = sector.gap ?? 56;
    this.endless = false; this.base = NaN;
    this.update(0, 0);
  }

  /** From the next generated segment on: open, obstacle-free boss arena. */
  enterArena() { this.endless = true; this.section = null; }

  pick(list) { return list[Math.floor(this.rng() * list.length)]; }

  /** Decide the next segment's heights, tiles and obstacles. */
  makeSegment() {
    const i = this.gen++, sec = this.sector, z = -(i + 0.5) * SEG;
    if (!this.section || i >= this.sectionAt + this.section.len) {
      this.section = this.endless ? sec.arena : (sec.sections[this.sectionI++] ?? sec.arena);
      this.sectionAt = i;
      if (this.section.mark) this.marks.push({ name: this.section.mark, z: z - (this.section.markAhead ?? 3) * SEG, x: this.section.markX ?? 0, y: this.section.markY ?? 0, ry: this.section.markRy ?? 0 });
    }
    const s = this.section, k = i - this.sectionAt;
    const wantGap = s.gap ?? 56, wantMid = 28 + (s.mid ?? 0) + Math.sin(i * 0.21) * (s.wave ?? 5);
    this.gap += clamp(wantGap - this.gap, -7, 7); this.mid += clamp(wantMid - this.mid, -4, 4);
    // Heights snap to 2 m so ledges read as deliberate machine steps.
    const floor = Math.round((this.mid - this.gap / 2) / 2) * 2, ceil = Math.round((this.mid + this.gap / 2) / 2) * 2;
    const seg = { floor, ceil, open: !!s.open, f: this.pick(sec.floors), c: this.pick(sec.ceils), w: this.pick(sec.walls), flip: this.rng() < 0.5 };
    this.segs.set(i, seg);
    if (s.obs && k >= (s.lead ?? 2) && (k - (s.lead ?? 2)) % (s.every ?? 3) === 0) this.placeObstacles(s, z, seg, (k - (s.lead ?? 2)) / (s.every ?? 3));
  }

  put(kind, x, y, z, extra) { this.obs.push({ kind, k: KINDS[kind], x, y, z, a: 0, hit: false, passed: false, ...extra }); }

  placeObstacles(s, z, seg, n) {
    const r = this.rng, mid = (seg.floor + seg.ceil) / 2, kind = this.pick(s.obs);
    if (kind === 'pillars') {
      const count = s.count ?? 2, slot = 96 / count, off = r() * slot;
      for (let j = 0; j < count; j++) this.put('obs_pillar', -48 + ((off + j * slot + r() * slot * 0.4) % 96), mid, z + (r() - 0.5) * 30);
    } else if (kind === 'spires') {
      for (let j = 0; j < (s.count ?? 3); j++) {
        const x = (r() - 0.5) * 96, up = r() < 0.5;
        this.put(up ? 'obs_spire_floor' : 'obs_spire_ceil', x, up ? seg.floor - 2 : seg.ceil + 2, z + (r() - 0.5) * 36);
      }
    } else if (kind === 'gate') {
      const slack = Math.max(0, (seg.ceil - seg.floor) / 2 - 15);
      this.put('obs_gate', (r() - 0.5) * 14, mid + (r() - 0.5) * 2 * slack, z);
    } else if (kind === 'beams') {
      const lo = seg.floor + 9, hi = seg.ceil - 9;
      this.put('obs_beam', 0, lerp(lo, hi, n % 2 ? 0.75 + r() * 0.25 : r() * 0.25), z);
      if (seg.ceil - seg.floor > 50 && r() < 0.5) this.put('obs_beam', 0, lerp(lo, hi, 0.5), z - 24);
    } else if (kind === 'crushers') {
      const cols = [-39, -13, 13, 39], safe = Math.floor(r() * 4);
      cols.forEach((x, j) => { if (j !== safe) this.put('obs_piston', x, 0, z, { up: (j + n) % 2 === 0, floor: seg.floor, ceil: seg.ceil, phase: r() * 6.28, rate: 1.1 + r() * 0.5 }); });
    } else if (kind === 'rotor') {
      this.put('obs_rotor', 0, mid, z, { spin: (r() < 0.5 ? -1 : 1) * (0.45 + r() * 0.35), a: r() * 3 });
    } else if (kind === 'wrecks') {
      for (let j = 0; j < (s.count ?? 2); j++) this.put(r() < 0.5 ? 'wreck_a' : 'wreck_b', (r() - 0.5) * 90, lerp(seg.floor + 10, seg.ceil - 10, r()), z + (r() - 0.5) * 40, { spin: (r() - 0.5) * 0.5, tilt: r() * 6, a: r() * 6 });
    }
  }

  update(dt, playerZ) {
    this.t += dt;
    const base = Math.floor(-playerZ / SEG);
    if (base !== this.base) {
      this.base = base;
      while (this.gen <= base + AHEAD) this.makeSegment();
      for (const i of this.segs.keys()) if (i < base - BEHIND) this.segs.delete(i);
      this.obs = this.obs.filter((o) => o.z < playerZ + SEG);
      this.marks = this.marks.filter((m) => m.z < playerZ + 200);
      this.rebuildStatic();
    }
    this.moveDynamic(dt);
  }

  rebuildStatic() {
    const p = this.pools;
    for (const n in p) if (!KINDS[n]?.dynamic) p[n].begin();
    for (const [i, s] of this.segs) {
      const z = -(i + 0.5) * SEG, ry = s.flip ? Math.PI : 0;
      p[s.f].add(0, s.floor, z, 0, ry); p[s.c].add(0, s.ceil, z, 0, ry);
      if (s.open) for (const x of [-120, 120]) { p[s.f].add(x, s.floor - 8, z, 0, ry); p[s.c].add(x, s.ceil + 8, z, 0, ry); }
      else { const y = (s.floor + s.ceil) / 2; p[s.w].add(HALF, y, z); p[s.w].add(-HALF, y, z, 0, Math.PI); }
    }
    for (const o of this.obs) if (!o.k.dynamic) p[o.kind].add(o.x, o.y, o.z);
    for (const m of this.marks) p[m.name].add(m.x, m.y + 28, m.z, 0, m.ry);
    for (const n in p) if (!KINDS[n]?.dynamic) p[n].end();
  }

  moveDynamic(dt) {
    const p = this.pools;
    for (const n in p) if (KINDS[n]?.dynamic) p[n].begin();
    for (const o of this.obs) {
      if (!o.k.dynamic) continue;
      if (o.kind === 'obs_piston') { // slams shut fast, opens slowly
        const c = (this.t * o.rate + o.phase) % 6.28 / 6.28, ext = c < 0.12 ? c / 0.12 : c < 0.35 ? 1 : c < 0.75 ? 1 - (c - 0.35) / 0.4 : 0;
        const reach = lerp(3, (o.ceil - o.floor) * 0.72, ext * ext);
        o.slam = c >= 0.12 && c < 0.15;
        o.y = o.up ? o.floor + reach : o.ceil - reach;
        p[o.kind].add(o.x, o.y, o.z, o.up ? Math.PI : 0);
      } else if (o.kind === 'obs_rotor') { o.a += o.spin * dt; p[o.kind].add(o.x, o.y, o.z, 0, 0, o.a); }
      else { o.a += o.spin * dt; p[o.kind].add(o.x, o.y, o.z, o.tilt, o.a, 0); }
    }
    for (const n in p) if (KINDS[n]?.dynamic) p[n].end();
  }

  height(z, key) {
    const u = -z / SEG, i = Math.floor(u), f = u - i, dir = key === 'floor' ? 1 : -1;
    const h = this.segs.get(i)?.[key] ?? (key === 'floor' ? 0 : 56);
    const next = this.segs.get(i + 1)?.[key] ?? h, prev = this.segs.get(i - 1)?.[key] ?? h;
    // Ramp towards the tighter neighbour so a ledge eases the ship over instead of being a wall.
    let out = h;
    if ((next - h) * dir > 0) out = lerp(h, next, clamp((f - 0.4) / 0.55, 0, 1));
    if ((prev - out) * dir > 0) out = lerp(prev, out, clamp((f - 0.05) / 0.4, 0, 1));
    return out;
  }
  floorAt(z) { return this.height(z, 'floor') + 2; }
  ceilAt(z) { return this.height(z, 'ceil') - 2.5; }

  localSdf(o, x, y, z) {
    if (o.kind === 'obs_piston' && o.up) return o.k.sdf(x - o.x, -(y - o.y), z - o.z, o);
    return o.k.sdf(x - o.x, y - o.y, z - o.z, o);
  }
  /** Distance to the nearest obstacle (not floor or ceiling) within `reach` metres in z. this.near is that obstacle. */
  sdf(p, reach = 14) {
    let best = 1e9; this.near = null;
    for (const o of this.obs) {
      if (Math.abs(p.z - o.z) > o.k.reach + reach) continue;
      const d = this.localSdf(o, p.x, p.y, p.z);
      if (d < best) { best = d; this.near = o; }
    }
    return best;
  }
  /** World xy a ship should be shoved to after hitting obstacle o. */
  escape(o, p, out) {
    out.set(p.x - o.x, p.y - o.y, 0); o.k.escape(out, o); out.x += o.x; out.y += o.y;
    out.x = clamp(out.x, -50, 50); return out;
  }
  /** Steer something flying ahead of the player round obstacles: adds an xy push to out. */
  avoid(p, r, out) {
    for (const ahead of [0, 18, 36]) {
      tmp.set(p.x, p.y, p.z - ahead);
      const d = this.sdf(tmp, 6);
      if (d < r + 5) { this.escape(this.near, tmp, tmp); out.x += (tmp.x - p.x) * 2.2; out.y += (tmp.y - p.y) * 2.2; return; }
    }
  }
}
