// VOIDRUNNER audio. Contract: docs/TECH.md. Web Audio only; all sound is synthesised.
//   sfx.js   one-shot / loop / drum recipes, pre-rendered to buffers
//   music.js the generative score
import { SFX, LOOPS, renderSound } from './sfx.js';
import { MusicPlayer, TRACKS, musicJobs, renderMusic } from './music.js';
import { noiseBuffer, num, kRate } from './synth.js';

export const ONE_SHOTS = Object.keys(SFX).filter((n) => n[0] !== '_');
export const LOOP_NAMES = Object.keys(LOOPS);
export const TRACK_NAMES = Object.keys(TRACKS);

const MAX_VOICES = 40;
const MUSIC_LEVEL = 0.5; // leaves headroom so weapons and explosions sit on top
const REF = 35; // metres at which a spatial sound is at full level
const noopLoop = { move() {}, gain() {}, stop() {} };

export class GameAudio {
  constructor() {
    this.ctx = null;
    this.ready = null;       // resolves when every buffer is rendered
    this.bank = new Map();   // name -> AudioBuffer[]
    this.voices = new Set(); // live one-shots
    this.loops = new Set();
    this.players = [];       // music: current + fading
    this.volumes = { master: 0.8, music: 0.7, sfx: 0.9 };
    this.track = null;
    this.paused = false;
    this.tension = 0; this.slow = 0; this.keyShift = 0;
    this.listener = { x: 0, y: 0, z: 0 };
    this.last = new Map(); this.variant = new Map(); this.set = new WeakMap();
    this.timer = 0;
  }

  async unlock() {
    if (!this.ctx) {
      const AC = globalThis.AudioContext || globalThis.webkitAudioContext;
      if (!AC) return;
      this.init(new AC({ latencyHint: 'interactive' }));
      this.timer = setInterval(() => this.pump(), 30);
    }
    if (this.ctx.state === 'suspended') await this.ctx.resume().catch(() => {});
  }

  // Build the graph on a context (the test harness passes an OfflineAudioContext). Buffers render in the background.
  init(ctx) {
    this.ctx = ctx;
    const gain = (v, to) => { const n = ctx.createGain(); n.gain.value = v; if (to) n.connect(to); return n; };

    // master: everything -> slow low-pass -> compressor -> soft clip -> volume
    this.masterGain = gain(this.volumes.master, ctx.destination);
    const clip = ctx.createWaveShaper(), curve = new Float32Array(2049);
    for (let i = 0; i < 2049; i++) {
      const x = i / 1024 - 1, a = Math.abs(x); // linear to 0.7, then eases to a 0.96 ceiling
      curve[i] = Math.sign(x) * (a < 0.7 ? a : 0.7 + 0.26 * Math.tanh((a - 0.7) / 0.26));
    }
    clip.curve = curve; clip.connect(this.masterGain);
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -12; comp.knee.value = 8; comp.ratio.value = 5; comp.attack.value = 0.004; comp.release.value = 0.22;
    comp.connect(gain(0.82, clip)); // trims Chrome's automatic make-up gain
    this.slowFilter = ctx.createBiquadFilter();
    this.slowFilter.type = 'lowpass'; this.slowFilter.frequency.value = 20000; this.slowFilter.Q.value = 0.5;
    this.slowFilter.connect(comp);

    // music -> volume -> duck -> pause muffle
    this.pauseFilter = ctx.createBiquadFilter();
    this.pauseFilter.type = 'lowpass'; this.pauseFilter.frequency.value = 20000; this.pauseFilter.connect(this.slowFilter);
    this.duckGain = gain(1, this.pauseFilter);
    this.musicBus = gain(this.volumes.music, this.duckGain);
    // world sfx (muted by pause, ducked by voidbreak) and front sfx (UI, alerts)
    this.sfxVol = gain(this.volumes.sfx, this.slowFilter);
    this.worldDuck = gain(1, this.sfxVol); // voidbreak's duck, separate so it cannot undo a pause mute
    this.world = gain(1, this.worldDuck);
    this.front = gain(1, this.sfxVol);

    // cavern reverb shared by both; returns follow each bus volume
    const verb = ctx.createConvolver();
    verb.channelCountMode = 'explicit'; verb.channelCount = 1; // mono in, stereo out: half the convolution
    verb.buffer = cavern(ctx);
    const ret = gain(0.8, this.slowFilter);
    verb.connect(ret);
    this.sfxSend = gain(this.volumes.sfx, verb);
    this.musicSend = gain(this.volumes.music, verb);

    this.engine = buildEngine(ctx, this.world);
    this.ready = this.render();
    if (this.track) this.startTrack(this.track);
  }

