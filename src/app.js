/**
 * app.js — wires the state, the engine, the chart and every control together.
 */

import {
  BAND_FREQS,
  TONE_RANGES,
  fmtDb,
  fmtValue,
  clamp,
} from './dsp.js';
import {
  PRESETS,
  SPATIAL_MODES,
  analysis as analyseState,
  applyPreset,
  clampBoosts,
  cloneState,
  createState,
  getPreset,
  maxBoost,
  normalizeState,
  setBand,
} from './state.js';
import { StudioEngine } from './engine.js';
import { ResponseGraph } from './curve.js';
import { createBandSlider, createChip, createKnob, setupSegmented } from './widgets.js';
import {
  buildGraphicEqPreset,
  buildPowerampPreset,
  buildSessionJson,
  parsePreset,
  presetFilename,
} from './preset.js';

const STORAGE_KEY = 'tab-a9-eq-studio.v1';

const $ = (id) => document.getElementById(id);

/* ------------------------------------------------------------------ state */

function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return createState();
    const parsed = normalizeState(JSON.parse(raw));
    // A local file cannot survive a reload, so fall back to the generated bed.
    if (parsed.source === 'file') parsed.source = 'demo';
    return parsed;
  } catch {
    return createState();
  }
}

let state = loadState();
let currentAnalysis = analyseState(state);
const engine = new StudioEngine();
let playing = false;
let pendingFile = null;
let pendingFileName = '';
let saveTimer = 0;
let playingSource = null;

/* --------------------------------------------------------------- elements */

const els = {
  bandRow: $('bandRow'),
  knobGrid: $('knobGrid'),
  spatialKnobs: $('spatialKnobs'),
  suspenseKnobs: $('suspenseKnobs'),
  safetyKnobs: $('safetyKnobs'),
  readBoost: $('readBoost'),
  readPeak: $('readPeak'),
  readPreamp: $('readPreamp'),
  clampFlag: $('clampFlag'),
  headroomValue: $('headroomValue'),
  headroomFill: $('headroomFill'),
  headroomMarker: $('headroomMarker'),
  safetyCopy: $('safetyCopy'),
  dolby: $('dolbyToggle'),
  playBtn: $('playBtn'),
  playLabel: $('playLabel'),
  bypassBtn: $('bypassBtn'),
  sourceSelect: $('sourceSelect'),
  fileInput: $('fileInput'),
  exportBtn: $('exportBtn'),
  exportMenu: $('exportMenu'),
  importBtn: $('importBtn'),
  importInput: $('importInput'),
  presetChips: $('presetChips'),
  engineState: $('engineState'),
  engineStateText: $('engineStateText'),
  meterL: $('meterL'),
  meterR: $('meterR'),
  toast: $('toast'),
  dropzone: $('dropzone'),
  flatten: $('flattenBtn'),
  invert: $('invertBtn'),
  resetTone: $('resetToneBtn'),
  loadSuspense: $('loadSuspenseBtn'),
  audition: $('auditionBtn'),
  spatialModes: $('spatialModes'),
  canvas: $('responseCanvas'),
  badge: $('graphBadge'),
};

/* --------------------------------------------------------------- controls */

const bandSliders = BAND_FREQS.map((freq, index) =>
  createBandSlider({
    parent: els.bandRow,
    index,
    freq,
    value: state.bands[index],
    onChange: (db) => {
      edit((next) => {
        next.bands[index] = db;
      });
    },
  }),
);

