import * as THREE from 'three';
import { spawnModel } from '../core/assets.js';
import { settings } from '../core/settings.js';
import { emit } from '../core/events.js';
import { PLAYER as T } from './tuning.js';

const v = new THREE.Vector3(), esc = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0);
const { clamp, damp, lerp } = THREE.MathUtils;

export class Player {
  constructor(g) {
    this.g = g;
    this.pos = new THREE.Vector3(0, 28, 0);
    this.vel = new THREE.Vector3();
    this.group = new THREE.Group();                 // follows pos; no rotation
    this.ship = spawnModel('player');
    this.group.add(this.ship); g.scene.add(this.group);
    this.ship.traverse((o) => { if (o.isMesh) { o.castShadow = o.receiveShadow = true; o.frustumCulled = false; } });
    const n = this.ship.nodes;
    this.guns = [n.HP_gun_L, n.HP_gun_R];
    this.racks = [n.HP_missile_L, n.HP_missile_R];
    this.thrusters = [n.HP_engine_L, n.HP_engine_R].map((hp) => {
      const t = g.vfx.thruster(0x58d8ff, 1); hp.add(t); return t;
    });
    this.trails = [];
    this.newRun();
  }

  newRun() {
    Object.assign(this, { hullMax: T.hull, hull: T.hull, lives: T.lives, weapon: 1, flux: 0.35, seekers: 6, seekersMax: 6, refits: new Set() });
    this.resetPose();
  }
  resetPose() {
    const mid = (this.g.world.floorAt(0) + this.g.world.ceilAt(0)) / 2;
    this.pos.set(0, mid || 28, 0); this.vel.set(0, 0, -T.cruise);
    Object.assign(this, { speed: T.cruise, boostFuel: 1, boosting: 0, invuln: 1.5, roll: 0, rollT: 0, rollDir: 1, rollCd: 0, bank: 0, pitch: 0, yaw: 0, skim: 0, dead: 0, shove: 0, scraping: false, alive: true });
    this.group.visible = true;
  }

  get rolling() { return this.rollT > 0; }

  update(dt) {
    const g = this.g, { input, world } = g;
    if (!this.alive) return;
    this.invuln = Math.max(0, this.invuln - dt); this.rollCd = Math.max(0, this.rollCd - dt);

    // Speed: boost and brake share one tank so neither is free.
    const boost = input.isDown('boost') && this.boostFuel > 0.02 && !this.boostLock, brake = !boost && input.isDown('brake') && this.boostFuel > 0.02;
    if (this.boostFuel <= 0.02) this.boostLock = true;
    if (!input.isDown('boost') || this.boostFuel > 0.35) this.boostLock = false;
    this.boostFuel = clamp(this.boostFuel + dt * (boost ? -T.boostDrain : brake ? -T.brakeDrain : T.boostRegen), 0, 1);
    this.boosting = damp(this.boosting, boost ? 1 : brake ? -0.6 : 0, 5, dt);
    this.speed = damp(this.speed, boost ? T.boost : brake ? T.brake : T.cruise, 3.2, dt);

    // Lateral flight.
    let tx = input.move.x * T.latX, ty = input.move.y * T.latY;
    if (settings.scheme === 'fly' && !tx && !ty) {
      const mid = (world.floorAt(this.pos.z) + world.ceilAt(this.pos.z)) / 2, half = mid - world.floorAt(this.pos.z);
      tx = clamp((input.aim.x * 52 - this.pos.x) * 3.2, -T.latX, T.latX); ty = clamp((mid + input.aim.y * 1.35 * half - this.pos.y) * 3.2, -T.latY, T.latY);
    }
    for (const [a, d] of [['rollL', -1], ['rollR', 1]]) {
      if (input.pressed(a) && this.rollCd <= 0) { this.rollT = T.rollTime * (this.refits.has('parry') ? 1.35 : 1); this.rollLen = this.rollT; this.rollDir = d; this.rollCd = T.rollCd; g.audio.play('roll'); }
    }
    if (this.rolling) { this.rollT = Math.max(0, this.rollT - dt); tx += this.rollDir * T.rollDash * (this.rollT / this.rollLen); }
    // While Voidbreak slows the world the ship keeps most of its agility: that is the point of it.
    const q = g.agility; this.vel.x = damp(this.vel.x, tx * q, T.response * q, dt); this.vel.y = damp(this.vel.y, ty * q, T.response * q, dt); this.vel.z = -this.speed;
    this.pos.addScaledVector(this.vel, dt);
    if (Math.abs(this.pos.x) > T.boundX) { this.pos.x = Math.sign(this.pos.x) * T.boundX; this.vel.x *= 0.4; }

    this.collide(dt);
    this.pose(dt);
  }

