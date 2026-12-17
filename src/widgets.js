/**
 * widgets.js — the physical controls: rotary knobs, vertical band sliders and
 * the segmented spatial switch. Each returns a small imperative handle so the
 * app can drive it from state without re-rendering the DOM.
 */

import { BAND_LABELS, GAIN_MAX, GAIN_MIN, clamp, roundToStep } from './dsp.js';

const NS = 'http://www.w3.org/2000/svg';

const ANGLE_MIN = -135;
const ANGLE_MAX = 135;

function polar(cx, cy, r, angleDeg) {
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) };
}

function arcPath(cx, cy, r, startDeg, endDeg) {
  const start = polar(cx, cy, r, startDeg);
  const end = polar(cx, cy, r, endDeg);
  const sweep = endDeg - startDeg;
  const large = Math.abs(sweep) > 180 ? 1 : 0;
  const direction = sweep >= 0 ? 1 : 0;
  return `M ${start.x.toFixed(2)} ${start.y.toFixed(2)} A ${r} ${r} 0 ${large} ${direction} ${end.x.toFixed(2)} ${end.y.toFixed(2)}`;
}

/**
 * @param {object} options
 * @param {HTMLElement} options.parent
 * @param {string} options.label
 * @param {string} [options.sub]
 * @param {number} options.min
 * @param {number} options.max
 * @param {number} options.step
 * @param {number} options.value
 * @param {boolean} [options.bipolar]
 * @param {'amber'|'mint'|'rose'|'violet'} [options.accent]
 * @param {(v:number)=>string} options.format
 * @param {(v:number)=>void} options.onChange
 * @param {(v:number)=>void} [options.onInteract]
 * @param {number} [options.resetValue]
 */
