// Band energy from analyser bins, adaptive auto-gain into 0..1 and the kick envelope (C:11-12).
// Pure: no DOM, no Web Audio; the per-frame functions allocate nothing.

/** Largest value of AnalyserNode.getByteFrequencyData: a data format fact, not tuning. */
const BYTE_BIN_MAX = 255;

/**
 * Frequency band to analyser bin indices. Bin i sits at i * sampleRate / fftSize Hz,
 * and the analyser exposes fftSize / 2 bins. Called once at setup, so it may allocate.
 * @param {number} lowHz lower band edge in Hz.
 * @param {number} highHz upper band edge in Hz.
 * @param {number} sampleRate audio sample rate in Hz.
 * @param {number} fftSize analyser FFT size (bins = fftSize / 2).
 * @returns {{ start: number, end: number }} half-open bin range, never empty.
 */
export function bandBinRange(lowHz, highHz, sampleRate, fftSize) {
  const binCount = fftSize / 2;
  const hzPerBin = sampleRate / fftSize;
  const start = Math.min(Math.floor(lowHz / hzPerBin), binCount - 1);
  const end = Math.min(Math.max(Math.ceil(highHz / hzPerBin), start + 1), binCount);
  return { start, end };
}

/**
 * Mean energy of byte frequency bins in a half-open range.
 * @param {Uint8Array} bins output of AnalyserNode.getByteFrequencyData.
 * @param {number} start first bin, inclusive.
 * @param {number} end last bin, exclusive.
 * @returns {number} 0..1 (0 for an empty range).
 */
export function averageBins(bins, start, end) {
  if (end <= start) return 0;
  let sum = 0;
  for (let index = start; index < end; index += 1) sum += bins[index];
  return sum / ((end - start) * BYTE_BIN_MAX);
}

/**
 * Adaptive gain with a rolling max that decays over time, so quiet passages
 * still span 0..1 while loud ones never exceed 1.
 * @param {{ decayPerSecond: number, floor: number }} options
 *   decayPerSecond: factor the rolling max is multiplied by per second (0..1);
 *   floor: smallest rolling max, so silence does not amplify noise up to 1.
 * @returns {{ normalize: (raw: number, deltaSeconds: number) => number, reset: () => void }}
 */
export function createAutoGain({ decayPerSecond, floor }) {
  let rollingMax = floor;
  return {
    normalize(raw, deltaSeconds) {
      const level = raw > 0 ? raw : 0;
      const decayed = rollingMax * Math.pow(decayPerSecond, deltaSeconds);
      rollingMax = Math.max(decayed, level, floor);
      return level / rollingMax;
    },
    reset() {
      rollingMax = floor;
    },
  };
}

/**
 * Shared uKick envelope: exponential decay since the last kick.
 * @param {number} secondsSinceKick seconds since the last kick; negative or NaN means no kick yet.
 * @param {number} decaySeconds time constant in seconds (the value falls to 1/e after it).
 * @returns {number} 0..1, 1 on the kick.
 */
export function kickEnvelope(secondsSinceKick, decaySeconds) {
  if (!(secondsSinceKick >= 0)) return 0;
  return Math.exp(-secondsSinceKick / decaySeconds);
}

/**
 * How hard the bands push the post chain this frame (C:12, C:15). Bloom and chromatic aberration
 * follow the louder of the kick envelope and the low band; the glitch stays gated to kicks above
 * `kickThreshold` on drop bars, rises to 1 at the kick peak and is scaled by the high band.
 * Writes into `out`, no allocation.
 * @param {{ bloom: number, aberration: number, glitch: number }} out Each 0..1.
 * @param {{ kick: number, low: number, high: number }} features Each 0..1.
 * @param {boolean} isDrop Whether the frame is on a drop bar.
 * @param {number} kickThreshold Glitch gate on the kick envelope, below 1.
 * @returns {void}
 */
export function writePostDrive(out, features, isDrop, kickThreshold) {
  const { kick, low, high } = features;
  out.bloom = Math.max(kick, low);
  out.aberration = out.bloom;
  const gate = isDrop && kick > kickThreshold ? Math.min(1, (kick - kickThreshold) / (1 - kickThreshold)) : 0;
  out.glitch = gate * high;
}
