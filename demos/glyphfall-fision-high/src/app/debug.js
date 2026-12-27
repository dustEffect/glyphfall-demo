// Debug reporter: the only writer of window.__DEMO__ (C:31-34). Captures console and GLSL errors,
// sums frame counts, measures frame luma and, with ?debug=1, mirrors the JSON into pre#demo-report.
import { config } from '../core/config.js';
import { acts } from '../core/timeline.js';

/** Rec. 709 luma weights over RGBA bytes, for frameMeanLuma. */
const LUMA_WEIGHTS = Object.freeze([0.2126, 0.7152, 0.0722]);
const RGBA_STRIDE = 4;
const MAX_BYTE = 255;
/** Sample each grid cell at its centre. */
const PIXEL_CENTER = 0.5;

/** @returns {object} A fresh report in the window.__DEMO__ shape of ARCHITECTURE.md section 3. */
function createReport() {
  return {
    ready: false, glslErrors: [], consoleErrors: [], warnings: [],
    counts: { particles: 0, instances: 0, drawCalls: 0, triangles: 0, textures: 0, geometries: 0 },
    act: 0, scene: '', t: 0, bands: { low: 0, mid: 0, high: 0 }, fps: 0, renderScale: 1, frameMeanLuma: 0,
  };
}

/** Routes console.error, uncaught errors and unhandled rejections into report.consoleErrors. */
function captureConsole(report) {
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

/** Fills glslErrors from the program and shader info logs when three reports a failed compile. */
function captureShaderErrors(renderer, report) {
  renderer.debug.onShaderError = (gl, program, vertexShader, fragmentShader) => {
    const logs = [gl.getProgramInfoLog(program), gl.getShaderInfoLog(vertexShader), gl.getShaderInfoLog(fragmentShader)];
    report.glslErrors.push(logs.filter(Boolean).join('\n').trim());
  };
}

/**
 * Mean luma (0..1) of the final image over a 16x9 grid of screen pixels (C:34), read with
 * gl.readPixels into one preallocated Uint8Array (zero allocation, C:26). Must run in the same
 * task as the frame's draw, before the browser clears the drawing buffer.
 */
function createLumaMeter(renderer) {
  const { lumaWidth: width, lumaHeight: height } = config.debug;
  const gl = renderer.getContext();
  const pixels = new Uint8Array(width * height * RGBA_STRIDE);
  return function measureLuma() {
    renderer.setRenderTarget(null);
    for (let row = 0; row < height; row += 1) {
      const y = Math.floor(((row + PIXEL_CENTER) / height) * gl.drawingBufferHeight);
      for (let column = 0; column < width; column += 1) {
        const x = Math.floor(((column + PIXEL_CENTER) / width) * gl.drawingBufferWidth);
        gl.readPixels(x, y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixels, (row * width + column) * RGBA_STRIDE);
      }
    }
    let sum = 0;
    for (let offset = 0; offset < pixels.length; offset += RGBA_STRIDE) {
      sum += LUMA_WEIGHTS[0] * pixels[offset] + LUMA_WEIGHTS[1] * pixels[offset + 1] + LUMA_WEIGHTS[2] * pixels[offset + 2];
    }
    return sum / (MAX_BYTE * width * height);
  };
}

/** Copies the frame, the summed renderer counts and the scene stats into the report. */
function fillReport(report, renderer, frame, stats) {
  const { render, memory } = renderer.info;
  const { counts, bands } = report;
  counts.particles = stats.particles;
  counts.instances = stats.instances;
  counts.drawCalls = render.calls;
  counts.triangles = render.triangles;
  counts.textures = memory.textures;
  counts.geometries = memory.geometries;
  bands.low = frame.features.low;
  bands.mid = frame.features.mid;
  bands.high = frame.features.high;
  report.act = frame.actIndex + 1;
  report.scene = acts[frame.actIndex].scene;
  report.t = frame.timeSeconds;
  report.renderScale = frame.renderScale;
}

/**
 * Creates the reporter. window.__DEMO__ always exists; pre#demo-report and the READY title only
 * with ?debug=1 (C:32).
 * @param {{ renderer: import('three').WebGLRenderer, enabled: boolean,
 *   reportElement: HTMLElement | null }} options enabled is ?debug=1.
 * @returns {{ install: () => void, warn: (message: string) => void, fail: (message: string) => void,
 *   update: (frame: object, stats: { particles: number, instances: number }, deltaSeconds: number) => void }}
 *   install wires error capture; warn adds an auto-reduction note; fail records a startup error and
 *   publishes at once; update runs after each frame's draw and publishes once per
 *   config.debug.reportIntervalSeconds (deltaSeconds is the frame time in seconds), never from a
 *   seek frame; the first steady frame marks the report ready.
 */
export function createDebugReporter({ renderer, enabled, reportElement }) {
  const report = createReport();
  const sampleWindow = { seconds: 0, frames: 0 };
  let measureLuma = null;
  function publish() {
    window.__DEMO__ = report;
    if (!enabled || !reportElement) return;
    reportElement.textContent = JSON.stringify(report);
    if (report.ready) document.title = 'READY';
  }
  return {
    install() {
      captureConsole(report);
      captureShaderErrors(renderer, report);
      measureLuma = createLumaMeter(renderer);
      publish();
    },
    warn: (message) => report.warnings.push(message),
    fail(message) {
      report.consoleErrors.push(message);
      publish();
    },
    update(frame, stats, deltaSeconds) {
      sampleWindow.seconds += deltaSeconds;
      sampleWindow.frames += 1;
      // A seek frame replays simulations in one go: its counts are not a frame of the demo.
      if (frame.seeked) return;
      if (report.ready && sampleWindow.seconds < config.debug.reportIntervalSeconds) return;
      fillReport(report, renderer, frame, stats);
      report.fps = sampleWindow.seconds > 0 ? sampleWindow.frames / sampleWindow.seconds : 0;
      report.frameMeanLuma = measureLuma();
      report.ready = true;
      sampleWindow.seconds = 0;
      sampleWindow.frames = 0;
      publish();
    },
  };
}
