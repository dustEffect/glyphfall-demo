/**
 * The three tileable PBR sets (paper, dull ink/iron, red-signal data
 * stripes) as pure (params, rng) -> data generators, plus the DataTexture
 * wrap that applies the contract's texture rules. The signal emissive is a
 * grid of random PRNG glyphs; its high-band modulation happens in the
 * scene shader through the uHigh uniform, not at generation time.
 */
import { mulberry32 } from '../core/prng.js';
import { PALETTE, PBR_TEXTURE_SIZE } from '../core/config.js';
import { GLYPH_LIST } from './glyphs.js';
import { createGlyphSdfData } from './sdf-atlas.js';
import { getMaxAnisotropy } from './renderer.js';

const TAU = Math.PI * 2;

/** Tile pixels per glyph cell of the signal grid: a 16x16 grid at 1024. */
export const SIGNAL_CELL_SIZE = 64;

/** Maps every PBR set carries; the signal set adds emissive. */
export const PBR_MAPS = Object.freeze(['albedo', 'normal', 'roughness', 'ao']);

const BASE_COLORS = Object.freeze({
  paper: hexToRgb(PALETTE.paper),
  ink: hexToRgb(PALETTE.ink),
  signal: hexToRgb(PALETTE.signal),
});

const ROUGHNESS_BASE = Object.freeze({ paper: 205, ink: 174, signal: 132 });

/** The emissive grid colors: full signal red on, dark seam color off. */
const EMISSIVE_ON = Object.freeze([255, 59, 31]);
const EMISSIVE_OFF = Object.freeze([30, 7, 4]);

/**
 * @param {string} hex A #rrggbb color from the palette.
 * @returns {number[]} [r, g, b] in 0..255.
 */
function hexToRgb(hex) {
  return [
    parseInt(hex.slice(1, 3), 16),
    parseInt(hex.slice(3, 5), 16),
    parseInt(hex.slice(5, 7), 16),
  ];
}

/**
 * Draw the per-map phase angles from the rng (plus, for the signal set,
 * the grid glyph choices and their rasterized SDFs).
 * @param {{ kind: string, side?: number }} params The material family and the tile side in pixels.
 * @param {() => number} rng Seeded PRNG, consumed in a fixed order.
 * @returns {{ side: number, angle: number, tilt: number, cells?: number, choices?: number[], glyphSdfs?: Map<number, Uint8Array> }}
 */
export function createPbrPhases({ kind, side = PBR_TEXTURE_SIZE } = {}, rng = mulberry32(0)) {
  if (!Object.hasOwn(BASE_COLORS, kind)) throw new RangeError(`Unknown PBR kind: ${kind}`);
  const angle = TAU * rng();
  const tilt = TAU * rng();
  if (kind !== 'signal') return Object.freeze({ side, angle, tilt });

  const cells = Math.max(1, Math.floor(side / SIGNAL_CELL_SIZE));
  const choices = Array.from({ length: cells * cells }, () => Math.floor(rng() * GLYPH_LIST.length));
  const glyphSdfs = new Map();
  for (const glyphIndex of new Set(choices)) {
    glyphSdfs.set(
      glyphIndex,
      createGlyphSdfData({ character: GLYPH_LIST[glyphIndex], side: SIGNAL_CELL_SIZE }, rng),
    );
  }
  return Object.freeze({ side, angle, tilt, cells, choices, glyphSdfs });
}

function sampleSignalEmissive(u, v, phases) {
  const { side, cells, choices, glyphSdfs } = phases;
  const cellPx = side / cells;
  // Pixel-space arithmetic: (u + 1) * side differs from u * side by the
  // whole side, so the wrapped sample is exact and the tile is periodic.
  const localX = (u * side) % cellPx;
  const localY = (v * side) % cellPx;
  const margin = cellPx * 0.1;
  if (localX < margin || localX >= cellPx - margin || localY < margin || localY >= cellPx - margin) {
    return EMISSIVE_OFF;
  }
  const cellX = Math.floor((u * side) / cellPx) % cells;
  const cellY = Math.floor((v * side) / cellPx) % cells;
  const glyph = glyphSdfs.get(choices[cellY * cells + cellX]);
  const sx = Math.min(SIGNAL_CELL_SIZE - 1, Math.floor(((localX - margin) / (cellPx - 2 * margin)) * cellPx));
  const sy = Math.min(SIGNAL_CELL_SIZE - 1, Math.floor(((localY - margin) / (cellPx - 2 * margin)) * cellPx));
  return glyph[sy * SIGNAL_CELL_SIZE + sx] >= 128 ? EMISSIVE_ON : EMISSIVE_OFF;
}

/**
 * Sample one PBR map at normalized tile coordinates. Every field is built
 * from integer multiples of TAU in u and v, so it is periodic: the
 * opposite edges of the tile match.
 * @param {string} kind The material family (paper, ink, signal).
 * @param {'albedo'|'normal'|'roughness'|'ao'|'emissive'} map The map channel.
 * @param {number} u Normalized tile coordinate in [0, 1) (wraps at 1).
 * @param {number} v Normalized tile coordinate in [0, 1) (wraps at 1).
 * @param {object} phases The output of createPbrPhases for this kind.
 * @returns {number[]} [r, g, b] in 0..255.
 */
