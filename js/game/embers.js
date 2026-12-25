// Embers (lifepods to rescue) and pickups.
import * as THREE from 'three';
import { spawnModel } from '../core/assets.js';
import { emit } from '../core/events.js';

const a = new THREE.Vector3();
const { clamp, damp } = THREE.MathUtils;

class Ember {
  constructor(g, x, z) {
    this.g = g; this.model = spawnModel('ember'); g.scene.add(this.model); this.pos = this.model.position;
    this.pos.set(x, g.world.floorAt(z) + 1, z); this.state = 'ground'; this.claimed = null; this.dead = false; this.t = Math.random() * 6; this.vy = 0;
  }
  lift(reaper) { this.state = 'lifted'; this.by = reaper; emit('ember', { state: 'grabbed', pos: this.pos }); this.g.audio.play('emberGrab', this.pos); }
  fall() {
    this.state = 'falling'; this.by = null; this.claimed = null; this.vy = 6; this.rel = this.g.player.pos.z - this.pos.z;
    this.trail = this.g.vfx.trail(0xffc050, 1.1, 30); emit('ember', { state: 'dropped', pos: this.pos });
  }
  update(dt) {
    const { g, pos } = this, pl = g.player; this.t += dt;
    if (this.state === 'lifted') {
      const p = this.by.pos;
      pos.x = damp(pos.x, p.x, 6, dt); pos.y = damp(pos.y, p.y - 9, 5, dt); pos.z = p.z;
    } else if (this.state === 'falling') { // drifts back towards the player as it drops, so it is always catchable
      this.vy = Math.max(-11, this.vy - 13 * dt); this.rel -= (this.rel > 60 ? 48 : 34) * dt;
      pos.y += this.vy * dt; pos.z = pl.pos.z - this.rel;
      const lo = g.world.floorAt(pos.z) + 1; if (pos.y < lo) { pos.y = lo; this.vy = 5; }
      this.trail.push(pos);
    } else pos.y = g.world.floorAt(pos.z) + 1;
    this.model.rotation.set(this.state === 'ground' ? 0 : this.t * 1.3, this.t * 0.8, 0);
    if (pl.alive && this.state !== 'lifted' && a.copy(pos).sub(pl.pos).lengthSq() < 9.5 ** 2) g.embers.save(this);
    else if (pos.z > pl.pos.z + 25) { if (this.state === 'falling') g.embers.lose(this); else this.dead = true; }
  }
  remove() { this.trail?.dispose(); this.trail = null; this.g.scene.remove(this.model); }
}

class Pickup {
  constructor(g, kind, pos, rel) {
    this.g = g; this.kind = kind; this.model = spawnModel('pick_' + kind); g.scene.add(this.model); this.pos = this.model.position; this.pos.copy(pos);
    this.rel = rel ?? g.player.pos.z - pos.z; this.t = 0; this.dead = false;
  }
  update(dt) {
    const { g, pos } = this, pl = g.player, z = pl.pos.z - this.rel; this.t += dt; this.rel -= 42 * dt;
    pos.z = z; pos.y = clamp(pos.y, g.world.floorAt(z) + 5, g.world.ceilAt(z) - 5);
    const d = Math.hypot(pos.x - pl.pos.x, pos.y - pl.pos.y);
    if (this.rel < 90 && d < 26) { const k = 1 - Math.exp(-3.2 * dt); pos.x += (pl.pos.x - pos.x) * k; pos.y += (pl.pos.y - pos.y) * k; } // gentle magnet
    this.model.rotation.set(0.3, this.t * 2.4, 0);
    if (pl.alive && Math.abs(this.rel) < 6 && d < 8) { this.dead = true; g.onPickup(this.kind, pos); } else if (this.rel < -25) this.dead = true;
  }
  remove() { this.g.scene.remove(this.model); }
}

export const EMBER_MODELS = ['ember', 'pick_core', 'pick_hull', 'pick_flux'];

export class Embers {
  constructor(g) { this.g = g; this.list = []; this.picks = []; }
  add(x, z) { const e = new Ember(this.g, x, z); this.list.push(e); return e; }
  /** An unclaimed Ember on the floor about `rel` metres ahead. */
  placeAhead(rel) { return this.add((Math.random() - 0.5) * 76, this.g.player.pos.z - rel); }
  drop(kind, pos, rel) { this.picks.push(new Pickup(this.g, kind, pos, rel)); }
  pickupAhead(kind) { const { player: p, world: w } = this.g, z = p.pos.z - 330; this.drop(kind, a.set((Math.random() - 0.5) * 60, (w.floorAt(z) + w.ceilAt(z)) / 2, z)); }
  save(e) { e.dead = true; this.g.onEmber(true, e.pos); }
  lose(e, taken = false) { e.dead = true; this.g.onEmber(false, e.pos, taken); }
  update(dt) {
    for (const k of ['list', 'picks']) {
      for (const e of this[k]) if (!e.dead) e.update(dt);
      if (this[k].some((e) => e.dead)) { for (const e of this[k]) if (e.dead) e.remove(); this[k] = this[k].filter((e) => !e.dead); }
    }
  }
  clear() { for (const e of [...this.list, ...this.picks]) e.remove(); this.list = []; this.picks = []; }
}
