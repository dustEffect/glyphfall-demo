/**
 * Creates the shared WebGL2 renderer and adapts its resolution to frame time.
 */

const MAX_PIXEL_RATIO = 2;
const MIN_SCALE_TENTHS = 6;
const MAX_SCALE_TENTHS = 10;
const SLOW_FRAME_MS = 22;
const FAST_FRAME_MS = 14;
const SLOW_WINDOW_MS = 1000;
const FAST_WINDOW_MS = 3000;

function resizeRenderer(scaleTenths, renderer, width, height, pixelRatio) {
  renderer.setPixelRatio(Math.min(pixelRatio, MAX_PIXEL_RATIO) * (scaleTenths / 10));
  renderer.setSize(width, height, false);
}

function updateScale(state, frameTimeMs, renderer, width, height, pixelRatio) {
  let scaleChanged = false;
  state.slowElapsed += frameTimeMs;
  state.slowTotal += frameTimeMs;
  state.slowFrames += 1;
  state.fastElapsed += frameTimeMs;
  state.fastTotal += frameTimeMs;
  state.fastFrames += 1;

  if (state.slowElapsed >= SLOW_WINDOW_MS) {
    if (state.slowTotal / state.slowFrames > SLOW_FRAME_MS && state.scaleTenths > MIN_SCALE_TENTHS) {
      state.scaleTenths -= 1;
      scaleChanged = true;
    }
    state.slowElapsed = 0;
    state.slowTotal = 0;
    state.slowFrames = 0;
  }

  if (state.fastElapsed >= FAST_WINDOW_MS) {
    if (!scaleChanged && state.fastTotal / state.fastFrames < FAST_FRAME_MS && state.scaleTenths < MAX_SCALE_TENTHS) {
      state.scaleTenths += 1;
      scaleChanged = true;
    }
    state.fastElapsed = 0;
    state.fastTotal = 0;
    state.fastFrames = 0;
  }

  if (scaleChanged) resizeRenderer(state.scaleTenths, renderer, width, height, pixelRatio);
  return state.scaleTenths / 10;
}

/**
 * Initialize Three.js with an explicitly acquired WebGL2 context.
 * @param {{ THREE: object, canvas: HTMLCanvasElement, width: number, height: number, pixelRatio?: number }} options Renderer dependencies and CSS-pixel size.
 * @returns {object} Initialized Three.js renderer.
 */
export function createRenderer({ THREE, canvas, width, height, pixelRatio = 1 }) {
  let context;
  try {
    context = canvas.getContext('webgl2');
  } catch (cause) {
    throw new Error('Unable to initialize WebGL2 renderer.', { cause });
  }
  if (!context) {
    throw new Error('WebGL2 is required but is not available.');
  }

  try {
    const renderer = new THREE.WebGLRenderer({ canvas, context });
    renderer.setPixelRatio(Math.min(pixelRatio, MAX_PIXEL_RATIO));
    renderer.setSize(width, height, false);
    return renderer;
  } catch (cause) {
    throw new Error('Unable to initialize WebGL2 renderer.', { cause });
  }
}

/**
 * Create a frame-time controller that also reapplies renderer dimensions.
 * @param {number} [initialScale=1] Initial render scale in the range 0.6..1.
 * @returns {{ scale: number, update(number, object, number, number, number): number, resize(object, number, number, number): void }}
 */
export function createAdaptiveResolution(initialScale = 1) {
  const state = {
    scaleTenths: Math.min(MAX_SCALE_TENTHS, Math.max(MIN_SCALE_TENTHS, Math.round(initialScale * 10))),
    slowElapsed: 0,
    slowTotal: 0,
    slowFrames: 0,
    fastElapsed: 0,
    fastTotal: 0,
    fastFrames: 0,
  };

  return Object.freeze({
    get scale() {
      return state.scaleTenths / 10;
    },
    update(frameTimeMs, renderer, width, height, pixelRatio) {
      return updateScale(state, frameTimeMs, renderer, width, height, pixelRatio);
    },
    resize(renderer, width, height, pixelRatio) {
      resizeRenderer(state.scaleTenths, renderer, width, height, pixelRatio);
    },
  });
}
