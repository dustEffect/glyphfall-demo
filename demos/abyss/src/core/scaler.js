// Dynamic resolution scaler decision (pure): a moving average of frame
// time steps the render scale within the CONFIG.frameTime bounds.

/**
 * Creates the scaler state machine. Scale steps live as integer tenths so
 * 0.6/0.7/... never drift in floating point.
 * @param {object} bounds CONFIG.frameTime: { slowMs, fastMs,
 *   scaleDownAfterSeconds, scaleUpAfterSeconds, minRenderScale,
 *   renderScaleStep, averageRate }.
 * @returns {{update: (frameMs: number, dtSeconds: number) => number,
 *   scale: number}} update() feeds one frame (instantaneous frame time in
 *   ms plus its duration in seconds) and returns the current scale.
 */
export function createResolutionScaler(bounds) {
  const minSteps = Math.round(bounds.minRenderScale * 10);
  const stepSteps = Math.round(bounds.renderScaleStep * 10);
  let steps = 10; // 1.0
  // Neutral start between the two bounds: a fresh scaler never steps until
  // the moving average actually crosses one of them.
  let avgMs = (bounds.slowMs + bounds.fastMs) / 2;
  let slowSeconds = 0;
  let fastSeconds = 0;

  function update(frameMs, dtSeconds) {
    const alpha = Math.min(1, dtSeconds * bounds.averageRate);
    avgMs += (frameMs - avgMs) * alpha;
    if (avgMs > bounds.slowMs) {
      slowSeconds += dtSeconds;
      fastSeconds = 0;
      if (slowSeconds >= bounds.scaleDownAfterSeconds) {
        slowSeconds = 0;
        steps = Math.max(minSteps, steps - stepSteps);
      }
    } else if (avgMs < bounds.fastMs) {
      fastSeconds += dtSeconds;
      slowSeconds = 0;
      if (fastSeconds >= bounds.scaleUpAfterSeconds) {
        fastSeconds = 0;
        steps = Math.min(10, steps + stepSteps);
      }
    } else {
      // Inside the dead band: both sustain counters reset.
      slowSeconds = 0;
      fastSeconds = 0;
    }
    return steps / 10;
  }

  return {
    update,
    get scale() {
      return steps / 10;
    },
  };
}