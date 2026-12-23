// Synth voices for the soundtrack: 2-op FM plucks, an A1 sub, a quasi-Shepard
// pad and noise percussion. Every voice is built from code-generated buffers
// (pure, seeded sample generators); the AudioContext playback wiring is not
// unit-tested. Musical material (which note, when) arrives from the director.
import { mulberry32 } from "../core/rng.js";

// Synth constants (named, never bare numbers; contract rule 5).
const FM_RATIO = 3.5; // modulator runs 3.5x the carrier (spec operator ratio 1:3.5)
const FM_INDEX_DEPTH = 4.0; // peak modulation index (radians)
const FM_INDEX_DECAY_SECONDS = 0.15; // how fast the FM bite smooths out
const FM_AMP_DECAY_SECONDS = 0.3; // pluck loudness decay
const SUB_FREQUENCY_HZ = 55; // A1 sub (A4=440 -> A1=55)
const PAD_FUNDAMENTAL_HZ = 110; // A2 pad fundamental (tonic of A harmonic minor)
const PAD_OCTAVES = 3; // quasi-Shepard stacks three octaves
const PAD_CROSSFADE_SECONDS = 4.0; // octave crossfade period
const PAD_LOOP_SECONDS = 8.0; // generated pad length, looped for continuity
const NOISE_SEED = 0x5eed15; // fixed seed: noise buffers are deterministic
const RELEASE_SECONDS = 0.005; // short release ramp so one-shots never click

/**
 * Generates white noise samples in [-1, 1) from a seeded source. Used for the
 * percussion bursts and the filtered noise riser.
 * @param {number} count number of samples
 * @param {() => number} rng seeded noise source
 * @returns {Float32Array} noise samples
 */
export function generateNoiseSamples(count, rng) {
  const samples = new Float32Array(count);
  for (let i = 0; i < count; i += 1) {
    samples[i] = rng() * 2 - 1;
  }
  return samples;
}

/**
 * Generates a 2-operator FM pluck: a carrier with a modulator at FM_RATIO x the
 * carrier, a modulation index that decays (the "bite") and a loudness decay.
 * Pure and deterministic.
 * @param {object} options FM note options
 * @param {number} options.carrierFreq carrier frequency (Hz)
 * @param {number} options.durationSeconds note length (seconds)
 * @param {number} options.sampleRate sample rate (Hz)
 * @param {number} [options.ratio=FM_RATIO] modulator-to-carrier ratio
 * @param {number} [options.indexDepth=FM_INDEX_DEPTH] peak modulation index (radians)
 * @param {number} [options.indexDecaySeconds=FM_INDEX_DECAY_SECONDS] index decay (seconds)
 * @param {number} [options.ampDecaySeconds=FM_AMP_DECAY_SECONDS] loudness decay (seconds)
 * @returns {Float32Array} FM samples
 */
export function generateFmSamples(options) {
  const {
    carrierFreq,
    durationSeconds,
    sampleRate,
    ratio = FM_RATIO,
    indexDepth = FM_INDEX_DEPTH,
    indexDecaySeconds = FM_INDEX_DECAY_SECONDS,
    ampDecaySeconds = FM_AMP_DECAY_SECONDS,
  } = options;
  const modulatorFreq = carrierFreq * ratio;
  const count = Math.round(durationSeconds * sampleRate);
  const samples = new Float32Array(count);
  for (let i = 0; i < count; i += 1) {
    const t = i / sampleRate;
    const index = indexDepth * Math.exp(-t / indexDecaySeconds);
    const amp = Math.exp(-t / ampDecaySeconds);
    const phase = 2 * Math.PI * carrierFreq * t + index * Math.sin(2 * Math.PI * modulatorFreq * t);
    samples[i] = Math.sin(phase) * amp;
  }
  return samples;
}

/**
 * Generates a sub-bass sine tone. Pure and deterministic.
 * @param {object} options sub note options
 * @param {number} options.frequency sub frequency (Hz), e.g. 55 for A1
 * @param {number} options.durationSeconds note length (seconds)
 * @param {number} options.sampleRate sample rate (Hz)
 * @returns {Float32Array} sub samples
 */
