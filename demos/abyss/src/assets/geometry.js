// Pure geometry generators (no three, no DOM): deterministic typed-array
// outputs that thin adapters turn into three geometries.

/** Face-accumulated (area-weighted) vertex normals; generation-time only. */
function computeNormals(positions, indices) {
  const normals = new Float32Array(positions.length);
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i] * 3;
    const b = indices[i + 1] * 3;
    const c = indices[i + 2] * 3;
    const ux = positions[b] - positions[a];
    const uy = positions[b + 1] - positions[a + 1];
    const uz = positions[b + 2] - positions[a + 2];
    const vx = positions[c] - positions[a];
    const vy = positions[c + 1] - positions[a + 1];
    const vz = positions[c + 2] - positions[a + 2];
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    normals[a] += nx; normals[a + 1] += ny; normals[a + 2] += nz;
    normals[b] += nx; normals[b + 1] += ny; normals[b + 2] += nz;
    normals[c] += nx; normals[c + 1] += ny; normals[c + 2] += nz;
  }
  for (let i = 0; i < normals.length; i += 3) {
    const len = Math.sqrt(normals[i] ** 2 + normals[i + 1] ** 2 + normals[i + 2] ** 2);
    if (len > 0) {
      normals[i] /= len; normals[i + 1] /= len; normals[i + 2] /= len;
    }
  }
  return normals;
}

/** Converts the plain-array build state into the typed-array result. */
function finalizeGeometry(state) {
  state.positions = Float32Array.from(state.positions);
  state.indices = Uint16Array.from(state.indices);
  state.normals = computeNormals(state.positions, state.indices);
  if (state.axial) state.axial = Float32Array.from(state.axial);
  if (state.along) state.along = Float32Array.from(state.along);
  return state;
}

/** Appends one vertex; returns its index (shared by the fish parts). */
function addVertex(state, x, y, z, axial) {
  state.positions.push(x, y, z);
  state.axial.push(axial);
  return state.positions.length / 3 - 1;
}

/**
 * Kelp ribbon: tapered strip (wide base -> narrow tip) with a slight
 * base-weighted curve; the per-vertex `along` (0 base .. 1 tip) drives the
 * vertex-shader sine+curl bend. params: CONFIG.assets.geometry.kelp.
 * @param {object} params Kelp block (segments, height, widths, curve...).
 * @param {() => number} rng Seeded PRNG (lean + per-row width jitter).
 * @returns {object} {positions, normals, indices, along, segments, vertexCount}.
 */
export function generateKelpRibbon(params, rng) {
  const state = { positions: [], indices: [], along: [] };
  const rows = params.segments + 1;
  const lean = (rng() - 0.5) * params.lean;
  for (let row = 0; row < rows; row += 1) {
    const t = row / params.segments;
    const jitter = 1 + params.widthJitter * (rng() - 0.5);
    const half = 0.5 * (params.baseWidth + (params.tipWidth - params.baseWidth) * t) * jitter;
    const y = t * params.height;
    const z = params.curve * Math.sin(Math.PI * t) * (1 - params.curveBias * t) + lean * t;
    state.positions.push(-half, y, z, half, y, z); // left + right column
    state.along.push(t, t);
    if (row < params.segments) {
      const base = row * 2;
      state.indices.push(base, base + 2, base + 1, base + 1, base + 2, base + 3);
    }
  }
  finalizeGeometry(state);
  return { ...state, segments: params.segments, vertexCount: rows * 2 };
}

/** Cosine-interpolated profile radius at body parameter t (0 tail .. 1 head). */
function profileRadiusAt(profile, t) {
  for (let i = 0; i < profile.length - 1; i += 1) {
    const t0 = profile[i][0];
    const t1 = profile[i + 1][0];
    if (t <= t1 || i === profile.length - 2) {
      const u = Math.min(1, Math.max(0, (t - t0) / (t1 - t0)));
      const w = (1 - Math.cos(Math.PI * u)) / 2;
      return profile[i][1] + (profile[i + 1][1] - profile[i][1]) * w;
    }
  }
  return profile[profile.length - 1][1];
}

/** Per-ring body radii: profile spline scaled to maxRadius, plus rng jitter. */
function fishRingRadii(params, rng) {
  const { rings, profile } = params;
  let profileMax = 0;
  for (let i = 0; i < profile.length; i += 1) profileMax = Math.max(profileMax, profile[i][1]);
  const radii = new Float32Array(rings);
  for (let ring = 0; ring < rings; ring += 1) {
    const t = ring / (rings - 1);
    radii[ring] = profileRadiusAt(profile, t) * (params.maxRadius / profileMax)
      * (1 + params.radiusJitter * (rng() - 0.5));
  }
  return radii;
}

/** Lofted body: rings x segments elliptical cross-sections along +x. */
function fillFishBody(params, radii, state) {
  const { rings, segments, length, sideSquash, bend } = params;
  for (let ring = 0; ring < rings; ring += 1) {
    const t = ring / (rings - 1);
    const x = t * length;
    const yCenter = bend * Math.sin(Math.PI * t); // slight arch
    for (let segment = 0; segment < segments; segment += 1) {
      const theta = (2 * Math.PI * segment) / segments;
      addVertex(state, x, yCenter + radii[ring] * Math.cos(theta),
        radii[ring] * Math.sin(theta) * sideSquash, t);
    }
  }
  for (let ring = 0; ring < rings - 1; ring += 1) {
    for (let segment = 0; segment < segments; segment += 1) {
      const next = (segment + 1) % segments;
      const a = ring * segments + segment;
      const b = ring * segments + next;
      const c = (ring + 1) * segments + segment;
      const d = (ring + 1) * segments + next;
      state.indices.push(a, c, b, b, c, d);
    }
  }
}

