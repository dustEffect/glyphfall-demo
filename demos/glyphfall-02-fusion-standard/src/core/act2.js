// Pure timing and camera controls for the Mandelbulb.
const ACT2_START_SECONDS = 24;
const ACT2_END_SECONDS = 56;
const ACT2_TRANSITION_SECONDS = 2;

/** @param {number} timeSeconds Global time in seconds. @returns {number} Act progress in 0..1. */
export function act2Progress(timeSeconds) {
  return Math.min(1, Math.max(0, (timeSeconds - ACT2_START_SECONDS) / (ACT2_END_SECONDS - ACT2_START_SECONDS)));
}

/** @param {number} timeSeconds Global time in seconds. @param {object} pose Reused output. @returns {object} Camera pose. */
export function act2CameraAt(timeSeconds, pose) {
  const progress = act2Progress(timeSeconds);
  const phase = progress * Math.PI * 2;
  pose.x = Math.sin(phase) * 0.32;
  pose.y = 0.12 + Math.sin(phase + 0.6) * 0.12;
  pose.z = 4.2 - progress * 1.15;
  pose.targetX = Math.sin(progress * Math.PI) * 0.12;
  pose.targetY = 0;
  pose.targetZ = 0;
  pose.fov = 34 + Math.sin(progress * Math.PI) * 4;
  return pose;
}

/** @param {number} timeSeconds Global time in seconds. @returns {number} Mandelbulb power. */
export function act2PowerAt(timeSeconds) {
  const progress = act2Progress(timeSeconds);
  const eased = progress * progress * (3 - 2 * progress);
  return 8 - eased * 4.8;
}

/** @param {number} timeSeconds Global time in seconds. @returns {number} Transition progress in 0..1. */
export function act2TransitionAt(timeSeconds) {
  return Math.min(1, Math.max(0, (timeSeconds - ACT2_START_SECONDS) / ACT2_TRANSITION_SECONDS));
}
