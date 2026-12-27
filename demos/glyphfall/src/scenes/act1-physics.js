// Act 1 pure math: spawn layout, GLYPHFALL pile targets and the collision step
// (semi-implicit Euler, floor + sphere-sphere via spatial hash). No DOM, no
// three and no imports: everything here runs under `node --test`.

/** Collision radius per letter: the sphere approximation used by the hash. */
export const LETTER_RADIUS = 0.3;

// Act-local tuning: the spec fixes restitution (0.3); the rest is picked so
// letters fall fast and settle without jitter. World units, seconds, radians.
const FIELD_HALF = 8; // spawn spread and soft-bound half width
const SPAWN_MIN_Y = 16; // lowest waiting height
const SPAWN_MAX_Y = 26; // highest waiting height
const GRAVITY = -20; // world units / s^2
const RESTITUTION = 0.3; // floor and sphere-sphere (spec)
const REST_SPEED = 0.5; // softer impacts settle to rest instead of jittering
const GROUND_FRICTION = 0.9; // horizontal speed kept per floor contact
const BOUND = 12; // soft walls keep the pile inside the camera frame
const HASH_SIZE = 2048; // spatial hash table size (power of two)

// Pile word metrics and 5x7 stroke table (x: 0..4, y: 0..6, y up). Local on
// purpose: core/glyphs.js (T04) ships SDF/atlas data, not extrusion geometry.
export const WORD = "GLYPHFALL";
export const LETTER_HEIGHT = 2; // baseline to cap
const LETTER_GAP = 0.5; // between letters
const PILE_DEPTH = 0.9; // z spread of the pile
const GLYPH_JITTER = 0.4; // point scatter along a stroke, grid units

export const GLYPH_STROKES = {
  G: [[[4, 6], [1, 6], [0, 5], [0, 1], [1, 0], [3, 0], [4, 1], [4, 3], [2, 3]]],
  L: [[[0, 6], [0, 0], [4, 0]]],
  Y: [[[0, 6], [2, 3], [4, 6]], [[2, 3], [2, 0]]],
  P: [[[0, 0], [0, 6], [3, 6], [4, 5], [4, 4], [3, 3], [0, 3]]],
  H: [[[0, 0], [0, 6]], [[4, 0], [4, 6]], [[0, 3], [4, 3]]],
  F: [[[4, 6], [0, 6], [0, 0]]],
  A: [[[0, 0], [2, 6], [4, 0]], [[1, 2], [3, 2]]],
};

/**
 * Spawn layout: where each letter waits above the field before its kick
 * release. Deterministic under the seed; scattered across the field and
 * staggered in height so rain batches spread in time.
 * @param {number} count letter count
 * @param {() => number} rng seeded generator (floats in [0, 1))
 * @returns {Float32Array} count*3 spawn positions (x, y, z), world units
 */
export function buildSpawnLayout(count, rng) {
  const layout = new Float32Array(count * 3);
  for (let i = 0; i < count; i += 1) {
    const b = i * 3;
    layout[b] = (rng() * 2 - 1) * FIELD_HALF;
    layout[b + 1] = SPAWN_MIN_Y + rng() * (SPAWN_MAX_Y - SPAWN_MIN_Y);
    layout[b + 2] = (rng() * 2 - 1) * FIELD_HALF;
  }
  return layout;
}

// Total polyline length of a glyph's strokes, grid units.
function strokeLength(strokes) {
  let total = 0;
  for (const stroke of strokes) {
    for (let i = 0; i + 1 < stroke.length; i += 1) {
      total += Math.hypot(stroke[i + 1][0] - stroke[i][0], stroke[i + 1][1] - stroke[i][1]);
    }
  }
  return total;
}

// Splits count letters over chars proportionally to stroke length (largest
// remainder), so dense strokes receive more letters.
function allocateByWeight(weights, count) {
  const total = weights.reduce((a, b) => a + b, 0);
  const exact = weights.map((w) => (w / total) * count);
  const base = exact.map(Math.floor);
  const remainder = count - base.reduce((a, b) => a + b, 0);
  const byFraction = exact
    .map((value, index) => ({ fraction: value - base[index], index }))
    .sort((a, b) => b.fraction - a.fraction);
  for (let k = 0; k < remainder; k += 1) base[byFraction[k].index] += 1;
  return base;
}

