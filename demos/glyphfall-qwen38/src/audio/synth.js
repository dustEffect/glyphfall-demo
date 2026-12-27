/**
 * The synthesized oscillator voices: the dry kick, the A1 sub, the
 * 2-operator FM pluck (modulator ratio 1:3.5, index with its own
 * envelope), the FM bell, and the near-Shepard pad (3-octave overlap
 * with crossfaded gain). Every voice is placed at an exact
 * audioContext time (the lookahead sequencer pre-schedules them, so the
 * graph is built ahead of playback). All synthesis is in code: no
 * samples, no fetch, no Math.random.
 */

import { midiToFrequency } from './score.js';

/** Fixed modulator:carrier ratio of the 2-operator FM pluck (1:3.5). */
export const FM_RATIO = 3.5;

/** Pluck modulator index (gain) at the attack peak. */
export const FM_INDEX_ATTACK = 30;

/** Pluck modulator index at the release floor (the exp ramp needs > 0). */
export const FM_INDEX_RELEASE = 0.5;

/** Seconds the pluck index envelope decays. */
export const FM_INDEX_DECAY = 0.25;

/** Pluck peak gain. */
export const PLUCK_LEVEL = 0.35;

/** Seconds the pluck gain envelope decays. */
export const PLUCK_DECAY = 0.3;

/** Kick pitch sweep, in Hz (start, end) over KICK_PITCH_TIME. */
export const KICK_START_HZ = 160;
export const KICK_END_HZ = 45;
export const KICK_PITCH_TIME = 0.08;

/** Seconds the kick gain envelope decays. */
export const KICK_DECAY = 0.3;

/** Sub peak gain and envelope decay; the decay stays under the 0.5 s
 * between kicks so the notes do not smear. */
export const SUB_LEVEL = 0.8;
export const SUB_DECAY = 0.42;

/** Pad peak gain per voice (9 voices per bar: 3 tones x 3 octaves). */
export const PAD_LEVEL = 0.05;

/**
 * One peak-and-decay gain envelope: a near-instant linear attack to
 * `peak`, then an exponential release to the silence floor.
 *
 * @param {BaseAudioContext} context The AudioContext.
 * @param {number} when Attack time on the audio clock (seconds).
 * @param {number} peak Peak gain.
 * @param {number} attack Seconds to reach the peak.
 * @param {number} release Seconds of exponential release.
 * @returns {GainNode}
 */
function envelopeGain(context, when, peak, attack, release) {
  const gain = context.createGain();
  gain.gain.setValueAtTime(0.001, when);
  gain.gain.linearRampToValueAtTime(peak, when + attack);
  gain.gain.exponentialRampToValueAtTime(0.001, when + attack + release);
  return gain;
}

/**
 * The dry kick: a sine pitched down 160 -> 45 Hz under a sharp gain
 * decay. Dry on purpose - it bypasses the reverb bus (contract).
 *
 * @param {BaseAudioContext} context The AudioContext.
 * @param {number} when Kick time on the audio clock (seconds).
 * @param {AudioNode} destination The bass bus.
 */
export function createKick(context, when, destination) {
  const oscillator = context.createOscillator();
  oscillator.type = 'sine';
  oscillator.frequency.setValueAtTime(KICK_START_HZ, when);
  oscillator.frequency.exponentialRampToValueAtTime(
    KICK_END_HZ,
    when + KICK_PITCH_TIME,
  );

  const gain = envelopeGain(context, when, 1, 0.002, KICK_DECAY);
  oscillator.connect(gain);
  gain.connect(destination);

  oscillator.start(when);
  oscillator.stop(when + KICK_PITCH_TIME + KICK_DECAY + 0.05);
}

/**
 * The sub note: a plain sine at the given MIDI frequency (A1 = 55 Hz
 * for the score), gated just under the distance between kicks.
 *
 * @param {BaseAudioContext} context The AudioContext.
 * @param {number} when Note time on the audio clock (seconds).
 * @param {number} midi MIDI note number.
 * @param {AudioNode} destination The bass bus.
 */
export function createSub(context, when, midi, destination) {
  const oscillator = context.createOscillator();
  oscillator.type = 'sine';
  oscillator.frequency.value = midiToFrequency(midi);

  const gain = envelopeGain(context, when, SUB_LEVEL, 0.005, SUB_DECAY);
  oscillator.connect(gain);
  gain.connect(destination);

  oscillator.start(when);
  oscillator.stop(when + 0.005 + SUB_DECAY + 0.05);
}

