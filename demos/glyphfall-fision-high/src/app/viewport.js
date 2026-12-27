// Viewport: the WebGL2 renderer, window resizing and the dynamic resolution scaler (C:21), which
// applies render scale as a pixel ratio and tells the scenes, targets and post chain the new size.
import { Vector2, WebGLRenderer } from 'three';
import { config } from '../core/config.js';
import { clampPixelRatio, createResolutionScaler } from '../core/scaler.js';

/** Milliseconds per second, for the scaler's frame times. */
const MS_PER_SECOND = 1000;

/**
 * Creates the renderer on a new canvas inside `container`. renderer.info.autoReset is off so the
 * counts of a frame are summed over every pass (S:36); the scene manager resets them per frame.
 * @param {HTMLElement} container Element the canvas is appended to.
 * @returns {WebGLRenderer}
 */
export function createRenderer(container) {
  const renderer = new WebGLRenderer({ powerPreference: 'high-performance', antialias: false });
  renderer.info.autoReset = false;
  container.appendChild(renderer.domElement);
  return renderer;
}

/**
 * Sizes the renderer to the window at pixel ratio min(devicePixelRatio, 2) times the render scale,
 * and steps the scale down or up from frame times through core/scaler.js.
 * @param {{ renderer: WebGLRenderer, onResize: (width: number, height: number, pixelRatio: number) => void }} options
 *   onResize gets the drawing-buffer size in pixels and the CSS-to-device pixel ratio.
 * @returns {{ width: number, height: number, renderScale: number, apply: () => void,
 *   sample: (deltaSeconds: number) => void }} The viewport is sized (and onResize called) once at
 *   creation; apply re-sizes everything now (window resize); sample feeds one frame time in seconds and re-sizes only when the scale moves.
 */
export function createViewport({ renderer, onResize }) {
  const scaler = createResolutionScaler(config.scaler);
  const size = new Vector2();
  const viewport = {
    width: 1, height: 1, renderScale: scaler.scale,
    apply() {
      const pixelRatio = clampPixelRatio(window.devicePixelRatio, config.scaler.maxPixelRatio);
      renderer.setPixelRatio(pixelRatio * viewport.renderScale);
      renderer.setSize(window.innerWidth, window.innerHeight);
      renderer.getDrawingBufferSize(size);
      viewport.width = size.x;
      viewport.height = size.y;
      onResize(size.x, size.y, pixelRatio);
    },
    sample(deltaSeconds) {
      if (deltaSeconds <= 0) return;
      const scale = scaler.sample(deltaSeconds * MS_PER_SECOND, deltaSeconds);
      if (scale === viewport.renderScale) return;
      viewport.renderScale = scale;
      viewport.apply();
    },
  };
  window.addEventListener('resize', () => viewport.apply());
  viewport.apply();
  return viewport;
}
