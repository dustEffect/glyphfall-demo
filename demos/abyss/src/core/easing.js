// Pure easing curves used across the demo. Every curve maps x onto [0, 1],
// clamps out-of-domain input, and satisfies f(0) = 0, f(1) = 1.

/** Clamps a value into [0, 1]. @param {number} x @returns {number} */
function clamp01(x) {
  return Math.min(Math.max(x, 0), 1);
}

/**
 * Linear ramp. @param {number} x Progress in [0, 1]. @returns {number} Eased value.
 */
export function linear(x) {
  return clamp01(x);
}

/**
 * Hermite smoothstep (S-curve). @param {number} x Progress in [0, 1]. @returns {number} Eased value.
 */
export function smoothstep(x) {
  const t = clamp01(x);
  return t * t * (3 - 2 * t);
}

/**
 * Cubic ease-in-out. @param {number} x Progress in [0, 1]. @returns {number} Eased value.
 */
export function easeInOutCubic(x) {
  const t = clamp01(x);
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

/**
 * Quadratic ease-out (fast start, slow finish). @param {number} x Progress in [0, 1]. @returns {number} Eased value.
 */
export function easeOutQuad(x) {
  const t = clamp01(x);
  return 1 - (1 - t) * (1 - t);
}