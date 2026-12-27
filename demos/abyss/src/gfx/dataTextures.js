// The single adapter turning pure generator output into THREE.DataTexture,
// with the contract's texture robustness rules centralized in one place.

import * as THREE from 'three';

/**
 * Creates the data-texture adapter bound to a renderer and the registry.
 * @param {object} deps {renderer: THREE.WebGLRenderer, registry: object}.
 * @returns {{create2D: (image: object, options?: object) => THREE.DataTexture,
 *   create3D: (image: object) => THREE.Data3DTexture,
 *   createLut: (image: object) => THREE.DataTexture}} Adapter API; every
 *   texture comes back registered for dispose.
 */
export function createDataTextures({ renderer, registry }) {
  const maxAnisotropy = renderer.capabilities.getMaxAnisotropy();

  // Expands 1- or 3-channel byte data to RGBA: three's roughness/bump maps
  // read .g/.x, and RGB row alignment is fragile in WebGL2.
  function toRgba(image) {
    const { width, height, channels, data } = image;
    if (channels === 4) return data;
    const rgba = new Uint8ClampedArray(width * height * 4);
    for (let i = 0; i < width * height; i += 1) {
      const o = i * 4;
      if (channels === 1) {
        rgba[o] = rgba[o + 1] = rgba[o + 2] = data[i];
        rgba[o + 3] = 255;
      } else {
        rgba[o] = data[i * 3];
        rgba[o + 1] = data[i * 3 + 1];
        rgba[o + 2] = data[i * 3 + 2];
        rgba[o + 3] = 255;
      }
    }
    return rgba;
  }

  /**
   * 2D byte image -> DataTexture. options.srgb marks albedo color (the only
   * sRGB case per contract); options.clampEdges/mipmaps:false suit LUTs.
   * @param {object} image {width, height, channels, data} from a generator.
   * @param {object} [options] {srgb, clampEdges, mipmaps}.
   * @returns {THREE.DataTexture} Registered texture.
   */
  function create2D(image, options = {}) {
    const texture = new THREE.DataTexture(toRgba(image), image.width, image.height,
      THREE.RGBAFormat, THREE.UnsignedByteType);
    texture.colorSpace = options.srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    const wrapping = options.clampEdges ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
    texture.wrapS = wrapping;
    texture.wrapT = wrapping;
    texture.magFilter = THREE.LinearFilter;
    const mipmaps = options.mipmaps !== false;
    texture.minFilter = mipmaps ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter;
    texture.generateMipmaps = mipmaps;
    texture.anisotropy = maxAnisotropy; // contract: renderer max anisotropy
    texture.needsUpdate = true;
    return registry.register(texture);
  }

  /**
   * 3D voxel image (Float32Array) -> Data3DTexture for the volumetrics.
   * @param {object} image {width, height, depth, data} from generateNoise3D.
   * @returns {THREE.Data3DTexture} Registered texture.
   */
  function create3D(image) {
    const texture = new THREE.Data3DTexture(image.data, image.width, image.height, image.depth);
    texture.format = THREE.RedFormat;
    texture.type = THREE.FloatType;
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.RepeatWrapping;
    texture.wrapR = THREE.RepeatWrapping;
    texture.magFilter = THREE.LinearFilter;
    texture.minFilter = THREE.LinearFilter;
    texture.generateMipmaps = false; // 32^3 is sampled directly, not pyramid-filtered
    texture.needsUpdate = true;
    // Anisotropy does not apply to 3D sampling; volumetrics trilerp the field.
    return registry.register(texture);
  }

  /**
   * 1D LUT image -> DataTexture: clamped edges, no mipmaps (sampled along
   * one axis), sRGB (the LUT carries display color, like albedo).
   * @param {object} image {width, height: 1, channels: 4, data}.
   * @returns {THREE.DataTexture} Registered texture.
   */
  function createLut(image) {
    return create2D(image, { srgb: true, clampEdges: true, mipmaps: false });
  }

  return { create2D, create3D, createLut };
}