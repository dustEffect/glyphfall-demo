# Glyphfall

A 120-second WebGL2 typography/math music-video demo: four acts (kinetic
typography, Mandelbulb raymarch, attractor particles, Gray-Scott living skin)
on a 60-bar / 120 BPM timeline, a fully synthesized Web Audio soundtrack, and
procedural textures and glyph geometry. Native ES modules, three.js r170 via
importmap, no bundler, no npm, no build step, no external assets.

## Serve

Any static server works; from the repository root:

```bash
python3 -m http.server 8000 --bind 127.0.0.1
```

Open `http://127.0.0.1:8000/index.html` and press "Start Demo": audio and
timeline start together.

## Controls

- "Start Demo" button: starts the piece (audio + timeline locked).
- "Skip Act" button: jumps to the next act.
- `?act=N` (N = 1..4): start at act N, silent (no audio, no click needed).
- `?t=NN`: seek to second NN, silent. When both are present, `t` wins.
- `?debug=1`: publish `window.__DEMO__` (ready, glslErrors, consoleErrors,
  counts, act, scene, t, bands, fps, renderScale, frameMeanLuma) into a hidden
  `<pre id="demo-report">` 1x/s and set the document title to "READY". This is
  what the headless checks read.

## Tests

Pure-logic unit tests, zero dependencies, `node:test`, run from the
repository root:

```bash
node --test
```

The directory-argument form (`node --test tests/`) works on Node <= 20; on
Node 22+ it hits an upstream regression, so the bare form is the reference
command.

## Headless browser checks

`tools/browser-check.sh <path-with-query> [budget-ms]` serves the run folder
on 127.0.0.1, runs headless Chrome, prints the JSON report from
`<pre id="probe">` or `<pre id="demo-report">`, and exits non-zero when the
browser fails or the DOM has no report:

```bash
tools/browser-check.sh "index.html?debug=1&act=4&t=90"
```
## Layout

```text
index.html              markup, importmap (three r170 CDN), one module script
src/main.js             composition root (<= 80 lines): creates and injects
src/config.js           palette, timing, act bar map, acceptance numbers
src/core/               pure logic: rng, registry, timeline, notes, rhythm,
                        glyphs, fields (no DOM / window / three / Web Audio)
src/assets/             pure procedural generators (typed arrays)
src/gfx/                shared GLSL chunks (JS string exports)
src/audio/              Web Audio: sequencer, synth, fx
src/scenes/             the four acts (scene contract only)
src/app/                composition: composer, transitions, scene manager,
                        frame loop, audio engine, debug (__DEMO__ writer)
src/ui/                 loading screen, title scroller, HUD
tests/                  node:test files, pure logic only
tools/                  browser-check.sh, probe.html (headless verification)
```