/**
 * The 2-operator FM pluck: a sine carrier with a sine modulator at the
 * fixed 1:3.5 ratio; the index (modulator gain) decays on its own
 * envelope, which is what shapes the pluck's bite.
 *
 * @param {BaseAudioContext} context The AudioContext.
 * @param {number} when Note time on the audio clock (seconds).
 * @param {number} midi MIDI note number (the carrier frequency).
 * @param {AudioNode} destination The pluck bus.
 */
export function createPluck(context, when, midi, destination) {
  const frequency = midiToFrequency(midi);

  const carrier = context.createOscillator();
  carrier.type = 'sine';
  carrier.frequency.value = frequency;

  const modulator = context.createOscillator();
  modulator.type = 'sine';
  modulator.frequency.value = frequency * FM_RATIO;
  const index = context.createGain();
  index.gain.setValueAtTime(FM_INDEX_ATTACK, when);
  index.gain.exponentialRampToValueAtTime(
    FM_INDEX_RELEASE,
    when + FM_INDEX_DECAY,
  );
  modulator.connect(index);
  index.connect(carrier.frequency);

  const gain = envelopeGain(context, when, PLUCK_LEVEL, 0.002, PLUCK_DECAY);
  carrier.connect(gain);
  gain.connect(destination);

  const end = when + Math.max(FM_INDEX_DECAY, PLUCK_DECAY) + 0.05;
  carrier.start(when);
  modulator.start(when);
  carrier.stop(end);
  modulator.stop(end);
}

/**
 * The FM bell: the same 1:3.5 ratio as the pluck, but with a slow index
 * decay and a long gain tail, so it shimmers instead of plucking.
 *
 * @param {BaseAudioContext} context The AudioContext.
 * @param {number} when Note time on the audio clock (seconds).
 * @param {number} midi MIDI note number (the carrier frequency).
 * @param {AudioNode} destination The bell bus.
 */
export function createBell(context, when, midi, destination) {
  const frequency = midiToFrequency(midi);
  const tail = 1.5;

  const carrier = context.createOscillator();
  carrier.type = 'sine';
  carrier.frequency.value = frequency;

  const modulator = context.createOscillator();
  modulator.type = 'sine';
  modulator.frequency.value = frequency * FM_RATIO;
  const index = context.createGain();
  index.gain.setValueAtTime(8, when);
  index.gain.exponentialRampToValueAtTime(0.2, when + 1.2);
  modulator.connect(index);
  index.connect(carrier.frequency);

  const gain = envelopeGain(context, when, 0.3, 0.004, tail);
  carrier.connect(gain);
  gain.connect(destination);

  carrier.start(when);
  modulator.start(when);
  carrier.stop(when + tail + 0.05);
  modulator.stop(when + tail + 0.05);
}

/**
 * The near-Shepard pad for one bar: every chord tone in three octaves
 * (3 x 3 = 9 sine voices), each octave copy crossfaded to a peak in its
 * own third of the bar - the slow rotation of gain between octaves is
 * what reads as the Shepard shimmer.
 *
 * @param {BaseAudioContext} context The AudioContext.
 * @param {number} when Bar start on the audio clock (seconds).
 * @param {readonly number[]} chord MIDI numbers (root in octave 2).
 * @param {number} duration Bar length in seconds.
 * @param {AudioNode} destination The pad bus.
 */
export function createPadBar(context, when, chord, duration, destination) {
  for (const midi of chord) {
    for (let octave = 0; octave < 3; octave++) {
      const oscillator = context.createOscillator();
      oscillator.type = 'sine';
      oscillator.frequency.value = midiToFrequency(midi + octave * 12);

      const gain = context.createGain();
      const quiet = PAD_LEVEL * 0.4;
      const peakAt = when + duration * (octave / 3 + 1 / 6);
      const settleAt = when + duration * Math.min(1, octave / 3 + 2 / 3);
      gain.gain.setValueAtTime(quiet, when);
      gain.gain.linearRampToValueAtTime(PAD_LEVEL, peakAt);
      gain.gain.linearRampToValueAtTime(quiet, settleAt);

      oscillator.connect(gain);
      gain.connect(destination);
      oscillator.start(when);
      oscillator.stop(when + duration + 0.05);
    }
  }
}
