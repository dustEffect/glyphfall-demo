// Preview tool (SPEC.md): renders one scene (?scene=<id>), the post chain (?post=1) or an asset
// test pattern in isolation from a synthetic frame, and publishes the demo's debug report shape.
import { Mesh, OrthographicCamera, PlaneGeometry, Scene, ShaderMaterial, Vector2, WebGLRenderer } from 'three';
import { config } from '../src/core/config.js';
import { createRng } from '../src/core/prng.js';
import { glyphIndex } from '../src/core/glyphs.js';
import { writeFeaturesAt } from '../src/core/music.js';
import { clampPixelRatio } from '../src/core/scaler.js';
import {
  actStartSeconds, acts, findActIndex, isDropBar, totalSeconds, writePosition, writeTransition,
} from '../src/core/timeline.js';
import { buildAssets } from '../src/gfx/assets.js';
import { createRenderTarget, createResourceRegistry } from '../src/gfx/resources.js';
import { defineBlock } from '../src/gfx/glsl/defines.js';
import { fullscreenVertex } from '../src/gfx/glsl/fullscreen.js';
import {
  previewDisplayFragment, previewPatternDefines, previewPatternFragment, previewPatternUniforms,
} from '../src/gfx/glsl/preview.js';

/** Scene ids are file names (no dots or slashes); MAX_DELTA_SECONDS stops a stalled tab jumping the clock. */
const SCENE_ID_PATTERN = /^[a-z][A-Za-z0-9]*$/;
const MAX_DELTA_SECONDS = 0.1;
const MS_PER_SECOND = 1000;
/** Independent prng streams derived from config.seed; PATTERN_GLYPH is the glyph of the test pattern. */
const RNG_STREAMS = Object.freeze({ assets: 1, scene: 2, simulation: 3 });
const PATTERN_GLYPH = 'G';
/** Rec. 709 luma weights for frameMeanLuma, over RGBA bytes. */
const LUMA_WEIGHTS = Object.freeze([0.2126, 0.7152, 0.0722]);
const RGBA = 4, MAX_BYTE = 255;

/** @returns {object} A fresh report in the window.__DEMO__ shape of ARCHITECTURE.md section 3. */
function createReport() {
  return {
    ready: false, glslErrors: [], consoleErrors: [], warnings: [],
    counts: { particles: 0, instances: 0, drawCalls: 0, triangles: 0, textures: 0, geometries: 0 },
    act: 0, scene: '', t: 0, bands: { low: 0, mid: 0, high: 0 }, fps: 0, renderScale: 1, frameMeanLuma: 0,
  };
}

/** Routes console.error, window errors and unhandled rejections into report.consoleErrors (C:31). */
function captureErrors(report) {
  const originalError = console.error.bind(console);
  console.error = (...args) => {
    report.consoleErrors.push(args.map(String).join(' '));
    originalError(...args);
  };
  window.addEventListener('error', (event) => report.consoleErrors.push(String(event.message)));
  window.addEventListener('unhandledrejection', (event) => {
    report.consoleErrors.push(`unhandled rejection: ${event.reason?.message ?? event.reason}`);
  });
}

/** Writes window.__DEMO__ and, with ?debug=1, the JSON into pre#demo-report (title READY when ready). */
function publishReport(report, debug) {
  window.__DEMO__ = report;
  if (!debug) return;
  document.getElementById('demo-report').textContent = JSON.stringify(report);
  if (report.ready) document.title = 'READY';
}

/** @returns {{ debug: boolean, sceneId: string | null, post: boolean, seekSeconds: number | null }} */
function parseOptions(search) {
  const params = new URLSearchParams(search);
  const seek = Number.parseFloat(params.get('t') ?? '');
  return { debug: params.get('debug') === '1', sceneId: params.get('scene'), post: params.get('post') === '1',
    seekSeconds: Number.isFinite(seek) ? seek : null };
}