const knobSpecs = [
  {
    key: 'preamp', label: 'Preamp', sub: 'Auto safety', accent: 'amber',
    range: TONE_RANGES.preamp, bipolar: true, format: (v) => fmtDb(v),
    read: () => (state.preampAuto ? currentAnalysis.preamp : state.preamp),
    onInteract: () => { if (!state.preampAuto) return; edit((next) => { next.preampAuto = false; }); },
  },
  {
    key: 'levelMatch', label: 'Level match', sub: 'Loudness', accent: 'amber',
    range: TONE_RANGES.levelMatch, bipolar: true, format: (v) => fmtDb(v),
    read: () => state.levelMatch,
  },
  {
    key: 'bass', label: 'Bass 90 Hz', sub: 'Low shelf', accent: 'amber',
    range: TONE_RANGES.bass, bipolar: true, format: (v) => fmtDb(v),
    read: () => state.bass,
  },
  {
    key: 'treble', label: 'Treble 10k', sub: 'High shelf', accent: 'amber',
    range: TONE_RANGES.treble, bipolar: true, format: (v) => fmtDb(v),
    read: () => state.treble,
  },
  {
    key: 'bassBoost', label: 'Bass boost', sub: '60 Hz shelf', accent: 'amber',
    range: TONE_RANGES.bassBoost, bipolar: true, format: (v) => fmtDb(v),
    read: () => state.bassBoost,
  },
  {
    key: 'extraShelf', label: 'Extra 120 Hz', sub: 'Shelf', accent: 'amber',
    range: TONE_RANGES.extraShelf, bipolar: true, format: (v) => fmtDb(v),
    read: () => state.extraShelf,
  },
  {
    key: 'xpanse', label: 'Xpanse', sub: 'Stereo width', accent: 'amber',
    range: TONE_RANGES.xpanse, bipolar: false, format: (v) => fmtValue(v, { digits: 2 }),
    read: () => state.xpanse,
  },
  {
    key: 'balance', label: 'Balance', sub: 'Left / right', accent: 'amber',
    range: TONE_RANGES.balance, bipolar: true,
    format: (v) => (Math.abs(v) < 0.05 ? 'Center' : `${v < 0 ? 'L' : 'R'} ${Math.abs(v).toFixed(2)}`),
    read: () => state.balance,
  },
];

const toneKnobs = {};
for (const spec of knobSpecs) {
  toneKnobs[spec.key] = createKnob({
    parent: els.knobGrid,
    label: spec.label,
    sub: spec.sub,
    min: spec.range.min,
    max: spec.range.max,
    step: spec.range.step,
    value: spec.read(),
    bipolar: spec.bipolar,
    accent: spec.accent,
    format: spec.format,
    onChange: (value) => {
      edit((next) => {
        next[spec.key] = value;
        if (spec.key === 'preamp') next.preampAuto = false;
      });
    },
    onInteract: spec.onInteract,
    resetValue: spec.bipolar ? 0 : 0,
  });
}

const spatialSpecs = [
  {
    key: 'sub', label: 'Sub 40 Hz', sub: 'LFE / height weight',
    range: TONE_RANGES.sub, bipolar: true, format: (v) => fmtDb(v),
  },
  {
    key: 'air', label: 'Air 12.5k', sub: 'Height layer',
    range: TONE_RANGES.air, bipolar: true, format: (v) => fmtDb(v),
  },
  {
    key: 'width', label: 'Width', sub: 'Mid/side stage',
    range: TONE_RANGES.width, bipolar: false, format: (v) => fmtValue(v, { digits: 2 }),
  },
];
const spatialKnobs = {};
for (const spec of spatialSpecs) {
  spatialKnobs[spec.key] = createKnob({
    parent: els.spatialKnobs,
    label: spec.label,
    sub: spec.sub,
    min: spec.range.min,
    max: spec.range.max,
    step: spec.range.step,
    value: state.spatial[spec.key],
    bipolar: spec.bipolar,
    accent: 'mint',
    format: spec.format,
    onChange: (value) => {
      edit((next) => {
        next.spatial[spec.key] = value;
        next.spatial.mode = SPATIAL_MODES[next.spatial.mode] ? next.spatial.mode : 'off';
      });
    },
    resetValue: spec.key === 'width' ? 1 : 0,
  });
}

