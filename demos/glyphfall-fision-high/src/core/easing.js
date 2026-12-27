// Easing and interpolation curves shared by cameras, transitions and the HUD.
// Every easing maps 0 -> 0 and 1 -> 1 exactly, so motion starts and lands on its keys.

/** Exponent of easeOutExpo: 2^-10 is under 0.1%, so the tail reads as settled. */
const EXPO_SHARPNESS = 10;

/**
 * Clamps a value into [0, 1].
 * @param {number} value
 * @returns {number}
 */
export function clamp01(value) {
  return Math.min(1, Math.max(0, value));
}

/**
 * Linear interpolation; t outside [0, 1] extrapolates on purpose.
 * @param {number} from Value at t = 0.
 * @param {number} to Value at t = 1.
 * @param {number} t Interpolation factor.
 * @returns {number}
 */
export function lerp(from, to, t) {
  return from + (to - from) * t;
}

/**
 * Clamped Hermite step, the same curve as GLSL smoothstep.
 * @param {number} edge0 Input where the result is 0.
 * @param {number} edge1 Input where the result is 1.
 * @param {number} value
 * @returns {number} Result in [0, 1].
 */
export function smoothstep(edge0, edge1, value) {
  const t = clamp01((value - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

/**
 * Cubic ease in and out, symmetric around t = 0.5.
 * @param {number} t Progress in [0, 1].
 * @returns {number}
 */
export function easeInOutCubic(t) {
  if (t < 0.5) return 4 * t * t * t;
  const mirrored = 2 - 2 * t;
  return 1 - (mirrored * mirrored * mirrored) / 2;
}

/**
 * Exponential ease out: fast start, long soft landing.
 * t = 1 is special-cased because the raw curve stops just short of 1.
 * @param {number} t Progress in [0, 1].
 * @returns {number}
 */
export function easeOutExpo(t) {
  if (t >= 1) return 1;
  return 1 - 2 ** (-EXPO_SHARPNESS * t);
}

/**
 * Quadratic ease in.
 * @param {number} t Progress in [0, 1].
 * @returns {number}
 */
export function easeInQuad(t) {
  return t * t;
}
