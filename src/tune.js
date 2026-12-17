/**
 * tune.js — in-room calibration for the tablet's own speakers.
 *
 * The app plays pink noise, listens on the tablet microphone and works out how
 * far the speaker's response drifts from pink. The correction is expressed as
 * ten graphic-EQ gains, so it can be inspected and edited like any other curve.
 *
 * Pure maths lives here; the AudioContext plumbing is in app.js, which keeps
 * this module testable in Node.
 */

import { BAND_FREQS, clamp } from './dsp.js';

/** Pink noise carries equal energy per octave, so its PSD falls 3 dB/octave. */
export function pinkReferenceDb(freq) {
  return -3.0103 * Math.log2(freq / 1000);
}

/** Index range covering ±one sixth of an octave around a frequency. */
function binWindow(freq, sampleRate, bins) {
  const lo = freq * Math.pow(2, -1 / 6);
  const hi = freq * Math.pow(2, 1 / 6);
  const binHz = sampleRate / 2 / bins;
  return [
    clamp(Math.floor(lo / binHz), 1, bins - 2),
    clamp(Math.ceil(hi / binHz), 2, bins - 1),
  ];
}

/** Average the measured spectrum inside a fractional-octave window. */
export function averageAt(spectrum, freq, sampleRate) {
  const bins = spectrum.length;
  const [from, to] = binWindow(freq, sampleRate, bins);
  let sum = 0;
  let weight = 0;
  for (let i = from; i < to; i += 1) {
    const value = spectrum[i];
    if (!Number.isFinite(value)) continue;
    const w = 1;
    sum += value * w;
    weight += w;
  }
  if (!weight) return null;
  return sum / weight;
}

/** Rough measurement sanity check: too quiet or completely flat = suspicious. */
export function analyseMeasurement(spectrum, sampleRate) {
  let max = -Infinity;
  let min = Infinity;
  let count = 0;
  const bins = spectrum.length;
  const lo = Math.max(1, Math.round(80 / (sampleRate / 2 / bins)));
  const hi = Math.min(bins - 1, Math.round(12000 / (sampleRate / 2 / bins)));
  for (let i = lo; i < hi; i += 1) {
    const v = spectrum[i];
    if (!Number.isFinite(v)) continue;
    max = Math.max(max, v);
    min = Math.min(min, v);
    count += 1;
  }
  const spread = count ? max - min : 0;
  return {
    peakDb: max,
    spreadDb: spread,
    tooQuiet: max < -82,
    tooFlat: spread < 1.5,
    usable: max >= -82 && spread >= 1.5,
  };
}

/**
 * Turn an averaged pink-noise spectrum into ten band gains.
 *
 * @param {number[]} spectrum dB per FFT bin
 * @param {number} sampleRate
 * @param {object} [options]
 * @returns {{ bands:number[], raw:number[], measured:number[], target:number[] }}
 */
export function correctionFromSpectrum(spectrum, sampleRate, options = {}) {
  const { maxDb = 9, neutralLow = 180, neutralHigh = 2400 } = options;

  const target = BAND_FREQS.map((freq) => pinkReferenceDb(freq));
  const measured = BAND_FREQS.map((freq) => averageAt(spectrum, freq, sampleRate) ?? pinkReferenceDb(freq));

  // Absolute correction, then remove the broadband offset so the result only
  // shapes the tone instead of changing the listening level.
  const raw = target.map((t, i) => t - measured[i]);

  const neutral = BAND_FREQS.map((freq, i) => ({ freq, value: raw[i] }))
    .filter((entry) => entry.freq >= neutralLow && entry.freq <= neutralHigh)
    .map((entry) => entry.value);
  const offset = neutral.length
    ? neutral.reduce((a, b) => a + b, 0) / neutral.length
    : raw.reduce((a, b) => a + b, 0) / raw.length;

  const shaped = raw.map((value) => clamp(value - offset, -maxDb, maxDb));

  // The spectrum is already averaged over third-octave windows, so only a
  // light band-to-band blend is needed to stop neighbours fighting.
  const smoothed = shaped.map((value, i) => {
    const left = shaped[Math.max(0, i - 1)];
    const right = shaped[Math.min(shaped.length - 1, i + 1)];
    return (left + value * 6 + right) / 8;
  });

  // Two honest limits: a correction under 1.5 dB is indistinguishable from
  // microphone noise, and above 8 kHz the tablet's own mic response colours
  // the reading more than the speaker does, so the gain is tapered there.
  const bands = smoothed.map((value, i) => {
    const tapered = BAND_FREQS[i] >= 8000 ? value * 0.6 : value;
    const confident = Math.abs(tapered) < 1.5 ? 0 : tapered;
    return clamp(Math.round(confident * 2) / 2, -maxDb, maxDb);
  });

  return { bands, raw, measured, target };
}

/**
 * Average linear power across FFT frames, then back to dB.
 * Frames come from AnalyserNode.getFloatFrequencyData (dBFS).
 */
export function accumulateFrames(accumulator, frame) {
  for (let i = 0; i < frame.length; i += 1) {
    const power = Math.pow(10, frame[i] / 10);
    if (Number.isFinite(power)) accumulator[i] += power;
  }
}

export function finishAverage(accumulator, frameCount) {
  const n = Math.max(1, frameCount);
  const out = new Array(accumulator.length);
  for (let i = 0; i < accumulator.length; i += 1) {
    out[i] = 10 * Math.log10(Math.max(accumulator[i] / n, 1e-20));
  }
  return out;
}

/**
 * Drive a measurement for `seconds`, sampling an AnalyserNode.
 * Returns the averaged spectrum; `onProgress` gets 0..1.
 */
export function measure(analyser, { seconds = 6, onProgress, isCancelled } = {}) {
  const bins = analyser.frequencyBinCount;
  const accumulator = new Float64Array(bins);
  const frame = new Float32Array(bins);
  let frames = 0;
  const started = performance.now();

  return new Promise((resolve, reject) => {
    const step = () => {
      if (isCancelled?.()) {
        reject(new Error('Measurement cancelled.'));
        return;
      }
      analyser.getFloatFrequencyData(frame);
      accumulateFrames(accumulator, frame);
      frames += 1;

      const elapsed = (performance.now() - started) / 1000;
      onProgress?.(Math.min(1, elapsed / seconds), frames);

      if (elapsed >= seconds) {
        resolve({
          spectrum: finishAverage(accumulator, frames),
          sampleRate: analyser.context.sampleRate,
          frames,
        });
        return;
      }
      setTimeout(step, 45);
    };
    step();
  });
}