const suspenseSpecs = [
  {
    key: 'dread', label: 'Dread', sub: 'Tremolo depth',
    range: TONE_RANGES.dread, bipolar: false, format: (v) => fmtValue(v, { digits: 2 }),
  },
  {
    key: 'pulse', label: 'Pulse rate', sub: 'Heartbeat',
    range: TONE_RANGES.pulse, bipolar: false, format: (v) => `${v.toFixed(2)} Hz`,
  },
  {
    key: 'narration', label: 'Narration', sub: '3.2 kHz voice peak',
    range: TONE_RANGES.narration, bipolar: true, format: (v) => fmtDb(v),
  },
];
const suspenseKnobs = {};
for (const spec of suspenseSpecs) {
  suspenseKnobs[spec.key] = createKnob({
    parent: els.suspenseKnobs,
    label: spec.label,
    sub: spec.sub,
    min: spec.range.min,
    max: spec.range.max,
    step: spec.range.step,
    value: state.suspense[spec.key],
    bipolar: spec.bipolar,
    accent: spec.key === 'narration' ? 'amber' : 'rose',
    format: spec.format,
    onChange: (value) => {
      edit((next) => { next.suspense[spec.key] = value; });
    },
    resetValue: spec.key === 'pulse' ? 1.2 : 0,
  });
}

// Small read-only stats for the safety card.
function buildSafetyStats() {
  const rows = [
    ['Boost limit', `+${'6.0'} dB`],
    ['Limiter', '\u22121.5 dBFS'],
    ['Auto preamp', 'on'],
  ];
  els.safetyKnobs.textContent = '';
  for (const [label, value] of rows) {
    const row = document.createElement('div');
    row.className = 'stat-row';
    const k = document.createElement('span');
    k.textContent = label;
    const v = document.createElement('b');
    v.textContent = value;
    row.append(k, v);
    els.safetyKnobs.append(row);
    if (label === 'Auto preamp') row.dataset.autoPreamp = 'true';
  }
}
buildSafetyStats();

const spatialSwitch = setupSegmented(els.spatialModes, (mode) => {
  const config = SPATIAL_MODES[mode];
  if (!config) return;
  edit((next) => {
    next.spatial = { mode, sub: config.sub, air: config.air, width: config.width };
  });
});

const presetChips = PRESETS.map((preset) =>
  createChip({
    parent: els.presetChips,
    label: preset.name,
    onClick: () => selectPreset(preset.id),
  }),
);

/* ------------------------------------------------------------------ chart */

const graph = new ResponseGraph(els.canvas, els.badge, {
  onBand: (index, db) => {
    edit((next) => {
      next.bands[index] = db;
      if (next.safety.dolby && db > 6) next.bands[index] = 6;
    }, { fromGraph: true });
  },
  onCommit: () => {
    saveNow();
  },
  currentBand: (index) => state.bands[index],
  analysis: () => analyseState(state),
});

/* ------------------------------------------------------------- state flow */

function saveNow() {
  window.clearTimeout(saveTimer);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    /* storage may be disabled; the studio still works */
  }
}

function scheduleSave() {
  window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(saveNow, 400);
}

function commit(next) {
  state = next;
  if (state.safety.dolby) clampBoosts(state);
  render();
  scheduleSave();
  engine.setState(state);
}

function edit(mutator, { fromGraph = false } = {}) {
  const next = cloneState(state);
  mutator(next);
  next.preset = 'custom';
  commit(next);
  if (!fromGraph) {
    // nothing extra; graph repaint happens inside render()
  }
}

function selectPreset(id) {
  const preset = getPreset(id);
  if (!preset) return;
  const next = applyPreset(state, id);
  state = next;
  render();
  saveNow();
  engine.setState(state);
  toast(`${preset.name} · ${preset.blurb}`);
}

/* ----------------------------------------------------------------- render */

