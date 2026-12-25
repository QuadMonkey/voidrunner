// Every one-shot, loop and drum hit is a recipe rendered once into AudioBuffers (OfflineAudioContext),
// so playing a sound costs one buffer source whatever its complexity. Choir sounds are written in D.
import { VOWELS, mtof, noiseBuffer, glottal, formantBank, env } from './synth.js';

const D4 = mtof(62), D5 = mtof(74), D3 = mtof(50), A3 = mtof(57), A4 = mtof(69), F4 = mtof(65), Eb4 = mtof(63);

function kit(ctx) {
  let seed = Math.random() * 1.7;
  const pan = (dest, p) => {
    if (!p) return dest;
    const n = ctx.createStereoPanner();
    n.pan.value = p; n.connect(dest);
    return n;
  };
  const k = {
    ctx, out: ctx.destination,
    gain(g = 1, dest = k.out) { const n = ctx.createGain(); n.gain.value = g; n.connect(dest); return n; },
    filter(type, f, q = 0.7, dest = k.out) {
      const n = ctx.createBiquadFilter();
      n.type = type; n.frequency.value = f; n.Q.value = q; n.connect(dest);
      return n;
    },
    drive(amount, dest = k.out) {
      const n = ctx.createWaveShaper(), c = new Float32Array(1025);
      for (let i = 0; i < 1025; i++) c[i] = Math.tanh((i / 512 - 1) * amount) / Math.tanh(amount);
      n.curve = c; n.connect(dest);
      return n;
    },
    // oscillator with exponential pitch sweep f -> f1 over `sweep`, attack a, hold h, decay d
    tone({ type = 'sine', f, f1 = f, sweep, t = 0, a = 0.002, h = 0, d = 0.2, g = 1, to = k.out, p = 0, detune = 0 }) {
      const o = ctx.createOscillator(), v = ctx.createGain();
      o.type = type; o.detune.value = detune;
      o.frequency.setValueAtTime(f, t);
      if (f1 !== f) o.frequency.exponentialRampToValueAtTime(f1, t + (sweep ?? a + h + d));
      const end = env(v.gain, t, a, h, d, g);
      o.connect(v).connect(pan(to, p));
      o.start(t); o.stop(end);
      return o;
    },
    noise({ type = 'lowpass', f = 2000, f1 = f, sweep, q = 0.7, t = 0, a = 0.002, h = 0, d = 0.2, g = 1, to = k.out, p = 0, rate = 1 }) {
      const s = ctx.createBufferSource(), flt = ctx.createBiquadFilter(), v = ctx.createGain();
      s.buffer = noiseBuffer(ctx); s.loop = true; s.playbackRate.value = rate;
      flt.type = type; flt.Q.value = q;
      flt.frequency.setValueAtTime(f, t);
      if (f1 !== f) flt.frequency.exponentialRampToValueAtTime(f1, t + (sweep ?? a + h + d));
      const end = env(v.gain, t, a, h, d, g);
      s.connect(flt).connect(v).connect(pan(to, p));
      s.start(t, (seed = (seed + 0.377) % 1.9)); s.stop(end);
    },
    // inharmonic metal: a handful of decaying sine partials
    metal({ f, t = 0, d = 0.3, g = 1, partials = [1, 1.47, 2.09, 2.76, 3.93, 5.4], to = k.out, p = 0, a = 0.001 }) {
      partials.forEach((m, i) => k.tone({ f: f * m, t, a, d: d / (1 + i * 0.35), g: g / (1 + i * 0.6), to, p }));
    },
    // sung note: detuned glottal sources through a formant bank, with vibrato and breath
    voice({ f, f1 = f, sweep, t = 0, a = 0.05, h = 0.2, d = 0.2, g = 1, vowel = 'ah', vowel2, vib = 5.6, depth = 22, breath = 0.12,
      n = 3, spread = 14, to = k.out, p = 0, shift = 1, cut }) {
      const bank = formantBank(ctx, vowel, shift), v = ctx.createGain(), src = ctx.createGain();
      let end = env(v.gain, t, a, h, d, g);
      if (cut !== undefined) { // choked off mid-note
        v.gain.cancelScheduledValues(t + cut);
        v.gain.setValueAtTime(g * Math.min(1, (cut - 0) / a), t + cut);
        v.gain.linearRampToValueAtTime(0, t + cut + 0.012);
        end = t + cut + 0.02;
      }
      bank.out.connect(v).connect(pan(to, p));
      src.gain.value = 1 / Math.sqrt(n); src.connect(bank.input);
      if (vowel2) bank.set(vowel2, t + a * 0.5, (h + a) / 3);
      const lfo = ctx.createOscillator(), amt = ctx.createGain();
      lfo.frequency.value = vib * (0.92 + Math.random() * 0.16); amt.gain.value = depth;
      lfo.connect(amt); lfo.start(t); lfo.stop(end);
      for (let i = 0; i < n; i++) {
        const o = ctx.createOscillator();
        o.setPeriodicWave(glottal(ctx));
        o.frequency.setValueAtTime(f, t);
        if (f1 !== f) o.frequency.exponentialRampToValueAtTime(f1, t + (sweep ?? a + h + d));
        o.detune.value = (i - (n - 1) / 2) * spread + (Math.random() - 0.5) * 6;
        amt.connect(o.detune);
        o.connect(src); o.start(t + i * 0.004); o.stop(end);
      }
      if (breath) {
        const s = ctx.createBufferSource(), bg = ctx.createGain();
        s.buffer = noiseBuffer(ctx); s.loop = true; bg.gain.value = breath;
        s.connect(bg).connect(bank.input); s.start(t, Math.random()); s.stop(end);
      }
    },
    bell({ f, t = 0, d = 1.6, g = 1, p = 0, to = k.out }) {
      [[1, 1, 1], [2, 0.5, 0.7], [2.76, 0.28, 0.45], [4.07, 0.14, 0.3], [5.4, 0.08, 0.2], [0.5, 0.25, 1.1]]
        .forEach(([m, amp, dur]) => k.tone({ f: f * m, t, a: 0.004, d: d * dur, g: g * amp, p, to }));
      k.tone({ f: f * 1.003, t, a: 0.01, d, g: g * 0.5, p, to }); // slow beating: warmth
    },
  };
  return k;
}

