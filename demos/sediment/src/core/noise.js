// Deterministic value noise. The lattice is hashed from integer
// coordinates, so the same seed always produces the same field.

function hashLattice(ix, iy, iz, seed) {
  let h = (ix * 374761393 + iy * 668265263 + iz * 2147483647 + seed * 974634771) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function fade(t) {
  return t * t * (3 - 2 * t);
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function trilinear(c000, c100, c010, c110, c001, c101, c011, c111, x, y, z) {
  return lerp(
    lerp(lerp(c000, c100, x), lerp(c010, c110, x), y),
    lerp(lerp(c001, c101, x), lerp(c011, c111, x), y),
    z,
  );
}

export function makeNoise(seed) {
  function noise3(x, y, z) {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const iz = Math.floor(z);
    const fx = fade(x - ix);
    const fy = fade(y - iy);
    const fz = fade(z - iz);
    return trilinear(
      hashLattice(ix, iy, iz, seed), hashLattice(ix + 1, iy, iz, seed),
      hashLattice(ix, iy + 1, iz, seed), hashLattice(ix + 1, iy + 1, iz, seed),
      hashLattice(ix, iy, iz + 1, seed), hashLattice(ix + 1, iy, iz + 1, seed),
      hashLattice(ix, iy + 1, iz + 1, seed), hashLattice(ix + 1, iy + 1, iz + 1, seed),
      fx, fy, fz,
    );
  }
  function fbm3(x, y, z, octaves, lacunarity, gain) {
    let sum = 0;
    let amplitude = 1;
    let frequency = 1;
    let normalizer = 0;
    for (let i = 0; i < octaves; i += 1) {
      sum += amplitude * noise3(x * frequency, y * frequency, z * frequency);
      normalizer += amplitude;
      amplitude *= gain;
      frequency *= lacunarity;
    }
    return sum / normalizer;
  }
  return { noise3, fbm3 };
}
