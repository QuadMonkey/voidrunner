import * as THREE from 'three';
import { spawnModel } from '../core/assets.js';
import { patchMaterial } from '../core/atmosphere.js';

const a = new THREE.Vector3(), b = new THREE.Vector3(), push = new THREE.Vector3(), ZERO = new THREE.Vector3();
const { clamp, damp, lerp, smoothstep } = THREE.MathUtils;
const rand = (lo, hi) => lo + Math.random() * (hi - lo);

export const flashMaterial = patchMaterial(new THREE.MeshBasicMaterial({ color: new THREE.Color(5, 4.4, 4) }));
/** White-hot blink on every mesh under root. */
export function setFlash(root, on) {
  root.traverse((o) => { if (o.isMesh) { o.userData.mat ??= o.material; o.material = on ? flashMaterial : o.userData.mat; } });
}

/**
 * Enemies fly in the player's moving frame: (x, y, rel) with rel = metres ahead of the player.
 * Subclasses implement think(dt) and may override damage(). A live enemy is also a weapon target (see weapons.js).
 */
export class Enemy {
  static hp = 20; static r = 3; static score = 100; static size = 1; static model = 'shard';
  static scale = 1.25; // over life size, so silhouettes carry at range
  constructor(g, x, y, rel) {
    const C = this.constructor;
    Object.assign(this, { g, x, y, rel, t: 0, alive: true, gone: false, lockable: true, flashT: 0, bank: 0, faceY: Math.PI, scoreValue: C.score, size: C.size, r: C.r, type: C.model });
    this.hp = this.hpMax = C.hp * g.diff.hp * (1 + g.depth * 0.35);
    this.model = spawnModel(C.model); this.model.scale.setScalar(C.scale); g.scene.add(this.model);
    this.model.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.frustumCulled = false; } });
    this.pos = new THREE.Vector3(x, y, g.player.pos.z - rel); this.vel = new THREE.Vector3(0, 0, -g.player.speed); this.prev = this.pos.clone();
    this.fireScale = g.diff.fire * 1.5 * (1 + g.depth * 0.2 + g.sectorI * 0.15);
  }
  node(name, out) { return this.model.nodes[name].getWorldPosition(out); }
  update(dt) {
    if (this.gone) return; // killed by a weapon after the last enemy update
    this.t += dt; this.prev.copy(this.pos);
    this.think(dt);
    if (this.gone || !this.alive) return;
    this.place(dt);
    this.vel.copy(this.pos).sub(this.prev).divideScalar(Math.max(dt, 1e-3));
    this.orient(dt);
    if (this.flashT > 0 && (this.flashT -= dt) <= 0) setFlash(this.model, false);
    if (this.pos.z > this.g.player.pos.z + 30 || this.rel > 700) this.gone = true;
  }
  place() {
    const { world, player } = this.g; const z = player.pos.z - this.rel;
    push.set(0, 0, 0); this.pos.set(this.x, this.y, z); world.avoid(this.pos, this.r, push);
    this.x += clamp(push.x, -45, 45) * this.g.dt; this.y += clamp(push.y, -45, 45) * this.g.dt;
    this.y = clamp(this.y, world.floorAt(z) + this.r, world.ceilAt(z) - this.r);
    this.pos.set(this.x, this.y, z);
  }
  orient(dt) {
    this.bank = damp(this.bank, clamp(this.vel.x / 55, -1, 1) * 0.8, 6, dt);
    this.model.position.copy(this.pos);
    this.model.rotation.set(clamp(-this.vel.y / 90, -0.5, 0.5), this.faceY, this.bank, 'YXZ');
  }
  shoot(from, speed, lead, opts) { this.g.weapons.enemyShot(from, this.g.weapons.leadDir(from, speed, lead, b), speed, opts); }
  damage(n) {
    if (!this.alive) return false;
    this.hp -= n; this.flashT = 0.06; setFlash(this.model, true);
    if (this.hp <= 0) this.die();
    return false;
  }
  die() {
    this.alive = false; this.gone = true;
    const { vfx, audio } = this.g;
    vfx.explosion(this.pos, a.copy(this.vel).multiplyScalar(0.75), this.size, 'choir');
    audio.play(this.size > 2 ? 'explodeM' : 'explodeS', this.pos);
    this.g.onKill(this);
  }
  remove() { if (this.flashT > 0) setFlash(this.model, false); this.g.scene.remove(this.model); this.alive = false; }
}