// layered detonation: crack + distorted body + filtered tail + sub drop (+ debris, + a voice cut off)
function boom(k, { size, v }) {
  const L = size; // 0.5 small, 1 medium, 2 large
  const d = k.drive(3, k.gain(0.8));
  k.noise({ type: 'highpass', f: 2500 - L * 600, d: 0.025 + L * 0.01, g: 0.9 });
  k.tone({ type: 'square', f: 900 / (1 + L), f1: 60, d: 0.05, g: 0.35 });
  k.noise({ f: 3200 - L * 800, f1: 140, q: 1.1, d: 0.16 + L * 0.22, g: 1.1, to: d, rate: 0.9 - L * 0.2 });
  k.noise({ f: 1100 - L * 300, f1: 70, a: 0.03, h: 0.03 * L, d: 0.3 + L * 0.85, g: 0.6, p: -0.5, rate: 0.6 });
  k.noise({ f: 900 - L * 250, f1: 60, a: 0.04, h: 0.04 * L, d: 0.3 + L * 0.9, g: 0.6, p: 0.5, rate: 0.5 });
  k.tone({ f: 150 - L * 30, f1: 30, a: 0.004, h: 0.03 * L, d: 0.18 + L * 0.45, g: 0.75 + L * 0.2 });
  for (let i = 0; i < 2 + L * 4; i++) {
    k.metal({ f: 240 + Math.random() * 900, t: 0.04 + Math.random() * (0.12 + L * 0.5), d: 0.08 + Math.random() * 0.15, g: 0.07, p: Math.random() * 1.6 - 0.8 });
  }
  const notes = [D5, A4, F4 * 2, D4 * 2, Eb4 * 2, A4];
  k.voice({ f: notes[v % notes.length] / (L > 1 ? 2 : 1), f1: notes[v % notes.length] * 1.06 / (L > 1 ? 2 : 1), a: 0.012, h: 0.3, d: 0.2,
    cut: 0.13 + L * 0.09, g: 0.32, vowel: ['ah', 'ee', 'oh'][v % 3], depth: 45, vib: 8, breath: 0.3 });
}

