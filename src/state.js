/**
 * state.js — the single source of truth for the studio.
 * Everything is plain data so it can be serialised, diffed and tested.
 */

import {
  BAND_FREQS,
  BOOST_CLAMP,
  GAIN_MAX,
  GAIN_MIN,
  PREAMP_FLOOR,
  Q_GRAPHIC,
  TONE_RANGES,
  clamp,
  logFreqs,
  peakResponseDb,
  responseDb,
  roundToStep,
} from './dsp.js';

export const SPATIAL_MODES = {
  off: { label: 'Off', sub: 0, air: 0, width: 1 },
  ra: { label: '360 RA', sub: 2.5, air: 1.5, width: 1.15 },
  atmos: { label: 'Atmos', sub: 3, air: 2, width: 1.1 },
  immersive: { label: 'Immersive', sub: 2, air: 2.5, width: 1.3 },
  ambeo: { label: 'AMBEO', sub: 2.5, air: 2.5, width: 1.25 },
};

export function createState() {
  return {
    bands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    preamp: 0,
    preampAuto: true,
    levelMatch: 0,
    bass: 0,
    treble: 0,
    bassBoost: 0,
    extraShelf: 0,
    xpanse: 0,
    balance: 0,
    spatial: { mode: 'off', sub: 0, air: 0, width: 1 },
    suspense: { dread: 0, pulse: 1.2, narration: 0 },
    safety: { dolby: true, bypass: false },
    source: 'demo',
    preset: 'flat',
  };
}

export function cloneState(state) {
  return {
    ...state,
    bands: [...state.bands],
    spatial: { ...state.spatial },
    suspense: { ...state.suspense },
    safety: { ...state.safety },
  };
}

export function deepMerge(base, patch) {
  const out = cloneState(base);
  for (const [key, value] of Object.entries(patch || {})) {
    if (value && typeof value === 'object' && !Array.isArray(value) && key in out && typeof out[key] === 'object') {
      out[key] = { ...out[key], ...value };
    } else if (Array.isArray(value) && Array.isArray(out[key])) {
      out[key] = value.slice(0, out[key].length).concat(out[key].slice(value.length));
    } else if (value !== undefined) {
      out[key] = value;
    }
  }
  return out;
}

/* ---------------------------------------------------------------- presets */

export const PRESETS = [
  {
    id: 'flat',
    name: 'Flat',
    blurb: 'Everything at unity, spatial engine off.',
    patch: {
      bands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
      bass: 0, treble: 0, bassBoost: 0, extraShelf: 0, levelMatch: 0, xpanse: 0,
      spatial: { mode: 'off', sub: 0, air: 0, width: 1 },
      suspense: { dread: 0, pulse: 1.2, narration: 0 },
    },
  },
  {
    id: 'podcast',
    name: 'Podcast',
    blurb: 'Cuts rumble, lifts consonants for speech on tablet speakers.',
    patch: {
      bands: [-4, -2, 0, 1.5, 2, 2, 2.5, 2, 1, 0],
      bass: 0, treble: 0.5, bassBoost: 0, extraShelf: 0, levelMatch: 0, xpanse: 0,
      spatial: { mode: 'atmos', sub: 2, air: 1, width: 1.05 },
      suspense: { dread: 0, pulse: 1.2, narration: 3 },
    },
  },
  {
    id: 'suspense',
    name: 'Sunday Suspense',
    blurb: 'Radio-drama bed: sub weight, 3.2 kHz narration lift, slow dread tremolo.',
    patch: {
      bands: [4, 3, 1, -1.5, -1, 0, 1, 2.5, 1.5, 0.5],
      bass: 2, treble: 1, bassBoost: 1.5, extraShelf: 1, levelMatch: -1, xpanse: 0.12,
      spatial: { mode: 'atmos', sub: 2.5, air: 1.5, width: 1.1 },
      suspense: { dread: 0.45, pulse: 1.2, narration: 3 },
    },
  },
  {
    id: 'bass',
    name: 'Bass',
    blurb: 'Shelf-heavy low end for the Tab A9+ quad speakers.',
    patch: {
      bands: [6, 5, 3, 1.5, 0, 0, -0.5, 0, 0.5, 1],
      bass: 2, treble: -0.5, bassBoost: 3, extraShelf: 2, levelMatch: -2, xpanse: 0.1,
      spatial: { mode: 'atmos', sub: 3, air: 0.5, width: 1.05 },
      suspense: { dread: 0, pulse: 1.2, narration: 0 },
    },
  },
  {
    id: 'cinema',
    name: 'Cinema',
    blurb: 'Wide stage, pulled-back mids, boosted height layer.',
    patch: {
      bands: [3.5, 2.5, 1, 0, -1, -1, 1.5, 3, 2, 1],
      bass: 1.5, treble: 1.5, bassBoost: 2, extraShelf: 1, levelMatch: -2, xpanse: 0.18,
      spatial: { mode: 'ra', sub: 2.5, air: 2, width: 1.25 },
      suspense: { dread: 0, pulse: 1.2, narration: 0 },
    },
  },
  {
    id: 'night',
    name: 'Night',
    blurb: 'Quiet-hours curve: no sub, dialogue forward, level matched down.',
    patch: {
      bands: [-4, -3, -1, 0, 1, 1.5, 1.5, 0.5, -1, -2],
      bass: -3, treble: 0, bassBoost: -2, extraShelf: -1, levelMatch: -4, xpanse: 0,
      spatial: { mode: 'off', sub: 0, air: 0, width: 1 },
      suspense: { dread: 0, pulse: 1.2, narration: 2 },
    },
  },
];