export class Shard extends Enemy {
  static hp = 20; static r = 4.6; static score = 100; static model = 'shard'; static scale = 1.45;
  /** squad: shared { cx, cy, dir, phase } so the flight reads as one gesture. i: place in line. */
  constructor(g, squad, i) { super(g, squad.dir * 70, 28, -10); this.s = squad; this.i = i; this.t = -i * 0.32; this.shotT = rand(1.4, 3); this.burst = 0; }
  think(dt) {
    const { s, g } = this, t = this.t, w = g.world, z = g.player.pos.z - this.rel;
    const mid = (w.floorAt(z) + w.ceilAt(z)) / 2, h = (w.ceilAt(z) - w.floorAt(z)) / 2 - 5;
    const inn = smoothstep(t, 0, 2), out = smoothstep(t, 13, 15.5);
    // Overtake from behind the player, weave ahead, then peel away up into the ceiling.
    this.rel = lerp(-14, 86 + 24 * Math.sin(t * 0.7 + s.phase), inn) + out * 260;
    const tx = lerp(s.dir * 66, Math.sin(t * 0.95 + s.phase) * 36, inn), ty = lerp(mid + s.dir * 6, mid + Math.sin(t * 1.7 + s.phase * 2) * h * 0.8, inn) + out * 20;
    this.x += (tx - this.x) * Math.min(1, dt * 4); this.y += (ty - this.y) * Math.min(1, dt * 4);
    if (t > 16) this.gone = true;
    if (t < 2 || out > 0) return;
    this.shotT -= dt * this.fireScale;
    if (this.shotT <= 0) { this.burst = 4; this.shotT = rand(2.4, 4); this.gap = 0; }
    if (this.burst && (this.gap -= dt) <= 0) {
      this.burst--; this.gap = 0.13; this.shoot(this.node('HP_gun', a), 165, 0.75, { dmg: 7, size: 0.75, stretch: 0.012 });
      g.audio.play('enemyShot', this.pos);
    }
  }
}

export class Reaper extends Enemy {
  static hp = 60; static r = 5.2; static score = 250; static size = 1.6; static model = 'reaper';
  constructor(g, ember) {
    super(g, clamp(ember.pos.x + rand(-20, 20), -46, 46), 60, 330);
    this.ember = ember; ember.claimed = this; this.state = 'seek'; this.beam = null;
  }
  think(dt) {
    const { g, ember: e } = this, w = g.world, z = g.player.pos.z - this.rel, ceil = w.ceilAt(z);
    if (this.state === 'seek') {
      if (!e || e.dead || e.pos.z > g.player.pos.z - 60) { this.release(); this.state = 'flee'; return; }
      const er = g.player.pos.z - e.pos.z; // meet the Ember where it will be liftable
      this.rel = damp(this.rel, clamp(er, 150, 330), 1.8, dt);
      const drop = smoothstep(330 - er, 0, 130);
      this.x = damp(this.x, e.pos.x, 2, dt); this.y = lerp(ceil - 7, w.floorAt(z) + 13, drop);
      if (er < 172 && Math.abs(this.x - e.pos.x) < 8) {
        this.state = 'lift'; e.lift(this); this.beam = g.vfx.beam(0xffb050, 1.5); this.sound = g.audio.loop('tractor', this.pos); this.liftT = 0;
      }
    } else if (this.state === 'lift') {
      this.liftT += dt; this.rel = damp(this.rel, 135, 0.7, dt);
      this.x += Math.sin(this.t * 1.3) * 9 * dt;
      const k = this.liftT / (8.5 / Math.sqrt(this.fireScale));
      this.y = lerp(w.floorAt(z) + 13, ceil - 5, k);
      this.progress = k;
      this.node('HP_tractor', a); this.beam.set(a, e.pos, 0.7 + 0.3 * Math.sin(this.t * 22)); this.sound.move(this.pos);
      if (k >= 1) { // absorbed: the Marrow turns the survivor into a Ravager
        g.embers.lose(e, true); this.ember = null; this.release();
        g.vfx.explosion(this.pos, this.vel, 1.4, 'ember');
        this.alive = false; this.gone = true;
        g.enemies.add(new Ravager(g, this.x, this.y - 3, this.rel));
      }
    } else { this.rel += 90 * dt; this.y = damp(this.y, ceil - 5, 2, dt); }
  }
  orient(dt) {
    super.orient(dt);
    const g = this.state === 'lift' ? 0.45 : Math.sin(this.t * 2) * 0.12;
    this.model.nodes.P_arm_L.rotation.x = this.model.nodes.P_arm_R.rotation.x = damp(this.model.nodes.P_arm_L.rotation.x, g, 5, dt);
  }
  release() { this.beam?.dispose(); this.beam = null; this.sound?.stop(); this.sound = null; if (this.ember) { this.ember.claimed = null; this.ember = null; } }
  die() { if (this.ember?.state === 'lifted') this.ember.fall(); this.release(); super.die(); }
  remove() { this.release(); super.remove(); }
}

