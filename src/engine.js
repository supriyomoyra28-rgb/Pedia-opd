/**
 * engine.js — the audio side of the studio.
 *
 *   source → upmix → preamp → 10 bands → shelves → 3.2 kHz voice peak
 *          → mid/side width → Haas expanse → dread tremolo → level match
 *          → brickwall limiter → master → speakers
 *
 * A bypass path runs alongside the chain, so the EQ button is a true A/B.
 * Nothing leaves the device: buffers are generated locally or decoded from a
 * file the listener picked.
 */

import { BAND_FREQS, Q_GRAPHIC, clamp } from './dsp.js';
import { deviceSpecs, effectivePreamp, filterSpecs } from './state.js';

const dbToGain = (db) => Math.pow(10, db / 20);
const RAMP = 0.02;

function makeNoiseBuffer(ctx, seconds, channels = 1, seed = Math.random() * 1e9) {
  const length = Math.max(1, Math.floor(ctx.sampleRate * seconds));
  const buffer = ctx.createBuffer(channels, length, ctx.sampleRate);
  let s = seed;
  const rand = () => {
    // xorshift32 keeps the generated bed identical from one render to the next
    s ^= s << 13; s >>>= 0;
    s ^= s >> 17;
    s ^= s << 5; s >>>= 0;
    return (s / 4294967296) * 2 - 1;
  };
  for (let ch = 0; ch < channels; ch += 1) {
    const data = buffer.getChannelData(ch);
    for (let i = 0; i < length; i += 1) data[i] = rand();
  }
  return buffer;
}

function makePinkNoise(ctx, seconds = 8) {
  const length = Math.floor(ctx.sampleRate * seconds);
  const buffer = ctx.createBuffer(2, length, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch += 1) {
    const data = buffer.getChannelData(ch);
    let b0 = 0; let b1 = 0; let b2 = 0; let b3 = 0; let b4 = 0; let b5 = 0; let b6 = 0;
    for (let i = 0; i < length; i += 1) {
      const white = Math.random() * 2 - 1;
      b0 = 0.99886 * b0 + white * 0.0555179;
      b1 = 0.99332 * b1 + white * 0.0750759;
      b2 = 0.969 * b2 + white * 0.153852;
      b3 = 0.8665 * b3 + white * 0.3104856;
      b4 = 0.55 * b4 + white * 0.5329522;
      b5 = -0.7616 * b5 - white * 0.016898;
      const pink = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.11;
      b6 = white * 0.115926;
      data[i] = pink * 0.9;
    }
  }
  return buffer;
}

function makeSweep(ctx, seconds = 14) {
  const length = Math.floor(ctx.sampleRate * seconds);
  const buffer = ctx.createBuffer(2, length, ctx.sampleRate);
  const f0 = 20;
  const f1 = 20000;
  const fade = Math.floor(ctx.sampleRate * 0.15);
  const k = Math.log(f1 / f0);
  for (let ch = 0; ch < 2; ch += 1) {
    const data = buffer.getChannelData(ch);
    for (let i = 0; i < length; i += 1) {
      const t = i / ctx.sampleRate;
      const phase = (2 * Math.PI * f0 * seconds * (Math.exp((k * t) / seconds) - 1)) / k;
      let env = 1;
      if (i < fade) env = i / fade;
      else if (i > length - fade) env = (length - i) / fade;
      data[i] = Math.sin(phase) * 0.28 * env;
    }
  }
  return buffer;
}

/**
 * A 24-second, seamlessly loopable suspense bed: rain, a low drone, a
 * heartbeat and three stingers. Generated with the same Web Audio primitives
 * the rest of the app uses, so it needs no network and no samples.
 */
