// F# phrygian music data and the pure per-bar event generation the audio
// sequencer reads: note tables, scale, patterns, deterministic lookup.

import { createRng } from './prng.js';
import { actAtBar, isDrop } from './timeline.js';
import { euclideanPattern } from './rhythm.js';

// Phrygian is the minor mode with a minor second: semitone offsets from root.
export const PHRYGIAN_OFFSETS = [0, 1, 3, 5, 7, 8, 10];

// Semitone position of each natural note within an octave (C = 0).
const LETTER_SEMITONES = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

// Deep root for the sub/bass/drone (F#2, ~92 Hz); pads voicing above it.
export const ROOT_NOTE = 'F#2';

// Pad chord as semitone offsets from the root: the phrygian tonic colour
// (root, minor second, minor third, fifth). The pad voice voices them.
export const PAD_CHORD_OFFSETS = [0, 1, 3, 7];

/**
 * Note name to MIDI number. Accepts "A4", "F#4", "C#5", "Bb3".
 * @param {string} name Note name (letter, optional accidental, octave).
 * @returns {number} MIDI number (A4 = 69), or NaN for an invalid name.
 */
export function noteToMidi(name) {
  const match = /^([A-G])(#|b)?(-?\d+)$/.exec(name);
  if (!match) return NaN;
  const letter = match[1];
  const accidental = match[2];
  const octave = Number(match[3]);
  let semitone = LETTER_SEMITONES[letter];
  if (accidental === '#') semitone += 1;
  if (accidental === 'b') semitone -= 1;
  return (octave + 1) * 12 + semitone;
}

/**
 * MIDI number to frequency in hertz (equal temperament, A4 = 440).
 * @param {number} midi MIDI number.
 * @returns {number} Frequency in Hz.
 */
export function midiToFrequency(midi) {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

/**
 * Note name to frequency in hertz.
 * @param {string} name Note name (see noteToMidi).
 * @returns {number} Frequency in Hz.
 */
export function noteToFrequency(name) {
  return midiToFrequency(noteToMidi(name));
}

/**
 * The phrygian scale as MIDI numbers starting at a root.
 * @param {number} rootMidi Root MIDI number.
 * @returns {number[]} Seven MIDI numbers, the phrygian degrees.
 */
export function phrygianDegrees(rootMidi) {
  return PHRYGIAN_OFFSETS.map((offset) => rootMidi + offset);
}

// Euclidean rhythm -> the 16th steps where it pulses. rhythm.js feeds the
// percussion: the wet-percussion grooves below are euclidean rhythms.
function stepsOf(pattern) {
  const steps = [];
  for (let step = 0; step < pattern.length; step += 1) {
    if (pattern[step]) steps.push(step);
  }
  return steps;
}

// Per-act 16th-step patterns (steps 0-15): voice -> steps where it fires.
// Sustained voices (pad swells, drone) fire on step 0 and hold the bar. The
// wet percussion is a euclidean rhythm (recife 5-over-16, fenda 2-over-16).
const RECIFE_PERC = stepsOf(euclideanPattern(5, 16));
const FENDA_PERC = stepsOf(euclideanPattern(2, 16));
const ACT_PATTERNS = {
  descida: { pad: [0], sub: [10] },
  recife: { sub: [0, 3, 6, 8, 11, 14], perc: RECIFE_PERC, hat: [2, 6, 10, 14] },
  medusas: { hat: [0, 4, 8, 12], pad: [0] },
  fenda: { drone: [0], noise: [2, 6, 10, 14], perc: FENDA_PERC },
};

// Base velocity per voice before the seeded per-event variation.
const BASE_VELOCITY = {
  kick: 1, impact: 0.9, sub: 0.9, pad: 0.5, perc: 0.7, hat: 0.5,
  drone: 0.6, noise: 0.4,
};

/**
 * Pattern data for an act id: voice -> array of 16th steps.
 * @param {string} actId Act id (descida/recife/medusas/fenda).
 * @returns {object|undefined} The act pattern, undefined when the id is unknown.
 */
export function patternForAct(actId) {
  return ACT_PATTERNS[actId];
}

// Deterministic per-bar seed mix: every bar varies, but repeatably.
function barSeed(seed, bar) {
  return ((seed >>> 0) ^ Math.imul(bar + 1, 0x9e3779b1)) >>> 0;
}

/**
 * Event list for one bar: pure and deterministic. Each event is
 * { step, voice, velocity, note? } and the sequencer schedules it on the 16th
 * grid. Drop bars add a kick + impact on step 0; act 1 sub hits are gated by
 * the seeded rng so they stay "occasional".
 * @param {number} bar Bar number (1-based).
 * @param {number} seed PRNG seed (CONFIG.seed).
 * @returns {Array<{step: number, voice: string, velocity: number,
 *   note?: number}>} Events sorted by step.
 */
export function generateBarEvents(bar, seed) {
  const act = actAtBar(bar);
  const pattern = ACT_PATTERNS[act.id] || {};
  const rng = createRng(barSeed(seed, bar));
  const rootMidi = noteToMidi(ROOT_NOTE);
  const events = [];
  if (isDrop(bar)) {
    events.push({ step: 0, voice: 'kick', velocity: 1 });
    events.push({ step: 0, voice: 'impact', velocity: 0.9 });
  }
  for (const voice of Object.keys(pattern)) {
    for (const step of pattern[voice]) {
      // Act 1 (descida) sub hits are occasional: skip ~35% of bars.
      if (voice === 'sub' && act.id === 'descida' && rng() < 0.35) continue;
      const velocity = BASE_VELOCITY[voice] * (0.85 + 0.15 * rng());
      const event = { step, voice, velocity };
      if (voice === 'sub' || voice === 'drone') event.note = rootMidi;
      events.push(event);
    }
  }
  events.sort((a, b) => a.step - b.step);
  return events;
}

/**
 * 16th steps where the hi-hat fires in a bar. T5b syncs the jellyfish pulse to
 * this schedule (the hat is the sync source for the act 3 texture).
 * @param {number} bar Bar number (1-based).
 * @returns {number[]} Hat steps (0-15); empty when the act has no hats.
 */
export function hatStepsForBar(bar) {
  const pattern = ACT_PATTERNS[actAtBar(bar).id];
  return pattern && pattern.hat ? pattern.hat.slice() : [];
}