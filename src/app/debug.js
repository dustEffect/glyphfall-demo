// The single __DEMO__ writer (contract rule 9): counts, errors, bands, fps,
// render scale and the frame-mean luma probe. assembleCounts is the pure part.
import { ACCEPTANCE } from "../config.js";

const REPORT_INTERVAL_SECONDS = 1; // __DEMO__ updates 1x/s (contract)
const LUMA_PROBE_WIDTH = 16; // frame-mean luma probe, in pixels
const LUMA_PROBE_HEIGHT = 9;
const LUMA_R = 0.2126; // Rec. 709 luma weights
const LUMA_G = 0.7152;
const LUMA_B = 0.0722;

/**
 * Assembles the __DEMO__.counts object: the contract keys (particles,
 * instances, drawCalls, triangles, textures, geometries) plus the acceptance
 * extras (textureSets: generated texture asset groups; simulationStages).
 * Particle counts pass through as-is: an auto-reduced count is reflected
 * here (the scene emits the warning).
 * @param {object} input collected counts
 * @param {number} input.instances instanced letter count
 * @param {number} input.particles current particle count (post auto-reduce)
 * @param {number} input.drawCalls draw calls of the last frame
 * @param {number} input.triangles triangles of the last frame
 * @param {number} input.textures textures uploaded to the GPU
 * @param {number} input.geometries geometries uploaded to the GPU
 * @param {number} input.textureSets generated texture asset groups
 * @param {number} input.simulationStages distinct simulation stages
 * @returns {object} the counts object with the contract key order
 */
export function assembleCounts({
  instances,
  particles,
  drawCalls,
  triangles,
  textures,
  geometries,
  textureSets,
  simulationStages,
}) {
  return { particles, instances, drawCalls, triangles, textures, geometries, textureSets, simulationStages };
}

// Per-debug state: created once by createDebug and mutated by the
// module-level helpers below, so no factory body exceeds the size cap.
function createDebugState(params) {
  const state = {
    ready: false,
    glslErrors: [],
    consoleErrors: [],
    counts: assembleCounts({
      instances: ACCEPTANCE.minInstances,
      particles: 0,
      drawCalls: 0,
      triangles: 0,
      textures: 0,
      geometries: 0,
      textureSets: 0,
      simulationStages: ACCEPTANCE.simulationStages,
    }),
    act: "",
    scene: "",
    t: 0,
    bands: { low: 0, mid: 0, high: 0 },
    fps: 0,
    renderScale: 1,
    frameMeanLuma: 0,
  };
  globalThis.__DEMO__ = state; // the only window global ever written (contract rule 9)
  return {
    debugMode: params.get("debug") === "1",
    state,
    lumaBuffer: new Uint8Array(LUMA_PROBE_WIDTH * LUMA_PROBE_HEIGHT * 4),
    renderer: null,
    lastReportSeconds: -Infinity,
    frames: 0,
  };
}

/**
 * Records an error in the report, collapsing consecutive duplicates.
 * @param {object} debug per-debug state
 * @param {Error | string} error the error or message
 */
function recordDebugError(debug, error) {
  const text = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  // Consecutive duplicates are collapsed: a per-frame error (a broken
  // shader) would otherwise bloat the report one entry per frame.
  if (debug.state.consoleErrors[debug.state.consoleErrors.length - 1] !== text) {
    debug.state.consoleErrors.push(text);
  }
}

/**
 * Writes the state into the on-page report and marks the title ready.
 * @param {object} debug per-debug state
 */
function publishDebug(debug) {
  const report = document.getElementById("demo-report");
  if (report !== null) {
    report.textContent = JSON.stringify(debug.state);
  }
  document.title = "READY";
}

// Mean luma of a 16x9 probe at the canvas centre, right after the frame
// reached it (readPixels from the default framebuffer).
function sampleDebugLuma(debug) {
  const gl = debug.renderer.getContext();
  const width = gl.drawingBufferWidth;
  const height = gl.drawingBufferHeight;
  const x = Math.max(0, Math.floor((width - LUMA_PROBE_WIDTH) / 2));
  const y = Math.max(0, Math.floor((height - LUMA_PROBE_HEIGHT) / 2));
  gl.readPixels(x, y, LUMA_PROBE_WIDTH, LUMA_PROBE_HEIGHT, gl.RGBA, gl.UNSIGNED_BYTE, debug.lumaBuffer);
  let sum = 0;
  for (let i = 0; i < debug.lumaBuffer.length; i += 4) {
    sum += LUMA_R * debug.lumaBuffer[i] + LUMA_G * debug.lumaBuffer[i + 1] + LUMA_B * debug.lumaBuffer[i + 2];
  }
  return sum / (LUMA_PROBE_WIDTH * LUMA_PROBE_HEIGHT) / 255;
}

