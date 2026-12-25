import * as THREE from 'three';
import { spawnModel } from '../core/assets.js';
import { atmo, projectBent } from '../core/atmosphere.js';
import { emit } from '../core/events.js';
import { BoltRenderer } from '../fx/bolts.js';
import { PLAYER, WEAPONS as W } from './tuning.js';

const a = new THREE.Vector3(), b = new THREE.Vector3(), n = new THREE.Vector3(), ndc = new THREE.Vector3(), Z = new THREE.Vector3(0, 0, -1);
const CYAN = [0.35, 1.5, 2.4], RED = [2.6, 0.2, 0.05];

/** Closest approach of segment p->q to point c, squared. */
function segDist2(p, q, c) {
  const dx = q.x - p.x, dy = q.y - p.y, dz = q.z - p.z, l = dx * dx + dy * dy + dz * dz;
  const t = l ? THREE.MathUtils.clamp(((c.x - p.x) * dx + (c.y - p.y) * dy + (c.z - p.z) * dz) / l, 0, 1) : 0;
  return (p.x + dx * t - c.x) ** 2 + (p.y + dy * t - c.y) ** 2 + (p.z + dz * t - c.z) ** 2;
}

/**
 * Targets (g.targets) are anything the player can hit: { pos, vel, r, alive, lockable, assist, damage(amount, hitPos, source) }.
 * source is 'pulse' | 'seeker' | 'break' | 'parry'. damage() returns true when the hit was absorbed by a shield.
 */
export class Weapons {
  constructor(g) {
    this.g = g;
    const make = (count) => Array.from({ length: count }, () => ({ on: false, pos: new THREE.Vector3(), prev: new THREE.Vector3(), vel: new THREE.Vector3() }));
    this.bolts = make(140); this.shots = make(420);
    this.render = new BoltRenderer(g.scene);
    this.missiles = Array.from({ length: 14 }, () => {
      const model = spawnModel('seeker'); model.visible = false; g.scene.add(model);
      return { on: false, model, pos: model.position, vel: new THREE.Vector3(), trail: null, target: null };
    });
    this.locks = new Map(); this.aimPoint = new THREE.Vector3(); this.reset();
  }
  reset() {
    for (const p of this.bolts) p.on = false;
    for (const p of this.shots) p.on = false;
    for (const m of this.missiles) this.endMissile(m);
    this.locks.clear(); this.heat = 0; this.cool = 0; this.regen = 0; this.queue = []; this.queueT = 0; this.over = null; this.breaking = 0; this.side = 0;
  }

  // ---------- aiming ----------
  aim() {
    const { g } = this, cam = g.camera, { x, y } = g.input.aim, tan = Math.tan(cam.fov * Math.PI / 360);
    this.over = null; let best = 0.085;
    for (const t of g.targets) {
      if (!t.alive || t.assist === false) continue;
      const ahead = g.player.pos.z - t.pos.z; if (ahead < 15 || ahead > 420) continue;
      projectBent(t.pos, cam, ndc); if (ndc.z > 1) continue;
      const size = t.r / (ahead + g.cam.back) / tan, d = Math.hypot(ndc.x * cam.aspect - x, ndc.y - y) - size * 0.8;
      if (d < best) { best = d; this.over = t; }
    }
    if (this.over) { // lead it
      const t = this.over, d = t.pos.distanceTo(g.player.pos), time = d / W.boltSpeed;
      this.aimPoint.copy(t.pos).addScaledVector(t.vel, time); this.aimPoint.z += g.player.speed * time;
    } else {
      a.set(x * tan, y * tan, -1).multiplyScalar(300);
      const d = a.dot(atmo.uFwdV.value); a.addScaledVector(atmo.uBendV.value, -d * d);
      this.aimPoint.copy(a.applyMatrix4(cam.matrixWorld));
    }
    g.aimDir.copy(this.aimPoint).sub(g.player.pos).normalize();
    if (g.aimDir.z > -0.5) g.aimDir.copy(Z);
  }

  // ---------- firing ----------
  spawn(pool) { for (const p of pool) if (!p.on) { p.on = true; return p; } return null; }