// Samples one jittered point along a glyph's strokes, weighted by length.
function sampleGlyphPoint(strokes, rng) {
  let budget = rng() * strokeLength(strokes);
  let point = strokes[0][0]; // fallback if float drift skips the last segment
  for (const stroke of strokes) {
    for (let i = 0; i + 1 < stroke.length; i += 1) {
      const [x1, y1] = stroke[i];
      const [x2, y2] = stroke[i + 1];
      const segment = Math.hypot(x2 - x1, y2 - y1);
      if (budget <= segment) {
        const t = segment > 0 ? budget / segment : 0;
        const jitter = (rng() - 0.5) * GLYPH_JITTER;
        point = [x1 + (x2 - x1) * t + jitter, y1 + (y2 - y1) * t + (rng() - 0.5) * GLYPH_JITTER];
        return point;
      }
      budget -= segment;
    }
  }
  return point;
}

/**
 * Pile layout: where each letter converges so the pile spells `word`. Points
 * are sphere centres along the word's strokes, standing on the floor.
 * @param {string} word text to spell (chars must exist in GLYPH_STROKES)
 * @param {number} count letter count
 * @param {() => number} rng seeded generator
 * @returns {{ targets: Float32Array, glyphIndices: Uint8Array }} per-letter
 *   target positions (count*3, world units) and unique-glyph index per letter
 */
export function buildGlyphTargets(word, count, rng) {
  const chars = [...word];
  const uniqueGlyphs = [...new Set(chars)];
  const glyphIndexOf = new Map(uniqueGlyphs.map((char, i) => [char, i]));
  const strokesOf = chars.map((char) => GLYPH_STROKES[char]);
  const allocation = allocateByWeight(strokesOf.map(strokeLength), count);
  const scale = LETTER_HEIGHT / 6;
  const letterWidth = 4 * scale;
  const wordWidth = chars.length * letterWidth + (chars.length - 1) * LETTER_GAP;
  const targets = new Float32Array(count * 3);
  const glyphIndices = new Uint8Array(count);
  let letter = 0;
  for (let c = 0; c < chars.length; c += 1) {
    const centerX = -wordWidth / 2 + letterWidth / 2 + c * (letterWidth + LETTER_GAP);
    for (let k = 0; k < allocation[c]; k += 1) {
      const [gx, gy] = sampleGlyphPoint(strokesOf[c], rng);
      const b = letter * 3;
      targets[b] = centerX + (gx / 4 - 0.5) * letterWidth;
      targets[b + 1] = LETTER_RADIUS + gy * scale;
      targets[b + 2] = (rng() - 0.5) * PILE_DEPTH;
      glyphIndices[letter] = glyphIndexOf.get(chars[c]);
      letter += 1;
    }
  }
  return { targets, glyphIndices };
}

/**
 * Preallocated physics state: typed arrays only, zero allocation per step.
 * @param {number} count letter count
 * @param {number} radius per-letter sphere radius, world units
 * @returns {object} state: positions, velocities, angularVelocities, angles,
 *   active flags and spatial hash tables (world units, radians)
 */
export function createPhysicsState(count, radius) {
  return {
    count,
    radius,
    positions: new Float32Array(count * 3),
    velocities: new Float32Array(count * 3),
    angularVelocities: new Float32Array(count * 3),
    angles: new Float32Array(count * 3),
    active: new Uint8Array(count).fill(1),
    hashHeads: new Int32Array(HASH_SIZE),
    hashNext: new Int32Array(count),
  };
}

// Integer cell hash into the table (large odd primes + murmur3 finalizer).
function cellHash(ix, iy, iz) {
  let h = Math.imul(ix, 0x92837111) ^ Math.imul(iy, 0x689287499) ^ Math.imul(iz, 0x283923481);
  h = Math.imul(h ^ (h >>> 13), 0x85ebca6b);
  return (h ^ (h >>> 16)) & (HASH_SIZE - 1);
}

/**
 * One semi-implicit Euler step: integrate, rebuild the spatial hash, resolve
 * sphere-sphere contacts, then floor and soft bounds. Mutates `state` in
 * place; callers may pre-mutate velocities (formation springs) first.
 * @param {object} state from createPhysicsState
 * @param {number} dt time step, seconds
 */
export function stepPhysics(state, dt) {
  integrate(state, dt);
  rebuildHash(state);
  resolveContacts(state);
  resolveBounds(state);
}

// Semi-implicit Euler: velocity first, then position (and angle) from it.
function integrate(state, dt) {
  const { count, active, positions: p, velocities: v, angularVelocities: w, angles } = state;
  for (let i = 0; i < count; i += 1) {
    if (!active[i]) continue;
    const b = i * 3;
    v[b + 1] += GRAVITY * dt;
    p[b] += v[b] * dt;
    p[b + 1] += v[b + 1] * dt;
    p[b + 2] += v[b + 2] * dt;
    angles[b] += w[b] * dt;
    angles[b + 1] += w[b + 1] * dt;
    angles[b + 2] += w[b + 2] * dt;
  }
}