export function generateSubSamples(options) {
  const { frequency, durationSeconds, sampleRate } = options;
  const count = Math.round(durationSeconds * sampleRate);
  const samples = new Float32Array(count);
  for (let i = 0; i < count; i += 1) {
    const t = i / sampleRate;
    samples[i] = Math.sin(2 * Math.PI * frequency * t);
  }
  return samples;
}

/**
 * Generates a quasi-Shepard pad: three octaves stacked with crossfading gains
 * whose phase is offset per octave, so the dominant octave sweeps up the stack
 * (the Shepard illusion, approximated). Pure and deterministic.
 * @param {object} options pad options
 * @param {number} options.fundamental lowest octave frequency (Hz)
 * @param {number} options.durationSeconds pad length (seconds)
 * @param {number} options.sampleRate sample rate (Hz)
 * @param {number} [options.octaves=PAD_OCTAVES] number of stacked octaves
 * @param {number} [options.crossfadeSeconds=PAD_CROSSFADE_SECONDS] crossfade period (seconds)
 * @returns {Float32Array} pad samples
 */
export function generatePadSamples(options) {
  const {
    fundamental,
    durationSeconds,
    sampleRate,
    octaves = PAD_OCTAVES,
    crossfadeSeconds = PAD_CROSSFADE_SECONDS,
  } = options;
  const count = Math.round(durationSeconds * sampleRate);
  const samples = new Float32Array(count);
  for (let i = 0; i < count; i += 1) {
    const t = i / sampleRate;
    let sum = 0;
    for (let octave = 0; octave < octaves; octave += 1) {
      const freq = fundamental * Math.pow(2, octave);
      // Raised-cosine gain, phase-offset per octave: octaves crossfade in turn.
      const phase = t / crossfadeSeconds - octave / octaves;
      const gain = 0.5 * (1 - Math.cos(2 * Math.PI * phase));
      sum += Math.sin(2 * Math.PI * freq * t) * gain;
    }
    samples[i] = sum / octaves;
  }
  return samples;
}

function toBuffer(audioContext, samples) {
  const buffer = audioContext.createBuffer(1, samples.length, audioContext.sampleRate);
  buffer.getChannelData(0).set(samples);
  return buffer;
}

// Plays a one-shot buffer through a gain with a short release (no end click).
function playOneShot(audioContext, output, samples, timeSeconds, gainLevel, durationSeconds) {
  const source = audioContext.createBufferSource();
  source.buffer = toBuffer(audioContext, samples);
  const amp = audioContext.createGain();
  amp.gain.setValueAtTime(gainLevel, timeSeconds);
  amp.gain.setValueAtTime(gainLevel, timeSeconds + Math.max(0, durationSeconds - RELEASE_SECONDS));
  amp.gain.linearRampToValueAtTime(0, timeSeconds + durationSeconds);
  source.connect(amp);
  amp.connect(output);
  source.start(timeSeconds);
  source.stop(timeSeconds + durationSeconds);
  return source;
}

/**
 * Builds an FM voice (plucks and arpeggio notes). Connect `output` to the
 * destination or an effects bus. Each trigger renders an FM buffer for the note.
 * @param {AudioContext} audioContext the run's audio context
 * @param {object} [options] voice options
 * @param {GainNode} [options.output] bus this voice connects to (defaults to a new gain)
 * @param {number} [options.gain=0.5] default note level
 * @param {number} [options.noteSeconds=0.4] default note length (seconds)
 * @returns {{ trigger: (timeSeconds: number, note?: {frequency: number, durationSeconds?: number, gain?: number}) => void, output: GainNode }}
 */
export function createFmVoice(audioContext, options = {}) {
  const { output = audioContext.createGain(), gain = 0.5, noteSeconds = 0.4 } = options;
  function trigger(timeSeconds, note = {}) {
    const { frequency, durationSeconds = noteSeconds, gain: noteGain = gain } = note;
    const samples = generateFmSamples({
      carrierFreq: frequency,
      durationSeconds,
      sampleRate: audioContext.sampleRate,
    });
    playOneShot(audioContext, output, samples, timeSeconds, noteGain, durationSeconds);
  }
  return { trigger, output };
}