function render() {
  currentAnalysis = analyseState(state);

  bandSliders.forEach((slider, i) => slider.setValue(state.bands[i]));

  toneKnobs.preamp.setLocked(state.preampAuto);
  toneKnobs.preamp.setValue(state.preampAuto ? currentAnalysis.preamp : state.preamp);
  toneKnobs.levelMatch.setValue(state.levelMatch);
  toneKnobs.bass.setValue(state.bass);
  toneKnobs.treble.setValue(state.treble);
  toneKnobs.bassBoost.setValue(state.bassBoost);
  toneKnobs.extraShelf.setValue(state.extraShelf);
  toneKnobs.xpanse.setValue(state.xpanse);
  toneKnobs.balance.setValue(state.balance ?? 0);

  spatialKnobs.sub.setValue(state.spatial.sub);
  spatialKnobs.air.setValue(state.spatial.air);
  spatialKnobs.width.setValue(state.spatial.width);
  spatialSwitch.setActive(state.spatial.mode);

  suspenseKnobs.dread.setValue(state.suspense.dread);
  suspenseKnobs.pulse.setValue(state.suspense.pulse);
  suspenseKnobs.narration.setValue(state.suspense.narration);

  els.readBoost.textContent = fmtDb(maxBoost(state));
  els.readPeak.textContent = fmtDb(currentAnalysis.peak);
  els.readPreamp.textContent = fmtDb(currentAnalysis.preamp);
  els.readPreamp.classList.toggle('is-hot', currentAnalysis.preamp < -0.05);

  const peak = currentAnalysis.predictedPeak;
  const span = 24; // −18 … +6 dBFS
  const position = clamp((peak + 18) / span, 0, 1);
  els.headroomFill.style.width = `${Math.max(position * 100, 0.6)}%`;
  els.headroomMarker.style.left = `${position * 100}%`;
  els.headroomValue.textContent = `${fmtDb(peak)}FS`;
  els.headroomValue.style.color = peak > 0.05 ? '#ff7a8a' : '';

  els.clampFlag.hidden = !(state.safety.dolby && maxBoost(state) >= 6 - 0.01);
  els.dolby.checked = state.safety.dolby;
  els.bypassBtn.setAttribute('aria-pressed', String(state.safety.bypass));
  els.bypassBtn.title = state.safety.bypass ? 'Chain bypassed — click to re-engage (B)' : 'Bypass the whole chain (B)';

  els.safetyCopy.textContent = state.safety.dolby
    ? 'Boosts are clamped to +6 dB and the preamp is lowered so the Atmos shelf and this curve never add up past 0 dBFS.'
    : 'Speaker protection is off: bands can reach ±15 dB and the preamp is manual. The limiter still catches transients, but watch the headroom meter.';

  const autoRow = els.safetyKnobs.querySelector('[data-auto-preamp] b');
  if (autoRow) autoRow.textContent = state.preampAuto ? `${fmtDb(currentAnalysis.preamp)}` : 'manual';

  presetChips.forEach((chip, i) => chip.setActive(PRESETS[i].id === state.preset));
  els.sourceSelect.value = state.source === 'file' ? 'file' : state.source;

  graph.setModel({ state, analysis: currentAnalysis, sampleRate: engine.sampleRate });
}

/* ----------------------------------------------------------------- engine */

function setEngineState(status, text) {
  els.engineState.dataset.state = status;
  if (text) els.engineStateText.textContent = text;
}

engine.onEngineChange = (status, detail) => {
  setEngineState(status, detail);
};

function formatEngineState(text) {
  setEngineState('ready', text);
}

function updatePlayButton() {
  els.playBtn.setAttribute('aria-pressed', String(playing));
  els.playLabel.textContent = playing ? 'Pause' : 'Play';
}