  update(dt) {
    const { g } = this, pl = g.player, input = g.input;
    this.aim();
    this.cool -= dt;
    if (pl.alive && g.armed) {
      const lvl = W.pulse[pl.weapon - 1];
      if (input.isDown('fire') && this.cool <= 0) {
        this.cool = Math.max(0, this.cool + lvl.every * (pl.refits.has('coils') ? 0.8 : 1));
        for (const [side, spread] of lvl.bolts) this.firePulse(side, spread, lvl.dmg);
        this.side ^= 1; g.audio.play(pl.weapon > 2 ? 'pulse2' : 'pulse', null, { rate: 0.97 + Math.random() * 0.06 }); g.cam.shake(0.012);
      }
      this.updateLocks(dt);
      if (input.pressed('breaker') && pl.flux >= 1) this.voidbreak();
    }
    this.regen += dt;
    const every = W.seekerRegen * (pl.refits.has('racks') ? 0.65 : 1);
    if (pl.seekers >= pl.seekersMax) this.regen = 0; else if (this.regen > every) { this.regen = 0; pl.seekers++; }

    this.updateBolts(dt); this.updateShots(dt); this.updateMissiles(dt); this.updateBreak(dt);
    this.draw();
  }

  firePulse(side, spread, dmg) {
    const p = this.spawn(this.bolts); if (!p) return;
    const pl = this.g.player, gun = pl.guns[side < 0 ? 0 : 1];
    gun.getWorldPosition(p.pos);
    n.copy(this.aimPoint).sub(p.pos).normalize();
    if (n.z > -0.4) n.copy(Z);
    n.x += side * spread; n.normalize();
    p.vel.copy(n).multiplyScalar(W.boltSpeed); p.vel.z -= pl.speed;
    p.life = W.boltLife; p.dmg = dmg; p.parry = false; p.prev.copy(p.pos);
    if ((side < 0) === !!this.side) this.g.vfx.muzzle(p.pos, 0x8ae6ff, 0.8);
  }

  updateLocks(dt) {
    const { g } = this, pl = g.player, cam = g.camera;
    if (g.input.isDown('lock')) {
      let full = 0; for (const v of this.locks.values()) if (v >= 1) full++;
      for (const t of g.targets) {
        if (!t.alive || !t.lockable) continue;
        const ahead = pl.pos.z - t.pos.z, have = this.locks.get(t) || 0;
        if (ahead < 12 || ahead > 460) { this.locks.delete(t); continue; }
        if (have >= 1) continue;
        projectBent(t.pos, cam, ndc);
        const near = ndc.z < 1 && Math.hypot(ndc.x * cam.aspect - g.input.aim.x, ndc.y - g.input.aim.y) < W.lockPx;
        if (near && full < pl.seekers) {
          const v = have + dt / W.lockTime; this.locks.set(t, v);
          if (v >= 1) { full++; g.audio.play('lock', null, { rate: 1 + full * 0.06 }); }
        } else if (have) { if (have - dt * 4 <= 0) this.locks.delete(t); else this.locks.set(t, have - dt * 4); }
      }
    } else if (this.locks.size) {
      for (const [t, v] of this.locks) if (v >= 1 && t.alive && pl.seekers > 0) { this.queue.push(t); pl.seekers--; }
      this.locks.clear();
    }
    for (const t of this.locks.keys()) if (!t.alive) this.locks.delete(t);
    this.queueT -= dt;
    if (this.queue.length && this.queueT <= 0) { this.queueT = 0.055; this.launch(this.queue.shift()); }
  }

  launch(target) {
    const { g } = this, m = this.missiles.find((q) => !q.on); if (!m) return;
    this.mSide = !this.mSide;
    g.player.racks[this.mSide ? 0 : 1].getWorldPosition(m.pos);
    m.vel.set((this.mSide ? -1 : 1) * (28 + Math.random() * 16), 20 + Math.random() * 18, -g.player.speed - 50);
    Object.assign(m, { on: true, target, t: 0 }); m.model.visible = true;
    m.trail = g.vfx.trail(0x9fe8ff, 0.55, 26);
    g.audio.play('seeker'); g.vfx.muzzle(m.pos, 0x9fe8ff, 1.2);
  }
  endMissile(m) { m.on = false; m.model.visible = false; m.trail?.dispose(); m.trail = null; m.target = null; }

