// Asset-facing 32^3 noise volume data for Data3DTexture wrapping.
// Pure (params, rng) -> typed arrays (contract rule 7); periodic on every axis.
// ARCHITECTURE.md keeps ownership disjoint: core/fields.js owns the pure
// noise generator; this module owns the asset-facing volume data and
// delegates the generation to it.

import { createNoiseVolume } from "../core/fields.js";

/** Contract noise volume edge in voxels (spec: 32^3). */
export const NOISE_VOLUME_SIZE = 32;

/**
 * Generates the noise volume data for the volumetric acts (spec: 32^3).
 * Row-major (z, y, x); values in [0, 1]; periodic across every axis.
 * @param {{size?: number, octaves?: number, baseFrequency?: number}} [params] voxels per edge (default NOISE_VOLUME_SIZE), octave count, lattice cells per edge at octave 0
 * @param {() => number} rng seeded generator (mulberry32); equal seeds yield equal volumes
 * @returns {Float32Array} volume data, length size * size * size
 */
export function generateNoiseVolume(params = {}, rng) {
  return createNoiseVolume(params, rng);
}