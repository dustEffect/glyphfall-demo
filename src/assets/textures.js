// Tileable PBR pixel-data generators (paper, ink/iron, data stripes) for Glyphfall.
// Pure (params, rng) -> typed arrays: no DOM, no three, no fetches (contract rule 7).

import { PALETTE } from "../config.js";

/** Contract texture edge in pixels (spec: 1024x1024 PBR sets). */
export const TEXTURE_SIZE = 1024;

function buildLattice(cellsX, cellsY, rng) {
  const lattice = new Float32Array(cellsX * cellsY);
  for (let i = 0; i < lattice.length; i += 1) lattice[i] = rng();
  return lattice;
}

function smoothstep(t) {
  return t * t * (3 - 2 * t);
}

function latticeValue(lattice, cellsX, cellsY, ix, iy) {
  // Wrap indices: this is what makes the noise exactly tileable.
  const wx = ((ix % cellsX) + cellsX) % cellsX;
  const wy = ((iy % cellsY) + cellsY) % cellsY;
  return lattice[wy * cellsX + wx];
}

function valueNoise(x, y, octave) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = smoothstep(x - ix);
  const fy = smoothstep(y - iy);
  const { lattice, cellsX, cellsY } = octave;
  const v00 = latticeValue(lattice, cellsX, cellsY, ix, iy);
  const v10 = latticeValue(lattice, cellsX, cellsY, ix + 1, iy);
  const v01 = latticeValue(lattice, cellsX, cellsY, ix, iy + 1);
  const v11 = latticeValue(lattice, cellsX, cellsY, ix + 1, iy + 1);
  const top = v00 + (v10 - v00) * fx;
  const bottom = v01 + (v11 - v01) * fx;
  return top + (bottom - top) * fy;
}

/**
 * Creates a tileable multi-octave value-noise sampler: exactly 1-periodic in
 * u and v, so textures built from it wrap seamlessly (contract: periodic noise).
 * Lattice cells are integer counts across [0, 1), independent of texture size.
 * @param {{cellsX?: number, cellsY?: number, octaves?: number}} [params] lattice cells per axis and octave count
 * @param {() => number} rng seeded generator (mulberry32); equal seeds yield equal noise
 * @returns {(u: number, v: number) => number} sampler, u/v in texture coordinates, returns floats in [0, 1)
 */
export function makeTileableNoise2D({ cellsX = 4, cellsY = 4, octaves = 4 } = {}, rng) {
  const octaveList = [];
  let amplitudeSum = 0;
  let amplitude = 1;
  for (let o = 0; o < octaves; o += 1) {
    const scale = 2 ** o;
    octaveList.push({
      lattice: buildLattice(cellsX * scale, cellsY * scale, rng),
      cellsX: cellsX * scale,
      cellsY: cellsY * scale,
      amplitude,
    });
    amplitudeSum += amplitude;
    amplitude *= 0.5;
  }
  return function sample(u, v) {
    let sum = 0;
    for (const octave of octaveList) {
      // Integer cell counts keep sample(u+1) bit-identical to sample(u).
      sum += octave.amplitude * valueNoise(u * octave.cellsX, v * octave.cellsY, octave);
    }
    return sum / amplitudeSum;
  };
}

// Local copy on purpose: the assets import rule (ARCHITECTURE.md rule 3)
// forbids assets/* importing each other, so palette.js carries its own too.
function hexToRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function clamp255(value) {
  return Math.max(0, Math.min(255, Math.round(value)));
}

function setGray(map, index, value) {
  const b = clamp255(value);
  map[index] = b;
  map[index + 1] = b;
  map[index + 2] = b;
  map[index + 3] = 255;
}

/**
 * Converts a height field to a tangent-space normal map. Central differences
 * with wrapped sampling keep the normals tileable like the height itself.
 * @param {Float32Array} height row-major heights in [0, 1], length size*size
 * @param {number} size texture edge in pixels
 * @param {number} strength slope gain (dimensionless)
 * @returns {Uint8Array} RGBA normals; flat areas encode (128, 128, 255)
 */
