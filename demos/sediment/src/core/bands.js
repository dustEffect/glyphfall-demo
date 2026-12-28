// Frequency-band extraction with adaptive auto-gain. Peaks are a
// decaying moving maximum: each band is divided by its own peak, so
// the three bands stay comparable in 0..1 even when the mix changes.

export const BAND_DEFINITIONS = [
  { name: 'low', minimumHz: 20, maximumHz: 150 },
  { name: 'mid', minimumHz: 150, maximumHz: 2000 },
  { name: 'high', minimumHz: 2000, maximumHz: 12000 },
];

export function bandBinRange(fftSize, sampleRate, minimumHz, maximumHz) {
  const binHz = sampleRate / fftSize;
  return [
    Math.max(0, Math.floor(minimumHz / binHz)),
    Math.min(fftSize / 2, Math.ceil(maximumHz / binHz)),
  ];
}

export function bandRms(samples, startBin, endBin) {
  let sum = 0;
  for (let bin = startBin; bin < endBin; bin += 1) {
    const normalized = samples[bin] / 255;
    sum += normalized * normalized;
  }
  return Math.sqrt(sum / Math.max(1, endBin - startBin));
}

// Writes normalized band values into `output` (preallocated) and
// decays the moving-maximum peaks in `peaks` (mutated in place).
export function normalizeBands(rawValues, peaks, decay, output) {
  for (let i = 0; i < rawValues.length; i += 1) {
    peaks[i] = Math.max(rawValues[i], peaks[i] * decay);
    output[i] = peaks[i] > 0.001 ? Math.min(1, rawValues[i] / peaks[i]) : 0;
  }
  return output;
}