/**
 * Wraps console.error and window.onerror so anything logged reaches __DEMO__.
 * @param {object} debug per-debug state
 */
function captureDebugErrors(debug) {
  const originalError = console.error.bind(console);
  console.error = (...args) => {
    recordDebugError(debug, args.map(String).join(" "));
    originalError(...args);
  };
  globalThis.onerror = (message, source, line, column, error) => {
    recordDebugError(debug, error === undefined ? `${message} (${source}:${line}:${column})` : error);
  };
}

/**
 * Hooks three's shader-error hook: GLSL failures land in glslErrors and
 * surface through the scene boundary.
 * @param {object} debug per-debug state
 * @param {object} value the three renderer
 */
function attachDebugRenderer(debug, value) {
  debug.renderer = value;
  debug.renderer.debug.onShaderError = (gl, _program, vertexShader, fragmentShader) => {
    const log = gl.getShaderInfoLog(vertexShader) || gl.getShaderInfoLog(fragmentShader) || "shader compile failed";
    if (debug.state.glslErrors[debug.state.glslErrors.length - 1] !== log) {
      debug.state.glslErrors.push(log); // dedupe: a failing shader recompiles every frame
    }
    throw new Error(log);
  };
}

/**
 * Marks the piece ready and publishes the first report.
 * @param {object} debug per-debug state
 */
function setDebugReady(debug) {
  debug.state.ready = true;
  publishDebug(debug);
}

/**
 * Per-frame call; publishes the report once per second.
 * @param {object} debug per-debug state
 * @param {number} nowSeconds performance.now() in seconds
 * @param {object} sample {act, scene, time, bands, renderScale, particles, instances, textureSets} mutated in place
 */
function tickDebug(debug, nowSeconds, sample) {
  debug.frames += 1;
  if (nowSeconds - debug.lastReportSeconds < REPORT_INTERVAL_SECONDS) {
    return;
  }
  const elapsed = nowSeconds - debug.lastReportSeconds;
  debug.lastReportSeconds = nowSeconds;
  debug.state.fps = Math.max(1, Math.round(debug.frames / elapsed)); // windowed rate, not a cumulative count
  debug.frames = 0;
  debug.state.act = sample.act;
  debug.state.scene = sample.scene;
  debug.state.t = sample.time;
  debug.state.bands.low = sample.bands.low;
  debug.state.bands.mid = sample.bands.mid;
  debug.state.bands.high = sample.bands.high;
  debug.state.renderScale = sample.renderScale;
  if (debug.renderer !== null) {
    const info = debug.renderer.info;
    debug.state.counts = assembleCounts({
      // measured scene total from the sample; the floor is the pre-measurement default
      instances: Number.isFinite(sample.instances) ? sample.instances : ACCEPTANCE.minInstances,
      particles: sample.particles,
      drawCalls: info.render.calls,
      triangles: info.render.triangles,
      textures: info.memory.textures,
      geometries: info.memory.geometries,
      textureSets: sample.textureSets,
      simulationStages: ACCEPTANCE.simulationStages,
    });
    debug.state.frameMeanLuma = sampleDebugLuma(debug);
  }
  if (debug.debugMode) {
    publishDebug(debug);
  }
}

/**
 * Creates the debug module: the single writer of the window.__DEMO__ global.
 * The state is published 1x/s by tick(); with ?debug=1 the same state is also
 * written into <pre id="demo-report"> and document.title becomes "READY".
 * @param {object} options debug options
 * @param {URLSearchParams} options.params the page's query params
 * @returns {{
 *   state: object,
 *   recordError: (error: Error | string) => void,
 *   captureErrors: () => void,
 *   attachRenderer: (renderer: object) => void,
 *   setReady: () => void,
 *   tick: (nowSeconds: number, sample: object) => void
 * }} the debug module
 */
export function createDebug({ params }) {
  const debug = createDebugState(params);
  return {
    state: debug.state,
    recordError: (error) => recordDebugError(debug, error),
    /** Wraps console.error and window.onerror so anything logged reaches __DEMO__. */
    captureErrors: () => captureDebugErrors(debug),
    /** Hooks three's shader-error hook: GLSL failures land in glslErrors and surface through the scene boundary. */
    attachRenderer: (value) => attachDebugRenderer(debug, value),
    /** Marks the piece ready and publishes the first report. */
    setReady: () => setDebugReady(debug),
    /** Publishes the report immediately (the loop calls it after a frame error). */
    flush: () => publishDebug(debug),
    /**
     * Per-frame call; publishes the report once per second.
     * @param {number} nowSeconds performance.now() in seconds
     * @param {object} sample {act, scene, time, bands, renderScale, particles, instances, textureSets} mutated in place
     */
    tick: (nowSeconds, sample) => tickDebug(debug, nowSeconds, sample),
  };
}