  updateMissiles(dt) {
    const { g } = this;
    for (const m of this.missiles) {
      if (!m.on) continue;
      m.t += dt;
      if (!m.target?.alive) m.target = this.nearest(m.pos, 260);
      const speed = g.player.speed + Math.min(330, 50 + m.t * 520);
      if (m.target) a.copy(m.target.pos).sub(m.pos).normalize(); else a.copy(Z);
      b.copy(m.vel).normalize().lerp(a, 1 - Math.exp(-dt * Math.min(16, 1.5 + m.t * 22))).normalize();
      m.vel.copy(b).multiplyScalar(speed); n.copy(m.pos); m.pos.addScaledVector(m.vel, dt);
      m.model.lookAt(a.copy(m.pos).sub(m.vel)); m.trail.push(m.pos);
      const t = m.target;
      if (t && segDist2(n, m.pos, t.pos) < (t.r + 2.5) ** 2) {
        g.vfx.explosion(m.pos, a.copy(t.vel).multiplyScalar(0.8), 0.8, 'player');
        g.audio.play('explodeS', m.pos); t.damage(W.seekerDmg, m.pos, 'seeker'); this.endMissile(m);
      } else if (m.t > 3 || g.world.sdf(m.pos) < 0) { g.vfx.explosion(m.pos, a.set(0, 0, -g.player.speed * 0.5), 0.6, 'player'); this.endMissile(m); }
    }
  }
  nearest(p, max) {
    let best = null, bd = max * max;
    for (const t of this.g.targets) { if (!t.alive || !t.lockable) continue; const d = t.pos.distanceToSquared(p); if (d < bd) { bd = d; best = t; } }
    return best;
  }

  /**
   * Enemy fire. dir is relative to the player's moving frame, so speed is closing speed and does not depend on boost.
   * opts: { dmg = 10, size = 0.9, stretch = 0 } stretch > 0 draws a needle. Returns the shot (or null when the pool is full) so callers can bend its path.
   */
  enemyShot(pos, dir, speed, { dmg = 10, size = 0.9, stretch = 0 } = {}) {
    const p = this.spawn(this.shots); if (!p) return null;
    p.pos.copy(pos); p.prev.copy(pos); p.vel.copy(dir).normalize().multiplyScalar(speed); p.vel.z -= this.g.player.speed;
    p.dmg = dmg; p.size = size; p.stretch = stretch; p.life = 5;
    return p;
  }
  /** Unit direction to lead the player from pos at closing speed `speed`; lead 0..1. */
  leadDir(pos, speed, lead, out) {
    const pl = this.g.player, t = pos.distanceTo(pl.pos) / speed;
    return out.set(pl.pos.x + pl.vel.x * t * lead - pos.x, pl.pos.y + pl.vel.y * t * lead - pos.y, pl.pos.z - pos.z).normalize();
  }

  updateBolts(dt) {
    const { g } = this;
    for (const p of this.bolts) {
      if (!p.on) continue;
      p.prev.copy(p.pos); p.pos.addScaledVector(p.vel, dt); p.life -= dt;
      if (p.life <= 0) { p.on = false; continue; }
      let hit = null;
      for (const t of g.targets) if (t.alive && segDist2(p.prev, p.pos, t.pos) < (t.r + 0.6) ** 2) { hit = t; break; }
      if (hit) {
        p.on = false; a.copy(p.vel).normalize();
        b.copy(hit.pos).addScaledVector(a, -hit.r * 0.8).lerp(p.prev, 0.15);
        const blocked = hit.damage(p.dmg, b, p.parry ? 'parry' : 'pulse');
        g.vfx.impact(b, n.copy(a).negate(), blocked ? 0xffc080 : 0x9fe8ff, blocked ? 0.7 : 1);
        g.audio.play(blocked ? 'hitShield' : 'hit', b);
        continue;
      }
      const lo = g.world.floorAt(p.pos.z) - 1, hi = g.world.ceilAt(p.pos.z) + 1;
      if (p.pos.y < lo || p.pos.y > hi || g.world.sdf(p.pos, 6) < 0 || g.world.sdf(a.lerpVectors(p.prev, p.pos, 0.5), 6) < 0) {
        p.on = false; g.vfx.impact(p.prev, n.set(0, p.pos.y < lo ? 1 : p.pos.y > hi ? -1 : 0, 1), 0xffb060, 0.9);
      }
    }
  }

