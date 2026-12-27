// Master effects bus: convolution reverb with a generated impulse, filtered feedback delay and the
// kick sidechain, done by gain automation on the bass/pad bus (C:10).

import { config } from '../core/config.js';
import { barToSeconds } from '../core/timeline.js';

/** A stereo impulse: two channels of independent noise give the wide, decorrelated tail. */
const IMPULSE_CHANNELS = 2;
/** Noise in -1..1 from an rng in 0..1: scale and offset, not tuning. */
const NOISE_SCALE = 2;
const NOISE_OFFSET = 1;
/** DelayNode needs its maximum up front; headroom over the set time, in seconds. */
const DELAY_HEADROOM_SECONDS = 1;
/** Unity gain: the bus passes the signal through unchanged. */
const UNITY_GAIN = 1;

const { beatsPerBar, masterGain } = config.music;
const secondsPerBeat = (barToSeconds(2) - barToSeconds(1)) / beatsPerBar;

/**
 * Builds a reverb impulse: noise under an exponential decay, multiplied by a linear taper so the
 * truncated end of the buffer does not click. Each channel draws its own noise (decorrelated).
 * @param {BaseAudioContext} audioContext Context that owns the buffer (gives the sample rate).
 * @param {number} seconds Impulse length in seconds.
 * @param {number} decayPower e-folds of decay over the length (larger = shorter tail).
 * @param {() => number} rng Seeded prng in [0, 1).
 * @returns {AudioBuffer} Stereo impulse response.
 */
export function createImpulseResponse(audioContext, seconds, decayPower, rng) {
  const length = Math.max(1, Math.round(seconds * audioContext.sampleRate));
  const buffer = audioContext.createBuffer(IMPULSE_CHANNELS, length, audioContext.sampleRate);
  const channels = [];
  for (let channel = 0; channel < IMPULSE_CHANNELS; channel += 1) channels.push(buffer.getChannelData(channel));
  for (let index = 0; index < length; index += 1) {
    const position = index / length;
    const envelope = Math.exp(-decayPower * position) * (1 - position);
    for (const data of channels) data[index] = (rng() * NOISE_SCALE - NOISE_OFFSET) * envelope;
  }
  return buffer;
}

/** Creates a gain node at a fixed level. */
function createGain(audioContext, level) {
  const gain = audioContext.createGain();
  gain.gain.value = level;
  return gain;
}

/** Feedback delay whose repeats get darker: the low-pass sits inside the feedback loop. */
function createFilteredDelay(audioContext) {
  const { delayBeats, delayFeedback, delayFilterHz } = config.effects;
  const delay = audioContext.createDelay(delayBeats * secondsPerBeat + DELAY_HEADROOM_SECONDS);
  delay.delayTime.value = delayBeats * secondsPerBeat;
  const filter = audioContext.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.value = delayFilterHz;
  const feedback = createGain(audioContext, delayFeedback);
  delay.connect(filter);
  filter.connect(feedback);
  feedback.connect(delay);
  return delay;
}

/**
 * Creates the effects bus. Voices connect to `input` (dry plus reverb and delay sends) or to
 * `duckedInput` (bass and pad, which the kick ducks). The caller connects `output` to the
 * destination and to the analyser.
 * @param {BaseAudioContext} audioContext
 * @param {() => number} rng Seeded prng in [0, 1), used for the reverb impulse.
 * @returns {{ input: GainNode, duckedInput: GainNode, output: GainNode,
 *   duck: (timeSeconds: number) => void }} duck takes the audio time of a kick, in seconds.
 */
export function createEffects(audioContext, rng) {
  const { reverbSeconds, reverbDecayPower, reverbSend, delaySend } = config.effects;
  const { sidechainFloor, sidechainReleaseSeconds } = config.effects;
  const input = createGain(audioContext, UNITY_GAIN);
  const duckedInput = createGain(audioContext, UNITY_GAIN);
  const sidechain = createGain(audioContext, UNITY_GAIN);
  const output = createGain(audioContext, masterGain);
  const reverb = audioContext.createConvolver();
  reverb.buffer = createImpulseResponse(audioContext, reverbSeconds, reverbDecayPower, rng);
  const reverbSendGain = createGain(audioContext, reverbSend);
  const delaySendGain = createGain(audioContext, delaySend);
  const delay = createFilteredDelay(audioContext);

  duckedInput.connect(sidechain);
  sidechain.connect(input);
  input.connect(output);
  input.connect(reverbSendGain);
  reverbSendGain.connect(reverb);
  reverb.connect(output);
  input.connect(delaySendGain);
  delaySendGain.connect(delay);
  delay.connect(output);

  return {
    input,
    duckedInput,
    output,
    duck(timeSeconds) {
      // The kick transient masks the instant drop; the linear release is the audible pump.
      const gain = sidechain.gain;
      gain.cancelScheduledValues(timeSeconds);
      gain.setValueAtTime(sidechainFloor, timeSeconds);
      gain.linearRampToValueAtTime(UNITY_GAIN, timeSeconds + sidechainReleaseSeconds);
    },
  };
}
