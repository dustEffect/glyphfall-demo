// CPU reference of the Gray-Scott reaction-diffusion step (C:68): the exact rule the GPU
// shader in src/gfx/glsl/grayScott.js mirrors, kept here so it can be tested in node.
import { config } from './config.js';

/** Rest state: all substrate u and no catalyst v, a fixed point of the reaction. */
const REST_SUBSTRATE = 1;
const REST_CATALYST = 0;
/**
 * Values written inside a seed. Pearson's classic perturbation: enough v to start the
 * autocatalysis, u lowered so the seed is not instantly washed out. Not in config.js
 * because they are part of the model, not a look to tune.
 */
const SEED_SUBSTRATE = 0.5;
const SEED_CATALYST = 0.25;

/**
 * Index of a cell on a torus: coordinates outside 0..size-1 wrap to the other side, so
 * the pattern has no edges to stick to (the GPU texture uses RepeatWrapping the same way).
 * @param {number} size Grid side in cells.
 * @param {number} x
 * @param {number} y
 * @returns {number}
 */
function wrappedIndex(size, x, y) {
  const wrappedX = ((x % size) + size) % size;
  const wrappedY = ((y % size) + size) % size;
  return wrappedY * size + wrappedX;
}

/**
 * 3x3 discrete Laplacian of one cell, with wrap-around neighbours.
 * @param {Float32Array} grid Row-major size x size values.
 * @param {number} size Grid side in cells.
 * @param {number} x Column, 0-based.
 * @param {number} y Row, 0-based.
 * @param {{ center: number, edge: number, corner: number }} weights Kernel weights; they
 *   should sum to 0 so a flat grid has no diffusion.
 * @returns {number}
 */
export function laplacianAt(grid, size, x, y, weights) {
  const edges = grid[wrappedIndex(size, x - 1, y)] + grid[wrappedIndex(size, x + 1, y)]
    + grid[wrappedIndex(size, x, y - 1)] + grid[wrappedIndex(size, x, y + 1)];
  const corners = grid[wrappedIndex(size, x - 1, y - 1)] + grid[wrappedIndex(size, x + 1, y - 1)]
    + grid[wrappedIndex(size, x - 1, y + 1)] + grid[wrappedIndex(size, x + 1, y + 1)];
  return weights.center * grid[y * size + x] + weights.edge * edges + weights.corner * corners;
}

/**
 * A field at rest, with double buffers so a step reads one pair and writes the other.
 * @param {number} size Grid side in cells (config.grayScott.simulationSize in the demo).
 * @returns {{ size: number, u: Float32Array, v: Float32Array, nextU: Float32Array, nextV: Float32Array }}
 */
export function createGrayScottField(size) {
  const cellCount = size * size;
  return {
    size,
    u: new Float32Array(cellCount).fill(REST_SUBSTRATE),
    v: new Float32Array(cellCount).fill(REST_CATALYST),
    nextU: new Float32Array(cellCount).fill(REST_SUBSTRATE),
    nextV: new Float32Array(cellCount).fill(REST_CATALYST),
  };
}

/**
 * Writes a seed disc into the current buffers; cells outside the disc are untouched.
 * The disc does not wrap: a seed near an edge is clipped.
 * @param {{ size: number, u: Float32Array, v: Float32Array }} field
 * @param {number} centerX Cell column of the centre.
 * @param {number} centerY Cell row of the centre.
 * @param {number} radius In cells; a cell is inside when its distance is <= radius.
 */
export function seedCircle(field, centerX, centerY, radius) {
  const { size } = field;
  const minY = Math.max(0, Math.floor(centerY - radius));
  const maxY = Math.min(size - 1, Math.ceil(centerY + radius));
  const minX = Math.max(0, Math.floor(centerX - radius));
  const maxX = Math.min(size - 1, Math.ceil(centerX + radius));
  for (let y = minY; y <= maxY; y += 1) {
    for (let x = minX; x <= maxX; x += 1) {
      if (Math.hypot(x - centerX, y - centerY) > radius) continue;
      field.u[y * size + x] = SEED_SUBSTRATE;
      field.v[y * size + x] = SEED_CATALYST;
    }
  }
}

/**
 * Clamps a concentration to 0..1. A too large time step makes the explicit Euler update
 * overshoot; clamping keeps the heightmap and the transition mask in range regardless.
 * @param {number} value
 * @returns {number}
 */
function clampUnit(value) {
  return Math.min(1, Math.max(0, value));
}

/**
 * Advances the field by one explicit Euler step and swaps the buffers, so after the call
 * field.u and field.v hold the new state. Edges wrap.
 *   du/dt = Du * lap(u) - u v^2 + feed (1 - u)
 *   dv/dt = Dv * lap(v) + u v^2 - (feed + kill) v
 * @param {{ size: number, u: Float32Array, v: Float32Array, nextU: Float32Array, nextV: Float32Array }} field
 * @param {{ diffusionU: number, diffusionV: number, feed: number, kill: number, timeStep: number,
 *   laplacian: { center: number, edge: number, corner: number } }} [params] Rates per step;
 *   defaults to config.grayScott.
 */
export function stepGrayScott(field, params = config.grayScott) {
  const { size, u, v, nextU, nextV } = field;
  const { diffusionU, diffusionV, feed, kill, timeStep, laplacian } = params;
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const index = y * size + x;
      const substrate = u[index];
      const catalyst = v[index];
      const reaction = substrate * catalyst * catalyst;
      const deltaU = diffusionU * laplacianAt(u, size, x, y, laplacian) - reaction + feed * (1 - substrate);
      const deltaV = diffusionV * laplacianAt(v, size, x, y, laplacian) + reaction - (feed + kill) * catalyst;
      nextU[index] = clampUnit(substrate + timeStep * deltaU);
      nextV[index] = clampUnit(catalyst + timeStep * deltaV);
    }
  }
  field.u = nextU;
  field.v = nextV;
  field.nextU = u;
  field.nextV = v;
}
