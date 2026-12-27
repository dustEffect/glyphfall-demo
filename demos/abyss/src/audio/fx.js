// Audio fx bus: generated-IR convolution reverb, feedback-filtered delay
// and the kick-driven sidechain duck; all nodes hang off the master gain.

import { CONFIG } from '../core/config.js';
import { createRng } from '../core/prng.js';

// Feedback delay time as a fraction of a beat (a dotted eighth reads well over
// a slow 140 BPM groove) and the feedback-path lowpass cutoff in Hz.
const DELAY_BEAT_FRACTION = 0.75;
const FEEDBACK_FILTER_HZ = 2400;
const REVERB_WET = 0.5;
const DELAY_WET = 0.3;
const SIDECHAIN_RECOVER_TIME_CONSTANTS = 3; // setTargetAtTime e-folds to recover

/**
 * Generates a stereo impulse response: white noise multiplied by an
 * exponential decay, one independent seeded noise stream per channel so the
 * two channels are uncorrelated (contract: "estereo descorrelacionado").
 * @param {AudioContext} ctx The audio context.
 * @param {number} seconds Impulse length in seconds.
 * @param {number} seed Base PRNG seed.
 * @returns {AudioBuffer} The impulse response.
 */
function generateImpulseResponse(ctx, seconds, seed) {
  const sampleRate = ctx.sampleRate;
  const length = Math.max(1, Math.floor(sampleRate * seconds));
  const buffer = ctx.createBuffer(2, length, sampleRate);
  for (let channel = 0; channel < 2; channel += 1) {
    const rng = createRng((seed + channel * 0x9e3779b1) >>> 0);
    const data = buffer.getChannelData(channel);
    for (let i = 0; i < length; i += 1) {
      const decay = Math.exp(-6 * (i / length)); // exponential tail to ~0
      data[i] = (rng() * 2 - 1) * decay;
    }
  }
  return buffer;
}

/**
 * Creates the fx bus attached to the master gain.
 * @param {AudioContext} ctx The audio context.
 * @param {GainNode} master The master gain (fx returns into it).
 * @returns {{reverbSend: GainNode, delaySend: GainNode, bassGain: GainNode,
 *   padGain: GainNode, duck: () => void}} The fx bus.
 */
export function createFx(ctx, master) {
  // Convolution reverb: send -> convolver (generated IR) -> wet -> master.
  const convolver = ctx.createConvolver();
  convolver.buffer = generateImpulseResponse(ctx, CONFIG.audio.reverbSeconds, CONFIG.seed);
  const reverbWet = ctx.createGain();
  reverbWet.gain.value = REVERB_WET;
  convolver.connect(reverbWet);
  reverbWet.connect(master);
  const reverbSend = ctx.createGain();
  reverbSend.connect(convolver);

  // Delay with feedback and a lowpass filter inside the feedback path.
  const delay = ctx.createDelay(1.0);
  delay.delayTime.value = (60 / CONFIG.bpm) * DELAY_BEAT_FRACTION;
  const feedback = ctx.createGain();
  feedback.gain.value = 0.4;
  const feedbackFilter = ctx.createBiquadFilter();
  feedbackFilter.type = 'lowpass';
  feedbackFilter.frequency.value = FEEDBACK_FILTER_HZ;
  delay.connect(feedback);
  feedback.connect(feedbackFilter);
  feedbackFilter.connect(delay); // filter inside the feedback loop
  const delayWet = ctx.createGain();
  delayWet.gain.value = DELAY_WET;
  delay.connect(delayWet);
  delayWet.connect(master);
  const delaySend = ctx.createGain();
  delaySend.connect(delay);

  // Sidechain: dedicated gains for bass and pad, ducked on every kick.
  const bassGain = ctx.createGain();
  bassGain.connect(master);
  const padGain = ctx.createGain();
  padGain.connect(master);

  const recoverTime = CONFIG.audio.kickDecaySeconds / SIDECHAIN_RECOVER_TIME_CONSTANTS;

  /**
   * Duck the bass and pad gains at a kick's scheduled audio time: drop to the
   * sidechain floor, then recover exponentially over the kick decay (the
   * automated envelope the contract requires). Scheduling ahead on the audio
   * clock keeps the duck locked to the kick, not to wall time.
   * @param {number} time audioContext time of the kick (seconds).
   */
  function duck(time) {
    for (const gain of [bassGain, padGain]) {
      gain.gain.cancelScheduledValues(time);
      gain.gain.setValueAtTime(CONFIG.audio.sidechainDuck, time);
      gain.gain.setTargetAtTime(1, time, recoverTime);
    }
  }

  return { reverbSend, delaySend, bassGain, padGain, duck };
}