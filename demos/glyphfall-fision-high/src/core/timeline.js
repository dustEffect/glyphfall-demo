// Timeline as data: the four acts in bars, the simulation windows and the bar/second/act lookups.
// Act bars live only here (C:55); scenes read them through the frame, never as literals.

import { config } from './config.js';

/** Unit conversion, not a tunable: BPM counts beats per 60 seconds. */
const SECONDS_PER_MINUTE = 60;

const { bpm, beatsPerBar, stepsPerBeat, totalBars } = config.music;
const secondsPerBeat = SECONDS_PER_MINUTE / bpm;
const secondsPerBar = secondsPerBeat * beatsPerBar;
const secondsPerStep = secondsPerBeat / stepsPerBeat;
const stepsPerBar = beatsPerBar * stepsPerBeat;

/**
 * The acts in play order. Bars are 1-based and inclusive. `transition` blends the previous act
 * into this one over the first `config.transitions.durationBars` bars (null for act 1).
 * @type {ReadonlyArray<Readonly<{ id: string, name: string, startBar: number, endBar: number,
 *   scene: string, transition: string | null, cameraPath: string }>>}
 */
export const acts = Object.freeze([
  Object.freeze({ id: 'typography', name: 'Kinetic typography', startBar: 1, endBar: 12, scene: 'letters', transition: null, cameraPath: 'dollyTilt' }),
  Object.freeze({ id: 'mandelbulb', name: 'Mandelbulb', startBar: 13, endBar: 28, scene: 'mandelbulb', transition: 'inkSpread', cameraPath: 'axisFlight' }),
  Object.freeze({ id: 'attractors', name: 'Attractors', startBar: 29, endBar: 44, scene: 'attractors', transition: 'noiseDissolve', cameraPath: 'ellipticOrbit' }),
  Object.freeze({ id: 'skin', name: 'Living skin', startBar: 45, endBar: 60, scene: 'skin', transition: 'glyphWipe', cameraPath: 'pullUp' }),
]);

/**
 * Bars (1-based, inclusive) where shared simulations run. Gray-Scott starts two bars before the
 * drop so the bar 13 ink-spread transition samples a grown pattern (SPEC.md), and keeps running
 * so act 4 continues the same state.
 * @type {Readonly<{ grayScott: Readonly<{ startBar: number, endBar: number }> }>}
 */
export const simulationWindows = Object.freeze({
  grayScott: Object.freeze({ startBar: 11, endBar: acts[acts.length - 1].endBar }),
});

/**
 * Converts a 1-based continuous bar to seconds from the start of the demo.
 * @param {number} barFloat Bar, 1.0 at t = 0.
 * @returns {number} Seconds.
 */
export function barToSeconds(barFloat) {
  return (barFloat - 1) * secondsPerBar;
}

/**
 * Converts seconds from the start of the demo to a 1-based continuous bar.
 * @param {number} seconds Seconds since the start.
 * @returns {number} Bar, 1.0 at t = 0.
 */
export function secondsToBarFloat(seconds) {
  return 1 + seconds / secondsPerBar;
}

/**
 * Length of the whole demo.
 * @returns {number} Seconds (120 at 120 BPM and 60 bars).
 */
export function totalSeconds() {
  return totalBars * secondsPerBar;
}

/**
 * Finds the act playing at a bar. Bars before the first act give 0; bars after the last give the
 * last act, so the final frame never falls off the list.
 * @param {number} barFloat 1-based continuous bar.
 * @returns {number} 0-based index into `acts`.
 */
export function findActIndex(barFloat) {
  let index = 0;
  while (index < acts.length - 1 && barFloat >= acts[index + 1].startBar) index += 1;
  return index;
}

/**
 * Start time of an act, for ?act=N. Out-of-range numbers clamp to the first or last act.
 * @param {number} actNumber 1-based act number.
 * @returns {number} Seconds.
 */
export function actStartSeconds(actNumber) {
  const index = Math.min(Math.max(Math.round(actNumber) - 1, 0), acts.length - 1);
  return barToSeconds(acts[index].startBar);
}

/**
 * Drops are the first bars of every act after the first (13, 29, 45).
 * @param {number} bar 1-based bar (integer; a float is floored).
 * @returns {boolean}
 */
export function isDropBar(bar) {
  const wholeBar = Math.floor(bar);
  for (let index = 1; index < acts.length; index += 1) {
    if (acts[index].startBar === wholeBar) return true;
  }
  return false;
}

/**
 * Writes the musical position of a time into `out` (no allocation). Negative times clamp to 0.
 * @param {number} seconds Seconds since the start.
 * @param {{ barFloat: number, bar: number, beat: number, step: number }} out bar 1-based,
 *   beat 0..beatsPerBar-1, step 0..15 (16th inside the bar).
 * @returns {void}
 */
export function writePosition(seconds, out) {
  const clampedSeconds = Math.max(seconds, 0);
  const stepIndex = Math.floor(clampedSeconds / secondsPerStep);
  out.barFloat = secondsToBarFloat(clampedSeconds);
  out.bar = 1 + Math.floor(stepIndex / stepsPerBar);
  out.step = stepIndex % stepsPerBar;
  out.beat = Math.floor(out.step / stepsPerBeat);
}

/**
 * Writes the act-to-act blend at a bar into `out` (no allocation). Active only during the first
 * `config.transitions.durationBars` bars of an act that has a transition.
 * @param {number} barFloat 1-based continuous bar.
 * @param {{ active: boolean, fromIndex: number, toIndex: number, type: string | null,
 *   progress: number }} out progress 0..1 across the blend; 0 when inactive.
 * @returns {void}
 */
export function writeTransition(barFloat, out) {
  const index = findActIndex(barFloat);
  const act = acts[index];
  const barsIntoAct = barFloat - act.startBar;
  const durationBars = config.transitions.durationBars;
  out.active = act.transition !== null && barsIntoAct >= 0 && barsIntoAct < durationBars;
  out.fromIndex = out.active ? index - 1 : index;
  out.toIndex = index;
  out.type = out.active ? act.transition : null;
  out.progress = out.active ? barsIntoAct / durationBars : 0;
}
