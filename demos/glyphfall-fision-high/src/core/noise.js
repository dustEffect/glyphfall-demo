// Periodic value noise in 2D and 3D, plus fbm, all seeded from a prng stream.
// Periodic on an integer lattice so generated textures tile with RepeatWrapping (C:28).

/** Lattice values per table; lattice coordinates hash into it, so it must be a power of two. */
const TABLE_SIZE = 256;
const TABLE_MASK = TABLE_SIZE - 1;
/** Quintic fade 6t^5 - 15t^4 + 10t^3: zero first and second derivative at lattice points. */
const FADE_A = 6;
const FADE_B = 15;
const FADE_C = 10;
/** Frequency multiplier between fbm octaves; an integer keeps every octave periodic. */
const FBM_LACUNARITY = 2;
/** Amplitude multiplier between fbm octaves. */
const FBM_GAIN = 0.5;

/**
 * Smooth interpolation weight, so the noise has no visible creases at cell edges.
 * @param {number} t Fraction inside a cell, 0..1.
 * @returns {number}
 */
function fade(t) {
  return t * t * t * (t * (t * FADE_A - FADE_B) + FADE_C);
}

/**
 * Wraps an integer lattice coordinate into [0, period).
 * @param {number} cell Integer coordinate (may be negative).
 * @param {number} period Positive integer period in lattice cells.
 * @returns {number}
 */
function wrapCell(cell, period) {
  return ((cell % period) + period) % period;
}

/**
 * Linear interpolation, kept local so noise stays a leaf module of core.
 * @param {number} from
 * @param {number} to
 * @param {number} t
 * @returns {number}
 */
function mix(from, to, t) {
  return from + (to - from) * t;
}

/**
 * Builds the shuffled permutation and the lattice values in [-1, 1] from the rng.
 * @param {() => number} rng Stream from createRng.
 * @returns {{ permutation: Uint8Array, values: Float32Array }}
 */
function buildTables(rng) {
  const permutation = new Uint8Array(TABLE_SIZE);
  const values = new Float32Array(TABLE_SIZE);
  for (let index = 0; index < TABLE_SIZE; index += 1) {
    permutation[index] = index;
    values[index] = rng() * 2 - 1;
  }
  for (let index = TABLE_SIZE - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(rng() * (index + 1));
    const held = permutation[index];
    permutation[index] = permutation[swapIndex];
    permutation[swapIndex] = held;
  }
  return { permutation, values };
}

/**
 * Creates a seeded value-noise source. The returned functions allocate nothing,
 * so they are safe per pixel and per frame.
 * @param {() => number} rng Stream from createRng; consumed once at creation.
 * @returns {{
 *   noise2: (x: number, y: number, period: number) => number,
 *   noise3: (x: number, y: number, z: number, period: number) => number,
 * }} Both return values in [-1, 1] and repeat every `period` units on each
 *   axis (period: positive integer, in lattice cells).
 */
export function createNoise(rng) {
  const { permutation, values } = buildTables(rng);
  const latticeValue = (cellX, cellY, cellZ) => values[
    permutation[(permutation[(permutation[cellX & TABLE_MASK] + cellY) & TABLE_MASK] + cellZ) & TABLE_MASK]
  ];

  function noise3(x, y, z, period) {
    const floorX = Math.floor(x);
    const floorY = Math.floor(y);
    const floorZ = Math.floor(z);
    const x0 = wrapCell(floorX, period);
    const y0 = wrapCell(floorY, period);
    const z0 = wrapCell(floorZ, period);
    const x1 = wrapCell(floorX + 1, period);
    const y1 = wrapCell(floorY + 1, period);
    const z1 = wrapCell(floorZ + 1, period);
    const weightX = fade(x - floorX);
    const weightY = fade(y - floorY);
    const weightZ = fade(z - floorZ);
    const near = mix(
      mix(latticeValue(x0, y0, z0), latticeValue(x1, y0, z0), weightX),
      mix(latticeValue(x0, y1, z0), latticeValue(x1, y1, z0), weightX),
      weightY,
    );
    const far = mix(
      mix(latticeValue(x0, y0, z1), latticeValue(x1, y0, z1), weightX),
      mix(latticeValue(x0, y1, z1), latticeValue(x1, y1, z1), weightX),
      weightY,
    );
    return mix(near, far, weightZ);
  }

  function noise2(x, y, period) {
    return noise3(x, y, 0, period);
  }

  return { noise2, noise3 };
}

/**
 * Fractal sum of noise2 octaves, normalised so the result stays in [-1, 1].
 * Each octave doubles frequency and period together, so the sum tiles with `period`.
 * @param {{ noise2: (x: number, y: number, period: number) => number }} noise From createNoise.
 * @param {number} x Position in lattice cells.
 * @param {number} y Position in lattice cells.
 * @param {number} octaves Number of octaves, integer >= 1.
 * @param {number} period Base period in lattice cells, positive integer.
 * @returns {number} Value in [-1, 1].
 */
export function fbm2(noise, x, y, octaves, period) {
  let sum = 0;
  let amplitudeSum = 0;
  let amplitude = 1;
  let frequency = 1;
  for (let octave = 0; octave < octaves; octave += 1) {
    sum += amplitude * noise.noise2(x * frequency, y * frequency, period * frequency);
    amplitudeSum += amplitude;
    amplitude *= FBM_GAIN;
    frequency *= FBM_LACUNARITY;
  }
  return sum / amplitudeSum;
}
