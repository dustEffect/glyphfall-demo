// Single writer of window.__DEMO__ (the only window property): the report,
// console/GLSL error capture and the 16x9 frameMeanLuma sample.

import * as THREE from 'three';
import { CONFIG } from '../core/config.js';

/**
 * Captures console.error and window error events into report.consoleErrors
 * while keeping the original behaviors (original console.error, default
 * browser error handling).
 * @param {object} report The __DEMO__ report object.
 */
function captureConsoleErrors(report) {
  const nativeConsoleError = console.error.bind(console);
  console.error = function capturedConsoleError(...args) {
    report.consoleErrors.push(args.map(String).join(' '));
    nativeConsoleError(...args);
  };
  window.addEventListener('error', (event) => {
    report.consoleErrors.push(String(event.message));
    // No preventDefault: the browser keeps its default behavior.
  });
}

/**
 * Routes GLSL compile/link failures into report.glslErrors. Three calls
 * this instead of its default console.error, so the default reporting is
 * re-issued here to keep the original behavior visible.
 * @param {THREE.WebGLRenderer} renderer The three renderer.
 * @param {object} report The __DEMO__ report object.
 */
function captureShaderErrors(renderer, report) {
  renderer.debug.onShaderError = (gl, program, vertexShader, fragmentShader) => {
    const vertexLog = gl.getShaderInfoLog(vertexShader) || '';
    const fragmentLog = gl.getShaderInfoLog(fragmentShader) || '';
    report.glslErrors.push((vertexLog + '\n' + fragmentLog).trim());
    console.error('ABYSS shader error:\n' + vertexLog + '\n' + fragmentLog);
  };
}

// D9 luma sampling: readPixels from a HalfFloat FBO is INVALID_OPERATION on
// the ANGLE/SwiftShader stack (verified with a probe: error 1282 for both
// Float16Array and Float32Array buffers), so the mean luma is read from a
// small 8-bit target instead. T3 points the sampler at the postfx output RT
// (UnsignedByteType, per D9/D17): the copy target is only the readback.
const LUMA_COPY_VERTEX = /* glsl */ `
uniform vec2 uRegionScale;
varying vec2 vUv;
void main() {
  vUv = vec2(0.5) + (uv - 0.5) * uRegionScale;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const LUMA_COPY_FRAGMENT = /* glsl */ `