async function renderDemoBed(ctx, seconds = 24) {
  const Offline = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  const sr = ctx.sampleRate || 48000;
  const off = new Offline(2, Math.round(sr * seconds), sr);

  const master = off.createGain();
  master.gain.value = 0.82;
  master.connect(off.destination);

  const comp = off.createDynamicsCompressor();
  comp.threshold.value = -14;
  comp.ratio.value = 3;
  comp.attack.value = 0.01;
  comp.release.value = 0.3;
  comp.connect(master);

  // Diffuse room: one feedback delay pair keeps the stingers from sounding dry.
  const roomIn = off.createGain();
  roomIn.gain.value = 0.45;
  const delayA = off.createDelay(1);
  delayA.delayTime.value = 0.23;
  const delayB = off.createDelay(1);
  delayB.delayTime.value = 0.37;
  const feedback = off.createGain();
  feedback.gain.value = 0.36;
  const roomTone = off.createBiquadFilter();
  roomTone.type = 'lowpass';
  roomTone.frequency.value = 2400;
  const roomOut = off.createGain();
  roomOut.gain.value = 0.5;
  roomIn.connect(delayA);
  delayA.connect(delayB);
  delayB.connect(roomTone);
  roomTone.connect(feedback);
  feedback.connect(delayA);
  roomTone.connect(roomOut);
  roomOut.connect(comp);

  // --- rain ---------------------------------------------------------------
  const rainBuffer = makeNoiseBuffer(off, 6, 1, 1234567);
  for (const [pan, gain, freq] of [[-0.55, 0.075, 1500], [0.5, 0.06, 900]]) {
    const src = off.createBufferSource();
    src.buffer = rainBuffer;
    src.loop = true;
    const bp = off.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = freq;
    bp.Q.value = 0.55;
    const hp = off.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 280;
    const g = off.createGain();
    g.gain.value = gain;
    const swell = off.createOscillator();
    swell.frequency.value = 0.045 + Math.random() * 0.03;
    const swellGain = off.createGain();
    swellGain.gain.value = gain * 0.35;
    swell.connect(swellGain);
    swellGain.connect(g.gain);
    swell.start();
    const panner = off.createStereoPanner();
    panner.pan.value = pan;
    src.connect(bp);
    bp.connect(hp);
    hp.connect(g);
    g.connect(panner);
    panner.connect(comp);
    src.connect(roomIn);
    src.start(0);
    src.stop(seconds);
  }

  // --- drone --------------------------------------------------------------
  const droneBus = off.createGain();
  droneBus.gain.value = 0.9;
  const droneLp = off.createBiquadFilter();
  droneLp.type = 'lowpass';
  droneLp.frequency.value = 320;
  droneLp.Q.value = 0.7;
  droneBus.connect(droneLp);
  droneLp.connect(comp);

  for (const [freq, gain, type] of [[55, 0.075, 'sine'], [82.5, 0.035, 'sine'], [110, 0.014, 'triangle']]) {
    const osc = off.createOscillator();
    osc.type = type;
    osc.frequency.value = freq;
    const g = off.createGain();
    g.gain.value = gain;
    osc.connect(g);
    g.connect(droneBus);
    osc.start(0);
    osc.stop(seconds);
  }

  const drift = off.createOscillator();
  drift.frequency.value = 0.06;
  const driftGain = off.createGain();
  driftGain.gain.value = 0.28;
  drift.connect(driftGain);
  driftGain.connect(droneBus.gain);
  drift.start();
  drift.stop(seconds);

  // --- heartbeat ----------------------------------------------------------
  const beat = (time, freq, level) => {
    if (time >= seconds - 0.4) return;
    const osc = off.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, time);
    osc.frequency.exponentialRampToValueAtTime(freq * 0.62, time + 0.16);
    const g = off.createGain();
    g.gain.setValueAtTime(0.0001, time);
    g.gain.exponentialRampToValueAtTime(level, time + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, time + 0.22);
    const lp = off.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 140;
    osc.connect(g);
    g.connect(lp);
    lp.connect(comp);
    lp.connect(roomIn);
    osc.start(time);
    osc.stop(time + 0.28);
  };

  for (let t = 0.6; t < seconds; t += 1.15) {
    beat(t, 48, 0.11);
    beat(t + 0.29, 42, 0.06);
  }

  // --- stingers -----------------------------------------------------------
  const stinger = (time, pan) => {
    const dur = 1.8;
    const src = off.createBufferSource();
    src.buffer = makeNoiseBuffer(off, 1.6, 1, Math.floor(time * 9973) + 7);
    const bp = off.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 2.4;
    bp.frequency.setValueAtTime(420, time);
    bp.frequency.exponentialRampToValueAtTime(2800, time + 0.18);
    bp.frequency.exponentialRampToValueAtTime(600, time + 1.4);
    const g = off.createGain();
    g.gain.setValueAtTime(0.0001, time);
    g.gain.exponentialRampToValueAtTime(0.16, time + 0.03);
    g.gain.exponentialRampToValueAtTime(0.0001, time + dur);
    const panner = off.createStereoPanner();
    panner.pan.value = pan;
    src.connect(bp);
    bp.connect(g);
    g.connect(panner);
    panner.connect(comp);
    panner.connect(roomIn);
    src.start(time);
    src.stop(time + dur);

    const boom = off.createOscillator();
    boom.type = 'sine';
    boom.frequency.setValueAtTime(82, time);
    boom.frequency.exponentialRampToValueAtTime(31, time + 1.5);
    const bg = off.createGain();
    bg.gain.setValueAtTime(0.0001, time);
    bg.gain.exponentialRampToValueAtTime(0.16, time + 0.05);
    bg.gain.exponentialRampToValueAtTime(0.0001, time + 1.7);
    boom.connect(bg);
    bg.connect(comp);
    bg.connect(roomIn);
    boom.start(time);
    boom.stop(time + 1.8);
  };

  stinger(5.2, -0.35);
  stinger(13.4, 0.4);
  stinger(20.6, -0.1);

  return off.startRendering();
}

