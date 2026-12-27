/**
 * The single writer of window.__DEMO__ (contract auto-verification rule):
 * the ready flag, the console and GLSL error lists, the counts (particles,
 * instances, draw calls, triangles, textures, geometries and the four
 * simulation stages), act/scene/t/bands, fps, render scale, and the
 * frameMeanLuma from a 16x9 preallocated readback of the final frame,
 * updated 1x/s. For the headless dump-dom it writes
 * JSON.stringify(window.__DEMO__) into <pre id="demo-report"> and sets
 * document.title = "READY". The pure helpers (readback region, mean
 * luma) run under node:test; the DOM surface is created by install(),
 * which also arms the ?debug virtual-time rAF twin (the headless
 * virtual-time harness cannot render without a frame pump).
 */
import {
  DEBUG_INTERVAL_MS,
  LUMA_READBACK_HEIGHT,
  LUMA_READBACK_WIDTH,
  LETTER_COUNT,
} from '../core/config.js';

/** BT.709 luma weights: the standard weights for sRGB channels. */
const LUMA_WEIGHT_R = 0.2126;
const LUMA_WEIGHT_G = 0.7152;
const LUMA_WEIGHT_B = 0.0722;

/** Most console/GLSL errors the report keeps: enough to diagnose, bounded. */
const MAX_RECORDED_ERRORS = 20;

/** Twin timer interval in ms (16): one nominal frame at 60 Hz. */
const FRAME_TWIN_INTERVAL_MS = 16;

/**
 * The luma readback window inside the drawing buffer: the centered
 * 16x9 rectangle the 1x/s luma sample reads, clamped to the buffer.
 *
 * @param {number} bufferWidth Drawing buffer width in texels
 * @param {number} bufferHeight Drawing buffer height in texels
 * @returns {{ x: number, y: number, width: number, height: number, byteLength: number }}
 *   readPixels parameters plus the scratch byte length (RGBA).
 */
export function lumaReadbackRegion(bufferWidth, bufferHeight) {
  const x = Math.max(0, (bufferWidth - LUMA_READBACK_WIDTH) >> 1);
  const y = Math.max(0, (bufferHeight - LUMA_READBACK_HEIGHT) >> 1);
  return {
    x,
    y,
    width: LUMA_READBACK_WIDTH,
    height: LUMA_READBACK_HEIGHT,
    byteLength: LUMA_READBACK_WIDTH * LUMA_READBACK_HEIGHT * 4,
  };
}

/**
 * Mean luma of an RGBA byte sample in 0..1 (BT.709 weights), averaged
 * over `pixels` pixels of the preallocated scratch.
 *
 * @param {Uint8Array} data RGBA bytes (4 per pixel), the readback scratch
 * @param {number} pixels Number of pixels the scratch currently holds
 * @returns {number} Mean luma in [0, 1]
 */
export function computeMeanLuma(data, pixels) {
  let sum = 0;
  for (let pixel = 0; pixel < pixels; pixel += 1) {
    const offset = pixel * 4;
    sum +=
      LUMA_WEIGHT_R * data[offset] +
      LUMA_WEIGHT_G * data[offset + 1] +
      LUMA_WEIGHT_B * data[offset + 2];
  }
  return sum / (pixels * 255);
}

/**
 * Create the debug surface. `install()` owns the window property, the
 * error capture, the report <pre> and the renderer shader-error hook;
 * the controller feeds it noteFrame(stampMs, frameMs) once per frame and
 * markReady() on the first rendered frame.
 *
 * @param {{
 *   renderer: object,
 *   features: object,
 *   frame: object,
 *   scenes: Record<string, object>,
 *   hud: object,
 *   scaler: { scale: number },
 * }} options The injected collaborators (contract rule 2).
 * @returns {{
 *   install: () => void,
 *   setStarted: (started: boolean) => void,
 *   setBufferSize: (width: number, height: number) => void,
 *   noteFrame: (stampMs: number) => void,
 *   markReady: () => void,
 *   dispose: () => void,
 * }}
 */
