// AudioFeatures: the single in-place bridge object between audio and
// scenes, plus the pure adaptive auto-gain band normalizer.

import { CONFIG } from './config.js';

/**
 * Creates the shared features object. All fields are numbers, all zero.
 * @returns {{low: number, mid: number, high: number, kick: number,
 *   bar: number, beat: number, step: number}} The features object.
 */
export function createAudioFeatures() {
  return { low: 0, mid: 0, high: 0, kick: 0, bar: 0, beat: 0, step: 0 };
}

/**
 * Creates the per-band normalizer state (one per band: low/mid/high).
 * @returns {{peak: number, value: number}} State mutated in place by
 *   updateBandNormalizer; `peak` is the decaying moving maximum, `value`
 *   the last normalized output.
 */
export function createBandNormalizer() {
  return { peak: 0, value: 0 };
}

/**
 * Auto-gain step for one band: raises the moving maximum to the input,
 * decays it toward the input otherwise, and writes input/peak clamped to
 * [0, 1] into state.value. Mutates state in place; returns the output.
 * @param {{peak: number, value: number}} state Normalizer state.
 * @param {number} raw Raw band energy (any non-negative scale).
 * @returns {number} Normalized band value in [0, 1].
 */
export function updateBandNormalizer(state, raw) {
  if (raw > state.peak) {
    state.peak = raw;
  } else {
    state.peak = Math.max(state.peak * CONFIG.bandNormalizer.decayPerUpdate, raw);
  }
  state.value = state.peak > 0
    ? Math.min(1, Math.max(0, raw / state.peak))
    : 0;
  return state.value;
}

/**
 * Maps a frequency range to AnalyserNode FFT bin indices [start, end). Bin i
 * covers [i * sampleRate / fftSize, (i + 1) * sampleRate / fftSize); the range
 * is clamped to the spectrum (fftSize / 2 bins) and always returns start < end.
 * Pure math (no Web Audio), so the analyser's band split is testable.
 * @param {number} lowHz Lower band edge in Hz.
 * @param {number} highHz Upper band edge in Hz.
 * @param {number} sampleRate AudioContext sample rate in Hz.
 * @param {number} fftSize AnalyserNode fftSize.
 * @returns {[number, number]} Inclusive start bin, exclusive end bin.
 */
export function frequencyBinRange(lowHz, highHz, sampleRate, fftSize) {
  const binCount = fftSize / 2;
  const hzToBins = fftSize / sampleRate;
  let start = Math.floor(lowHz * hzToBins);
  let end = Math.ceil(highHz * hzToBins);
  start = Math.max(0, Math.min(start, binCount - 1));
  end = Math.max(start + 1, Math.min(end, binCount));
  return [start, end];
}