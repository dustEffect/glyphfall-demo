// Pure pixel generators for the procedural textures: seeded determinism
// and progress yields so the loader can breathe between row bands.
const TAU = Math.PI * 2;

/** Parses '#rrggbb' into [r, g, b] floats in [0, 1]. */
export function hexToRgb01(hex) {
  const int = Number.parseInt(hex.slice(1), 16);
  return [((int >> 16) & 255) / 255, ((int >> 8) & 255) / 255, (int & 255) / 255];
}

function fade(t) { return t * t * (3 - 2 * t); }
function wrapIndex(i, size) { return ((i % size) + size) % size; }
function clamp01(x) { return x < 0 ? 0 : (x > 1 ? 1 : x); }

/** Fills an L^D lattice of values in [0, 1) from the rng. */
function createLattice(cells, rng) {
  const values = new Float32Array(cells);
  for (let i = 0; i < cells; i += 1) values[i] = rng();
  return values;
}

/** Tileable trilinear value noise (lattice-space coords, wrap mod L -> the
 * field is periodic over the whole texture). fz = 0 returns the bilinear
 * mix over an L^2 lattice (the 2D callers allocate exactly that). */
function sampleLattice3D(lattice, values, fx, fy, fz) {
  const x0 = Math.floor(fx), y0 = Math.floor(fy);
  const tx = fade(fx - x0), ty = fade(fy - y0);
  const xa = wrapIndex(x0, lattice), xb = wrapIndex(x0 + 1, lattice);
  const ya = wrapIndex(y0, lattice), yb = wrapIndex(y0 + 1, lattice);
  const stride = lattice * lattice;
  const x00 = values[ya * lattice + xa] * (1 - tx) + values[ya * lattice + xb] * tx;
  const x10 = values[yb * lattice + xa] * (1 - tx) + values[yb * lattice + xb] * tx;
  const z0 = Math.floor(fz);
  const tz = fade(fz - z0);
  if (tz === 0) return x00 * (1 - ty) + x10 * ty; // 2D case: no z layer exists
  const za = wrapIndex(z0, lattice), zb = wrapIndex(z0 + 1, lattice);
  const rowA = za * stride + ya * lattice, rowB = zb * stride + ya * lattice;
  const rowC = za * stride + yb * lattice, rowD = zb * stride + yb * lattice;
  const x01 = values[rowB + xa] * (1 - tx) + values[rowB + xb] * tx;
  const x11 = values[rowD + xa] * (1 - tx) + values[rowD + xb] * tx;
  const yLo = x00 * (1 - ty) + x10 * ty;
  const yHi = x01 * (1 - ty) + x11 * ty;
  return yLo * (1 - tz) + yHi * tz;
}

/** Sobel gradient (torus wrap) at (x, y), written into preallocated `out`. */
function sobelInto(field, width, height, x, y, out) {
  const xl = wrapIndex(x - 1, width), xr = wrapIndex(x + 1, width);
  const yu = wrapIndex(y - 1, height) * width, yd = wrapIndex(y + 1, height) * width;
  const row = y * width;
  const tl = field[yu + xl], tr = field[yu + xr], ml = field[row + xl], mr = field[row + xr];
  const tc = field[yu + x], bl = field[yd + xl], bc = field[yd + x], br = field[yd + xr];
  out[0] = (tr + 2 * mr + br) - (tl + 2 * ml + bl);
  out[1] = (bl + 2 * bc + br) - (tl + 2 * tc + tr);
}

/** Height field -> tangent-space normal map (Sobel, OpenGL +Y up).
 * @param {Float32Array} field Height values, width x height texels.
 * @param {{strength: number}} params Gradient gain (unitless).
 * @returns {object} {width, height, channels: 3, data: Uint8ClampedArray}. */
export function heightToNormal(field, width, height, params) {
  const data = new Uint8ClampedArray(width * height * 3);
  const out = new Float32Array(2); // reused per pixel: no allocations
  const { strength } = params;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      sobelInto(field, width, height, x, y, out);
      const nx = -out[0] * strength, ny = -out[1] * strength;
      const inv = 1 / Math.sqrt(nx * nx + ny * ny + 1);
      const o = (y * width + x) * 3;
      data[o] = Math.round((nx * inv * 0.5 + 0.5) * 255);
      data[o + 1] = Math.round((ny * inv * 0.5 + 0.5) * 255);
      data[o + 2] = Math.round((inv * 0.5 + 0.5) * 255);
    }
  }
  return { width, height, channels: 3, data };
}

/** Height field -> roughness: base + slope gain (walls read rougher).
 * @param {Float32Array} field Height values, width x height texels.
 * @param {{base: number, slope: number}} params Unitless roughness terms.
 * @returns {object} {width, height, channels: 1, data: Uint8ClampedArray}. */