function buildDemoObject(consoleErrors, glslErrors, stages) {
  return {
    ready: false,
    glslErrors,
    consoleErrors,
    counts: {
      particles: 0,
      instances: LETTER_COUNT,
      drawCalls: 0,
      triangles: 0,
      textures: 0,
      geometries: 0,
      stages,
    },
    act: null,
    scene: null,
    t: 0,
    bands: { low: 0, mid: 0, high: 0 },
    fps: 0,
    renderScale: 1,
    frameMeanLuma: 0,
  };
}

// The preallocated surface record: the injected collaborators plus the
// scratch, the error lists, the stages flags and the demo object that
// the steps read and write.
function createDebugState({ renderer, features, frame, scenes, hud, scaler }) {
  const gl = renderer.getContext();
  const scratch = new Uint8Array(LUMA_READBACK_WIDTH * LUMA_READBACK_HEIGHT * 4);
  const consoleErrors = [];
  const glslErrors = [];
  const stages = {
    letters: false,
    attractors: false,
    feedback: false,
    'gray-scott': false,
  };
  const demo = buildDemoObject(consoleErrors, glslErrors, stages);
  return {
    renderer, features, frame, scenes, hud, scaler,
    gl, scratch, consoleErrors, glslErrors, stages, demo,
    bufferWidth: 0,
    bufferHeight: 0,
    ready: false,
    frameCount: 0,
    lastStamp: null,
    reportElement: null,
    originalConsoleError: null,
  };
}

function recordError(state, message) {
  if (state.consoleErrors.length < MAX_RECORDED_ERRORS) state.consoleErrors.push(message);
}

function shaderErrorReport(glContext, program, vertexShader, fragmentShader) {
  const parts = [
    `Program Info Log: ${glContext.getProgramInfoLog(program)}`.trim(),
    `Vertex Info Log: ${glContext.getShaderInfoLog(vertexShader)}`.trim(),
    `Fragment Info Log: ${glContext.getShaderInfoLog(fragmentShader)}`.trim(),
  ];
  return parts.join('\n');
}

function installFrameTwin() {
  // The check harness boots headless Chrome with --virtual-time-budget,
  // where requestAnimationFrame ticks exactly once and never again while
  // timers keep firing. With the debug flag set, every rAF gets a 16 ms
  // timer twin: in a real browser the rAF wins and clears the twin, under
  // virtual time the twin drives the frame. Viewers without ?debug=1 keep
  // the untouched rAF path (no per-frame extra work).
  if (!new URLSearchParams(window.location.search).has('debug')) return;
  const nativeRequestAnimationFrame = window.requestAnimationFrame.bind(window);
  window.requestAnimationFrame = (callback) => {
    const frame = nativeRequestAnimationFrame(() => {
      window.clearTimeout(twin);
      callback(performance.now());
    });
    const twin = window.setTimeout(() => {
      window.cancelAnimationFrame(frame);
      callback(performance.now());
    }, FRAME_TWIN_INTERVAL_MS);
    return frame;
  };
}

// The install step: the ?debug rAF twin, the error capture and the
// report <pre>, and the renderer shader-error hook.
function install(state) {
  installFrameTwin();
  state.originalConsoleError = console.error;
  console.error = (...args) => {
    recordError(state, args.map((arg) => (typeof arg === 'string' ? arg : String(arg))).join(' '));
    state.originalConsoleError(...args);
  };
  window.addEventListener('error', (event) => {
    recordError(state, event.message || 'uncaught error');
  });
  // The hook skips three's default console.error, so route the report
  // through the wrapped error to keep humans and the capture in sync.
  state.renderer.debug.onShaderError = (glContext, program, vertexShader, fragmentShader) => {
    const report = shaderErrorReport(glContext, program, vertexShader, fragmentShader);
    state.glslErrors.push(report);
    console.error(report);
  };
  state.reportElement = document.createElement('pre');
  state.reportElement.id = 'demo-report';
  state.reportElement.style.display = 'none';
  document.body.appendChild(state.reportElement);
}

