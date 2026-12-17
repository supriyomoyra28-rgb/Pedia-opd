/**
 * curve.js — the response chart: grid, composite curve, draggable band
 * handles and a live spectrum. Pure canvas 2D, no dependencies.
 */

import { BAND_FREQS, BAND_LABELS, F_MAX, F_MIN, clamp } from './dsp.js';

const DB_VIEW = 18;
const PAD = { top: 12, right: 12, bottom: 22, left: 32 };

const color = {
  grid: 'rgba(255,255,255,0.055)',
  gridStrong: 'rgba(255,255,255,0.14)',
  label: 'rgba(154,164,184,0.72)',
  labelStrong: 'rgba(233,237,245,0.9)',
  amber: '#ffb454',
  amberSoft: 'rgba(255,180,84,0.22)',
  mint: 'rgba(92,224,193,0.9)',
  rose: 'rgba(255,122,138,0.9)',
  ink: '#0a0c10',
};

export class ResponseGraph {
  constructor(canvas, badge, handlers = {}) {
    this.canvas = canvas;
    this.badge = badge;
    this.handlers = handlers;
    this.ctx = canvas.getContext('2d');
    this.state = null;
    this.analysis = null;
    this.spectrum = null;
    this.sampleRate = 48000;
    this.width = 0;
    this.height = 0;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    this.drag = null;
    this.hover = null;
    this.pointer = { id: null };

    this.onPointerDown = this.onPointerDown.bind(this);
    this.onPointerMove = this.onPointerMove.bind(this);
    this.onPointerUp = this.onPointerUp.bind(this);
    this.onDoubleClick = this.onDoubleClick.bind(this);
    this.onPointerLeave = this.onPointerLeave.bind(this);

    canvas.addEventListener('pointerdown', this.onPointerDown);
    canvas.addEventListener('pointermove', this.onPointerMove);
    canvas.addEventListener('pointerup', this.onPointerUp);
    canvas.addEventListener('pointercancel', this.onPointerUp);
    canvas.addEventListener('pointerleave', this.onPointerLeave);
    canvas.addEventListener('dblclick', this.onDoubleClick);

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(canvas.parentElement || canvas);
    this.resize();
  }

  destroy() {
    this.resizeObserver.disconnect();
    const { canvas } = this;
    canvas.removeEventListener('pointerdown', this.onPointerDown);
    canvas.removeEventListener('pointermove', this.onPointerMove);
    canvas.removeEventListener('pointerup', this.onPointerUp);
    canvas.removeEventListener('pointercancel', this.onPointerUp);
    canvas.removeEventListener('pointerleave', this.onPointerLeave);
    canvas.removeEventListener('dblclick', this.onDoubleClick);
  }

  setModel({ state, analysis, sampleRate }) {
    this.state = state;
    this.analysis = analysis;
    if (sampleRate) this.sampleRate = sampleRate;
    if (!this.drag) this.render();
  }

  setSpectrum(data) {
    this.spectrum = data;
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    const width = Math.max(240, Math.round(rect.width));
    const height = Math.max(160, Math.round(rect.height));
    this.dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    this.canvas.width = Math.round(width * this.dpr);
    this.canvas.height = Math.round(height * this.dpr);
    this.width = width;
    this.height = height;
    this.render();
  }

  /* ---------------------------------------------------------------- maths */

  get plot() {
    return {
      x0: PAD.left,
      x1: this.width - PAD.right,
      y0: PAD.top,
      y1: this.height - PAD.bottom,
    };
  }

  xForFreq(freq) {
    const { x0, x1 } = this.plot;
    const t = (Math.log10(clamp(freq, F_MIN, F_MAX)) - Math.log10(F_MIN)) / (Math.log10(F_MAX) - Math.log10(F_MIN));
    return x0 + t * (x1 - x0);
  }

  freqForX(x) {
    const { x0, x1 } = this.plot;
    const t = clamp((x - x0) / Math.max(1, x1 - x0), 0, 1);
    return Math.pow(10, Math.log10(F_MIN) + t * (Math.log10(F_MAX) - Math.log10(F_MIN)));
  }

