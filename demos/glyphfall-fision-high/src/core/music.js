// Note table and step patterns of the track, shared by the audio voices and silent mode so both agree.
// Pure: the same bar and step always give the same events, so ?t seeking replays the same picture.

import { config } from './config.js';
import { bjorklund } from './euclid.js';
import { hashUnit } from './prng.js';
import { barToSeconds, isDropBar } from './timeline.js';

/** Equal temperament reference: MIDI 69 is A4 at 440 Hz (tuning standard, not a tunable). */
const REFERENCE_MIDI = 69;
const REFERENCE_HZ = 440;
const SEMITONES_PER_OCTAVE = 12;
/** Bells walk up the scale in thirds, one per bar, so they outline the chords. */
const DEGREES_PER_THIRD = 2;
/** Marks "no note" in the midi fields of step events. */
const NO_NOTE = -1;

const { beatsPerBar, stepsPerBeat, totalBars, rootMidi, scaleIntervals, arpProbability } = config.music;
const { arpDegreeSpan, arpOctaveOffset } = config.music;
const stepsPerBar = beatsPerBar * stepsPerBeat;
const secondsPerStep = (barToSeconds(2) - barToSeconds(1)) / stepsPerBar;
const melodyRootMidi = rootMidi + SEMITONES_PER_OCTAVE * arpOctaveOffset;
const hatPattern = Object.freeze(Array.from(bjorklund(config.rhythm.hats.pulses, config.rhythm.hats.steps)));
const percussionPattern = Object.freeze(
  Array.from(bjorklund(config.rhythm.percussion.pulses, config.rhythm.percussion.steps)),
);

/**
 * Converts a MIDI note to its frequency in equal temperament.
 * @param {number} midi MIDI note number (may be fractional).
 * @returns {number} Frequency in Hz.
 */
export function midiToFrequency(midi) {
  return REFERENCE_HZ * 2 ** ((midi - REFERENCE_MIDI) / SEMITONES_PER_OCTAVE);
}

/**
 * Maps a scale degree to a MIDI note in A harmonic minor (config.music.scaleIntervals).
 * Degrees past the scale length move up an octave; negative degrees move down.
 * @param {number} degree Integer scale degree, 0 = root.
 * @param {number} baseMidi MIDI note of degree 0.
 * @returns {number} MIDI note.
 */
export function scaleDegreeToMidi(degree, baseMidi) {
  const scaleLength = scaleIntervals.length;
  const octave = Math.floor(degree / scaleLength);
  const index = degree - octave * scaleLength;
  return baseMidi + octave * SEMITONES_PER_OCTAVE + scaleIntervals[index];
}

/** Bars 1..totalBars play; anything outside the track is silent. */
function isPlayingBar(bar) {
  return bar >= 1 && bar <= totalBars;
}

/** The `config.synth.dropoutBars` bars right before a drop: drums and sub stop, a riser builds. */
function isDropoutBar(bar) {
  for (let offset = 1; offset <= config.synth.dropoutBars; offset += 1) {
    if (isDropBar(bar + offset)) return true;
  }
  return false;
}

/** Drums and sub play only in playing bars outside a dropout. */
function hasGroove(bar) {
  return isPlayingBar(bar) && !isDropoutBar(bar);
}

function hasKick(bar, step16) {
  return hasGroove(bar) && config.rhythm.kickSteps.includes(step16);
}

function hasHat(bar, step16) {
  return hasGroove(bar) && hatPattern[step16 % hatPattern.length] === 1;
}

function hasPercussion(bar, step16) {
  return hasGroove(bar) && percussionPattern[step16 % percussionPattern.length] === 1;
}

/** The sub sits on the "and" of every beat, between kicks, as in minimal techno. */
function subMidiAt(bar, step16) {
  return hasGroove(bar) && step16 % stepsPerBeat === stepsPerBeat / 2 ? rootMidi : NO_NOTE;
}

function hasSub(bar, step16) {
  return subMidiAt(bar, step16) !== NO_NOTE;
}

/** One stateless draw per step, so the gate and the arp note never disagree. */
function arpDraw(bar, step16) {
  return hashUnit(config.seed, (bar - 1) * stepsPerBar + step16);
}

/**
 * Whether the arpeggio sounds on a step: a seeded draw per step against
 * config.music.arpProbability. Stateless, so any step can be asked in any order.
 * @param {number} bar 1-based bar.
 * @param {number} step16 16th inside the bar, 0..15.
 * @returns {boolean}
 */
