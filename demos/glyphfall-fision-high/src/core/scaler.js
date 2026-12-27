// Dynamic resolution scaler: lowers or raises the render scale from mean frame time (C:21).
// Pure logic with no DOM; sample() runs every frame and allocates nothing.

/**
 * Tumbling window of frame times: accumulates samples until its length is reached.
 * @param {number} lengthSeconds window length in seconds.
 * @returns {{ add: (frameMs: number, deltaSeconds: number) => boolean, mean: () => number, restart: () => void }}
 */
function createFrameWindow(lengthSeconds) {
  let seconds = 0;
  let sumMs = 0;
  let frames = 0;
  return {
    /** Adds one frame; true when the window is full and ready to be judged. */
    add(frameMs, deltaSeconds) {
      seconds += deltaSeconds;
      sumMs += frameMs;
      frames += 1;
      return seconds >= lengthSeconds;
    },
    mean() {
      return frames > 0 ? sumMs / frames : 0;
    },
    restart() {
      seconds = 0;
      sumMs = 0;
      frames = 0;
    },
  };
}

/**
 * Creates a scaler that watches tumbling windows of frame times. When a slow window
 * averages over slowFrameMs it steps the scale down; when a fast window averages
 * under fastFrameMs it steps up. Any change restarts both windows, so one bad
 * second cannot be counted twice.
 * @param {{ slowFrameMs: number, slowWindowSeconds: number, fastFrameMs: number,
 *   fastWindowSeconds: number, step: number, minScale: number, maxScale: number }} scalerConfig
 *   frame thresholds in milliseconds, windows in seconds, scales as fractions of full size.
 * @returns {{ sample: (frameMs: number, deltaSeconds: number) => number, readonly scale: number }}
 */
export function createResolutionScaler(scalerConfig) {
  const { slowFrameMs, slowWindowSeconds, fastFrameMs, fastWindowSeconds, step, minScale, maxScale } =
    scalerConfig;
  // Scale is derived from an integer level so repeated +/- step never drifts.
  const lowestLevel = Math.round((maxScale - minScale) / step);
  const slowWindow = createFrameWindow(slowWindowSeconds);
  const fastWindow = createFrameWindow(fastWindowSeconds);
  let level = 0;

  function changeLevel(nextLevel) {
    level = nextLevel;
    slowWindow.restart();
    fastWindow.restart();
  }

  function currentScale() {
    return Math.max(minScale, maxScale - level * step);
  }

  return {
    sample(frameMs, deltaSeconds) {
      const slowFull = slowWindow.add(frameMs, deltaSeconds);
      const fastFull = fastWindow.add(frameMs, deltaSeconds);
      if (slowFull && slowWindow.mean() > slowFrameMs && level < lowestLevel) {
        changeLevel(level + 1);
      } else if (fastFull && fastWindow.mean() < fastFrameMs && level > 0) {
        changeLevel(level - 1);
      } else {
        if (slowFull) slowWindow.restart();
        if (fastFull) fastWindow.restart();
      }
      return currentScale();
    },
    get scale() {
      return currentScale();
    },
  };
}

/**
 * Caps the device pixel ratio so high-DPI screens do not render 9x the pixels (C:21).
 * @param {number} devicePixelRatio window.devicePixelRatio of the display.
 * @param {number} max largest allowed ratio (config.scaler.maxPixelRatio).
 * @returns {number} min(devicePixelRatio, max).
 */
export function clampPixelRatio(devicePixelRatio, max) {
  return Math.min(devicePixelRatio, max);
}
