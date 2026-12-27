// Audio analysis adapter and pure adaptive frequency-band normalization.

const FREQUENCY_BANDS = Object.freeze([
  Object.freeze(["low", 20, 150]),
  Object.freeze(["mid", 150, 2000]),
  Object.freeze(["high", 2000, 12000]),
]);

/**
 * Map analyser bytes to adaptive low, mid and high values in 0..1.
 * @param {Uint8Array} spectrum Frequency magnitudes from an AnalyserNode.
 * @param {object} options Sample rate, FFT size, peak state and elapsed seconds.
 * @param {{low: number, mid: number, high: number}} output Reused feature object.
 * @returns {{low: number, mid: number, high: number}} The updated output object.
 */
export function mapFrequencyBands(
  spectrum,
  { sampleRate, fftSize, peaks, deltaSeconds = 1 / 60, decayRate = 1.5 },
  output = { low: 0, mid: 0, high: 0 },
) {
  const binHz = sampleRate / fftSize;
  const decay = Math.exp(-Math.max(0, deltaSeconds) * decayRate);
  for (let index = 0; index < FREQUENCY_BANDS.length; index += 1) {
    const band = FREQUENCY_BANDS[index];
    const name = band[0], lowHz = band[1], highHz = band[2];
    const first = Math.max(0, Math.ceil(lowHz / binHz));
    const end = Math.min(spectrum.length, Math.ceil(highHz / binHz));
    let sum = 0;
    for (let bin = first; bin < end; bin += 1) sum += spectrum[bin];
    const raw = end > first ? sum / (end - first) / 255 : 0;
    peaks[name] = Math.max(raw, (peaks[name] || 0) * decay);
    output[name] = peaks[name] > 0 ? Math.min(1, raw / peaks[name]) : 0;
  }
  return output;
}

/**
 * Create the contract's 2048-bin analyser and reusable buffers.
 * @param {BaseAudioContext} context Browser audio context.
 * @returns {object} Analyser, spectrum bytes, adaptive peaks and band features.
 */
export function createBandAnalyzer(context) {
  const analyser = context.createAnalyser();
  analyser.fftSize = 2048;
  analyser.smoothingTimeConstant = 0.8;
  return {
    analyser,
    spectrum: new Uint8Array(analyser.frequencyBinCount),
    peaks: { low: 0, mid: 0, high: 0 },
    features: { low: 0, mid: 0, high: 0 },
  };
}