uniform sampler2D uSource;
varying vec2 vUv;
void main() {
  gl_FragColor = texture2D(uSource, vUv);
}
`;

/**
 * Builds the 16x9 mean-luma sampler (decision D9, 8-bit read path).
 * @param {THREE.WebGLRenderer} renderer The three renderer.
 * @param {object} sceneManager Scene manager (owns the scene target).
 * @param {object} registry Resource registry (disposes the luma target).
 * @returns {() => number} Sampler; 0 when no source target exists yet.
 */
function createLumaSampler(renderer, sceneManager, registry) {
  const lumaWidth = CONFIG.debug.lumaWidth;
  const lumaHeight = CONFIG.debug.lumaHeight;
  const weightR = CONFIG.debug.lumaWeights[0];
  const weightG = CONFIG.debug.lumaWeights[1];
  const weightB = CONFIG.debug.lumaWeights[2];
  // Preallocated once (contract: zero per-frame allocations).
  const buffer = new Uint8Array(lumaWidth * lumaHeight * 4);

  const target = registry.register(new THREE.WebGLRenderTarget(lumaWidth, lumaHeight, {
    minFilter: THREE.NearestFilter,
    magFilter: THREE.NearestFilter,
  }));
  const material = registry.register(new THREE.ShaderMaterial({
    uniforms: {
      uSource: { value: null },
      uRegionScale: { value: new THREE.Vector2(1, 1) },
    },
    vertexShader: LUMA_COPY_VERTEX,
    fragmentShader: LUMA_COPY_FRAGMENT,
    depthTest: false,
    depthWrite: false,
  }));
  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const quad = new THREE.Mesh(registry.register(new THREE.PlaneGeometry(2, 2)), material);
  quad.frustumCulled = false;
  scene.add(quad);

  return function sampleFrameMeanLuma() {
    const source = sceneManager.output; // postfx output RT (D17: 8-bit)
    if (!source) return 0;
    material.uniforms.uSource.value = source.texture;
    material.uniforms.uRegionScale.value.set(
      lumaWidth / source.width, lumaHeight / source.height);
    renderer.setRenderTarget(target);
    renderer.render(scene, camera);
    renderer.setRenderTarget(null);
    renderer.readRenderTargetPixels(target, 0, 0, lumaWidth, lumaHeight, buffer);
    let sum = 0;
    for (let pixel = 0; pixel < lumaWidth * lumaHeight; pixel += 1) {
      const base = pixel * 4;
      sum += weightR * buffer[base] + weightG * buffer[base + 1]
        + weightB * buffer[base + 2];
    }
    return Math.min(1, sum / (255 * lumaWidth * lumaHeight));
  };
}

/**
 * Creates the debug module and installs window.__DEMO__ immediately.
 * @param {object} deps {registry, sceneManager}.
 * @param {object} deps.registry Resource registry (acceptance counters).
 * @param {object} deps.sceneManager Scene manager (scene target for luma).
 * @returns {{tick: (frame: object) => void,
 *   attachRenderer: (renderer: object) => void, report: object}} Debug API.
 */
export function createDebug({ registry, sceneManager }) {
  const debugMode = new URLSearchParams(window.location.search).get('debug') === '1';

  const report = {
    ready: false,
    glslErrors: [],
    consoleErrors: [],
    counts: {
      particles: 0, instances: 0, drawCalls: 0, triangles: 0, textures: 0, geometries: 0,
    },
    act: 0,
    scene: '',
    t: 0,
    bands: { low: 0, mid: 0, high: 0 },
    fps: 0,
    renderScale: 1.0, // T3 owns the dynamic resolution scaler
    frameMeanLuma: 0,
  };
  window.__DEMO__ = report; // single writer, single window property

  captureConsoleErrors(report);

  let renderer = null;
  let sampleFrameMeanLuma = () => 0;
  let framesSinceSample = 0;
  let secondsSinceSample = 0;

  /**
   * Wires renderer-dependent capture once the renderer exists (loader task).
   * @param {THREE.WebGLRenderer} threeRenderer The three renderer.
   */
  function attachRenderer(threeRenderer) {
    renderer = threeRenderer;
    captureShaderErrors(renderer, report);
    sampleFrameMeanLuma = createLumaSampler(renderer, sceneManager, registry);
  }

  function sampleCounts() {
    report.counts.particles = registry.particleCount;
    report.counts.instances = registry.instanceCount;
    report.counts.drawCalls = renderer.info.render.calls;
    report.counts.triangles = renderer.info.render.triangles;
    report.counts.textures = renderer.info.memory.textures;
    report.counts.geometries = renderer.info.memory.geometries;
    report.fps = framesSinceSample; // frames counted in the last second
    framesSinceSample = 0;
    secondsSinceSample = 0;
  }

  function syncFrameFields(frame) {
    report.act = frame.act ? frame.act.number : 0;
    report.scene = frame.sceneId;
    report.t = frame.t;
    report.renderScale = sceneManager.getRenderScale();
    report.bands.low = frame.features.low;
    report.bands.mid = frame.features.mid;
    report.bands.high = frame.features.high;
  }

  function writeReport() {
    if (!debugMode) return;
    const pre = document.getElementById('demo-report');
    if (pre) pre.textContent = JSON.stringify(report);
    document.title = 'READY';
  }

  /**
   * Called once per frame after render; samples and reports 1x/s. The
   * first call happens after the first full frame, which is the moment
   * ready becomes true: sample, then write the report.
   * @param {object} frame Frame context.
   */
  function tick(frame) {
    framesSinceSample += 1;
    secondsSinceSample += frame.dt;
    if (!report.ready) {
      report.ready = true;
      syncFrameFields(frame);
      sampleCounts();
      report.frameMeanLuma = sampleFrameMeanLuma();
      writeReport();
      return;
    }
    if (secondsSinceSample < CONFIG.debug.sampleIntervalSeconds) return;
    syncFrameFields(frame);
    sampleCounts();
    report.frameMeanLuma = sampleFrameMeanLuma();
    writeReport();
  }

  return { tick, attachRenderer, report };
}