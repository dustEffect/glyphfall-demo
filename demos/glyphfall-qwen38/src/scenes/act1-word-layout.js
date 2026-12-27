/**
 * The act 1 word layout (pure): the pile's end word and the target slots
 * each letter settles into. Every letter is assigned to one word glyph
 * (balanced, contiguous blocks) and each glyph's slots are sampled evenly
 * along its stroke polylines, spread laterally within the stroke and in
 * z. Slots sit on the floor, so the pile settles into a word standing on
 * it. Pure (word, options) -> arrays; the seeded PRNG makes repeated
 * builds identical, so node:test pins the layout.
 */
import { LETTER_COUNT } from '../core/config.js';
import { LETTER_FLOOR_Y, LETTER_RADIUS } from '../core/letter-physics.js';
import { mulberry32 } from '../core/prng.js';
import { GRID_SPAN_X, GRID_SPAN_Y, STROKE_HALF_WIDTH, GLYPH_TABLE } from '../gfx/glyphs.js';

/** The word the pile spells at the act's end (the demo title). */
export const WORD = 'GLYPHFALL';
/** Cap height of a word glyph, in world units. */
export const WORD_SCALE = 3;
/** Glyph advance as a multiple of the glyph width. */
export const WORD_LETTER_SPACING = 1.15;
/** Lateral slot spread as a fraction of the stroke half width. */
export const WORD_LATERAL_SPREAD = 0.8;
/** Slot depth (z jitter) of the word, in world units. */
export const WORD_DEPTH = 0.35;

/**
 * Lay out the word's target slots from the font table: each letter is
 * assigned to one word glyph (balanced, contiguous blocks), and each
 * glyph's slots are sampled evenly along its stroke polylines, spread
 * laterally within the stroke and in z within WORD_DEPTH. Slots sit on the
 * floor, so the pile settles into a word standing on it. Pure (word,
 * options) -> arrays; the seeded PRNG makes repeated builds identical.
 *
 * @param {string} word The word to lay out; every character must be in the font table.
 * @param {{ count?: number, seed?: number, floorY?: number, letterRadius?: number, scale?: number }} [options]
 *   Letter count (LETTER_COUNT), PRNG seed and world units (act defaults).
 * @returns {{ targets: Float32Array, glyphOfLetter: Int32Array, width: number }} Frozen;
 *   targets hold one xyz world slot per letter index, in letter order.
 */
export function createWordTargets(word, options = {}) {
  const count = options.count ?? LETTER_COUNT;
  const seed = options.seed ?? 0;
  const floorY = options.floorY ?? LETTER_FLOOR_Y;
  const letterRadius = options.letterRadius ?? LETTER_RADIUS;
  const scale = options.scale ?? WORD_SCALE;
  if (typeof word !== 'string' || word.length === 0) throw new RangeError('word must be a non-empty string.');
  if (!Number.isInteger(count) || count < word.length) throw new RangeError('count must fit every word glyph at least once.');
  for (const character of word) {
    if (!GLYPH_TABLE[character]) throw new RangeError(`Unsupported glyph: ${character}`);
  }
  const glyphCount = word.length;
  const glyphWidth = (scale * GRID_SPAN_X) / GRID_SPAN_Y;
  const advance = glyphWidth * WORD_LETTER_SPACING;
  const width = (glyphCount - 1) * advance + glyphWidth;
  const originX = -width / 2;
  const targets = new Float32Array(count * 3);
  const glyphOfLetter = new Int32Array(count);
  const rng = mulberry32(seed >>> 0);
  fillWordSlots(word, targets, glyphOfLetter, { count, glyphCount, glyphWidth, advance, originX, floorY, letterRadius, scale, rng });
  return Object.freeze({ targets, glyphOfLetter, width });
}