/** Caps the two open body rings with triangle fans to their centers. */
function fillFishCaps(params, state) {
  const { rings, segments, length } = params;
  const tailCenter = addVertex(state, 0, 0, 0, 0);
  const headCenter = addVertex(state, length, 0, 0, 1);
  const head = (rings - 1) * segments;
  for (let segment = 0; segment < segments; segment += 1) {
    const next = (segment + 1) % segments;
    state.indices.push(tailCenter, next, segment, headCenter, head + segment, head + next);
  }
}

/** Forked tail fin: a membrane fan behind the tail ring (axial < 0). */
function fillFishTailFin(params, state) {
  const { tailSpan, tailNotch, tailBaseHalf, length } = params;
  const baseUp = addVertex(state, 0, tailBaseHalf, 0, 0);
  const baseDown = addVertex(state, 0, -tailBaseHalf, 0, 0);
  const tipUp = addVertex(state, -tailSpan, tailSpan, 0, -tailSpan / length);
  const notch = addVertex(state, -tailNotch, 0, 0, -tailNotch / length);
  const tipDown = addVertex(state, -tailSpan, -tailSpan, 0, -tailSpan / length);
  state.indices.push(baseUp, tipUp, notch, baseUp, notch, baseDown, baseDown, notch, tipDown);
}

/** Two pectoral fins: small triangles off the body sides at pectoralAt. */
function fillFishPectoralFins(params, radii, state) {
  const { rings, segments, length, sideSquash, bend,
    pectoralAt, pectoralSpan, pectoralDrop } = params;
  const ring = Math.round(pectoralAt * (rings - 1));
  const t = ring / (rings - 1);
  const x = t * length;
  const yCenter = bend * Math.sin(Math.PI * t); // cos(+-pi/2) = 0 at side points
  for (const side of [1, -1]) {
    const zSide = side * radii[ring] * sideSquash;
    const attach = ring * segments + (side > 0 ? segments / 4 : (3 * segments) / 4);
    const tip = addVertex(state, x - pectoralSpan, yCenter - pectoralDrop,
      zSide + side * pectoralSpan, (x - pectoralSpan) / length);
    // 0.5 factors are exact halving subdivisions of the fin, not tunables.
    const trailing = addVertex(state, x - pectoralSpan * 0.5,
      yCenter - pectoralDrop * 0.5, zSide + side * pectoralSpan * 0.5,
      (x - pectoralSpan * 0.5) / length);
    state.indices.push(attach, tip, trailing);
  }
}

/**
 * Fish loft: body along a profile spline (24 rings x 12 segments by config),
 * closed caps, forked tail fin and two pectoral fins; the per-vertex `axial`
 * (body-lengths, head = 1, tail fin slightly negative) drives the swim wave.
 * params: CONFIG.assets.geometry.fish.
 * @param {object} params Fish block (rings, segments, profile, fins...).
 * @param {() => number} rng Seeded PRNG (per-ring radius jitter).
 * @returns {object} {positions, normals, indices, axial, rings, segments,
 *   bodyVertexCount}.
 */
export function generateFishLoft(params, rng) {
  const state = { positions: [], indices: [], axial: [] };
  const radii = fishRingRadii(params, rng);
  fillFishBody(params, radii, state);
  fillFishCaps(params, state);
  fillFishTailFin(params, state);
  fillFishPectoralFins(params, radii, state);
  finalizeGeometry(state);
  return { ...state, rings: params.rings, segments: params.segments,
    bodyVertexCount: params.rings * params.segments };
}

/** Fills an L-slot 1D noise lattice from the rng. */
function createNoise1D(lattice, rng) {
  const values = new Float32Array(lattice);
  for (let i = 0; i < lattice; i += 1) values[i] = rng();
  return values;
}

/** Smooth 1D value noise at lattice-space coord p (indices clamped). */
function sampleNoise1D(values, p) {
  const lattice = values.length;
  const x0 = Math.floor(p);
  const t = p - x0;
  const w = t * t * (3 - 2 * t);
  const a = values[Math.min(lattice - 1, Math.max(0, x0))];
  const b = values[Math.min(lattice - 1, Math.max(0, x0 + 1))];
  return a + (b - a) * w;
}

/**
 * Jellyfish bell profile for a LatheGeometry adapter: apex -> rim curve
 * (sweep > pi/2 curls the rim under) with organic radius/height noise. The
 * apex radius is exactly 0, so the lathe closes cleanly.
 * params: CONFIG.assets.geometry.jellyBell.
 * @param {object} params Bell block (samples, radius, height, sweep...).
 * @param {() => number} rng Seeded PRNG (two noise lattices).
 * @returns {{samples: number, radii: Float32Array, heights: Float32Array}}
 *   Profile samples (radius >= 0; heights descend apex -> rim).
 */
export function generateJellyBellProfile(params, rng) {
  const { samples, radius, height, sweep, noise, lattice } = params;
  const radii = new Float32Array(samples);
  const heights = new Float32Array(samples);
  const radiusNoise = createNoise1D(lattice, rng);
  const heightNoise = createNoise1D(lattice, rng);
  for (let i = 0; i < samples; i += 1) {
    const t = i / (samples - 1);
    const theta = t * sweep;
    const nR = sampleNoise1D(radiusNoise, t * lattice);
    const nH = sampleNoise1D(heightNoise, t * lattice);
    radii[i] = radius * Math.sin(theta) * (1 + noise * (nR - 0.5) * 2);
    heights[i] = height * Math.cos(theta) + height * noise * 0.5 * (nH - 0.5);
  }
  return { samples, radii, heights };
}