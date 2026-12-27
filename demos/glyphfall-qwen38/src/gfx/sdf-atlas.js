/**
 * The SDF atlas: a 64x64 signed-distance field per glyph, computed as a
 * pure (params, rng) -> typed array, and wrapped in a DataTexture only
 * afterwards (contract rule 7).
 */
import { mulberry32 } from '../core/prng.js';
import { SDF_GLYPH_SIZE, SDF_ATLAS_CELLS } from '../core/config.js';
import {
  GLYPH_TABLE,
  GLYPH_LIST,
  GRID_SPAN_X,
  GRID_SPAN_Y,
  STROKE_HALF_WIDTH,
} from './glyphs.js';

/**
 * Distance-to-value spread: one grid unit of stroke distance moves the
 * stored value by SDF_SPREAD * side (128 is the contour).
 */
const SDF_SPREAD = 1.7;

/**
 * Expand the font's flat polyline paths into distance segments; a 2-point
 * path is a point (zero-length segment).
 * @param {number[][]} paths The glyph's flat polyline paths.
 * @returns {number[][]} Segments as [x1, y1, x2, y2] in grid units.
 */
function segmentsFor(paths) {
  return paths.flatMap((path) => {
    const segments = [];
    for (let index = 0; index + 3 < path.length; index += 2) {
      segments.push([path[index], path[index + 1], path[index + 2], path[index + 3]]);
    }
    if (path.length === 2) segments.push([path[0], path[1], path[0], path[1]]);
    return segments;
  });
}

function distanceToSegment(px, py, segment) {
  const [x1, y1, x2, y2] = segment;
  const dx = x2 - x1;
  const dy = y2 - y1;
  const length = dx * dx + dy * dy;
  const along = length
    ? Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / length))
    : 0;
  return Math.hypot(px - x1 - along * dx, py - y1 - along * dy);
}

/**
 * Rasterize one font glyph to a signed-distance image. Value 128 is the
 * contour; above is inside, below outside.
 * @param {{ character: string, side?: number }} params The glyph and the output side in pixels.
 * @param {() => number} rng Seeded PRNG; dithers the 8-bit quantization so repeated builds carry no systematic bias.
 * @returns {Uint8Array} One grayscale signed-distance field of side^2 bytes.
 */
export function createGlyphSdfData({ character, side = SDF_GLYPH_SIZE } = {}, rng = mulberry32(0)) {
  const paths = GLYPH_TABLE[character];
  if (!paths) throw new RangeError(`Unsupported glyph: ${character}`);
  if (!Number.isInteger(side) || side < 1) throw new RangeError('SDF side must be a positive integer.');
  const segments = segmentsFor(paths);
  const output = new Uint8Array(side * side);
  const spread = SDF_SPREAD * side;
  for (let y = 0; y < side; y += 1) {
    for (let x = 0; x < side; x += 1) {
      const gx = ((x + 0.5) * GRID_SPAN_X) / side;
      const gy = GRID_SPAN_Y - ((y + 0.5) * GRID_SPAN_Y) / side;
      let distance = Infinity;
      for (const segment of segments) distance = Math.min(distance, distanceToSegment(gx, gy, segment));
      const value = 128 + (STROKE_HALF_WIDTH - distance) * spread + (rng() - 0.5);
      output[y * side + x] = Math.max(0, Math.min(255, Math.round(value)));
    }
  }
  return output;
}

/**
 * Pack the whole font into one atlas of cells^2 cells, filled row-major:
 * the glyph at index i sits in cell (i % cells, floor(i / cells)).
 * @param {{ side?: number, cells?: number }} params Cell side in pixels and cells per row/column.
 * @param {() => number} rng Seeded PRNG, consumed per pixel in glyph order.
 * @returns {{ data: Uint8Array, width: number, height: number, cells: number, glyphIndex: Record<string, number> }}
 */
export function createSdfAtlasData({ side = SDF_GLYPH_SIZE, cells = SDF_ATLAS_CELLS } = {}, rng = mulberry32(0)) {
  if (!Number.isInteger(side) || side < 1) throw new RangeError('SDF side must be a positive integer.');
  if (!Number.isInteger(cells) || cells < 1) throw new RangeError('Atlas cells must be a positive integer.');
  const atlasSide = side * cells;
  const data = new Uint8Array(atlasSide * atlasSide);
  const glyphIndex = {};
  GLYPH_LIST.forEach((character, index) => {
    if (index >= cells * cells) throw new RangeError(`The atlas holds ${cells * cells} cells but the font has ${GLYPH_LIST.length} glyphs.`);
    glyphIndex[character] = index;
    const cellX = index % cells;
    const cellY = Math.floor(index / cells);
    const cell = createGlyphSdfData({ character, side }, rng);
    // The atlas row is atlasSide wide, so the cell is copied row by row.
    for (let row = 0; row < side; row += 1) {
      data.set(cell.subarray(row * side, (row + 1) * side), (cellY * side + row) * atlasSide + cellX * side);
    }
  });
  return Object.freeze({ data, width: atlasSide, height: atlasSide, cells, glyphIndex });
}

/**
 * Wrap the pure atlas computation in a RedFormat DataTexture. The atlas is
 * sampled per cell with an explicit UV rect, so it clamps instead of
 * repeating (Repeat would bleed into the neighbouring glyph).
 * @param {object} THREE The injected three.js namespace (DataTexture).
 * @param {object} renderer The WebGL2 renderer, for max anisotropy.
 * @param {{ data: Uint8Array, width: number, height: number }} atlasData The pure atlas result.
 * @returns {object} The THREE.DataTexture holding the SDF atlas.
 */
export function createSdfAtlasTexture(THREE, renderer, atlasData) {
  const texture = new THREE.DataTexture(
    atlasData.data,
    atlasData.width,
    atlasData.height,
    THREE.RedFormat,
    THREE.UnsignedByteType,
  );
  texture.wrapS = texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = renderer.capabilities.getMaxAnisotropy();
  texture.colorSpace = THREE.NoColorSpace;
  texture.unpackAlignment = 1;
  texture.needsUpdate = true;
  return texture;
}