// name: { dur, n: variants, peak, limit, gap (min seconds between), key (transpose with music), bus, jitter, duck, fn }
export const SFX = {
  uiMove: { dur: 0.08, peak: 0.14, bus: 'front', fn: (k) => { k.metal({ f: 1500, d: 0.05, partials: [1, 1.5, 2.7] }); k.noise({ type: 'highpass', f: 5000, d: 0.012, g: 0.3 }); } },
  uiSelect: { dur: 0.4, peak: 0.3, bus: 'front', fn: (k) => { k.metal({ f: 660, d: 0.16 }); k.metal({ f: 990, t: 0.06, d: 0.3 }); k.tone({ f: 130, f1: 55, d: 0.15, g: 0.8 }); k.noise({ type: 'bandpass', f: 3000, d: 0.04, g: 0.4 }); } },
  uiBack: { dur: 0.25, peak: 0.22, bus: 'front', fn: (k) => { k.metal({ f: 620, d: 0.1 }); k.metal({ f: 415, t: 0.05, d: 0.18 }); k.noise({ f: 900, d: 0.06, g: 0.3 }); } },

  pulse: { dur: 0.13, n: 8, peak: 0.36, limit: 4, gap: 0.04, jitter: 0.045, rev: 0.05, fn: (k, v) => {
    const f = 1500 + v * 45;
    const lp = k.filter('lowpass', 5200, 1);
    k.tone({ type: 'sawtooth', f, f1: 150, sweep: 0.075, a: 0.001, d: 0.085, g: 0.6, to: lp });
    k.tone({ type: 'square', f: f * 0.502, f1: 90, sweep: 0.08, a: 0.001, d: 0.07, g: 0.25, to: lp });
    k.tone({ f: 190, f1: 55, a: 0.002, d: 0.09, g: 0.8 });
    k.noise({ type: 'highpass', f: 3500, a: 0.001, d: 0.022, g: 0.5 });
  } },
  pulse2: { dur: 0.18, n: 8, peak: 0.42, limit: 4, gap: 0.04, jitter: 0.04, rev: 0.07, fn: (k, v) => {
    const d = k.drive(2.2, k.gain(0.7));
    k.tone({ type: 'sawtooth', f: 1100 + v * 30, f1: 95, sweep: 0.1, d: 0.12, g: 0.6, to: d, p: -0.25 });
    k.tone({ type: 'sawtooth', f: 1115 + v * 30, f1: 99, sweep: 0.1, d: 0.12, g: 0.6, to: d, p: 0.25 });
    k.tone({ f: 170, f1: 45, d: 0.14, g: 0.9 });
    k.noise({ type: 'bandpass', f: 2600, q: 1.5, d: 0.05, g: 0.7 });
  } },
  enemyShot: { dur: 0.3, n: 4, peak: 0.24, limit: 6, gap: 0.05, key: true, jitter: 0.005, fn: (k, v) => {
    const f = [D5, A4, F4 * 2, A4 * 2][v];
    k.voice({ f: f * 1.12, f1: f * 0.75, a: 0.008, h: 0.06, d: 0.14, vowel: 'ee', vowel2: 'oo', n: 2, depth: 0, breath: 0.2 });
    k.noise({ type: 'bandpass', f: 2400, f1: 900, q: 3, d: 0.1, g: 0.2 });
  } },
  lanceCharge: { dur: 1.5, n: 2, peak: 0.5, limit: 3, key: true, rev: 0.35, fn: (k, v) => {
    const root = v ? A3 : D4;
    k.voice({ f: root, f1: root * 2, sweep: 1.1, a: 0.9, h: 0.22, d: 0.1, vowel: 'oo', vowel2: 'ee', n: 3, depth: 30, vib: 7, g: 0.9 });
    k.voice({ f: root * 1.5, f1: root * 3, sweep: 1.1, a: 1.1, h: 0.05, d: 0.08, vowel: 'oh', vowel2: 'ee', n: 2, g: 0.35 });
    k.noise({ type: 'bandpass', f: 600, f1: 7000, q: 4, a: 1.1, h: 0.02, d: 0.08, g: 0.35 });
  } },
  lanceFire: { dur: 1.0, n: 3, peak: 0.55, limit: 3, key: true, rev: 0.3, fn: (k, v) => {
    const d = k.drive(4, k.gain(0.6));
    k.noise({ type: 'highpass', f: 1800, d: 0.05, g: 1 });
    k.tone({ type: 'sawtooth', f: 2200 + v * 100, f1: 110, sweep: 0.25, d: 0.35, g: 0.5, to: d });
    k.voice({ f: D5 * 1.01, f1: D5 * 0.94, a: 0.01, h: 0.25, d: 0.45, vowel: 'ah', depth: 50, vib: 11, g: 0.7 });
    k.noise({ type: 'bandpass', f: 3200, f1: 500, q: 1.2, h: 0.2, d: 0.4, g: 0.5 });
    k.tone({ f: 120, f1: 35, d: 0.45, g: 0.9 });
  } },
  lock: { dur: 0.16, peak: 0.22, limit: 3, gap: 0.03, bus: 'front', fn: (k) => {
    k.tone({ type: 'square', f: 1760, a: 0.001, d: 0.035, g: 0.35 });
    k.tone({ type: 'square', f: 2637, t: 0.045, a: 0.001, d: 0.07, g: 0.35 });
    k.metal({ f: 2637, t: 0.045, d: 0.08, g: 0.3 });
  } },
  seeker: { dur: 0.7, n: 4, peak: 0.32, limit: 6, gap: 0.03, jitter: 0.06, fn: (k, v) => {
    k.noise({ type: 'bandpass', f: 500 + v * 60, f1: 4200, q: 2.2, a: 0.05, d: 0.55, g: 0.9 });
    k.tone({ type: 'sawtooth', f: 90, f1: 520, sweep: 0.45, a: 0.02, d: 0.4, g: 0.22, to: k.filter('lowpass', 1800) });
    k.tone({ f: 160, f1: 50, d: 0.12, g: 0.8 });
    k.noise({ type: 'highpass', f: 4000, d: 0.03, g: 0.5 });
  } },
  hit: { dur: 0.12, n: 5, peak: 0.2, limit: 5, gap: 0.03, jitter: 0.08, fn: (k, v) => {
    k.noise({ type: 'bandpass', f: 2000 + v * 250, q: 1.4, d: 0.035, g: 1 });
    k.metal({ f: 700 + v * 90, d: 0.06, g: 0.3, partials: [1, 1.6, 2.4] });
    k.tone({ f: 260, f1: 80, d: 0.05, g: 0.5 });
  } },
  hitShield: { dur: 0.45, n: 3, peak: 0.27, limit: 4, gap: 0.04, jitter: 0.04, fn: (k, v) => {
    k.metal({ f: 830 + v * 70, d: 0.4, partials: [1, 1.006, 2.32, 3.01, 4.18] });
    k.noise({ type: 'highpass', f: 5000, d: 0.03, g: 0.6 });
  } },
  hurt: { dur: 0.6, n: 3, peak: 0.7, limit: 3, gap: 0.08, duck: [0.5, 0.35], fn: (k, v) => {
    const d = k.drive(5, k.gain(0.55));
    k.noise({ f: 2600, f1: 200, d: 0.22, g: 1, to: d });
    k.tone({ type: 'sawtooth', f: 130 + v * 12, f1: 45, d: 0.25, g: 0.7, to: d });
    k.tone({ f: 95, f1: 32, d: 0.45, g: 1 });
    k.metal({ f: 310 + v * 40, d: 0.35, g: 0.3 });
  } },
  scrape: { dur: 0.45, n: 4, peak: 0.3, limit: 2, gap: 0.12, jitter: 0.08, fn: (k, v) => {
    const d = k.drive(3, k.gain(0.7));
    for (let i = 0; i < 9; i++) k.noise({ type: 'bandpass', f: 1400 + Math.random() * 2600, q: 9, t: i * 0.032 + Math.random() * 0.01, a: 0.006, d: 0.07, g: 0.9, to: d });
    k.metal({ f: 520 + v * 60, d: 0.3, g: 0.2, a: 0.02 });
    k.noise({ f: 300, a: 0.02, h: 0.15, d: 0.2, g: 0.8 });
  } },
  explodeS: { dur: 0.9, n: 6, peak: 0.55, limit: 6, gap: 0.035, key: true, jitter: 0.012, rev: 0.25, fn: (k, v) => boom(k, { size: 0.45, v }) },
  explodeM: { dur: 1.7, n: 5, peak: 0.72, limit: 4, gap: 0.05, key: true, jitter: 0.012, rev: 0.35, duck: [0.3, 0.3], fn: (k, v) => boom(k, { size: 1.1, v }) },
  explodeL: { dur: 3.2, n: 3, peak: 0.9, limit: 3, gap: 0.08, key: true, rev: 0.45, duck: [0.55, 0.8], fn: (k, v) => {
    boom(k, { size: 2.2, v });
    k.noise({ f: 500, f1: 50, t: 0.18, a: 0.02, d: 1.5, g: 0.8, to: k.drive(3, k.gain(0.6)), rate: 0.4 });
    k.tone({ f: 80, f1: 26, t: 0.16, d: 1.4, g: 0.9 });
  } },
  bossDie: { dur: 7, peak: 0.92, limit: 1, key: true, rev: 0.7, duck: [0.75, 3.5], fn: (k) => {
    [D3, A3, D4, Eb4, F4, A4, D5, Eb4 * 2].forEach((f, i) => {
      const cut = 1.4 + ((i * 5) % 8) * 0.42;
      k.voice({ f, f1: f * (0.5 + (i % 3) * 0.08), sweep: 5, a: 0.3 + i * 0.03, h: 4, d: 0.6, cut, g: 0.3, vowel: ['ah', 'oh', 'ee'][i % 3],
        vowel2: 'oo', depth: 30 + i * 8, vib: 4 + i * 0.6, p: (i / 7) * 1.6 - 0.8, breath: 0.2 });
    });
    for (let i = 0; i < 7; i++) {
      const t = 0.1 + i * 0.52 + Math.random() * 0.15;
      k.noise({ f: 2500, f1: 120, t, d: 0.4, g: 0.55, to: k.drive(3, k.gain(0.7)), p: Math.random() - 0.5 });
      k.tone({ f: 110, f1: 32, t, d: 0.4, g: 0.7 });
    }
    k.noise({ type: 'highpass', f: 2000, t: 4, d: 0.08, g: 1 });
    k.noise({ f: 1800, f1: 50, t: 4, a: 0.01, h: 0.2, d: 1.8, g: 1.1, to: k.drive(3, k.gain(0.7)), rate: 0.45 });
    k.tone({ f: 90, f1: 24, t: 4, h: 0.3, d: 1.8, g: 1.2 });
  } },
  parry: { dur: 0.7, n: 3, peak: 0.45, limit: 3, gap: 0.04, key: true, rev: 0.3, fn: (k, v) => {
    k.metal({ f: [D5 * 2, A4 * 2, D5 * 2.25][v], d: 0.55, partials: [1, 1.5, 2.01, 3.02, 4.2] });
    k.noise({ type: 'bandpass', f: 1500, f1: 8000, q: 3, d: 0.14, g: 0.7 });
    k.tone({ f: 220, f1: 70, d: 0.12, g: 0.8 });
  } },
  roll: { dur: 0.55, n: 3, peak: 0.26, limit: 2, jitter: 0.06, fn: (k, v) => {
    const s = v % 2 ? 1 : -1;
    k.noise({ type: 'bandpass', f: 350, f1: 2400, sweep: 0.2, q: 1.6, a: 0.18, d: 0.3, g: 1, p: -0.5 * s });
    k.noise({ type: 'bandpass', f: 2200, f1: 300, q: 1.6, t: 0.12, a: 0.1, d: 0.3, g: 0.8, p: 0.6 * s });
    k.tone({ type: 'sawtooth', f: 70, f1: 140, a: 0.1, d: 0.25, g: 0.2, to: k.filter('lowpass', 600) });
  } },
  voidbreak: { dur: 3.8, peak: 0.95, limit: 1, bus: 'front', key: true, rev: 0.6, fn: (k) => {
    const T = 0.75; // inhale, then a gap of nothing, then the drop
    k.noise({ type: 'bandpass', f: 200, f1: 6000, q: 1.5, a: T - 0.07, d: 0.04, g: 0.8 });
    k.voice({ f: D3, f1: D4, sweep: T, a: T - 0.07, h: 0, d: 0.04, vowel: 'oo', vowel2: 'ah', g: 0.7, breath: 0.6 });
    k.tone({ type: 'sawtooth', f: 40, f1: 320, a: T - 0.07, d: 0.04, g: 0.25, to: k.filter('lowpass', 1500) });
    k.tone({ f: 110, f1: 24, sweep: 1.6, t: T, a: 0.008, h: 0.25, d: 1.8, g: 1.3 });
    k.noise({ type: 'highpass', f: 3000, t: T, d: 0.07, g: 0.7 });
    k.noise({ f: 900, f1: 45, t: T, d: 1.6, g: 1, to: k.drive(2.5, k.gain(0.7)), rate: 0.5 });
    [D3, A3, D4].forEach((f, i) => k.voice({ f, t: T + 0.03, a: 0.04, h: 0.4, d: 2, vowel: 'oh', vowel2: 'oo', g: 0.25, p: (i - 1) * 0.6 }));
  } },
  fluxFull: { dur: 1.3, peak: 0.34, limit: 1, bus: 'front', key: true, rev: 0.3, fn: (k) => {
    [D4, A4, D5, A4 * 2].forEach((f, i) => k.metal({ f: f * 2, t: i * 0.07, d: 0.5, g: 0.6, partials: [1, 2, 3.01], p: (i - 1.5) / 3 }));
    k.voice({ f: D4, f1: D5, sweep: 0.35, a: 0.3, h: 0.2, d: 0.5, vowel: 'oo', vowel2: 'ah', g: 0.3 });
    k.noise({ type: 'bandpass', f: 800, f1: 6000, q: 3, a: 0.3, d: 0.2, g: 0.3 });
  } },
  emberGrab: { dur: 1.1, peak: 0.45, limit: 2, key: true, rev: 0.4, fn: (k) => {
    k.voice({ f: A4, a: 0.02, h: 0.18, d: 0.08, vowel: 'ah', n: 2, g: 0.8, breath: 0.3 });
    k.voice({ f: Eb4 * 2, f1: Eb4 * 1.9, t: 0.25, a: 0.02, h: 0.3, d: 0.4, vowel: 'ee', n: 2, g: 0.7, breath: 0.3 });
    k.metal({ f: 440, d: 0.3, g: 0.3 }); k.metal({ f: 622, t: 0.25, d: 0.4, g: 0.3 });
  } },
  emberCatch: { dur: 2.4, peak: 0.5, limit: 3, gap: 0.08, key: true, rev: 0.35, fn: (k) => {
    k.bell({ f: D4 * 2, d: 2, g: 0.7 });
    k.bell({ f: A4 * 2, t: 0.09, d: 1.6, g: 0.4, p: 0.3 });
    k.bell({ f: mtof(78) , t: 0.18, d: 1.4, g: 0.25, p: -0.3 }); // major third: relief
    k.tone({ f: D3, a: 0.02, d: 0.6, g: 0.45 });
  } },
  emberLost: { dur: 4, peak: 0.5, limit: 2, key: true, rev: 0.7, duck: [0.35, 1.2], fn: (k) => {
    // one frightened voice, pulled up into the chord
    k.voice({ f: F4, f1: A4, sweep: 1.4, a: 0.25, h: 1.4, d: 1.3, vowel: 'ee', vowel2: 'ah', n: 1, depth: 55, vib: 6.5, g: 0.8, breath: 0.25 });
    [D3, A3, D4].forEach((f, i) => k.voice({ f, t: 0.9 + i * 0.12, a: 0.9, h: 0.6, d: 1.2, vowel: 'oh', g: 0.3, p: (i - 1) * 0.7 }));
    k.tone({ f: D3 / 2, t: 0.9, a: 0.8, h: 0.5, d: 1.2, g: 0.4 });
  } },
  pickup: { dur: 0.6, peak: 0.34, limit: 3, gap: 0.04, key: true, fn: (k) => {
    [D5, A4 * 2, D5 * 2].forEach((f, i) => k.metal({ f, t: i * 0.055, d: 0.3, partials: [1, 2, 3], g: 0.6 }));
    k.tone({ f: 200, f1: 90, d: 0.1, g: 0.6 });
    k.noise({ type: 'highpass', f: 6000, a: 0.08, d: 0.2, g: 0.15 });
  } },
  weaponUp: { dur: 1.2, peak: 0.5, limit: 1, key: true, rev: 0.25, fn: (k) => {
    const lp = k.filter('lowpass', 3500, 2);
    [D3, A3, D4, A4, D5].forEach((f, i) => k.tone({ type: 'sawtooth', f, t: i * 0.06, a: 0.005, h: i === 4 ? 0.2 : 0.03, d: i === 4 ? 0.5 : 0.08, g: 0.4, to: lp }));
    k.metal({ f: 280, t: 0.3, d: 0.6, g: 0.5 });
    k.tone({ f: 120, f1: 45, t: 0.3, d: 0.35, g: 0.9 });
    k.noise({ type: 'bandpass', f: 500, f1: 5000, q: 2, a: 0.3, d: 0.15, g: 0.35 });
  } },
  chainUp: { dur: 0.5, peak: 0.3, limit: 2, bus: 'front', key: true, fn: (k) => {
    k.metal({ f: A4 * 2, d: 0.2, partials: [1, 2, 3.01] });
    k.metal({ f: D5 * 2, t: 0.07, d: 0.38, partials: [1, 2, 3.01] });
    k.tone({ type: 'sawtooth', f: D4, f1: D5, d: 0.14, g: 0.15, to: k.filter('lowpass', 2500) });
  } },
  chainDrop: { dur: 0.6, peak: 0.26, limit: 1, bus: 'front', key: true, fn: (k) => {
    k.tone({ type: 'sawtooth', f: A3, f1: D3 * 0.9, d: 0.4, g: 0.6, to: k.filter('lowpass', 1100, 3) });
    k.metal({ f: Eb4, d: 0.3, g: 0.35 });
  } },
  bossWarn: { dur: 3.2, peak: 0.75, limit: 1, bus: 'front', key: true, rev: 0.45, duck: [0.6, 2.4], fn: (k) => {
    const lp = k.filter('lowpass', 1400, 2, k.drive(3, k.gain(0.5)));
    for (let i = 0; i < 3; i++) {
      const t = i * 0.8;
      k.tone({ type: 'sawtooth', f: D3, t, a: 0.03, h: 0.4, d: 0.15, g: 0.45, to: lp });
      k.tone({ type: 'sawtooth', f: Eb4 / 2, t, a: 0.03, h: 0.4, d: 0.15, g: 0.45, to: lp });
      [D4, Eb4, A4].forEach((f, j) => k.voice({ f, t: t + 0.02, a: 0.08, h: 0.3, d: 0.25, vowel: 'ah', g: 0.25, p: (j - 1) * 0.7 }));
      k.tone({ f: 100, f1: 38, t, d: 0.5, g: 0.9 });
      k.metal({ f: 190, t, d: 0.7, g: 0.3 });
    }
  } },
  gateWhoosh: { dur: 1.1, n: 3, peak: 0.34, limit: 2, gap: 0.1, jitter: 0.06, fn: (k, v) => {
    k.noise({ type: 'bandpass', f: 180, f1: 1900 + v * 200, sweep: 0.35, q: 1.3, a: 0.34, d: 0.55, g: 1, p: -0.4 });
    k.noise({ type: 'bandpass', f: 1600, f1: 160, q: 1.3, t: 0.3, a: 0.06, d: 0.6, g: 0.9, p: 0.4 });
    k.tone({ f: 70, f1: 36, t: 0.2, a: 0.14, d: 0.5, g: 0.8 });
    k.metal({ f: 160 + v * 25, t: 0.34, d: 0.4, g: 0.15 });
  } },
  lowHull: { dur: 0.7, peak: 0.34, limit: 1, gap: 0.5, bus: 'front', fn: (k) => {
    const lp = k.filter('lowpass', 2400);
    [0, 0.2].forEach((t) => {
      k.tone({ type: 'square', f: 440, t, a: 0.008, h: 0.09, d: 0.06, g: 0.4, to: lp });
      k.tone({ type: 'square', f: 466, t, a: 0.008, h: 0.09, d: 0.06, g: 0.4, to: lp });
      k.tone({ f: 110, t, d: 0.14, g: 0.6 });
    });
  } },
  lifeLost: { dur: 3, peak: 0.85, limit: 1, bus: 'front', key: true, rev: 0.45, duck: [0.7, 2], fn: (k) => {
    boom(k, { size: 1.4, v: 0 });
    k.tone({ type: 'sawtooth', f: D4, f1: D3 / 2, sweep: 1.8, t: 0.1, a: 0.05, h: 0.6, d: 1.3, g: 0.3, to: k.filter('lowpass', 900, 4) });
    [D4, F4, A4].forEach((f, i) => k.voice({ f, f1: f * 0.89, t: 0.35, a: 0.3, h: 0.7, d: 1.1, vowel: 'oh', vowel2: 'oo', g: 0.22, p: (i - 1) * 0.6 }));
  } },

  // --- drum kit for the music (leading underscore: not part of the public list) ---
  _kick: { dur: 0.45, peak: 0.8, fn: (k) => { k.tone({ f: 150, f1: 41, sweep: 0.11, a: 0.001, h: 0.04, d: 0.32, to: k.drive(1.8) }); k.noise({ f: 3500, d: 0.012, g: 0.4 }); } },
  _snare: { dur: 0.35, n: 3, peak: 0.6, fn: (k, v) => { k.noise({ type: 'bandpass', f: 1700 + v * 150, q: 0.6, d: 0.16, g: 1, to: k.drive(2.5, k.gain(0.7)) }); k.tone({ f: 230, f1: 150, d: 0.09, g: 0.7 }); k.noise({ type: 'highpass', f: 5000, d: 0.22, g: 0.3 }); } },
  _hat: { dur: 0.12, n: 4, peak: 0.3, fn: (k, v) => { k.noise({ type: 'highpass', f: 7000 + v * 500, a: 0.001, d: 0.035 + v * 0.008 }); k.noise({ type: 'bandpass', f: 10500, q: 3, d: 0.06, g: 0.6 }); } },
  _anvil: { dur: 1.1, n: 3, peak: 0.5, fn: (k, v) => { k.metal({ f: [392, 415, 370][v], d: 0.9, partials: [1, 2.41, 3.89, 5.13, 6.77, 8.9] }); k.noise({ type: 'highpass', f: 3000, d: 0.025, g: 1.2 }); k.tone({ f: 190, f1: 120, d: 0.08, g: 0.6 }); } },
  _tom: { dur: 0.7, n: 3, peak: 0.65, fn: (k, v) => { const f = [110, 87, 65][v]; k.tone({ f: f * 1.5, f1: f, sweep: 0.08, d: 0.55, to: k.drive(2) }); k.noise({ f: 900, f1: 200, d: 0.2, g: 0.5 }); } },
  _clank: { dur: 0.25, n: 4, peak: 0.3, fn: (k, v) => { k.metal({ f: 560 + v * 130, d: 0.12, partials: [1, 1.71, 2.93, 4.6] }); k.noise({ type: 'bandpass', f: 4200, q: 2, d: 0.02, g: 0.9 }); } },
};