export function getPreset(id) {
  return PRESETS.find((p) => p.id === id) || null;
}

export function applyPreset(state, id) {
  const preset = getPreset(id);
  if (!preset) return cloneState(state);
  const next = deepMerge(createState(), preset.patch);
  next.preset = preset.id;
  next.preampAuto = true;
  next.source = state.source;
  next.safety = { ...state.safety };
  return normalizeState(next);
}

/* -------------------------------------------------------------- filter bank */

/** Every filter in the chain, in signal order. */
export function filterSpecs(state) {
  const specs = state.bands.map((gain, i) => ({
    type: 'peaking',
    freq: BAND_FREQS[i],
    gain,
    q: Q_GRAPHIC,
    id: `band-${i}`,
  }));

  specs.push(
    { type: 'lowshelf', freq: 90, gain: state.bass, q: 0.707, id: 'bass' },
    { type: 'peaking', freq: 120, gain: state.extraShelf, q: 0.9, id: 'extra' },
    { type: 'lowshelf', freq: 60, gain: state.bassBoost, q: 0.707, id: 'bassBoost' },
    { type: 'highshelf', freq: 10000, gain: state.treble, q: 0.707, id: 'treble' },
    { type: 'lowshelf', freq: 40, gain: state.spatial.sub, q: 0.707, id: 'sub' },
    { type: 'highshelf', freq: 12500, gain: state.spatial.air, q: 0.707, id: 'air' },
    { type: 'peaking', freq: 3200, gain: state.suspense.narration, q: 1.1, id: 'narration' },
  );

  return specs.filter((s) => Number.isFinite(s.gain));
}

export function autoPreampDb(state, sampleRate = 48000) {
  const peak = peakResponseDb(filterSpecs(state), sampleRate);
  const value = clamp(-Math.max(0, peak), PREAMP_FLOOR, 0);
  return value === 0 ? 0 : value;
}

export function effectivePreamp(state) {
  return state.preampAuto ? autoPreampDb(state) : clamp(state.preamp, -15, 15);
}

/**
 * Predicted worst-case output peak in dBFS: EQ peak + preamp + level match.
 * The brickwall limiter catches anything transient; this is the static headroom.
 */
export function predictedPeakDb(state) {
  const peak = peakResponseDb(filterSpecs(state));
  return peak + effectivePreamp(state) + state.levelMatch;
}

export function analysis(state, points = 240) {
  const freqs = logFreqs(points);
  const curve = responseDb(freqs, filterSpecs(state));
  const peak = curve.reduce((m, v) => Math.max(m, v), -Infinity);
  const preamp = effectivePreamp(state);
  return {
    freqs,
    curve,
    peak,
    preamp,
    predictedPeak: peak + preamp + state.levelMatch,
  };
}

