/**
 * The shared WebGL2 renderer foundation: renderer creation, HalfFloatType
 * HDR render targets (resized together), and max anisotropy from the
 * renderer capabilities. THREE is injected, never imported.
 */
import { PIXEL_RATIO_MAX } from '../core/config.js';

/**
 * Create the WebGL2 renderer on an explicitly acquired context, with the
 * pixel ratio capped at PIXEL_RATIO_MAX.
 * @param {{ THREE: object, canvas: HTMLCanvasElement, width: number, height: number, pixelRatio?: number }} options
 *   The injected three.js namespace, the canvas, and the CSS-pixel size.
 * @returns {object} The initialized THREE.WebGLRenderer.
 */
export function createRenderer({ THREE, canvas, width, height, pixelRatio = 1 }) {
  let context;
  try {
    context = canvas.getContext('webgl2');
  } catch (cause) {
    throw new Error('Unable to initialize the WebGL2 context.', { cause });
  }
  if (!context) throw new Error('WebGL2 is required but is not available.');

  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, context });
  } catch (cause) {
    throw new Error('Unable to initialize the WebGL2 renderer.', { cause });
  }
  renderer.setPixelRatio(Math.min(pixelRatio, PIXEL_RATIO_MAX));
  renderer.setSize(width, height, false);
  return renderer;
}

/**
 * @param {object} renderer A THREE.WebGLRenderer.
 * @returns {number} renderer.capabilities.getMaxAnisotropy().
 */
export function getMaxAnisotropy(renderer) {
  return renderer.capabilities.getMaxAnisotropy();
}

/**
 * Track the HDR render targets this module creates so a resize hits every
 * one of them (contract robustness rule). All targets are HalfFloatType
 * unconditionally: the spec reads the contract's float-buffer conditional
 * as the default case, not a fallback.
 * @param {object} THREE The injected three.js namespace (WebGLRenderTarget).
 * @param {{ width: number, height: number }} size The initial target size in pixels.
 * @returns {{ createTarget: (width?: number, height?: number) => object, resize: (width: number, height: number) => void, dispose: () => void }}
 */
export function createHdRenderTargetManager(THREE, { width, height }) {
  const targets = [];

  return Object.freeze({
    createTarget(targetWidth = width, targetHeight = height) {
      const target = new THREE.WebGLRenderTarget(targetWidth, targetHeight, {
        type: THREE.HalfFloatType,
        format: THREE.RGBAFormat,
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
      });
      targets.push(target);
      return target;
    },

    resize(newWidth, newHeight) {
      for (const target of targets) target.setSize(newWidth, newHeight);
    },

    dispose() {
      for (const target of targets) target.dispose();
      targets.length = 0;
    },
  });
}
