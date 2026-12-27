// Gray-Scott reaction-diffusion CPU step and the 32^3 noise volume:
// pure, seeded simulation math; no DOM, no three (core layer).

const NOISE_VOLUME_SIZE = 32; // spec: 32^3 volume for the volumetric effects
const NOISE_BASE_FREQUENCY = 4; // lattice cells per edge at octave 0
const NOISE_OCTAVES = 3;

// 9-point Laplacian weights (center, orthogonal, diagonal); they sum to zero.
const LAPLACIAN_CENTER = -1;
const LAPLACIAN_ORTHOGONAL = 0.2;
const LAPLACIAN_DIAGONAL = 0.05;

/**
 * Default Gray-Scott parameters: the classic set (diffusion 1 / 0.5,
 * feed 0.037, kill 0.06) where seeded spots persist and split. The
 * diffusion coefficients assume dt = 1 per step.
 */
export const GRAY_SCOTT_DEFAULTS = {
  diffusionU: 1.0,
  diffusionV: 0.5,
  feed: 0.037,
  kill: 0.06,
};

/**
 * Advances the Gray-Scott reaction-diffusion model by one explicit-Euler
 * step (dt = 1). Reads `from`, writes `out`; ping-pong the two buffer
 * pairs so the step allocates nothing. Boundaries wrap (periodic), which
 * keeps the field tileable for the living-skin act.
 * @param {{ u: Float32Array, v: Float32Array, width: number, height: number }} from current state
 * @param {{ diffusionU?: number, diffusionV?: number, feed?: number, kill?: number }} [params] overrides for GRAY_SCOTT_DEFAULTS
 * @param {{ u: Float32Array, v: Float32Array }} out pre-allocated output buffers, at least width * height long
 * @throws {Error} when any buffer is smaller than width * height
 */
export function grayScottStep(from, params = {}, out) {
  const { width, height, u, v } = from;
  const size = width * height;
  if (u.length < size || v.length < size || out.u.length < size || out.v.length < size) {
    throw new Error("grayScottStep: buffer smaller than width * height");
  }
  const du = params.diffusionU ?? GRAY_SCOTT_DEFAULTS.diffusionU;
  const dv = params.diffusionV ?? GRAY_SCOTT_DEFAULTS.diffusionV;
  const feed = params.feed ?? GRAY_SCOTT_DEFAULTS.feed;
  const kill = params.kill ?? GRAY_SCOTT_DEFAULTS.kill;
  for (let y = 0; y < height; y += 1) {
    const rowUp = ((y - 1 + height) % height) * width;
    const row = y * width;
    const rowDown = ((y + 1) % height) * width;
    for (let x = 0; x < width; x += 1) {
      const left = (x - 1 + width) % width;
      const right = (x + 1) % width;
      const i = row + x;
      const uCenter = u[i];
      const vCenter = v[i];
      const lapU =
        LAPLACIAN_CENTER * uCenter +
        LAPLACIAN_ORTHOGONAL * (u[row + left] + u[row + right] + u[rowUp + x] + u[rowDown + x]) +
        LAPLACIAN_DIAGONAL * (u[rowUp + left] + u[rowUp + right] + u[rowDown + left] + u[rowDown + right]);
      const lapV =
        LAPLACIAN_CENTER * vCenter +
        LAPLACIAN_ORTHOGONAL * (v[row + left] + v[row + right] + v[rowUp + x] + v[rowDown + x]) +
        LAPLACIAN_DIAGONAL * (v[rowUp + left] + v[rowUp + right] + v[rowDown + left] + v[rowDown + right]);
      const uvv = uCenter * vCenter * vCenter;
      out.u[i] = uCenter + du * lapU - uvv + feed * (1 - uCenter);
      out.v[i] = vCenter + dv * lapV + uvv - (feed + kill) * vCenter;
    }
  }
}

/**
 * Generates a tileable 32^3 value-noise (fBm) volume for the volumetric
 * effects: smooth multi-octave noise (not white noise), periodic on all
 * axes so it tiles. Index layout: (z * size + y) * size + x.
 * @param {{ size?: number, octaves?: number, baseFrequency?: number }} [params] size: voxels per edge (default 32); octaves: noise octaves (default 3); baseFrequency: lattice cells per edge at octave 0 (default 4)
 * @param {() => number} rng seeded generator (mulberry32); equal seeds give equal data
 * @returns {Float32Array} size^3 values in [0, 1]
 */
export function createNoiseVolume(params = {}, rng) {
  const size = params.size ?? NOISE_VOLUME_SIZE;
  const octaveCount = params.octaves ?? NOISE_OCTAVES;
  const baseFrequency = params.baseFrequency ?? NOISE_BASE_FREQUENCY;
  const layers = [];
  let amplitudeSum = 0;
  for (let k = 0; k < octaveCount; k += 1) {
    const frequency = baseFrequency * 2 ** k;
    const amplitude = 0.5 ** k;
    const lattice = new Float32Array(frequency ** 3);
    for (let i = 0; i < lattice.length; i += 1) {
      lattice[i] = rng();
    }
    layers.push({ frequency, amplitude, lattice });
    amplitudeSum += amplitude;
  }
  const data = new Float32Array(size ** 3);
  for (let z = 0; z < size; z += 1) {
    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1) {
        let value = 0;
        for (let k = 0; k < layers.length; k += 1) {
          const layer = layers[k];
          value += layer.amplitude * sampleLattice(layer.lattice, layer.frequency, size, x, y, z);
        }
        data[(z * size + y) * size + x] = value / amplitudeSum;
      }
    }
  }
  return data;
}

// Trilinear interpolation of one noise lattice with smoothstep fade;
// lattice indices wrap, so the sampled volume is periodic on all axes.
function sampleLattice(lattice, frequency, size, x, y, z) {
  const fx = (x / size) * frequency;
  const fy = (y / size) * frequency;
  const fz = (z / size) * frequency;
  const x0 = Math.floor(fx) % frequency;
  const y0 = Math.floor(fy) % frequency;
  const z0 = Math.floor(fz) % frequency;
  const x1 = (x0 + 1) % frequency;
  const y1 = (y0 + 1) % frequency;
  const z1 = (z0 + 1) % frequency;
  const tx = smoothstep(fx - Math.floor(fx));
  const ty = smoothstep(fy - Math.floor(fy));
  const tz = smoothstep(fz - Math.floor(fz));
  const rowStride = frequency;
  const planeStride = frequency * frequency;
  const l000 = lattice[z0 * planeStride + y0 * rowStride + x0];
  const l100 = lattice[z0 * planeStride + y0 * rowStride + x1];
  const l010 = lattice[z0 * planeStride + y1 * rowStride + x0];
  const l110 = lattice[z0 * planeStride + y1 * rowStride + x1];
  const l001 = lattice[z1 * planeStride + y0 * rowStride + x0];
  const l101 = lattice[z1 * planeStride + y0 * rowStride + x1];
  const l011 = lattice[z1 * planeStride + y1 * rowStride + x0];
  const l111 = lattice[z1 * planeStride + y1 * rowStride + x1];
  const c00 = l000 + (l100 - l000) * tx;
  const c10 = l010 + (l110 - l010) * tx;
  const c01 = l001 + (l101 - l001) * tx;
  const c11 = l011 + (l111 - l011) * tx;
  const c0 = c00 + (c10 - c00) * ty;
  const c1 = c01 + (c11 - c01) * ty;
  return c0 + (c1 - c0) * tz;
}

// Smoothstep fade: zero slope at the lattice planes hides the grid.
function smoothstep(t) {
  return t * t * (3 - 2 * t);
}