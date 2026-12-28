// Note tables and rhythmic patterns. D dorian, 128 BPM, pad chords
// change every two bars: Dm9 - Bbmaj7 - Fmaj7 - C6/9.

export const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

export function midiToFrequency(midiNote) {
  return 440 * Math.pow(2, (midiNote - 69) / 12);
}

export function noteName(midiNote) {
  return NOTE_NAMES[((midiNote % 12) + 12) % 12] + (Math.floor(midiNote / 12) - 1);
}

// Dorian scale on D (degrees 0..6) as semitone offsets from D.
export const D_DORIAN_OFFSETS = [0, 2, 3, 5, 7, 9, 10];

export function scaleNote(rootMidi, degree, octave) {
  const scaleDegree = ((degree % 7) + 7) % 7;
  const octaveShift = Math.floor(degree / 7) + octave;
  return rootMidi + D_DORIAN_OFFSETS[scaleDegree] + octaveShift * 12;
}

export const PAD_CHORDS = [
  { name: 'Dm9', notes: [50, 53, 57, 60, 64] },
  { name: 'Bbmaj7', notes: [46, 50, 53, 57] },
  { name: 'Fmaj7', notes: [41, 45, 48, 52] },
  { name: 'C6/9', notes: [48, 52, 55, 57, 62] },
];

export function chordForBar(bar, barsPerChord) {
  const index = Math.floor((bar - 1) / barsPerChord) % PAD_CHORDS.length;
  return PAD_CHORDS[index];
}

export function bassNoteForBar(bar, barsPerChord) {
  return chordForBar(bar, barsPerChord).notes[0] - 12;
}

export function arpNote(step16, bar, barsPerChord) {
  const chord = chordForBar(bar, barsPerChord);
  const tone = chord.notes[step16 % chord.notes.length] + 12;
  return step16 % 8 < 4 ? tone : tone + 12;
}

// Bjorklund (Euclidean) rhythm: hits at floor(i * steps / pulses),
// which distributes pulses as evenly as possible over the steps.
// Returns a boolean array of length `steps`.
export function bjorklund(pulses, steps) {
  const pattern = Array.from({ length: steps }, () => false);
  if (pulses <= 0) return pattern;
  if (pulses >= steps) return pattern.fill(true);
  for (let i = 0; i < pulses; i += 1) pattern[Math.floor((i * steps) / pulses)] = true;
  return pattern;
}

export function swingDelay(step16, swing, secondsPerBeat) {
  return step16 % 2 === 1 ? swing * secondsPerBeat / 4 : 0;
}
