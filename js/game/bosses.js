// The three set-piece fights.
//
// createBoss(id, g) with id 'warden' | 'mother' | 'cantor' returns a Boss:
//   name            display name
//   hp              0..1 for the boss bar
//   update(dt)      dt is game time
//   dead            set true once the death sequence has finished; the game then calls remove() and moves on
//   remove()        free models, beams, loops, targets
// A boss pushes its hittable parts into g.targets (see the target contract in weapons.js) and marks them gone = true to drop them.
//
// Bosses live in the player's moving frame (x, y, rel). Bullet patterns are authored as shapes in the player's plane
// (see shoot()), so gap sizes in metres are exactly what is written here.
import * as THREE from 'three';
import { spawnModel } from '../core/assets.js';
import { patchMaterial } from '../core/atmosphere.js';
import { emit } from '../core/events.js';
import { Mite, Reaper, setFlash, flashMaterial } from './enemies.js';

export const BOSS_MODELS = ['boss_warden', 'boss_mother', 'boss_cantor'];

// ---------- tuning ----------
const COMMON = { enter: 3.6, from: 430, death: 3, maxShots: 220 };
const WARDEN = { rel: 94, scale: 1.25, podHp: 1500, coreHp: 7000, lastAt: 0.45, spokes: 4, spokeSpin: 0.55, spokeTick: 0.22, beamHit: 3.6, closedFor: 3.4, openFor: 3.2 };
const MOTHER = { rel: 94, scale: 1.35, ventHp: 2100, coreHp: 11000, gravity: 30, rainStep: 10, rainGap: 11, slamEvery: 8.5, miteEvery: 11, mites: 5, beamHit: 4, slamHit: 5 };
const CANTOR = { rel: 100, scale: 1.15, coreHp: 12500, verse2: 0.66, last: 0.32, gap: 11, ringStep: 9, closedFor: 5.5, openFor: 7, reaperEvery: 13, petalSpeed: 72, petalHit: 5, petalDmg: 22 };

const AIMED = { dmg: 9, size: 1 }, SPOKE = { dmg: 10, size: 1.1 }, BIG = { dmg: 13, size: 2 }, WALL = { dmg: 12, size: 1.25 }, PETAL = { dmg: 9, size: 1.15 };

const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), dirv = new THREE.Vector3(), q = new THREE.Quaternion();
const Z = new THREE.Vector3(0, 0, 1);
const { clamp, damp, lerp, smoothstep } = THREE.MathUtils;
const rand = (lo, hi) => lo + Math.random() * (hi - lo);

// ---------- shared looks (built once, so a boss arriving never compiles twice) ----------
const basic = (r, g, bl, extra) => patchMaterial(new THREE.MeshBasicMaterial({ color: new THREE.Color(r, g, bl), ...extra }));
const ADD = { transparent: true, blending: THREE.AdditiveBlending, depthWrite: false };
const eye = (e) => { const m = new THREE.MeshStandardMaterial({ color: 0x1a0402, emissive: 0xff1c0a, emissiveIntensity: e, roughness: 0.3 }); m.userData.orb = true; return patchMaterial(m); };
const EYE_OPEN = eye(9), EYE_SHUT = eye(1.1), GLOW = basic(2.6, 0.8, 0.15, ADD),
  SHIELD = basic(0.04, 0.14, 0.3, { ...ADD, wireframe: true }), MARK = basic(0.08, 0.7, 0.45, ADD),
  CHARRED = patchMaterial(new THREE.MeshStandardMaterial({ color: 0x17130f, roughness: 0.95, emissive: 0x1a0400 }));
const BALL = new THREE.IcosahedronGeometry(1, 4), CAGE = new THREE.IcosahedronGeometry(1, 1), HOOP = new THREE.TorusGeometry(1, 0.03, 8, 48);

/** A hittable piece of a boss. hp omitted = pure armour. */
class Part {
  constructor(boss, { r, hp = 0, node, offset = null, flash = null }) {
    Object.assign(this, { boss, r: r * boss.T.scale, node, offset, flash, part: true, gone: false, flashT: 0, fresh: true, armoured: !hp, dmgScale: 1 });
    this.hp = this.hpMax = hp * boss.hpScale; this.alive = true; this.lockable = this.assist = !!hp;
    this.pos = new THREE.Vector3(); this.vel = new THREE.Vector3(); this.prev = new THREE.Vector3();
  }
  /** Vulnerable or armoured. */
  expose(on) { this.armoured = !on; this.lockable = this.assist = on && this.alive; }
  follow(dt) {
    this.prev.copy(this.pos); this.node.updateWorldMatrix(true, false);
    if (this.offset) this.pos.copy(this.offset).applyMatrix4(this.node.matrixWorld); else this.pos.setFromMatrixPosition(this.node.matrixWorld);
    if (this.fresh) { this.prev.copy(this.pos); this.fresh = false; this.vel.set(0, 0, -this.boss.g.player.speed); }
    else if (dt > 1e-4) this.vel.copy(this.pos).sub(this.prev).divideScalar(dt);
    if (this.flashT > 0 && (this.flashT -= dt) <= 0) this.blink(false);
  }
  blink(on) { if (this.flash) setFlash(this.flash, on); this.lit = on; }
  damage(n, at, source) {
    if (!this.alive) return false;
    if (this.armoured || !this.hpMax || this.boss.entering) return true;
    this.hp -= n * this.dmgScale; this.flashT = 0.06; this.blink(true);
    if (this.hp <= 0) { this.hp = 0; this.alive = false; this.boss.broke(this); }
    return false;
  }
}

