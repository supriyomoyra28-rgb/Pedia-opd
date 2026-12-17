# Tab A9+ EQ Studio

A live, single-page equalizer built for the Samsung Galaxy Tab A9+ — ten graphic
bands, the tone knobs Poweramp exposes, a 360° spatial stage, and a preset tuned
for *Sunday Suspense* on Radio Mirchi 98.3.

Everything runs on the device with the Web Audio API: no build step, no runtime
dependencies, no uploads.

![Tab A9+ EQ Studio](docs/eq-studio.jpg)

## What it does

- **10-band graphic EQ** — 31 Hz … 16 kHz, ±15 dB, Q 1.41. Drag a handle,
  drag across the chart to paint a curve, or use the sliders and arrow keys.
  A live spectrum and the composite response are drawn on the same chart.
- **Poweramp-style knobs** — Preamp (automatic by default), Level match,
  Bass 90 Hz, Treble 10k, Bass boost, Extra 120 Hz shelf, Xpanse stereo
  widener and Balance.
- **360° spatial engine** — dedicated sub (40 Hz) and height (12.5 kHz)
  shelves plus a mid/side width stage, with 360 RA, Atmos, Immersive and
  AMBEO starting points.
- **Sunday Suspense preset** — sub weight, a 3.2 kHz narration peak so the
  recitation sits above the score, and *Dread*: a slow sine tremolo at a
  heartbeat pulse.
- **Dolby profile safety** — boosts stop at +6 dB, the preamp is computed from
  the measured composite peak, and a brickwall limiter catches transients.
  The headroom meter shows the predicted output peak before you play anything.
- **Sources** — a 24-second suspense bed generated in the browser (rain, drone,
  heartbeat, stingers), pink noise, a log sine sweep, or your own audio file
  (drag and drop). Mono files are upmixed safely.
- **Export / import** — Poweramp / AutoEQ `.txt` presets (parametric and
  `GraphicEQ`), a session `.json`, or import an existing Poweramp preset.
  The auto preamp is baked into exports so an imported preset cannot clip.
- **Small niceties** — true bypass A/B, meters, state that survives a reload,
  and keyboard shortcuts.

## Run it

```bash
npm start          # zero-dependency static server on http://localhost:4173
```

or any static file server:

```bash
python3 -m http.server 4173
```

There is no bundler and no `node_modules` requirement at runtime. On Vercel,
import the repo, choose “Other” as the framework, leave the build command empty
and point the output at the repository root.

## Signal chain

```
source ─► upmix ─► preamp ─► 10 × peaking ─► bass ─► extra 120 ─► bass boost
       ─► treble ─► sub ─► air ─► narration ─► mid/side width ─► Haas expanse
       ─► dread tremolo ─► level match ─► balance ─► limiter ─► master ─► out
                                         └──────────── bypass path ───────────┘
```

All filters are RBJ biquads, the same recipes the Web Audio API specifies, so the
drawn curve is what you hear. The safety preamp is not a guess: the app measures
the composite response on 400 log-spaced points and offsets it so the predicted
peak lands at 0 dBFS.

## Preset files

Poweramp imports AutoEQ-style text presets, so the export is directly usable
there and in Equalizer APO:

```
Preamp: -9.9 dB
Filter 1: ON PK Fc 31 Hz Gain 4.0 dB Q 1.41
…
Filter 11: ON LSC Fc 90 Hz Gain 2.0 dB Q 0.70
Filter 17: ON PK Fc 3200 Hz Gain 3.0 dB Q 1.10
```

There is also a single-line `GraphicEQ:` export that samples the whole chain at
third-octave points, for graphic-only players. Import accepts session JSON,
AutoEQ parametric presets and `GraphicEQ` lines. The tremolo and stereo width
are live-preview only; the export comments record their values.

## Files

| Path | Purpose |
| --- | --- |
| `index.html` | Page structure and copy |
| `assets/styles.css` | Visual system, layout, responsive rules |
| `src/dsp.js` | Biquad maths, response measurement, formatting |
| `src/state.js` | State model, presets, clamping and safety analysis |
| `src/engine.js` | Web Audio graph, sources, generated suspense bed |
| `src/curve.js` | Canvas chart, spectrum, drag interactions |
| `src/widgets.js` | Knobs, band sliders, segmented control |
| `src/preset.js` | Poweramp export and a forgiving importer |
| `src/app.js` | Wiring, transport, persistence, export/import |
| `tests/core.test.mjs` | Unit tests for the DSP, state and preset I/O |
| `server.mjs` | Zero-dependency static server for previews |

## Tests

```bash
npm test
```

Fifteen unit tests cover the filter maths, the +6 dB clamp, the auto preamp,
preset normalisation and Poweramp round-trips. The interface was additionally
verified in headless Chromium (knob drags, chart painting, playback, download,
import, reload persistence and console cleanliness).

## Notes

- Browser-only: this is not a system-wide Android equalizer and does not
  process other apps. Poweramp remains the right tool for that.
- The automatic preamp deliberately costs loudness to keep the curve clean;
  raise **Level match** if you want the level back, and watch the headroom meter.
- Not affiliated with Poweramp, Dolby, Sony, Sennheiser, Bose or Radio Mirchi.
