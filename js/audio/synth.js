// Shared synthesis primitives. Work on AudioContext and OfflineAudioContext alike.

// vowel: [formant Hz, linear gain, bandwidth Hz] x5 (upper formants lifted so they survive a game mix)
export const VOWELS = {
  ah: [[800, 1, 90], [1150, 0.6, 100], [2900, 0.14, 130], [3900, 0.1, 150], [4950, 0.03, 180]],
  oh: [[450, 1, 75], [800, 0.45, 90], [2830, 0.1, 120], [3800, 0.06, 140], [4950, 0.02, 160]],
  oo: [[325, 1, 60], [700, 0.28, 80], [2700, 0.05, 120], [3800, 0.03, 140], [4950, 0.01, 160]],
  ee: [[350, 1, 60], [2000, 0.35, 110], [2800, 0.24, 130], [3600, 0.08, 150], [4950, 0.02, 180]],
};

export const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);
// Coefficients and vibrato updated once per 128-sample block: inaudible here, several times cheaper.
export function kRate(...params) { for (const p of params) p.automationRate = 'k-rate'; }

export const num = (v, def = 0, lo = -1e9, hi = 1e9) => (Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : def);

const cache = new WeakMap();
function per(ctx) {
  let c = cache.get(ctx);
  if (!c) cache.set(ctx, (c = {}));
  return c;
}

export function noiseBuffer(ctx) {
  const c = per(ctx);
  if (!c.noise) {
    c.noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = c.noise.getChannelData(0);
    let s = 0x2f6e2b1; // seeded, so renders are repeatable
    for (let i = 0; i < d.length; i++) { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; d[i] = (s >>> 0) / 2147483648 - 1; }
  }
  return c.noise;
}

// Glottal-ish source: harmonics rolling off about 9 dB per octave.
export function glottal(ctx) {
  const c = per(ctx);
  if (!c.glottal) {
    const n = 48, re = new Float32Array(n), im = new Float32Array(n);
    for (let i = 1; i < n; i++) im[i] = Math.pow(i, -1.45);
    c.glottal = ctx.createPeriodicWave(re, im);
  }
  return c.glottal;
}

// Parallel bandpass formants. Feed .input, take .out; set(vowel, time, glide) morphs.
export function formantBank(ctx, vowel = 'ah', shift = 1) {
  const input = ctx.createGain(), out = ctx.createGain();
  out.gain.value = 3;
  const bands = VOWELS[vowel].map(([f, g, bw]) => {
    const bp = ctx.createBiquadFilter(), amp = ctx.createGain();
    kRate(bp.frequency, bp.Q, bp.detune); bp.type = 'bandpass'; bp.frequency.value = f * shift; bp.Q.value = (f * shift) / (bw * 1.3); amp.gain.value = g;
    input.connect(bp).connect(amp).connect(out);
    return { bp, amp };
  });
  // a little unfiltered body so low notes do not vanish between formants
  const body = ctx.createBiquadFilter(), bodyAmp = ctx.createGain();
  kRate(body.frequency, body.Q, body.detune); body.type = 'lowpass'; body.frequency.value = 600 * shift; bodyAmp.gain.value = 0.06;
  input.connect(body).connect(bodyAmp).connect(out);
  return {
    input, out,
    set(v, t, glide = 0.2) {
      VOWELS[v].forEach(([f, g, bw], i) => {
        const b = bands[i];
        b.bp.frequency.setTargetAtTime(f * shift, t, glide);
        b.bp.Q.setTargetAtTime((f * shift) / (bw * 1.3), t, glide);
        b.amp.gain.setTargetAtTime(g, t, glide);
      });
    },
  };
}

// linear attack, optional hold, exponential-ish release to true zero
export function env(param, t, a, hold, r, peak) {
  param.setValueAtTime(0, t);
  param.linearRampToValueAtTime(peak, t + a);
  param.setValueAtTime(peak, t + a + hold);
  param.setTargetAtTime(0, t + a + hold, r / 4);
  param.setValueAtTime(0, t + a + hold + r * 1.5);
  return t + a + hold + r * 1.5;
}
