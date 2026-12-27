// Shared 5x7 vector strokes for geometry, text masks, and particle sampling.

export const GLYPH_PATHS = Object.freeze({
  A: [[0, 6, 0, 1, 2, 0, 4, 1, 4, 6], [0, 3, 4, 3]],
  B: [[0, 6, 0, 0, 3, 0, 4, 1, 3, 3, 0, 3], [3, 3, 4, 4, 4, 5, 3, 6, 0, 6]],
  C: [[4, 1, 3, 0, 1, 0, 0, 1, 0, 5, 1, 6, 3, 6, 4, 5]],
  D: [[0, 6, 0, 0, 2, 0, 4, 2, 4, 4, 2, 6, 0, 6]],
  E: [[4, 0, 0, 0, 0, 6, 4, 6], [0, 3, 3, 3]],
  F: [[0, 6, 0, 0, 4, 0], [0, 3, 3, 3]],
  G: [[4, 1, 3, 0, 1, 0, 0, 1, 0, 5, 1, 6, 4, 6, 4, 3, 2, 3]],
  H: [[0, 0, 0, 6], [4, 0, 4, 6], [0, 3, 4, 3]],
  I: [[0, 0, 4, 0], [2, 0, 2, 6], [0, 6, 4, 6]],
  J: [[0, 0, 4, 0, 4, 5, 3, 6, 1, 6, 0, 5]],
  K: [[0, 0, 0, 6], [4, 0, 1, 3, 4, 6]],
  L: [[0, 0, 0, 6, 4, 6]],
  M: [[0, 6, 0, 0, 2, 3, 4, 0, 4, 6]],
  N: [[0, 6, 0, 0, 4, 6, 4, 0]],
  O: [[1, 0, 3, 0, 4, 1, 4, 5, 3, 6, 1, 6, 0, 5, 0, 1, 1, 0]],
  P: [[0, 6, 0, 0, 3, 0, 4, 1, 4, 2, 3, 3, 0, 3]],
  Q: [[1, 0, 3, 0, 4, 1, 4, 5, 3, 6, 1, 6, 0, 5, 0, 1, 1, 0], [2, 4, 4, 6]],
  R: [[0, 6, 0, 0, 3, 0, 4, 1, 4, 2, 3, 3, 0, 3], [2, 3, 4, 6]],
  S: [[4, 0, 1, 0, 0, 1, 0, 2, 1, 3, 3, 3, 4, 4, 4, 5, 3, 6, 0, 6]],
  T: [[0, 0, 4, 0], [2, 0, 2, 6]],
  U: [[0, 0, 0, 5, 1, 6, 3, 6, 4, 5, 4, 0]],
  V: [[0, 0, 1, 4, 2, 6, 3, 4, 4, 0]],
  W: [[0, 0, 0, 6, 2, 3, 4, 6, 4, 0]],
  X: [[0, 0, 4, 6], [4, 0, 0, 6]],
  Y: [[0, 0, 2, 3, 4, 0], [2, 3, 2, 6]],
  Z: [[0, 0, 4, 0, 0, 6, 4, 6]],
  0: [[1, 0, 3, 0, 4, 1, 4, 5, 3, 6, 1, 6, 0, 5, 0, 1, 1, 0], [1, 5, 3, 1]],
  1: [[1, 1, 2, 0, 2, 6], [0, 6, 4, 6]],
  2: [[0, 1, 1, 0, 3, 0, 4, 1, 4, 2, 0, 6, 4, 6]],
  3: [[0, 0, 4, 0, 2, 3, 4, 3, 4, 5, 3, 6, 0, 6]],
  4: [[3, 6, 3, 0, 0, 4, 4, 4]],
  5: [[4, 0, 0, 0, 0, 3, 3, 3, 4, 4, 4, 5, 3, 6, 0, 6]],
  6: [[4, 0, 1, 0, 0, 2, 0, 5, 1, 6, 3, 6, 4, 5, 4, 4, 3, 3, 0, 3]],
  7: [[0, 0, 4, 0, 1, 6]],
  8: [[1, 0, 3, 0, 4, 1, 4, 2, 3, 3, 1, 3, 0, 2, 0, 1, 1, 0], [1, 3, 3, 3, 4, 4, 4, 5, 3, 6, 1, 6, 0, 5, 0, 4, 1, 3]],
  9: [[4, 3, 1, 3, 0, 2, 0, 1, 1, 0, 3, 0, 4, 1, 4, 5, 3, 6, 0, 6]],
  '.': [[2, 6]],
  ',': [[2, 5, 1, 6]],
  ':': [[2, 2], [2, 6]],
  ';': [[2, 2], [2, 5, 1, 6]],
  '!': [[2, 0, 2, 4], [2, 6]],
  '?': [[0, 1, 1, 0, 3, 0, 4, 1, 4, 2, 2, 4, 2, 5], [2, 6]],
  '+': [[0, 3, 4, 3], [2, 1, 2, 5]],
  '-': [[0, 3, 4, 3]],
  '/': [[0, 6, 4, 0]],
  '(': [[3, 0, 1, 1, 0, 3, 1, 5, 3, 6]],
  ')': [[1, 0, 3, 1, 4, 3, 3, 5, 1, 6]],
});

