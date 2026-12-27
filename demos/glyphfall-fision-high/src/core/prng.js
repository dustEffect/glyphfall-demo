// Seeded randomness for the whole demo: mulberry32 streams and a stateless hash (C:49).
// The platform random source is forbidden, so every random choice comes through here and replays exactly.

/** Weyl increment of mulberry32; part of the published algorithm, not a tunable. */
const MULBERRY_INCREMENT = 0x6d2b79f5;
/** Odd multiplier that spreads consecutive indices apart before hashing (golden ratio). */
const INDEX_SPREAD = 0x9e3779b9;
/** 2^32: turns an unsigned 32-bit integer into a float in [0, 1). */
const UINT32_RANGE = 4294967296;

/**
 * The mulberry32 output mix: scrambles one 32-bit state into a float in [0, 1).
 * Kept separate so the stream and the stateless hash share one tested mix.
 * @param {number} state 32-bit integer state, already advanced.
 * @returns {number} Float in [0, 1).
 */
function mixToUnit(state) {
  let mixed = state;
  mixed = Math.imul(mixed ^ (mixed >>> 15), mixed | 1);
  mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
  return ((mixed ^ (mixed >>> 14)) >>> 0) / UINT32_RANGE;
}

/**
 * Creates an independent mulberry32 stream. Same seed, same sequence.
 * @param {number} seed Any number; only its low 32 bits are used.
 * @returns {() => number} rng returning floats in [0, 1).
 */
export function createRng(seed) {
  let state = seed | 0;
  return function nextRandom() {
    state = (state + MULBERRY_INCREMENT) | 0;
    return mixToUnit(state);
  };
}

/**
 * Draws a float uniformly in [min, max).
 * @param {() => number} rng Stream from createRng.
 * @param {number} min Inclusive lower bound.
 * @param {number} max Exclusive upper bound.
 * @returns {number}
 */
export function randomRange(rng, min, max) {
  return min + (max - min) * rng();
}

/**
 * Draws an integer uniformly in [min, maxExclusive).
 * @param {() => number} rng Stream from createRng.
 * @param {number} min Inclusive lower bound (integer).
 * @param {number} maxExclusive Exclusive upper bound (integer).
 * @returns {number}
 */
export function randomInt(rng, min, maxExclusive) {
  return min + Math.floor((maxExclusive - min) * rng());
}

/**
 * Stateless random access: the value for (seed, index) without walking a stream.
 * Allocation-free, so it is safe per step or per pixel inside loops.
 * @param {number} seed Stream seed (low 32 bits used).
 * @param {number} index Step, pixel or cell index (integer).
 * @returns {number} Float in [0, 1).
 */
export function hashUnit(seed, index) {
  const spreadIndex = Math.imul(index | 0, INDEX_SPREAD);
  return mixToUnit(((seed ^ spreadIndex) + MULBERRY_INCREMENT) | 0);
}
