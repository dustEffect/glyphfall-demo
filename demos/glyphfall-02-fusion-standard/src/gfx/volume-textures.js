// Seeded 32-cubed volumetric noise and cosine-palette LUT texture factories.

const NOISE_SIDE = 32;
const LUT_WIDTH = 256;

/** @returns {Uint8Array} Periodic structured 3D noise in z-major RGBA order. */
export function createNoiseVolumeData(seed = 1) {
  const data = new Uint8Array(NOISE_SIDE ** 3 * 4);
  const phase = ((seed >>> 0) % 65521) / 65521 * Math.PI * 2;
  for (let z = 0; z < NOISE_SIDE; z += 1) for (let y = 0; y < NOISE_SIDE; y += 1) {
    for (let x = 0; x < NOISE_SIDE; x += 1) {
      const u = x / NOISE_SIDE, v = y / NOISE_SIDE, w = z / NOISE_SIDE;
      const value = 0.5 + 0.2 * Math.sin(2 * Math.PI * (u * 3 + v * 2) + phase)
        + 0.16 * Math.cos(2 * Math.PI * (v * 4 - w * 3) - phase)
        + 0.1 * Math.sin(2 * Math.PI * (w * 5 + u * 2));
      const offset = (z * NOISE_SIDE * NOISE_SIDE + y * NOISE_SIDE + x) * 4;
      data[offset] = data[offset + 1] = data[offset + 2] = Math.max(0, Math.min(255, Math.round(value * 255)));
      data[offset + 3] = 255;
    }
  }
  return data;
}

/** @returns {Uint8Array} One-row RGBA cosine palette with reserved gold hues. */
export function createCosinePaletteLutData() {
  const data = new Uint8Array(LUT_WIDTH * 4);
  for (let x = 0; x < LUT_WIDTH; x += 1) {
    const t = x / LUT_WIDTH;
    const phase = t * Math.PI * 2;
    const color = [
      0.54 + 0.32 * Math.cos(phase + 0.05),
      0.39 + 0.24 * Math.cos(phase + 0.45),
      0.12 + 0.12 * Math.cos(phase + 0.9),
    ];
    data.set(color.map((channel) => Math.round(Math.max(0, Math.min(1, channel)) * 255)), x * 4);
    data[x * 4 + 3] = 255;
  }
  return data;
}

/** Wrap a factory buffer as a Data3DTexture and register it with the scene owner. */
export function createNoiseVolumeTexture(THREE, resources, seed = 1) {
  const texture = resources.track(new THREE.Data3DTexture(
    createNoiseVolumeData(seed), NOISE_SIDE, NOISE_SIDE, NOISE_SIDE,
  ));
  texture.format = THREE.RGBAFormat;
  texture.type = THREE.UnsignedByteType;
  texture.minFilter = texture.magFilter = THREE.LinearFilter;
  texture.wrapS = texture.wrapT = texture.wrapR = THREE.RepeatWrapping;
  texture.unpackAlignment = 1;
  texture.needsUpdate = true;
  return texture;
}

/** Wrap the cosine palette as a clamp-sampled one-dimensional DataTexture. */
export function createCosinePaletteLutTexture(THREE, resources) {
  const texture = resources.track(new THREE.DataTexture(
    createCosinePaletteLutData(), LUT_WIDTH, 1, THREE.RGBAFormat, THREE.UnsignedByteType,
  ));
  texture.minFilter = texture.magFilter = THREE.LinearFilter;
  texture.wrapS = texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.needsUpdate = true;
  return texture;
}
