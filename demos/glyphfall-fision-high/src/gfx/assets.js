// Startup assets (S:15-18): wraps the pure generators of core in GPU textures, reports real
// progress and yields to the event loop between maps (C:22). Every texture goes through the registry.
import {
  ClampToEdgeWrapping, Data3DTexture, DataTexture, LinearFilter, LinearMipmapLinearFilter,
  RedFormat, RepeatWrapping, RGBAFormat, SRGBColorSpace, UnsignedByteType,
} from 'three';
import { config } from '../core/config.js';
import { buildSdfAtlas } from '../core/sdf.js';
import {
  generateIronMaps, generateNoiseVolume, generatePaletteLut, generatePaperMaps, generateSignalMaps,
} from '../core/textureGen.js';

/** The PBR sets, in build order, with the maps each generator returns. */
const PBR_SETS = Object.freeze([
  { name: 'paper', generate: generatePaperMaps, maps: ['albedo', 'normal', 'roughness', 'ao'] },
  { name: 'iron', generate: generateIronMaps, maps: ['albedo', 'normal', 'roughness', 'ao'] },
  { name: 'signal', generate: generateSignalMaps, maps: ['albedo', 'normal', 'roughness', 'ao', 'emissive'] },
]);
/** Byte rows of the single-channel textures are tightly packed, not 4-byte aligned. */
const TIGHT_UNPACK_ALIGNMENT = 1;

/**
 * A tileable, mipmapped, anisotropic PBR map (C:28). Only albedo is sRGB; normal, roughness,
 * ao and emissive stay linear (textureGen writes emissive in linear light).
 * @returns {DataTexture}
 */