export function maxBoost(state) {
  const gains = [
    ...state.bands,
    state.bass,
    state.treble,
    state.bassBoost,
    state.extraShelf,
    state.spatial.sub,
    state.spatial.air,
    state.suspense.narration,
  ];
  return gains.reduce((m, v) => Math.max(m, v), 0);
}

/* ------------------------------------------------------------ normalisation */

function num(value, fallback = 0) {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function clampRange(value, range, fallback) {
  const v = num(value, fallback);
  return roundToStep(clamp(v, range.min, range.max), range.step);
}

export function normalizeState(input) {
  const base = createState();
  const raw = input || {};
  const state = cloneState(base);

  if (Array.isArray(raw.bands)) {
    for (let i = 0; i < 10; i += 1) {
      const range = { min: GAIN_MIN, max: GAIN_MAX, step: 0.5 };
      state.bands[i] = clampRange(raw.bands[i], range, 0);
    }
  }

  state.preamp = clampRange(raw.preamp, TONE_RANGES.preamp, 0);
  state.preampAuto = raw.preampAuto !== false;
  state.levelMatch = clampRange(raw.levelMatch, TONE_RANGES.levelMatch, 0);
  state.bass = clampRange(raw.bass, TONE_RANGES.bass, 0);
  state.treble = clampRange(raw.treble, TONE_RANGES.treble, 0);
  state.bassBoost = clampRange(raw.bassBoost, TONE_RANGES.bassBoost, 0);
  state.extraShelf = clampRange(raw.extraShelf, TONE_RANGES.extraShelf, 0);
  state.xpanse = clampRange(raw.xpanse, TONE_RANGES.xpanse, 0);
  state.balance = clampRange(raw.balance, TONE_RANGES.balance, 0);

  const spatial = raw.spatial || {};
  const mode = SPATIAL_MODES[spatial.mode] ? spatial.mode : 'off';
  state.spatial = {
    mode,
    sub: clampRange(spatial.sub, TONE_RANGES.sub, 0),
    air: clampRange(spatial.air, TONE_RANGES.air, 0),
    width: clampRange(spatial.width, TONE_RANGES.width, 1),
  };

  const suspense = raw.suspense || {};
  state.suspense = {
    dread: clampRange(suspense.dread, TONE_RANGES.dread, 0),
    pulse: clampRange(suspense.pulse, TONE_RANGES.pulse, 1.2),
    narration: clampRange(suspense.narration, TONE_RANGES.narration, 0),
  };

  const safety = raw.safety || {};
  state.safety = {
    dolby: safety.dolby !== false,
    bypass: safety.bypass === true,
  };

  state.source = typeof raw.source === 'string' ? raw.source : 'demo';
  state.preset = typeof raw.preset === 'string' ? raw.preset : 'custom';

  if (state.safety.dolby) clampBoosts(state);
  return state;
}

/** With the Dolby / speaker-protection profile on, positive gains stop at +6 dB. */
export function clampBoosts(state) {
  let clamped = false;
  const limit = (v) => {
    if (v > BOOST_CLAMP) {
      clamped = true;
      return BOOST_CLAMP;
    }
    return v;
  };
  state.bands = state.bands.map(limit);
  state.bass = limit(state.bass);
  state.treble = limit(state.treble);
  state.bassBoost = limit(state.bassBoost);
  state.extraShelf = limit(state.extraShelf);
  state.spatial.sub = limit(state.spatial.sub);
  state.spatial.air = limit(state.spatial.air);
  state.suspense.narration = limit(state.suspense.narration);
  return clamped;
}

export function setBand(state, index, db) {
  const next = cloneState(state);
  let value = roundToStep(clamp(db, GAIN_MIN, GAIN_MAX), 0.5);
  if (next.safety.dolby && value > BOOST_CLAMP) value = BOOST_CLAMP;
  next.bands[index] = value;
  return next;
}

/** Tactile feedback helper: value of the newest touch, for the readout. */
export function findBandAtFreq(freq) {
  let best = 0;
  let bestDist = Infinity;
  for (let i = 0; i < BAND_FREQS.length; i += 1) {
    const d = Math.abs(Math.log2(BAND_FREQS[i]) - Math.log2(freq));
    if (d < bestDist) {
      bestDist = d;
      best = i;
    }
  }
  return best;
}