class Boss {
  constructor(g, id, name, T, kind) {
    Object.assign(this, { g, name, T, kind, t: 0, pt: 0, phase: 1, hp: 1, dead: false, dying: 0, entering: true, x: 0, y: 28, rel: COMMON.from, live: 0, smokeT: 0, boomT: 1 });
    this.hpScale = g.diff.hp * (1 + g.depth * 0.35); this.rate = g.diff.fire;
    this.model = spawnModel('boss_' + id); this.model.scale.setScalar(T.scale); g.scene.add(this.model);
    this.model.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.frustumCulled = false; } });
    this.pos = new THREE.Vector3(0, 28, g.player.pos.z - COMMON.from); this.parts = []; this.extra = []; this.beams = [];
    this.hum = g.audio.loop('bossHum', this.pos);
  }

  // ---------- construction ----------
  part(opts) { const p = new Part(this, opts); this.parts.push(p); this.g.targets.push(p); return p; }
  mesh(geo, mat, parent, scale) {
    const m = new THREE.Mesh(geo, mat); m.scale.setScalar(scale); m.frustumCulled = false; parent.add(m); return m;
  }
  /** The red heart: a glow we own (so it can flash alone), a cage that shows while armoured, and its target. */
  makeCore(hp, r, eyeR, out) {
    const at = this.model.nodes.HP_core, hold = new THREE.Object3D(); hold.position.copy(at.position); hold.position.z -= out; this.model.add(hold);
    this.eye = this.mesh(BALL, EYE_SHUT, hold, eyeR); this.cage = this.mesh(CAGE, SHIELD, hold, r + 0.8);
    this.core = this.part({ r, hp, node: hold });
    this.core.blink = (on) => { this.core.lit = on; };
    this.core.expose(false);
  }
  beam(width, color = 0xff3a18) { const bm = this.g.vfx.beam(color, width); bm.visible = false; this.beams.push(bm); return bm; }

  // ---------- attacks ----------
  get floor() { return this.g.world.floorAt(this.g.player.pos.z); }
  get ceil() { return this.g.world.ceilAt(this.g.player.pos.z); }
  /** Fire so the shot crosses the player's plane at (tx, ty), dz / closing seconds from now. Returns the pooled shot. */
  shoot(from, tx, ty, closing, opts, gravity = 0) {
    const g = this.g, dz = g.player.pos.z - from.z;
    if (dz < 10 || this.live >= COMMON.maxShots || tx < -58 || tx > 58 || ty < this.floor + 0.5 || ty > this.ceil - 0.5) return null;
    const T = dz / closing; dirv.set((tx - from.x) / T, (ty - from.y) / T + 0.5 * gravity * T, closing);
    const p = g.weapons.enemyShot(from, dirv, dirv.length(), opts); if (p) this.live++;
    return p;
  }
  /** Aimed shot at the player, offset in metres. */
  aimed(from, ox, oy, closing = 125, opts = AIMED) { const p = this.g.player.pos; return this.shoot(from, p.x + ox, clamp(p.y + oy, this.floor + 2, this.ceil - 2), closing, opts); }
  sound(name, gain = 1, rate = 1) { this.g.audio.play(name, this.pos, { gain, rate }); }
  /** Beam from `from` through the point (x, y) in the player's plane. */
  lance(bm, from, x, y, intensity) { b.set(x, y, this.g.player.pos.z).sub(from).multiplyScalar(1.3).add(from); bm.visible = true; bm.set(from, b, intensity); }
  burn(x, y, radius, dmg) { const pl = this.g.player; if (pl.alive && Math.hypot(pl.pos.x - x, pl.pos.y - y) < radius) pl.damage(dmg, this.pos); }
  hideBeams() { for (let i = 0; i < this.beams.length; i++) this.beams[i].visible = false; }

  // ---------- state ----------
  setPhase(n, toast, pickup) {
    const g = this.g; this.phase = n; this.pt = 0; this.hideBeams(); this.reset();
    emit('boss', { state: 'phase', name: this.name }); g.ui?.toast(toast, 'good');
    g.audio.play('bossWarn', null, { gain: 0.7, rate: 1.2 }); g.cam.shake(0.7);
    g.vfx.shockwave(this.pos, 45, 0xff7040, 0.8);
    for (let i = 0; i < 5; i++) g.vfx.explosion(this.scatter(a, 14), this.drift(), 1.6, this.kind);
    if (pickup) g.embers.drop(pickup, a.set(clamp(this.x, -30, 30), clamp(g.player.pos.y, this.floor + 6, this.ceil - 6), this.pos.z), this.rel);
  }
  scatter(out, r) { return out.set(this.pos.x + rand(-r, r), this.pos.y + rand(-r, r) * 0.6, this.pos.z + rand(2, 9)); }
  drift() { return c.set(0, 0, -this.g.player.speed); }
  total() {
    let hp = 0, max = 0; for (let i = 0; i < this.parts.length; i++) { hp += this.parts[i].hp; max += this.parts[i].hpMax; }
    return max ? hp / max : 0;
  }
  broke(part) {
    const g = this.g; g.vfx.explosion(part.pos, part.vel, 3, this.kind); g.vfx.shockwave(part.pos, 22, 0xffa050, 0.5);
    g.audio.play('explodeL', part.pos); g.cam.shake(0.6); part.blink(false);
    part.lockable = part.assist = false; part.gone = true;
    if (part !== this.core) g.addScore(1000);
  }

  update(dt) {
    if (this.dead) return;
    const g = this.g, pl = g.player; this.t += dt; this.pt += dt;
    this.live = 0; const shots = g.weapons.shots; for (let i = 0; i < shots.length; i++) if (shots[i].on) this.live++;
    const k = Math.min(1, this.t / COMMON.enter), ease = 1 - (1 - k) ** 3;
    if (this.entering && k >= 1) { this.entering = false; this.pt = 0; g.cam.shake(0.9); g.vfx.shockwave(this.pos, 60, 0xff9060, 0.9); this.sound('bossWarn', 1.4, 0.8); }
    this.move(dt);
    this.rel = lerp(COMMON.from, this.T.rel, ease);
    this.pos.set(this.x, this.y, pl.pos.z - this.rel);
    this.model.position.copy(this.pos);
    if (this.dying) this.die(dt);
    else {
      this.pose(dt);
      for (let i = 0; i < this.parts.length; i++) this.parts[i].follow(dt);
      if (!this.entering && pl.alive) this.think(dt); else this.hideBeams();
      this.tick(dt);
      this.hp = this.total();
      this.damageFx(dt);
      if (this.core.alive === false) this.startDeath();
    }
    if (this.eye) {
      const open = !this.core.armoured;
      this.eye.material = this.core.lit ? flashMaterial : open ? EYE_OPEN : EYE_SHUT;
      this.cage.visible = !open && this.core.alive && !this.entering; this.cage.rotation.y += dt * 0.8; this.cage.rotation.x += dt * 0.5;
    }
    if (this.hum) { this.hum.move(this.pos); this.hum.gain(0.45 + 0.55 * this.hp); }
  }
  tick() {}

  damageFx(dt) {
    const hurt = 1 - this.hp, g = this.g;
    if (hurt > 0.25 && (this.smokeT -= dt) <= 0) { this.smokeT = 0.3 - hurt * 0.24; g.vfx.smoke(this.scatter(a, 12), c.set(rand(-3, 3), 5, -g.player.speed * 0.85), 2 + hurt * 2.5); }
    if (hurt > 0.55 && (this.boomT -= dt) <= 0) { this.boomT = rand(0.5, 2) * (1.2 - hurt); g.vfx.explosion(this.scatter(a, 12), this.drift(), 0.9, this.kind); this.sound('explodeS', 0.6); }
  }

  startDeath() {
    const g = this.g; this.dying = 1e-3; this.boomT = 0; this.hp = 0; this.hideBeams(); this.clearHazards();
    for (let i = 0; i < this.parts.length; i++) { const p = this.parts[i]; p.blink(false); p.alive = false; p.gone = true; }
    const shots = g.weapons.shots;
    for (let i = 0; i < shots.length; i++) if (shots[i].on) { shots[i].on = false; g.vfx.impact(shots[i].pos, Z, 0xffa060, 0.5); }
    this.sound('explodeL', 1.4, 0.7);
  }
  die(dt) {
    const g = this.g; this.dying += dt; const k = this.dying / COMMON.death;
    this.model.rotation.x = k * k * 0.45; this.model.rotation.z += dt * k * 0.7; this.model.position.x += Math.sin(this.t * 47) * k * 0.7;
    if ((this.boomT -= dt) <= 0) {
      this.boomT = 0.2 - k * 0.13; g.vfx.explosion(this.scatter(a, 17), this.drift(), rand(1, 2.6), this.kind);
      this.sound(Math.random() < 0.3 ? 'explodeM' : 'explodeS'); g.cam.shake(0.18);
    }
    if (k >= 1) {
      g.vfx.explosion(this.pos, this.drift(), 10, this.kind); g.vfx.shockwave(this.pos, 130, 0xfff0d0, 1.3); g.vfx.flash(this.pos, 0xfff0d0, 6000, 320, 1.2);
      g.audio.play('bossDie', this.pos, { gain: 1.5 }); g.cam.shake(1.5);
      this.model.visible = false; this.hum?.stop(); this.hum = null; this.dead = true;
    }
  }
  clearHazards() {}

  remove() {
    this.clearHazards();
    for (let i = 0; i < this.beams.length; i++) this.beams[i].dispose();
    this.beams.length = 0;
    for (const p of this.parts) { p.blink(false); p.alive = false; p.gone = true; }
    for (const o of this.extra) this.g.scene.remove(o);
    this.g.scene.remove(this.model);
    this.hum?.stop(); this.hum = null;
  }
}