export function heightToRoughness(field, width, height, params) {
  const data = new Uint8ClampedArray(width * height);
  const out = new Float32Array(2);
  const { base, slope } = params;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      sobelInto(field, width, height, x, y, out);
      const magnitude = Math.sqrt(out[0] * out[0] + out[1] * out[1]);
      data[y * width + x] = Math.round(clamp01(base + slope * magnitude) * 255);
    }
  }
  return { width, height, channels: 1, data };
}

/** Height field -> albedo: color ramp low->high over the normalized height. */
function heightToTintedAlbedo(field, width, height, low, high) {
  const data = new Uint8ClampedArray(width * height * 3);
  const dr = (high[0] - low[0]) * 255, dg = (high[1] - low[1]) * 255, db = (high[2] - low[2]) * 255;
  for (let i = 0; i < field.length; i += 1) {
    const t = clamp01(field[i]), o = i * 3;
    data[o] = low[0] * 255 + dr * t;
    data[o + 1] = low[1] * 255 + dg * t;
    data[o + 2] = low[2] * 255 + db * t;
  }
  return { width, height, channels: 3, data };
}

/** Shared tail of the PBR generators: albedo + normal + roughness of a field. */
function pbrFromField(field, params) {
  const { width, height } = params;
  return {
    albedo: heightToTintedAlbedo(field, width, height, params.albedoLow, params.albedoHigh),
    normal: heightToNormal(field, width, height, { strength: params.normalStrength }),
    roughness: heightToRoughness(field, width, height,
      { base: params.roughnessBase, slope: params.roughnessSlope }),
  };
}

/** Sand PBR set: anisotropic ripples (integer-frequency waves distorted by
 * wrapped noise). params: createSandPbrParams; rng: seeded PRNG.
 * @param {(f: number) => void | Promise<void>} [reportProgress] Awaited
 *   between row bands (0..1). Returns PBR set {albedo, normal, roughness}. */
export async function generateSandPbr(params, rng, reportProgress) {
  const report = reportProgress || (() => {}), { width, height } = params;
  const field = new Float32Array(width * height);
  const warp = createLattice(params.warpLattice * params.warpLattice, rng);
  const grain = createLattice(params.grainLattice * params.grainLattice, rng);
  // Wave tables prepared once (no rng and no allocation inside the pixel loop).
  const waveCount = params.waves.length;
  const table = new Float32Array(waveCount * 4); // [kx/W, ky/H, amp, phase]
  for (let w = 0; w < waveCount; w += 1) {
    const wave = params.waves[w]; // integer kx/ky cycles per size: tileable
    table.set([wave[0] / width, wave[1] / height, wave[2], rng() * TAU], w * 4);
  }
  const warpStep = params.warpLattice / width, warpStepY = params.warpLattice / height;
  const grainStep = params.grainLattice / width, grainStepY = params.grainLattice / height;
  const bands = Math.max(1, Math.ceil(height / params.chunkRows));
  for (let band = 0; band < bands; band += 1) {
    const y1 = Math.min(height, (band + 1) * params.chunkRows);
    for (let y = band * params.chunkRows; y < y1; y += 1) {
      const row = y * width, warpY = y * warpStepY, grainY = y * grainStepY;
      for (let x = 0; x < width; x += 1) {
        const warpValue = sampleLattice3D(params.warpLattice, warp,
          x * warpStep, warpY, 0) - 0.5;
        const phaseWarp = warpValue * TAU * params.warpStrength;
        let h = 0;
        for (let w = 0; w < waveCount; w += 1) {
          const t4 = w * 4;
          h += table[t4 + 2] * Math.sin(TAU * (table[t4] * x + table[t4 + 1] * y)
            + table[t4 + 3] + phaseWarp);
        }
        h += params.grainAmount * (sampleLattice3D(params.grainLattice, grain,
          x * grainStep, grainY, 0) - 0.5);
        field[row + x] = 0.5 + 0.5 * h;
      }
    }
    await report((band + 1) / bands);
  }
  return pbrFromField(field, params);
}

/** Jittered feature points, per-column heights and the fine noise lattice. */
function basaltSetup(params, rng) {
  const cellCount = params.cellsX * params.cellsY;
  const points = new Float32Array(cellCount * 2), columnHeight = new Float32Array(cellCount);
  for (let c = 0; c < cellCount; c += 1) {
    points[c * 2] = rng(); points[c * 2 + 1] = rng();
    columnHeight[c] = (rng() - 0.5) * params.heightVariation;
  }
  const noise = createLattice(params.noiseLattice * params.noiseLattice, rng);
  return { points, columnHeight, noise };
}

/** Basalt PBR set: columnar voronoi (jittered wrapping grid, taller cells
 * vertically) with smooth crack grooves. params: createBasaltPbrParams.
 * @param {(f: number) => void | Promise<void>} [reportProgress] Awaited
 *   between row bands (0..1). Returns PBR set {albedo, normal, roughness}. */
