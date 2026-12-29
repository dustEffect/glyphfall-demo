// Texture building and resource-count helpers for the loading phase.
import * as THREE from "three";
import { COUNTS } from "../config.js";
import { buildSandTextures, buildBasaltTextures, buildTranslucencyLut, buildVolumeNoise } from "../gfx/textures.js";

// Build the 512x512 sand and basalt PBR sets + translucency LUT + volume noise.
// Yields between heavy steps so the loading bar stays alive.
// @param {() => void} onProgress called after each texture set
// @returns {Promise<{ sand: object, basalt: object, lut: THREE.DataTexture, volume: THREE.Data3DTexture }>}
export async function buildTextures(onProgress = () => {}) {
  const sand = buildSandTextures(512, 99);
  onProgress(0.4);
  await new Promise((r) => setTimeout(r, 0));
  const basalt = buildBasaltTextures(512, 7);
  const lut = buildTranslucencyLut(256);
  const volume = buildVolumeNoise(32, 17);
  onProgress(0.7);
  await new Promise((r) => setTimeout(r, 0));
  return { sand, basalt, lut, volume };
}

// Count textures and geometries in the resource registry.
// @param {Set} items the registry items
// @returns {{ textures: number, geometries: number }}
export function countResources(items) {
  let textures = 0;
  let geometries = 0;
  for (const { item } of items) {
    if (item instanceof THREE.Texture) textures++;
    if (item instanceof THREE.BufferGeometry) geometries++;
  }
  return { textures, geometries };
}

// Total instances: fish + kelp + rocks + tentacles.
export function totalInstances() {
  return COUNTS.fish + COUNTS.kelp + 28 + COUNTS.medusae * COUNTS.tentaclesPerMedusa;
}

// Total particles: 80k descent snow + 150k fissure snow + 500k smoke.
export function totalParticles() {
  return 80000 + 150000 + COUNTS.smokeParticles;
}