  collide(dt) {
    const { g, pos } = this, { world, vfx } = g;
    const lo = world.floorAt(pos.z) + T.radius, hi = world.ceilAt(pos.z) - T.radius;
    const dFloor = pos.y - lo, dCeil = hi - pos.y;
    this.altitude = clamp((pos.y - lo) / Math.max(1, hi - lo), 0, 1);
    this.scraping = dFloor < 0 || dCeil < 0;
    if (this.scraping) {
      const s = dFloor < 0 ? 1 : -1;
      pos.y = s > 0 ? lo : hi; this.vel.y = s * 9;
      if (!this.rolling) this.damage(T.scrape * dt, null, true);
      v.set(pos.x + (Math.random() - 0.5) * 4, pos.y - s * 2, pos.z + 2);
      vfx.impact(v, esc.set(0, s, 0.6), 0xffa040, 1.1); g.cam.shake(1.6 * dt);
    }
    // Obstacles: centre plus wing tips.
    const c = Math.cos(this.roll + this.bank), sn = Math.sin(this.roll + this.bank);
    let near = world.sdf(pos) - T.radius, hit = near < 0 ? world.near : null;
    for (const s of [-1, 1]) {
      v.set(pos.x + s * 4.2 * c, pos.y + s * 4.2 * sn, pos.z + 1.5);
      const d = world.sdf(v) - 0.9;
      if (d < near) { near = d; if (d < 0) hit = world.near; }
    }
    if (hit && !hit.hit && this.shove <= 0) {
      hit.hit = true; this.shove = 0.35; this.shoveTo = world.escape(hit, pos, new THREE.Vector3());
      vfx.explosion(v.copy(pos).setZ(pos.z - 5), esc.set(0, 0, -this.speed * 0.8), 1.4, 'iron');
      g.cam.shake(0.9); this.damage(T.crash, null, false, true);
    }
    if (this.shove > 0) {
      this.shove -= dt; const k = 1 - Math.exp(-13 * dt);
      pos.x += (this.shoveTo.x - pos.x) * k; pos.y += (clamp(this.shoveTo.y, lo, hi) - pos.y) * k;
    }
    // Skim: closeness is power.
    const range = T.skimRange * (this.refits.has('skim') ? 1.4 : 1), d = Math.min(dFloor, dCeil, near);
    const skim = d > 0 && d < range ? 1 - d / range : 0;
    this.skim = damp(this.skim, skim, 10, dt);
    if (skim > 0.25 && this.g.state === 'play' && (this.skimT = (this.skimT || 0) - dt) <= 0) { // sparks off the near side show it is working
      this.skimT = 0.07; const f = dFloor < dCeil ? 1 : -1, solid = near < Math.min(dFloor, dCeil);
      if (solid) v.set(pos.x + Math.sign((world.near?.x ?? pos.x) - pos.x) * 5, pos.y, pos.z); else v.set(pos.x + (Math.random() - 0.5) * 9, pos.y - f * 2, pos.z);
      vfx.impact(v, esc.set(0, solid ? 0 : f, 1), 0x9fe8ff, 0.35 + skim * 0.4);
    }
    if (skim) this.addFlux(skim * T.skimRate * (this.refits.has('skim') ? 1.35 : 1) * (this.speed / T.cruise) * dt);
  }

  addFlux(n) {
    const was = this.flux; this.flux = Math.min(1, this.flux + n);
    if (was < 1 && this.flux === 1) this.g.audio.play('fluxFull');
  }

  pose(dt) {
    const g = this.g, aim = g.aimDir;
    this.bank = damp(this.bank, clamp(-this.vel.x / T.latX, -1.2, 1.2) * 0.72, 8, dt);
    this.pitch = damp(this.pitch, clamp(this.vel.y / T.latY, -1, 1) * 0.28 + Math.asin(clamp(aim.y, -1, 1)) * 0.45, 10, dt);
    this.yaw = damp(this.yaw, -Math.atan2(aim.x, -aim.z) * 0.6 - this.vel.x / T.latX * 0.12, 10, dt);
    const u = this.rolling ? 1 - this.rollT / this.rollLen : 0, e = u * u * (3 - 2 * u);
    this.roll = -this.rollDir * e * Math.PI * 2;
    const t = g.time;
    this.group.position.copy(this.pos);
    this.ship.rotation.set(this.pitch + Math.sin(t * 1.7) * 0.008, this.yaw, this.bank + this.roll + Math.sin(t * 1.1) * 0.014, 'YXZ');
    const n = this.ship.nodes, flap = this.vel.y / T.latY * 0.45, twist = this.vel.x / T.latX * 0.3;
    n.P_flap_L.rotation.x = -flap - twist; n.P_flap_R.rotation.x = -flap + twist;
    const fold = lerp(0, 0.26, Math.max(0, this.boosting));
    n.P_wing_L.rotation.z = fold; n.P_wing_R.rotation.z = -fold;
    for (const th of this.thrusters) th.power = 0.75 + this.boosting * 0.75;
    this.ship.visible = !(this.invuln > 0 && this.hurtBlink > 0 && Math.floor(t * 22) % 2);
    this.hurtBlink = Math.max(0, (this.hurtBlink || 0) - dt);
    if (this.hull < 30 && Math.random() < dt * 14) g.vfx.smoke(v.copy(this.pos).add(esc.set((Math.random() - 0.5) * 3, 0.5, 3)), esc.set(0, 3, -this.speed * 0.6), 0.8);
  }