function createPbrTexture(data, size, isAlbedo, anisotropy) {
  const texture = new DataTexture(data, size, size, RGBAFormat, UnsignedByteType);
  texture.wrapS = RepeatWrapping;
  texture.wrapT = RepeatWrapping;
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = anisotropy;
  if (isAlbedo) texture.colorSpace = SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

/**
 * Copies the atlas with its rows reversed. core/sdf.js stores the top row first, while
 * DataTexture uploads the first row at v = 0; flipped, v = 1 is the top of every glyph.
 * @returns {Uint8Array}
 */
function flipRows(data, width, height) {
  const flipped = new Uint8Array(data.length);
  for (let row = 0; row < height; row += 1) {
    flipped.set(data.subarray(row * width, (row + 1) * width), (height - 1 - row) * width);
  }
  return flipped;
}

/**
 * Single-channel SDF atlas texture: linear filtering for crisp edges, clamped, no mipmaps
 * (they would blend neighbouring glyph tiles).
 * @returns {DataTexture}
 */
function createSdfAtlasTexture(atlas) {
  const texture = new DataTexture(flipRows(atlas.data, atlas.width, atlas.height), atlas.width, atlas.height, RedFormat, UnsignedByteType);
  texture.wrapS = ClampToEdgeWrapping;
  texture.wrapT = ClampToEdgeWrapping;
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearFilter;
  texture.unpackAlignment = TIGHT_UNPACK_ALIGNMENT;
  texture.needsUpdate = true;
  return texture;
}

/**
 * Tiling 3D noise texture for the volumetrics and the noise dissolve (S:18).
 * @returns {Data3DTexture}
 */
function createNoiseVolumeTexture(data, size) {
  const texture = new Data3DTexture(data, size, size, size);
  texture.format = RedFormat;
  texture.type = UnsignedByteType;
  texture.wrapS = RepeatWrapping;
  texture.wrapT = RepeatWrapping;
  texture.wrapR = RepeatWrapping;
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearFilter;
  texture.unpackAlignment = TIGHT_UNPACK_ALIGNMENT;
  texture.needsUpdate = true;
  return texture;
}

/**
 * 1D palette LUT as a size x 1 texture, clamped so t = 0 and t = 1 do not wrap into each other.
 * @returns {DataTexture}
 */
function createPaletteLutTexture(data, size) {
  const texture = new DataTexture(data, size, 1, RGBAFormat, UnsignedByteType);
  texture.wrapS = ClampToEdgeWrapping;
  texture.wrapT = ClampToEdgeWrapping;
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

/**
 * The ordered build tasks for the PBR sets: one task generates a set on the CPU, then one
 * task per map creates its texture and uploads it, so the loop yields between maps.
 * @returns {Array<{ label: string, run: () => void }>}
 */
function pbrTasks(assets, context, anisotropy) {
  const size = config.textures.pbrSize;
  return PBR_SETS.flatMap((set) => {
    let maps = null;
    const generateTask = { label: `${set.name} maps`, run: () => { maps = set.generate({ size }, context.rng); } };
    const uploadTasks = set.maps.map((mapName) => ({
      label: `${set.name} ${mapName}`,
      run: () => {
        const texture = context.registry.track(createPbrTexture(maps[mapName], size, mapName === 'albedo', anisotropy));
        context.renderer.initTexture(texture);
        assets.pbr[set.name] = { ...assets.pbr[set.name], [mapName]: texture };
      },
    }));
    return [generateTask, ...uploadTasks];
  });
}

/**
 * The tasks for the SDF atlas, the 3D noise volume and the palette LUT.
 * @returns {Array<{ label: string, run: () => void }>}
 */
function lookupTasks(assets, context) {
  const { glyphs, textures } = config;
  const upload = (texture) => {
    context.registry.track(texture);
    context.renderer.initTexture(texture);
    return texture;
  };
  return [
    { label: 'sdf atlas', run: () => {
      const atlas = buildSdfAtlas(glyphs.characters, glyphs.sdfSize, glyphs.sdfSpreadPixels);
      assets.sdfAtlas = { texture: upload(createSdfAtlasTexture(atlas)), atlas };
    } },
    { label: 'noise volume', run: () => {
      const size = textures.noiseVolumeSize;
      assets.noiseVolume = upload(createNoiseVolumeTexture(generateNoiseVolume({ size }, context.rng), size));
    } },
    { label: 'palette lut', run: () => {
      const size = textures.paletteLutSize;
      assets.paletteLut = upload(createPaletteLutTexture(generatePaletteLut({ size }), size));
    } },
  ];
}

/**
 * @typedef {{ albedo: DataTexture, normal: DataTexture, roughness: DataTexture, ao: DataTexture, emissive?: DataTexture }} PbrSet
 * @typedef {{
 *   pbr: { paper: PbrSet, iron: PbrSet, signal: PbrSet },
 *   sdfAtlas: { texture: DataTexture, atlas: { data: Uint8Array, width: number, height: number, columns: number, glyphSize: number } },
 *   noiseVolume: Data3DTexture,
 *   paletteLut: DataTexture,
 * }} Assets
 */

/**
 * Builds every startup asset. Each task awaits nextFrame() first, so the loading screen
 * repaints between maps; progress is the share of finished tasks.
 * sdfAtlas.atlas is the CPU atlas from core/sdf.js (top row first, for CPU sampling);
 * sdfAtlas.texture holds the same bytes with rows flipped (v = 1 at the top, see glyphAtlasChunk).
 * @param {{
 *   renderer: import('three').WebGLRenderer,
 *   registry: ReturnType<import('./resources.js').createResourceRegistry>,
 *   rng: () => number,
 *   onProgress?: (fraction: number, label: string) => void,
 *   nextFrame: () => Promise<unknown>,
 * }} context rng is consumed in a fixed order, so the same seed gives the same textures.
 * @returns {Promise<Assets>}
 * @throws {Error} "Asset <label> failed: ..." when a generator or upload fails (cause attached).
 */
export async function buildAssets(context) {
  const { renderer, nextFrame, onProgress = () => {} } = context;
  const assets = { pbr: {}, sdfAtlas: null, noiseVolume: null, paletteLut: null };
  const tasks = [...pbrTasks(assets, context, renderer.capabilities.getMaxAnisotropy()), ...lookupTasks(assets, context)];
  for (let index = 0; index < tasks.length; index += 1) {
    await nextFrame();
    try {
      tasks[index].run();
    } catch (error) {
      throw new Error(`Asset ${tasks[index].label} failed: ${error.message}`, { cause: error });
    }
    onProgress((index + 1) / tasks.length, tasks[index].label);
  }
  return assets;
}