  yForDb(db) {
    const { y0, y1 } = this.plot;
    const t = clamp((db + DB_VIEW) / (DB_VIEW * 2), 0, 1);
    return y1 - t * (y1 - y0);
  }

  dbForY(y) {
    const { y0, y1 } = this.plot;
    const t = clamp((y1 - y) / Math.max(1, y1 - y0), 0, 1);
    return t * DB_VIEW * 2 - DB_VIEW;
  }

  handlePoint(index) {
    return {
      x: this.xForFreq(BAND_FREQS[index]),
      y: this.yForDb(this.state ? this.state.bands[index] : 0),
    };
  }

  /* --------------------------------------------------------------- render */

  render() {
    const { ctx, width, height } = this;
    if (!width || !height) return;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);

    this.drawGrid();
    if (this.spectrum) this.drawSpectrum();
    if (this.analysis) {
      this.drawCurve();
      if (this.analysis.deviceCurve) this.drawDeviceCurve();
    }
    if (this.state) this.drawHandles();
    this.drawAxisLabels();
  }

  drawGrid() {
    const { ctx } = this;
    const { x0, x1, y0, y1 } = this.plot;

    ctx.save();
    ctx.strokeStyle = color.grid;
    ctx.lineWidth = 1;
    for (const db of [-12, -6, 6, 12]) {
      const y = Math.round(this.yForDb(db)) + 0.5;
      ctx.beginPath();
      ctx.moveTo(x0, y);
      ctx.lineTo(x1, y);
      ctx.stroke();
    }

    // 0 dB is the reference, so it gets a touch more presence.
    const yZero = Math.round(this.yForDb(0)) + 0.5;
    ctx.strokeStyle = color.gridStrong;
    ctx.beginPath();
    ctx.moveTo(x0, yZero);
    ctx.lineTo(x1, yZero);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(255,255,255,0.04)';
    for (const freq of BAND_FREQS) {
      const x = Math.round(this.xForFreq(freq)) + 0.5;
      ctx.beginPath();
      ctx.moveTo(x, y0);
      ctx.lineTo(x, y1);
      ctx.stroke();
    }
    ctx.restore();
  }

  drawAxisLabels() {
    const { ctx } = this;
    const { x0, x1, y0, y1 } = this.plot;
    ctx.save();
    ctx.font = '9.5px "SF Mono", ui-monospace, Menlo, monospace';
    ctx.fillStyle = color.label;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (const db of [12, 6, 0, -6, -12]) {
      const y = this.yForDb(db);
      ctx.fillStyle = db === 0 ? color.labelStrong : color.label;
      ctx.fillText(db > 0 ? `+${db}` : String(db), x0 - 8, y);
    }

    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    BAND_FREQS.forEach((freq, i) => {
      const x = this.xForFreq(freq);
      ctx.fillStyle = color.label;
      ctx.fillText(BAND_LABELS[i], x, y1 + 7);
    });
    ctx.restore();
    void x1;
  }

  drawSpectrum() {
    const { ctx, spectrum, sampleRate } = this;
    const { x0, x1, y0, y1 } = this.plot;
    if (!spectrum) return;
    const bins = spectrum.length;
    const points = [];
    for (let px = x0; px <= x1; px += 2) {
      const freq = this.freqForX(px);
      const bin = clamp(Math.round((freq / (sampleRate / 2)) * bins), 0, bins - 1);
      const db = clamp(spectrum[bin], -96, -6);
      const level = (db + 96) / 90;
      points.push({ x: px, y: y1 - clamp(level, 0, 1) * (y1 - y0) * 0.82 });
    }
    if (!points.length) return;

    ctx.save();
    ctx.beginPath();
    ctx.moveTo(points[0].x, y1);
    for (const p of points) ctx.lineTo(p.x, p.y);
    ctx.lineTo(points[points.length - 1].x, y1);
    ctx.closePath();
    const grad = ctx.createLinearGradient(0, y0, 0, y1);
    grad.addColorStop(0, 'rgba(92,224,193,0.13)');
    grad.addColorStop(1, 'rgba(92,224,193,0.015)');
    ctx.fillStyle = grad;
    ctx.fill();

    ctx.beginPath();
    points.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
    ctx.strokeStyle = 'rgba(92,224,193,0.30)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.restore();
  }

  drawCurve() {
    const { ctx, analysis } = this;
    const { x0, x1, y0, y1 } = this.plot;
    const pts = analysis.freqs.map((freq, i) => ({
      x: this.xForFreq(freq),
      y: this.yForDb(analysis.curve[i]),
    }));
    if (!pts.length) return;

    const zero = this.yForDb(0);

    ctx.save();
    ctx.beginPath();
    ctx.moveTo(pts[0].x, zero);
    for (const p of pts) ctx.lineTo(p.x, p.y);
    ctx.lineTo(pts[pts.length - 1].x, zero);
    ctx.closePath();
    const fill = ctx.createLinearGradient(0, y0, 0, y1);
    fill.addColorStop(0, 'rgba(255,180,84,0.30)');
    fill.addColorStop(0.5, 'rgba(255,180,84,0.10)');
    fill.addColorStop(1, 'rgba(255,180,84,0.02)');
    ctx.fillStyle = fill;
    ctx.fill();

    ctx.beginPath();
    pts.forEach((p, i) => {
      if (i === 0) ctx.moveTo(p.x, p.y);
      else ctx.lineTo(p.x, p.y);
    });
    ctx.strokeStyle = color.amber;
    ctx.lineWidth = 2.1;
    ctx.lineJoin = 'round';
    ctx.shadowColor = 'rgba(255,180,84,0.45)';
    ctx.shadowBlur = 10;
    ctx.stroke();
    ctx.restore();

    // clipping hint: the composite peak sits above 0 dBFS even with preamp
    if (analysis.predictedPeak > 0.05) {
      ctx.save();
      const y = this.yForDb(Math.min(analysis.predictedPeak, DB_VIEW));
      ctx.strokeStyle = color.rose;
      ctx.setLineDash([4, 5]);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x0, y);
      ctx.lineTo(x1, y);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = 'rgba(255,122,138,0.7)';
      ctx.font = '9px "SF Mono", ui-monospace, monospace';
      ctx.textAlign = 'right';
      ctx.fillText('peak', x1 - 2, y - 5);
      ctx.restore();
    }
  }

  drawDeviceCurve() {
    const { ctx, analysis } = this;
    const { x0, x1 } = this.plot;
    const pts = analysis.deviceCurve;
    ctx.save();
    ctx.beginPath();
    pts.forEach((db, index) => {
      const x = this.xForFreq(analysis.freqs[index]);
      const y = this.yForDb(db);
      if (index === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.strokeStyle = 'rgba(92,224,193,0.55)';
    ctx.lineWidth = 1.4;
    ctx.setLineDash([5, 5]);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = 'rgba(92,224,193,0.75)';
    ctx.font = '9px "SF Mono", ui-monospace, monospace';
    ctx.textAlign = 'right';
    const last = pts[pts.length - 1];
    ctx.fillText('device', x1 - 4, this.yForDb(last) - 6);
    ctx.restore();
    void x0;
  }

  drawHandles() {
    const { ctx, state } = this;
    ctx.save();
    state.bands.forEach((gain, i) => {
      const { x, y } = this.handlePoint(i);
      const active = this.drag && this.drag.index === i;
      const hovered = this.hover === i;
      const r = active ? 7 : hovered ? 6 : 5;

      ctx.beginPath();
      ctx.arc(x, y, r + 3.5, 0, Math.PI * 2);
      ctx.fillStyle = active ? 'rgba(255,180,84,0.16)' : 'rgba(255,180,84,0.07)';
      ctx.fill();

      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fillStyle = color.ink;
      ctx.strokeStyle = gain >= 0 ? color.amber : color.mint;
      ctx.lineWidth = 2;
      ctx.fill();
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(x, y, 1.6, 0, Math.PI * 2);
      ctx.fillStyle = gain >= 0 ? color.amber : color.mint;
      ctx.fill();
    });
    ctx.restore();
  }

  /* ------------------------------------------------------------ interaction */

  hitHandle(x, y) {
    if (!this.state) return -1;
    let best = -1;
    let bestDistance = 24;
    this.state.bands.forEach((_, i) => {
      const p = this.handlePoint(i);
      const d = Math.hypot(p.x - x, p.y - y);
      if (d < bestDistance) {
        bestDistance = d;
        best = i;
      }
    });
    return best;
  }

  localPoint(event) {
    const rect = this.canvas.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }

  nearestBandIndex(x) {
    const freq = this.freqForX(x);
    let best = 0;
    let bestDistance = Infinity;
    BAND_FREQS.forEach((bandFreq, i) => {
      const d = Math.abs(Math.log2(bandFreq) - Math.log2(freq));
      if (d < bestDistance) {
        bestDistance = d;
        best = i;
      }
    });
    return best;
  }

  onPointerDown(event) {
    if (!this.state || event.button !== 0) return;
    const { x, y } = this.localPoint(event);
    const plot = this.plot;
    if (x < plot.x0 - 14 || x > plot.x1 + 14 || y < plot.y0 - 14 || y > plot.y1 + 14) return;

    this.canvas.setPointerCapture?.(event.pointerId);
    this.pointer.id = event.pointerId;
    const index = this.hitHandle(x, y);
    this.drag = {
      index: index >= 0 ? index : this.nearestBandIndex(x),
      mode: index >= 0 ? 'handle' : 'paint',
      lastIndex: this.nearestBandIndex(x),
    };
    event.preventDefault();
    this.applyDrag(x, y);
  }

  onPointerMove(event) {
    if (!this.state) return;
    const { x, y } = this.localPoint(event);

    if (this.drag && (this.pointer.id === event.pointerId || this.pointer.id === null)) {
      event.preventDefault();
      this.applyDrag(x, y);
      return;
    }

    const hovered = this.hitHandle(x, y);
    if (hovered !== this.hover) {
      this.hover = hovered;
      this.canvas.style.cursor = hovered >= 0 ? 'grab' : 'crosshair';
      this.render();
    }

    if (this.handlers.onHover) {
      const db = this.dbForY(y);
      this.handlers.onHover({
        freq: this.freqForX(x),
        db,
        index: Math.max(0, hovered),
      });
    }
  }

  applyDrag(x, y) {
    const db = Math.round(clamp(this.dbForY(y), -15, 15) * 2) / 2;
    const index = this.nearestBandIndex(x);

    if (this.drag.mode === 'handle') {
      this.handlers.onBand?.(this.drag.index, db);
    } else {
      const from = Math.min(this.drag.lastIndex, index);
      const to = Math.max(this.drag.lastIndex, index);
      for (let i = from; i <= to; i += 1) this.handlers.onBand?.(i, db);
      this.drag.index = index;
      this.drag.lastIndex = index;
    }

    if (this.badge) {
      const applied = this.handlers.currentBand?.(this.drag.index);
      const shown = Number.isFinite(applied) ? applied : db;
      const point = this.handlePoint(this.drag.index);
      const sign = shown > 0 ? '+' : shown < 0 ? '\u2212' : '';
      this.badge.hidden = false;
      this.badge.textContent = `${sign}${Math.abs(shown).toFixed(1)} dB \u00b7 ${BAND_LABELS[this.drag.index]} Hz`;
      this.badge.style.left = `${point.x}px`;
      this.badge.style.top = `${this.yForDb(shown)}px`;
    }

    this.analysis = this.handlers.analysis?.() || this.analysis;
    this.render();
  }

  onPointerUp(event) {
    if (!this.drag) return;
    this.canvas.releasePointerCapture?.(event.pointerId);
    this.drag = null;
    this.pointer.id = null;
    if (this.badge) this.badge.hidden = true;
    this.analysis = this.handlers.analysis?.() || this.analysis;
    this.render();
    this.handlers.onCommit?.();
  }

  onPointerLeave() {
    if (this.drag) return;
    if (this.badge) this.badge.hidden = true;
    if (this.hover !== null && this.hover !== -1) {
      this.hover = null;
      this.render();
    }
    this.handlers.onHover?.(null);
  }

  onDoubleClick(event) {
    if (!this.state) return;
    const { x, y } = this.localPoint(event);
    const index = this.hitHandle(x, y);
    if (index >= 0) {
      this.handlers.onBand?.(index, 0);
      this.handlers.onCommit?.();
    }
  }
}