  /** from: world position the hit came from, or null. soft: continuous scrape, ignores and grants no invulnerability. */
  damage(amount, from, soft = false, crash = false) {
    const g = this.g;
    if (!this.alive || g.god || (!soft && this.invuln > 0) || (this.rolling && !crash)) return false;
    amount *= g.diff.hurt;
    this.hull -= amount;
    if (!soft) {
      this.invuln = crash ? T.invuln : 0.35; this.hurtBlink = crash ? T.invuln : 0.25;
      g.cam.shake(0.25 + amount * 0.018); g.audio.play('hurt');
      emit('hurt', { amount, pos: from });
    } else g.audio.play('scrape');
    if (this.hull <= 0) this.die();
    return true;
  }
  heal(n) { this.hull = Math.min(this.hullMax, this.hull + n); }

  die() {
    const g = this.g;
    this.hull = 0; this.alive = false; this.dead = 0; this.lives--; this.group.visible = false;
    g.vfx.explosion(this.pos, v.set(0, 0, -this.speed * 0.7), 3, 'player');
    g.vfx.shockwave(this.pos, 50, 0x9fe8ff, 0.7);
    g.cam.shake(1.4); g.audio.play('lifeLost');
    g.onPlayerDown();
  }
  respawn() {
    this.alive = true; this.hull = this.hullMax; this.invuln = 3; this.hurtBlink = 3; this.group.visible = true;
    this.vel.set(0, 0, -T.cruise); this.pos.x = 0; this.pos.y = (this.g.world.floorAt(this.pos.z) + this.g.world.ceilAt(this.pos.z)) / 2;
    this.weapon = Math.max(1, this.weapon - 1); this.seekers = this.seekersMax; this.rollT = 0; this.shove = 0;
  }
}

/** Chase camera. Follows most of the ship's motion, leads towards the aim, and stays inside the corridor. */
export class ChaseCamera {
  constructor(g) { this.g = g; this.cam = g.camera; this.p = new THREE.Vector3(); this.look = new THREE.Vector3(); this.trauma = 0; this.roll = 0; this.fov = 66; this.back = 19; this.first = true; }
  shake(n) { this.trauma = Math.min(1.5, this.trauma + n); }
  snap() { this.first = true; }
  update(dt) {
    const { g, cam } = this, pl = g.player, w = g.world, k = this.first ? 1e3 : 1;
    this.back = damp(this.back, 19 + Math.max(0, pl.boosting) * 3.5 + Math.min(0, pl.boosting) * 4, 4 * k, dt);
    const z = pl.pos.z + this.back, lo = Math.max(w.floorAt(z), w.floorAt(z - 14)) + 3, hi = Math.min(w.ceilAt(z), w.ceilAt(z - 14)) - 2.5;
    this.p.x = damp(this.p.x, pl.pos.x * 0.86, 9 * k, dt);
    this.p.y = damp(this.p.y, clamp(pl.pos.y + 5.2, lo, hi), 9 * k, dt);
    this.p.z = z;
    this.look.set(damp(this.look.x, pl.pos.x * 0.93 + g.input.aim.x * 13, 8 * k, dt), damp(this.look.y, lerp(this.p.y, pl.pos.y, 0.35) + 1.5 + g.input.aim.y * 9, 8 * k, dt), pl.pos.z - 60);
    cam.position.copy(this.p); cam.up.copy(UP); cam.lookAt(this.look);
    this.roll = damp(this.roll, clamp(-pl.vel.x / T.latX, -1, 1) * 0.075 - (g.bendX || 0) * 320, 5 * k, dt);
    cam.rotateZ(this.roll);
    this.trauma = Math.max(0, this.trauma - dt * 1.7);
    const s = this.trauma ** 2 * settings.shake, t = g.realTime * 38;
    if (s > 0) {
      cam.position.x += Math.sin(t * 1.13) * s * 0.9; cam.position.y += Math.sin(t * 1.47 + 2) * s * 0.9;
      cam.rotateZ(Math.sin(t * 0.91) * s * 0.03);
    }
    this.fov = damp(this.fov, 66 + Math.max(0, pl.boosting) * 15 - g.slow * 6, 5 * k, dt);
    if (Math.abs(cam.fov - this.fov) > 0.01) { cam.fov = this.fov; cam.updateProjectionMatrix(); }
    this.first = false;
  }
}
