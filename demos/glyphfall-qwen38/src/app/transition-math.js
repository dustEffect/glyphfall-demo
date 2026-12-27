/**
 * The transition pure math (the extraction of app/transitions.js): the
 * timeline-driven window math, the wipe grid layout, the Gray-Scott mask
 * threshold mirror and the no-hard-cut mix factor. Imports only core
 * and gfx chunks, never app state, so node:test pins the exact numbers
 * the director and the shaders mirror.
 */
import { ACTS, SECONDS_PER_BAR, timeForBar } from '../core/timeline.js';
import { mulberry32 } from '../core/prng.js';
import { GLYPH_LIST } from '../gfx/glyphs.js';
import { WIPE_COLS, WIPE_ROWS } from '../gfx/shaders/transitions.js';

/** One bar at the demo tempo: the length of every transition window. */
export const TRANSITION_SECONDS = SECONDS_PER_BAR;

/**
 * The pattern band the mask threshold reads off the sim state: the same
 * band act 4 renders as its pattern (mirrored in the shader constants).
 */
export const GRAYSCOTT_MASK_LOW = 0.15;
export const GRAYSCOTT_MASK_HIGH = 0.4;

/**
 * The window fraction by which the mix must be complete: after it the
 * completion tail takes the rest of the screen, so the window end is
 * always pure scene B and the window start is always pure scene A.
 */
export const MIX_COMPLETE_AT = 0.75;

/**
 * Wipe stagger: a glyph at center distance d (0 center, 1 farthest)
 * starts growing at progress d * WIPE_STAGGER; the farthest glyph starts
 * at half the window and finishes at its end.
 */
export const WIPE_STAGGER = 0.5;

function smoothstep01(value) {
  const t = Math.min(Math.max(value, 0), 1);
  return t * t * (3 - 2 * t);
}

/**
 * The transition window covering a moment of the piece, read from the
 * timeline: the window of act N is [start of act N, one bar) and is named
 * by act N-1's transition field. Pure (act, time) -> window.
 *
 * @param {object|null} act The current ActData (frame.act).
 * @param {number} time Seconds from the piece start.
 * @returns {{ active: boolean, progress: number, name: string|null, fromAct: object|null }}
 *   active is true strictly inside the window; progress is [0, 1);
 *   fromAct is the outgoing act; name is the timeline transition type.
 */
export function transitionWindow(act, time) {
  const result = { active: false, progress: 0, name: null, fromAct: null };
  if (!act) return result;
  const index = ACTS.indexOf(act);
  if (index < 1) return result;
  const fromAct = ACTS[index - 1];
  const name = fromAct.transition;
  if (!name) return result;
  const start = timeForBar(act.startBar);
  const progress = (time - start) / TRANSITION_SECONDS;
  if (progress < 0 || progress >= 1) return result;
  result.active = true;
  result.progress = progress;
  result.name = name;
  result.fromAct = fromAct;
  return result;
}

/**
 * The wipe grid: one seeded glyph per cell, row-major, with each cell's
 * normalized distance from the screen center (the farthest cell is
 * exactly 1). Pure (options) -> frozen layout; the director lifts it
 * into the uniform arrays, so the tested layout and the shader agree.
 *
 * @param {{ cols?: number, rows?: number, seed?: number, glyphCount?: number }} [options]
 *   Grid size (WIPE_COLS x WIPE_ROWS), PRNG seed and glyph pool size
 *   (the font length).
 * @returns {{ cols: number, rows: number, cells: readonly {col: number, row: number, u: number, v: number, distance: number, glyph: number}[] }}
 */
export function createWipeGrid({ cols = WIPE_COLS, rows = WIPE_ROWS, seed = 0, glyphCount = GLYPH_LIST.length } = {}) {
  if (!Number.isInteger(cols) || cols < 1) throw new RangeError('Wipe grid cols must be a positive integer.');
  if (!Number.isInteger(rows) || rows < 1) throw new RangeError('Wipe grid rows must be a positive integer.');
  if (!Number.isInteger(glyphCount) || glyphCount < 1) throw new RangeError('Wipe grid glyphCount must be a positive integer.');
  const rng = mulberry32(seed >>> 0);
  const cells = [];
  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < cols; col += 1) {
      const u = (col + 0.5) / cols;
      const v = (row + 0.5) / rows;
      const distance = Math.hypot(u - 0.5, v - 0.5);
      const glyph = Math.floor(rng() * glyphCount);
      cells.push({ col, row, u, v, distance, glyph });
    }
  }
  const maxDistance = Math.max(...cells.map((cell) => cell.distance));
  for (const cell of cells) cell.distance = cell.distance / maxDistance;
  return Object.freeze({ cols, rows, cells: Object.freeze(cells) });
}

/**
 * The mask threshold: the sim pattern channel (v) mapped through the
 * same smoothstep band the shader uses. Pure mirror, pinned here.
 *
 * @param {number} ink The sim state pattern value (v channel).
 * @returns {number} Mask in [0, 1].
 */
export function grayScottMask(ink) {
  return smoothstep01((ink - GRAYSCOTT_MASK_LOW) / (GRAYSCOTT_MASK_HIGH - GRAYSCOTT_MASK_LOW));
}

/**
 * The wipe glyph growth for a cell: the stagger from the screen center,
 * clamped to [0, 1]. Pure mirror of the shader math.
 *
 * @param {number} progress Window progress in [0, 1].
 * @param {number} centerDistance The cell's normalized center distance in [0, 1].
 * @returns {number} Growth in [0, 1].
 */
export function wipeGlyphGrown(progress, centerDistance) {
  const p = Math.min(Math.max(progress, 0), 1);
  const d = Math.min(Math.max(centerDistance, 0), 1);
  return Math.min(Math.max((p - d * WIPE_STAGGER) / (1 - WIPE_STAGGER), 0), 1);
}

/**
 * The no-hard-cut mix factor for a per-pixel mask at a window progress:
 * the mask rides in by MIX_COMPLETE_AT, and the completion tail takes the
 * rest of the screen from MIX_COMPLETE_AT to the end, so the factor is 0
 * at the window start (pure scene A) and 1 at the window end (pure scene
 * B), monotonic in between - never black, never a cut.
 *
 * @param {number} mask The per-pixel mask in [0, 1] (ink or glyph coverage).
 * @param {number} progress Window progress in [0, 1].
 * @returns {number} Blend factor in [0, 1].
 */
export function mixFactor(mask, progress) {
  const p = Math.min(Math.max(progress, 0), 1);
  const grown = mask * Math.min(Math.max(p / MIX_COMPLETE_AT, 0), 1);
  const complete = smoothstep01((p - MIX_COMPLETE_AT) / (1 - MIX_COMPLETE_AT));
  return Math.max(grown, complete);
}