// ====================================================================================================================
// WARDEN: a ring gate with four shield arms. 1 break the pods, 2 open eye (beams and spokes), 3 last vigil (cage).
// ====================================================================================================================
class Warden extends Boss {
  constructor(g) {
    super(g, 'warden', 'WARDEN', WARDEN, 'choir');
    this.arms = [1, 2, 3, 4].map((i) => {
      const node = this.model.nodes['P_arm_' + i], hp = this.model.nodes['HP_gun_' + i];
      const phi = Math.atan2(hp.position.y, hp.position.x);
      return { node, axis: new THREE.Vector3(-Math.sin(phi), Math.cos(phi), 0), pod: this.part({ r: 3.8, hp: WARDEN.podHp, node: hp, flash: node }) };
    });
    this.makeCore(WARDEN.coreHp, 5.5, 2.7, 0.8);
    this.thin = [0, 1, 2, 3].map(() => this.beam(0.35)); this.thick = [0, 1].map(() => this.beam(1.2));
    this.podsLeft = 4; this.orbit = 0; this.fold = 0.2; this.spin = 0.4; this.gun = 0;
    this.reset();
  }
  reset() { this.atk = null; this.wait = 1.2; this.n = 0; this.shotT = 0; this.fired = false; }
  broke(part) {
    super.broke(part);
    const arm = this.arms.find((m) => m.pod === part);
    if (arm) this.podsLeft--;
    if (arm) arm.node.traverse((o) => { if (o.isMesh) o.material = o.userData.mat = CHARRED; });
  }
  move(dt) {
    const g = this.g, z = g.player.pos.z - this.rel, mid = (g.world.floorAt(z) + g.world.ceilAt(z)) / 2;
    this.x = damp(this.x, Math.sin(this.t * 0.33) * 15, 1.5, dt); this.y = damp(this.y, mid + 8 + Math.sin(this.t * 0.61) * 4, 2, dt);
  }
  closed() { return this.phase === 3 && this.pt % (WARDEN.closedFor + WARDEN.openFor) < WARDEN.closedFor; }
  pose(dt) {
    const shut = this.closed();
    const fold = this.entering ? -1.2 : this.phase === 1 ? 0.2 : this.phase === 2 ? -0.45 : shut ? 0.8 : -0.85;
    this.fold = damp(this.fold, fold, this.entering ? 8 : 5, dt);
    // Arms orbit while they are the shield; afterwards they settle back to their rest diagonals.
    if (this.phase === 1) this.orbit += dt * (this.entering ? 1.6 : 0.38); else this.orbit = damp(this.orbit, Math.round(this.orbit / (Math.PI * 2)) * Math.PI * 2, 2, dt);
    for (let i = 0; i < 4; i++) { const m = this.arms[i]; m.node.quaternion.setFromAxisAngle(Z, this.orbit).multiply(q.setFromAxisAngle(m.axis, this.fold)); }
    this.spin = damp(this.spin, this.phase === 3 ? 4.5 : this.atk === 'spokes' ? 2.4 : 0.4, 2, dt);
    this.model.nodes.P_ring.rotation.z += this.spin * dt;
    this.model.rotation.set(0, Math.PI + Math.sin(this.t * 0.4) * 0.06, 0);
  }
  think(dt) {
    const c0 = this.core;
    if (this.phase === 1 && !this.podsLeft) this.setPhase(2, 'The shield is broken. The eye is open', 'hull');
    else if (this.phase === 2 && c0.hp < c0.hpMax * WARDEN.lastAt) this.setPhase(3, 'The Warden closes its arms', 'core');
    c0.expose(this.phase === 2 || (this.phase === 3 && !this.closed()));
    if (this.phase === 3) return this.lastVigil(dt);

    if (!this.atk) {
      if ((this.wait -= dt) > 0) return;
      const list = this.phase === 1 ? ['pods', 'pods', 'spokes'] : ['sweep', 'fans', 'spokes'];
      this.atk = list[this.n++ % list.length]; this.at = 0; this.shotT = 0;
      if (this.atk === 'spokes') { this.sdir = this.n % 2 ? 1 : -1; this.cx = this.x * 0.4; this.cy = (this.floor + this.ceil) / 2; this.a0 = rand(0, 6.28); this.sound('lanceCharge'); }
      if (this.atk === 'sweep') {
        const p = this.g.player.pos, lo = this.floor + 4, hi = this.ceil - 4;
        this.ya = clamp(p.y, lo, hi); this.yb = this.ya + 19 > hi ? this.ya - 19 : this.ya + 19; this.sdir = Math.random() < 0.5 ? 1 : -1; this.sound('lanceCharge');
      }
    }
    this.at += dt;
    if (this[this.atk](dt)) { this.atk = null; this.wait = (this.phase === 1 ? 1.3 : 0.9) / this.rate; this.hideBeams(); }
  }
  /** The pods take turns: a three-shot spread from each. */
  pods(dt) {
    if ((this.shotT -= dt) <= 0) {
      this.shotT = 0.62 / this.rate;
      for (let i = 0; i < 4; i++) {
        const m = this.arms[this.gun++ % 4]; if (!m.pod.alive) continue;
        const p = m.pod.pos; for (let j = -1; j <= 1; j++) this.aimed(p, j * 8, Math.abs(j) * 2, 120);
        this.g.vfx.muzzle(p, 0xff5030, 3); this.g.audio.play('enemyShot', p, { rate: 0.8 });
        break;
      }
    }
    return this.at > 4.2;
  }
  /** A turning wheel of bullets: stay in a wedge and ride it round. */
  spokes(dt) {
    const N = WARDEN.spokes, tele = 1.1, t = this.at - tele, turn = this.a0 + Math.max(0, t) * WARDEN.spokeSpin * this.sdir;
    if (t < 0) {
      for (let k = 0; k < N; k++) { const an = turn + k * Math.PI * 2 / N; this.lance(this.thin[k], this.core.pos, this.cx + Math.cos(an) * 40, this.cy + Math.sin(an) * 40, Math.sin(this.at * 40) > -0.3 ? 0.8 : 0.2); }
      return false;
    }
    this.hideBeams();
    if ((this.shotT -= dt) <= 0) {
      this.shotT += WARDEN.spokeTick / this.rate;
      for (let k = 0; k < N; k++) {
        const an = turn + k * Math.PI * 2 / N;
        for (let r = 9; r <= 44; r += 7) this.shoot(this.core.pos, this.cx + Math.cos(an) * r, this.cy + Math.sin(an) * r, 112, SPOKE);
      }
    }
    if ((this.aimT = (this.aimT || 0) - dt) <= 0) { this.aimT = 1.1 / this.rate; this.aimed(this.core.pos, 0, 0, 135); this.sound('enemyShot', 1.2, 0.7); } // no parking in the middle
    return t > 4.6;
  }
  /** Two beams cross the arena at different heights in opposite directions. */
  sweep() {
    const tele = 1.2, t = this.at - tele, k = clamp(t / 2.7, 0, 1);
    for (let i = 0; i < 2; i++) {
      const from = this.arms[i].pod.pos, x = lerp(-46, 46, k) * (i ? -this.sdir : this.sdir), y = i ? this.yb : this.ya;
      if (t < 0) { this.thick[i].visible = false; this.lance(this.thin[i], from, x, y, Math.sin(this.at * 45) > 0 ? 0.9 : 0.25); this.lance(this.thin[i + 2], from, -x, y, 0.2); }
      else { this.thin[i].visible = this.thin[i + 2].visible = false; this.lance(this.thick[i], from, x, y, 0.8); this.burn(x, y, WARDEN.beamHit, 24); }
    }
    if (t >= 0 && !this.fired) { this.fired = true; this.sound('lanceFire', 1.4); this.g.cam.shake(0.3); }
    if (t <= 2.7) return false;
    this.fired = false; return true;
  }
  fans(dt) {
    if ((this.shotT -= dt) <= 0) {
      this.shotT = 0.75 / this.rate; this.odd = !this.odd;
      for (let j = -3; j <= 3; j++) this.aimed(this.core.pos, (j + (this.odd ? 0.5 : 0)) * 11, 0, 118, SPOKE);
      this.sound('enemyShot', 1.4, 0.6);
    }
    return this.at > 3;
  }
  lastVigil(dt) {
    if ((this.shotT -= dt) > 0) return;
    const shut = this.closed(), cy = (this.floor + this.ceil) / 2;
    if (shut) { // three-armed spiral, winding outwards
      this.shotT = 0.11 / this.rate;
      const r = 9 + (this.pt * 17) % 20;
      for (let k = 0; k < 3; k++) {
        const an = this.pt * 1.25 + k * 2.094;
        this.shoot(this.core.pos, this.x * 0.3 + Math.cos(an) * r, cy + Math.sin(an) * r, 108, SPOKE);
        this.shoot(this.core.pos, this.x * 0.3 + Math.cos(an) * (r + 20), cy + Math.sin(an) * (r + 20), 108, SPOKE);
      }
      if ((this.n = (this.n + 1) % 9) === 0) { this.aimed(this.core.pos, 0, 0, 135); this.sound('enemyShot', 1, 0.6); }
    } else {
      this.shotT = 0.55 / this.rate;
      for (let j = -1; j <= 1; j++) this.aimed(this.core.pos, j * 13, 0, 125);
      this.sound('enemyShot', 1.2, 0.8);
    }
  }
}