// Loops: rendered with a tail that is cross-faded into the head. Frequencies are multiples of 1/LOOP so tones stay in phase.
const LOOP = 4, XF = 0.5;
const q = (f) => Math.round(f * LOOP) / LOOP;
function drone(k, { type = 'sawtooth', f, g, to }) {
  const o = k.ctx.createOscillator(), v = k.gain(g, to);
  if (type === 'glottal') o.setPeriodicWave(glottal(k.ctx)); else o.type = type;
  o.frequency.value = q(f); o.connect(v); o.start(0);
  return { o, v };
}
function lfo(k, rate, depth, param, type = 'sine') {
  const o = k.ctx.createOscillator(), a = k.ctx.createGain();
  o.type = type; o.frequency.value = q(rate); a.gain.value = depth; o.connect(a).connect(param); o.start(0);
}
function hiss(k, type, f, Q, g, to = k.out) {
  const s = k.ctx.createBufferSource(), flt = k.filter(type, f, Q, k.gain(g, to));
  s.buffer = noiseBuffer(k.ctx); s.loop = true; s.connect(flt); s.start(0, Math.random());
  return { flt, v: flt };
}
function choirDrone(k, notes, vowel, g, vib, depth) {
  const bank = formantBank(k.ctx, vowel), v = k.gain(g);
  bank.out.connect(v);
  notes.forEach((f, i) => {
    const d = drone(k, { type: 'glottal', f, g: 0.4, to: bank.input });
    lfo(k, vib + i * 0.25, depth, d.o.detune);
  });
  hiss(k, 'lowpass', 6000, 0.5, 0.08, bank.input);
}