/** Imports a module next to the preview if the server has it; null when it does not exist (yet). */
async function importOptional(relativePath) {
  const url = new URL(relativePath, import.meta.url);
  const response = await fetch(url, { method: 'HEAD' });
  return response.ok ? import(url.href) : null;
}

/** Loads src/scenes/<id>.js and calls its create<Id>Scene() factory; throws a clear message if missing. */
async function loadScene(sceneId) {
  if (!SCENE_ID_PATTERN.test(sceneId)) throw new Error(`preview: invalid scene id "${sceneId}"`);
  const module = await importOptional(`../src/scenes/${sceneId}.js`);
  if (!module) throw new Error(`preview: scene module src/scenes/${sceneId}.js not found`);
  const factoryName = `create${sceneId[0].toUpperCase()}${sceneId.slice(1)}Scene`;
  if (typeof module[factoryName] !== 'function') {
    throw new Error(`preview: src/scenes/${sceneId}.js does not export ${factoryName}()`);
  }
  return module[factoryName]();
}

/** A full-screen quad with its own scene and camera; material and geometry go through the registry. */
function createFullscreenPass(registry, fragmentShader, uniforms) {
  const material = registry.track(new ShaderMaterial({ vertexShader: fullscreenVertex, fragmentShader, uniforms }));
  const geometry = registry.track(new PlaneGeometry(2, 2));
  const scene = new Scene();
  scene.add(new Mesh(geometry, material));
  return { scene, camera: new OrthographicCamera(-1, 1, 1, -1, 0, 1), material, geometry };
}

/** The no-scene test object: a scene-contract object drawing the asset test pattern. */
function createTestPattern() {
  let pass = null;
  let registry = null;
  return {
    id: 'testPattern',
    init(ctx) {
      registry = ctx.registry;
      const uniforms = previewPatternUniforms(ctx.assets, glyphIndex(PATTERN_GLYPH));
      pass = createFullscreenPass(registry, previewPatternDefines() + previewPatternFragment, uniforms);
    },
    update(frame) {
      const { uTime, uKick, uHigh } = pass.material.uniforms;
      uTime.value = frame.timeSeconds;
      uKick.value = frame.features.kick;
      uHigh.value = frame.features.high;
    },
    render(renderer, target) {
      renderer.setRenderTarget(target);
      renderer.render(pass.scene, pass.camera);
      renderer.setRenderTarget(null);
    },
    resize() {}, // A full-screen pattern has no camera or own targets: a new size changes nothing.
    dispose() {
      registry.release(pass.material);
      registry.release(pass.geometry);
    },
  };
}

/** Plain display of the HDR composite (exposure, ACES, sRGB) when the post chain is not under test. */
function createDisplayPass(renderer, registry) {
  const fragment = defineBlock({ EXPOSURE: config.post.exposure }) + previewDisplayFragment;
  const pass = createFullscreenPass(registry, fragment, { uSource: { value: null } });
  return { render(sourceTexture) {
    pass.material.uniforms.uSource.value = sourceTexture;
    renderer.setRenderTarget(null);
    renderer.render(pass.scene, pass.camera);
  } };
}

/** Loads the post chain (T10) for ?post=1; throws a clear message while it does not exist. */
async function loadPostChain(renderer, registry) {
  const module = await importOptional('../src/gfx/post.js');
  if (!module) throw new Error('preview: ?post=1 needs src/gfx/post.js, which is not there yet');
  return module.createPostChain({ renderer, registry });
}

/** The shared Gray-Scott simulation (T10) when it exists; scenes get null and a warning before that. */
async function loadGrayScott(renderer, registry, report) {
  const module = await importOptional('../src/gfx/grayScottGpu.js');
  if (module) return module.createGrayScottGpu({ renderer, registry, rng: createRng(config.seed + RNG_STREAMS.simulation) });
  report.warnings.push('preview: src/gfx/grayScottGpu.js not there yet, ctx.grayScott is null');
  return null;
}

