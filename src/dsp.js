/**
 * dsp.js — pure EQ math shared by the canvas, the safety limiter and the
 * Web Audio graph. No DOM, no AudioContext: this module runs in Node too,
 * which is how the maths gets tested.
 *
 * Filters follow the RBJ audio-EQ-cookbook recipes, the same ones the Web
 * Audio API specifies for BiquadFilterNode, so the drawn curve matches what
 * you actually hear.
 */

export const BAND_FREQS = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
export const BAND_LABELS = ['31', '62', '125', '250', '500', '1K', '2K', '4K', '8K', '16K'];
export const Q_GRAPHIC = 1.41;
export const GAIN_MIN = -15;
export const GAIN_MAX = 15;
export const BOOST_CLAMP = 6;
export const PREAMP_FLOOR = -18;
export const F_MIN = 20;
export const F_MAX = 20000;

export const TONE_RANGES = {
  preamp: { min: -15, max: 15, step: 0.5, unit: 'dB', bipolar: true },
  levelMatch: { min: -12, max: 6, step: 0.5, unit: 'dB', bipolar: true },
  bass: { min: -15, max: 15, step: 0.5, unit: 'dB', bipolar: true },
  treble: { min: -15, max: 15, step: 0.5, unit: 'dB', bipolar: true },
  bassBoost: { min: -15, max: 15, step: 0.5, unit: 'dB', bipolar: true },
  extraShelf: { min: -15, max: 15, step: 0.5, unit: 'dB', bipolar: true },
  xpanse: { min: 0, max: 1, step: 0.01, unit: '', bipolar: false },
  balance: { min: -1, max: 1, step: 0.05, unit: '', bipolar: true },
  sub: { min: -15, max: 15, step: 0.5, unit: 'dB', bipolar: true },
  air: { min: -15, max: 15, step: 0.5, unit: 'dB', bipolar: true },
  width: { min: 0, max: 2, step: 0.05, unit: '', bipolar: false },
  dread: { min: 0, max: 1, step: 0.01, unit: '', bipolar: false },
  pulse: { min: 0.3, max: 8, step: 0.05, unit: 'Hz', bipolar: false },
  narration: { min: -15, max: 15, step: 0.5, unit: 'dB', bipolar: true },
};

export const clamp = (v, min, max) => Math.min(max, Math.max(min, v));

export function roundToStep(value, step) {
  if (!step) return value;
  return Number((Math.round(value / step) * step).toFixed(4));
}

/* ------------------------------------------------------------------ biquads */

/**
 * @param {'peaking'|'lowshelf'|'highshelf'} type
 * @returns {{b0:number,b1:number,b2:number,a1:number,a2:number}}
 */
export function biquadCoeffs(type, freq, gainDb, q, sampleRate = 48000) {
  const f = clamp(freq, 1, sampleRate * 0.49);
  const w0 = (2 * Math.PI * f) / sampleRate;
  const cosw = Math.cos(w0);
  const sinw = Math.sin(w0);
  const A = Math.pow(10, gainDb / 40);
  const Q = Math.max(0.05, q || 0.707);

  let b0, b1, b2, a0, a1, a2;

  if (type === 'peaking') {
    const alpha = sinw / (2 * Q);
    b0 = 1 + alpha * A;
    b1 = -2 * cosw;
    b2 = 1 - alpha * A;
    a0 = 1 + alpha / A;
    a1 = -2 * cosw;
    a2 = 1 - alpha / A;
  } else if (type === 'lowshelf') {
    const alpha = (sinw / 2) * Math.SQRT2;
    const k = 2 * Math.sqrt(A) * alpha;
    b0 = A * (A + 1 - (A - 1) * cosw + k);
    b1 = 2 * A * (A - 1 - (A + 1) * cosw);
    b2 = A * (A + 1 - (A - 1) * cosw - k);
    a0 = A + 1 + (A - 1) * cosw + k;
    a1 = -2 * (A - 1 + (A + 1) * cosw);
    a2 = A + 1 + (A - 1) * cosw - k;
  } else if (type === 'highshelf') {
    const alpha = (sinw / 2) * Math.SQRT2;
    const k = 2 * Math.sqrt(A) * alpha;
    b0 = A * (A + 1 + (A - 1) * cosw + k);
    b1 = -2 * A * (A - 1 + (A + 1) * cosw);
    b2 = A * (A + 1 + (A - 1) * cosw - k);
    a0 = A + 1 - (A - 1) * cosw + k;
    a1 = 2 * (A - 1 - (A + 1) * cosw);
    a2 = A + 1 - (A - 1) * cosw - k;
  } else {
    throw new Error(`Unknown filter type: ${type}`);
  }

  return { b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: a1 / a0, a2: a2 / a0 };
}