// ====================================================================================================================
// FURNACE MOTHER: hangs from the ceiling. 1 molten vents, 2 the jaws open.
// ====================================================================================================================
class Mother extends Boss {
  constructor(g) {
    super(g, 'mother', 'FURNACE MOTHER', MOTHER, 'iron');
    const n = this.model.nodes;
    this.legs = [1, 2, 3, 4, 5, 6].map((i) => n['P_leg_' + i]);
    this.vents = [1, 2, 3, 4].map((i) => {
      const node = n['P_vent_' + i], mouth = new THREE.Vector3(i % 2 ? -0.8 : 0.8, 0.8, -5);
      const part = this.part({ r: 4.2, hp: MOTHER.ventHp, node, offset: mouth, flash: node });
      const glow = this.mesh(BALL, GLOW, node, 1); glow.position.copy(mouth); glow.visible = false;
      part.expose(false);
      return { node, part, glow, heat: 0 };
    });
    this.makeCore(MOTHER.coreHp, 5.2, 2.4, 1);
    this.thin = this.beam(0.4); this.thick = this.beam(1.7, 0xff6a10); this.column = this.beam(0.35, 0xffa030); this.strike = this.beam(1.5, 0xffa030);
    this.ventsLeft = 4; this.jaw = 0; this.lit = [];
    this.y = 40; this.slamT = MOTHER.slamEvery; this.miteT = 7;
    this.reset();
  }
  reset() { this.atk = null; this.wait = 1; this.n = 0; this.slam = 0; this.lit.length = 0; }
  broke(part) {
    super.broke(part);
    const v = this.vents.find((m) => m.part === part);
    if (v) { this.ventsLeft--; v.glow.visible = false; v.node.traverse((o) => { if (o.isMesh && o !== v.glow) o.material = o.userData.mat = CHARRED; }); }
  }
  move(dt) {
    const g = this.g, z = g.player.pos.z - this.rel, ceil = g.world.ceilAt(z);
    this.x = damp(this.x, Math.sin(this.t * 0.24) * 19, 1.2, dt); this.y = damp(this.y, ceil - (this.phase === 2 ? 18 : 14) + Math.sin(this.t * 1.9) * 0.7, 1.6, dt);
  }
  pose(dt) {
    this.model.rotation.set(Math.sin(this.t * 0.9) * 0.03, Math.PI + Math.sin(this.t * 0.24 + 1.57) * 0.12, Math.sin(this.t * 1.9) * 0.025);
    for (let i = 0; i < 6; i++) this.legs[i].rotation.set(Math.sin(this.t * 2.6 + i * 2.1) * 0.13, 0, Math.sin(this.t * 2.6 + i * 2.1 + 1.6) * 0.09);
    if (this.slam > 0) { // the front claw on that side rears up, then drives down
      const k = this.slam; this.legs[this.slamX < this.x ? 1 : 0].rotation.x = k < 1.2 ? -smoothstep(k, 0, 1) * 0.9 : lerp(-0.9, 0.7, clamp((k - 1.2) / 0.12, 0, 1));
    }
    this.jaw = damp(this.jaw, this.phase === 2 && this.pt > 0.3 ? 1 : 0, 3, dt);
    this.model.nodes.P_jaw_L.rotation.y = this.jaw * 1.15; this.model.nodes.P_jaw_R.rotation.y = -this.jaw * 1.15;
  }
  tick(dt) {
    for (let i = 0; i < 4; i++) {
      const v = this.vents[i], on = v.part.alive && this.lit.includes(v);
      v.heat = damp(v.heat, on ? 1 : 0, on ? 3 : 6, dt); v.glow.visible = v.part.alive && v.heat > 0.05;
      v.glow.scale.setScalar(v.heat * (3.2 + Math.sin(this.t * 24 + i) * 0.35));
      v.part.expose(on);
      if (!v.part.alive && Math.random() < dt * 5) this.g.vfx.smoke(v.part.pos, c.set(0, 6, -this.g.player.speed * 0.85), 2.2);
    }
    this.arc(dt);
  }
  /** Gravity for the lobbed shots. A slot whose life has gone back up was reused by someone else. */
  arc(dt) {
    const l = this.arcs ??= Array.from({ length: COMMON.maxShots }, () => ({ p: null, life: 0 }));
    for (let i = 0; i < l.length; i++) {
      const s = l[i]; if (!s.p) continue;
      if (!s.p.on || s.p.life > s.life) { s.p = null; continue; }
      s.life = s.p.life; s.p.vel.y -= MOTHER.gravity * dt;
    }
  }
  lob(from, tx, ty) {
    const p = this.shoot(from, tx, ty, 95, BIG, MOTHER.gravity); if (!p) return;
    const l = this.arcs; for (let i = 0; i < l.length; i++) if (!l[i].p) { l[i].p = p; l[i].life = p.life; return; }
  }
  /** One curtain of molten shot across the arena at height floor + h, with a way through. Higher up is clear. */
  curtain(from, h, gapX) {
    for (let x = -50; x <= 50; x += MOTHER.rainStep) if (Math.abs(x - gapX) > MOTHER.rainGap) this.lob(from, x, this.floor + h);
    this.g.vfx.muzzle(from, 0xff8020, 5); this.g.audio.play('enemyShot', from, { gain: 1.8, rate: 0.45 });
  }
  think(dt) {
    if (this.phase === 1 && !this.ventsLeft) this.setPhase(2, 'The vents are cold. Her jaws open', 'hull');
    this.core.expose(this.phase === 2 && this.jaw > 0.7);
    this.slamAttack(dt);
    if ((this.miteT -= dt) <= 0) {
      this.miteT = MOTHER.miteEvery / this.rate;
      for (let i = 0; i < MOTHER.mites; i++) this.g.enemies.add(new Mite(this.g, this.x + rand(-9, 9), this.y - 9 + rand(-4, 4), this.rel - 8 + i * 5));
      this.g.vfx.explosion(a.set(this.x, this.y - 9, this.pos.z + 6), this.drift(), 1.2, 'iron');
    }
    if (this.phase === 1) this.venting(dt); else this.jaws(dt);
  }
  venting(dt) {
    if (!this.atk) {
      if ((this.wait -= dt) > 0) return;
      const alive = this.vents.filter((v) => v.part.alive);
      const first = alive[this.n++ % alive.length];
      this.lit.length = 0; this.lit.push(first);
      if (alive.length > 1) this.lit.push(alive[(alive.indexOf(first) + 1 + (alive.length > 2 ? 1 : 0)) % alive.length]);
      this.atk = 'vent'; this.at = 0; this.wave = 0; this.gapX = clamp(this.g.player.pos.x + rand(-16, 16), -36, 36); this.sound('lanceCharge', 1.3, 0.7);
    }
    this.at += dt;
    if (this.wave < 4 && this.at > 1.3 + this.wave * 0.7 / this.rate) {
      for (let i = 0; i < this.lit.length; i++) if (this.lit[i].part.alive) this.curtain(this.lit[i].part.pos, 3 + ((this.wave + i * 2) % 4) * 7, this.gapX);
      this.gapX = clamp(this.gapX + rand(-10, 10), -36, 36); this.wave++;
    }
    for (let i = 0; i < this.lit.length; i++) if (this.lit[i].part.alive && Math.random() < dt * 8) this.g.vfx.smoke(this.lit[i].part.pos, c.set(0, 5, -this.g.player.speed * 0.9), 1.4);
    if ((this.aimT = (this.aimT ?? 2) - dt) <= 0) {
      this.aimT = 0.95 / this.rate; this.gun = !this.gun;
      this.model.nodes[this.gun ? 'HP_gun_L' : 'HP_gun_R'].getWorldPosition(a); this.aimed(a, 0, 0, 130); this.aimed(a, this.gun ? 12 : -12, 0, 130); this.sound('enemyShot', 1, 0.8);
    }
    if (this.at > 5.2) { this.atk = null; this.wait = 0.5 / this.rate; this.lit.length = 0; }
  }
  jaws(dt) {
    if (!this.atk) {
      if ((this.wait -= dt) > 0 || this.jaw < 0.7) return;
      this.atk = this.n++ % 2 ? 'rain' : 'furnace'; this.at = 0; this.wave = 0; this.fired = false;
      const p = this.g.player.pos;
      this.by = clamp(p.y, this.floor + 4, this.ceil - 4); this.sdir = p.x > this.x ? -1 : 1;
      this.gapX = clamp(p.x + rand(-16, 16), -36, 36);
      this.sound('lanceCharge', 1.5, this.atk === 'furnace' ? 0.55 : 0.8);
    }
    this.at += dt;
    const from = this.core.pos;
    if (this.atk === 'furnace') {
      const tele = 1.5, t = this.at - tele, x = lerp(-48, 48, clamp(t / 2.8, 0, 1)) * this.sdir;
      if (t < 0) { this.lance(this.thin, from, x, this.by, Math.sin(this.at * 45) > 0 ? 1 : 0.3); this.g.vfx.muzzle(from, 0xff7020, 2 + this.at * 4); }
      else {
        this.thin.visible = false; this.lance(this.thick, from, x, this.by, 0.8); this.burn(x, this.by, MOTHER.beamHit, 26);
        if (!this.fired) { this.fired = true; this.sound('lanceFire', 1.8, 0.6); this.g.cam.shake(0.5); }
        if (this.wave < 4 && t > this.wave * 0.7) { this.wave++; for (let j = -2; j <= 2; j++) this.aimed(from, j * 15, 0, 120, SPOKE); }
      }
      if (t > 2.8) { this.atk = null; this.wait = 0.8 / this.rate; this.thick.visible = false; }
    } else {
      if (this.wave < 6 && this.at > 0.6 + this.wave * 0.55 / this.rate) {
        this.curtain(from, 3 + (this.wave % 3) * 9, this.gapX); this.gapX = clamp(this.gapX + rand(-12, 12), -36, 36); this.wave++;
        for (let j = -1; j <= 1; j++) this.aimed(from, j * 12, 0, 128);
      }
      if (this.wave >= 6 && this.at > 4) { this.atk = null; this.wait = 0.9 / this.rate; }
    }
  }
  /** A column marker tracks you, locks, then the claw comes down it. */
  slamAttack(dt) {
    const pl = this.g.player;
    if (!this.slam) {
      if ((this.slamT -= dt) > 0 || this.atk === 'furnace') return;
      this.slam = 1e-3; this.slamX = pl.pos.x; this.struck = false; this.sound('lanceCharge', 0.8, 1.5);
    }
    this.slam += dt;
    if (this.slam < 0.85) this.slamX = damp(this.slamX, pl.pos.x + pl.vel.x * 0.25, 9, dt);
    const z = pl.pos.z - 2; a.set(this.slamX, this.floor - 2, z); b.set(this.slamX, this.ceil + 2, z);
    if (this.slam < 1.3) { this.column.visible = true; this.column.set(b, a, this.slam < 0.85 ? 0.3 : Math.sin(this.slam * 70) > 0 ? 1.2 : 0.35); }
    else {
      this.column.visible = false; this.strike.visible = true; this.strike.set(b, a, 0.6);
      if (!this.struck) { this.struck = true; this.g.vfx.explosion(a, this.drift(), 2, 'iron'); this.g.vfx.shockwave(a, 18, 0xff9030, 0.4); this.g.cam.shake(0.7); this.sound('explodeL', 1, 0.8); }
      if (this.slam < 1.45 && pl.alive && Math.abs(pl.pos.x - this.slamX) < MOTHER.slamHit) pl.damage(18, a);
    }
    if (this.slam > 1.6) { this.slam = 0; this.slamT = MOTHER.slamEvery / this.rate; this.column.visible = this.strike.visible = false; }
  }
  hideBeams() { super.hideBeams(); this.slam = 0; }
}

