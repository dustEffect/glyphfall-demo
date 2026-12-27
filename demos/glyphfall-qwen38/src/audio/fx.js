/**
 * Synthesized FX, all code-generated (no samples, no fetch): the
 * convolution reverb from an exponentially decaying stereo noise
 * impulse, the delay with a filter in its feedback loop, the noise
 * percussion (hats, Euclidean percussion, the filtered-noise riser)
 * driven by one seeded noise buffer, the kick-driven sidechain that
 * ducks the bass and pad, and the shared uKick envelope. The envelope
 * math is pure and exercised by node:test; the node graphs need a
 * browser.
 */

import { U_KICK_DECAY_SECONDS } from '../core/config.js';
import { mulberry32 } from '../core/prng.js';

/**
 * The shared uKick level at one audio time: 1 exactly at the last kick's
 * time, decaying exponentially with the given time constant (~0.25 s).
 * This is the value the engine writes into the shared AudioFeatures
 * object in place, which every shader reads through the frame context.
 *
 * @param {number} now Audio-clock time in seconds.
 * @param {number|null} lastKickTime Audio-clock time of the last kick,
 *   null before the first kick.
 * @param {number} decaySeconds Exponential-decay time constant.
 * @returns {number} Envelope value in 0..1 (0 before the first kick).
 */
export function kickEnvelope(now, lastKickTime, decaySeconds) {
  if (lastKickTime === null || now < lastKickTime) return 0;
  return Math.exp(-(now - lastKickTime) / decaySeconds);
}

/** Reverb tail length in seconds. */
export const REVERB_SECONDS = 1.8;

/** Impulse decay rate: about 60 dB of loss across the full tail. */
export const REVERB_DECAY_RATE = 6.9;

/** Delay line time in seconds: a dotted 8th note at 120 BPM. */
export const DELAY_TIME_SECONDS = 0.375;

/** Delay feedback gain (0..1). */
export const DELAY_FEEDBACK = 0.35;

/** Low-pass cutoff of the filter inside the delay feedback loop. */
export const DELAY_FILTER_HZ = 2500;

/** How far the sidechain pulls the bass and pad gains on each kick. */
export const DUCK_DEPTH = 0.3;

/** Hat noise slice length and high-pass cutoff. */
export const HAT_DURATION = 0.06;
export const HAT_FILTER_HZ = 8000;
export const HAT_LEVEL = 0.25;
export const HAT_DECAY = 0.05;

/** Percussion noise slice length, band-pass center and peak gain. */
export const PERC_DURATION = 0.15;
export const PERC_FILTER_HZ = 600;
export const PERC_LEVEL = 0.5;
export const PERC_DECAY = 0.12;

/** Riser band sweep, in Hz (start, end, across the whole bar). */
export const RISER_START_HZ = 300;
export const RISER_END_HZ = 9000;
export const RISER_LEVEL = 0.4;

/**
 * Build the reverb impulse in code: white noise with an exponential
 * decay, one independent seeded PRNG stream per channel so the stereo
 * pair is decorrelated (the contract bans Math.random, so both channels
 * come from seeded streams).
 *
 * @param {BaseAudioContext} context Supplies sampleRate and createBuffer.
 * @param {number} seed PRNG seed for the impulse.
 * @returns {AudioBuffer} Two-channel exponentially decaying noise.
 */
export function createReverbImpulse(context, seed) {
  const sampleRate = context.sampleRate;
  const length = Math.floor(sampleRate * REVERB_SECONDS);
  const buffer = context.createBuffer(2, length, sampleRate);

  for (let channel = 0; channel < 2; channel++) {
    const data = buffer.getChannelData(channel);
    const noise = mulberry32(seed + channel * 7919);
    for (let i = 0; i < length; i++) {
      const t = i / sampleRate;
      data[i] = (noise() * 2 - 1) * Math.exp(-t * REVERB_DECAY_RATE);
    }
  }
  return buffer;
}

/**
 * The convolution reverb node with its code-generated impulse attached.
 *
 * @param {BaseAudioContext} context The AudioContext.
 * @param {number} seed PRNG seed for the impulse.
 * @returns {ConvolverNode} Connect dry signals to it, take the wet
 *   output from it.
 */
export function createReverb(context, seed) {
  const convolver = context.createConvolver();
  convolver.buffer = createReverbImpulse(context, seed);
  return convolver;
}

/**
 * The delay node with feedback and a low-pass filter in the feedback
 * loop: the loop closes delay -> filter -> feedback gain -> delay, so
 * repeats get darker each pass. Sources connect to the returned node;
 * the delayed output comes from the same node.
 *
 * @param {BaseAudioContext} context The AudioContext.
 * @returns {DelayNode}
 */
export function createDelay(context) {
  const delay = context.createDelay(DELAY_TIME_SECONDS * 2);
  delay.delayTime.value = DELAY_TIME_SECONDS;

  const feedback = context.createGain();
  feedback.gain.value = DELAY_FEEDBACK;

  const filter = context.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.value = DELAY_FILTER_HZ;

  delay.connect(filter);
  filter.connect(feedback);
  feedback.connect(delay);
  return delay;
}

