// CPU reference step of the Gray-Scott reaction-diffusion (pure); the GPU
// twin lives in assets/grayScott.js and implements the same equations.

/**
 * Creates an at-rest Gray-Scott state: u = 1 (substrate) everywhere, v = 0
 * (activator) everywhere, plus the scratch buffers the in-place step swaps
 * with (zero allocations per step).
 * @param {number} size Grid edge in cells (square grid).
 * @returns {{size: number, u: Float32Array, v: Float32Array,
 *   scratchU: Float32Array, scratchV: Float32Array}} Mutable state object.
 */
export function createGrayScottState(size) {
  const cells = size * size;
  return {
    size,
    u: new Float32Array(cells).fill(1),
    v: new Float32Array(cells),
    scratchU: new Float32Array(cells),
    scratchV: new Float32Array(cells),
  };
}

/**
 * Writes deterministic seed spots (discs of activator) into the state.
 * Positions and radii come from the passed rng; Math.random is forbidden.
 * @param {object} state State from createGrayScottState.
 * @param {number} count Number of spots to place.
 * @param {() => number} rng Seeded PRNG yielding floats in [0, 1).
 * @param {number} radiusFraction Spot radius as a fraction of the grid edge.
 * @param {number} spotValue Activator value written inside each spot.
 * @returns {object} The same state (mutated).
 */
export function seedGrayScottSpots(state, count, rng, radiusFraction, spotValue) {
  const { size, v } = state;
  const radius = Math.max(1, Math.round(radiusFraction * size));
  for (let s = 0; s < count; s += 1) {
    const cx = Math.floor(rng() * size);
    const cy = Math.floor(rng() * size);
    for (let dy = -radius; dy <= radius; dy += 1) {
      for (let dx = -radius; dx <= radius; dx += 1) {
        if (dx * dx + dy * dy > radius * radius) continue;
        const x = (cx + dx + size) % size; // torus wrap: spots stay valid at edges
        const y = (cy + dy + size) % size;
        v[y * size + x] = spotValue;
      }
    }
  }
  return state;
}

/** Clamps a value into [0, 1] (keeps the step bounded under any params). */
function clamp01(x) {
  return x < 0 ? 0 : (x > 1 ? 1 : x);
}

/**
 * One in-place Gray-Scott step on the state's u/v channels: 5-point
 * Laplacian with torus wrap, then the standard reaction
 *   u' = u + Du*lap(u) - u*v*v + feed*(1 - u)
 *   v' = v + Dv*lap(v) + u*v*v - (feed + kill)*v
 * clamped to [0, 1]. Mirrored by the fragment shader in
 * src/assets/grayScott.js (decision D13 duality).
 * @param {object} state Mutable state from createGrayScottState.
 * @param {object} params {du, dv, feed, kill} diffusion/feed/kill rates.
 * @returns {object} The same state (mutated; buffers swapped, never copied).
 */
export function stepGrayScott(state, params) {
  const { size } = state;
  const u = state.u;
  const v = state.v;
  const nextU = state.scratchU;
  const nextV = state.scratchV;
  const { du, dv, feed, kill } = params;
  for (let y = 0; y < size; y += 1) {
    const rowUp = ((y - 1 + size) % size) * size;
    const rowDown = ((y + 1) % size) * size;
    const row = y * size;
    for (let x = 0; x < size; x += 1) {
      const xLeft = (x - 1 + size) % size;
      const xRight = (x + 1) % size;
      const i = row + x;
      const lapU = u[row + xLeft] + u[row + xRight]
        + u[rowUp + x] + u[rowDown + x] - 4 * u[i];
      const lapV = v[row + xLeft] + v[row + xRight]
        + v[rowUp + x] + v[rowDown + x] - 4 * v[i];
      const reaction = u[i] * v[i] * v[i];
      nextU[i] = clamp01(u[i] + du * lapU - reaction + feed * (1 - u[i]));
      nextV[i] = clamp01(v[i] + dv * lapV + reaction - (feed + kill) * v[i]);
    }
  }
  // Swap instead of copy: the step stays allocation-free and in-place.
  state.u = nextU;
  state.scratchU = u;
  state.v = nextV;
  state.scratchV = v;
  return state;
}