  updateShots(dt) {
    const { g } = this, pl = g.player;
    const parryR = PLAYER.parryRadius * (pl.refits.has('parry') ? 1.35 : 1);
    for (const p of this.shots) {
      if (!p.on) continue;
      p.prev.copy(p.pos); p.pos.addScaledVector(p.vel, dt); p.life -= dt;
      if (p.life <= 0 || p.pos.z > pl.pos.z + 25) { p.on = false; continue; }
      if (pl.alive) {
        a.copy(p.prev); a.z += pl.vel.z * dt; // sweep in the player's frame
        const d2 = segDist2(a, p.pos, pl.pos);
        if (pl.rolling && d2 < parryR * parryR) { this.parry(p); continue; }
        if (d2 < (PLAYER.hitRadius + p.size * 0.45) ** 2) {
          p.on = false;
          if (pl.damage(p.dmg, p.prev)) g.vfx.impact(pl.pos, n.set(0, 0, 1), 0xff5030, 1.6);
          continue;
        }
      }
      if (g.world.sdf(p.pos, 6) < 0 || p.pos.y < g.world.floorAt(p.pos.z) - 2 || p.pos.y > g.world.ceilAt(p.pos.z) + 3) { p.on = false; g.vfx.impact(p.pos, n.set(0, 0, 1), 0xff6040, 0.6); }
    }
  }

  parry(p) {
    const { g } = this; p.on = false;
    const q = this.spawn(this.bolts), t = this.nearest(p.pos, 500);
    if (q) {
      q.pos.copy(p.pos); q.prev.copy(p.pos); if (t) n.copy(t.pos).sub(p.pos).normalize(); else n.copy(Z);
      q.vel.copy(n).multiplyScalar(420); q.vel.z -= g.player.speed; q.life = 1.4; q.dmg = 24; q.parry = true;
    }
    g.vfx.impact(p.pos, n.set(0, 0, 1), 0xbff4ff, 1.3); g.audio.play('parry'); g.addChain(0.34); g.player.addFlux(0.02);
    emit('parry', { pos: p.pos });
  }

  // ---------- Voidbreak ----------
  voidbreak() {
    const { g } = this, pl = g.player;
    pl.flux = 0; pl.invuln = Math.max(pl.invuln, 1.6); this.breaking = 0.001; this.broken = new Set(); g.slowT = W.breakSlow;
    if (pl.refits.has('mercy')) pl.heal(30);
    g.audio.play('voidbreak'); g.cam.shake(0.8); emit('voidbreak');
    g.vfx.shockwave(pl.pos, W.breakRadius, 0xcff6ff, 1.1); g.vfx.flash(pl.pos, 0xbff0ff, 900, 160, 0.6);
  }
  updateBreak(dt) {
    if (!this.breaking) return;
    const { g } = this, pl = g.player; this.breaking += g.rawDt;
    const r = Math.min(1, this.breaking / 0.8) * W.breakRadius;
    for (const p of this.shots) if (p.on && p.pos.distanceToSquared(pl.pos) < r * r) { p.on = false; g.vfx.impact(p.pos, n.set(0, 0, 1), 0xcff6ff, 0.7); pl.g.score += 5; }
    for (const t of g.targets) if (t.alive && !this.broken.has(t) && t.pos.distanceToSquared(pl.pos) < r * r) { this.broken.add(t); t.damage(W.breakDmg, t.pos, 'break'); }
    if (this.breaking > 0.8) this.breaking = 0;
  }

  draw() {
    const R = this.render, t = this.g.time; R.begin();
    for (const p of this.bolts) if (p.on) { const k = p.parry ? 0.004 : 0.0062; R.add(p.pos, p.vel.x * k, p.vel.y * k, (p.vel.z + this.g.player.speed) * k, ...CYAN, 0.35, p.parry ? 0.75 : 0.42); }
    const sp = this.g.player.speed;
    for (const p of this.shots) if (p.on) { const s = p.size * (1 + 0.12 * Math.sin(t * 30 + p.life * 9)); R.add(p.pos, p.vel.x * p.stretch, p.vel.y * p.stretch, (p.vel.z + sp) * p.stretch, ...RED, 0.9, s * 1.5); }
    for (const m of this.missiles) if (m.on) { a.copy(m.vel).normalize(); b.copy(m.pos).addScaledVector(a, -1.6); R.add(b, a.x, a.y, a.z, ...CYAN, 0.3, 0.6); }
    R.end();
  }
}
