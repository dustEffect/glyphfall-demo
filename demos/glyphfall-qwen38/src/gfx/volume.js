/**
 * The 32^3 volumetric noise and the 1D cosine-palette LUT: pure
 * (params, rng) -> typed array data for the Data3DTexture / DataTexture
 * wraps, serving the volumetrics and the Mandelbulb orbit-trap coloring.
 */
import { mulberry32 } from '../core/prng.js';
import { NOISE_VOLUME_SIZE } from '../core/config.js';

const TAU = Math.PI * 2;

/** LUT width: 256 entries keep the orbit-trap ramp smooth. */
export const LUT_DEFAULT_WIDTH = 256;

/** Cosine palette coefficients (0..1): channel = offset + amplitude * cos. */
const LUT_PALETTE = Object.freeze({
  offset: Object.freeze([0.54, 0.39, 0.12]),
  amplitude: Object.freeze([0.32, 0.24, 0.12]),
});

/**
 * @param {number} u Normalized voxel coordinate in [0, 1).
 * @param {number} v Normalized voxel coordinate in [0, 1).
 * @param {number} w Normalized voxel coordinate in [0, 1).
 * @param {number[]} phase Three rng-drawn phases in radians.
 * @returns {number} Noise value in [0, 1]; periodic in every axis (integer
 *   frequencies), so opposite faces of the volume match.
 */
function noiseValue(u, v, w, phase) {
  return (
    0.5 +
    0.2 * Math.sin(TAU * (3 * u + 2 * v) + phase[0]) +
    0.16 * Math.cos(TAU * (4 * v - 3 * w) - phase[1]) +
    0.1 * Math.sin(TAU * (5 * w + 2 * u) + phase[2])
  );
}

/**
 * Generate the periodic 3D noise volume.
 * @param {{ side?: number }} params The edge length in voxels.
 * @param {() => number} rng Seeded PRNG; draws the three phase angles.
 * @returns {Uint8Array} Grayscale RGBA in z-major order, side^3 * 4 bytes.
 */
export function createNoiseVolumeData({ side = NOISE_VOLUME_SIZE } = {}, rng = mulberry32(0)) {
  if (!Number.isInteger(side) || side < 1) throw new RangeError('Volume side must be a positive integer.');
  const phase = [TAU * rng(), TAU * rng(), TAU * rng()];
  const data = new Uint8Array(side ** 3 * 4);
  for (let z = 0; z < side; z += 1) {
    for (let y = 0; y < side; y += 1) {
      for (let x = 0; x < side; x += 1) {
        const value = noiseValue((x + 0.5) / side, (y + 0.5) / side, (z + 0.5) / side, phase);
        const level = Math.round(Math.max(0, Math.min(1, value)) * 255);
        const offset = (z * side * side + y * side + x) * 4;
        data[offset] = level;
        data[offset + 1] = level;
        data[offset + 2] = level;
        data[offset + 3] = 255;
      }
    }
  }
  return data;
}

/**
 * Generate the 1D cosine-palette LUT for orbit-trap coloring.
 * @param {{ width?: number }} params The ramp length in entries.
 * @param {() => number} rng Seeded PRNG; draws the per-channel phases.
 * @returns {Uint8Array} RGBA in 4 * width bytes.
 */
export function createCosineLutData({ width = LUT_DEFAULT_WIDTH } = {}, rng = mulberry32(0)) {
  if (!Number.isInteger(width) || width < 2) throw new RangeError('LUT width must be an integer of 2 or more.');
  const phase = [TAU * rng(), TAU * rng(), TAU * rng()];
  const data = new Uint8Array(width * 4);
  for (let x = 0; x < width; x += 1) {
    const t = x / width;
    for (let channel = 0; channel < 3; channel += 1) {
      const value = LUT_PALETTE.offset[channel] + LUT_PALETTE.amplitude[channel] * Math.cos(TAU * t + phase[channel]);
      data[x * 4 + channel] = Math.round(Math.max(0, Math.min(1, value)) * 255);
    }
    data[x * 4 + 3] = 255;
  }
  return data;
}

/**
 * Wrap the pure noise volume in a repeatable Data3DTexture (the volume is
 * periodic, so it wraps on every axis).
 * @param {object} THREE The injected three.js namespace (Data3DTexture).
 * @param {Uint8Array} volumeData The pure volume result.
 * @returns {object} The THREE.Data3DTexture holding the noise.
 */
export function createNoiseVolumeTexture(THREE, volumeData) {
  const side = Math.round(Math.cbrt(volumeData.length / 4));
  const texture = new THREE.Data3DTexture(volumeData, side, side, side, THREE.RGBAFormat, THREE.UnsignedByteType);
  texture.minFilter = texture.magFilter = THREE.LinearFilter;
  texture.wrapS = texture.wrapT = texture.wrapR = THREE.RepeatWrapping;
  texture.unpackAlignment = 1;
  texture.needsUpdate = true;
  return texture;
}

/**
 * Wrap the pure cosine LUT in a clamp-sampled 1D DataTexture.
 * @param {object} THREE The injected three.js namespace (DataTexture).
 * @param {Uint8Array} lutData The pure LUT result.
 * @returns {object} The THREE.DataTexture holding the palette.
 */
export function createCosineLutTexture(THREE, lutData) {
  const width = lutData.length / 4;
  const texture = new THREE.DataTexture(lutData, width, 1, THREE.RGBAFormat, THREE.UnsignedByteType);
  texture.minFilter = texture.magFilter = THREE.LinearFilter;
  texture.wrapS = texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.needsUpdate = true;
  return texture;
}