  // Background pre-render, four at a time. Order: essentials, the current track's notes, other sfx, other tracks.
  async render() {
    const sr = this.ctx.sampleRate, done = new Set();
    const sound = (name) => Array.from({ length: SFX[name]?.n || 1 }, (_, v) => ({ id: `${name}#${v}`, key: name, run: () => renderSound(name, v, sr) }));
    const notes = (track) => musicJobs(track).map((j) => ({ id: j.key, key: j.key, run: () => renderMusic(j) }));
    const first = ['_kick', '_snare', '_hat', '_anvil', '_tom', '_clank', 'uiMove', 'uiSelect', 'uiBack', 'pulse'].flatMap(sound);
    const rest = [...Object.keys(SFX), ...Object.keys(LOOPS)].flatMap(sound);
    const tracks = TRACK_NAMES.flatMap(notes);
    for (;;) {
      const batch = [];
      for (const job of [...first, ...(this.track ? notes(this.track) : []), ...rest, ...tracks]) {
        if (done.has(job.id)) continue;
        done.add(job.id); batch.push(job);
        if (batch.length === 4) break;
      }
      if (!batch.length || !this.ctx) return;
      await Promise.all(batch.map(async (job) => {
        try {
          const buf = await job.run();
          if (!this.bank.has(job.key)) this.bank.set(job.key, []);
          this.bank.get(job.key).push(buf);
        } catch (e) { console.warn('audio: could not render', job.id, e); }
      }));
    }
  }

  setVolumes({ master, music, sfx } = {}) {
    const v = this.volumes;
    v.master = num(master, v.master, 0, 1); v.music = num(music, v.music, 0, 1); v.sfx = num(sfx, v.sfx, 0, 1);
    if (!this.ctx) return;
    this.ramp(this.masterGain.gain, v.master, 0.03);
    this.ramp(this.musicBus.gain, v.music, 0.03); this.ramp(this.musicSend.gain, v.music, 0.03);
    this.ramp(this.sfxVol.gain, v.sfx, 0.03); this.ramp(this.sfxSend.gain, v.sfx, 0.03);
  }

  // setTargetAtTime that skips no-op updates, so per-frame calls do not pile up automation events
  ramp(param, value, tc) {
    const old = this.set.get(param);
    if (old !== undefined && Math.abs(old - value) <= Math.abs(old) * 0.004 + 1e-5) return;
    this.set.set(param, value);
    param.setTargetAtTime(value, this.ctx.currentTime, tc);
  }

  update(dt, s = {}) {
    if (!this.ctx) return;
    dt = num(dt, 0.016, 0, 0.1);
    const L = s.listener, l = this.listener;
    if (L) { l.x = num(L.x, l.x); l.y = num(L.y, l.y); l.z = num(L.z, l.z); }
    const slow = (this.slow = num(s.slow, 0, 0, 1));
    this.tension += (num(s.tension, 0, 0, 1) - this.tension) * Math.min(1, dt * 1.5);
    this.ramp(this.slowFilter.frequency, 20000 * Math.pow(0.055, slow), 0.08);
    for (const v of this.voices) if (v.world) this.ramp(v.src.playbackRate, v.rate * (1 - 0.4 * slow), 0.06);
    for (const h of this.loops) h.tick();
    this.driveEngine(num(s.speed, 0, 0, 400), num(s.boost, 0, 0, 1), num(s.bank, 0, -1, 1), slow, s.alive !== false);
  }

