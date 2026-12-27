// Audio FX: code-generated conv reverb, feedback delay with a filter in the
// feedback loop, kick-ducked sidechain, and analyser band auto-gain. The pure
// parts (impulse response, band split, normalizer) are node-tested; the
// AudioContext wiring is not.
import { mulberry32 } from "../core/rng.js";

// Contract audio constants (named, never bare numbers; contract rule 5).
const FFT_SIZE = 2048;
const SMOOTHING = 0.8;
// Real analyser bands in Hz: low 20-150, mid 150-2000, high 2000-12000.
const BANDS = { low: [20, 150], mid: [150, 2000], high: [2000, 12000] };
const REVERB_IR_SEED = 0x6a17e5; // fixed seed: the reverb impulse is deterministic
const REVERB_DURATION_SECONDS = 2.0;
const REVERB_DECAY_SECONDS = 0.6;
const DEFAULT_DECAY = 0.995; // per-frame auto-gain peak decay

/**
 * Maps a frequency to its analyser bin index, clamped to the valid range.
 * @param {number} hz frequency in Hz
 * @param {number} sampleRate context sample rate (Hz)
 * @param {number} fftSize analyser fftSize
 * @returns {number} bin index in [0, fftSize/2 - 1]
 */
export function binForHz(hz, sampleRate, fftSize) {
  const bin = Math.round((hz * fftSize) / sampleRate);
  const maxBin = fftSize / 2 - 1;
  return Math.min(maxBin, Math.max(0, bin));
}

function bandAverage(frequencyData, sampleRate, fftSize, lowHz, highHz) {
  const start = binForHz(lowHz, sampleRate, fftSize);
  const end = binForHz(highHz, sampleRate, fftSize); // exclusive upper bound
  let sum = 0;
  let count = 0;
  for (let bin = start; bin < end; bin += 1) {
    sum += frequencyData[bin];
    count += 1;
  }
  return count > 0 ? sum / count : 0;
}

/**
 * Splits a frequency-domain snapshot into the three real bands (average
 * magnitude per band). Works on any array-like of bin magnitudes. Writes
 * into `out` when given (preallocated callers keep the loop allocation-free);
 * without it a fresh object is returned.
 * @param {ArrayLike<number>} frequencyData bin magnitudes (e.g. getByteFrequencyData)
 * @param {number} sampleRate context sample rate (Hz)
 * @param {number} fftSize analyser fftSize
 * @param {{low: number[], mid: number[], high: number[]}} [bands=BANDS] Hz ranges
 * @param {{low: number, mid: number, high: number}} [out] result object, written in place
 * @returns {{low: number, mid: number, high: number}} average magnitude per band (the out object)
 */
export function splitBands(frequencyData, sampleRate, fftSize, bands = BANDS, out = { low: 0, mid: 0, high: 0 }) {
  out.low = bandAverage(frequencyData, sampleRate, fftSize, bands.low[0], bands.low[1]);
  out.mid = bandAverage(frequencyData, sampleRate, fftSize, bands.mid[0], bands.mid[1]);
  out.high = bandAverage(frequencyData, sampleRate, fftSize, bands.high[0], bands.high[1]);
  return out;
}

/**
 * Adaptive auto-gain: tracks a moving maximum per band that decays when the
 * signal is quiet, and normalizes each raw value against it into 0..1. A
 * state machine, deterministic for a given input sequence. Writes each
 * result into `out` when given (preallocated callers keep the loop
 * allocation-free); without it a fresh object is returned.
 * @param {{decay?: number}} [options] options
 * @param {number} [options.decay=DEFAULT_DECAY] per-push peak decay factor in (0, 1]
 * @returns {{ push: (bands: {low: number, mid: number, high: number}, out?: {low: number, mid: number, high: number}) => {low: number, mid: number, high: number} }}
 */