// Reinsert every active letter into the spatial hash (linked lists, no alloc).
function rebuildHash(state) {
  const { count, active, positions: p, hashHeads: heads, hashNext: next } = state;
  const cell = state.radius * 2;
  heads.fill(-1);
  for (let i = 0; i < count; i += 1) {
    if (!active[i]) continue;
    const b = i * 3;
    const slot = cellHash(Math.floor(p[b] / cell), Math.floor(p[b + 1] / cell), Math.floor(p[b + 2] / cell));
    next[i] = heads[slot];
    heads[slot] = i;
  }
}

// Sphere-sphere contacts over the 27 neighbour cells; j > i resolves each
// pair exactly once regardless of bucket order.
function resolveContacts(state) {
  const { count, active, positions: p, hashHeads: heads, hashNext: next } = state;
  const cell = state.radius * 2;
  for (let i = 0; i < count; i += 1) {
    if (!active[i]) continue;
    const b = i * 3;
    const cx = Math.floor(p[b] / cell);
    const cy = Math.floor(p[b + 1] / cell);
    const cz = Math.floor(p[b + 2] / cell);
    for (let ox = -1; ox <= 1; ox += 1) {
      for (let oy = -1; oy <= 1; oy += 1) {
        for (let oz = -1; oz <= 1; oz += 1) {
          for (let j = heads[cellHash(cx + ox, cy + oy, cz + oz)]; j !== -1; j = next[j]) {
            if (j > i) resolvePair(state, i, j);
          }
        }
      }
    }
  }
}

// Floor contact: restitution, rest cutoff, friction and impact spin; then
// the soft walls on x and z.
function resolveBounds(state) {
  const { count, active, positions: p, velocities: v, angularVelocities: w } = state;
  for (let i = 0; i < count; i += 1) {
    if (!active[i]) continue;
    const b = i * 3;
    if (p[b + 1] < state.radius) {
      p[b + 1] = state.radius;
      if (v[b + 1] < 0) {
        v[b + 1] = -v[b + 1] * RESTITUTION;
        if (v[b + 1] < REST_SPEED) v[b + 1] = 0; // soft impacts settle
        w[b] = v[b + 2] * 1.5; // impact spin: horizontal speed becomes tumble
        w[b + 2] = -v[b] * 1.5;
      }
      v[b] *= GROUND_FRICTION;
      v[b + 2] *= GROUND_FRICTION;
    }
    bounceAxis(p, v, b, BOUND);
    bounceAxis(p, v, b + 2, BOUND);
  }
}

// Equal-mass sphere contact: positional separation plus restitution impulse.
function resolvePair(state, i, j) {
  const { positions: p, velocities: v } = state;
  const b = i * 3;
  const c = j * 3;
  const diameter = state.radius * 2;
  const dx = p[c] - p[b];
  const dy = p[c + 1] - p[b + 1];
  const dz = p[c + 2] - p[b + 2];
  const distSq = dx * dx + dy * dy + dz * dz;
  if (distSq >= diameter * diameter) return;
  const dist = Math.sqrt(distSq);
  const inv = dist > 1e-9 ? 1 / dist : 0;
  const nx = dist > 1e-9 ? dx * inv : 1; // deterministic fallback if coincident
  const ny = dist > 1e-9 ? dy * inv : 0;
  const nz = dist > 1e-9 ? dz * inv : 0;
  const push = (diameter - dist) / 2;
  p[b] -= nx * push;
  p[b + 1] -= ny * push;
  p[b + 2] -= nz * push;
  p[c] += nx * push;
  p[c + 1] += ny * push;
  p[c + 2] += nz * push;
  const vrel = (v[c] - v[b]) * nx + (v[c + 1] - v[b + 1]) * ny + (v[c + 2] - v[b + 2]) * nz;
  if (vrel >= 0) return; // already separating
  const impulse = (-(1 + RESTITUTION) * vrel) / 2;
  v[b] -= impulse * nx;
  v[b + 1] -= impulse * ny;
  v[b + 2] -= impulse * nz;
  v[c] += impulse * nx;
  v[c + 1] += impulse * ny;
  v[c + 2] += impulse * nz;
}

// Soft walls: reflect and clamp so the pile stays inside the camera frame.
function bounceAxis(p, v, index, limit) {
  if (p[index] > limit) {
    p[index] = limit;
    if (v[index] > 0) v[index] = -v[index] * RESTITUTION;
  } else if (p[index] < -limit) {
    p[index] = -limit;
    if (v[index] < 0) v[index] = -v[index] * RESTITUTION;
  }
}
