// 5x7 bitmap font for the glyph set SPEC.md fixes; one table feeds the extruded meshes,
// the SDF atlas and the data-stripe texture, so every consumer draws the same letters.
import { config } from './config.js';

/** Marks a filled cell in the glyph rows below; any other character is empty. */
const FILLED_MARK = 'X';

/**
 * Glyph rows, top row first, rows separated by one space. Kept as text so the shapes
 * can be read and reviewed in the source (a bitmap, not polylines: ARCHITECTURE.md 8).
 * @type {Readonly<Record<string, string>>}
 */
const GLYPH_ROWS = Object.freeze({
  A: '.XXX. X...X X...X XXXXX X...X X...X X...X',
  B: 'XXXX. X...X X...X XXXX. X...X X...X XXXX.',
  C: '.XXX. X...X X.... X.... X.... X...X .XXX.',
  D: 'XXXX. X...X X...X X...X X...X X...X XXXX.',
  E: 'XXXXX X.... X.... XXXX. X.... X.... XXXXX',
  F: 'XXXXX X.... X.... XXXX. X.... X.... X....',
  G: '.XXX. X...X X.... X.XXX X...X X...X .XXXX',
  H: 'X...X X...X X...X XXXXX X...X X...X X...X',
  I: '.XXX. ..X.. ..X.. ..X.. ..X.. ..X.. .XXX.',
  J: '..XXX ...X. ...X. ...X. ...X. X..X. .XX..',
  K: 'X...X X..X. X.X.. XX... X.X.. X..X. X...X',
  L: 'X.... X.... X.... X.... X.... X.... XXXXX',
  M: 'X...X XX.XX X.X.X X.X.X X...X X...X X...X',
  N: 'X...X X...X XX..X X.X.X X..XX X...X X...X',
  O: '.XXX. X...X X...X X...X X...X X...X .XXX.',
  P: 'XXXX. X...X X...X XXXX. X.... X.... X....',
  Q: '.XXX. X...X X...X X...X X.X.X X..X. .XX.X',
  R: 'XXXX. X...X X...X XXXX. X.X.. X..X. X...X',
  S: '.XXXX X.... X.... .XXX. ....X ....X XXXX.',
  T: 'XXXXX ..X.. ..X.. ..X.. ..X.. ..X.. ..X..',
  U: 'X...X X...X X...X X...X X...X X...X .XXX.',
  V: 'X...X X...X X...X X...X X...X .X.X. ..X..',
  W: 'X...X X...X X...X X.X.X X.X.X X.X.X .X.X.',
  X: 'X...X X...X .X.X. ..X.. .X.X. X...X X...X',
  Y: 'X...X X...X .X.X. ..X.. ..X.. ..X.. ..X..',
  Z: 'XXXXX ....X ...X. ..X.. .X... X.... XXXXX',
  0: '.XXX. X...X X..XX X.X.X XX..X X...X .XXX.',
  1: '..X.. .XX.. ..X.. ..X.. ..X.. ..X.. .XXX.',
  2: '.XXX. X...X ....X ...X. ..X.. .X... XXXXX',
  3: 'XXXXX ...X. ..X.. ...X. ....X X...X .XXX.',
  4: '...X. ..XX. .X.X. X..X. XXXXX ...X. ...X.',
  5: 'XXXXX X.... XXXX. ....X ....X X...X .XXX.',
  6: '..XX. .X... X.... XXXX. X...X X...X .XXX.',
  7: 'XXXXX ....X ...X. ..X.. .X... .X... .X...',
  8: '.XXX. X...X X...X .XXX. X...X X...X .XXX.',
  9: '.XXX. X...X X...X .XXXX ....X ...X. .XX..',
  '+': '..... ..X.. ..X.. XXXXX ..X.. ..X.. .....',
  '-': '..... ..... ..... XXXXX ..... ..... .....',
  '*': '..... ..X.. X.X.X .XXX. X.X.X ..X.. .....',
  '/': '....X ....X ...X. ..X.. .X... X.... X....',
  '=': '..... ..... XXXXX ..... XXXXX ..... .....',
  '<': '...X. ..X.. .X... X.... .X... ..X.. ...X.',
  '>': '.X... ..X.. ...X. ....X ...X. ..X.. .X...',
  '#': '.X.X. .X.X. XXXXX .X.X. XXXXX .X.X. .X.X.',
});

/**
 * Whether the font has a glyph for a character (case-sensitive: only upper case letters).
 * @param {string} character
 * @returns {boolean}
 */
export function hasGlyph(character) {
  // hasOwn, not a plain lookup: "toString" must not resolve to Object.prototype.
  return Object.hasOwn(GLYPH_ROWS, character);
}

/**
 * Bitmap of one glyph: 1 = filled cell, 0 = empty. A fresh copy on every call, so a
 * caller can never change the shared font.
 * @param {string} character One character of config.glyphs.characters.
 * @returns {Uint8Array} gridColumns * gridRows cells (5 * 7), row-major, top row first.
 * @throws {RangeError} When the character is not in the glyph set.
 */
export function glyphBitmap(character) {
  if (!hasGlyph(character)) {
    throw new RangeError(`No glyph for character "${character}"`);
  }
  const rows = GLYPH_ROWS[character];
  const { gridColumns, gridRows } = config.glyphs;
  const bitmap = new Uint8Array(gridColumns * gridRows);
  rows.split(' ').forEach((rowText, row) => {
    for (let column = 0; column < gridColumns; column += 1) {
      bitmap[row * gridColumns + column] = rowText[column] === FILLED_MARK ? 1 : 0;
    }
  });
  return bitmap;
}

/**
 * Position of a character in config.glyphs.characters, which is also its tile in the
 * SDF atlas and its instance attribute in the letter meshes.
 * @param {string} character A single character.
 * @returns {number} 0-based index, or -1 when the character is not in the set.
 */
export function glyphIndex(character) {
  if (character.length !== 1) return -1;
  return config.glyphs.characters.indexOf(character);
}

/**
 * Filled cells of one glyph, for building extruded geometry. Allocates objects, so it
 * is for init time only, never the frame loop.
 * @param {string} character One character of config.glyphs.characters.
 * @returns {Array<{ column: number, row: number }>} Row-major order, top row first.
 * @throws {RangeError} When the character is not in the glyph set.
 */
export function glyphCells(character) {
  const bitmap = glyphBitmap(character);
  const { gridColumns } = config.glyphs;
  const cells = [];
  bitmap.forEach((filled, cellIndex) => {
    if (filled === 1) {
      cells.push({ column: cellIndex % gridColumns, row: Math.floor(cellIndex / gridColumns) });
    }
  });
  return cells;
}
