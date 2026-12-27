/**
 * The 60-bar score as pure data (no Web Audio): the note/scale table, the
 * 4-bar chord loop in harmonic A minor, and the per-step event table the
 * engine schedules. Deterministic: the only randomness is the seeded PRNG
 * injected for the probability arpeggio.
 */

import { DROP_BARS, STEPS_PER_BAR } from '../core/config.js';
import { euclideanRhythm } from './rhythm.js';

/**
 * Note name to semitone offset within the octave (C = 0, B = 11).
 * @type {Readonly<Record<string, number>>}
 */
export const NOTE_TO_SEMITONE = Object.freeze({
  C: 0,
  'C#': 1,
  D: 2,
  'D#': 3,
  E: 4,
  F: 5,
  'F#': 6,
  G: 7,
  'G#': 8,
  A: 9,
  'A#': 10,
  B: 11,
});

/**
 * Convert a note name and scientific-pitch octave to a MIDI number
 * (C-1 = 0, so A1 = 33, A4 = 69).
 *
 * @param {string} note Note name from NOTE_TO_SEMITONE, e.g. 'G#'.
 * @param {number} octave Scientific pitch notation octave (A1 is 1).
 * @returns {number} MIDI note number.
 */
export function noteToMidi(note, octave) {
  return (octave + 1) * 12 + NOTE_TO_SEMITONE[note];
}

/**
 * Convert a MIDI number to a frequency in Hz (A4 = 69 is 440 Hz, equal
 * temperament).
 *
 * @param {number} midi MIDI note number.
 * @returns {number} Frequency in Hz.
 */
export function midiToFrequency(midi) {
  return 440 * 2 ** ((midi - 69) / 12);
}

/**
 * The harmonic A minor scale, semitone offsets from A:
 * A B C D E F G# (the raised 7th gives the V chord its major quality).
 * @type {readonly number[]}
 */
export const AMINOR_HARMONIC = Object.freeze([0, 2, 3, 5, 7, 8, 11]);

/**
 * The 4-bar chord loop, roots in octave 2: Am - F - G - E (i - VI - VII - v
 * in harmonic A minor). The loop repeats for all 60 bars.
 * @type {readonly (readonly number[])[]}
 */
export const CHORD_LOOP = Object.freeze([
  Object.freeze([noteToMidi('A', 2), noteToMidi('C', 3), noteToMidi('E', 3)]),
  Object.freeze([noteToMidi('F', 2), noteToMidi('A', 2), noteToMidi('C', 3)]),
  Object.freeze([noteToMidi('G', 2), noteToMidi('B', 2), noteToMidi('D', 3)]),
  Object.freeze([noteToMidi('E', 2), noteToMidi('G#', 2), noteToMidi('B', 2)]),
]);

/**
 * The chord (array of MIDI numbers) played in a given bar.
 *
 * @param {number} bar Bar number, 1-based.
 * @returns {readonly number[]} Three MIDI numbers, root in octave 2.
 */
export function chordForBar(bar) {
  return CHORD_LOOP[(bar - 1) % CHORD_LOOP.length];
}

/** The 16th-note hat pattern: E(7,16). */
export const HAT_PATTERN = Object.freeze(
  euclideanRhythm(7, STEPS_PER_BAR),
);

/** The 16th-note percussion pattern: E(5,16). */
export const PERC_PATTERN = Object.freeze(
  euclideanRhythm(5, STEPS_PER_BAR),
);

/** The sub note: A1 (55 Hz), the spec's sub register. */
export const SUB_MIDI = noteToMidi('A', 1);

/** Probability that one 16th step triggers the probability arpeggio pluck. */
export const PLUCK_PROBABILITY = 0.5;

/** Bars with a full dropout: the one bar before each drop. */
export const DROPOUT_BARS = Object.freeze(DROP_BARS.map((bar) => bar - 1));

/**
 * Whether a bar is a dropout bar (no drums, sub or pluck; the riser runs
 * across it into the following drop).
 *
 * @param {number} bar Bar number, 1-based.
 * @returns {boolean}
 */
export function isDropoutBar(bar) {
  return DROPOUT_BARS.includes(bar);
}

/**
 * The arpeggio pluck note for a step: the bar chord walked up through
 * two octaves, one 16th per chord tone, cycling every 6 steps.
 *
 * @param {readonly number[]} chord The bar chord (root in octave 2).
 * @param {number} step16 Step in the bar, 0-based.
 * @returns {number} MIDI note one or two octaves above the chord root.
 */
function arpeggioNote(chord, step16) {
  const cycle = step16 % 6;
  return chord[cycle % 3] + 12 + (cycle >= 3 ? 12 : 0);
}

/**
 * The bell note for a step, or null. Drops (bars 13/29/45) ring the root
 * two octaves up on beat 1 and the fifth an octave up on beat 3; every
 * fourth bar rings the root two octaves up on beat 1. (scoreStep keeps
 * dropout bars silent before calling this.)
 *
 * @param {number} bar Bar number, 1-based.
 * @param {number} step16 Step in the bar, 0-based.
 * @param {readonly number[]} chord The bar chord.
 * @returns {number|null} MIDI note or null for rest.
 */
function bellNote(bar, step16, chord) {
  if (DROP_BARS.includes(bar)) {
    if (step16 === 0) return chord[0] + 36;
    if (step16 === 8) return chord[2] + 24;
    return null;
  }
  const isLoopTail = (bar - 1) % CHORD_LOOP.length === CHORD_LOOP.length - 1;
  if (isLoopTail && step16 === 0) return chord[0] + 36;
  return null;
}

/**
 * The full event for one 16th step, resolved purely so the engine can
 * pre-schedule it at the exact audio time. The pluck draws one seeded
 * PRNG value per step (probability arpeggio); dropout bars draw nothing
 * and stay silent except for the riser the riser bar flag covers.
 *
 * @param {number} bar Bar number, 1-based.
 * @param {number} step16 Step in the bar, 0-based.
 * @param {() => number} rng Seeded PRNG (core mulberry32), shared for the whole run.
 * @returns {{ kick: number, sub: number|null, hat: number, perc: number, pluck: number|null, bell: number|null }}
 *   kick/hat/perc are 0/1; sub/pluck/bell are MIDI notes or null.
 */
export function scoreStep(bar, step16, rng) {
  if (isDropoutBar(bar)) {
    return { kick: 0, sub: null, hat: 0, perc: 0, pluck: null, bell: null };
  }

  const chord = chordForBar(bar);
  const kick = step16 % 4 === 0 ? 1 : 0;
  const pluck = rng() < PLUCK_PROBABILITY ? arpeggioNote(chord, step16) : null;

  return {
    kick,
    sub: kick === 1 ? SUB_MIDI : null,
    hat: HAT_PATTERN[step16],
    perc: PERC_PATTERN[step16],
    pluck,
    bell: bellNote(bar, step16, chord),
  };
}

/**
 * Whether the filtered-noise riser runs across the bar, building into the
 * drop that follows. That is exactly the dropout bars.
 *
 * @param {number} bar Bar number, 1-based.
 * @returns {boolean}
 */
export function isRiserBar(bar) {
  return isDropoutBar(bar);
}