export async function generateBasaltPbr(params, rng, reportProgress) {
  const report = reportProgress || (() => {}), { width, height, cellsX, cellsY } = params;
  const { points, columnHeight, noise } = basaltSetup(params, rng);
  const noiseStep = params.noiseLattice / width, noiseStepY = params.noiseLattice / height;
  const cellStepX = cellsX / width, cellStepY = cellsY / height;
  const field = new Float32Array(width * height);
  const bands = Math.max(1, Math.ceil(height / params.chunkRows));
  for (let band = 0; band < bands; band += 1) {
    const y1 = Math.min(height, (band + 1) * params.chunkRows);
    for (let y = band * params.chunkRows; y < y1; y += 1) {
      const cy = (y + 0.5) * cellStepY, cellRow = Math.floor(cy);
      const row = y * width, noiseY = y * noiseStepY;
      for (let x = 0; x < width; x += 1) {
        const cx = (x + 0.5) * cellStepX, cellCol = Math.floor(cx);
        // Torus voronoi: 3x3 wrapped neighbour cells give the F1/F2 pair.
        let first = Infinity, second = Infinity, owner = 0;
        for (let dy = -1; dy <= 1; dy += 1) {
          const gy = wrapIndex(cellRow + dy, cellsY);
          for (let dx = -1; dx <= 1; dx += 1) {
            const cell = gy * cellsX + wrapIndex(cellCol + dx, cellsX);
            const ddx = cx - cellCol - dx - points[cell * 2];
            const ddy = cy - cellRow - dy - points[cell * 2 + 1];
            const d = Math.sqrt(ddx * ddx + ddy * ddy);
            if (d < first) { second = first; first = d; owner = cell; }
            else if (d < second) { second = d; }
          }
        }
        // Smooth groove at cell borders: bounded gradient keeps tiling tight.
        const groove = 1 - fade(clamp01((second - first) / params.crackWidth));
        const fine = sampleLattice3D(params.noiseLattice, noise,
          x * noiseStep, noiseY, 0) - 0.5;
        field[row + x] = 0.5 + columnHeight[owner]
          - params.grooveDepth * groove + params.noiseAmount * fine;
      }
    }
    await report((band + 1) / bands);
  }
  return pbrFromField(field, params);
}

/** Tileable 3D periodic value noise (Data3DTexture input): two octaves of
 * wrapped-lattice noise. params: createNoise3DParams; rng: seeded PRNG.
 * @param {(f: number) => void | Promise<void>} [reportProgress] Awaited
 *   between z-slice bands (0..1). Returns {size, width, height, depth, channels: 1, data}. */
export async function generateNoise3D(params, rng, reportProgress) {
  const report = reportProgress || (() => {}), { size, lattice, origin, octaveFrequency, octaveGain } = params;
  const values = createLattice(lattice * lattice * lattice, rng), data = new Float32Array(size * size * size);
  const baseStep = lattice / size, bands = Math.max(1, Math.ceil(size / params.bandSlices));
  for (let band = 0; band < bands; band += 1) {
    const z1 = Math.min(size, (band + 1) * params.bandSlices);
    for (let z = band * params.bandSlices; z < z1; z += 1) {
      const pz = (z + origin[2]) * baseStep;
      for (let y = 0; y < size; y += 1) {
        const py = (y + origin[1]) * baseStep;
        const slice = (z * size + y) * size;
        for (let x = 0; x < size; x += 1) {
          const px = (x + origin[0]) * baseStep;
          const n1 = sampleLattice3D(lattice, values, px, py, pz);
          const n2 = sampleLattice3D(lattice, values, px * octaveFrequency,
            py * octaveFrequency, pz * octaveFrequency);
          data[slice + x] = (n1 + octaveGain * n2) / (1 + octaveGain);
        }
      }
    }
    await report((band + 1) / bands);
  }
  return { size, width: size, height: size, depth: size, channels: 1, data };
}

/** 1D LUT (256 px, RGBA) for jellyfish translucency (color + alpha ramp).
 * @param {object} params From createLutParams.
 * @param {(f: number) => void | Promise<void>} [reportProgress] Awaited
 *   between chunks (0..1). Returns {width, height: 1, channels: 4, data}. */
export async function generateTranslucencyLut(params, reportProgress) {
  const report = reportProgress || (() => {}), { size, from, to, alphaFrom, alphaTo, gamma } = params;
  const data = new Uint8ClampedArray(size * 4);
  for (let i = 0; i < size; i += 1) {
    const t = i / (size - 1);
    const shaped = Math.pow(t, gamma);
    const o = i * 4;
    data[o] = (from[0] + (to[0] - from[0]) * shaped) * 255;
    data[o + 1] = (from[1] + (to[1] - from[1]) * shaped) * 255;
    data[o + 2] = (from[2] + (to[2] - from[2]) * shaped) * 255;
    data[o + 3] = (alphaFrom + (alphaTo - alphaFrom) * t) * 255;
    if (i % params.chunkRows === params.chunkRows - 1) await report((i + 1) / size);
  }
  await report(1);
  return { width: size, height: 1, channels: 4, data };
}