async function togglePlay() {
  if (playing) {
    engine.pause();
    playing = false;
    playingSource = null;
    updatePlayButton();
    els.meterL.style.width = '0%';
    els.meterR.style.width = '0%';
    graph.setSpectrum(null);
    graph.render();
    return;
  }

  try {
    const payload = state.source === 'file' ? pendingFile : undefined;
    if (state.source === 'file' && !payload) {
      els.fileInput.click();
      return;
    }
    playing = true;
    playingSource = state.source;
    updatePlayButton();
    await engine.play(state.source, payload);
    playing = true;
    updatePlayButton();
  } catch (error) {
    playing = false;
    playingSource = null;
    updatePlayButton();
    setEngineState('error', 'Engine error');
    toast(error.message || 'Could not start audio.');
    console.error(error);
  }
}

els.playBtn.addEventListener('click', togglePlay);

els.sourceSelect.addEventListener('change', async () => {
  const value = els.sourceSelect.value;
  if (value === 'file') {
    if (!pendingFile) {
      els.fileInput.click();
      els.sourceSelect.value = state.source === 'file' ? 'file' : state.source;
      return;
    }
    state.source = 'file';
    scheduleSave();
    if (playing) {
      playing = true;
      await engine.play('file', pendingFile).catch((error) => {
        toast(error.message);
        playing = false;
        updatePlayButton();
      });
      playingSource = 'file';
    }
    return;
  }

  state.source = value;
  scheduleSave();
  if (playing) {
    try {
      await engine.play(value);
      playingSource = value;
    } catch (error) {
      toast(error.message);
      playing = false;
      updatePlayButton();
    }
  }
});

async function handleFile(file) {
  if (!file) return;
  setEngineState('loading', 'Decoding…');
  try {
    await engine.init();
    const data = await file.arrayBuffer();
    const buffer = await engine.loadFile(data);
    pendingFile = data;
    pendingFileName = file.name;
    state.source = 'file';
    els.sourceSelect.value = 'file';
    scheduleSave();
    await engine.play('file', pendingFile);
    playing = true;
    playingSource = 'file';
    updatePlayButton();
    formatEngineState(`${file.name.length > 26 ? `${file.name.slice(0, 24)}…` : file.name} · ${buffer.duration.toFixed(0)} s`);
    toast(`Loaded ${file.name} — ${buffer.duration.toFixed(1)} s, ${buffer.numberOfChannels === 1 ? 'mono' : 'stereo'}.`);
  } catch (error) {
    setEngineState('error', 'Could not decode');
    toast(error.message || 'That file could not be decoded.');
    console.error(error);
  }
}

els.fileInput.addEventListener('change', () => {
  const file = els.fileInput.files && els.fileInput.files[0];
  if (file) handleFile(file);
  els.fileInput.value = '';
});

/* --------------------------------------------------------------- controls */

els.flatten.addEventListener('click', () => {
  edit((next) => { next.bands = next.bands.map(() => 0); });
  toast('Graphic EQ flattened.');
});

els.invert.addEventListener('click', () => {
  edit((next) => {
    next.bands = next.bands.map((b) => Math.round(-b * 2) / 2);
  });
  toast(state.safety.dolby ? 'Curve inverted — boosts are held at +6 dB.' : 'Curve inverted.');
});

els.resetTone.addEventListener('click', () => {
  edit((next) => {
    next.preamp = 0;
    next.preampAuto = true;
    next.levelMatch = 0;
    next.bass = 0;
    next.treble = 0;
    next.bassBoost = 0;
    next.extraShelf = 0;
    next.xpanse = 0;
    next.balance = 0;
  });
  toast('Tone knobs reset to unity.');
});

els.bypassBtn.addEventListener('click', () => {
  const next = cloneState(state);
  next.safety.bypass = !next.safety.bypass;
  commit(next);
  toast(next.safety.bypass ? 'Chain bypassed — you are hearing the raw source.' : 'Equalizer engaged.');
});

