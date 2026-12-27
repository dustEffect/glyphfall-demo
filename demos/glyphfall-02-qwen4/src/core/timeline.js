// Timeline as data: the act list (contract rule 4) plus pure time lookups.
// Built on the config bar map; no scene hard-codes bars or seconds.
import { ACTS, TIMING } from "../config.js";

// Per-act presentation, aligned with ACTS order: scene id (what the scene
// registers as), the transition used when LEAVING this act (null for the
// last act), and the camera technique name from the spec's camera section.
// Scenes own the camera math; this field names the technique as data.
const ACT_PRESENTATION = [
  { scene: "act1", transition: "ink-spread", cameraPath: "dolly-lateral-tilt" },
  { scene: "act2", transition: "ink-spread", cameraPath: "fractal-flythrough" },
  { scene: "act3", transition: "glyph-wipe", cameraPath: "elliptical-orbit" },
  { scene: "act4", transition: null, cameraPath: "top-down-pullup" },
];

/**
 * The timeline: one frozen entry per act {id, startBar, endBar, scene,
 * transition, cameraPath}, contiguous over bars 1..TIMING.totalBars.
 * `transition` is the technique used when leaving the act (null for the
 * final act); at least two distinct techniques exist across the demo.
 */
export const TIMELINE = Object.freeze(
  ACTS.map((act, index) =>
    Object.freeze({
      id: `act${act.id}`,
      startBar: act.startBar,
      endBar: act.endBar,
      scene: ACT_PRESENTATION[index].scene,
      transition: ACT_PRESENTATION[index].transition,
      cameraPath: ACT_PRESENTATION[index].cameraPath,
    }),
  ),
);

/**
 * Bars where one act ends and the next begins (spec: 12, 28, 44), derived
 * from the act map rather than repeated as literals.
 * @returns {number[]} 1-based boundary bars, ascending
 */
export const ACT_BOUNDARY_BARS = Object.freeze(
  ACTS.slice(0, -1).map((act) => act.endBar),
);

const BEAT_SECONDS = TIMING.secondsPerBar / TIMING.beatsPerBar;
const STEP_SECONDS = TIMING.secondsPerBar / TIMING.stepsPerBar;

/**
 * Clamps a time in seconds to the piece so every lookup stays in range;
 * times past the end report the final bar/beat/step.
 * @param {number} seconds time in seconds
 * @returns {number} seconds clamped to [0, TIMING.totalSeconds]
 */
function clampToPiece(seconds) {
  return Math.min(Math.max(seconds, 0), TIMING.totalSeconds);
}

/**
 * Looks up the 1-based bar containing a time.
 * @param {number} seconds time in seconds (audioContext.currentTime based)
 * @returns {number} bar in [1, TIMING.totalBars]
 */
export function timeToBar(seconds) {
  const t = clampToPiece(seconds);
  return Math.min(Math.floor(t / TIMING.secondsPerBar) + 1, TIMING.totalBars);
}

/**
 * Looks up the 1-based beat within the bar containing a time.
 * @param {number} seconds time in seconds
 * @returns {number} beat in [1, TIMING.beatsPerBar]
 */
export function timeToBeat(seconds) {
  const bar = timeToBar(seconds);
  const withinBar = Math.min(clampToPiece(seconds) - (bar - 1) * TIMING.secondsPerBar, TIMING.secondsPerBar);
  const beat = Math.floor(withinBar / BEAT_SECONDS);
  return Math.min(beat, TIMING.beatsPerBar - 1) + 1;
}

/**
 * Looks up the 0-based 16th step within the bar containing a time. Steps are
 * 0-based because they index the 16-step rhythm patterns in core/rhythm.js.
 * @param {number} seconds time in seconds
 * @returns {number} step in [0, TIMING.stepsPerBar)
 */
export function timeToStep16(seconds) {
  const bar = timeToBar(seconds);
  const withinBar = Math.min(clampToPiece(seconds) - (bar - 1) * TIMING.secondsPerBar, TIMING.secondsPerBar);
  const step = Math.floor(withinBar / STEP_SECONDS);
  return Math.min(step, TIMING.stepsPerBar - 1);
}

/**
 * Looks up the timeline entry covering a bar, including both sides of the
 * act boundaries (bar 12 is act 1, bar 13 is act 2).
 * @param {number} bar 1-based bar number
 * @returns {{ id: string, startBar: number, endBar: number, scene: string, transition: string | null, cameraPath: string }} the act entry
 * @throws {Error} if bar is not an integer within [1, TIMING.totalBars]
 */
export function actAtBar(bar) {
  if (!Number.isInteger(bar) || bar < 1 || bar > TIMING.totalBars) {
    throw new Error(`actAtBar: bar must be an integer in [1, ${TIMING.totalBars}], got ${bar}`);
  }
  const act = TIMELINE.find((entry) => bar >= entry.startBar && bar <= entry.endBar);
  // TIMELINE covers bars 1..totalBars contiguously, so a hit always exists.
  return act;
}