function heightToNormalMap(height, size, strength) {
  const out = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y += 1) {
    const rowUp = ((y - 1 + size) % size) * size;
    const rowDown = ((y + 1) % size) * size;
    const row = y * size;
    for (let x = 0; x < size; x += 1) {
      const left = height[row + ((x - 1 + size) % size)];
      const right = height[row + ((x + 1) % size)];
      const dx = (left - right) * strength;
      const dy = (height[rowUp + x] - height[rowDown + x]) * strength;
      const inv = 1 / Math.sqrt(dx * dx + dy * dy + 1);
      const i = (row + x) * 4;
      out[i] = clamp255((dx * inv * 0.5 + 0.5) * 255);
      out[i + 1] = clamp255((dy * inv * 0.5 + 0.5) * 255);
      out[i + 2] = clamp255((inv * 0.5 + 0.5) * 255);
      out[i + 3] = 255;
    }
  }
  return out;
}

/**
 * Generates the paper PBR set: directional fibers + grain + fold veins.
 * Tileable; albedo is sRGB-ready (the consumer sets SRGBColorSpace, contract).
 * @param {{size?: number}} [params] size: texture edge in pixels (default TEXTURE_SIZE)
 * @param {() => number} rng seeded generator (mulberry32); equal seeds yield equal sets
 * @returns {{size: number, albedo: Uint8Array, normal: Uint8Array, roughness: Uint8Array, auxiliary: Uint8Array, auxiliaryKind: "ao"}} RGBA maps, size*size*4 bytes each
 */
export function generatePaperSet({ size = TEXTURE_SIZE } = {}, rng) {
  const fibers = makeTileableNoise2D({ cellsX: 3, cellsY: 48, octaves: 2 }, rng);
  const grain = makeTileableNoise2D({ cellsX: 24, cellsY: 24, octaves: 3 }, rng);
  const creases = makeTileableNoise2D({ cellsX: 3, cellsY: 3, octaves: 3 }, rng);
  const height = new Float32Array(size * size);
  const albedo = new Uint8Array(size * size * 4);
  const roughness = new Uint8Array(size * size * 4);
  const ao = new Uint8Array(size * size * 4);
  const [paperR, paperG, paperB] = hexToRgb(PALETTE.paper);
  for (let y = 0; y < size; y += 1) {
    const v = y / size;
    for (let x = 0; x < size; x += 1) {
      const u = x / size;
      const fiber = fibers(u, v);
      const fine = grain(u, v);
      // Fold veins: ridge lines where the low-frequency noise crosses 0.5.
      const vein = 1 - Math.abs(2 * creases(u, v) - 1);
      const h = 0.5 * fiber + 0.3 * fine + 0.2 * vein;
      height[y * size + x] = h;
      const i = (y * size + x) * 4;
      const shade = 0.94 + 0.14 * h - 0.16 * vein;
      albedo[i] = clamp255(paperR * shade);
      albedo[i + 1] = clamp255(paperG * shade);
      albedo[i + 2] = clamp255(paperB * shade);
      albedo[i + 3] = 255;
      setGray(roughness, i, (0.62 + 0.3 * h) * 255);
      setGray(ao, i, (1 - 0.35 * vein) * 255);
    }
  }
  return { size, albedo, normal: heightToNormalMap(height, size, 2.0), roughness, auxiliary: ao, auxiliaryKind: "ao" };
}

// Dull iron gray: ink lifted toward neutral gray where iron shows through.
const IRON_GRAY = [72, 72, 78];

/**
 * Generates the ink/iron PBR set: mottled dull ink with smoother metallic
 * iron patches. Tileable; albedo is sRGB-ready (contract).
 * @param {{size?: number}} [params] size: texture edge in pixels (default TEXTURE_SIZE)
 * @param {() => number} rng seeded generator (mulberry32); equal seeds yield equal sets
 * @returns {{size: number, albedo: Uint8Array, normal: Uint8Array, roughness: Uint8Array, auxiliary: Uint8Array, auxiliaryKind: "metalness"}} RGBA maps, size*size*4 bytes each
 */