els.dolby.addEventListener('change', () => {
  const next = cloneState(state);
  next.safety.dolby = els.dolby.checked;
  const wasAbove = Math.max(...next.bands, next.bass, next.treble, next.bassBoost, next.extraShelf) > 6;
  commit(next);
  if (next.safety.dolby && wasAbove) {
    toast('Dolby profile on: boosts above +6 dB were pulled back and the preamp re-balanced.');
  } else {
    toast(next.safety.dolby ? 'Dolby profile on: +6 dB boost ceiling, automatic preamp.' : 'Dolby profile off: full ±15 dB range, manual preamp.');
  }
});

els.loadSuspense.addEventListener('click', () => {
  selectPreset('suspense');
});

els.audition.addEventListener('click', async () => {
  if (playing && playingSource === 'demo') {
    engine.pause();
    playing = false;
    playingSource = null;
    updatePlayButton();
    return;
  }
  state.source = 'demo';
  els.sourceSelect.value = 'demo';
  scheduleSave();
  try {
    playing = true;
    playingSource = 'demo';
    updatePlayButton();
    await engine.play('demo');
    playing = true;
    updatePlayButton();
  } catch (error) {
    toast(error.message);
    playing = false;
    updatePlayButton();
  }
});

/* ------------------------------------------------------------------ meter */

let lastFrame = 0;
let smoothL = 0;
let smoothR = 0;

function frame(time) {
  if (time - lastFrame > 32) {
    lastFrame = time;
    if (playing && engine.ready) {
      const levels = engine.readLevels();
      smoothL = Math.max(levels.l, smoothL * 0.82);
      smoothR = Math.max(levels.r, smoothR * 0.82);
      els.meterL.style.width = `${(smoothL * 100).toFixed(1)}%`;
      els.meterR.style.width = `${(smoothR * 100).toFixed(1)}%`;
      const spectrum = engine.readSpectrum();
      if (spectrum) {
        graph.setSpectrum(spectrum);
        graph.render();
      }
    } else {
      smoothL *= 0.85;
      smoothR *= 0.85;
      els.meterL.style.width = `${(smoothL * 100).toFixed(1)}%`;
      els.meterR.style.width = `${(smoothR * 100).toFixed(1)}%`;
      if (graph.spectrum) {
        graph.setSpectrum(null);
        graph.render();
      }
    }
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

/* ------------------------------------------------------------- export/import */

function download(filename, text, type = 'text/plain;charset=utf-8') {
  const blob = new Blob([text], { type });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 2000);
}

function closeMenu() {
  els.exportMenu.hidden = true;
  els.exportBtn.setAttribute('aria-expanded', 'false');
}

els.exportBtn.addEventListener('click', (event) => {
  event.stopPropagation();
  const open = els.exportMenu.hidden;
  els.exportMenu.hidden = !open;
  els.exportBtn.setAttribute('aria-expanded', String(open));
});

document.addEventListener('click', (event) => {
  if (!els.exportMenu.hidden && !els.exportMenu.contains(event.target)) closeMenu();
});

els.exportMenu.addEventListener('click', (event) => {
  const button = event.target.closest('button[data-export]');
  if (!button) return;
  const kind = button.dataset.export;
  try {
    if (kind === 'poweramp') {
      download(presetFilename('poweramp'), buildPowerampPreset(state));
      toast('Poweramp preset exported — bands, shelves and the narration peak.');
    } else if (kind === 'graphic') {
      download(presetFilename('graphic'), buildGraphicEqPreset(state));
      toast('GraphicEQ line exported — the whole chain sampled at third-octave points.');
    } else {
      download(presetFilename('json'), buildSessionJson(state), 'application/json');
      toast('Session exported — re-import it here any time.');
    }
  } catch (error) {
    toast(error.message || 'Export failed.');
    console.error(error);
  }
  closeMenu();
});

els.importBtn.addEventListener('click', () => els.importInput.click());

els.importInput.addEventListener('change', async () => {
  const file = els.importInput.files && els.importInput.files[0];
  els.importInput.value = '';
  if (!file) return;
  try {
    const text = await file.text();
    const { state: imported, notes } = parsePreset(text);
    imported.source = state.source;
    imported.safety = { ...state.safety };
    state = normalizeState(imported);
    render();
    saveNow();
    engine.setState(state);
    toast(notes[0] || 'Preset imported.');
  } catch (error) {
    toast(error.message || 'That file did not look like a preset.');
  }
});

/* ------------------------------------------------------------------- toast */

let toastTimer = 0;
function toast(message) {
  els.toast.textContent = message;
  els.toast.hidden = false;
  requestAnimationFrame(() => els.toast.classList.add('is-on'));
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    els.toast.classList.remove('is-on');
    window.setTimeout(() => { els.toast.hidden = true; }, 220);
  }, 3600);
}