export class StudioEngine {
  constructor() {
    this.ctx = null;
    this.state = null;
    this.playing = false;
    this.sourceKind = 'demo';
    this.sourceNode = null;
    this.sourceGain = null;
    this.cache = new Map();
    this.levels = { l: 0, r: 0 };
    this.onEngineChange = null;
  }

  get ready() {
    return this.ctx !== null;
  }

  get sampleRate() {
    return this.ctx ? this.ctx.sampleRate : 48000;
  }

  emit(status, detail) {
    if (typeof this.onEngineChange === 'function') this.onEngineChange(status, detail);
  }

  setState(state) {
    this.state = state;
    if (this.ctx) this.applyState(state);
  }

  async init() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') await this.ctx.resume();
      return;
    }
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) throw new Error('This browser does not support the Web Audio API.');
    this.ctx = new Ctx({ latencyHint: 'interactive' });
    this.build();
    if (this.ctx.state === 'suspended') await this.ctx.resume();
    if (this.state) this.applyState(this.state, true);
    this.emit('ready', `${(this.ctx.sampleRate / 1000).toFixed(1)} kHz · ${this.ctx.baseLatency ? `${(this.ctx.baseLatency * 1000).toFixed(0)} ms` : 'live'}`);
  }

  build() {
    const ctx = this.ctx;
    const gain = (v = 1) => {
      const n = ctx.createGain();
      n.gain.value = v;
      return n;
    };

    this.input = gain(1);
    this.upmix = ctx.createChannelMerger(2);
    this.upmix.connect(this.input);

    this.preamp = gain(1);

    this.bandNodes = BAND_FREQS.map((freq) => {
      const node = ctx.createBiquadFilter();
      node.type = 'peaking';
      node.frequency.value = freq;
      node.Q.value = Q_GRAPHIC;
      node.gain.value = 0;
      return node;
    });

    const shelf = (type, freq, q) => {
      const node = ctx.createBiquadFilter();
      node.type = type;
      node.frequency.value = freq;
      node.Q.value = q;
      node.gain.value = 0;
      return node;
    };

    this.bass = shelf('lowshelf', 90, 0.707);
    this.extra = shelf('peaking', 120, 0.9);
    this.bassBoost = shelf('lowshelf', 60, 0.707);
    this.treble = shelf('highshelf', 10000, 0.707);
    this.sub = shelf('lowshelf', 40, 0.707);
    this.air = shelf('highshelf', 12500, 0.707);
    this.narration = shelf('peaking', 3200, 1.1);
    this.deviceNodes = Array.from({ length: 6 }, () => {
      const node = ctx.createBiquadFilter();
      node.type = 'peaking';
      node.frequency.value = 1000;
      node.Q.value = 0.7;
      node.gain.value = 0;
      return node;
    });

    // wet / dry
    this.dry = gain(0);
    this.wet = gain(1);

    // mid/side width stage
    this.widthSplit = ctx.createChannelSplitter(2);
    this.widthMerge = ctx.createChannelMerger(2);
    this.midBus = gain(1);
    this.sideBus = gain(1);
    const midL = gain(0.5);
    const midR = gain(0.5);
    const sideL = gain(0.5);
    const sideR = gain(-0.5);
    this.widthSplit.connect(midL, 0);
    this.widthSplit.connect(midR, 1);
    this.widthSplit.connect(sideL, 0);
    this.widthSplit.connect(sideR, 1);
    midL.connect(this.midBus);
    midR.connect(this.midBus);
    sideL.connect(this.sideBus);
    sideR.connect(this.sideBus);

    this.sideGain = gain(1);
    const sideToL = gain(1);
    const sideToR = gain(-1);
    this.sideBus.connect(this.sideGain);
    this.sideGain.connect(sideToL);
    this.sideGain.connect(sideToR);
    this.midBus.connect(this.widthMerge, 0, 0);
    this.midBus.connect(this.widthMerge, 0, 1);
    sideToL.connect(this.widthMerge, 0, 0);
    sideToR.connect(this.widthMerge, 0, 1);

    // Haas expanse stage
    this.xSplit = ctx.createChannelSplitter(2);
    this.xMerge = ctx.createChannelMerger(2);
    this.xDirectL = gain(1);
    this.xDirectR = gain(1);
    this.xDelayL = ctx.createDelay(0.05);
    this.xDelayR = ctx.createDelay(0.05);
    this.xDelayL.delayTime.value = 0.0042;
    this.xDelayR.delayTime.value = 0.0037;
    this.xCrossL = gain(0); // feeds the left output from the right channel
    this.xCrossR = gain(0);
    this.xSplit.connect(this.xDirectL, 0);
    this.xSplit.connect(this.xDirectR, 1);
    this.xSplit.connect(this.xDelayR, 1);
    this.xSplit.connect(this.xDelayL, 0);
    this.xDirectL.connect(this.xMerge, 0, 0);
    this.xDirectR.connect(this.xMerge, 0, 1);
    this.xDelayR.connect(this.xCrossR);
    this.xCrossR.connect(this.xMerge, 0, 0);
    this.xDelayL.connect(this.xCrossL);
    this.xCrossL.connect(this.xMerge, 0, 1);

    // dread tremolo
    this.tremolo = gain(1);
    this.tremoloLfo = ctx.createOscillator();
    this.tremoloLfo.type = 'sine';
    this.tremoloLfo.frequency.value = 1.2;
    this.tremoloDepth = gain(0);
    this.tremoloLfo.connect(this.tremoloDepth);
    this.tremoloDepth.connect(this.tremolo.gain);
    this.tremoloLfo.start();

    this.levelMatch = gain(1);
    this.balance = ctx.createStereoPanner();
    this.balance.pan.value = 0;

    // brickwall-ish limiter
    this.limiter = ctx.createDynamicsCompressor();
    this.limiter.threshold.value = -1.5;
    this.limiter.knee.value = 0;
    this.limiter.ratio.value = 20;
    this.limiter.attack.value = 0.003;
    this.limiter.release.value = 0.25;

    this.master = gain(0.9);

    // analysis taps
    this.meterSplit = ctx.createChannelSplitter(2);
    this.meterL = ctx.createAnalyser();
    this.meterR = ctx.createAnalyser();
    for (const analyser of [this.meterL, this.meterR]) {
      analyser.fftSize = 2048;
      analyser.smoothingTimeConstant = 0.75;
    }
    this.master.connect(this.meterSplit);
    this.meterSplit.connect(this.meterL, 0);
    this.meterSplit.connect(this.meterR, 1);

    this.master.connect(ctx.destination);

    this.spectrum = this.meterL;

    // chain wiring
    this.input.connect(this.preamp);
    this.input.connect(this.dry);

    const chain = [
      this.preamp, ...this.bandNodes,
      this.bass, this.extra, this.bassBoost, this.treble, this.sub, this.air, this.narration,
      ...this.deviceNodes,
      this.wet,
    ];
    for (let i = 0; i < chain.length - 1; i += 1) chain[i].connect(chain[i + 1]);

    let node = this.wet;
    node.connect(this.widthSplit);
    node = this.widthMerge;
    node.connect(this.xSplit);
    node = this.xMerge;
    node.connect(this.tremolo);
    this.tremolo.connect(this.levelMatch);
    this.levelMatch.connect(this.balance);
    this.balance.connect(this.limiter);
    this.dry.connect(this.limiter);
    this.limiter.connect(this.master);

    this.sources = [];
    this.spectrumData = new Float32Array(this.spectrum.frequencyBinCount);
  }

  async applyState(state, instant = false) {
    this.state = state;
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const ramp = instant ? 0.001 : RAMP;
    const set = (param, value) => {
      if (!param) return;
      if (instant) {
        param.cancelScheduledValues(t);
        param.setValueAtTime(value, t);
      } else {
        param.setTargetAtTime(value, t, ramp);
      }
    };

    set(this.preamp.gain, dbToGain(effectivePreamp(state)));
    filterSpecs(state).forEach((spec) => {
      if (spec.id && spec.id.startsWith('band-')) {
        const node = this.bandNodes[Number(spec.id.slice(5))];
        if (node) set(node.gain, spec.gain);
        return;
      }
      const map = {
        bass: this.bass,
        extra: this.extra,
        bassBoost: this.bassBoost,
        treble: this.treble,
        sub: this.sub,
        air: this.air,
        narration: this.narration,
      };
      const node = map[spec.id];
      if (node) set(node.gain, spec.gain);
    });

    const device = deviceSpecs(state);
    this.deviceNodes.forEach((node, index) => {
      const spec = device[index];
      if (!spec) {
        set(node.gain, 0);
        return;
      }
      if (node.type !== spec.type) node.type = spec.type;
      set(node.frequency, spec.freq);
      set(node.Q, spec.q ?? 0.707);
      set(node.gain, spec.gain);
    });

    set(this.sideGain.gain, clamp(state.spatial.width, 0, 2));
    const cross = clamp(state.xpanse, 0, 1) * 0.45;
    set(this.xCrossL.gain, -cross);
    set(this.xCrossR.gain, -cross);

    const depth = clamp(state.suspense.dread, 0, 1);
    set(this.tremoloLfo.frequency, clamp(state.suspense.pulse, 0.3, 8));
    set(this.tremoloDepth.gain, depth / 2);
    set(this.tremolo.gain, 1 - depth / 2);

    set(this.levelMatch.gain, dbToGain(state.levelMatch));
    set(this.balance.pan, clamp(state.balance ?? 0, -1, 1));

    const bypass = state.safety.bypass;
    set(this.wet.gain, bypass ? 0 : 1);
    set(this.dry.gain, bypass ? 1 : 0);
  }

  async getBuffer(kind, payload) {
    if (this.cache.has(kind)) return this.cache.get(kind);
    let buffer;
    if (kind === 'demo') {
      this.emit('loading', 'Rendering the suspense bed…');
      buffer = await renderDemoBed(this.ctx);
    } else if (kind === 'pink') {
      this.emit('loading', 'Building pink noise…');
      buffer = makePinkNoise(this.ctx);
    } else if (kind === 'sweep') {
      this.emit('loading', 'Building the sweep…');
      buffer = makeSweep(this.ctx);
    } else if (kind === 'file') {
      if (!payload) throw new Error('No file loaded yet.');
      this.emit('loading', 'Decoding audio…');
      buffer = await this.ctx.decodeAudioData(payload);
    } else {
      throw new Error(`Unknown source: ${kind}`);
    }
    this.cache.set(kind, buffer);
    return buffer;
  }

  async play(kind, payload) {
    await this.init();
    const buffer = await this.getBuffer(kind, payload);
    this.stopSource();

    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;
    const g = this.ctx.createGain();
    g.gain.value = 0;
    // A mono file would otherwise lose its right channel inside the splitter,
    // so every source enters through the same two-channel upmix.
    src.connect(g);
    g.connect(this.upmix);
    src.start();

    const now = this.ctx.currentTime;
    g.gain.setValueAtTime(0.0001, now);
    g.gain.exponentialRampToValueAtTime(1, now + 0.08);

    this.sourceNode = src;
    this.sourceGain = g;
    this.sourceKind = kind;
    this.playing = true;
    this.emit('ready', this.describeSource(kind, buffer));
  }

  describeSource(kind, buffer) {
    if (kind === 'file') {
      return `File · ${buffer.duration.toFixed(1)} s · ${buffer.numberOfChannels === 1 ? 'mono' : 'stereo'}`;
    }
    const names = { demo: 'Suspense bed', pink: 'Pink noise', sweep: 'Sine sweep' };
    return `${names[kind] || kind} · ${buffer.duration.toFixed(0)} s loop`;
  }

  stopSource() {
    if (!this.sourceNode) return;
    const src = this.sourceNode;
    const g = this.sourceGain;
    const now = this.ctx.currentTime;
    try {
      g.gain.cancelScheduledValues(now);
      g.gain.setTargetAtTime(0.0001, now, 0.03);
      src.stop(now + 0.14);
    } catch {
      /* already stopped */
    }
    this.sourceNode = null;
    this.sourceGain = null;
    this.playing = false;
  }

  pause() {
    this.stopSource();
    this.emit('ready', 'Paused');
  }

  async toggle(kind, payload) {
    if (this.playing) {
      this.pause();
      return false;
    }
    await this.play(kind, payload);
    return true;
  }

  async loadFile(fileOrBuffer) {
    const data = fileOrBuffer instanceof ArrayBuffer ? fileOrBuffer : await fileOrBuffer.arrayBuffer();
    const decoded = await this.ctx.decodeAudioData(data.slice(0));
    this.cache.set('file', decoded);
    return decoded;
  }

  readLevels() {
    if (!this.ctx) return this.levels;
    const read = (analyser) => {
      const buf = new Float32Array(analyser.fftSize);
      analyser.getFloatTimeDomainData(buf);
      let sum = 0;
      for (let i = 0; i < buf.length; i += 1) sum += buf[i] * buf[i];
      const rms = Math.sqrt(sum / buf.length);
      const db = 20 * Math.log10(Math.max(rms, 1e-6));
      return clamp((db + 60) / 60, 0, 1);
    };
    this.levels = { l: read(this.meterL), r: read(this.meterR) };
    return this.levels;
  }

  /** Highest instantaneous sample across both channels — drives the clip LED. */
  readPeak() {
    if (!this.ctx) return 0;
    if (!this.peakBuffer) this.peakBuffer = new Float32Array(this.meterL.fftSize);
    let peak = 0;
    for (const analyser of [this.meterL, this.meterR]) {
      analyser.getFloatTimeDomainData(this.peakBuffer);
      for (let i = 0; i < this.peakBuffer.length; i += 1) {
        const value = Math.abs(this.peakBuffer[i]);
        if (value > peak) peak = value;
      }
    }
    return peak;
  }

  /** Mic analyser for the auto-tune routine; never connected to the output. */
  createMicAnalyser(stream) {
    const source = this.ctx.createMediaStreamSource(stream);
    const analyser = this.ctx.createAnalyser();
    analyser.fftSize = 8192;
    analyser.smoothingTimeConstant = 0.35;
    analyser.minDecibels = -110;
    analyser.maxDecibels = -10;
    source.connect(analyser);
    return analyser;
  }

  readSpectrum() {
    if (!this.ctx) return null;
    this.spectrum.getFloatFrequencyData(this.spectrumData);
    return this.spectrumData;
  }
}