export class Ravager extends Enemy {
  static hp = 90; static r = 4.6; static score = 400; static size = 1.8; static model = 'ravager';
  constructor(g, x, y, rel) { super(g, x, y, rel); this.shotT = 1.6; this.dodge = 0; this.dodgeCd = 0; this.off = rand(0, 6); }
  think(dt) {
    const { g } = this, p = g.player.pos;
    this.rel = damp(this.rel, this.t > 24 ? 720 : 84 + 16 * Math.sin(this.t * 0.8 + this.off), 1.4, dt);
    this.dodgeCd -= dt;
    if (g.weapons.over === this && this.dodgeCd <= 0) { this.dodge = Math.random() < 0.5 ? -1 : 1; this.dodgeCd = rand(1.4, 2.4); }
    this.dodge = damp(this.dodge, 0, 2.6, dt);
    this.x = clamp(damp(this.x, p.x + Math.sin(this.t * 1.1 + this.off) * 15, 1.7, dt) + this.dodge * 62 * dt, -50, 50);
    this.y = damp(this.y, p.y + Math.cos(this.t * 1.4 + this.off) * 9, 1.7, dt);
    this.shotT -= dt * this.fireScale;
    const charge = clamp(1 - this.shotT / 0.5, 0, 1), jaw = this.shotT < 0.5 ? charge * 0.55 : 0;
    this.model.nodes.P_jaw_L.rotation.y = jaw; this.model.nodes.P_jaw_R.rotation.y = -jaw;
    if (this.shotT <= 0) {
      this.shotT = rand(1.9, 2.8);
      this.node('HP_core', a); g.weapons.leadDir(a, 150, 0.5, b); const bx = b.x, by = b.y, bz = b.z;
      for (let i = -2; i <= 2; i++) g.weapons.enemyShot(a, b.set(bx + i * 0.075, by + Math.abs(i) * 0.03, bz), 150, { dmg: 8, size: 0.95 });
      g.audio.play('enemyShot', this.pos, { gain: 1.4, rate: 0.75 });
    }
  }
}

export class Lancer extends Enemy {
  static hp = 70; static r = 4.6; static score = 300; static size = 1.6; static model = 'lancer';
  constructor(g, x, y) { super(g, x, y, 560); this.state = 'aim'; this.wait = rand(1.2, 2.2); this.hold = rand(205, 250); this.at = new THREE.Vector3(); this.shots = 0; this.beam = g.vfx.beam(0xff3a18, 0.35); this.beam.visible = false; }
  think(dt) {
    const { g } = this, pl = g.player;
    this.rel = damp(this.rel, this.shots >= 4 ? 760 : this.hold, this.shots >= 4 ? 0.8 : 1.6, dt);
    this.model.nodes.P_ring.rotation.z += dt * (this.state === 'charge' ? 14 : 2);
    if (this.t < 2.2 || this.shots >= 4) return;
    this.wait -= dt * (this.state === 'aim' ? this.fireScale : 1);
    if (this.state === 'aim') {
      this.x = damp(this.x, pl.pos.x * 0.5 + Math.sin(this.t) * 20, 0.8, dt);
      if (this.wait <= 0) { this.state = 'charge'; this.wait = 1.1; this.at.set(pl.pos.x, pl.pos.y, 0); g.audio.play('lanceCharge', this.pos); }
    } else {
      this.node('HP_gun', a);
      if (this.state === 'charge') {
        // Tracks where you are heading, then commits for the last third of a second: that is the moment to move.
        if (this.wait > 0.34) { this.at.x = damp(this.at.x, pl.pos.x + pl.vel.x * 0.35, 7, dt); this.at.y = damp(this.at.y, pl.pos.y + pl.vel.y * 0.35, 7, dt); }
        if (this.wait <= 0) { this.state = 'fire'; this.wait = 0.38; this.hitDone = false; this.beam.dispose(); this.beam = g.vfx.beam(0xff3a18, 2.6); g.audio.play('lanceFire', this.pos); g.cam.shake(0.2); }
      }
      b.set(this.at.x, this.at.y, pl.pos.z).sub(a).multiplyScalar(1.35).add(a);
      this.beam.visible = true; this.beam.set(a, b, this.state === 'fire' ? 1.6 : this.wait > 0.34 ? 0.3 : Math.sin(this.t * 70) > 0 ? 0.9 : 0.2);
      if (this.state === 'fire') {
        if (!this.hitDone && pl.alive && Math.hypot(pl.pos.x - this.at.x, pl.pos.y - this.at.y) < 3.6) { this.hitDone = true; pl.damage(26, this.pos); }
        if (this.wait <= 0) { this.state = 'aim'; this.wait = rand(2, 3); this.shots++; this.beam.dispose(); this.beam = g.vfx.beam(0xff3a18, 0.35); this.beam.visible = false; }
      }
    }
  }
  remove() { this.beam.dispose(); super.remove(); }
}

