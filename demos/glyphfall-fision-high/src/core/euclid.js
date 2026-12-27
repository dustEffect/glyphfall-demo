// Euclidean rhythms: Bjorklund's algorithm spreads k pulses as evenly as possible over n steps.
// Used for the hats E(7,16) and percussion E(5,16) shared by the audio voices and silent mode.

/**
 * Builds the Euclidean rhythm E(pulses, steps) with Bjorklund's algorithm, in the canonical
 * rotation of Toussaint's table (the pattern starts on a pulse when pulses > 0).
 * @param {number} pulses Number of hits, 0..steps.
 * @param {number} steps Pattern length in steps (16ths for this demo), >= 1.
 * @returns {Uint8Array} One entry per step: 1 = hit, 0 = rest.
 */
export function bjorklund(pulses, steps) {
  if (!Number.isInteger(pulses) || !Number.isInteger(steps) || steps < 1 || pulses < 0 || pulses > steps) {
    throw new RangeError(`bjorklund needs 0 <= pulses <= steps, got E(${pulses},${steps})`);
  }
  // Groups start as single pulses and single rests; each round appends one remainder group to
  // each leading group until at most one remainder group is left (Toussaint, 2005).
  let groups = [];
  for (let index = 0; index < pulses; index += 1) groups.push([1]);
  let remainders = [];
  for (let index = pulses; index < steps; index += 1) remainders.push([0]);
  while (remainders.length > 1 && groups.length > 0) {
    const pairCount = Math.min(groups.length, remainders.length);
    const paired = [];
    for (let index = 0; index < pairCount; index += 1) paired.push(groups[index].concat(remainders[index]));
    const leftover = groups.length > pairCount ? groups.slice(pairCount) : remainders.slice(pairCount);
    groups = paired;
    remainders = leftover;
  }
  return Uint8Array.from(groups.concat(remainders).flat());
}

/**
 * Rotates a pattern to the left: the step at `offset` becomes step 0. Negative offsets rotate
 * right; offsets wrap around the pattern length.
 * @param {Uint8Array} pattern Steps of 0/1.
 * @param {number} offset Rotation in steps (integer).
 * @returns {Uint8Array} A new pattern of the same length.
 */
export function rotatePattern(pattern, offset) {
  const length = pattern.length;
  const rotated = new Uint8Array(length);
  for (let index = 0; index < length; index += 1) {
    rotated[index] = pattern[(((index + offset) % length) + length) % length];
  }
  return rotated;
}
