// F# Phrygian scale table. MIDI note numbers, one octave + root.
// F# Phrygian: F# G# A B C# D E
const FSHARP_MIDI = 54; // F#3
export const SCALE = {
  name: "F# Phrygian",
  root: FSHARP_MIDI,
  intervals: [0, 1, 3, 5, 6, 8, 10],
};

// Notes of one octave span.
// @param {number} octave octave index (0 = root octave)
// @returns {number[]} MIDI pitches
export function scaleNotes(octave = 0) {
  return SCALE.intervals.map((i) => SCALE.root + octave * 12 + i);
}

// MIDI to frequency.
// @param {number} midi
// @returns {number} Hz
export function midiToHz(midi) { return 440 * Math.pow(2, (midi - 69) / 12); }

// Basic rhythm of the sequencer: 16 steps per bar, drops accented.
// Steps store a MIDI note (or null for rest) and a velocity 0..1.
// @param {number} bar zero-based bar index
// @returns {Array<{note: number|null, velocity: number}>} 16 entries
export function barPattern(bar) {
  const steps = [];
  const root = SCALE.root + 12; // F#4
  const dropBar = [14, 32, 52].includes(bar); // 0-based: bar 15, 33, 53
  for (let i = 0; i < 16; i++) {
    if (i % 4 === 0) {
      steps.push({ note: root, velocity: dropBar ? 0.95 : 0.8 });
    } else if (i === 6 || i === 14) {
      steps.push({ note: root + 2, velocity: 0.55 });
    } else if (i === 10 && dropBar) {
      steps.push({ note: root - 5, velocity: 0.85 });
    } else {
      steps.push({ note: null, velocity: 0 });
    }
  }
  return steps;
}