export class Bulwark extends Enemy {
  static hp = 260; static r = 7; static score = 600; static size = 3; static model = 'bulwark';
  constructor(g, x, y) { super(g, x, y, 420); this.open = 0; this.cycle = 0; this.fired = 0; }
  think(dt) {
    const { g } = this;
    this.rel = damp(this.rel, this.t > 26 ? -60 : 112, this.t > 26 ? 0.5 : 1.2, dt);
    this.x = damp(this.x, clamp(g.player.pos.x * 0.6 + Math.sin(this.t * 0.5) * 22, -42, 42), 0.7, dt);
    this.y = damp(this.y, g.player.pos.y + Math.sin(this.t * 0.8) * 6, 0.7, dt);
    this.cycle += dt * Math.min(1.35, this.fireScale); const c = this.cycle % 4.6;
    this.open = damp(this.open, c > 2.6 ? 1 : 0, 7, dt);
    if (c < 2.6) this.fired = 0;
    else if (c > 3 + this.fired * 0.42 && this.fired < 3) {
      this.fired++; this.node('HP_gun', a); g.weapons.leadDir(a, 125, 0.4, b); const bx = b.x, by = b.y, bz = b.z;
      for (let i = -2; i <= 2; i++) g.weapons.enemyShot(a, b.set(bx + i * 0.11, by + (this.fired - 2) * 0.05, bz), 125, { dmg: 11, size: 1.35 });
      g.audio.play('enemyShot', this.pos, { gain: 1.6, rate: 0.55 });
    }
    this.model.nodes.P_shield_L.rotation.y = this.open * 0.95; this.model.nodes.P_shield_R.rotation.y = -this.open * 0.95;
  }
  damage(n, at, source) {
    if ((source === 'pulse' || source === 'parry') && this.open < 0.45) { super.damage(n * 0.06); return true; }
    return super.damage(source === 'pulse' ? n * 1.4 : n);
  }
}

export class Mite extends Enemy {
  static hp = 8; static r = 2.4; static score = 50; static size = 0.7; static model = 'mite';
  constructor(g, x, y, rel) { super(g, x, y, rel); this.off = rand(0, 6.28); this.spin = rand(-5, 5); this.close = rand(58, 82); }
  think(dt) {
    const { g } = this, p = g.player, k = smoothstep(400 - this.rel, 0, 330) * 1.5;
    this.rel -= this.close * dt;
    if (this.rel > 14) { // stops homing at the end, so a late juke works
      this.x = damp(this.x, p.pos.x + Math.sin(this.t * 3 + this.off) * this.rel * 0.09, k, dt); this.y = damp(this.y, p.pos.y + Math.cos(this.t * 2.6 + this.off) * this.rel * 0.07, k, dt);
    }
    if (p.alive && Math.abs(this.rel) < 5 && Math.hypot(this.x - p.pos.x, this.y - p.pos.y) < 3.4) { if (p.rolling) g.addChain(0.2); else p.damage(12, this.pos); this.die(); }
  }
  orient() { this.model.position.copy(this.pos); this.model.rotation.set(0, this.faceY, this.t * this.spin, 'YXZ'); }
}

