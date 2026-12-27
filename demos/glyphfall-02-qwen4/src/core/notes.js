// Note names to frequency (equal temperament) and the demo's scale table.
// Pure data and math; the synth layer consumes these, never the reverse.

/** International tuning reference: A4 = 440 Hz. */
const A4_REFERENCE_HZ = 440;

/** Semitone offset of each natural letter from C within an octave. */
const LETTER_SEMITONES = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

/** One accidental maximum, sharp or flat; enharmonic spellings agree. */
const NOTE_NAME_PATTERN = /^([A-G])(#|b)?(-?\d+)$/;

/**
 * Converts a note name to its frequency in Hz (12-tone equal temperament,
 * A4 = 440 Hz). Accepts "A4", "G#4", "Ab4"; the octave may be negative.
 * @param {string} name note name: letter, optional # or b, octave digits
 * @returns {number} frequency in Hz
 * @throws {Error} if the name is not a well-formed note
 */
export function noteNameToFrequency(name) {
  if (typeof name !== "string") {
    throw new Error(`noteNameToFrequency: expected a string, got ${typeof name}`);
  }
  const match = NOTE_NAME_PATTERN.exec(name);
  if (match === null) {
    throw new Error(`noteNameToFrequency: malformed note name "${name}"`);
  }
  const [, letter, accidental, octaveText] = match;
  const octave = Number.parseInt(octaveText, 10);
  const accidentalSemitones = accidental === "#" ? 1 : accidental === "b" ? -1 : 0;
  const midi = (octave + 1) * 12 + LETTER_SEMITONES[letter] + accidentalSemitones;
  return A4_REFERENCE_HZ * Math.pow(2, (midi - 69) / 12);
}

/**
 * A harmonic minor scale, one octave from the root: the natural minor with
 * the raised 7th (G#), as the demo spec requires.
 */
export const HARMONIC_MINOR_A = Object.freeze(["A", "B", "C", "D", "E", "F", "G#"]);

/**
 * Semitone offsets of the A harmonic minor degrees from the root A
 * (A=0 ... G#=11); the step pattern 2,1,2,2,1,3,1 marks the harmonic form.
 */
export const HARMONIC_MINOR_A_SEMITONES = Object.freeze([0, 2, 3, 5, 7, 8, 11]);