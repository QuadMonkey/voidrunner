// Generative score. A MusicPlayer is one track: the owner calls schedule(untilTime) ahead of the audio clock.
// Sung chords, sung notes, bass notes and synth-lead notes are pre-rendered (musicJobs) and played as buffers,
// so live synthesis is only the sub drone and arpeggio. A note whose buffer is not ready yet plays as a plain oscillator.
import { mtof, glottal, formantBank, noiseBuffer, env, kRate } from './synth.js';

const AEOLIAN = [0, 2, 3, 5, 7, 8, 10], PHRYGIAN = [0, 1, 3, 5, 7, 8, 10], HARMONIC = [0, 2, 3, 5, 7, 8, 11], MAJOR = [0, 2, 4, 5, 7, 9, 11];

// The VOIDRUNNER motif, in scale degrees and 16th-note lengths. Every track sings it in its own mode and tempo.
export const MOTIF = [[0, 3], [4, 3], [5, 2], [4, 4], [2, 2], [1, 2], [0, 8]];

// shift: semitones from D, used to transpose choir sound effects into the current key.
// layers: [tension where it starts, tension where it is full]; absent layer = never plays.
export const TRACKS = {
  menu: { bpm: 72, root: 50, shift: 0, scale: AEOLIAN, chords: [0, 5, 3, 4, 0, 5, 6, 4], barsPer: 2,
    pad: 0.9, sub: 0.5, vowels: ['oo', 'oh', 'oo', 'ah'],
    lead: { voice: 'oo', stretch: 3, every: 8, at: 2, oct: 12, g: 0.55 },
    drums: { tom: 'x...............' }, layers: { perc: [-1, -0.5] }, percGain: 0.35 },
  sector1: { bpm: 108, root: 50, shift: 0, scale: AEOLIAN, chords: [0, 0, 5, 6, 0, 3, 5, 4], barsPer: 2,
    pad: 0.55, sub: 0.6, vowels: ['oo', 'oo', 'oh', 'oo'],
    bass: 'x.xxx.x.x.xxx.xo', cutoff: 520,
    drums: { kick: 'x.......x.x.....', hat: '..x...x...x...xx', snare: '....x.......x...', clank: '...x.....x....x.' },
    lead: { synth: 'square', stretch: 1, every: 4, at: 2, oct: 24, g: 0.2 },
    layers: { bass: [-1, -0.5], kick: [-1, -0.5], hat: [0.1, 0.3], clank: [0.25, 0.45], snare: [0.4, 0.6], lead: [0.5, 0.75], arp: [0.7, 0.9] } },
  sector2: { bpm: 116, root: 48, shift: -2, scale: PHRYGIAN, chords: [0, 1, 0, 6, 0, 1, 3, 1], barsPer: 2,
    pad: 0.5, sub: 0.65, vowels: ['oh', 'ah', 'oh', 'oo'],
    bass: 'x.ox.xx.x.ox.xox', cutoff: 700,
    drums: { kick: 'x..x..x.x..x....', anvil: '....x.......x...', hat: 'x.xxx.xxx.xxx.xx', tom: '.............xxx', clank: '..x...x....x..x.' },
    lead: { synth: 'sawtooth', stretch: 2, every: 8, at: 4, oct: 12, g: 0.34 },
    layers: { bass: [-1, -0.5], kick: [-1, -0.5], anvil: [-1, -0.5], clank: [0.2, 0.4], hat: [0.35, 0.55], tom: [0.55, 0.7], lead: [0.55, 0.8], arp: [0.8, 0.95] } },
  sector3: { bpm: 102, root: 53, shift: 3, scale: HARMONIC, chords: [0, 5, 3, 4, 0, 2, 3, 4], barsPer: 2,
    pad: 1, sub: 0.55, vowels: ['ah', 'oh', 'ah', 'ee'], high: true,
    bass: 'x.....x.x.....x.', cutoff: 420,
    drums: { kick: 'x.........x.....', tom: '........x.....x.', anvil: '............x...', hat: 'x.x.x.x.x.x.x.x.' },
    lead: { voice: 'ah', stretch: 2, every: 4, at: 1, oct: 24, g: 0.6 },
    layers: { bass: [0, 0.3], kick: [0.1, 0.35], lead: [-1, -0.5], tom: [0.35, 0.55], anvil: [0.55, 0.7], hat: [0.65, 0.85], arp: [0.6, 0.85] } },
  boss: { bpm: 128, root: 50, shift: 0, scale: PHRYGIAN, chords: [0, 1, 0, 6, 5, 1, 0, 1], barsPer: 1,
    pad: 0.65, sub: 0.65, vowels: ['ah', 'ah', 'ee', 'ah'], stabs: true,
    bass: 'xxoxxxoxxxoxxoxo', cutoff: 900,
    drums: { kick: 'x...x...x...x.x.', snare: '....x.......x..x', hat: 'xxxxxxxxxxxxxxxx', anvil: '..x.......x.....', tom: '............xxxx' },
    lead: { synth: 'sawtooth', stretch: 1, every: 4, at: 2, oct: 24, g: 0.28 },
    layers: { bass: [-1, -0.5], kick: [-1, -0.5], snare: [-1, -0.5], hat: [-1, -0.5], anvil: [0.2, 0.4], lead: [0.1, 0.4], arp: [0.35, 0.6], tom: [0.55, 0.75] } },
  victory: { bpm: 80, root: 50, shift: 0, scale: MAJOR, chords: [3, 4, 0, 0, 3, 4, 0, 0], barsPer: 1, ends: 8,
    pad: 0.9, sub: 0.5, vowels: ['ah', 'ah', 'ah', 'oh'], high: true,
    lead: { voice: 'ah', stretch: 2, every: 4, at: 0, oct: 24, g: 0.6 },
    drums: { tom: 'x.......x.......', anvil: 'x...............' }, layers: { lead: [-1, -0.5], tom: [-1, -0.5], anvil: [-1, -0.5] } },
  defeat: { bpm: 66, root: 50, shift: 0, scale: AEOLIAN, chords: [3, 0, 4, 0], barsPer: 2, ends: 8,
    pad: 0.75, sub: 0.55, vowels: ['oh', 'oo', 'oh', 'oo'],
    lead: { voice: 'oo', stretch: 4, every: 8, at: 1, oct: 12, g: 0.5 },
    drums: { tom: 'x...............' }, layers: { lead: [-1, -0.5], tom: [-1, -0.5] }, percGain: 0.5 },
};

