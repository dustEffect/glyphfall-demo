// Cosine-eased 1D palette LUT through the four fixed palette colors.
// Pure data generator: no randomness, no DOM, no three (contract rule 7).

import { PALETTE } from "../config.js";

/** Default LUT resolution in entries. */
export const PALETTE_LUT_SIZE = 256;

// Local copy on purpose: the assets import rule (ARCHITECTURE.md rule 3)
// forbids assets/* importing each other, so textures.js carries its own too.
function hexToRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

// Cosine ease in-out between two values; the "cosine" in cosine palette.
function cosineEase(t) {
  return (1 - Math.cos(Math.PI * t)) / 2;
}

/**
 * Stop order for the fractal orbit-trap ramp: dark ink through signal red
 * and fractal gold up to a paper highlight. Gold lives only in this LUT
 * (spec: gold is for fractals only) because the LUT colors the Mandelbulb.
 * Positions are exact thirds, so LUT entries land exactly on the stops
 * whenever (size - 1) is divisible by 3 (256 and 64 qualify).
 */
const STOPS = [
  { t: 0, color: PALETTE.ink },
  { t: 1 / 3, color: PALETTE.signal },
  { t: 2 / 3, color: PALETTE.gold },
  { t: 1, color: PALETTE.paper },
];

/**
 * Builds the 1D cosine palette LUT from the fixed palette (config.js): a
 * smooth ramp ink -> signal -> gold -> paper for orbit-trap coloring.
 * @param {number} [size] number of LUT entries (default PALETTE_LUT_SIZE)
 * @returns {Uint8Array} RGB entries, row-major, length size * 3, values 0..255
 */
export function buildCosinePaletteLut(size = PALETTE_LUT_SIZE) {
  const lut = new Uint8Array(size * 3);
  const stops = STOPS.map((stop) => ({ t: stop.t, rgb: hexToRgb(stop.color) }));
  for (let i = 0; i < size; i += 1) {
    const t = size === 1 ? 0 : i / (size - 1);
    // Locate the segment containing t; the last segment absorbs t = 1.
    let k = 0;
    while (k < stops.length - 2 && t > stops[k + 1].t) k += 1;
    const span = stops[k + 1].t - stops[k].t;
    const local = span === 0 ? 0 : (t - stops[k].t) / span;
    const eased = cosineEase(local);
    for (let c = 0; c < 3; c += 1) {
      const from = stops[k].rgb[c];
      lut[i * 3 + c] = Math.round(from + (stops[k + 1].rgb[c] - from) * eased);
    }
  }
  return lut;
}