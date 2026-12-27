// Euclidean rhythms via Bjorklund's group distribution, plus 16th swing.
// Pure math for the sequencer layer; the demo uses hats E(7,16), perc E(5,16).
import { TIMING } from "../config.js";

/**
 * Generates the Euclidean rhythm E(pulses, steps) as a 0/1 array of length
 * `steps`, spreading the pulses as evenly as the grid allows. Bjorklund's
 * method: one pulse per group, and each pass gives one rest to every pulse
 * group until the rest pool is spent; any leftover rest trails the pattern.
 * @param {number} pulses number of onsets, integer in [0, steps]
 * @param {number} steps grid length in steps, integer >= 0
 * @returns {number[]} 0/1 pattern of length `steps`
 * @throws {Error} if pulses or steps are not integers within [0, steps]
 */
export function bjorklund(pulses, steps) {
  if (!Number.isInteger(pulses) || !Number.isInteger(steps)) {
    throw new Error(`bjorklund: pulses and steps must be integers, got ${pulses}, ${steps}`);
  }
  if (pulses < 0 || steps < 0 || pulses > steps) {
    throw new Error(`bjorklund: need 0 <= pulses <= steps, got ${pulses}, ${steps}`);
  }
  if (steps === 0) {
    return [];
  }
  if (pulses === 0) {
    return new Array(steps).fill(0);
  }
  if (pulses === steps) {
    return new Array(steps).fill(1);
  }

  const groups = [];
  for (let i = 0; i < pulses; i += 1) {
    groups.push([1]);
  }
  let restPool = steps - pulses;
  while (restPool > 1) {
    const take = Math.min(groups.length, restPool);
    for (let i = 0; i < take; i += 1) {
      groups[i].push(0);
    }
    restPool -= take;
  }
  // A single leftover rest cannot be spread; it closes the pattern.
  for (let i = 0; i < restPool; i += 1) {
    groups.push([0]);
  }
  return groups.flat();
}

/**
 * The demo's hat rhythm: E(7,16), seven hits over the 16th grid (spec).
 * Frozen data; the sequencer indexes it by 16th step within the bar.
 */
export const HAT_PATTERN = Object.freeze(bjorklund(7, 16));

/**
 * The demo's percussion rhythm: E(5,16), five hits over the 16th grid (spec).
 */
export const PERC_PATTERN = Object.freeze(bjorklund(5, 16));

/**
 * Position of a 16th step within its bar after swing, in step units.
 * Even steps stay on the grid; odd steps are delayed by `swing` steps
 * (0 = straight grid, 1 = the odd step lands exactly on the next even
 * step). The sequencer multiplies the result by seconds-per-step.
 * @param {number} step16 0-based step in [0, TIMING.stepsPerBar)
 * @param {number} swing swing amount, number in [0, 1]
 * @returns {number} swung position in 16th-step units
 * @throws {Error} if step16 or swing are outside their ranges
 */
export function swungStepPosition(step16, swing) {
  if (!Number.isInteger(step16) || step16 < 0 || step16 >= TIMING.stepsPerBar) {
    throw new Error(
      `swungStepPosition: step16 must be an integer in [0, ${TIMING.stepsPerBar}), got ${step16}`,
    );
  }
  if (typeof swing !== "number" || !Number.isFinite(swing) || swing < 0 || swing > 1) {
    throw new Error(`swungStepPosition: swing must be a number in [0, 1], got ${swing}`);
  }
  return step16 % 2 === 1 ? step16 + swing : step16;
}