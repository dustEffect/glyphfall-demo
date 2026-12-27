// Euclidean rhythm generator (pure): spreads pulses as evenly as possible
// across steps, the rhythm class Bjorklund's algorithm produces.

/**
 * Generates a euclidean rhythm: a boolean array of length `steps` with
 * `pulses` true values distributed as evenly as possible (cyclic gaps differ
 * by at most one step). Pulses are clamped to [0, steps].
 * @param {number} pulses Desired number of pulses (may exceed steps).
 * @param {number} steps Number of steps in the pattern.
 * @returns {boolean[]} Pattern of length `steps`; true where a pulse lands.
 */
export function euclideanPattern(pulses, steps) {
  const length = Math.max(0, Math.floor(steps));
  const pattern = new Array(length).fill(false);
  if (length === 0) return pattern;
  const count = Math.max(0, Math.min(Math.floor(pulses), length));
  if (count === 0) return pattern;
  if (count === length) return pattern.fill(true);
  // Even cumulative distribution: a pulse lands on each step where the
  // accumulated pulse count wraps past `steps`, which spaces the pulses with
  // the flattest possible gap distribution (the euclidean rhythm).
  let carry = 0;
  for (let step = 0; step < length; step += 1) {
    carry += count;
    if (carry >= length) {
      carry -= length;
      pattern[step] = true;
    }
  }
  return pattern;
}