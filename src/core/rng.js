// Seeded PRNG: deterministic float streams for every procedural generator.
// Unseeded randomness is banned project-wide; all randomness flows through here.

/**
 * Creates a deterministic mulberry32 generator.
 * @param {number} seed integer seed; equal seeds yield equal streams
 * @returns {() => number} generator returning floats in [0, 1)
 */
export function mulberry32(seed) {
  let state = seed >>> 0;
  return function nextFloat() {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}