export function biquadMagnitude(coeffs, omega) {
  const { b0, b1, b2, a1, a2 } = coeffs;
  const c1 = Math.cos(omega);
  const s1 = Math.sin(omega);
  const c2 = Math.cos(2 * omega);
  const s2 = Math.sin(2 * omega);
  const numRe = b0 + b1 * c1 + b2 * c2;
  const numIm = -(b1 * s1 + b2 * s2);
  const denRe = 1 + a1 * c1 + a2 * c2;
  const denIm = -(a1 * s1 + a2 * s2);
  const num = Math.hypot(numRe, numIm);
  const den = Math.hypot(denRe, denIm);
  if (den < 1e-12) return 1;
  return num / den;
}

/** Log-spaced analysis frequencies, inclusive of both ends. */
export function logFreqs(count = 256, fMin = F_MIN, fMax = F_MAX) {
  const out = new Array(count);
  const lo = Math.log10(fMin);
  const hi = Math.log10(fMax);
  for (let i = 0; i < count; i += 1) {
    out[i] = Math.pow(10, lo + ((hi - lo) * i) / (count - 1));
  }
  out[0] = fMin;
  out[count - 1] = fMax;
  return out;
}

/**
 * Composite magnitude response in dB for a list of filter specs.
 * Specs: { type, freq, gain, q }.
 */
export function responseDb(freqs, specs, sampleRate = 48000) {
  const coeffs = specs.map((s) => biquadCoeffs(s.type, s.freq, s.gain, s.q, sampleRate));
  const out = new Array(freqs.length);
  for (let i = 0; i < freqs.length; i += 1) {
    const omega = (2 * Math.PI * freqs[i]) / sampleRate;
    let db = 0;
    for (let j = 0; j < coeffs.length; j += 1) {
      const mag = biquadMagnitude(coeffs[j], omega);
      db += 20 * Math.log10(Math.max(mag, 1e-9));
    }
    out[i] = db;
  }
  return out;
}

export function peakResponseDb(specs, sampleRate = 48000) {
  const freqs = logFreqs(400, F_MIN, Math.min(F_MAX, sampleRate * 0.45));
  const db = responseDb(freqs, specs, sampleRate);
  let peak = -Infinity;
  for (const v of db) peak = Math.max(peak, v);
  return peak;
}

/* ---------------------------------------------------------------- formatting */

export function fmtDb(value, { signed = true, digits = 1, unit = ' dB' } = {}) {
  const v = Number.isFinite(value) ? value : 0;
  const padded = Math.abs(v).toFixed(digits);
  const sign = v > 0 ? (signed ? '+' : '') : v < 0 ? '−' : '';
  return `${sign}${padded}${unit}`;
}

export function fmtValue(value, { digits = 1, unit = '' } = {}) {
  const v = Number.isFinite(value) ? value : 0;
  const sign = v < 0 ? '−' : '';
  return `${sign}${Math.abs(v).toFixed(digits)}${unit}`;
}

export function fmtFreq(hz) {
  if (hz >= 1000) {
    const k = hz / 1000;
    return `${Number.isInteger(k) ? k : k.toFixed(1)}k`;
  }
  return String(Math.round(hz));
}