  driveEngine(speed, boost, bank, slow, alive) {
    const e = this.engine, on = alive && speed > 1 ? 1 : 0, k = Math.min(1.8, speed / 95), pitch = 1 - 0.45 * slow;
    const f = (34 + k * 20 + boost * 16) * pitch;
    this.ramp(e.saw1.frequency, f, 0.12); this.ramp(e.saw2.frequency, f * 1.009 + Math.abs(bank) * 1.2, 0.12);
    this.ramp(e.sub.frequency, f * 0.5 + 12, 0.12);
    this.ramp(e.whine.frequency, f * 11 * (1 + boost * 0.35), 0.25);
    this.ramp(e.toneFilter.frequency, (140 + k * 190 + boost * 700 + Math.abs(bank) * 160) * pitch, 0.1);
    this.ramp(e.thrustFilter.frequency, (260 + k * 260 + boost * 1100) * pitch, 0.1);
    this.ramp(e.windFilter.frequency, (700 + k * 900 + boost * 1500 + Math.abs(bank) * 700) * pitch, 0.12);
    this.ramp(e.tone.gain, 0.1 + boost * 0.05, 0.1);
    this.ramp(e.thrust.gain, 0.09 + k * 0.05 + boost * 0.22, 0.08);
    this.ramp(e.wind.gain, 0.015 + k * k * 0.035 + boost * 0.05 + Math.abs(bank) * 0.04, 0.15);
    this.ramp(e.whineAmp.gain, 0.004 + boost * 0.012, 0.2);
    this.ramp(e.pan.pan, bank * 0.25, 0.1);
    this.ramp(e.out.gain, on * 0.75, on ? 0.3 : 0.12);
  }

  duck(amount, seconds) {
    const g = this.duckGain.gain, t = this.ctx.currentTime;
    if (g.cancelAndHoldAtTime) g.cancelAndHoldAtTime(t); else g.cancelScheduledValues(t);
    g.setTargetAtTime(1 - amount, t, 0.015);
    g.setTargetAtTime(1, t + 0.08 + seconds * 0.4, seconds * 0.35);
  }

  spatial(pos) {
    const l = this.listener;
    const dx = num(pos.x) - l.x, dy = num(pos.y) - l.y, dz = num(pos.z) - l.z;
    const d = Math.hypot(dx, dy, dz);
    return {
      gain: (REF + 25) / (REF + 25 + Math.max(0, d - REF)) * (dz > 15 ? 0.6 : 1),
      pan: Math.max(-0.9, Math.min(0.9, dx / Math.hypot(dx, dz, 25))),
      cutoff: Math.max(900, 19000 / (1 + Math.max(0, d - REF) / 110)),
    };
  }

  play(name, pos = null, { gain = 1, rate = 1 } = {}) {
    const def = SFX[name], ctx = this.ctx;
    if (!ctx || !def || name[0] === '_') return;
    const bufs = this.bank.get(name);
    if (!bufs?.length) return;
    const t = ctx.currentTime, front = def.bus === 'front';
    if (this.paused && !front) return;
    if (t - (this.last.get(name) ?? -1) < (def.gap || 0)) return;

    let count = 0, oldest = null;
    for (const v of this.voices) if (v.name === name) { count++; oldest ||= v; }
    if (count >= (def.limit || 4)) this.kill(oldest);
    if (this.voices.size >= MAX_VOICES) {
      // drop the oldest of the smallest sounds; if the new one is smaller than all of them, drop it
      let victim = null;
      for (const v of this.voices) if (!victim || v.weight < victim.weight) victim = v;
      if (victim.weight > def.peak) return;
      this.kill(victim);
    }

    let sp = null;
    if (pos) {
      sp = this.spatial(pos);
      if (sp.gain < 0.03) return;
    }
    this.last.set(name, t);
    let i = Math.floor(Math.random() * bufs.length);
    if (bufs.length > 1 && i === this.variant.get(name)) i = (i + 1) % bufs.length;
    this.variant.set(name, i);

    const src = ctx.createBufferSource(), amp = ctx.createGain(), nodes = [amp];
    src.buffer = bufs[i];
    const j = def.jitter ?? 0.015;
    const r = num(rate, 1, 0.25, 4) * (1 + (Math.random() * 2 - 1) * j) * (def.key ? Math.pow(2, this.keyShift / 12) : 1);
    src.playbackRate.value = r * (front ? 1 : 1 - 0.4 * this.slow);
    amp.gain.value = num(gain, 1, 0, 2) * (sp ? sp.gain : 1) * (j ? 0.93 + Math.random() * 0.07 : 1);
    let tail = src.connect(amp);
    if (sp) {
      if (sp.cutoff < 9000) { // near sounds skip the air-absorption filter: it costs and is barely audible
        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass'; lp.frequency.value = sp.cutoff; lp.Q.value = 0.4;
        tail = tail.connect(lp); nodes.push(lp);
      }
      const pan = ctx.createStereoPanner();
      pan.pan.value = sp.pan;
      tail = tail.connect(pan); nodes.push(pan);
    }
    tail.connect(front ? this.front : this.world);
    const rev = def.rev ?? 0.15;
    if (rev) {
      const send = ctx.createGain(); send.gain.value = rev * (sp ? 1.3 : 1);
      tail.connect(send).connect(this.sfxSend);
      nodes.push(send);
    }
    const voice = { name, src, amp, rate: r, world: !front, weight: def.peak };
    this.voices.add(voice);
    src.onended = () => { this.voices.delete(voice); src.disconnect(); for (const n of nodes) n.disconnect(); };
    src.start(t);

    if (def.duck) this.duck(...def.duck);
    if (name === 'voidbreak') {
      this.duck(0.9, 2.2);
      const g = this.worldDuck.gain;
      g.setTargetAtTime(0.15, t, 0.03); g.setTargetAtTime(1, t + 1.1, 0.4);
    }
  }