/**
 * Builds the sub-bass voice (default A1 = 55 Hz). Connect `output` downstream.
 * @param {AudioContext} audioContext the run's audio context
 * @param {object} [options] voice options
 * @param {GainNode} [options.output] bus this voice connects to
 * @param {number} [options.frequency=SUB_FREQUENCY_HZ] sub frequency (Hz)
 * @param {number} [options.gain=0.6] default note level
 * @param {number} [options.noteSeconds=0.5] default note length (seconds)
 * @returns {{ trigger: (timeSeconds: number, note?: {frequency?: number, durationSeconds?: number, gain?: number}) => void, output: GainNode }}
 */
export function createSubVoice(audioContext, options = {}) {
  const { output = audioContext.createGain(), frequency = SUB_FREQUENCY_HZ, gain = 0.6, noteSeconds = 0.5 } = options;
  function trigger(timeSeconds, note = {}) {
    const { frequency: noteFreq = frequency, durationSeconds = noteSeconds, gain: noteGain = gain } = note;
    const samples = generateSubSamples({
      frequency: noteFreq,
      durationSeconds,
      sampleRate: audioContext.sampleRate,
    });
    playOneShot(audioContext, output, samples, timeSeconds, noteGain, durationSeconds);
  }
  return { trigger, output };
}

/**
 * Builds the noise percussion voice (hats and Euclidean perc hits): a filtered
 * noise burst. Connect `output` downstream; the director triggers it on the
 * Euclidean pattern.
 * @param {AudioContext} audioContext the run's audio context
 * @param {object} [options] voice options
 * @param {GainNode} [options.output] bus this voice connects to
 * @param {() => number} [options.rng] noise source (defaults to a fixed seed)
 * @param {number} [options.gain=0.4] default hit level
 * @param {number} [options.hitSeconds=0.08] default burst length (seconds)
 * @returns {{ trigger: (timeSeconds: number, hit?: {durationSeconds?: number, gain?: number}) => void, output: GainNode }}
 */
export function createPercussionVoice(audioContext, options = {}) {
  const { output = audioContext.createGain(), rng = mulberry32(NOISE_SEED), gain = 0.4, hitSeconds = 0.08 } = options;
  function trigger(timeSeconds, hit = {}) {
    const { durationSeconds = hitSeconds, gain: hitGain = gain } = hit;
    const count = Math.round(durationSeconds * audioContext.sampleRate);
    const samples = generateNoiseSamples(count, rng);
    playOneShot(audioContext, output, samples, timeSeconds, hitGain, durationSeconds);
  }
  return { trigger, output };
}

/**
 * Builds the quasi-Shepard pad voice: a generated pad buffer looped for
 * continuity. Connect `output` downstream (usually through the sidechain so the
 * kick ducks it). start/stop bracket the pad's life.
 * @param {AudioContext} audioContext the run's audio context
 * @param {object} [options] voice options
 * @param {GainNode} [options.output] bus this voice connects to
 * @param {number} [options.fundamental=PAD_FUNDAMENTAL_HZ] lowest octave (Hz)
 * @param {number} [options.gain=0.25] pad level
 * @returns {{ start: (timeSeconds: number) => void, stop: (timeSeconds: number) => void, output: GainNode }}
 */
export function createPadVoice(audioContext, options = {}) {
  const { output = audioContext.createGain(), fundamental = PAD_FUNDAMENTAL_HZ, gain = 0.25 } = options;
  let source = null;
  let amp = null;
  function start(timeSeconds) {
    if (source !== null) {
      return;
    }
    const samples = generatePadSamples({
      fundamental,
      durationSeconds: PAD_LOOP_SECONDS,
      sampleRate: audioContext.sampleRate,
    });
    source = audioContext.createBufferSource();
    source.buffer = toBuffer(audioContext, samples);
    source.loop = true;
    amp = audioContext.createGain();
    amp.gain.value = gain;
    source.connect(amp);
    amp.connect(output);
    source.start(timeSeconds);
  }
  function stop(timeSeconds) {
    if (source === null) {
      return;
    }
    amp.gain.cancelScheduledValues(timeSeconds);
    amp.gain.setValueAtTime(amp.gain.value, timeSeconds);
    amp.gain.linearRampToValueAtTime(0, timeSeconds + RELEASE_SECONDS * 40);
    source.stop(timeSeconds + RELEASE_SECONDS * 40);
    source = null;
    amp = null;
  }
  return { start, stop, output };
}