// WebGL2 renderer factory: the only place that creates the GL context and
// the only place that changes the renderer size; outputColorSpace is postfx's.

import * as THREE from 'three';
import { createResolutionScaler } from '../core/scaler.js';

/**
 * Creates the WebGL2 renderer on a canvas appended to `host`.
 * @param {HTMLElement} host Container element for the canvas.
 * @param {object} config Project CONFIG (uses maxPixelRatio).
 * @returns {{renderer: THREE.WebGLRenderer, canvas: HTMLCanvasElement,
 *   resize: (width: number, height: number) => void,
 *   tickFrame: (dtSeconds: number) => boolean,
 *   getRenderScale: () => number}} Renderer API; `resize` is the single
 *   place that changes the renderer size; `tickFrame` feeds the resolution
 *   scaler one frame and returns true when the scale changed.
 * @throws {Error} When a WebGL2 context cannot be created (the loader
 *   overlay shows the message; never a white screen).
 */
export function createRenderer(host, config) {
  const canvas = document.createElement('canvas');
  host.appendChild(canvas);

  const context = canvas.getContext('webgl2', {
    alpha: false,
    depth: true,
    stencil: false,
    antialias: false, // postfx owns image quality (T3)
    powerPreference: 'high-performance',
  });
  if (!context) {
    throw new Error('WebGL2 is not available in this browser');
  }

  const renderer = new THREE.WebGLRenderer({ canvas, context, antialias: false });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, config.maxPixelRatio));
  // main.js resets info once per frame so __DEMO__ counts describe exactly
  // one frame instead of the last render call only.
  renderer.info.autoReset = false;

  /**
   * Resizes the renderer drawing buffer; CSS owns the display size.
   * @param {number} width CSS pixels.
   * @param {number} height CSS pixels.
   */
  function resize(width, height) {
    renderer.setSize(width, height, false);
  }

  // Dynamic resolution scaler (contract UI section): the pure decision is
  // core/scaler.js; here we only feed it and report changes.
  const scaler = createResolutionScaler(config.frameTime);
  let lastScale = 1;

  /**
   * Feeds one frame to the scaler.
   * @param {number} dtSeconds Frame duration in seconds (clamped by main).
   * @returns {boolean} True when the render scale changed this frame.
   */
  function tickFrame(dtSeconds) {
    const scale = scaler.update(dtSeconds * 1000, dtSeconds);
    const changed = scale !== lastScale;
    lastScale = scale;
    return changed;
  }

  /**
   * Current render scale (debug.js fills __DEMO__.renderScale from it).
   * @returns {number} 0.6..1.0.
   */
  function getRenderScale() {
    return scaler.scale;
  }

  return { renderer, canvas, resize, tickFrame, getRenderScale };
}