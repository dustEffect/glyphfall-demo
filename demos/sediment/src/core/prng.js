// Seeded PRNG. The demo is deterministic: Math.random is never used.
export function mulberry32(seed) {
  let state = seed >>> 0;
  return function nextRandom() {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function randomRange(rng, minimum, maximum) {
  return minimum + rng() * (maximum - minimum);
}

export function randomPick(rng, values) {
  return values[Math.floor(rng() * values.length)];
}
