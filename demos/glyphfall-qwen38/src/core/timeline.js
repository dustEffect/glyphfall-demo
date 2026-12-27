/**
 * Data-driven timeline (contract rule 4): the 60-bar act table, drops, and
 * the bar/step math the sequencer and scenes consume. Pure core module.
 */
import {
  BAR_COUNT,
  BEATS_PER_BAR,
  BPM,
  DROP_BARS,
  STEPS_PER_BAR,
  TOTAL_SECONDS,
} from './config.js';

/**
 * Duration of one bar in seconds: BEATS_PER_BAR beats at BPM.
 * @type {number}
 */
export const SECONDS_PER_BAR = (BEATS_PER_BAR * 60) / BPM;

/** Duration of one beat in seconds: 60 / BPM. @type {number} */
export const SECONDS_PER_BEAT = 60 / BPM;

/** Duration of one 16th-note step in seconds. @type {number} */
export const SECONDS_PER_STEP = SECONDS_PER_BAR / STEPS_PER_BAR;

/**
 * The act table: the whole piece as data. Each entry carries the ActData
 * fields (core/contracts.js); `transition` is the type name into the next
 * act (null on the final act, which ends the piece) and `cameraPath` names
 * the camera technique plus the parameters the spec fixes, so scenes never
 * hold bars, seconds, or camera numbers of their own.
 * @type {readonly ActData[]}
 */
export const ACTS = Object.freeze([
  Object.freeze({
    id: 'act-1',
    startBar: 1,
    endBar: 12,
    scene: 'kinetic-typography',
    transition: 'grayscott-mask',
    cameraPath: Object.freeze({ type: 'dolly-then-tilt', fov: 20 }),
  }),
  Object.freeze({
    id: 'act-2',
    startBar: 13,
    endBar: 28,
    scene: 'mandelbulb',
    transition: 'target-mix',
    cameraPath: Object.freeze({ type: 'fractal-axis-flight' }),
  }),
  Object.freeze({
    id: 'act-3',
    startBar: 29,
    endBar: 44,
    scene: 'attractors',
    transition: 'sdf-glyph-wipe',
    cameraPath: Object.freeze({ type: 'elliptical-orbit' }),
  }),
  Object.freeze({
    id: 'act-4',
    startBar: 45,
    endBar: 60,
    scene: 'living-skin',
    transition: null,
    cameraPath: Object.freeze({ type: 'pull-up-to-top' }),
  }),
]);

/**
 * Looks up the act owning a 1-based bar. Fractional bars floor to their
 * whole bar, matching the grid the sequencer reports.
 * @param {number} bar 1-based bar number
 * @returns {ActData|null} The matching act, or null outside bars 1..60
 */
export function actForBar(bar) {
  if (!Number.isFinite(bar)) return null;
  const wholeBar = Math.floor(bar);
  for (const act of ACTS) {
    if (wholeBar >= act.startBar && wholeBar <= act.endBar) return act;
  }
  return null;
}

/**
 * Whether a 1-based bar is a drop bar: the starts of acts 2, 3 and 4,
 * read from the config drop data (bars 13, 29 and 45).
 * @param {number} bar 1-based bar number
 * @returns {boolean} True on a drop bar
 */
export function isDropBar(bar) {
  return DROP_BARS.includes(bar);
}

/**
 * Converts a piece time to the 1-based bar containing it, clamped to
 * [1, BAR_COUNT] so pre-start and post-end times stay usable.
 * @param {number} seconds Seconds from the piece start
 * @returns {number} 1-based bar in [1, BAR_COUNT]
 */
export function barForTime(seconds) {
  const clamped = Math.min(Math.max(seconds, 0), TOTAL_SECONDS);
  return Math.min(Math.floor(clamped / SECONDS_PER_BAR) + 1, BAR_COUNT);
}

/**
 * Converts a piece time to the 1-based beat within its bar.
 * @param {number} seconds Seconds from the piece start
 * @returns {number} Beat in [1, BEATS_PER_BAR]
 */
export function beatInBarForTime(seconds) {
  const clamped = Math.min(Math.max(seconds, 0), TOTAL_SECONDS);
  const withinBar = clamped % SECONDS_PER_BAR;
  return Math.min(Math.floor(withinBar / SECONDS_PER_BEAT) + 1, BEATS_PER_BAR);
}

/**
 * Converts a piece time to the 0-based 16th-note step within its bar;
 * steps are 0-based because they index the 16-step rhythm patterns.
 * @param {number} seconds Seconds from the piece start
 * @returns {number} Step in [0, STEPS_PER_BAR)
 */
export function stepInBarForTime(seconds) {
  const clamped = Math.min(Math.max(seconds, 0), TOTAL_SECONDS);
  const withinBar = clamped % SECONDS_PER_BAR;
  return Math.min(Math.floor(withinBar / SECONDS_PER_STEP), STEPS_PER_BAR - 1);
}

/**
 * Start time of a 1-based bar.
 * @param {number} bar 1-based bar number
 * @returns {number} Seconds from the piece start
 */
export function timeForBar(bar) {
  return (bar - 1) * SECONDS_PER_BAR;
}

/**
 * Start time of a 16th-note step within a bar.
 * @param {number} bar 1-based bar number
 * @param {number} step16 0-based step within the bar
 * @returns {number} Seconds from the piece start
 */
export function timeForStep(bar, step16) {
  return timeForBar(bar) + step16 * SECONDS_PER_STEP;
}

/**
 * Looks up the act covering a moment of the piece.
 * @param {number} seconds Seconds from the piece start
 * @returns {ActData|null} The covering act, or null outside [0, TOTAL_SECONDS]
 */
export function actForTime(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0 || seconds > TOTAL_SECONDS) {
    return null;
  }
  return actForBar(barForTime(seconds));
}

/**
 * Progress through an act at a piece time: 0 at the act's first bar, 1 at
 * the end of its last bar, clamped to [0, 1] outside the act.
 * @param {ActData} act The act to measure
 * @param {number} seconds Seconds from the piece start
 * @returns {number} Act progress in [0, 1]
 */
export function actProgress(act, seconds) {
  const actStart = timeForBar(act.startBar);
  const actDuration = (act.endBar - act.startBar + 1) * SECONDS_PER_BAR;
  return Math.min(Math.max((seconds - actStart) / actDuration, 0), 1);
}