/**
 * Fill the per-letter word slots in place: balanced contiguous glyph
 * blocks, then each glyph's slots evenly along its stroke, spread
 * laterally and in z (see the module header for the intent).
 * @param {string} word The laid-out word.
 * @param {Float32Array} targets xyz slots per letter index, filled in place.
 * @param {Int32Array} glyphOfLetter Which word glyph each letter belongs to, filled in place.
 * @param {{ count: number, glyphCount: number, glyphWidth: number, advance: number, originX: number, floorY: number, letterRadius: number, scale: number, rng: () => number }} layout
 *   The layout parameters from createWordTargets.
 */
function fillWordSlots(word, targets, glyphOfLetter, { count, glyphCount, glyphWidth, advance, originX, floorY, letterRadius, scale, rng }) {
  const slotsPerGlyph = new Array(glyphCount).fill(0);
  for (let index = 0; index < count; index += 1) {
    const glyph = Math.floor((index * glyphCount) / count);
    glyphOfLetter[index] = glyph;
    slotsPerGlyph[glyph] += 1;
  }
  let cursor = 0;
  for (let glyph = 0; glyph < glyphCount; glyph += 1) {
    const slots = slotsPerGlyph[glyph];
    const segments = strokeSegments(GLYPH_TABLE[word[glyph]]);
    let totalLength = 0;
    for (const segment of segments) totalLength += Math.hypot(segment.x2 - segment.x1, segment.y2 - segment.y1);
    for (let slot = 0; slot < slots; slot += 1) {
      const point = pointAlongPath(segments, totalLength * ((slot + 0.5) / slots));
      const lateral = (rng() - 0.5) * 2 * STROKE_HALF_WIDTH * WORD_LATERAL_SPREAD;
      const depth = (rng() - 0.5) * WORD_DEPTH;
      const i3 = cursor * 3;
      targets[i3] = originX + glyph * advance + (((point.x + point.perpX * lateral) / GRID_SPAN_X) * glyphWidth);
      targets[i3 + 1] = floorY + letterRadius + (((GRID_SPAN_Y - (point.y + point.perpY * lateral)) / GRID_SPAN_Y) * scale);
      targets[i3 + 2] = depth;
      cursor += 1;
    }
  }
}

/**
 * Expand the font's flat polyline paths into distance segments; a 2-point
 * path is a point (zero-length segment).
 * @param {number[][]} paths The glyph's flat polyline paths.
 * @returns {{ x1: number, y1: number, x2: number, y2: number }[]} Segments in grid units.
 */
function strokeSegments(paths) {
  const segments = [];
  for (const path of paths) {
    if (path.length === 2) {
      segments.push({ x1: path[0], y1: path[1], x2: path[0], y2: path[1] });
      continue;
    }
    for (let index = 0; index + 3 < path.length; index += 2) {
      segments.push({ x1: path[index], y1: path[index + 1], x2: path[index + 2], y2: path[index + 3] });
    }
  }
  return segments;
}

/**
 * The point at an arc distance along the segment chain, with the outward
 * normal (perp) for the lateral spread.
 * @param {{ x1: number, y1: number, x2: number, y2: number }[]} segments Grid-unit segments.
 * @param {number} distance Arc distance in grid units.
 * @returns {{ x: number, y: number, perpX: number, perpY: number }}
 */
function pointAlongPath(segments, distance) {
  let along = 0;
  for (const segment of segments) {
    const dx = segment.x2 - segment.x1;
    const dy = segment.y2 - segment.y1;
    const length = Math.hypot(dx, dy);
    if (distance <= along + length) {
      const t = length > 0 ? (distance - along) / length : 0;
      const tangentX = length > 0 ? dx / length : 1;
      const tangentY = length > 0 ? dy / length : 0;
      return { x: segment.x1 + dx * t, y: segment.y1 + dy * t, perpX: -tangentY, perpY: tangentX };
    }
    along += length;
  }
  const last = segments[segments.length - 1];
  return { x: last.x2, y: last.y2, perpX: 0, perpY: 1 };
}