const DRUM_GAIN = { kick: 0.62, snare: 0.4, hat: 0.3, anvil: 0.28, tom: 0.45, clank: 0.3 };

// Move four voices as little as possible onto the next chord, keeping every chord tone present.
function voiceLead(prev, pcs) {
  const near = (from, pc) => from + ((((pc - from) % 12) + 18) % 12) - 6;
  const next = prev.map((p) => pcs.map((pc) => near(p, pc)).sort((a, b) => Math.abs(a - p) - Math.abs(b - p))[0]);
  for (const pc of pcs) {
    const has = (c) => next.some((n) => (n - c + 120) % 12 === 0);
    if (has(pc)) continue;
    let best = -1, cost = 99;
    next.forEach((n, i) => {
      const dup = next.filter((m) => (m - n) % 12 === 0).length > 1;
      const c = Math.abs(near(n, pc) - n);
      if (dup && c < cost) { best = i; cost = c; }
    });
    if (best >= 0) next[best] = near(next[best], pc);
  }
  return next.map((n) => (n > 72 ? n - 12 : n < 48 ? n + 12 : n));
}

const noteAt = (def, degree, oct = 0) => def.root + def.scale[((degree % 7) + 7) % 7] + 12 * Math.floor(degree / 7) + oct;
const bassMidi = (def, degree, ch) => noteAt(def, degree, -12) + (ch === 'o' ? 12 : 0);
const BRIGHT = [0.15, 0.55, 1]; // tension values the bass is rendered at

// Voicing per chord of the progression: run it twice so the loop point leads smoothly too.
const voiced = new Map();
export function voicings(name) {
  let v = voiced.get(name);
  if (!v) {
    const def = TRACKS[name];
    let prev = [50, 57, 62, 65];
    for (let pass = 0; pass < 2; pass++) v = def.chords.map((d) => (prev = voiceLead(prev, [0, 2, 4].map((k) => noteAt(def, d + k) % 12))));
    voiced.set(name, v);
  }
  return v;
}

const PAD_AMP = 0.15, NOTE_AMP = 0.2, XF = 0.5, RATE = 24000; // formants top out under 5 kHz: half rate, half the memory
const padKey = (name, ci) => `pad:${voicings(name)[ci].join('.')}:${TRACKS[name].vowels[ci % TRACKS[name].vowels.length]}`;

