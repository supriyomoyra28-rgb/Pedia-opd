import test from 'node:test';
import assert from 'node:assert/strict';

import {
  BAND_FREQS,
  biquadCoeffs,
  biquadMagnitude,
  peakResponseDb,
  responseDb,
  fmtDb,
  fmtFreq,
  logFreqs,
} from '../src/dsp.js';
import {
  applyPreset,
  autoPreampDb,
  clampBoosts,
  createState,
  filterSpecs,
  normalizeState,
  predictedPeakDb,
  setBand,
} from '../src/state.js';
import {
  buildGraphicEqPreset,
  buildPowerampPreset,
  buildSessionJson,
  parsePreset,
  presetFilename,
} from '../src/preset.js';

const sr = 48000;

function dbAt(type, freq, gain, q, at) {
  const coeffs = biquadCoeffs(type, freq, gain, q, sr);
  return 20 * Math.log10(biquadMagnitude(coeffs, (2 * Math.PI * at) / sr));
}

test('peaking filter hits its target gain at the centre frequency', () => {
  for (const gain of [-12, -6, 3, 9]) {
    const db = dbAt('peaking', 1000, gain, 1.41, 1000);
    assert.ok(Math.abs(db - gain) < 0.05, `gain ${gain} gave ${db}`);
  }
});

test('peaking filter is flat far from the centre', () => {
  assert.ok(Math.abs(dbAt('peaking', 1000, 12, 1.41, 30)) < 0.2);
  assert.ok(Math.abs(dbAt('peaking', 1000, 12, 1.41, 16000)) < 0.6);
});

test('low shelf reaches its shelf gain in the deep bass and fades out up top', () => {
  const low = dbAt('lowshelf', 90, 6, 0.707, 20);
  const high = dbAt('lowshelf', 90, 6, 0.707, 10000);
  assert.ok(low > 5.5 && low <= 6.05, `low ${low}`);
  assert.ok(Math.abs(high) < 0.1, `high ${high}`);
});

test('high shelf mirrors the behaviour at the top', () => {
  const high = dbAt('highshelf', 10000, 6, 0.707, 20000);
  const low = dbAt('highshelf', 10000, 6, 0.707, 100);
  assert.ok(high > 5 && high <= 6.05, `high ${high}`);
  assert.ok(Math.abs(low) < 0.1, `low ${low}`);
});

test('a flat studio state measures flat with no preamp needed', () => {
  const state = createState();
  assert.ok(Math.abs(peakResponseDb(filterSpecs(state))) < 0.01);
  assert.equal(autoPreampDb(state), 0);
  assert.ok(Math.abs(predictedPeakDb(state)) < 0.01);
});

test('boosts above +6 dB are clamped when the Dolby profile is on', () => {
  const state = createState();
  state.bands[3] = 14;
  assert.equal(clampBoosts(state), true);
  assert.equal(state.bands[3], 6);

  const next = setBand(state, 0, 12);
  assert.equal(next.bands[0], 6);

  state.safety.dolby = false;
  const loud = setBand(state, 0, 12);
  assert.equal(loud.bands[0], 12);
});

test('the auto preamp cancels the worst-case boost so nothing clips', () => {
  for (const preset of ['suspense', 'bass', 'cinema', 'podcast', 'night']) {
    const state = applyPreset(createState(), preset);
    const peak = peakResponseDb(filterSpecs(state));
    assert.ok(peak >= -0.001, `${preset} peak should be >= 0, got ${peak}`);
    assert.ok(Math.abs(autoPreampDb(state) + peak) < 0.02, `${preset} preamp mismatch`);
    assert.ok(predictedPeakDb(state) <= 0.02, `${preset} predicts ${predictedPeakDb(state)} dBFS`);
  }
});

test('the Sunday Suspense preset is what it says on the tin', () => {
  const state = applyPreset(createState(), 'suspense');
  assert.equal(state.suspense.narration > 0, true);
  assert.ok(state.suspense.dread > 0 && state.suspense.dread < 1);
  assert.ok(state.spatial.sub > 0 && state.spatial.air > 0);
  assert.equal(state.preset, 'suspense');
});

test('normalisation rejects junk and keeps values in range', () => {
  const state = normalizeState({
    bands: [99, -99, 'x', 2.4, 3.1],
    preamp: -400,
    spatial: { mode: 'nope', sub: 100, width: 9 },
    suspense: { pulse: 0 },
    safety: { dolby: true },
  });
  assert.equal(state.bands[0], 6);
  assert.equal(state.bands[1], -15);
  assert.equal(state.bands[2], 0);
  assert.equal(state.bands[4], 3);
  assert.equal(state.bands[9], 0);
  assert.equal(state.preamp, -15);
  assert.equal(state.spatial.mode, 'off');
  assert.equal(state.spatial.sub, 6);
  assert.equal(state.spatial.width, 2);
  assert.equal(state.suspense.pulse, 0.3);
});