/** Mean Rec. 709 luma (0..1) of the final canvas, read through a tiny 2D canvas (C:34). */
function createLumaMeter(registry, sourceCanvas) {
  const { lumaWidth: width, lumaHeight: height } = config.debug;
  const canvas = registry.track(document.createElement('canvas'));
  Object.assign(canvas, { width, height });
  const context = canvas.getContext('2d', { willReadFrequently: true });
  return function measureLuma() {
    context.drawImage(sourceCanvas, 0, 0, width, height);
    const pixels = context.getImageData(0, 0, width, height).data;
    let sum = 0;
    for (let offset = 0; offset < pixels.length; offset += RGBA) {
      sum += LUMA_WEIGHTS[0] * pixels[offset] + LUMA_WEIGHTS[1] * pixels[offset + 1] + LUMA_WEIGHTS[2] * pixels[offset + 2];
    }
    return sum / (MAX_BYTE * width * height);
  };
}

/** @returns {object} The synthetic frame of ARCHITECTURE.md section 3, silent (features from patterns). */
function createFrame(width, height) {
  return { timeSeconds: 0, deltaSeconds: 0, barFloat: 1, actIndex: 0, actBarFloat: 0, actProgress: 0, isDrop: false,
    seeked: true, transition: { active: false, fromIndex: 0, toIndex: 0, type: null, progress: 0 },
    features: { low: 0, mid: 0, high: 0, kick: 0, bar: 1, beat: 0, step: 0 }, width, height, renderScale: 1, silent: true };
}

/** Moves the synthetic frame to `seconds` from the timeline data and the music patterns. */
function advanceFrame(frame, seconds, deltaSeconds, position) {
  frame.timeSeconds = seconds;
  frame.deltaSeconds = deltaSeconds;
  writePosition(seconds, position);
  frame.barFloat = position.barFloat;
  frame.actIndex = findActIndex(position.barFloat);
  const act = acts[frame.actIndex];
  frame.actBarFloat = position.barFloat - act.startBar;
  frame.actProgress = Math.min(1, frame.actBarFloat / (act.endBar - act.startBar + 1));
  frame.isDrop = isDropBar(position.bar);
  writeTransition(position.barFloat, frame.transition);
  writeFeaturesAt(seconds, frame.features);
}

/** Start time: ?t, else the start of the act that shows the scene, else 0. */
function startSecondsFor(options) {
  if (options.seekSeconds !== null) return options.seekSeconds;
  const actIndex = acts.findIndex((act) => act.scene === options.sceneId);
  return actIndex < 0 ? 0 : actStartSeconds(actIndex + 1);
}

/** Fills counts, bands, fps and luma from the last frame, marks ready and publishes. */
function updateReport(state, fps) {
  const { report, renderer, frame, stats } = state;
  Object.assign(report.counts, {
    particles: stats.particles, instances: stats.instances,
    drawCalls: renderer.info.render.calls, triangles: renderer.info.render.triangles,
    textures: renderer.info.memory.textures, geometries: renderer.info.memory.geometries,
  });
  Object.assign(report.bands, { low: frame.features.low, mid: frame.features.mid, high: frame.features.high });
  Object.assign(report, { act: frame.actIndex + 1, t: frame.timeSeconds, fps, frameMeanLuma: state.measureLuma(), ready: true });
  publishReport(report, state.options.debug);
}