export function createBandNormalizer(options = {}) {
  const { decay = DEFAULT_DECAY } = options;
  const peaks = { low: 0, mid: 0, high: 0 };
  function update(channel, raw) {
    const peak = Math.max(raw, peaks[channel] * decay);
    peaks[channel] = peak;
    return peak > 0 ? Math.min(1, raw / peak) : 0;
  }
  return {
    push(bands, out = { low: 0, mid: 0, high: 0 }) {
      out.low = update("low", bands.low);
      out.mid = update("mid", bands.mid);
      out.high = update("high", bands.high);
      return out;
    },
  };
}

/**
 * Generates a conv reverb impulse in code: white noise under an exponential
 * decay, one decorrelated channel per channel (stereo = uncorrelated noise).
 * Pure and seeded; this is the "code-generated buffer" the convolver uses.
 * @param {object} options impulse options
 * @param {number} options.durationSeconds impulse length (seconds)
 * @param {number} options.decaySeconds exponential decay time constant (seconds)
 * @param {number} options.sampleRate sample rate (Hz)
 * @param {() => number} options.rng seeded noise source
 * @param {number} [options.channels=2] number of channels
 * @returns {Float32Array[]} one Float32Array of samples per channel
 */
export function generateImpulseResponse(options) {
  const { durationSeconds, decaySeconds, sampleRate, rng, channels = 2 } = options;
  const sampleCount = Math.round(durationSeconds * sampleRate);
  const result = [];
  for (let channel = 0; channel < channels; channel += 1) {
    const samples = new Float32Array(sampleCount);
    for (let i = 0; i < sampleCount; i += 1) {
      const envelope = Math.exp(-(i / sampleRate) / decaySeconds);
      samples[i] = (rng() * 2 - 1) * envelope;
    }
    result.push(samples);
  }
  return result;
}

/**
 * Builds a convolution reverb from a code-generated impulse. Returns a send
 * unit: connect a source to `input`, mix `output` against the dry signal.
 * @param {AudioContext} audioContext the run's audio context
 * @param {object} [options] reverb options
 * @param {number} [options.durationSeconds=REVERB_DURATION_SECONDS] impulse length (seconds)
 * @param {number} [options.decaySeconds=REVERB_DECAY_SECONDS] decay time constant (seconds)
 * @param {() => number} [options.rng] noise source (defaults to a fixed seed)
 * @param {number} [options.wet=0.3] output wet level
 * @returns {{ input: GainNode, output: GainNode, convolver: ConvolverNode }}
 */
export function createReverb(audioContext, options = {}) {
  const {
    durationSeconds = REVERB_DURATION_SECONDS,
    decaySeconds = REVERB_DECAY_SECONDS,
    rng = mulberry32(REVERB_IR_SEED),
    wet = 0.3,
  } = options;
  const channels = generateImpulseResponse({
    durationSeconds,
    decaySeconds,
    sampleRate: audioContext.sampleRate,
    rng,
    channels: 2,
  });
  const buffer = audioContext.createBuffer(2, channels[0].length, audioContext.sampleRate);
  for (let c = 0; c < channels.length; c += 1) {
    buffer.getChannelData(c).set(channels[c]);
  }
  const convolver = audioContext.createConvolver();
  convolver.buffer = buffer;
  const input = audioContext.createGain();
  const output = audioContext.createGain();
  output.gain.value = wet;
  input.connect(convolver);
  convolver.connect(output);
  return { input, output, convolver };
}

/**
 * Builds a feedback delay with a low-pass filter inside the feedback loop (the
 * filter tames repeated echoes). Returns a send unit like the reverb.
 * @param {AudioContext} audioContext the run's audio context
 * @param {object} [options] delay options
 * @param {number} [options.timeSeconds=0.375] echo time (seconds)
 * @param {number} [options.feedback=0.45] feedback gain in [0, 1)
 * @param {number} [options.filterHz=2500] feedback low-pass cutoff (Hz)
 * @param {number} [options.wet=0.35] output wet level
 * @returns {{ input: GainNode, output: GainNode, delay: DelayNode }}
 */
