// Seeded periodic image generators and yieldable PBR texture upload preparation.
import { createSignalGlyphGridData } from '../core/glyph-grid.js';
import { createGlyphSdfData, GLYPH_PATHS } from './glyphs.js';

const MAPS = ['albedo', 'normal', 'roughness', 'ao'];

function phase(seed) {
  return ((seed >>> 0) % 65521) / 65521 * Math.PI * 2;
}

function sampleMap(kind, map, u, v, angle) {
  const fiber = Math.sin(v * Math.PI * 2 * 37 + Math.sin(u * Math.PI * 6 + angle)) * 0.035;
  const grain = Math.sin((u * 73 + v * 151) * Math.PI * 2 + angle) * 0.018
    + Math.sin((u * 211 - v * 89) * Math.PI * 2 - angle) * 0.009;
  const crease = Math.pow(Math.max(0, Math.sin((u * 3 + v * 2) * Math.PI * 2 + angle)), 18) * 0.12;
  const base = kind === 'paper' ? [233, 228, 216] : kind === 'signal' ? [255, 59, 31] : [24, 23, 24];
  if (map === 'normal') return [128 + fiber * 360, 128 + grain * 320, 250 - crease * 180];
  if (map === 'roughness') {
    const level = (kind === 'paper' ? 205 : kind === 'signal' ? 132 : 174) + grain * 250 + crease * 55;
    return [level, level, level];
  }
  if (map === 'ao') {
    const level = 244 - Math.abs(fiber) * 170 - crease * 95;
    return [level, level, level];
  }
  const variation = 1 + fiber + grain - crease;
  return base.map((value) => value * variation);
}

/**
 * Generate a deterministic periodic RGBA map.
 * @param {'paper'|'ink'|'signal'} kind Material family.
 * @param {'albedo'|'normal'|'roughness'|'ao'|'emissive'} map Map channel.
 * @param {number} side Square pixel dimension.
 * @param {number} seed Stable seed for phase variation.
 * @returns {Uint8Array} RGBA pixel data.
 */
export function generatePbrMapData(kind, map, side = 1024, seed = 1) {
  if (!['paper', 'ink', 'signal'].includes(kind) || ![...MAPS, 'emissive'].includes(map)) {
    throw new RangeError('Unknown PBR material or map channel.');
  }
  if (!Number.isInteger(side) || side < 1) throw new RangeError('PBR map side must be positive.');
  if (kind === 'signal' && map === 'emissive') {
    const glyphs = Object.keys(GLYPH_PATHS).map((glyph) => createGlyphSdfData(glyph, 16));
    return createSignalGlyphGridData(side, seed, glyphs, 16);
  }
  const data = new Uint8Array(side * side * 4);
  const angle = phase(seed + kind.length * 101 + map.length * 17);
  for (let y = 0; y < side; y += 1) for (let x = 0; x < side; x += 1) {
    const values = sampleMap(kind, map, (x + 0.5) / side, (y + 0.5) / side, angle);
    const offset = (y * side + x) * 4;
    data[offset] = Math.max(0, Math.min(255, Math.round(values[0])));
    data[offset + 1] = Math.max(0, Math.min(255, Math.round(values[1])));
    data[offset + 2] = Math.max(0, Math.min(255, Math.round(values[2])));
    data[offset + 3] = 255;
  }
  return data;
}

/**
 * Create tileable paper, ink, and signal PBR sets with real generation progress.
 * @returns {Promise<object>} Material names mapped to their generated texture maps.
 */
export async function createPbrTextureSets(THREE, renderer, {
  side = 1024, seed = 1, onProgress = () => {},
  yieldFrame = () => new Promise(requestAnimationFrame),
} = {}) {
  const sets = {};
  const jobs = [['paper', ...MAPS], ['ink', ...MAPS], ['signal', ...MAPS, 'emissive']];
  const total = jobs.reduce((sum, [, ...maps]) => sum + maps.length, 0);
  let completed = 0;
  const textureCount = Math.max(1, total);
  for (const [kind, ...maps] of jobs) {
    sets[kind] = {};
    for (const map of maps) {
      const data = generatePbrMapData(kind, map, side, seed);
      const texture = new THREE.DataTexture(data, side, side, THREE.RGBAFormat, THREE.UnsignedByteType);
      texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
      texture.magFilter = THREE.LinearFilter;
      texture.minFilter = THREE.LinearMipmapLinearFilter;
      texture.generateMipmaps = true;
      texture.anisotropy = renderer.capabilities.getMaxAnisotropy();
      texture.colorSpace = map === 'albedo' ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      texture.needsUpdate = true;
      sets[kind][map] = texture;
      completed += 1;
      onProgress(completed / textureCount);
      await yieldFrame();
    }
  }
  return sets;
}
