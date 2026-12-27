/**
 * The Bjorklund Euclidean rhythm generator (pure): spreads `pulses` hits
 * over `steps` slots as evenly as possible. The score uses it for the
 * noise percussion (hats E(7,16), percussion E(5,16)).
 */

/**
 * Generate one Euclidean rhythm (Bjorklund algorithm).
 *
 * The result is a 0/1 array of length `steps` with exactly `pulses` ones,
 * with the cyclic gaps between consecutive hits always floor or ceil of
 * the mean gap `steps / pulses`. For `pulses > steps / 2` the rhythm is
 * built by flipping the complementary rhythm E(steps-pulses, steps) and
 * rotating it one step, which keeps the same gap property.
 *
 * @param {number} pulses Number of hits, 0 <= pulses <= steps.
 * @param {number} steps Total slots (one bar of 16th notes: 16).
 * @returns {number[]} 0/1 hit pattern of length `steps`.
 */
export function euclideanRhythm(pulses, steps) {
  if (pulses <= 0) return new Array(steps).fill(0);
  if (pulses >= steps) return new Array(steps).fill(1);

  if (2 * pulses > steps) {
    // More hits than rests: flip the complementary rhythm and rotate it
    // one step so the sequence still starts with a hit.
    const flipped = euclideanRhythm(steps - pulses, steps).map(
      (bit) => 1 - bit,
    );
    return [flipped[steps - 1], ...flipped.slice(0, steps - 1)];
  }

  // Each hit carries a bucket of rests; the (steps - pulses) rests are
  // distributed so that at most one bucket holds an extra rest, and the
  // buckets that do are themselves spread Euclideanly (the recursion).
  const baseRests = Math.floor((steps - pulses) / pulses);
  const extraBuckets = (steps - pulses) % pulses;
  const extraPattern = euclideanRhythm(extraBuckets, pulses);

  const result = [];
  for (let i = 0; i < pulses; i++) {
    result.push(1);
    const rests = baseRests + (extraPattern[i] === 1 ? 1 : 0);
    for (let r = 0; r < rests; r++) result.push(0);
  }
  return result;
}