export const LOOPS = {
  tractor: { peak: 0.3, key: true, fn: (k) => {
    choirDrone(k, [D4, D4 * 1.006, A4], 'oh', 0.8, 5.5, 45);
    const h = k.gain(0.12);
    drone(k, { type: 'triangle', f: 146.5, g: 1, to: h });
    lfo(k, 7, 0.1, h.gain);
  } },
  crusher: { peak: 0.45, fn: (k) => {
    const lp = k.filter('lowpass', 260, 3, k.drive(3, k.gain(0.6)));
    drone(k, { f: 36.75, g: 0.6, to: lp }); drone(k, { f: 37.5, g: 0.6, to: lp });
    hiss(k, 'lowpass', 220, 1, 1.4);
    for (let t = 0; t < LOOP + XF; t += 0.5) { k.metal({ f: 138, t: t + 0.02, d: 0.25, g: 0.35 }); k.noise({ type: 'bandpass', f: 1300, q: 2, t: t + 0.02, d: 0.05, g: 0.3 }); }
  } },
  rotor: { peak: 0.36, fn: (k) => {
    const am = k.gain(0.55);
    lfo(k, 2.5, 0.45, am.gain);
    hiss(k, 'bandpass', 420, 1.2, 1.6, am);
    drone(k, { f: 55, g: 0.12, to: k.filter('lowpass', 300, 1, am) });
    drone(k, { type: 'sine', f: 41, g: 0.3, to: am });
  } },
  lance: { peak: 0.42, key: true, fn: (k) => {
    const d = k.drive(3, k.gain(0.3)), lp = k.filter('lowpass', 3800, 1, d);
    drone(k, { f: D3, g: 0.4, to: lp }); drone(k, { f: D3 * 1.012, g: 0.4, to: lp });
    const h = hiss(k, 'bandpass', 2800, 1.4, 0.7);
    lfo(k, 13, 900, h.flt.frequency);
    choirDrone(k, [D5, D5 * 1.01], 'ah', 0.6, 9, 30);
  } },
  bossHum: { peak: 0.34, key: true, fn: (k) => {
    choirDrone(k, [D3, A3, Eb4], 'oo', 0.9, 4, 18);
    drone(k, { type: 'sine', f: D3 / 2, g: 0.45, to: k.out });
    drone(k, { f: D3 / 2 * 1.01, g: 0.25, to: k.filter('lowpass', 180, 2) });
    hiss(k, 'lowpass', 160, 1, 0.5);
  } },
};