export function generateInkIronSet({ size = TEXTURE_SIZE } = {}, rng) {
  const mottle = makeTileableNoise2D({ cellsX: 6, cellsY: 6, octaves: 4 }, rng);
  const patch = makeTileableNoise2D({ cellsX: 3, cellsY: 3, octaves: 3 }, rng);
  const [inkR, inkG, inkB] = hexToRgb(PALETTE.ink);
  const height = new Float32Array(size * size);
  const albedo = new Uint8Array(size * size * 4);
  const roughness = new Uint8Array(size * size * 4);
  const metalness = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y += 1) {
    const v = y / size;
    for (let x = 0; x < size; x += 1) {
      const u = x / size;
      const m = mottle(u, v);
      // Iron shows through where the low-frequency patch noise exceeds 0.55.
      const iron = Math.max(0, Math.min(1, (patch(u, v) - 0.55) / 0.25));
      const h = 0.6 * m + 0.4 * iron;
      height[y * size + x] = h;
      const i = (y * size + x) * 4;
      const shade = 0.88 + 0.24 * h;
      albedo[i] = clamp255((inkR + (IRON_GRAY[0] - inkR) * iron) * shade);
      albedo[i + 1] = clamp255((inkG + (IRON_GRAY[1] - inkG) * iron) * shade);
      albedo[i + 2] = clamp255((inkB + (IRON_GRAY[2] - inkB) * iron) * shade);
      albedo[i + 3] = 255;
      // Ink is rough; exposed iron is smoother and metallic.
      setGray(roughness, i, (0.85 - 0.5 * iron + 0.05 * m) * 255);
      setGray(metalness, i, iron * 255);
    }
  }
  return { size, albedo, normal: heightToNormalMap(height, size, 1.2), roughness, auxiliary: metalness, auxiliaryKind: "metalness" };
}

// Data stripes grid: random 5x7 glyph blocks inside horizontal bands
// (spec: "red signal data stripes ... grid of random glyphs from the PRNG").
const GLYPH_W = 5;
const GLYPH_H = 7;
const STRIPE_BANDS = 8;
const GLYPH_FILL_PROBABILITY = 0.45;
// Minimum band glow keeps every band visible, so the signal never vanishes.
const MIN_BAND_GLOW = 0.4;
// Cell edge at the contract size; other sizes use floor(size / 32) cells.
const CELL_TARGET_PX = 32;

/**
 * Pre-generates the random glyph bitmaps (one per grid cell) and band glows.
 * @param {number} cellsAcross grid cells per texture edge
 * @param {() => number} rng seeded generator (mulberry32)
 * @returns {{glyphBits: Uint8Array, bandGlow: Float32Array}} per-cell bitmap and per-band glow (MIN_BAND_GLOW..1)
 */
function createStripeGrid(cellsAcross, rng) {
  const glyphBits = new Uint8Array(cellsAcross * cellsAcross * GLYPH_W * GLYPH_H);
  for (let i = 0; i < glyphBits.length; i += 1) {
    glyphBits[i] = rng() < GLYPH_FILL_PROBABILITY ? 1 : 0;
  }
  const bandGlow = new Float32Array(STRIPE_BANDS);
  for (let b = 0; b < STRIPE_BANDS; b += 1) {
    bandGlow[b] = MIN_BAND_GLOW + (1 - MIN_BAND_GLOW) * rng();
  }
  return { glyphBits, bandGlow };
}

/**
 * Samples the glyph bit at pixel (x, y) of the stripe grid; 0 outside glyphs.
 * @param {object} grid geometry from generateDataStripesSet plus createStripeGrid data
 * @param {number} x pixel column
 * @param {number} y pixel row
 * @returns {number} 0 or 1
 */
