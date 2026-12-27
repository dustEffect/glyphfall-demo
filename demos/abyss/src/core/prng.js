// mulberry32: tiny deterministic PRNG. Math.random is forbidden project-wide;
// the same seed always produces the same sequence (main.js seeds from CONFIG).

/**
 * Creates a seeded mulberry32 generator.
 * @param {number} seed Unsigned 32-bit integer seed.
 * @returns {() => number} Generator yielding floats in [0, 1).
 */
export function createRng(seed) {
  let state = seed >>> 0;
  return function nextRandom() {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}