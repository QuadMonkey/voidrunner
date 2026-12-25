import * as THREE from 'three';
import { emit, on } from '../core/events.js';
import { settings } from '../core/settings.js';
import { atmo, updateAtmosphere, projectBent } from '../core/atmosphere.js';
import { addScore, getScores } from '../core/scores.js';
import { World, SEG } from './world.js';
import { Player, ChaseCamera } from './player.js';
import { Weapons } from './weapons.js';
import { Enemies } from './enemies.js';
import { Embers } from './embers.js';
import { Hints } from './hints.js';
import { createBoss } from './bosses.js';
import { SECTORS } from './sectors.js';
import { DIFFICULTY, PLAYER, REFITS } from './tuning.js';

const { clamp, damp, smoothstep } = THREE.MathUtils;
const ndc = new THREE.Vector3(), v = new THREE.Vector3();

/** Small seeded generator so a sector layout can be reproduced in tests. */
export function mulberry(seed) { return () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

/** Owns the run: state machine, scoring, sector flow. Passed around as `g`; its fields are the shared game context. */
export class Game {
  constructor({ engine, input, vfx, audio }) {
    Object.assign(this, { engine, input, vfx, audio, scene: engine.scene, camera: engine.camera });
    this.time = 0; this.realTime = 0; this.dt = 0; this.rawDt = 0; this.slow = 0; this.slowT = 0; this.agility = 1; this.bendX = 0; this.bendY = 0;
    this.targets = []; this.aimDir = new THREE.Vector3(0, 0, -1); this.diff = DIFFICULTY.runner; this.depth = 0; this.boss = null; this.armed = false; this.markerList = [];
    this.world = new World(this.scene); this.world.reset(SECTORS[0], mulberry(7));
    this.player = new Player(this); this.cam = new ChaseCamera(this);
    this.weapons = new Weapons(this); this.enemies = new Enemies(this); this.embers = new Embers(this);
    this.hints = new Hints(); this.loops = {};
    this.state = 'loading'; this.fade = 1; this.fadeTo = 0;
    this.hurtFx = 0; this.shock = 0;
    this.input.onLockLost = () => { if (this.state === 'play') this.pause(); };
    on('hurt', ({ amount, pos }) => {
      this.hurtFx = Math.min(1, 0.35 + amount * 0.02);
      const ang = pos ? Math.atan2(pos.x - this.player.pos.x, pos.y - this.player.pos.y) : 0; // 0 = from above, clockwise
      this.ui.damage(ang, amount);
    });
    on('voidbreak', () => { this.shock = 0.001; });
    document.addEventListener('visibilitychange', () => { if (document.hidden && this.state === 'play') this.pause(); });
  }

  // ---------- flow ----------
  setState(s) { this.state = s; emit('state', { name: s }); }
  menu() {
    this.clearField(); this.depth = 0; this.loadSector(0, true); this.player.newRun(); this.input.setEnabled(false); this.armed = false;
    this.setState('menu'); this.ui.show('menu'); this.audio.music('menu');
  }
  start(difficulty) {
    this.diffName = difficulty; this.diff = DIFFICULTY[difficulty] || DIFFICULTY.runner; this.depth = 0;
    Object.assign(this, { score: 0, chain: 1, chainT: 0, saved: 0, lost: 0, kills: 0, runTime: 0 });
    this.clearField(); this.loadSector(0); this.player.newRun(); this.play();
  }
  play() { this.fade = 1; this.cam.snap(); this.input.aim.x = this.input.aim.y = 0; this.setState('play'); this.ui.show('hud'); this.input.setEnabled(true); this.announce(); }
  announce() {
    const s = this.sector; this.ui.message(s.name, s.sub, 3.6); this.audio.music(s.music); emit('sector', { index: this.sectorI, name: s.name });
  }
  loadSector(i, quiet = false) {
    this.sectorI = i; this.sector = SECTORS[i]; this.waveI = 0; this.bossState = 'none'; this.bossLook = null; this.boss = null;
    this.world.reset(this.sector, quiet ? mulberry(11) : Math.random); this.engine.setLook(this.sector.look, 1);
    this.player.resetPose(); this.armed = true; this.tension = 0;
  }
  clearField() { this.boss?.remove(); this.boss = null; this.enemies.clear(); this.embers.clear(); this.weapons.reset(); this.vfx.clear(); this.targets = []; this.slowT = this.slow = 0; }
  pause() { this.setState('pause'); this.input.setEnabled(false); this.audio.pause(true); this.ui.show('pause'); }
  resume() { this.audio.pause(false); this.setState('play'); this.ui.show('hud'); this.input.setEnabled(true); }
  quit() { this.audio.pause(false); this.menu(); }
  restart() { this.audio.pause(false); this.start(this.diffName); }

  bossDead() {
    emit('boss', { state: 'dead', name: this.boss.name });
    this.boss.remove(); this.boss = null; this.bossState = 'done'; this.targets = this.targets.filter((t) => !t.gone);
    this.addScore(5000 * (this.sectorI + 1)); this.after = 3.2; this.player.invuln = 6; this.armed = false;
    for (const e of [...this.enemies.list]) if (e.alive) e.die();
  }
  sectorDone() {
    this.input.setEnabled(false);
    if (this.sectorI === SECTORS.length - 1) return this.finish(true);
    const pool = REFITS.filter((r) => !this.player.refits.has(r.id) || r.id === 'spare' || r.id === 'hull').sort(() => Math.random() - 0.5).slice(0, 3);
    this.setState('refit'); this.ui.show('refit', { choices: pool, sector: this.sectorI + 1, score: Math.round(this.score) });
  }
  refit(id) {
    if (this.state !== 'refit') return;
    const p = this.player; p.refits.add(id);
    if (id === 'hull') { p.hullMax += 25; p.hull = p.hullMax; }
    if (id === 'racks') { p.seekersMax = 10; p.seekers = 10; }
    if (id === 'spare') p.lives++;
    p.heal(p.hullMax * 0.4);
    this.clearField(); this.loadSector(this.sectorI + 1); this.play();
  }
  descend() { this.depth++; this.clearField(); this.loadSector(0); this.player.heal(999); this.play(); }
  finish(won) {
    this.setState(won ? 'victory' : 'gameover'); this.input.setEnabled(false); this.audio.music(won ? 'victory' : 'defeat');
    const rank = addScore({ score: Math.round(this.score), embersSaved: this.saved, sector: this.sectorI + 1, depth: this.depth, difficulty: this.diffName, date: new Date().toISOString().slice(0, 10) });
    this.ui.show(this.state, { score: Math.round(this.score), best: getScores()[0]?.score ?? 0, embersSaved: this.saved, embersLost: this.lost, kills: this.kills, time: this.runTime, depth: this.depth, rank });
  }
  onPlayerDown() {
    this.setChain(1); this.vfx.flash(this.player.pos, 0xffffff, 1200, 120, 0.4);
    this.after = this.player.lives > 0 ? 2 : 2.8;
  }

  // ---------- scoring ----------
  addScore(n) { this.score += n * this.diff.score * (1 + this.depth * 0.5); }
  setChain(c) { c = clamp(c, 1, 8); if (Math.floor(c) !== Math.floor(this.chain)) { const up = c > this.chain; emit('chain', { value: Math.floor(c), up }); this.audio.play(up ? 'chainUp' : 'chainDrop', null, { rate: 0.9 + Math.floor(c) * 0.06 }); } this.chain = c; }
  addChain(n) { this.chainT = 1; this.setChain(this.chain + n); }
  onKill(e) {
    this.kills++; this.addScore(e.scoreValue * Math.floor(this.chain)); this.addChain(e.scoreValue / 700 + 0.06); this.player.addFlux(0.012);
    this.cam.shake(e.size * 0.07); emit('kill', { type: e.type, pos: e.pos, score: e.scoreValue });
    if (Math.random() < 0.02 * e.size) this.embers.drop('flux', e.pos);
  }
  onEmber(caught, pos, taken) {
    const p = this.player;
    if (caught) {
      const twice = p.refits.has('cradle') ? 2 : 1; this.saved++; this.addScore(500 * twice * Math.floor(this.chain)); this.addChain(0.5); p.heal(8 * twice); p.addFlux(0.08);
      this.audio.play('emberCatch'); this.vfx.explosion(pos, p.vel, 0.9, 'ember'); this.vfx.flash(pos, 0xffc060, 300, 60, 0.35); this.ui.toast('Survivor rescued', 'good');
    } else { this.lost++; this.audio.play('emberLost', pos); this.ui.toast(taken ? 'Survivor taken. A Ravager is coming' : 'You missed the pod. Survivor lost', 'bad'); }
    emit('ember', { state: caught ? 'caught' : 'lost', pos });
  }
  onPickup(kind, pos) {
    const p = this.player; emit('pickup', { kind });
    if (kind === 'core') { if (p.weapon < 4) { p.weapon++; this.audio.play('weaponUp'); this.ui.toast(`Pulse cannons, mark ${p.weapon}`, 'good'); } else { this.addScore(1500); this.audio.play('pickup'); this.ui.toast('Cannons at full. 1500 points', 'good'); } }
    else { if (kind === 'hull') p.heal(35); else p.addFlux(0.5); this.audio.play('pickup'); this.ui.toast(kind === 'hull' ? 'Hull patched' : 'Flux cell', 'good'); }
    this.vfx.flash(pos, 0xffffff, 200, 50, 0.3);
  }

  // ---------- frame ----------
  frame(rawDt) {
    const running = this.state !== 'pause' && this.state !== 'loading';
    rawDt = Math.min(rawDt, 0.05); this.rawDt = rawDt; this.realTime += rawDt;
    this.input.poll(rawDt);
    if (this.state === 'play' && this.input.pressed('pause')) { this.pause(); this.input.flush(); return this.draw(0); }
    if (running) this.step(rawDt);
    this.input.flush();
    this.draw(rawDt);
  }

  step(rawDt) {
    const p = this.player, playing = this.state === 'play';
    this.slowT = Math.max(0, this.slowT - rawDt);
    this.slow = damp(this.slow, this.slowT > 0.5 ? 1 : 0, this.slowT > 0.5 ? 14 : 4, rawDt);
    const scale = 1 - 0.72 * this.slow, dt = this.dt = rawDt * scale;
    this.agility = 1 + (0.75 / scale - 1) * this.slow; this.time += dt;
    if (!playing) this.autopilot(dt);
    if (p.alive) p.update(dt); else { p.speed = damp(p.speed, 25, 1.2, dt); p.vel.set(0, 0, -p.speed); p.pos.z -= p.speed * dt; }
    if (this.bossLook) this.engine.setLook(this.bossLook, 1 - Math.exp(-0.7 * rawDt)); // the light drains as the boss arrives
    this.world.update(dt, p.pos.z);
    this.obstacleSound(playing);
    this.enemies.update(dt); this.embers.update(dt); this.boss?.update(dt);
    this.targets = this.targets.some((t) => t.gone) ? this.targets.filter((t) => !t.gone) : this.targets;
    this.cam.update(rawDt);
    // The Seam winds: slow, layered curves tied to distance, so standing still would show a still world.
    const d = -p.pos.z;
    this.bendX = Math.sin(d / 900) * 0.00013 + Math.sin(d / 410 + 1.7) * 0.00007; this.bendY = Math.sin(d / 760 + 0.6) * 0.00005;
    updateAtmosphere(this.camera, this.bendX, this.bendY, this.time);
    this.weapons.update(dt);
    if (playing) this.direct(dt);
    this.vfx.update(dt, this.camera, p.speed);
    const near = this.targets.length;
    this.tension = damp(this.tension || 0, clamp(near / 12 + (this.boss ? 0.6 : 0) + (p.hull < 35 ? 0.2 : 0), 0, 1), 0.8, rawDt);
    this.audio.update(rawDt, { listener: this.camera.position, speed: p.speed, boost: clamp(p.boosting, 0, 1), bank: clamp(p.vel.x / PLAYER.latX, -1, 1), slow: this.slow, tension: playing ? this.tension : 0.15, alive: p.alive && playing });
  }

  /** Whoosh past anything close, and give the nearest rotor and crusher a voice. */
  obstacleSound(playing) {
    const p = this.player.pos, near = {};
    for (const o of this.world.obs) {
      if (!o.passed && o.z > p.z) { o.passed = true; if (playing && Math.abs(this.world.localSdf(o, p.x, p.y, o.z)) < 16) this.audio.play('gateWhoosh', v.set(o.x, p.y, o.z), { rate: 0.9 + Math.random() * 0.2 }); }
      const kind = o.kind === 'obs_rotor' ? 'rotor' : o.kind === 'obs_piston' ? 'crusher' : null, d = Math.abs(p.z - o.z);
      if (kind && d < 220 && !(near[kind]?.d < d)) near[kind] = { o, d };
    }
    for (const kind of ['rotor', 'crusher']) {
      const n = playing && near[kind];
      if (n) { v.set(n.o.x, p.y, n.o.z); if (this.loops[kind]) this.loops[kind].move(v); else this.loops[kind] = this.audio.loop(kind, v); }
      else if (this.loops[kind]) { this.loops[kind].stop(); this.loops[kind] = null; }
    }
  }

  /** Sector timeline: waves by distance flown, then the arena and the boss. */
  direct(dt) {
    const p = this.player, dist = -p.pos.z, sec = this.sector; this.runTime += dt;
    if (!p.alive) {
      if ((this.after -= dt) <= 0) { if (p.lives > 0) { p.respawn(); this.cam.snap(); } else this.finish(false); }
      return;
    }
    this.addScore(dt * 10); this.hints.update(dt, this);
    if (p.hull < 30 && (this.alarmT = (this.alarmT || 0) - dt) <= 0) { this.alarmT = 2.4; this.audio.play('lowHull'); }
    this.chainT -= dt / 4; if (this.chainT <= 0 && this.chain > 1) { this.setChain(Math.max(1, Math.ceil(this.chain) - 1)); this.chainT = 1; }
    const flown = dist / PLAYER.cruise, end = sec.length * SEG;
    this.progress = clamp(dist / end, 0, 1);
    while (this.waveI < sec.waves.length && sec.waves[this.waveI][0] <= flown && this.bossState === 'none') {
      const [, kind, n] = sec.waves[this.waveI++]; if (dist > end - 900) continue;
      if (kind === 'pickup') this.embers.pickupAhead(n); else this.enemies.wave(kind, n);
    }
    this.strayT = (this.strayT ?? 5) - dt;
    if (this.strayT <= 0 && this.bossState === 'none') { this.strayT = 9 + Math.random() * 7; this.embers.placeAhead(700); } // free Embers reward low flying
    if (this.bossState === 'none' && dist > end - 21 * SEG) { this.bossState = 'arena'; this.world.enterArena(); }
    if (this.bossState === 'arena' && dist > end) {
      this.bossState = 'warn'; this.after = 3; this.bossLook = { ...sec.look, ...sec.bossLook }; this.audio.play('bossWarn'); this.audio.music('boss'); emit('boss', { state: 'warn', name: sec.boss });
      this.ui.message(...sec.warn, 2.8);
    } else if (this.bossState === 'warn' && (this.after -= dt) <= 0) {
      this.boss = createBoss(sec.boss, this); this.bossState = 'fight'; emit('boss', { state: 'start', name: this.boss.name }); this.ui.message(this.boss.name, sec.bossSub, 3);
    } else if (this.bossState === 'fight' && this.boss.dead) this.bossDead();
    else if (this.bossState === 'done' && (this.after -= dt) <= 0) this.sectorDone();
  }

  /** Attract mode: the ship flies itself behind the menus, picking the emptiest line. */
  autopilot(dt) {
    const p = this.player, w = this.world, z = p.pos.z; this.autoT = (this.autoT || 0) - dt;
    if (this.autoT <= 0) {
      this.autoT = 0.12; let best = -1e9, lo = w.floorAt(z - 90) + 7, hi = w.ceilAt(z - 90) - 7; this.auto ??= new THREE.Vector2();
      const wx = Math.sin(this.time * 0.37) * 26, wy = (lo + hi) / 2 + Math.sin(this.time * 0.51) * (hi - lo) * 0.3;
      for (let i = 0; i < 26; i++) {
        const x = i ? (Math.random() - 0.5) * 84 : wx, y = i ? lo + Math.random() * (hi - lo) : wy; let clear = 14;
        for (let d = 10; d < 190; d += 9) { const k = Math.min(1, d / 75); v.set(p.pos.x + (x - p.pos.x) * k, p.pos.y + (y - p.pos.y) * k, z - d); clear = Math.min(clear, w.sdf(v, 6)); }
        const s = clear * 9 - Math.hypot(x - wx, y - wy) * 0.8 - Math.hypot(x - this.auto.x, y - this.auto.y) * 0.4;
        if (s > best) { best = s; this.auto.set(x, y); }
      }
    }
    const m = this.input.move; m.x = clamp((this.auto.x - p.pos.x) / 14, -1, 1) * 0.8; m.y = clamp((this.auto.y - p.pos.y) / 11, -1, 1) * 0.8;
    this.input.aim.x = damp(this.input.aim.x, m.x * 0.3, 2, dt); this.input.aim.y = damp(this.input.aim.y, m.y * 0.25, 2, dt); p.invuln = 1;
  }

  draw(rawDt) {
    const p = this.player, u = this.engine.post.u;
    this.hurtFx = damp(this.hurtFx, 0, 5, rawDt); this.fade = damp(this.fade, 0, 2.6, rawDt);
    u.uHurt.value = settings.flashes ? Math.max(this.hurtFx, p.hull < 30 && this.state === 'play' ? 0.22 + 0.12 * Math.sin(this.realTime * 5) : 0) : 0;
    u.uSlow.value = this.slow; u.uWhite.value = this.fade > 0.004 ? this.fade : 0;
    u.uBlur.value = 0.035 + Math.max(0, p.boosting) * 0.13 + this.slow * 0.05;
    if (this.shock) {
      this.shock += rawDt; projectBent(p.pos, this.camera, ndc); const k = this.shock / 0.9;
      u.uShock.value.set(ndc.x * 0.5 + 0.5, ndc.y * 0.5 + 0.5, k * 1.6, 0.09 * (1 - smoothstep(k, 0.3, 1))); if (k >= 1) { this.shock = 0; u.uShock.value.w = 0; }
    }
    this.engine.render(rawDt, this.realTime, p.pos);
    if (this.state === 'play') this.hud();
  }

  mark(t, id, kind, r, extra) {
    projectBent(t, this.camera, ndc);
    const w = innerWidth, h = innerHeight, behind = ndc.z > 1, off = behind || Math.abs(ndc.x) > 0.96 || Math.abs(ndc.y) > 0.94;
    if (off && kind !== 'reaper' && kind !== 'ember') return;
    let x = ndc.x, y = ndc.y, angle = 0;
    if (off) { if (behind) { x = -x; y = -y; } const m = Math.max(Math.abs(x) / 0.92, Math.abs(y) / 0.86, 1e-3); x /= m; y /= m; angle = Math.atan2(-y * h, x * w); }
    const dist = this.camera.position.distanceTo(t), size = clamp(r * 2 / dist / Math.tan(this.camera.fov * Math.PI / 360) * h * 0.5, 14, 320);
    this.markerList.push({ id, kind, x: (x * 0.5 + 0.5) * w, y: (0.5 - y * 0.5) * h, off, angle, size, hp: null, lock: 0, ...extra });
  }

  hud() {
    const p = this.player, W = this.weapons, z = p.pos.z; this.markerList.length = 0;
    for (const t of this.targets) {
      if (!t.alive || t.lockable === false) continue; t.uid ??= ++uid;
      const ahead = z - t.pos.z; if (ahead < 5 || ahead > 460) continue;
      const kind = t.state === 'lift' ? 'reaper' : t.part ? 'boss' : 'enemy';
      this.mark(t.pos, t.uid, kind, t.r, { hp: kind === 'reaper' ? 1 - (t.progress || 0) : t.hpMax && t.hp < t.hpMax ? t.hp / t.hpMax : null, lock: Math.min(1, W.locks.get(t) || 0) });
    }
    let active = 0;
    for (const e of this.embers.list) { e.uid ??= ++uid; const ahead = z - e.pos.z; if (e.state !== 'ground') active++; if (ahead > 0 && ahead < 480 && e.state !== 'lifted') this.mark(e.pos, e.uid, 'ember', 4, null); }
    for (const e of this.embers.picks) { e.uid ??= ++uid; if (z - e.pos.z > 0) this.mark(e.pos, e.uid, 'pickup', 3, null); }
    this.ui.markers(this.markerList);
    const h = innerHeight / 2, a = this.input.aim;
    this.ui.reticle(innerWidth / 2 + a.x * h, h - a.y * h, this.input.isDown('fire') ? 1 : 0, !!W.over);
    this.ui.hud({
      hull: p.hull, hullMax: p.hullMax, lives: p.lives, score: Math.round(this.score), chain: Math.floor(this.chain), chainT: clamp(this.chainT, 0, 1), flux: p.flux, seekers: p.seekers, seekersMax: p.seekersMax,
      weapon: p.weapon, speed: p.speed, boost: p.boostFuel, embersSaved: this.saved, embersLost: this.lost, embersActive: active, sector: this.sectorI + 1, sectorName: this.sector.name, progress: this.progress || 0,
      boss: this.boss ? { name: this.boss.name, hp: this.boss.hp } : null, altitude: p.altitude ?? 0.5, skim: p.skim, fps: this.engine.fps,
    });
  }
}
let uid = 0;
