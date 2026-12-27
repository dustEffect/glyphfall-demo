// Signed distance fields of bitmap glyphs, as pure functions over typed arrays; gfx wraps
// the atlas in a DataTexture for crisp shader text and particle sampling (S:16).
import { config } from './config.js';
import { glyphBitmap } from './glyphs.js';

/** Fields are sampled at pixel centres, half a pixel in from the pixel corner. */
const PIXEL_CENTER = 0.5;
/** Atlas byte for distance 0: the glyph edge sits mid-range so both signs fit. */
const EDGE_BYTE = 128;
/** Largest value a Uint8 atlas texel can hold. */
const MAX_BYTE = 255;

/**
 * Glyph placement inside a square field: square cells, centred, with a margin on every
 * side so the outside distance has room to fall off before the field edge.
 * @param {number} columns
 * @param {number} rows
 * @param {number} size Field side in pixels.
 * @param {number} marginPixels
 * @returns {{ cellPixels: number, left: number, top: number, right: number, bottom: number }}
 */
function layoutGrid(columns, rows, size, marginPixels) {
  const usable = size - 2 * marginPixels;
  const cellPixels = Math.min(usable / columns, usable / rows);
  const left = (size - columns * cellPixels) / 2;
  const top = (size - rows * cellPixels) / 2;
  return { cellPixels, left, top, right: left + columns * cellPixels, bottom: top + rows * cellPixels };
}

/**
 * Euclidean distance from a point to an axis-aligned rectangle, 0 inside it.
 * @param {number} x
 * @param {number} y
 * @param {number} left
 * @param {number} top
 * @param {number} right
 * @param {number} bottom
 * @returns {number}
 */
function distanceToRectangle(x, y, left, top, right, bottom) {
  const dx = Math.max(left - x, 0, x - right);
  const dy = Math.max(top - y, 0, y - bottom);
  return Math.hypot(dx, dy);
}

/**
 * Distance from a point to the nearest cell whose filled state equals `filled`. Empty
 * space also continues past the grid, so for empty cells the grid border counts too.
 * Brute force over 35 cells is cheap enough at init time and is exact, unlike 8SSEDT.
 * @returns {number}
 */
function distanceToNearestCell(bitmap, columns, grid, x, y, filled) {
  let best = filled ? Infinity : Math.min(x - grid.left, grid.right - x, y - grid.top, grid.bottom - y);
  for (let cellIndex = 0; cellIndex < bitmap.length; cellIndex += 1) {
    if ((bitmap[cellIndex] === 1) !== filled) continue;
    const left = grid.left + (cellIndex % columns) * grid.cellPixels;
    const top = grid.top + Math.floor(cellIndex / columns) * grid.cellPixels;
    const distance = distanceToRectangle(x, y, left, top, left + grid.cellPixels, top + grid.cellPixels);
    if (distance < best) best = distance;
  }
  return best;
}

/**
 * Whether a point lies in a filled cell of the bitmap.
 * @returns {boolean}
 */
function isInside(bitmap, columns, rows, grid, x, y) {
  const column = Math.floor((x - grid.left) / grid.cellPixels);
  const row = Math.floor((y - grid.top) / grid.cellPixels);
  if (column < 0 || row < 0 || column >= columns || row >= rows) return false;
  return bitmap[row * columns + column] === 1;
}

/**
 * Exact signed distance field of a bitmap glyph, sampled at pixel centres.
 * @param {Uint8Array} bitmap columns * rows cells, 1 = filled, row-major, top row first.
 * @param {number} columns Grid columns (5 for the font).
 * @param {number} rows Grid rows (7 for the font).
 * @param {number} size Field side in pixels (config.glyphs.sdfSize).
 * @param {number} [marginPixels] Empty border around the glyph, in pixels.
 * @returns {Float32Array} size * size distances in pixels, row-major, top row first;
 *   negative inside the glyph, positive outside.
 */