  kill(v) {
    if (!v) return;
    this.voices.delete(v);
    v.amp.gain.setTargetAtTime(0, this.ctx.currentTime, 0.008);
    v.src.stop(this.ctx.currentTime + 0.05);
  }

  loop(name, pos = null) {
    if (!LOOPS[name]) return noopLoop;
    const at = { x: 0, y: 0, z: 0 };
    let level = 1, node = null, stopped = false, spatial = false;
    const copy = (p) => { if (p) { at.x = num(p.x); at.y = num(p.y); at.z = num(p.z); spatial = true; } };
    copy(pos);
    const apply = () => {
      if (!node) return;
      const sp = spatial ? this.spatial(at) : { gain: 1, pan: 0, cutoff: 19000 };
      this.ramp(node.amp.gain, this.paused ? 0 : level * sp.gain, 0.05);
      this.ramp(node.pan.pan, sp.pan, 0.05);
      this.ramp(node.lp.frequency, sp.cutoff, 0.05);
      this.ramp(node.src.playbackRate, (LOOPS[name].key ? Math.pow(2, this.keyShift / 12) : 1) * (1 - 0.4 * this.slow), 0.08);
    };
    const handle = {
      move: (p) => copy(p),
      gain: (v) => { level = num(v, level, 0, 2); },
      tick: () => {
        const buf = this.bank.get(name)?.[0];
        if (!node && buf) {
          const c = this.ctx, src = c.createBufferSource(), amp = c.createGain(), lp = c.createBiquadFilter(), pan = c.createStereoPanner();
          src.buffer = buf; src.loop = true; amp.gain.value = 0; lp.type = 'lowpass'; lp.Q.value = 0.4;
          src.connect(amp).connect(lp).connect(pan).connect(this.world);
          src.onended = () => { src.disconnect(); amp.disconnect(); lp.disconnect(); pan.disconnect(); };
          src.start(c.currentTime, Math.random() * buf.duration);
          node = { src, amp, lp, pan };
        }
        apply();
      },
      stop: () => {
        if (stopped) return;
        stopped = true;
        this.loops.delete(handle);
        if (!node) return;
        const t = this.ctx.currentTime;
        node.amp.gain.setTargetAtTime(0, t, 0.04);
        node.src.stop(t + 0.3);
        node = null;
      },
    };
    // too many loops at once: the oldest goes
    if (this.loops.size >= 8) this.loops.values().next().value.stop();
    this.loops.add(handle);
    if (this.ctx) handle.tick();
    return handle;
  }

  music(track) {
    if (!TRACKS[track]) track = null;
    if (track === this.track) return;
    this.track = track;
    if (this.ctx) this.startTrack(track);
  }

  startTrack(track) {
    const t = this.ctx.currentTime;
    for (const p of this.players) {
      if (p.dead) continue;
      p.fade(0, t, 2); p.dead = t + 2.5;
    }
    if (!track) return;
    this.keyShift = TRACKS[track].shift;
    const p = new MusicPlayer(this.ctx, track, this.bank, this.musicBus, this.musicSend, t + 0.08);
    p.setTension(this.tension, t);
    p.fade(MUSIC_LEVEL, t, this.players.length ? 2 : 0.6);
    this.players.push(p);
  }

