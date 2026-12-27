/**
 * Analyser band extraction and adaptive auto-gain: keeps the three energy
 * bands (low/mid/high) in 0..1 with a moving-max gain that decays, so loud
 * transients pin the scale and quiet material regains it. The normalizer
 * and bin math are pure and run under node:test; only the AnalyserNode
 * reader needs a browser.
 */

/**
 * Create the moving-max auto-gain normalizer for one band.
 *
 * The peak tracks `max(raw, peak * decay)` per update: a loud transient
 * pins it, then it decays back toward the current level. The output
 * `raw / peak` is always in 0..1, which is what keeps every band in 0..1.
 *
 * @param {{ decay?: number, floor?: number }} [options] decay is the
 *   per-update multiplicative peak decay (0..1); floor is the guard that
 *   keeps the peak away from zero.
 * @returns {{ update: (raw: number) => number }} update maps a raw band
 *   energy (any finite number) to a normalized value in 0..1.
 */
export function createBandNormalizer({ decay = 0.99, floor = 0.001 } = {}) {
  let peak = 1; // start pinned at full scale: quiet material stays quiet at the start of the piece
  return {
    update(raw) {
      const clamped = Math.min(1, Math.max(0, raw));
      peak = Math.max(clamped, peak * decay);
      return clamped / Math.max(peak, floor);
    },
  };
}

/**
 * Average the linear magnitude of one FFT band: bins hold dB values from
 * getFloatFrequencyData, so each bin converts with 10^(db/20) before the
 * mean.
 *
 * @param {Float32Array} bins Frequency data in dB, one value per bin.
 * @param {number} from First bin index (inclusive).
 * @param {number} to Last bin index (exclusive).
 * @returns {number} Mean linear magnitude of the band (0..~1, can exceed
 *   1 for signals above the full-scale reference).
 */
export function averageBandEnergy(bins, from, to) {
  let sum = 0;
  for (let i = from; i < to; i++) sum += 10 ** (bins[i] / 20);
  return sum / (to - from);
}

/**
 * The FFT bin index range covering [lowHz, highHz) for a sample rate and
 * FFT size (each bin spans sampleRate / fftSize hertz).
 *
 * @param {number} fftSize The AnalyserNode fftSize (2048).
 * @param {number} sampleRate The context sample rate in Hz.
 * @param {readonly [number, number]} hz [lowHz, highHz) band edges.
 * @returns {number[]} [from, to) bin indices, clamped to the bin count.
 */
export function bandBinRange(fftSize, sampleRate, hz) {
  const binCount = fftSize / 2;
  const from = Math.max(0, Math.floor((hz[0] / sampleRate) * fftSize));
  const to = Math.min(binCount, Math.ceil((hz[1] / sampleRate) * fftSize));
  return [from, to];
}

/**
 * The AnalyserNode-backed reader: preallocates its bin buffer once (zero
 * per-frame allocation, contract robustness rule) and reports the raw band
 * energies the normalizers consume.
 *
 * @param {AnalyserNode} analyser The analyser (fftSize 2048, smoothing 0.8).
 * @param {number} sampleRate The context sample rate in Hz.
 * @param {readonly (readonly number[])[]} bandEdges One [lowHz, highHz)
 *   per band, in the order low, mid, high.
 * @returns {{ read: () => { low: number, mid: number, high: number } }}
 */
export function createBandReader(analyser, sampleRate, bandEdges) {
  const bins = new Float32Array(analyser.frequencyBinCount);
  const ranges = bandEdges.map((hz) =>
    bandBinRange(analyser.fftSize, sampleRate, hz),
  );

  return {
    read() {
      analyser.getFloatFrequencyData(bins);
      const values = ranges.map(([from, to]) =>
        averageBandEnergy(bins, from, to),
      );
      return { low: values[0], mid: values[1], high: values[2] };
    },
  };
}
