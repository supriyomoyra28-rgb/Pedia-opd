/**
 * preset.js — Poweramp-compatible export and a forgiving importer.
 *
 * Poweramp (and Poweramp Equalizer) import AutoEQ-style text presets:
 *
 *   Preamp: -6.0 dB
 *   Filter 1: ON PK Fc 31 Hz Gain 4.0 dB Q 1.41
 *   Filter 2: ON LSC Fc 90 Hz Gain 2.0 dB Q 0.70
 *   GraphicEQ: 20 -1.2; 25 -0.9; 31 ...
 *
 * Equalizer APO understands the same lines, so one file covers both.
 */

import { BAND_FREQS, Q_GRAPHIC, clamp, responseDb } from './dsp.js';
import {
  DEVICE_OUTPUTS,
  PLACEMENTS,
  createState,
  deviceSpecs,
  effectivePreamp,
  filterSpecs,
  normalizeState,
} from './state.js';

export const PRESET_NAME = 'Tab A9+ EQ Studio';

const fx = (v) => `${v < 0 ? '-' : ''}${Math.abs(v).toFixed(1)}`;
const stamp = (date = new Date()) => date.toISOString().replace('T', ' ').slice(0, 16) + ' UTC';

function header(kind, state, date) {
  return [
    '; ---------------------------------------------------------------',
    `; ${PRESET_NAME} — ${kind}`,
    `; ${stamp(date)}`,
    `; Graphic bands: ${state.bands.map((b) => fx(b)).join(' / ')}`,
    '; Import into Poweramp: Presets → long-press a preset → Import.',
    '; ---------------------------------------------------------------',
  ];
}

/**
 * Parametric-style preset: the ten graphic bands as PK filters plus the
 * tone shelves and the 3.2 kHz narration peak.
 */
export function buildPowerampPreset(state, date = new Date()) {
  const lines = header('Poweramp / AutoEQ parametric preset', state, date);
  // Bake the auto preamp into the file: an imported preset has no safety net.
  lines.push(`Preamp: ${fx(effectivePreamp(state))} dB`);

  let n = 1;
  state.bands.forEach((gain, i) => {
    lines.push(
      `Filter ${n}: ON PK Fc ${BAND_FREQS[i]} Hz Gain ${fx(gain)} dB Q ${Q_GRAPHIC.toFixed(2)}`,
    );
    n += 1;
  });

  const extras = [
    ['LSC', 90, state.bass, 0.7],
    ['HSC', 10000, state.treble, 0.7],
    ['PK', 120, state.extraShelf, 0.9],
    ['LSC', 60, state.bassBoost, 0.7],
    ['LSC', 40, state.spatial.sub, 0.7],
    ['HSC', 12500, state.spatial.air, 0.7],
    ['PK', 3200, state.suspense.narration, 1.1],
  ];

  for (const [type, freq, gain, q] of extras) {
    if (Math.abs(gain) < 0.05) continue;
    lines.push(`Filter ${n}: ON ${type} Fc ${freq} Hz Gain ${fx(gain)} dB Q ${q.toFixed(2)}`);
    n += 1;
  }

  const output = DEVICE_OUTPUTS[state.device?.output];
  const placement = PLACEMENTS[state.device?.placement];
  lines.push('');
  lines.push(`; Device: ${output ? output.label : 'unknown'} · ${placement ? placement.label : 'unknown'}`);
  const modelled = deviceSpecs(state);
  if (modelled.length) {
    lines.push('; Modelled device curve (also folded into the GraphicEQ export):');
    for (const spec of modelled) {
      const type = spec.type === 'peaking' ? 'PK' : spec.type === 'lowshelf' ? 'LSC' : 'HSC';
      lines.push(`;   ${type} Fc ${spec.freq} Hz Gain ${fx(spec.gain)} dB Q ${(spec.q ?? 0.707).toFixed(2)}`);
    }
  }
  lines.push('; Dread tremolo and stereo width are live-preview only:');
  lines.push(`; dread=${state.suspense.dread.toFixed(2)} pulse=${state.suspense.pulse.toFixed(2)}Hz`);
  lines.push(`; width=${state.spatial.width.toFixed(2)} xpanse=${state.xpanse.toFixed(2)}`);
  return `${lines.join('\n')}\n`;
}

/**
 * A single GraphicEQ line: the whole chain (bands + shelves + narration peak)
 * sampled at third-octave points, so a graphic-only player can reproduce it.
 */
export function buildGraphicEqLine(state, pointsPerOctave = 3) {
  const last = Math.log2(20000) + 1e-9;
  const count = Math.floor(last * pointsPerOctave) + 1;
  const freqs = Array.from({ length: count }, (_, i) => Math.pow(2, i / pointsPerOctave));
  const db = responseDb(freqs, filterSpecs(state));
  const pairs = freqs.map((f, i) => `${Math.round(f)} ${fx(db[i])}`).join('; ');
  return `GraphicEQ: ${pairs}`;
}

export function buildGraphicEqPreset(state, date = new Date()) {
  const lines = header('Poweramp / AutoEQ graphic preset', state, date);
  lines.push(`Preamp: ${fx(effectivePreamp(state))} dB`);
  lines.push(buildGraphicEqLine(state));
  return `${lines.join('\n')}\n`;
}

export function buildSessionJson(state, date = new Date()) {
  return JSON.stringify(
    {
      app: PRESET_NAME,
      format: 'eq-studio-session',
      version: 1,
      created: date.toISOString(),
      state,
    },
    null,
    2,
  );
}

/* ---------------------------------------------------------------- importer */