  // lookahead scheduler, driven by a timer (and by the offline test)
  pump() {
    const ctx = this.ctx;
    if (!ctx || ctx.state === 'closed') return;
    const t = ctx.currentTime, ahead = globalThis.document?.hidden ? 1.4 : 0.2;
    for (let i = this.players.length - 1; i >= 0; i--) {
      const p = this.players[i];
      if (p.dead) {
        if (t > p.dead) { p.dispose(); this.players.splice(i, 1); }
        continue;
      }
      if (p.next < t) { const skip = Math.ceil((t - p.next) / p.stepDur); p.step += skip; p.next += skip * p.stepDur; }
      p.detune = -500 * this.slow;
      if (Math.abs(p.tension - this.tension) > 0.02) p.setTension(this.tension, t);
      p.schedule(t + ahead);
    }
  }

  pause(on) {
    this.paused = !!on;
    if (!this.ctx) return;
    this.ramp(this.world.gain, on ? 0 : 1, 0.05);
    this.ramp(this.pauseFilter.frequency, on ? 700 : 20000, 0.1);
    for (const h of this.loops) h.tick();
  }

  // live node bookkeeping, for tests and debugging
  stats() {
    return { voices: this.voices.size, loops: this.loops.size, players: this.players.length, musicSources: this.players.reduce((n, p) => n + p.live, 0) };
  }

  dispose() {
    clearInterval(this.timer);
    this.ctx?.close?.();
    this.ctx = null;
  }
}

// Generated impulse: a huge metal-and-stone cavern. Sparse early slaps, then a tail that darkens as it decays.
function cavern(ctx) {
  const sr = ctx.sampleRate, len = Math.floor(sr * 1.8), buf = ctx.createBuffer(2, len, sr);
  for (let c = 0; c < 2; c++) {
    const d = buf.getChannelData(c), noise = noiseBuffer(ctx).getChannelData(0), off = c * 37117 + 911;
    let lp = 0;
    for (let i = Math.floor(sr * 0.03); i < len; i++) {
      const t = i / sr, a = 0.75 * Math.exp(-t * 1.6) + 0.04;
      lp += a * (noise[(i + off) % noise.length] - lp);
      d[i] = lp * Math.exp(-t * 2.5) * Math.min(1, (t - 0.03) * 25) * Math.min(1, (len - i) / (sr * 0.3));
    }
    [0.047, 0.083, 0.129, 0.191, 0.263].forEach((t, i) => { d[Math.floor(sr * (t + c * 0.007 * (i + 1)))] += (i % 2 ? -1 : 1) * 0.5 / (i + 1); });
  }
  return buf;
}

// Continuous ship engine: twin saws + sub (tone), low-passed noise (thrust), band-passed noise (wind), turbine whine.
function buildEngine(ctx, dest) {
  const gain = (v, to) => { const n = ctx.createGain(); n.gain.value = v; n.connect(to); return n; };
  const filter = (type, f, q, to) => { const n = ctx.createBiquadFilter(); kRate(n.frequency, n.Q, n.detune); n.type = type; n.frequency.value = f; n.Q.value = q; n.connect(to); return n; };
  const pan = ctx.createStereoPanner(); pan.connect(dest);
  const out = gain(0, pan);
  const tone = gain(0.1, out), toneFilter = filter('lowpass', 300, 4, tone);
  const thrust = gain(0.1, out), thrustFilter = filter('lowpass', 500, 0.8, thrust);
  const wind = gain(0.03, out), windFilter = filter('bandpass', 1600, 0.7, wind);
  const whineAmp = gain(0.004, out);
  const osc = (type, f, to) => { const o = ctx.createOscillator(); kRate(o.frequency, o.detune); o.type = type; o.frequency.value = f; o.connect(to); o.start(); return o; };
  const saw1 = osc('sawtooth', 50, toneFilter), saw2 = osc('sawtooth', 50.5, toneFilter);
  const sub = osc('sine', 37, gain(1.6, tone));
  const whine = osc('sine', 600, whineAmp);
  for (const [to, offset] of [[thrustFilter, 0], [windFilter, 0.9]]) {
    const s = ctx.createBufferSource(); s.buffer = noiseBuffer(ctx); s.loop = true; s.connect(to); s.start(0, offset);
  }
  return { out, pan, tone, toneFilter, thrust, thrustFilter, wind, windFilter, whineAmp, saw1, saw2, sub, whine };
}
