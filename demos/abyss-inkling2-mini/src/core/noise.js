// Tileable value noise + fBM. Pure; deterministic for a given seed.
// @param {number} seed seeded per-texture
// Returns a function { noise2(x, y), noise3(x, y, z), fbm2(x, y, octaves, lac, gain) } in [0, 1].
export function makeNoise(seed) {
  // integer hash for a grid corner
  function hash2(ix, iy) {
    let h = (ix * 374761393 + iy * 668265263 + seed * 1442695041) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
  }
  function hash3(ix, iy, iz) {
    let h = (ix * 374761393 + iy * 668265263 + iz * 2147483647 + seed * 1442695041) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
  }
  function smooth(t) { return t * t * (3 - 2 * t); }
  function noise2(x, y) {
    const ix = Math.floor(x), iy = Math.floor(y);
    const fx = x - ix, fy = y - iy;
    const a = hash2(ix, iy), b = hash2(ix + 1, iy), c = hash2(ix, iy + 1), d = hash2(ix + 1, iy + 1);
    const ux = smooth(fx), uy = smooth(fy);
    return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
  }
  function noise3(x, y, z) {
    const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
    const fx = x - ix, fy = y - iy, fz = z - iz;
    const c000 = hash3(ix, iy, iz), c100 = hash3(ix + 1, iy, iz), c010 = hash3(ix, iy + 1, iz), c110 = hash3(ix + 1, iy + 1, iz);
    const c001 = hash3(ix, iy, iz + 1), c101 = hash3(ix + 1, iy, iz + 1), c011 = hash3(ix, iy + 1, iz + 1), c111 = hash3(ix + 1, iy + 1, iz + 1);
    const ux = smooth(fx), uy = smooth(fy), uz = smooth(fz);
    const x00 = c000 + (c100 - c000) * ux, x10 = c010 + (c110 - c010) * ux;
    const x01 = c001 + (c101 - c001) * ux, x11 = c011 + (c111 - c011) * ux;
    const y0 = x00 + (x10 - x00) * uy, y1 = x01 + (x11 - x01) * uy;
    return y0 + (y1 - y0) * uz;
  }
  function fbm2(x, y, octaves = 4, lacunarity = 2, gain = 0.5) {
    let sum = 0;
    let amp = 0.5;
    let freq = 1;
    let total = 0;
    for (let i = 0; i < octaves; i++) {
      sum += amp * noise2(x * freq, y * freq);
      total += amp;
      freq *= lacunarity; amp *= gain;
    }
    return total > 0 ? sum / total : 0;
  }
  return { noise2, noise3, fbm2 };
}