// detuned glottal pair with its own vibrato
function singers(ctx, midi, amp, into) {
  const lfo = ctx.createOscillator(), depth = ctx.createGain();
  lfo.frequency.value = 4.8 + Math.random() * 1.2; depth.gain.value = 16; lfo.connect(depth); lfo.start(0);
  for (const d of [-8, 7]) {
    const o = ctx.createOscillator(), v = ctx.createGain();
    o.setPeriodicWave(glottal(ctx)); o.frequency.value = mtof(midi); o.detune.value = d;
    depth.connect(o.detune); v.gain.value = amp; o.connect(v).connect(into);
    kRate(o.frequency, o.detune); o.start(0);
  }
}

function choir(ctx, midis, amp, vowel, shift) {
  const bank = formantBank(ctx, vowel, shift);
  bank.out.connect(ctx.destination);
  for (const m of midis) singers(ctx, m, amp, bank.input);
  const air = ctx.createBufferSource(), g = ctx.createGain();
  air.buffer = noiseBuffer(ctx); air.loop = true; g.gain.value = amp * 0.05;
  air.connect(g).connect(bank.input); air.start(0);
}

// filtered detuned oscillators: one bass or synth-lead note, envelope baked in
function pluck(ctx, voices, Q, sweep, a, hold, r, peak) {
  const lp = ctx.createBiquadFilter(), v = ctx.createGain();
  lp.type = 'lowpass'; lp.Q.value = Q; sweep(lp.frequency);
  const end = env(v.gain, 0, a, hold, r, peak);
  lp.connect(v).connect(ctx.destination);
  for (const [type, midi, det] of voices) {
    const o = ctx.createOscillator();
    o.type = type; o.frequency.value = mtof(midi); o.detune.value = det; o.connect(lp); o.start(0); o.stop(end);
  }
}

// Everything one track wants in the bank: { key, dur, loop, fn(offlineContext) }. Keys are shared between tracks.
export function musicJobs(name) {
  const def = TRACKS[name], sd = 60 / def.bpm / 4, jobs = new Map();
  const job = (key, dur, fn, loop = false) => jobs.set(key, { key, dur, fn, loop });
  const voice = (vowel, midi) => job(`voice:${vowel}:${midi}`, 3, (c) => choir(c, [midi], NOTE_AMP, vowel, 1.08), true);
  const chords = voicings(name);
  chords.forEach((notes, ci) => {
    job(padKey(name, ci), 4, (c) => choir(c, notes, PAD_AMP, def.vowels[ci % def.vowels.length], 1), true);
    if (def.high) voice('ah', notes[3] + 12);
  });
  for (const [deg, len] of MOTIF) {
    const L = def.lead, m = noteAt(def, deg, L.oct), dur = len * sd * L.stretch;
    if (L.voice) voice(L.voice, m);
    else job(`syn:${name}:${m}:${len}`, dur * 1.3 + 0.4, (c) => pluck(c, [[L.synth, m, -9], [L.synth, m, 9]], 3,
      (f) => { f.setValueAtTime(900, 0); f.linearRampToValueAtTime(3600, 0.08); }, 0.012, dur * 0.7, dur * 0.4 + 0.1, L.g * 0.4));
  }
  if (def.bass) {
    for (const degree of new Set(def.chords)) for (const ch of new Set(def.bass.replace(/\./g, ''))) for (let b = 0; b < 3; b++) for (const acc of [0, 1]) {
      const m = bassMidi(def, degree, ch), bright = def.cutoff * (1 + BRIGHT[b] * 1.6) * (acc ? 1.5 : 1);
      job(`bass:${name}:${m}:${b}${acc}`, sd * 2.6 + 0.02, (c) => pluck(c, [['sawtooth', m, -6], ['sawtooth', m, 6], ['square', m - 12 < 24 ? m : m - 12, 0]], 7,
        (f) => { f.setValueAtTime(bright * 2.2, 0); f.setTargetAtTime(bright * 0.5, 0, 0.04); }, 0.005, sd * 0.45, sd * 0.8, 0.2));
    }
  }
  return [...jobs.values()];
}

export async function renderMusic({ dur, loop, fn }) {
  const ctx = new OfflineAudioContext(1, Math.ceil((dur + (loop ? XF + 0.05 : 0)) * RATE), RATE);
  fn(ctx);
  const buf = await ctx.startRendering();
  if (!loop) return buf;
  const n = Math.round(dur * RATE), x = Math.round(XF * RATE), skip = Math.round(0.05 * RATE);
  const out = new AudioBuffer({ numberOfChannels: 1, length: n, sampleRate: RATE }), d = buf.getChannelData(0), o = out.getChannelData(0);
  o.set(d.subarray(skip, skip + n));
  // equal-power: detuned voices are not phase-locked across the seam
  for (let i = 0; i < x; i++) { const w = i / x; o[i] = d[skip + i] * Math.sqrt(w) + d[skip + n + i] * Math.sqrt(1 - w); }
  return out;
}

