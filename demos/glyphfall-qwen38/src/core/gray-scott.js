/**
 * The pure CPU Gray-Scott step: the exact update the GPU simulation
 * (src/gfx/simulations/gray-scott.js) mirrors - one explicit Euler
 * iteration of the reaction-diffusion on a toroidal grid - plus the
 * Sobel reference math the Act 4 heightmap shader mirrors. Pure: no DOM,
 * no window, no three, no Web Audio.
 */

/**
 * The Gray-Scott parameters, in the "corrosion" regime of the classic
 * parameter map: F and K where the uniform state is a Turing-unstable
 * saddle, so seeds grow into an evolving network instead of dying out.
 * The feed substance (u) must diffuse faster than the reaction (v) for
 * the instability to hold, hence the 2:1 ratio. One iteration is one
 * unit of simulation time; the frame runs GRAY_SCOTT_ITERATIONS of them.
 *
 * @type {Readonly<{ feed: number, kill: number, diffusionU: number, diffusionV: number, seedStrength: number }>}
 */
export const GRAY_SCOTT = Object.freeze({
  feed: 0.037,
  kill: 0.06,
  diffusionU: 1.0,
  diffusionV: 0.5,
  seedStrength: 1.0,
});

/**
 * The standard Sobel x-derivative kernel, row-major over the 3x3 tap
 * (top-left to bottom-right). Flat fields give zero; the Act 4 shader
 * interpolates these weights verbatim, and node:test pins both.
 * @type {readonly number[]}
 */
export const SOBEL_X = Object.freeze([-1, 0, 1, -2, 0, 2, -1, 0, 1]);

/** The standard Sobel y-derivative kernel, row-major. See SOBEL_X. @type {readonly number[]} */
export const SOBEL_Y = Object.freeze([-1, -2, -1, 0, 0, 0, 1, 2, 1]);

/**
 * The row-major texel index of a Sobel neighbour on a toroidal grid:
 * the JS mirror of the wrapping the Act 4 shader gets for free from
 * RepeatWrapping, pinned here so the two cannot drift apart.
 * @param {number} x Centre texel column in [0, size)
 * @param {number} y Centre texel row in [0, size)
 * @param {number} dx Kernel column offset in {-1, 0, 1}
 * @param {number} dy Kernel row offset in {-1, 0, 1}
 * @param {number} size Grid side in texels
 * @returns {number} Neighbour texel index in [0, size^2)
 */
export function sobelNeighbor(x, y, dx, dy, size) {
  for (const value of [x, y, dx, dy, size]) {
    if (!Number.isInteger(value)) throw new RangeError('Sobel arguments must be integers.');
  }
  if (size < 1) throw new RangeError('Grid side must be a positive integer.');
  if (dx < -1 || dx > 1 || dy < -1 || dy > 1) throw new RangeError('Sobel offsets stay within one texel.');
  if (x < 0 || x >= size || y < 0 || y >= size) throw new RangeError('Centre texel is outside the grid.');
  const wrappedX = (x + dx + size) % size;
  const wrappedY = (y + dy + size) % size;
  return wrappedY * size + wrappedX;
}

function assertSquareState(u, v, nextU, nextV, size) {
  if (!Number.isInteger(size) || size < 1) throw new RangeError('Grid side must be a positive integer.');
  const length = size * size;
  for (const array of [u, v, nextU, nextV]) {
    if (!array || array.length !== length) throw new RangeError(`State arrays must have ${length} entries.`);
  }
}

function assertParams(params) {
  for (const key of ['feed', 'kill', 'diffusionU', 'diffusionV', 'seedStrength']) {
    if (!Number.isFinite(params[key])) throw new RangeError(`Gray-Scott parameter ${key} must be finite.`);
  }
}

/**
 * Advance one size x size Gray-Scott simulation one iteration, writing
 * the next state into nextU/nextV (which may ping-pong with u/v, as the
 * GPU's two targets do). The update is the explicit Euler form
 *   u' = u + Du * lap(u) - u*v^2 + K*(1-u)
 *   v' = v + Dv * lap(v) - u*v^2 + F*u
 * with a 4-neighbour Laplacian on a toroidal grid, then a kick injection
 *   v' = max(v', seedStrength * kick * seed)
 * and a clamp to [0, 1]. The GPU fragment shader runs the same
 * operations in the same order on the same constants.
 * @param {Float32Array} u Current feed field, size^2 entries
 * @param {Float32Array} v Current reaction field, size^2 entries
 * @param {Float32Array} nextU Receives the next feed field
 * @param {Float32Array} nextV Receives the next reaction field
 * @param {number} size Grid side in texels
 * @param {{ feed: number, kill: number, diffusionU: number, diffusionV: number, seedStrength: number }} [params] Defaults to GRAY_SCOTT
 * @param {Float32Array|null} [seed] Seed mask, size^2 entries in [0, 1]; null disables injection
 * @param {number} [kick] Kick envelope in [0, 1] scaling the injection
 * @returns {undefined}
 */
export function stepGrayScott(u, v, nextU, nextV, size, params = GRAY_SCOTT, seed = null, kick = 0) {
  assertSquareState(u, v, nextU, nextV, size);
  assertParams(params);
  if (seed !== null && seed.length !== size * size) throw new RangeError('Seed mask must match the grid size.');
  const { feed, kill, diffusionU, diffusionV, seedStrength } = params;
  for (let y = 0; y < size; y += 1) {
    const up = (y === 0 ? size - 1 : y - 1) * size;
    const down = (y === size - 1 ? 0 : y + 1) * size;
    const row = y * size;
    for (let x = 0; x < size; x += 1) {
      const left = row + (x === 0 ? size - 1 : x - 1);
      const right = row + (x === size - 1 ? 0 : x + 1);
      const index = row + x;
      const uCenter = u[index];
      const vCenter = v[index];
      const laplacianU = u[left] + u[right] + u[up + x] + u[down + x] - 4 * uCenter;
      const laplacianV = v[left] + v[right] + v[up + x] + v[down + x] - 4 * vCenter;
      const reaction = uCenter * vCenter * vCenter;
      let nextUValue = uCenter + diffusionU * laplacianU - reaction + kill * (1 - uCenter);
      let nextVValue = vCenter + diffusionV * laplacianV - reaction + feed * uCenter;
      if (seed !== null && kick > 0) {
        const injection = seedStrength * kick * seed[index];
        if (injection > nextVValue) nextVValue = injection;
      }
      nextU[index] = nextUValue < 0 ? 0 : nextUValue > 1 ? 1 : nextUValue;
      nextV[index] = nextVValue < 0 ? 0 : nextVValue > 1 ? 1 : nextVValue;
    }
  }
}