test('Poweramp export round-trips the ten bands', () => {
  const state = normalizeState({
    bands: [4, 3, 1, -1.5, -1, 0, 1, 2.5, 1.5, 0.5],
    preamp: -6,
    preampAuto: false,
    bass: 2,
    treble: 1,
    spatial: { mode: 'atmos', sub: 2.5, air: 1.5, width: 1.1 },
    suspense: { dread: 0.45, pulse: 1.2, narration: 3 },
  });

  const text = buildPowerampPreset(state, new Date('2026-12-17T00:00:00Z'));
  assert.match(text, /^Preamp: -6\.0 dB$/m);
  assert.match(text, /^Filter 1: ON PK Fc 31 Hz Gain 4\.0 dB Q 1\.41$/m);
  assert.equal((text.match(/^Filter /gm) || []).length, 15);

  const { state: parsed } = parsePreset(text);
  state.bands.forEach((gain, i) => {
    assert.ok(Math.abs(parsed.bands[i] - gain) < 0.01, `band ${i}: ${parsed.bands[i]} vs ${gain}`);
  });
  assert.equal(parsed.preampAuto, false);
  assert.ok(Math.abs(parsed.preamp + 6) < 0.01);
  assert.ok(Math.abs(parsed.suspense.narration - 3) < 0.01);
  assert.ok(Math.abs(parsed.spatial.air - 1.5) < 0.01);
});

test('export bakes the automatic preamp so an imported preset cannot clip', () => {
  const state = applyPreset(createState(), 'suspense');
  assert.equal(state.preampAuto, true);
  const text = buildPowerampPreset(state, new Date('2026-12-17T00:00:00Z'));
  const preamp = Number(/^Preamp: (-?[\d.]+) dB$/m.exec(text)[1]);
  assert.ok(preamp < -8, `expected a protective preamp, got ${preamp}`);
  const graphic = buildGraphicEqPreset(state, new Date('2026-12-17T00:00:00Z'));
  assert.match(graphic, new RegExp(`^Preamp: ${preamp.toFixed(1)} dB$`, 'm'));
});

test('the GraphicEQ export samples the whole chain and imports back', () => {
  const state = applyPreset(createState(), 'suspense');
  const text = buildGraphicEqPreset(state, new Date('2026-12-17T00:00:00Z'));
  const line = text.split('\n').find((l) => l.startsWith('GraphicEQ:'));
  assert.ok(line, 'graphic line present');
  assert.ok(line.split(';').length > 25);

  const { state: parsed } = parsePreset(text);
  // The chart is sampled three points per octave and then folded onto ten
  // bands, so compare against the sampled chain rather than the raw sliders.
  const expected = responseDb(BAND_FREQS, filterSpecs(state)).map((v) => Math.min(v, 6));
  expected.forEach((want, i) => {
    assert.ok(
      Math.abs(parsed.bands[i] - want) < 1.1,
      `band ${i}: imported ${parsed.bands[i]} vs sampled ${want.toFixed(2)}`,
    );
  });
});

test('session JSON round-trips exactly', () => {
  const state = applyPreset(createState(), 'cinema');
  const json = buildSessionJson(state, new Date('2026-12-17T00:00:00Z'));
  const { state: parsed } = parsePreset(json);
  assert.deepEqual(parsed.bands, state.bands);
  assert.equal(parsed.spatial.mode, 'cinema' && state.spatial.mode);
  assert.equal(parsed.suspense.dread, state.suspense.dread);
});

test('bad imports fail loudly instead of silently', () => {
  assert.throws(() => parsePreset(''), /empty/);
  assert.throws(() => parsePreset('hello world'), /No Poweramp/);
});

test('formatting helpers are tidy', () => {
  assert.equal(fmtDb(2.25), '+2.3 dB');
  assert.equal(fmtDb(-2.25), '−2.3 dB');
  assert.equal(fmtDb(0), '0.0 dB');
  assert.equal(fmtFreq(31), '31');
  assert.equal(fmtFreq(1000), '1k');
  assert.equal(fmtFreq(12500), '12.5k');
  assert.equal(logFreqs(3)[0], 20);
  assert.ok(Math.abs(responseDb([1000], filterSpecs(createState()))[0]) < 1e-9);
  assert.equal(presetFilename('poweramp', new Date('2026-12-17T00:00:00Z')), 'tab-a9-eq-studio-2026-12-17-poweramp.txt');
});