function sampleGlyphBit(grid, x, y) {
  const cellRow = Math.floor(y / grid.cellPx);
  const cellCol = Math.floor(x / grid.cellPx);
  if (cellRow >= grid.cellsAcross || cellCol >= grid.cellsAcross) return 0;
  const gx = x - cellCol * grid.cellPx - grid.marginX;
  const gy = y - cellRow * grid.cellPx - grid.marginY;
  if (gx < 0 || gx >= GLYPH_W * grid.glyphPx || gy < 0 || gy >= GLYPH_H * grid.glyphPx) return 0;
  const bit = Math.floor(gy / grid.glyphPx) * GLYPH_W + Math.floor(gx / grid.glyphPx);
  return grid.glyphBits[(cellRow * grid.cellsAcross + cellCol) * GLYPH_W * GLYPH_H + bit];
}

/**
 * Generates the data-stripes PBR set: signal-red emissive "data stripes"
 * (grid of random glyphs in horizontal bands, modulated at render time by
 * the audio high band) over a dark mottled ink base. Tileable.
 * @param {{size?: number}} [params] size: texture edge in pixels (default TEXTURE_SIZE)
 * @param {() => number} rng seeded generator (mulberry32); equal seeds yield equal sets
 * @returns {{size: number, albedo: Uint8Array, normal: Uint8Array, roughness: Uint8Array, auxiliary: Uint8Array, auxiliaryKind: "emissive"}} RGBA maps, size*size*4 bytes each
 */
export function generateDataStripesSet({ size = TEXTURE_SIZE } = {}, rng) {
  const mottle = makeTileableNoise2D({ cellsX: 8, cellsY: 8, octaves: 3 }, rng);
  const [inkR, inkG, inkB] = hexToRgb(PALETTE.ink);
  const [sigR, sigG, sigB] = hexToRgb(PALETTE.signal);
  const cellsAcross = Math.max(1, Math.floor(size / CELL_TARGET_PX));
  const cellPx = Math.floor(size / cellsAcross);
  const glyphPx = Math.max(1, Math.floor((cellPx - 4) / GLYPH_H));
  const grid = Object.assign({ cellsAcross, cellPx, glyphPx }, createStripeGrid(cellsAcross, rng));
  grid.marginX = Math.floor((cellPx - GLYPH_W * glyphPx) / 2);
  grid.marginY = Math.floor((cellPx - GLYPH_H * glyphPx) / 2);
  const height = new Float32Array(size * size);
  const albedo = new Uint8Array(size * size * 4);
  const roughness = new Uint8Array(size * size * 4);
  const emissive = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y += 1) {
    const v = y / size;
    const glow = grid.bandGlow[Math.min(STRIPE_BANDS - 1, Math.floor(v * STRIPE_BANDS))];
    for (let x = 0; x < size; x += 1) {
      const m = mottle(x / size, v);
      const lit = sampleGlyphBit(grid, x, y);
      const i = (y * size + x) * 4;
      height[y * size + x] = m * 0.25;
      const shade = 0.85 + 0.3 * m;
      const tint = 0.18 * lit; // faint signal bleed where a glyph is lit
      albedo[i] = clamp255(inkR * shade * (1 - tint) + sigR * tint);
      albedo[i + 1] = clamp255(inkG * shade * (1 - tint) + sigG * tint);
      albedo[i + 2] = clamp255(inkB * shade * (1 - tint) + sigB * tint);
      albedo[i + 3] = 255;
      emissive[i] = clamp255(sigR * glow * lit);
      emissive[i + 1] = clamp255(sigG * glow * lit);
      emissive[i + 2] = clamp255(sigB * glow * lit);
      emissive[i + 3] = 255;
      setGray(roughness, i, (0.45 + 0.15 * m) * 255);
    }
  }
  return { size, albedo, normal: heightToNormalMap(height, size, 1.0), roughness, auxiliary: emissive, auxiliaryKind: "emissive" };
}