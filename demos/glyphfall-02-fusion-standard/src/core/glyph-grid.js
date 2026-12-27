// Seeded raster composition of glyph SDFs into repeatable emissive tiles.
import { createRandom } from './random.js';

/**
 * Compose glyph SDFs into an opaque red emissive grid.
 * @param {number} side Output width and height in pixels.
 * @param {number} seed Stable random seed.
 * @param {Uint8Array[]} glyphs Square signed-distance glyph images.
 * @param {number} glyphSide Glyph image width in pixels.
 * @returns {Uint8Array} Tile-ready RGBA data.
 */
export function createSignalGlyphGridData(side, seed, glyphs, glyphSide) {
  if (!Number.isInteger(side) || side < 1 || !glyphs.length || !Number.isInteger(glyphSide) || glyphSide < 1) {
    throw new RangeError('A positive tile and nonempty glyph images are required.');
  }
  const cells = Math.max(1, Math.floor(side / 16));
  const random = createRandom(seed);
  const choices = Array.from({ length: cells * cells }, () => Math.floor(random() * glyphs.length));
  const data = new Uint8Array(side * side * 4);
  for (let y = 0; y < side; y += 1) for (let x = 0; x < side; x += 1) {
    const gx = (x + 0.5) * cells / side, gy = (y + 0.5) * cells / side;
    const cx = Math.floor(gx), cy = Math.floor(gy);
    const u = gx - cx, v = gy - cy;
    const inside = u >= 0.1 && u < 0.9 && v >= 0.1 && v < 0.9;
    const sx = Math.min(glyphSide - 1, Math.floor((u - 0.1) / 0.8 * glyphSide));
    const sy = Math.min(glyphSide - 1, Math.floor((v - 0.1) / 0.8 * glyphSide));
    const bright = inside && glyphs[choices[cy * cells + cx]][sy * glyphSide + sx] >= 128;
    const offset = (y * side + x) * 4;
    data[offset] = bright ? 255 : 30;
    data[offset + 1] = bright ? 59 : 7;
    data[offset + 2] = bright ? 31 : 4;
    data[offset + 3] = 255;
  }
  return data;
}