function setStarted(state, value) {
  // Act 1 (CPU letter physics) and Act 4 (GPU Gray-Scott) exist from
  // startup; the attractor stages switch on with the Act 3 simulation.
  state.stages.letters = value;
  state.stages['gray-scott'] = value;
}

function setBufferSize(state, width, height) {
  state.bufferWidth = width;
  state.bufferHeight = height;
}

// Called by the controller right after the final pass hit the canvas,
// so the drawing buffer still holds the rendered frame.
function sampleFrameLuma(state) {
  if (state.bufferWidth < LUMA_READBACK_WIDTH || state.bufferHeight < LUMA_READBACK_HEIGHT) {
    state.demo.frameMeanLuma = 0;
    return;
  }
  const region = lumaReadbackRegion(state.bufferWidth, state.bufferHeight);
  state.gl.readPixels(region.x, region.y, region.width, region.height, state.gl.RGBA, state.gl.UNSIGNED_BYTE, state.scratch);
  state.demo.frameMeanLuma = computeMeanLuma(state.scratch, region.width * region.height);
}

function updateReport(state) {
  state.demo.t = Math.round(state.frame.time * 100) / 100;
  state.demo.act = state.frame.act ? state.frame.act.id : null;
  state.demo.scene = state.frame.act ? state.frame.act.scene : null;
  state.demo.bands.low = state.features.low;
  state.demo.bands.mid = state.features.mid;
  state.demo.bands.high = state.features.high;
  state.demo.renderScale = state.scaler.scale;

  const attractorsScene = state.scenes['attractors'];
  const simulationLive = Boolean(attractorsScene && attractorsScene.simulation);
  state.stages.attractors = simulationLive;
  state.stages.feedback = simulationLive; // the trail ping-pong lives in the simulation
  state.demo.counts.particles = attractorsScene ? attractorsScene.particleCount : 0;
  state.demo.counts.drawCalls = state.renderer.info.render.calls;
  state.demo.counts.triangles = state.renderer.info.render.triangles;
  state.demo.counts.textures = state.renderer.info.memory.textures;
  state.demo.counts.geometries = state.renderer.info.memory.geometries;

  if (state.reportElement) state.reportElement.textContent = JSON.stringify(state.demo);
}

function noteFrame(state, stampMs) {
  state.frameCount += 1;
  if (state.lastStamp === null) {
    state.lastStamp = stampMs;
    return;
  }
  const elapsedMs = stampMs - state.lastStamp;
  if (elapsedMs < DEBUG_INTERVAL_MS) return;
  state.demo.fps = Math.round((state.frameCount * 1000) / elapsedMs);
  state.frameCount = 0;
  state.lastStamp = stampMs;
  sampleFrameLuma(state);
  updateReport(state);
  if (state.hud.setFps) state.hud.setFps(state.demo.fps);
}

function markReady(state) {
  if (state.ready) return;
  state.ready = true;
  state.demo.ready = true;
  document.title = 'READY';
  updateReport(state);
}

function disposeDebug(state) {
  if (state.originalConsoleError) console.error = state.originalConsoleError;
  if (state.reportElement) state.reportElement.remove();
}

export function createDebugSurface({ renderer, features, frame, scenes, hud, scaler }) {
  const state = createDebugState({ renderer, features, frame, scenes, hud, scaler });
  window.__DEMO__ = state.demo; // the only property on window, written only here
  return {
    install: () => install(state),
    setStarted: (value) => setStarted(state, value),
    setBufferSize: (width, height) => setBufferSize(state, width, height),
    noteFrame: (stampMs) => noteFrame(state, stampMs),
    markReady: () => markReady(state),
    dispose: () => disposeDebug(state),
  };
}