function parseFilters(text) {
  const filters = [];
  const re = /^Filter\s+(\d+):\s+(ON|OFF)\s+(PK|LS|HS|LSC|HSC)\s+Fc\s+([\d.]+)\s*Hz\s+Gain\s+(-?[\d.]+)\s*dB(?:\s+Q\s+([\d.]+))?/gim;
  let match;
  while ((match = re.exec(text)) !== null) {
    if (match[2].toUpperCase() === 'OFF') continue;
    filters.push({
      index: Number(match[1]),
      type: match[3].toUpperCase(),
      freq: Number(match[4]),
      gain: Number(match[5]),
      q: match[6] === undefined ? undefined : Number(match[6]),
    });
  }
  return filters;
}

function parsePreamp(text) {
  const match = /^\s*Preamp:\s*(-?[\d.]+)\s*dB/im.exec(text);
  return match ? Number(match[1]) : null;
}

function parseGraphicEq(text) {
  const match = /^\s*GraphicEQ:\s*(.+)$/im.exec(text);
  if (!match) return null;
  const points = match[1]
    .split(';')
    .map((chunk) => chunk.trim().split(/\s+/).map(Number))
    .filter((pair) => pair.length >= 2 && Number.isFinite(pair[0]) && Number.isFinite(pair[1]))
    .map(([freq, db]) => ({ freq, db }))
    .sort((a, b) => a.freq - b.freq);
  return points.length >= 2 ? points : null;
}

/** Nearest band, in log-frequency space. */
function bandIndexOf(freq) {
  let best = 0;
  let bestDistance = Infinity;
  for (let i = 0; i < BAND_FREQS.length; i += 1) {
    const d = Math.abs(Math.log2(BAND_FREQS[i]) - Math.log2(freq));
    if (d < bestDistance) {
      bestDistance = d;
      best = i;
    }
  }
  return { index: best, distance: bestDistance };
}

function valueAt(points, freq) {
  if (freq <= points[0].freq) return points[0].db;
  if (freq >= points[points.length - 1].freq) return points[points.length - 1].db;
  for (let i = 1; i < points.length; i += 1) {
    if (freq <= points[i].freq) {
      const a = points[i - 1];
      const b = points[i];
      const t = (Math.log2(freq) - Math.log2(a.freq)) / (Math.log2(b.freq) - Math.log2(a.freq));
      return a.db + (b.db - a.db) * t;
    }
  }
  return points[points.length - 1].db;
}

/**
 * Accepts a session JSON, an AutoEQ/Poweramp txt, or just a GraphicEQ line.
 * Returns { state, notes } where state is fully normalised.
 */
export function parsePreset(text) {
  const raw = String(text || '').trim();
  if (!raw) throw new Error('The file is empty.');

  if (raw.startsWith('{')) {
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new Error('That JSON could not be parsed.');
    }
    const state = normalizeState(parsed.state || parsed);
    return { state, notes: ['Imported a session file.'] };
  }

  const base = createState();
  const notes = [];
  const preamp = parsePreamp(raw);
  const filters = parseFilters(raw);
  const graphic = parseGraphicEq(raw);

  if (!filters.length && !graphic && preamp === null) {
    throw new Error('No Poweramp filters, GraphicEQ line or session found.');
  }

  const bands = base.bands.slice();

  if (graphic) {
    BAND_FREQS.forEach((freq, i) => {
      bands[i] = clamp(Math.round(valueAt(graphic, freq) * 2) / 2, -15, 15);
    });
    notes.push(`Mapped a ${graphic.length}-point GraphicEQ line onto the ten bands.`);
  }

  for (const filter of filters) {
    const type = filter.type;
    const gain = filter.gain;
    if (type === 'LSC' || type === 'LS') {
      if (filter.freq <= 70 && Math.abs(filter.freq - 60) < 8) base.bassBoost = clamp(gain, -15, 15);
      else if (filter.freq <= 50) base.spatial.sub = clamp(gain, -15, 15);
      else base.bass = clamp(gain, -15, 15);
      continue;
    }
    if (type === 'HSC' || type === 'HS') {
      if (filter.freq >= 12000) base.spatial.air = clamp(gain, -15, 15);
      else base.treble = clamp(gain, -15, 15);
      continue;
    }
    // PK: exact graphic-band frequencies win, then the named tone filters.
    const { index, distance } = bandIndexOf(filter.freq);
    if (distance <= 0.03) {
      bands[index] = clamp(gain, -15, 15);
      continue;
    }
    if (Math.abs(filter.freq - 3200) <= 300 && (filter.q ?? 1) > 1.05) {
      base.suspense.narration = clamp(gain, -15, 15);
      continue;
    }
    if (Math.abs(filter.freq - 120) <= 4) {
      base.extraShelf = clamp(gain, -15, 15);
      continue;
    }
    if (Math.abs(filter.freq - 90) <= 5) {
      base.bass = clamp(gain, -15, 15);
      continue;
    }
    if (distance <= 0.5) bands[index] = clamp(gain, -15, 15);
    else notes.push(`Ignored ${filter.freq} Hz (no matching band).`);
  }

  const state = normalizeState({
    ...base,
    bands,
    preamp: preamp === null ? 0 : clamp(preamp, -15, 15),
    preampAuto: preamp === null,
    source: base.source,
    preset: 'custom',
  });

  if (preamp !== null) notes.unshift(`Preamp ${preamp.toFixed(1)} dB imported as a manual value.`);
  if (filters.length) notes.unshift(`Read ${filters.length} parametric filters.`);

  return { state, notes };
}

export function presetFilename(kind, date = new Date()) {
  const day = date.toISOString().slice(0, 10);
  const base = `tab-a9-eq-studio-${day}`;
  if (kind === 'poweramp') return `${base}-poweramp.txt`;
  if (kind === 'graphic') return `${base}-graphiceq.txt`;
  return `${base}-session.json`;
}