export class Turret extends Enemy {
  static hp = 50; static r = 4; static score = 150; static size = 1.6; static model = 'turret'; static scale = 1;
  constructor(g, x, up, z) { super(g, x, 0, g.player.pos.z - z); this.up = up; this.z = z; this.shotT = rand(0.4, 1.4); this.burst = 0; this.seat(); }
  seat() {
    const w = this.g.world, i = this.up ? w.floorAt(this.z) - 2 : w.ceilAt(this.z) + 2.5;
    this.model.position.set(this.x, i, this.z); this.model.rotation.set(0, Math.PI, this.up ? 0 : Math.PI, 'YXZ');
    this.pos.set(this.x, i + (this.up ? 4 : -4), this.z);
  }
  think(dt) {
    const { g } = this; this.rel = g.player.pos.z - this.z;
    if (this.rel > 330 || this.rel < 40) return;
    const head = this.model.nodes.P_head; // aim the head in its own mounted frame
    a.copy(g.player.pos); this.model.worldToLocal(a).sub(head.position);
    head.rotation.set(Math.atan2(a.y, Math.hypot(a.x, a.z)), Math.atan2(-a.x, -a.z), 0, 'YXZ');
    this.shotT -= dt * this.fireScale;
    if (this.shotT <= 0) { this.burst = 4; this.gap = 0; this.shotT = rand(1.8, 2.6); }
    if (this.burst && (this.gap -= dt) <= 0) {
      this.burst--; this.gap = 0.16; this.node('HP_gun', a);
      this.shoot(a, 170, 0.8, { dmg: 8, size: 0.8, stretch: 0.012 }); g.audio.play('enemyShot', this.pos, { rate: 1.2 });
    }
  }
  place() { this.seat(); }
  orient() {}
  die() { this.g.vfx.explosion(this.pos, ZERO, 1.2, 'iron'); super.die(); }
}

export const ENEMY_MODELS = ['shard', 'reaper', 'ravager', 'lancer', 'bulwark', 'mite', 'turret'];

export class Enemies {
  constructor(g) { this.g = g; this.list = []; }
  add(e) { this.list.push(e); this.g.targets.push(e); return e; }
  update(dt) {
    for (let i = 0; i < this.list.length; i++) this.list[i].update(dt); // may append while iterating
    if (this.list.some((e) => e.gone)) {
      for (const e of this.list) if (e.gone) e.remove();
      this.list = this.list.filter((e) => !e.gone); this.g.targets = this.g.targets.filter((e) => !e.gone);
    }
  }
  clear() { for (const e of this.list) e.remove(); this.list = []; this.g.targets = []; }

  /** Spawn a wave entry: [seconds, kind, amount]. */
  wave(kind, n) {
    const { g } = this, w = g.world, z = g.player.pos.z, mid = (d) => (w.floorAt(z - d) + w.ceilAt(z - d)) / 2;
    n = kind === 'reaper' || kind === 'bulwark' ? n : Math.max(1, Math.round(n * g.diff.count));
    if (kind === 'shard') { const s = { dir: Math.random() < 0.5 ? -1 : 1, phase: rand(0, 6) }; for (let i = 0; i < n; i++) this.add(new Shard(g, s, i)); }
    else if (kind === 'reaper') for (let i = 0; i < n; i++) this.add(new Reaper(g, g.embers.placeAhead(430 + i * 120)));
    else if (kind === 'ravager') for (let i = 0; i < n; i++) this.add(new Ravager(g, rand(-40, 40), mid(400), 420 + i * 60));
    else if (kind === 'lancer') for (let i = 0; i < n; i++) this.add(new Lancer(g, (i - (n - 1) / 2) * 34, mid(300) + rand(-10, 10)));
    else if (kind === 'bulwark') for (let i = 0; i < n; i++) this.add(new Bulwark(g, (i - (n - 1) / 2) * 44, mid(300)));
    else if (kind === 'mite') { const cx = rand(-30, 30), cy = mid(420); for (let i = 0; i < n; i++) this.add(new Mite(g, cx + rand(-24, 24), cy + rand(-14, 14), 400 + i * 13)); }
    else if (kind === 'turret') for (let i = 0; i < n; i++) this.add(new Turret(g, rand(-46, 46), Math.random() < 0.6, z - 420 - i * 75));
  }
}