// ====================================================================================================================
// THE HEART (id cantor): a bone flower round one red core. 1 guarded, 2 feeding on Embers, 3 last stand (sheds its petals).
// ====================================================================================================================
class Cantor extends Boss {
  constructor(g) {
    super(g, 'cantor', 'THE HEART', CANTOR, 'choir');
    this.makeCore(CANTOR.coreHp, 5.6, 2.9, 2.8);
    this.petals = [1, 2, 3, 4, 5, 6, 7, 8].map((i) => {
      const node = this.model.nodes['P_petal_' + i], an = (90 + (i - 1) * 45) * Math.PI / 180;
      const offset = new THREE.Vector3(Math.cos(an) * 6, Math.sin(an) * 6, -11);
      const hold = new THREE.Group(); hold.visible = true;
      return { node, axis: new THREE.Vector3(Math.sin(an), -Math.cos(an), 0), part: this.part({ r: 4.5, node, offset, flash: node }), hold, state: 'on', t: 0, x: 0, y: 0, rel: 0, vx: 0, vy: 0 };
    });
    this.thin = this.beam(0.4, 0x60ffc0);
    this.mark = this.mesh(HOOP, MARK, g.scene, CANTOR.gap - 4); this.mark.visible = false; this.extra.push(this.mark);
    this.open = 0; this.shed = 0;
    this.reset();
  }
  reset() { this.aiming = false; this.hoopT = 0; this.cycle = 0; this.wall = 0; this.shotT = 0; this.reaperT = 3; this.fx = 0; if (this.mark) this.mark.visible = false; }
  move(dt) {
    const g = this.g, z = g.player.pos.z - this.rel, mid = (g.world.floorAt(z) + g.world.ceilAt(z)) / 2;
    this.x = damp(this.x, Math.sin(this.t * 0.27) * 16, 1.2, dt); this.y = damp(this.y, mid + Math.sin(this.t * 0.5) * 4, 1.5, dt);
  }
  get singing() { return this.phase === 3 || this.cycle % (CANTOR.closedFor + CANTOR.openFor) >= CANTOR.closedFor; }
  pose(dt) {
    const want = !this.entering && this.singing ? 1 : 0;
    this.open = damp(this.open, want, 4.5, dt);
    for (let i = 0; i < 8; i++) {
      const p = this.petals[i]; if (p.state === 'gone' || p.state === 'fly') continue;
      p.node.quaternion.setFromAxisAngle(p.axis, lerp(-0.42, 0.85, this.open) + Math.sin(this.t * 2 + i * 0.8) * 0.04);
    }
    this.model.nodes.P_iris.rotation.z += dt * (0.4 + this.open * 2 + (this.phase - 1));
    this.model.rotation.set(0, Math.PI, Math.sin(this.t * 0.2) * 0.3);
  }
  think(dt) {
    const c0 = this.core;
    if (this.phase === 1 && c0.hp < c0.hpMax * CANTOR.verse2) this.setPhase(2, 'The Heart is sending Reapers for more survivors', 'hull');
    else if (this.phase === 2 && c0.hp < c0.hpMax * CANTOR.last) this.setPhase(3, 'The Heart is tearing itself apart', 'core');
    c0.expose(this.open > 0.55);
    this.cycle += dt;
    const haste = this.phase === 3 ? 1 + (CANTOR.last - c0.hp / c0.hpMax) / CANTOR.last * 0.6 : 1;
    if (this.phase === 2 && (this.reaperT -= dt) <= 0) {
      this.reaperT = CANTOR.reaperEvery;
      for (let i = 0; i < 2; i++) this.g.enemies.add(new Reaper(this.g, this.g.embers.placeAhead(250 + i * 60)));
    }
    if (this.phase === 3) {
      this.cycle += dt * (haste - 1);
      this.shedding(dt);
      if (this.cycle % 7 < 3.2) this.walls(dt, haste); else this.flower(dt, haste);
      if ((this.aimT = (this.aimT || 0) - dt) <= 0) { this.aimT = 1.1 / (this.rate * haste); for (let j = -1; j <= 1; j++) this.aimed(c0.pos, j * 14, 0, 135); this.sound('enemyShot', 1.2, 1.3); }
    } else if (this.singing) this.flower(dt, 1); else this.walls(dt, 1);
  }
  /** A wall of rings with one hole. The hoop (and a thread of light from the core) shows the hole before it fires. */
  walls(dt, haste) {
    const period = 2.4 / (this.rate * haste), tele = 1.1 / haste, pl = this.g.player;
    this.wall += dt;
    if (!this.aiming) {
      if (this.wall < 0.5) return;
      this.gx = clamp(pl.pos.x + rand(12, 22) * (pl.pos.x > 0 ? -1 : 1), -36, 36);
      this.gy = clamp(pl.pos.y + rand(-12, 12), this.floor + 9, this.ceil - 9);
      this.aiming = this.mark.visible = true; this.wall = 0; this.sound('lanceCharge', 1, 1.6);
    }
    this.lance(this.thin, this.core.pos, this.gx, this.gy, 0.35 + 0.25 * Math.sin(this.t * 30));
    if (this.wall > tele) {
      const cx = this.x * 0.3, cy = (this.floor + this.ceil) / 2, turn = this.n = (this.n || 0) + 0.35;
      for (let r = CANTOR.ringStep; r <= CANTOR.ringStep * 6; r += CANTOR.ringStep) {
        const count = Math.round(r * 0.66);
        for (let i = 0; i < count; i++) {
          const an = turn + i / count * Math.PI * 2, x = cx + Math.cos(an) * r, y = cy + Math.sin(an) * r;
          if (Math.hypot(x - this.gx, y - this.gy) > CANTOR.gap) this.shoot(this.core.pos, x, y, 105, WALL);
        }
      }
      this.sound('enemyShot', 2, 0.5); this.g.vfx.shockwave(this.core.pos, 20, 0x80ffd0, 0.4);
      this.aiming = this.thin.visible = false; this.wall = -(period - tele - 0.5);
      this.hoopT = (pl.pos.z - this.core.pos.z) / 105;
    }
  }
  /** Five turning petals of slow shot that breathe in and out. */
  flower(dt, haste) {
    this.aiming = this.thin.visible = false; this.wall = 0;
    if ((this.shotT -= dt) > 0 || this.open < 0.5) return;
    this.shotT = 0.15 / (this.rate * haste); this.fx += 0.15;
    const cx = this.x * 0.3, cy = (this.floor + this.ceil) / 2, breathe = Math.sin(this.fx * 2.3);
    for (let k = 0; k < 5; k++) {
      const an = k * Math.PI * 0.4 + this.fx * 0.42, r = 17 + 7 * breathe, r2 = 34 - 6 * breathe;
      this.shoot(this.core.pos, cx + Math.cos(an) * r, cy + Math.sin(an) * r, 98, PETAL);
      this.shoot(this.core.pos, cx + Math.cos(an - 0.3) * r2, cy + Math.sin(an - 0.3) * r2, 98, PETAL);
    }
    if ((this.aimT2 = (this.aimT2 || 0) - 1) <= 0) { this.aimT2 = 8; this.aimed(this.core.pos, 0, 0, 120); this.sound('enemyShot', 0.8, 1.5); }
  }
  shedding(dt) {
    if ((this.shed -= dt) > 0) return;
    this.shed = 1.6;
    const on = this.petals.filter((p) => p.state === 'on'); if (!on.length) return;
    const p = on[Math.floor(Math.random() * on.length)]; p.state = 'warn'; p.t = 0;
  }
  tick(dt) {
    const g = this.g, pl = g.player;
    if (this.mark.visible) {
      this.mark.position.set(this.gx, this.gy, pl.pos.z - 3); this.mark.rotation.z += dt * 3;
      if (!this.aiming && (this.hoopT -= dt) <= 0) this.mark.visible = false;
    }
    for (let i = 0; i < 8; i++) {
      const p = this.petals[i];
      if (p.state === 'warn') {
        p.t += dt; setFlash(p.node, Math.sin(p.t * 36) > 0);
        if (p.t > 0.8) { // tear loose and fly at where the player is now
          setFlash(p.node, false); p.state = 'fly'; p.t = 0; p.part.gone = true; p.part.alive = false; p.part.flash = null;
          p.x = p.part.pos.x; p.y = p.part.pos.y; p.rel = pl.pos.z - p.part.pos.z;
          const time = p.rel / CANTOR.petalSpeed; p.vx = (pl.pos.x - p.x) / time; p.vy = (pl.pos.y - p.y) / time;
          p.hold.position.copy(p.part.pos); g.scene.add(p.hold); this.extra.push(p.hold); p.hold.attach(p.node);
          g.vfx.explosion(p.part.pos, this.drift(), 1.5, 'choir'); this.sound('explodeM', 1.2, 1.3);
        }
      } else if (p.state === 'fly') {
        p.t += dt; p.x += p.vx * dt; p.y += p.vy * dt; p.rel -= CANTOR.petalSpeed * dt;
        p.hold.position.set(p.x, p.y, pl.pos.z - p.rel); p.hold.rotation.z += dt * 5; p.hold.rotation.x += dt * 2.2;
        p.hold.scale.setScalar(damp(p.hold.scale.x, 0.55, 2, dt));
        if (!p.hit && pl.alive && Math.abs(p.rel) < 4 && Math.hypot(p.x - pl.pos.x, p.y - pl.pos.y) < CANTOR.petalHit) { p.hit = true; pl.damage(CANTOR.petalDmg, p.hold.position); }
        if (p.rel < -25) { p.state = 'gone'; g.scene.remove(p.hold); }
      }
    }
  }
  clearHazards() {
    for (const p of this.petals) { if (p.state === 'warn') setFlash(p.node, false); if (p.state === 'fly') { p.state = 'gone'; this.g.scene.remove(p.hold); } }
    this.mark.visible = false;
  }
  hideBeams() { super.hideBeams(); this.aiming = false; if (this.mark) this.mark.visible = false; }
}

const KINDS = { warden: Warden, mother: Mother, cantor: Cantor };
export function createBoss(id, g) { return new KINDS[id](g); }