export function createKnob(options) {
  const {
    parent, label, sub = '', min, max, step, value, bipolar = false,
    accent = 'amber', format, onChange, onInteract, resetValue,
  } = options;

  const el = document.createElement('div');
  el.className = 'knob';
  el.dataset.accent = accent;

  const dial = document.createElement('div');
  dial.className = 'knob-dial';
  dial.setAttribute('role', 'slider');
  dial.setAttribute('tabindex', '0');
  dial.setAttribute('aria-label', label);
  dial.setAttribute('aria-valuemin', String(min));
  dial.setAttribute('aria-valuemax', String(max));

  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 100 100');
  svg.setAttribute('aria-hidden', 'true');

  const hub = document.createElementNS(NS, 'circle');
  hub.setAttribute('class', 'hub');
  hub.setAttribute('cx', '50');
  hub.setAttribute('cy', '50');
  hub.setAttribute('r', '44');

  const track = document.createElementNS(NS, 'path');
  track.setAttribute('class', 'track');
  track.setAttribute('d', arcPath(50, 50, 41, ANGLE_MIN, ANGLE_MAX));

  const valueArc = document.createElementNS(NS, 'path');
  valueArc.setAttribute('class', 'value-arc');

  const ticks = document.createElementNS(NS, 'g');
  ticks.setAttribute('class', 'ticks');
  for (let i = 0; i <= 8; i += 1) {
    const angle = ANGLE_MIN + ((ANGLE_MAX - ANGLE_MIN) * i) / 8;
    const inner = polar(50, 50, 46, angle);
    const outer = polar(50, 50, 49, angle);
    const tick = document.createElementNS(NS, 'line');
    tick.setAttribute('x1', inner.x.toFixed(2));
    tick.setAttribute('y1', inner.y.toFixed(2));
    tick.setAttribute('x2', outer.x.toFixed(2));
    tick.setAttribute('y2', outer.y.toFixed(2));
    tick.setAttribute('opacity', i % 2 === 0 ? '0.75' : '0.35');
    ticks.append(tick);
  }

  const valueCap = document.createElementNS(NS, 'circle');
  valueCap.setAttribute('class', 'value-cap');
  valueCap.setAttribute('r', '3.4');

  const pointer = document.createElementNS(NS, 'line');
  pointer.setAttribute('class', 'pointer');

  svg.append(ticks, hub, track, valueArc, valueCap, pointer);

  const badge = document.createElement('span');
  badge.className = 'knob-badge';
  badge.textContent = 'auto';
  badge.hidden = true;

  dial.append(svg, badge);

  const labelEl = document.createElement('span');
  labelEl.className = 'knob-label';
  labelEl.textContent = label;

  const subEl = document.createElement('span');
  subEl.className = 'knob-sub';
  subEl.textContent = sub;
  if (!sub) subEl.hidden = true;

  const valueEl = document.createElement('span');
  valueEl.className = 'knob-value';

  el.append(dial, labelEl, subEl, valueEl);
  parent.append(el);

  let current = clamp(roundToStep(value, step), min, max);
  let locked = false;

  const position = (v) => (clamp(v, min, max) - min) / (max - min || 1);

  function render() {
    const t = position(current);
    const angle = ANGLE_MIN + t * (ANGLE_MAX - ANGLE_MIN);
    const startAngle = bipolar ? ANGLE_MIN + position(0) * (ANGLE_MAX - ANGLE_MIN) : ANGLE_MIN;
    valueArc.setAttribute('d', Math.abs(angle - startAngle) < 0.4 ? '' : arcPath(50, 50, 41, startAngle, angle));
    const cap = polar(50, 50, 41, angle);
    valueCap.setAttribute('cx', cap.x.toFixed(2));
    valueCap.setAttribute('cy', cap.y.toFixed(2));
    valueCap.setAttribute('opacity', Math.abs(angle - startAngle) < 0.6 ? '0' : '1');
    const inner = polar(50, 50, 24, angle);
    const outer = polar(50, 50, 35, angle);
    pointer.setAttribute('x1', inner.x.toFixed(2));
    pointer.setAttribute('y1', inner.y.toFixed(2));
    pointer.setAttribute('x2', outer.x.toFixed(2));
    pointer.setAttribute('y2', outer.y.toFixed(2));
    valueEl.textContent = format(current);
    dial.setAttribute('aria-valuenow', String(Number(current.toFixed(2))));
    dial.setAttribute('aria-valuetext', format(current));
    dial.style.opacity = locked ? '0.66' : '';
    el.classList.toggle('is-auto', locked);
  }

  function emit(next) {
    current = clamp(roundToStep(next, step), min, max);
    render();
    onChange(current);
  }

  function begin() {
    onInteract?.(current);
  }

  /* pointer drag */
  let dragState = null;
  dial.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    if (locked) {
      // Touching an automatic control hands it back to the listener.
      onInteract?.(current);
      if (locked) return;
    }
    dial.setPointerCapture?.(event.pointerId);
    dragState = { id: event.pointerId, startY: event.clientY, startValue: current, moved: false };
    el.classList.add('is-active');
    event.preventDefault();
  });

  dial.addEventListener('pointermove', (event) => {
    if (!dragState || dragState.id !== event.pointerId) return;
    const delta = dragState.startY - event.clientY;
    if (Math.abs(delta) > 1) dragState.moved = true;
    const fine = event.shiftKey ? 0.18 : 1;
    const sensitivity = ((max - min) / 180) * fine;
    emit(dragState.startValue + delta * sensitivity);
  });

  const endDrag = (event) => {
    if (!dragState || dragState.id !== event.pointerId) return;
    dial.releasePointerCapture?.(event.pointerId);
    dragState = null;
    el.classList.remove('is-active');
  };
  dial.addEventListener('pointerup', endDrag);
  dial.addEventListener('pointercancel', endDrag);

  dial.addEventListener('wheel', (event) => {
    if (locked) return;
    event.preventDefault();
    begin();
    const direction = event.deltaY > 0 ? -1 : 1;
    const fine = event.shiftKey ? 0.2 : 1;
    emit(current + direction * step * fine);
  }, { passive: false });

  dial.addEventListener('dblclick', () => {
    if (locked) return;
    emit(resetValue ?? (bipolar ? 0 : min));
  });

  dial.addEventListener('keydown', (event) => {
    if (locked) return;
    const big = (max - min) / 10;
    let handled = true;
    switch (event.key) {
      case 'ArrowUp': case 'ArrowRight': emit(current + step); break;
      case 'ArrowDown': case 'ArrowLeft': emit(current - step); break;
      case 'PageUp': emit(current + big); break;
      case 'PageDown': emit(current - big); break;
      case 'Home': emit(min); break;
      case 'End': emit(max); break;
      default: handled = false;
    }
    if (handled) event.preventDefault();
  });

  render();

  return {
    el,
    get value() { return current; },
    setValue(next) {
      current = clamp(roundToStep(next, step), min, max);
      render();
    },
    setLocked(next) {
      locked = Boolean(next);
      badge.hidden = !locked;
      dial.tabIndex = locked ? -1 : 0;
      dial.setAttribute('aria-disabled', String(Boolean(locked)));
      render();
    },
    focus() { dial.focus(); },
  };
}

/**
 * Vertical graphic-EQ slider that fills outwards from 0 dB.
 */