/* ------------------------------------------------------------------- drops */

let dragDepth = 0;
window.addEventListener('dragenter', (event) => {
  if (!Array.from(event.dataTransfer?.types || []).includes('Files')) return;
  dragDepth += 1;
  els.dropzone.hidden = false;
});
window.addEventListener('dragover', (event) => {
  if (!Array.from(event.dataTransfer?.types || []).includes('Files')) return;
  event.preventDefault();
});
window.addEventListener('dragleave', () => {
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) els.dropzone.hidden = true;
});
window.addEventListener('drop', (event) => {
  const file = event.dataTransfer?.files?.[0];
  if (!file) return;
  event.preventDefault();
  dragDepth = 0;
  els.dropzone.hidden = true;
  if (file.type.startsWith('audio/')) handleFile(file);
  else if (/\.(txt|json)$/i.test(file.name)) {
    file.text().then((text) => {
      try {
        const { state: imported } = parsePreset(text);
        imported.source = state.source;
        imported.safety = { ...state.safety };
        state = normalizeState(imported);
        engine.setState(state);
        render();
        saveNow();
        toast('Preset imported.');
      } catch (error) {
        toast(error.message);
      }
    });
  } else {
    toast('Drop an audio file or a preset .txt / .json.');
  }
});

/* --------------------------------------------------------------- shortcuts */

document.addEventListener('keydown', (event) => {
  const target = event.target;
  const typing = target instanceof HTMLElement
    && (target.tagName === 'INPUT' || target.tagName === 'SELECT' || target.tagName === 'TEXTAREA' || target.isContentEditable);

  if (event.key === 'Escape') {
    if (!els.exportMenu.hidden) {
      closeMenu();
      return;
    }
    els.dropzone.hidden = true;
  }

  if (typing || event.metaKey || event.ctrlKey || event.altKey) return;

  switch (event.key.toLowerCase()) {
    case ' ':
      event.preventDefault();
      togglePlay();
      break;
    case 'b':
      els.bypassBtn.click();
      break;
    case 'f':
      els.flatten.click();
      break;
    case 'r':
      els.resetTone.click();
      break;
    default:
      break;
  }
});

/* -------------------------------------------------------------------- boot */

window.addEventListener('resize', () => graph.resize());

engine.setState(state);
render();
updatePlayButton();
setEngineState('idle', 'Engine idle');

// A first visit gets the Sunday Suspense curve, because that is what this
// studio was built to demonstrate. Returning listeners keep their own state.
let isFirstVisit = false;
try {
  isFirstVisit = !localStorage.getItem(STORAGE_KEY);
} catch {
  isFirstVisit = false;
}
if (isFirstVisit) {
  state = applyPreset(state, 'suspense');
  engine.setState(state);
  render();
  saveNow();
  setEngineState('idle', 'Engine idle');
}

if (supportsWebAudio() === false) {
  setEngineState('error', 'No Web Audio');
  els.playBtn.disabled = true;
  els.playLabel.textContent = 'No audio';
}

function supportsWebAudio() {
  return Boolean(window.AudioContext || window.webkitAudioContext);
}

// expose a tiny hook for debugging / tests
window.__eqStudio = { get state() { return state; }, engine, graph, render };