// DC block, edge fades, peak normalise: guarantees no clipping and no clicks whatever the recipe did.
function finish(buf, peak, loop) {
  const sr = buf.sampleRate, ch = [buf.getChannelData(0), buf.getChannelData(1)];
  let max = 0;
  for (const d of ch) {
    let x1 = 0, y1 = 0;
    for (let i = 0; i < d.length; i++) { const x = d[i]; y1 = x - x1 + 0.9975 * y1; x1 = x; d[i] = y1; }
  }
  let out = buf;
  if (loop) {
    const n = Math.round(LOOP * sr), x = Math.round(XF * sr), skip = Math.round(0.05 * sr);
    out = new AudioBuffer({ numberOfChannels: 2, length: n, sampleRate: sr });
    ch.forEach((d, c) => {
      const o = out.getChannelData(c);
      // start a little in (past filter start-up), then blend the samples that follow the loop end into its start
      o.set(d.subarray(skip, skip + n));
      for (let i = 0; i < x; i++) { const w = i / x; o[i] = d[skip + i] * w + d[skip + n + i] * (1 - w); }
    });
  }
  const od = [out.getChannelData(0), out.getChannelData(1)];
  if (!loop) {
    const a = Math.round(0.001 * sr), r = Math.min(Math.round(0.03 * sr), out.length >> 2);
    for (const d of od) {
      for (let i = 0; i < a; i++) d[i] *= i / a;
      for (let i = 0; i < r; i++) d[d.length - 1 - i] *= i / r;
    }
  }
  for (const d of od) for (let i = 0; i < d.length; i++) max = Math.max(max, Math.abs(d[i]));
  if (max > 1e-6) for (const d of od) for (let i = 0; i < d.length; i++) d[i] *= peak / max;
  return out;
}

export async function renderSound(name, variant, sampleRate) {
  const loop = name in LOOPS, def = loop ? LOOPS[name] : SFX[name];
  const dur = loop ? LOOP + XF + 0.1 : def.dur;
  const ctx = new OfflineAudioContext(2, Math.ceil(dur * sampleRate), sampleRate);
  def.fn(kit(ctx), variant);
  return finish(await ctx.startRendering(), def.peak, loop);
}

export const VOWEL_NAMES = Object.keys(VOWELS);