function segmentsFor(character) {
  const paths = GLYPH_PATHS[character.toUpperCase()];
  if (!paths) throw new RangeError(`Unsupported glyph: ${character}`);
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
  const dx = x2 - x1, dy = y2 - y1;
  const length = dx * dx + dy * dy;
  const along = length ? Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / length)) : 0;
  return Math.hypot(px - x1 - along * dx, py - y1 - along * dy);
}

/**
 * Rasterize one stroke glyph to a signed-distance image.
 * @param {string} character Glyph in the table.
 * @param {number} side Output width and height in pixels.
 * @returns {Uint8Array} One grayscale signed-distance field.
 */
export function createGlyphSdfData(character, side = 64) {
  if (!Number.isInteger(side) || side < 1) throw new RangeError('Glyph SDF side must be positive.');
  const paths = GLYPH_PATHS[character.toUpperCase()];
  if (!paths) throw new RangeError(`Unsupported glyph: ${character}`);
  const segments = segmentsFor(character);
  const output = new Uint8Array(side * side);
  for (let y = 0; y < side; y += 1) for (let x = 0; x < side; x += 1) {
    const px = (x + 0.5) * 4 / side, py = 6 - (y + 0.5) * 6 / side;
    let distance = Infinity;
    for (const segment of segments) distance = Math.min(distance, distanceToSegment(px, py, segment));
    const signed = 0.32 - distance;
    output[y * side + x] = Math.max(0, Math.min(255, Math.round(128 + signed * side * 1.7)));
  }
  return output;
}

/** @returns {{data:Uint8Array,width:number,height:number,glyphs:string[]}} Packed vertical SDF atlas. */
export function createGlyphSdfAtlasData(side = 64, onProgress = () => {}) {
  const glyphs = Object.keys(GLYPH_PATHS);
  const data = new Uint8Array(side * side * glyphs.length);
  glyphs.forEach((character, index) => {
    data.set(createGlyphSdfData(character, side), index * side * side);
    onProgress((index + 1) / glyphs.length);
  });
  return { data, width: side, height: side * glyphs.length, glyphs };
}

/** Build the atlas incrementally so each glyph yields to browser rendering. */
export async function createGlyphSdfAtlasDataAsync(side, onProgress, yieldFrame) {
  const glyphs = Object.keys(GLYPH_PATHS);
  const data = new Uint8Array(side * side * glyphs.length);
  for (let index = 0; index < glyphs.length; index += 1) {
    data.set(createGlyphSdfData(glyphs[index], side), index * side * side);
    onProgress((index + 1) / glyphs.length);
    await yieldFrame();
  }
  return { data, width: side, height: side * glyphs.length, glyphs };
}

/** @returns {Uint8Array} A horizontal SDF mask composed from the requested glyph paths. */
export function createGlyphSdfTextData(text, side = 256) {
  if (!text.length || !Number.isInteger(side) || side < 1) throw new RangeError('Text and positive SDF side are required.');
  const output = new Uint8Array(side * side);
  const cellWidth = side / text.length;
  const glyphHeight = cellWidth * 7 / 5;
  const top = (side - glyphHeight) / 2;
  for (let index = 0; index < text.length; index += 1) {
    const sdf = createGlyphSdfData(text[index], 64);
    for (let y = Math.floor(top); y < Math.ceil(top + glyphHeight); y += 1) {
      for (let x = 0; x < Math.ceil(cellWidth); x += 1) {
      const sourceX = Math.min(63, Math.floor((x + 0.5) * 64 / cellWidth));
      const sourceY = Math.min(63, Math.floor((y + 0.5 - top) * 64 / glyphHeight));
      const targetX = Math.floor(index * cellWidth + x);
      if (targetX < side) output[y * side + targetX] = sdf[sourceY * 64 + sourceX];
      }
    }
  }
  return output;
}