/** Runs the frame loop: synthetic clock -> simulation -> scene -> display, report once per second. */
function startLoop(state) {
  const position = { barFloat: 1, bar: 1, beat: 0, step: 0 };
  const clock = { seconds: state.startSeconds, last: null, sinceReport: 0, frames: 0 };
  function tick(now) {
    const deltaSeconds = clock.last === null ? 0 : Math.min(MAX_DELTA_SECONDS, (now - clock.last) / MS_PER_SECOND);
    clock.last = now;
    clock.seconds = clock.seconds + deltaSeconds >= totalSeconds() ? state.startSeconds : clock.seconds + deltaSeconds;
    advanceFrame(state.frame, clock.seconds, deltaSeconds, position);
    state.grayScott?.update(state.frame);
    state.scene.update(state.frame);
    state.renderer.info.reset();
    state.scene.render(state.renderer, state.target);
    state.display.render(state.target.texture, state.frame);
    state.frame.seeked = false;
    Object.assign(clock, { frames: clock.frames + 1, sinceReport: clock.sinceReport + deltaSeconds });
    if (!state.report.ready || clock.sinceReport >= config.debug.reportIntervalSeconds) {
      updateReport(state, clock.sinceReport > 0 ? clock.frames / clock.sinceReport : 0);
      Object.assign(clock, { frames: 0, sinceReport: 0 });
    }
    requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);
}

/** WebGL2 renderer with GLSL errors routed into the report (C:31) and per-frame info summing. */
function createRenderer(report) {
  const renderer = new WebGLRenderer({ powerPreference: 'high-performance' });
  renderer.setPixelRatio(clampPixelRatio(window.devicePixelRatio, config.scaler.maxPixelRatio));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.info.autoReset = false;
  renderer.debug.onShaderError = (gl, program, vertexShader, fragmentShader) => {
    const logs = [gl.getProgramInfoLog(program), gl.getShaderInfoLog(vertexShader), gl.getShaderInfoLog(fragmentShader)];
    report.glslErrors.push(logs.filter(Boolean).join('\n').trim());
  };
  document.body.appendChild(renderer.domElement);
  return renderer;
}

/** Wires resize and page teardown: every tracked resource is released through the registry. */
function installLifecycle(state, registry) {
  window.addEventListener('resize', () => {
    state.renderer.setSize(window.innerWidth, window.innerHeight);
    const size = state.renderer.getDrawingBufferSize(new Vector2());
    state.target.setSize(size.x, size.y);
    Object.assign(state.frame, { width: size.x, height: size.y });
    state.scene.resize(size.x, size.y);
    state.display.resize?.(size.x, size.y);
  });
  window.addEventListener('pagehide', () => {
    state.scene.dispose();
    state.display.dispose?.();
    registry.disposeAll();
    state.renderer.dispose();
  });
}

/** Builds renderer, assets, the scene under test and the display, then starts the loop. */
async function run(options, report) {
  const renderer = createRenderer(report);
  const registry = createResourceRegistry();
  const nextFrame = () => new Promise((resolve) => setTimeout(resolve, 0)); // rAF waits stall headless virtual time
  const assets = await buildAssets({ renderer, registry, rng: createRng(config.seed + RNG_STREAMS.assets), nextFrame });
  const scene = options.sceneId ? await loadScene(options.sceneId) : createTestPattern();
  const grayScott = options.sceneId ? await loadGrayScott(renderer, registry, report) : null;
  const display = options.post ? await loadPostChain(renderer, registry) : createDisplayPass(renderer, registry);
  const size = renderer.getDrawingBufferSize(new Vector2());
  const stats = { particles: 0, instances: 0 };
  await scene.init({
    renderer, registry, assets, grayScott, rng: createRng(config.seed + RNG_STREAMS.scene), stats,
    warn: (message) => report.warnings.push(message), onProgress: () => undefined, nextFrame, width: size.x, height: size.y,
  });
  report.scene = scene.id;
  const state = {
    options, report, renderer, scene, grayScott, display, stats, frame: createFrame(size.x, size.y),
    target: createRenderTarget(registry, size.x, size.y), measureLuma: createLumaMeter(registry, renderer.domElement),
    startSeconds: startSecondsFor(options),
  };
  installLifecycle(state, registry);
  startLoop(state);
}

const options = parseOptions(window.location.search);
const report = createReport();
captureErrors(report);
run(options, report).catch((error) => {
  report.consoleErrors.push(error.message);
  publishReport(report, true);
});