/**
 * The simulated sidechain: on every kick the bass and pad bus gains are
 * pulled to DUCK_DEPTH and ramped back to unity over the uKick decay
 * time. Pure Web Audio automation - no analysis of the kick signal.
 *
 * @param {GainNode} bassBus The sub/kick bus gain.
 * @param {GainNode} padBus The pad bus gain.
 * @returns {{ duck: (time: number) => void }} duck schedules one
 *   kick's worth of ducking at the given audio time.
 */
export function createSidechain(bassBus, padBus) {
  return {
    duck(time) {
      for (const bus of [bassBus, padBus]) {
        bus.gain.cancelScheduledValues(time);
        bus.gain.setValueAtTime(DUCK_DEPTH, time);
        bus.gain.linearRampToValueAtTime(1, time + U_KICK_DECAY_SECONDS);
      }
    },
  };
}

/**
 * The shared noise buffer, generated once from the seeded PRNG (the
 * contract bans Math.random; the deterministic buffer keeps the whole
 * run bit-identical).
 *
 * @param {BaseAudioContext} context Supplies sampleRate and createBuffer.
 * @param {() => number} rng Seeded PRNG (core mulberry32).
 * @param {number} seconds Buffer length in seconds.
 * @returns {AudioBuffer} Mono noise in -1..1.
 */
export function createNoiseBuffer(context, rng, seconds) {
  const sampleRate = context.sampleRate;
  const length = Math.floor(sampleRate * seconds);
  const buffer = context.createBuffer(1, length, sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i++) data[i] = rng() * 2 - 1;
  return buffer;
}

/**
 * The hi-hat: a short noise slice through a high-pass filter with a
 * fast decay.
 *
 * @param {BaseAudioContext} context The AudioContext.
 * @param {number} when Hit time on the audio clock (seconds).
 * @param {AudioBuffer} noiseBuffer The shared seeded noise buffer.
 * @param {AudioNode} destination The percussion bus.
 */
export function createHat(context, when, noiseBuffer, destination) {
  const source = context.createBufferSource();
  source.buffer = noiseBuffer;
  const filter = context.createBiquadFilter();
  filter.type = 'highpass';
  filter.frequency.value = HAT_FILTER_HZ;
  const gain = context.createGain();
  gain.gain.setValueAtTime(0.001, when);
  gain.gain.linearRampToValueAtTime(HAT_LEVEL, when + 0.001);
  gain.gain.exponentialRampToValueAtTime(0.001, when + 0.001 + HAT_DECAY);

  source.connect(filter);
  filter.connect(gain);
  gain.connect(destination);

  source.start(when, 0, HAT_DURATION);
  source.stop(when + HAT_DURATION + 0.01);
}

/**
 * The Euclidean noise percussion: a noise slice through a band-pass
 * filter, a different offset than the hats so the two never alias.
 *
 * @param {BaseAudioContext} context The AudioContext.
 * @param {number} when Hit time on the audio clock (seconds).
 * @param {AudioBuffer} noiseBuffer The shared seeded noise buffer.
 * @param {AudioNode} destination The percussion bus.
 */
export function createPercussion(context, when, noiseBuffer, destination) {
  const source = context.createBufferSource();
  source.buffer = noiseBuffer;
  const filter = context.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.value = PERC_FILTER_HZ;
  filter.Q.value = 2;
  const gain = context.createGain();
  gain.gain.setValueAtTime(0.001, when);
  gain.gain.linearRampToValueAtTime(PERC_LEVEL, when + 0.001);
  gain.gain.exponentialRampToValueAtTime(0.001, when + 0.001 + PERC_DECAY);

  source.connect(filter);
  filter.connect(gain);
  gain.connect(destination);

  source.start(when, 0.7, PERC_DURATION);
  source.stop(when + 0.7 + PERC_DURATION + 0.01);
}

/**
 * The filtered-noise riser into each drop: one bar of noise whose
 * band-pass center sweeps 300 -> 9000 Hz while the gain ramps up.
 *
 * @param {BaseAudioContext} context The AudioContext.
 * @param {number} when Riser start on the audio clock (seconds).
 * @param {AudioBuffer} noiseBuffer The shared seeded noise buffer.
 * @param {number} duration Riser length in seconds (one bar).
 * @param {AudioNode} destination The riser bus.
 */
export function createRiser(context, when, noiseBuffer, duration, destination) {
  const source = context.createBufferSource();
  source.buffer = noiseBuffer;
  const filter = context.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.setValueAtTime(RISER_START_HZ, when);
  filter.frequency.exponentialRampToValueAtTime(RISER_END_HZ, when + duration);
  const gain = context.createGain();
  gain.gain.setValueAtTime(0.001, when);
  gain.gain.exponentialRampToValueAtTime(RISER_LEVEL, when + duration);

  source.connect(filter);
  filter.connect(gain);
  gain.connect(destination);

  source.start(when, 0, duration);
  source.stop(when + duration + 0.01);
}