export function createDelay(audioContext, options = {}) {
  const { timeSeconds = 0.375, feedback = 0.45, filterHz = 2500, wet = 0.35 } = options;
  const input = audioContext.createGain();
  const delay = audioContext.createDelay(1.0);
  delay.delayTime.value = timeSeconds;
  const filter = audioContext.createBiquadFilter();
  filter.type = "lowpass";
  filter.frequency.value = filterHz;
  const feedbackGain = audioContext.createGain();
  feedbackGain.gain.value = feedback;
  const output = audioContext.createGain();
  output.gain.value = wet;
  input.connect(delay);
  delay.connect(output);
  delay.connect(filter);
  filter.connect(feedbackGain);
  feedbackGain.connect(delay);
  return { input, output, delay };
}

/**
 * Simulated sidechain: a gain unit the bass and pad run through, ducked by
 * automation on every kick (the gain dips then recovers). One instance is
 * shared by bass and pad so the kick ducks both together.
 * @param {AudioContext} audioContext the run's audio context
 * @param {object} [options] sidechain options
 * @param {number} [options.duckDepth=0.5] how far the gain drops on a kick (0..1)
 * @param {number} [options.attackSeconds=0.005] duck attack (seconds)
 * @param {number} [options.recoverSeconds=0.2] duck recovery (seconds)
 * @returns {{ input: GainNode, output: GainNode, duck: (timeSeconds: number) => void }}
 */
export function createSidechain(audioContext, options = {}) {
  const { duckDepth = 0.5, attackSeconds = 0.005, recoverSeconds = 0.2 } = options;
  const input = audioContext.createGain();
  const output = audioContext.createGain();
  output.gain.value = 1;
  input.connect(output);
  function duck(timeSeconds) {
    const gain = output.gain;
    gain.cancelScheduledValues(timeSeconds);
    gain.setValueAtTime(1, timeSeconds);
    gain.linearRampToValueAtTime(1 - duckDepth, timeSeconds + attackSeconds);
    gain.linearRampToValueAtTime(1, timeSeconds + attackSeconds + recoverSeconds);
  }
  return { input, output, duck };
}

/**
 * Builds the analyser band reader: an AnalyserNode (fftSize 2048, smoothing
 * 0.8) plus the auto-gain normalizer. `read()` snapshots the spectrum, splits
 * it into the three bands and returns them normalized to 0..1. The frequency
 * buffer and the band objects are preallocated so per-frame reads allocate
 * nothing.
 * @param {AudioContext} audioContext the run's audio context
 * @param {object} [options] analyser options
 * @param {number} [options.fftSize=FFT_SIZE] analyser fftSize
 * @param {number} [options.smoothing=SMOOTHING] smoothingTimeConstant
 * @param {number} [options.normalizerDecay=DEFAULT_DECAY] auto-gain peak decay
 * @returns {{ analyser: AnalyserNode, read: () => {low: number, mid: number, high: number} }}
 */
export function createAnalyserBands(audioContext, options = {}) {
  const { fftSize = FFT_SIZE, smoothing = SMOOTHING, normalizerDecay = DEFAULT_DECAY } = options;
  const analyser = audioContext.createAnalyser();
  analyser.fftSize = fftSize;
  analyser.smoothingTimeConstant = smoothing;
  const frequencyData = new Uint8Array(analyser.frequencyBinCount);
  const normalizer = createBandNormalizer({ decay: normalizerDecay });
  // Preallocated band objects: read() writes in place, so the per-frame path
  // allocates nothing (contract: zero allocations in the loop).
  const rawBands = { low: 0, mid: 0, high: 0 };
  const normalizedBands = { low: 0, mid: 0, high: 0 };
  function read() {
    analyser.getByteFrequencyData(frequencyData);
    const raw = splitBands(frequencyData, audioContext.sampleRate, fftSize, BANDS, rawBands);
    return normalizer.push(raw, normalizedBands);
  }
  return { analyser, read };
}