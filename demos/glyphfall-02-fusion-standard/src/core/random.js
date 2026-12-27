/**
 * Create an independent deterministic random source from a 32-bit seed.
 * @param {number} seed
 * @returns {() => number} A value in [0, 1) for each call.
 */
export function createRandom(seed) {
  let state = seed >>> 0;

  return function random() {
    let value = state += 0x6D2B79F5;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}
