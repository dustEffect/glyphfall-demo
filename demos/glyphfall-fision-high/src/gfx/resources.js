// The single dispose registry (C:59): every texture, geometry, material, render target and
// temporary canvas is tracked here, so one disposeAll() releases the whole demo.
import { HalfFloatType, WebGLRenderTarget } from 'three';

/**
 * Whether a resource is a canvas (HTMLCanvasElement or OffscreenCanvas): those are released
 * by zeroing their size, which frees the backing store at once (C:26).
 * @param {object} resource
 * @returns {boolean}
 */
function isCanvas(resource) {
  return typeof resource.getContext === 'function' && 'width' in resource && 'height' in resource;
}

/**
 * Frees one resource: canvases are shrunk to 0x0, everything else is dispose()d.
 * @param {object} resource
 * @returns {void}
 */
function freeResource(resource) {
  if (isCanvas(resource)) {
    resource.width = 0;
    resource.height = 0;
  } else {
    resource.dispose();
  }
}

/**
 * Creates the registry. main.js makes one and injects it; nothing else creates GPU objects
 * without tracking them here.
 * @returns {{
 *   track: <T>(resource: T) => T,
 *   release: (resource: object) => void,
 *   releaseCanvas: (canvas: HTMLCanvasElement | OffscreenCanvas) => void,
 *   disposeAll: () => void,
 *   readonly size: number,
 * }} track() returns its argument so creation and tracking fit in one expression; release()
 *   frees one resource early (for example a scene's own objects in its dispose()); size is the
 *   number of live tracked resources.
 */
export function createResourceRegistry() {
  const resources = new Set();
  function track(resource) {
    if (resource === null || typeof resource !== 'object' || (!isCanvas(resource) && typeof resource.dispose !== 'function')) {
      throw new TypeError('registry.track needs an object with dispose() or a canvas');
    }
    resources.add(resource);
    return resource;
  }
  function release(resource) {
    if (resources.delete(resource)) freeResource(resource);
  }
  function disposeAll() {
    for (const resource of resources) freeResource(resource);
    resources.clear();
  }
  return {
    track,
    release,
    releaseCanvas: release,
    disposeAll,
    get size() {
      return resources.size;
    },
  };
}

/**
 * Creates and tracks a render target, HDR by default (C:14: HalfFloatType targets, which
 * also cover GPUs without EXT_color_buffer_float).
 * @param {ReturnType<typeof createResourceRegistry>} registry
 * @param {number} width Pixels.
 * @param {number} height Pixels.
 * @param {object} [options] WebGLRenderTarget options; they override the HalfFloatType default.
 * @returns {WebGLRenderTarget}
 */
export function createRenderTarget(registry, width, height, options = {}) {
  return registry.track(new WebGLRenderTarget(width, height, { type: HalfFloatType, ...options }));
}