export function arpGate(bar, step16) {
  return isPlayingBar(bar) && arpDraw(bar, step16) < arpProbability;
}

/** The draw that opened the gate is rescaled to 0..1 to pick the degree: no second hash needed. */
function arpMidiAt(bar, step16) {
  if (!arpGate(bar, step16)) return NO_NOTE;
  const degree = Math.floor((arpDraw(bar, step16) / arpProbability) * arpDegreeSpan);
  return scaleDegreeToMidi(degree, melodyRootMidi);
}

function bellMidiAt(bar, step16) {
  if (!isPlayingBar(bar) || step16 !== 0) return NO_NOTE;
  return scaleDegreeToMidi(((bar - 1) * DEGREES_PER_THIRD) % scaleIntervals.length, melodyRootMidi);
}

/**
 * Writes every event of one step into `out` (no allocation). Midi fields are -1 for no note.
 * `dropout` is true on every step of a dropout bar; `riser` only on its first step (a trigger).
 * @param {number} bar 1-based bar.
 * @param {number} step16 16th inside the bar, 0..15.
 * @param {{ kick: boolean, hat: boolean, perc: boolean, subMidi: number, arpMidi: number,
 *   bellMidi: number, dropout: boolean, riser: boolean }} out Step events, overwritten.
 * @returns {void}
 */
export function writeStepEvents(bar, step16, out) {
  out.kick = hasKick(bar, step16);
  out.hat = hasHat(bar, step16);
  out.perc = hasPercussion(bar, step16);
  out.subMidi = subMidiAt(bar, step16);
  out.arpMidi = arpMidiAt(bar, step16);
  out.bellMidi = bellMidiAt(bar, step16);
  out.dropout = isPlayingBar(bar) && isDropoutBar(bar);
  out.riser = out.dropout && step16 === 0 && !isDropoutBar(bar - 1);
}

/**
 * Seconds since the latest step at or before `stepIndex` where `hasEvent` holds, looking back
 * one bar at most (older hits have decayed to nothing). Infinity when none is found.
 */
function secondsSinceEvent(hasEvent, stepIndex, secondsIntoStep) {
  for (let back = 0; back <= stepsPerBar && back <= stepIndex; back += 1) {
    const index = stepIndex - back;
    if (hasEvent(1 + Math.floor(index / stepsPerBar), index % stepsPerBar)) {
      return back * secondsPerStep + secondsIntoStep;
    }
  }
  return Infinity;
}

/** Exponential decay envelope in 0..1; Infinity seconds gives 0. */
function decayEnvelope(seconds, decaySeconds) {
  return Math.exp(-seconds / decaySeconds);
}

/**
 * Fills an AudioFeatures from the patterns, for silent mode (?t, ?act). Bands are shaped from
 * event envelopes, not measured: kick and sub drive low, the arp drives mid, hats and percussion
 * drive high. Swing is ignored here: visuals sit on the straight grid. Allocates nothing.
 * @param {number} seconds Seconds since the start (negative clamps to 0).
 * @param {{ low: number, mid: number, high: number, kick: number, bar: number, beat: number,
 *   step: number }} out AudioFeatures, bands 0..1, bar 1-based, beat 0..3, step 0..15.
 * @returns {void}
 */
export function writeFeaturesAt(seconds, out) {
  const clampedSeconds = Math.max(seconds, 0);
  const stepIndex = Math.floor(clampedSeconds / secondsPerStep);
  const secondsIntoStep = clampedSeconds - stepIndex * secondsPerStep;
  const { subDecaySeconds, pluckDecaySeconds, noiseHitDecaySeconds } = config.synth;
  out.bar = 1 + Math.floor(stepIndex / stepsPerBar);
  out.step = stepIndex % stepsPerBar;
  out.beat = Math.floor(out.step / stepsPerBeat);
  out.kick = decayEnvelope(secondsSinceEvent(hasKick, stepIndex, secondsIntoStep), config.kick.decaySeconds);
  out.low = Math.max(out.kick, decayEnvelope(secondsSinceEvent(hasSub, stepIndex, secondsIntoStep), subDecaySeconds));
  out.mid = decayEnvelope(secondsSinceEvent(arpGate, stepIndex, secondsIntoStep), pluckDecaySeconds);
  out.high = Math.max(
    decayEnvelope(secondsSinceEvent(hasHat, stepIndex, secondsIntoStep), noiseHitDecaySeconds),
    decayEnvelope(secondsSinceEvent(hasPercussion, stepIndex, secondsIntoStep), noiseHitDecaySeconds),
  );
}