export function computeGlyphSdf(bitmap, columns, rows, size, marginPixels = config.glyphs.sdfSpreadPixels) {
  const grid = layoutGrid(columns, rows, size, marginPixels);
  const field = new Float32Array(size * size);
  for (let pixelY = 0; pixelY < size; pixelY += 1) {
    for (let pixelX = 0; pixelX < size; pixelX += 1) {
      const x = pixelX + PIXEL_CENTER;
      const y = pixelY + PIXEL_CENTER;
      const inside = isInside(bitmap, columns, rows, grid, x, y);
      const distance = distanceToNearestCell(bitmap, columns, grid, x, y, !inside);
      field[pixelY * size + pixelX] = inside ? -distance : distance;
    }
  }
  return field;
}

/**
 * Copies one glyph field into its atlas tile, encoded so 128 is the edge, 255 is one
 * spread or more inside and 0 is one spread or more outside.
 * @returns {void}
 */
function writeTile(atlas, field, tileIndex, spreadPixels) {
  const { glyphSize, columns, width, data } = atlas;
  const originX = (tileIndex % columns) * glyphSize;
  const originY = Math.floor(tileIndex / columns) * glyphSize;
  for (let y = 0; y < glyphSize; y += 1) {
    for (let x = 0; x < glyphSize; x += 1) {
      const encoded = EDGE_BYTE - (field[y * glyphSize + x] / spreadPixels) * EDGE_BYTE;
      data[(originY + y) * width + originX + x] = Math.min(MAX_BYTE, Math.max(0, Math.round(encoded)));
    }
  }
}

/**
 * Single-channel SDF atlas of a glyph set. Tile k (the k-th character) sits at column
 * k % columns and row floor(k / columns), so glyphIndex() addresses it directly.
 * @param {string} characters Glyph set, normally config.glyphs.characters.
 * @param {number} glyphSize Tile side in pixels (config.glyphs.sdfSize).
 * @param {number} spreadPixels Distance in pixels that spans half the byte range; also
 *   the empty margin around each glyph (config.glyphs.sdfSpreadPixels).
 * @returns {{ data: Uint8Array, width: number, height: number, columns: number, glyphSize: number }}
 *   data is width * height bytes, row-major, top row first; 128 = edge, larger = inside.
 * @throws {RangeError} When a character has no glyph.
 */
export function buildSdfAtlas(characters, glyphSize, spreadPixels) {
  const glyphCount = characters.length;
  const columns = Math.ceil(Math.sqrt(glyphCount));
  const width = columns * glyphSize;
  const height = Math.ceil(glyphCount / columns) * glyphSize;
  const atlas = { data: new Uint8Array(width * height), width, height, columns, glyphSize };
  const { gridColumns, gridRows } = config.glyphs;
  for (let tileIndex = 0; tileIndex < glyphCount; tileIndex += 1) {
    const bitmap = glyphBitmap(characters[tileIndex]);
    const field = computeGlyphSdf(bitmap, gridColumns, gridRows, glyphSize, spreadPixels);
    writeTile(atlas, field, tileIndex, spreadPixels);
  }
  return atlas;
}

/**
 * Particle seed positions sampled from the SDF atlas (S:16): rejection sampling picks random
 * atlas pixels until one is inside a glyph (byte >= 128), so the cloud is shaped like the glyph
 * set. The atlas is laid out in the xy plane, top row first, across [-halfSize, halfSize]; z is
 * uniform in [-depth, depth]. After maxAttempts misses the last candidate is kept, so an empty
 * atlas cannot hang. Writes xyz of each `stride`-float slot of `out`; other floats untouched.
 * @param {Float32Array} out
 * @param {number} stride Floats per particle (>= 3).
 * @param {{ data: Uint8Array, width: number, height: number }} atlas From buildSdfAtlas.
 * @param {() => number} rng Seeded prng in 0..1.
 * @param {{ halfSize: number, depth: number, maxAttempts: number }} options World units; attempts per particle.
 * @returns {void}
 */
export function writeAtlasSeedPositions(out, stride, atlas, rng, { halfSize, depth, maxAttempts }) {
  const { data, width, height } = atlas;
  for (let offset = 0; offset + 2 < out.length; offset += stride) {
    let u = 0, v = 0;
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      u = rng() * width;
      v = rng() * height;
      if (data[Math.floor(v) * width + Math.floor(u)] >= EDGE_BYTE) break;
    }
    out[offset] = ((u / width) * 2 - 1) * halfSize;
    out[offset + 1] = (1 - (v / height) * 2) * halfSize;
    out[offset + 2] = (rng() * 2 - 1) * depth;
  }
}
