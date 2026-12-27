/**
 * Seeded pseudo-random source for the whole demo. The contract bans
 * Math.random so every run is bit-identical.
 */

/**
 * Create a deterministic PRNG (mulberry32).
 *
 * @param {number} seed 32-bit seed; only the low 32 bits are used.
 * @returns {() => number} Returns the next value in [0, 1) per call.
 */
export function mulberry32(seed) {
  let state = seed >>> 0;

  return function next() {
    state = (state + 0x6d2b79f5) | 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value ^= value + Math.imul(value ^ (value >>> 7), 61 | value);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}