export class MusicPlayer {
  // bank: name -> AudioBuffer[] (drums and pre-rendered notes). dry/wet: destinations.
  constructor(ctx, name, bank, dry, wet, start) {
    this.ctx = ctx; this.def = TRACKS[name]; this.name = name; this.bank = bank;
    this.live = 0; this.step = 0; this.next = start; this.tension = 0; this.detune = 0;
    this.stepDur = 60 / this.def.bpm / 4;
    this.out = ctx.createGain(); this.out.gain.value = 0;
    this.out.connect(dry);
    const send = ctx.createGain(); send.gain.value = 0.22; this.out.connect(send); send.connect(wet);
    this.layer = {}; this.send = send;
    for (const l of ['pad', 'sub', 'bass', 'lead', 'arp', 'perc', ...Object.keys(this.def.drums)]) {
      const g = ctx.createGain(); g.connect(this.out);
      g.gain.value = this.level(l, 0);
      this.layer[l] = g;
    }
  }

  level(l, tension) {
    const th = this.def.layers[l];
    if (!th) return 1;
    return Math.min(1, Math.max(0, (tension - th[0]) / (th[1] - th[0])));
  }

  setTension(t, when) {
    this.tension = t;
    for (const l in this.layer) if (this.def.layers[l]) this.layer[l].gain.setTargetAtTime(this.level(l, t), when, 0.6);
  }

  fade(to, when, seconds) {
    const g = this.out.gain;
    if (g.cancelAndHoldAtTime) g.cancelAndHoldAtTime(when); else g.cancelScheduledValues(when);
    g.setTargetAtTime(to, when, seconds / 4);
  }

  dispose() { this.out.disconnect(); this.send.disconnect(); }

  note(degree, oct = 0) { return noteAt(this.def, degree, oct); }

  track(src, nodes, stopAt) {
    this.live++;
    src.onended = () => { this.live--; src.disconnect(); for (const n of nodes) n.disconnect(); };
    src.stop(stopAt);
  }

  osc(type, midi, t, a, hold, r, g, dest, detune = 0) {
    const c = this.ctx, o = c.createOscillator(), v = c.createGain();
    kRate(o.frequency, o.detune);
    if (type === 'glottal') o.setPeriodicWave(glottal(c)); else o.type = type;
    o.frequency.value = mtof(midi); o.detune.value = detune + this.detune;
    const end = env(v.gain, t, a, hold, r, g);
    o.connect(v).connect(dest); o.start(t);
    this.track(o, [v], end);
    return o;
  }

  // Play a pre-rendered buffer. With `shape` [attack, hold, release, gain] it loops under that envelope,
  // starting at a random point so repeats differ. False if it has not been rendered yet.
  buf(key, t, dest, shape) {
    const b = this.bank.get(key)?.[0];
    if (!b) return false;
    const s = this.ctx.createBufferSource(), rate = Math.pow(2, this.detune / 1200);
    s.buffer = b; s.playbackRate.value = rate;
    if (shape) {
      const v = this.ctx.createGain(), end = env(v.gain, t, ...shape);
      s.loop = true; s.connect(v).connect(dest); s.start(t, Math.random() * b.duration);
      this.track(s, [v], end);
    } else {
      s.connect(dest); s.start(t);
      this.track(s, [], t + b.duration / rate);
    }
    return true;
  }

  sung(vowel, midi, t, dur, g, dest, attack, release = 0.5) {
    const hold = Math.max(0, dur - attack);
    if (!this.buf(`voice:${vowel}:${midi}`, t, dest, [attack, hold, release, g / NOTE_AMP])) this.osc('triangle', midi, t, attack, hold, release, g, dest);
  }

  pad(ci, t, len, g) {
    const [a, hold, r, amp] = this.def.stabs ? [0.03, len * 0.45, 0.25, g * 1.2] : [Math.min(1.1, len * 0.25), len - 0.1 - Math.min(1.1, len * 0.25), 0.9, g];
    if (this.buf(padKey(this.name, ci), t, this.layer.pad, [a, hold, r, amp / PAD_AMP])) return;
    for (const m of voicings(this.name)[ci]) this.osc('triangle', m, t, a, hold, r, amp, this.layer.pad);
  }

