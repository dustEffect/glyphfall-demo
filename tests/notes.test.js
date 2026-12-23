// Notes contract: note name -> Hz (equal temperament, A4 = 440) and the
// A harmonic minor scale table. Known frequencies are standard references,
// independent of the implementation's own formula.
import test from "node:test";
import assert from "node:assert/strict";
import {
  noteNameToFrequency,
  HARMONIC_MINOR_A,
  HARMONIC_MINOR_A_SEMITONES,
} from "../src/core/notes.js";

const CLOSE = 1e-3; // Hz tolerance for decimal-rounded reference values

test("A4 is the tuning reference: 440 Hz", () => {
  assert.ok(Math.abs(noteNameToFrequency("A4") - 440) < CLOSE);
});

test("octave equivalence: each octave doubles the frequency", () => {
  assert.ok(Math.abs(noteNameToFrequency("A1") - 55) < CLOSE);
  assert.ok(Math.abs(noteNameToFrequency("A3") - 220) < CLOSE);
  assert.ok(Math.abs(noteNameToFrequency("A5") - 880) < CLOSE);
});

test("known reference frequencies match standard equal-temperament values", () => {
  // Middle C, F4, G#4, E5: standard references to 4 decimal places.
  assert.ok(Math.abs(noteNameToFrequency("C4") - 261.6256) < CLOSE);
  assert.ok(Math.abs(noteNameToFrequency("F4") - 349.2282) < CLOSE);
  assert.ok(Math.abs(noteNameToFrequency("G#4") - 415.3047) < CLOSE);
  assert.ok(Math.abs(noteNameToFrequency("E5") - 659.2551) < CLOSE);
});

test("enharmonic spellings agree: Ab4 = G#4, Bb3 = A#3", () => {
  assert.ok(Math.abs(noteNameToFrequency("Ab4") - noteNameToFrequency("G#4")) < 1e-9);
  assert.ok(Math.abs(noteNameToFrequency("Bb3") - noteNameToFrequency("A#3")) < 1e-9);
});

test("invalid note names are rejected", () => {
  assert.throws(() => noteNameToFrequency("H4"), "H is not a note letter");
  assert.throws(() => noteNameToFrequency("A"), "octave is required");
  assert.throws(() => noteNameToFrequency("A#4#"), "only one accidental allowed");
  assert.throws(() => noteNameToFrequency(""), "empty name rejected");
  assert.throws(() => noteNameToFrequency(440), "non-string rejected");
});

test("A harmonic minor scale table matches the spec scale", () => {
  assert.deepEqual(HARMONIC_MINOR_A, ["A", "B", "C", "D", "E", "F", "G#"]);
  assert.ok(Object.isFrozen(HARMONIC_MINOR_A));
});

test("scale semitone offsets are the harmonic minor pattern from A", () => {
  assert.deepEqual(HARMONIC_MINOR_A_SEMITONES, [0, 2, 3, 5, 7, 8, 11]);
  assert.ok(Object.isFrozen(HARMONIC_MINOR_A_SEMITONES));
  // Step pattern W H W W H A2 (F->G# is the raised 7th: 3 semitones) plus
  // the octave wrap; the total must be one octave = 12 semitones.
  const steps = [];
  for (let i = 1; i < HARMONIC_MINOR_A_SEMITONES.length; i += 1) {
    steps.push(HARMONIC_MINOR_A_SEMITONES[i] - HARMONIC_MINOR_A_SEMITONES[i - 1]);
  }
  steps.push(12 - HARMONIC_MINOR_A_SEMITONES[HARMONIC_MINOR_A_SEMITONES.length - 1]);
  assert.deepEqual(steps, [2, 1, 2, 2, 1, 3, 1]);
});

test("scale degrees sound at their semitone offset above A4", () => {
  // Ascending from A4 the scale crosses into octave 5: A4 B4 C5 D5 E5 F5 G#5.
  // Equal temperament definition: f = 440 * 2^(semitones/12), an independent
  // source of truth cross-checking the table against noteNameToFrequency.
  const ascending = ["A4", "B4", "C5", "D5", "E5", "F5", "G#5"];
  for (let i = 0; i < HARMONIC_MINOR_A.length; i += 1) {
    assert.ok(
      ascending[i].startsWith(HARMONIC_MINOR_A[i]),
      `degree ${i}: spelling ${ascending[i]} does not match table name ${HARMONIC_MINOR_A[i]}`,
    );
    const expected = 440 * Math.pow(2, HARMONIC_MINOR_A_SEMITONES[i] / 12);
    const actual = noteNameToFrequency(ascending[i]);
    assert.ok(
      Math.abs(actual - expected) < CLOSE,
      `degree ${i} (${ascending[i]}): expected ${expected}, got ${actual}`,
    );
  }
});