export function samplePbrField(kind, map, u, v, phases) {
  if (kind === 'signal' && map === 'emissive') return sampleSignalEmissive(u, v, phases);
  const { angle, tilt } = phases;
  const fiber = Math.sin(TAU * 37 * v + 0.4 * Math.sin(TAU * 6 * u + tilt) + angle) * 0.035;
  const grain =
    Math.sin(TAU * (73 * u + 151 * v) + angle) * 0.018 +
    Math.sin(TAU * (211 * u - 89 * v) - tilt) * 0.009;
  const crease = Math.pow(Math.max(0, Math.sin(TAU * (3 * u + 2 * v) + angle)), 18) * 0.12;

  if (map === 'albedo') {
    const base = BASE_COLORS[kind];
    const variation = 1 + fiber + grain - crease;
    return [base[0] * variation, base[1] * variation, base[2] * variation];
  }
  if (map === 'normal') {
    return [128 + fiber * 360, 128 + grain * 320, 250 - crease * 180];
  }
  if (map === 'roughness') {
    const level = ROUGHNESS_BASE[kind] + grain * 250 + crease * 55;
    return [level, level, level];
  }
  const level = 244 - Math.abs(fiber) * 170 - crease * 95;
  return [level, level, level];
}

/**
 * Generate one PBR set: albedo, normal, roughness and AO (plus the
 * emissive glyph grid for the signal set).
 * @param {{ kind: string, side?: number }} params The material family and tile side in pixels.
 * @param {() => number} rng Seeded PRNG, consumed by the phases and the glyph SDFs.
 * @returns {{ albedo: Uint8Array, normal: Uint8Array, roughness: Uint8Array, ao: Uint8Array, emissive?: Uint8Array }}
 *   RGBA buffers of side^2 * 4 bytes each.
 */
export function generatePbrSetData({ kind, side = PBR_TEXTURE_SIZE } = {}, rng = mulberry32(0)) {
  if (!Object.hasOwn(BASE_COLORS, kind)) throw new RangeError(`Unknown PBR kind: ${kind}`);
  if (!Number.isInteger(side) || side < 1) throw new RangeError('PBR side must be a positive integer.');
  const phases = createPbrPhases({ kind, side }, rng);
  const maps = kind === 'signal' ? [...PBR_MAPS, 'emissive'] : PBR_MAPS;
  const set = {};
  for (const map of maps) {
    const data = new Uint8Array(side * side * 4);
    for (let y = 0; y < side; y += 1) {
      for (let x = 0; x < side; x += 1) {
        const value = samplePbrField(kind, map, (x + 0.5) / side, (y + 0.5) / side, phases);
        const offset = (y * side + x) * 4;
        data[offset] = Math.max(0, Math.min(255, Math.round(value[0])));
        data[offset + 1] = Math.max(0, Math.min(255, Math.round(value[1])));
        data[offset + 2] = Math.max(0, Math.min(255, Math.round(value[2])));
        data[offset + 3] = 255;
      }
    }
    set[map] = data;
  }
  return set;
}

/**
 * Build the three PBR texture sets with the contract's texture rules:
 * SRGBColorSpace only on albedo, RepeatWrapping, mipmaps, anisotropy from
 * the renderer capabilities. Yields between maps so the loading screen
 * keeps running.
 * @param {object} THREE The injected three.js namespace (DataTexture).
 * @param {object} renderer The WebGL2 renderer, for max anisotropy.
 * @param {{ side?: number, seed?: number, onProgress?: (fraction: number) => void, yieldFrame?: () => Promise<void> }} options
 *   Tile side in pixels, the mulberry32 seed, and the progress hooks.
 * @returns {Promise<object>} Material names mapped to their texture maps.
 */
export async function createPbrTextureSets(
  THREE,
  renderer,
  { side = PBR_TEXTURE_SIZE, seed = 1, onProgress = () => {}, yieldFrame = () => new Promise((resolve) => { setTimeout(resolve, 0); }) } = {},
) {
  const rng = mulberry32(seed);
  const sets = {};
  const jobs = [
    ['paper', PBR_MAPS],
    ['ink', PBR_MAPS],
    ['signal', [...PBR_MAPS, 'emissive']],
  ];
  const total = jobs.reduce((sum, [, maps]) => sum + maps.length, 0);
  const anisotropy = getMaxAnisotropy(renderer);
  let completed = 0;
  for (const [kind, maps] of jobs) {
    const data = generatePbrSetData({ kind, side }, rng);
    sets[kind] = {};
    for (const map of maps) {
      const texture = new THREE.DataTexture(data[map], side, side, THREE.RGBAFormat, THREE.UnsignedByteType);
      texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
      texture.magFilter = THREE.LinearFilter;
      texture.minFilter = THREE.LinearMipmapLinearFilter;
      texture.generateMipmaps = true;
      texture.anisotropy = anisotropy;
      texture.colorSpace = map === 'albedo' ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      texture.needsUpdate = true;
      sets[kind][map] = texture;
      completed += 1;
      onProgress(completed / total);
      await yieldFrame();
    }
  }
  return sets;
}