export function createBandSlider({ parent, index, freq, value, onChange }) {
  const el = document.createElement('div');
  el.className = 'band';
  el.dataset.index = String(index);

  const valueEl = document.createElement('div');
  valueEl.className = 'band-value';

  const track = document.createElement('div');
  track.className = 'band-track';
  track.setAttribute('role', 'slider');
  track.setAttribute('aria-orientation', 'vertical');
  track.setAttribute('tabindex', '0');
  track.setAttribute('aria-label', `${BAND_LABELS[index]} hertz band gain`);
  track.setAttribute('aria-valuemin', String(GAIN_MIN));
  track.setAttribute('aria-valuemax', String(GAIN_MAX));

  const fill = document.createElement('div');
  fill.className = 'band-fill';

  const thumb = document.createElement('div');
  thumb.className = 'band-thumb';

  track.append(fill, thumb);

  const freqEl = document.createElement('div');
  freqEl.className = 'band-freq';
  freqEl.textContent = BAND_LABELS[index];

  const nameEl = document.createElement('div');
  nameEl.className = 'band-name';
  nameEl.textContent = `#${index + 1}`;

  el.append(valueEl, track, freqEl, nameEl);
  parent.append(el);

  let current = value;

  function render() {
    const rect = track.getBoundingClientRect();
    const height = rect.height || 128;
    const t = (clamp(current, GAIN_MIN, GAIN_MAX) - GAIN_MIN) / (GAIN_MAX - GAIN_MIN);
    const y = (1 - t) * height;
    const center = height / 2;
    const top = Math.min(y, center);
    const fillHeight = Math.abs(y - center);

    fill.style.top = `${top}px`;
    fill.style.height = `${Math.max(fillHeight, 0.5)}px`;
    fill.classList.toggle('neg', current < 0);
    thumb.style.top = `${y}px`;

    const sign = current > 0 ? '+' : current < 0 ? '\u2212' : '';
    valueEl.textContent = `${sign}${Math.abs(current).toFixed(1)}`;
    track.setAttribute('aria-valuenow', String(current));
    track.setAttribute('aria-valuetext', `${sign}${Math.abs(current).toFixed(1)} decibels`);
  }

  function setFromClientY(clientY) {
    const rect = track.getBoundingClientRect();
    const t = clamp(1 - (clientY - rect.top) / rect.height, 0, 1);
    const db = Math.round((t * (GAIN_MAX - GAIN_MIN) + GAIN_MIN) * 2) / 2;
    current = db;
    render();
    onChange(db);
  }

  let dragId = null;
  track.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    dragId = event.pointerId;
    track.setPointerCapture?.(event.pointerId);
    el.classList.add('is-active');
    event.preventDefault();
    setFromClientY(event.clientY);
  });

  track.addEventListener('pointermove', (event) => {
    if (dragId !== event.pointerId) return;
    setFromClientY(event.clientY);
  });

  const endDrag = (event) => {
    if (dragId !== event.pointerId) return;
    dragId = null;
    track.releasePointerCapture?.(event.pointerId);
    el.classList.remove('is-active');
  };
  track.addEventListener('pointerup', endDrag);
  track.addEventListener('pointercancel', endDrag);

  track.addEventListener('wheel', (event) => {
    event.preventDefault();
    const direction = event.deltaY > 0 ? -0.5 : 0.5;
    current = clamp(current + direction, GAIN_MIN, GAIN_MAX);
    render();
    onChange(current);
  }, { passive: false });

  track.addEventListener('dblclick', () => {
    current = 0;
    render();
    onChange(0);
  });

  track.addEventListener('keydown', (event) => {
    let handled = true;
    switch (event.key) {
      case 'ArrowUp': case 'ArrowRight': current = clamp(current + 0.5, GAIN_MIN, GAIN_MAX); break;
      case 'ArrowDown': case 'ArrowLeft': current = clamp(current - 0.5, GAIN_MIN, GAIN_MAX); break;
      case 'PageUp': current = clamp(current + 3, GAIN_MIN, GAIN_MAX); break;
      case 'PageDown': current = clamp(current - 3, GAIN_MIN, GAIN_MAX); break;
      case 'Home': current = GAIN_MIN; break;
      case 'End': current = GAIN_MAX; break;
      default: handled = false;
    }
    if (handled) {
      event.preventDefault();
      render();
      onChange(current);
    }
  });

  window.addEventListener('resize', render, { passive: true });
  requestAnimationFrame(render);
  render();

  return {
    el,
    get value() { return current; },
    setValue(next) {
      current = next;
      render();
    },
    setActive(active) {
      el.classList.toggle('is-active', Boolean(active));
    },
  };
}

export function setupSegmented(container, onChange) {
  const buttons = [...container.querySelectorAll('button[data-mode]')];
  const setActive = (mode) => {
    buttons.forEach((button) => {
      const active = button.dataset.mode === mode;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-pressed', String(active));
    });
  };
  buttons.forEach((button) => {
    button.addEventListener('click', () => onChange(button.dataset.mode));
  });
  return { setActive };
}

export function createChip({ parent, label, onClick }) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'chip';
  button.textContent = label;
  button.addEventListener('click', () => onClick(button));
  parent.append(button);
  return {
    el: button,
    setActive(active) {
      button.classList.toggle('is-active', Boolean(active));
      button.setAttribute('aria-pressed', String(Boolean(active)));
    },
  };
}
