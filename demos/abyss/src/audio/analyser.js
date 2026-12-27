// Analyser bridge: AnalyserNode tapped off master into the three contract
// bands with adaptive auto-gain, written in-place into AudioFeatures.

import { CONFIG } from '../core/config.js';
import {
  createBandNormalizer, updateBandNormalizer, frequencyBinRange,
} from '../core/audioFeatures.js';

/**
 * Creates the analyser tapped off the master and returns its updater.
 * @param {AudioContext} ctx The audio context.
 * @param {GainNode} master The master gain (tapped, not consumed).
 * @param {object} features The shared AudioFeatures (written in place).
 * @returns {{analyser: AnalyserNode, update: () => void}} The analyser API.
 */
export function createAnalyser(ctx, master, features) {
  const analyser = ctx.createAnalyser();
  analyser.fftSize = CONFIG.audio.analyserFftSize;
  analyser.smoothingTimeConstant = CONFIG.audio.analyserSmoothing;
  master.connect(analyser); // tap: the analyser output is left unconnected

  const binCount = analyser.frequencyBinCount; // fftSize / 2
  const spectrum = new Uint8Array(binCount); // preallocated, reused every call
  const bands = CONFIG.audio.bands;
  const fftSize = analyser.fftSize;
  const ranges = {
    low: frequencyBinRange(bands.low[0], bands.low[1], ctx.sampleRate, fftSize),
    mid: frequencyBinRange(bands.mid[0], bands.mid[1], ctx.sampleRate, fftSize),
    high: frequencyBinRange(bands.high[0], bands.high[1], ctx.sampleRate, fftSize),
  };
  const normalizers = {
    low: createBandNormalizer(), mid: createBandNormalizer(), high: createBandNormalizer(),
  };

  // Mean byte energy of bins [start, end) scaled to 0..1.
  function bandEnergy(range) {
    let sum = 0;
    for (let bin = range[0]; bin < range[1]; bin += 1) sum += spectrum[bin];
    return sum / ((range[1] - range[0]) * 255);
  }

  /**
   * Reads the spectrum and writes the three normalized bands into features in
   * place. Called once per frame while audio runs; allocates nothing.
   */
  function update() {
    analyser.getByteFrequencyData(spectrum);
    features.low = updateBandNormalizer(normalizers.low, bandEnergy(ranges.low));
    features.mid = updateBandNormalizer(normalizers.mid, bandEnergy(ranges.mid));
    features.high = updateBandNormalizer(normalizers.high, bandEnergy(ranges.high));
  }

  return { analyser, update };
}