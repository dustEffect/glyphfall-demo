/**
 * The dynamic resolution scaler as a pure state machine (contract UI rule):
 * frame times in, renderScale out. Mean frame time above 22 ms for 1 s of
 * content lowers the scale in 0.1 steps down to 0.6; below 14 ms for 3 s it
 * raises it back. No DOM, no clock: the caller feeds the measured frame
 * delta each frame and reads .scale for the renderer size.
 */
import {
  FRAME_TIME_LOWER_MS,
  FRAME_TIME_LOWER_WINDOW_MS,
  FRAME_TIME_RAISE_MS,
  FRAME_TIME_RAISE_WINDOW_MS,
  PIXEL_RATIO_MAX,
  RENDER_SCALE_MIN,
  RENDER_SCALE_STEP,
} from '../core/config.js';

/** Round to one decimal: 0.1 steps accumulate float noise otherwise. */
function roundToTenths(value) {
  return Math.round(value * 10) / 10;
}

/**
 * Create the resolution scaler state machine.
 *
 * Two windows run in parallel, measured in accumulated frame time (the
 * content time the frames represent, so the machine has no wall clock of
 * its own):
 * - the lower window (1000 ms of content) steps the scale down when its
 *   mean frame time exceeds 22 ms;
 * - the raise window (3000 ms of content) steps it up when the mean
 *   drops below 14 ms.
 * A step resets both windows, so at most one step happens per full
 * window and the thresholds cannot oscillate on a single frame.
 *
 * @returns {{ scale: number, step: (frameMs: number) => number }}
 *   scale starts at 1 and is always in [0.6, 1]; step(frameMs) feeds one
 *   measured frame time in ms and returns the scale afterwards.
 */
// The state: the scale and the two parallel content-time windows.
function createScalerState() {
  return {
    scale: 1,
    lowerMs: 0,
    lowerFrames: 0,
    raiseMs: 0,
    raiseFrames: 0,
  };
}

// The step: accumulate both windows, then at most one step, which
// resets both windows so the thresholds cannot oscillate on a frame.
function stepScaler(state, frameMs) {
  if (!Number.isFinite(frameMs) || frameMs <= 0) return state.scale;

  state.lowerMs += frameMs;
  state.lowerFrames += 1;
  state.raiseMs += frameMs;
  state.raiseFrames += 1;

  let stepped = false;
  if (state.lowerMs >= FRAME_TIME_LOWER_WINDOW_MS) {
    const mean = state.lowerMs / state.lowerFrames;
    if (mean > FRAME_TIME_LOWER_MS && state.scale > RENDER_SCALE_MIN) {
      state.scale = Math.max(
        roundToTenths(state.scale - RENDER_SCALE_STEP),
        RENDER_SCALE_MIN,
      );
      stepped = true;
    }
  }
  if (!stepped && state.raiseMs >= FRAME_TIME_RAISE_WINDOW_MS) {
    const mean = state.raiseMs / state.raiseFrames;
    if (mean < FRAME_TIME_RAISE_MS && state.scale < 1) {
      state.scale = Math.min(roundToTenths(state.scale + RENDER_SCALE_STEP), 1);
      stepped = true;
    }
  }
  if (stepped) {
    state.lowerMs = 0;
    state.lowerFrames = 0;
    state.raiseMs = 0;
    state.raiseFrames = 0;
  }
  return state.scale;
}

export function createResolutionScaler() {
  const state = createScalerState();

  // The getter keeps scaler.scale live for the caller across steps.
  return {
    get scale() {
      return state.scale;
    },
    step: (frameMs) => stepScaler(state, frameMs),
  };
}

/**
 * Cap a device pixel ratio at the contract maximum:
 * Math.min(devicePixelRatio, 2).
 * @param {number} devicePixelRatio The window.devicePixelRatio value
 * @returns {number} The capped ratio in (0, 2]; NaN or non-positive input
 *   falls back to 1
 */
export function clampedPixelRatio(devicePixelRatio) {
  if (Number.isNaN(devicePixelRatio) || devicePixelRatio <= 0) return 1;
  return Math.min(devicePixelRatio, PIXEL_RATIO_MAX);
}