  drum(name, t, gain, variant, rate = 1) {
    const bufs = this.bank.get('_' + name);
    if (!bufs?.length) return;
    const s = this.ctx.createBufferSource(), v = this.ctx.createGain();
    s.buffer = bufs[variant % bufs.length]; s.playbackRate.value = rate * Math.pow(2, this.detune / 1200);
    v.gain.value = gain;
    s.connect(v).connect(this.layer[name]); s.start(t);
    this.track(s, [v], t + s.buffer.duration / s.playbackRate.value);
  }

  schedule(until) {
    while (this.next < until) {
      this.tick(this.next, this.step);
      this.step++;
      this.next += this.stepDur;
    }
  }

  tick(t, step) {
    const def = this.def, sd = this.stepDur, s = step % 16, bar = Math.floor(step / 16);
    const chordBar = bar % def.barsPer, ci = Math.floor(bar / def.barsPer), degree = def.chords[ci % def.chords.length];
    const ended = def.ends && bar >= def.ends; // stingers settle into quiet ambience
    const chordLen = def.barsPer * 16 * sd;

    if (s === 0 && chordBar === 0 && (!ended || bar % 4 === 0)) {
      const idx = ci % def.chords.length, len = ended ? sd * 64 : chordLen;
      const g = def.pad * (ended ? 0.07 : 0.14) * (def.bpm > 100 ? 0.75 + 0.25 * this.tension : 1);
      this.pad(idx, t, len, g);
      if (def.high && !ended) this.sung('ah', voicings(this.name)[idx][3] + 12, t + sd * 8, len - sd * 8, g * 0.6, this.layer.pad, 1.4, 1);
      // sub drone
      const root = this.note(degree, -12);
      const low = root > 43 ? root - 12 : root;
      this.osc('sine', low, t, 0.3, len - 0.3, 0.6, def.sub * (ended ? 0.12 : 0.24), this.layer.sub);
      this.osc('triangle', low + 12, t, 0.6, len - 0.6, 0.6, def.sub * 0.05, this.layer.sub, 5);
    }
    if (ended) return;

    const bassCh = def.bass?.[s];
    if (bassCh && bassCh !== '.' && this.level('bass', this.tension) > 0.01) {
      const m = bassMidi(def, degree, bassCh), b = this.tension < 0.34 ? 0 : this.tension < 0.67 ? 1 : 2;
      if (!this.buf(`bass:${this.name}:${m}:${b}${s % 4 === 0 ? 1 : 0}`, t, this.layer.bass)) this.osc('triangle', m, t, 0.005, sd * 0.45, sd * 0.8, 0.2, this.layer.bass);
    }

    const fill = bar % 8 === 7 && s >= 12;
    for (const name in def.drums) {
      let ch = def.drums[name][s];
      if (name === 'tom' && def.bpm > 100 && bar % 4 !== 3) ch = '.'; // toms only as fills
      if (fill && name === 'snare' && this.tension > 0.5) ch = 'x';
      if (ch !== 'x' || this.level(name, this.tension) <= 0.01) continue;
      const accent = s % 4 === 0 ? 1 : 0.7;
      this.drum(name, t, DRUM_GAIN[name] * (def.percGain || 1) * (name === 'hat' ? accent * (0.8 + Math.random() * 0.3) : 1),
        name === 'tom' ? (s >> 1) : step + (bar & 1));
    }

    // arpeggio: high chord tones, only when things are hot
    if (def.layers.arp && this.level('arp', this.tension) > 0.01 && (def.bpm > 120 || s % 2 === 0)) {
      const tone = [0, 4, 7, 4, 2, 4, 9, 7][(step >> (def.bpm > 120 ? 0 : 1)) % 8];
      this.osc('square', this.note(degree + tone, 24), t, 0.004, 0.02, sd * 1.4, 0.028, this.layer.arp);
    }

    // the motif
    const L = def.lead;
    if (s === 0 && bar % L.every === L.at && this.level('lead', this.tension) > 0.01) {
      let at = t;
      for (const [deg, len] of MOTIF) {
        const dur = len * sd * L.stretch, m = this.note(deg, L.oct);
        if (L.voice) this.sung(L.voice, m, at, dur * 0.95, L.g * 0.42, this.layer.lead, Math.min(0.25, dur * 0.3), 0.35);
        else if (!this.buf(`syn:${this.name}:${m}:${len}`, at, this.layer.lead)) this.osc(L.synth, m, at, 0.012, dur * 0.7, dur * 0.4, L.g * 0.3, this.layer.lead);
        at += dur;
      }
    }
  }
}
