// Letter physics for act 1: fixed-step semi-implicit Euler, floor and sphere contacts through a
// spatial hash, and spring guidance that pulls the title letters into GLYPHFALL (S:21, SPEC.md).
import { config } from './config.js';
import { glyphIndex } from './glyphs.js';
import { randomInt, randomRange } from './prng.js';

/** Large primes of the classic 3D spatial hash (Teschner et al. 2003); part of the algorithm. */
const HASH_PRIME_X = 73856093;
const HASH_PRIME_Y = 19349663;
const HASH_PRIME_Z = 83492791;
/** Components per position, velocity or angular velocity (xyz) and per quaternion (xyzw). */
const VECTOR_SIZE = 3;
const QUATERNION_SIZE = 4;
/** Below this centre distance two bodies count as coincident and are not separated (avoids 0/0). */
const COINCIDENT_DISTANCE = 1e-6;

/**
 * Creates a spatial hash over at most `capacity` bodies. Every buffer is allocated here, once;
 * rebuilds and queries only write into them (C:39, zero allocation in the loop).
 * @param {number} cellSize Cell edge in world units; at least the usual query radius.
 * @param {number} tableSize Number of buckets; distinct cells may share one.
 * @param {number} capacity Maximum number of bodies.
 * @returns {object} Hash state for rebuildSpatialHash and queryNeighbours.
 */
export function createSpatialHash(cellSize, tableSize, capacity) {
  return {
    cellSize, tableSize,
    // Bucket lists: first body of each bucket, then the next body of the same bucket (-1 ends).
    bucketHead: new Int32Array(tableSize),
    nextBody: new Int32Array(capacity),
    // Per-query stamp: two cells hashing to one bucket must not report its bodies twice.
    bucketStamp: new Int32Array(tableSize),
    queryStamp: 0,
  };
}

/** Bucket (0..tableSize-1) of an integer cell coordinate. */
function bucketOfCell(tableSize, cellX, cellY, cellZ) {
  const mixed = Math.imul(cellX, HASH_PRIME_X) ^ Math.imul(cellY, HASH_PRIME_Y) ^ Math.imul(cellZ, HASH_PRIME_Z);
  return (mixed >>> 0) % tableSize;
}

/**
 * Re-buckets the first `count` bodies at their current positions, in O(count + tableSize).
 * @param {ReturnType<typeof createSpatialHash>} hash
 * @param {Float32Array} positions xyz per body, world units.
 * @param {number} count Bodies to insert (<= hash.capacity).
 * @returns {void}
 */
export function rebuildSpatialHash(hash, positions, count) {
  const { cellSize, tableSize, bucketHead, nextBody } = hash;
  bucketHead.fill(-1);
  // Restarting the stamps per rebuild keeps queryStamp far from integer overflow on long runs.
  hash.bucketStamp.fill(0);
  hash.queryStamp = 0;
  for (let body = 0; body < count; body += 1) {
    const base = body * VECTOR_SIZE;
    const bucket = bucketOfCell(tableSize, Math.floor(positions[base] / cellSize),
      Math.floor(positions[base + 1] / cellSize), Math.floor(positions[base + 2] / cellSize));
    nextBody[body] = bucketHead[bucket];
    bucketHead[bucket] = body;
  }
}

/** Appends a bucket's bodies within the radius, once per query; returns the new written count. */
function collectBucket(hash, positions, bucket, x, y, z, radiusSquared, out, written) {
  if (hash.bucketStamp[bucket] === hash.queryStamp) return written;
  hash.bucketStamp[bucket] = hash.queryStamp;
  let count = written;
  for (let body = hash.bucketHead[bucket]; body >= 0 && count < out.length; body = hash.nextBody[body]) {
    const base = body * VECTOR_SIZE;
    const dx = positions[base] - x;
    const dy = positions[base + 1] - y;
    const dz = positions[base + 2] - z;
    if (dx * dx + dy * dy + dz * dz > radiusSquared) continue;
    out[count] = body;
    count += 1;
  }
  return count;
}

/**
 * Writes into `out` the indices of bodies within `radius` of a point (the point's own body
 * included). Uses positions as of the last rebuild for bucketing, current ones for distance.
 * @param {ReturnType<typeof createSpatialHash>} hash
 * @param {Float32Array} positions xyz per body, world units.
 * @param {number} x Query point x, world units (y and z likewise).
 * @param {number} y
 * @param {number} z
 * @param {number} radius World units.
 * @param {Int32Array} out Receives body indices; writing stops when it is full.
 * @returns {number} Number of indices written.
 */
export function queryNeighbours(hash, positions, x, y, z, radius, out) {
  const { cellSize, tableSize } = hash;
  hash.queryStamp += 1;
  const maxX = Math.floor((x + radius) / cellSize);
  const maxY = Math.floor((y + radius) / cellSize);
  const maxZ = Math.floor((z + radius) / cellSize);
  let count = 0;
  for (let cellX = Math.floor((x - radius) / cellSize); cellX <= maxX; cellX += 1) {
    for (let cellY = Math.floor((y - radius) / cellSize); cellY <= maxY; cellY += 1) {
      for (let cellZ = Math.floor((z - radius) / cellSize); cellZ <= maxZ; cellZ += 1) {
        const bucket = bucketOfCell(tableSize, cellX, cellY, cellZ);
        count = collectBucket(hash, positions, bucket, x, y, z, radius * radius, out, count);
      }
    }
  }
  return count;
}

/**
 * Target slots of the title: one per character, in a row centred on x = 0, resting on the floor
 * (y = body radius) in the z = 0 plane the camera faces. Init time only (allocates).
 * @param {string} text Title, e.g. config.letters.title.
 * @param {{ titleLetterSpacing: number, bodyRadius: number }} params World units.
 * @returns {Float32Array} xyz per character.
 */
export function layoutTitleTargets(text, params) {
  const targets = new Float32Array(text.length * VECTOR_SIZE);
  const firstX = -((text.length - 1) * params.titleLetterSpacing) / 2;
  for (let slot = 0; slot < text.length; slot += 1) {
    targets[slot * VECTOR_SIZE] = firstX + slot * params.titleLetterSpacing;
    targets[slot * VECTOR_SIZE + 1] = params.bodyRadius;
  }
  return targets;
}

/**
 * Creates the letter world with every buffer it will ever need (no allocation after this).
 * Bodies 0..title.length-1 are the title letters: they carry its glyphs and its target slots.
 * @param {typeof config.letters} params Act 1 tuning (config.letters); world units and seconds.
 * @param {() => number} rng Seeded stream from createRng; drives spawn positions, spins, glyphs.
 * @returns {object} World: activeCount, guidedCount, positions, velocities, quaternions (xyzw),
 *   angularVelocities (rad/s), targets (Float32Array) and glyphIndices (Uint8Array, per body).
 */
export function createLetterWorld(params, rng) {
  const capacity = params.count;
  const guidedCount = Math.min(params.title.length, capacity);
  const targets = new Float32Array(capacity * VECTOR_SIZE);
  targets.set(layoutTitleTargets(params.title, params).subarray(0, guidedCount * VECTOR_SIZE));
  return {
    params, rng, capacity, guidedCount, activeCount: 0, guidanceWeight: 0,
    positions: new Float32Array(capacity * VECTOR_SIZE),
    velocities: new Float32Array(capacity * VECTOR_SIZE),
    quaternions: new Float32Array(capacity * QUATERNION_SIZE),
    angularVelocities: new Float32Array(capacity * VECTOR_SIZE),
    targets, glyphIndices: new Uint8Array(capacity),
    hash: createSpatialHash(params.hashCellSize, params.hashTableSize, capacity),
    neighbours: new Int32Array(capacity),
  };
}

/**
 * Empties the world and swaps in a fresh rng, so a seek can replay from bar 1 deterministically.
 * @param {ReturnType<typeof createLetterWorld>} world
 * @param {() => number} rng Stream created with the same seed as the original run.
 * @returns {void}
 */
export function resetLetterWorld(world, rng) {
  world.rng = rng;
  world.activeCount = 0;
}

/**
 * Drops up to `count` more letters from the spawn height at random spots (fewer at capacity).
 * @param {ReturnType<typeof createLetterWorld>} world
 * @param {number} count Letters to add, e.g. config.letters.lettersPerKick on a kick.
 * @returns {void}
 */
export function spawnLetters(world, count) {
  const { params, rng, positions, velocities, quaternions, angularVelocities } = world;
  const halfSpread = params.spawnSpread / 2;
  const spawnSpin = config.letters.spawnSpinRadiansPerSecond;
  const end = Math.min(world.activeCount + count, world.capacity);
  for (let body = world.activeCount; body < end; body += 1) {
    const base = body * VECTOR_SIZE;
    positions[base] = randomRange(rng, -halfSpread, halfSpread);
    positions[base + 1] = params.spawnHeight;
    positions[base + 2] = randomRange(rng, -halfSpread, halfSpread);
    velocities.fill(0, base, base + VECTOR_SIZE);
    for (let axis = 0; axis < VECTOR_SIZE; axis += 1) {
      angularVelocities[base + axis] = randomRange(rng, -spawnSpin, spawnSpin);
    }
    quaternions.fill(0, body * QUATERNION_SIZE, body * QUATERNION_SIZE + VECTOR_SIZE);
    quaternions[body * QUATERNION_SIZE + VECTOR_SIZE] = 1;
    world.glyphIndices[body] = body < world.guidedCount
      ? glyphIndex(params.title[body]) : randomInt(rng, 0, config.glyphs.characters.length);
  }
  world.activeCount = end;
}

/**
 * Advances the world by one fixed step of params.fixedStepSeconds. Allocates nothing.
 * @param {ReturnType<typeof createLetterWorld>} world
 * @param {number} guidanceWeight 0..1: 0 = free fall, 1 = title letters fully held by springs
 *   (gravity on them fades out as the weight grows, so they settle exactly on their slots).
 * @returns {void}
 */
export function stepLetterWorld(world, guidanceWeight) {
  world.guidanceWeight = guidanceWeight;
  for (let body = 0; body < world.activeCount; body += 1) {
    integrateBody(world, body, body < world.guidedCount ? guidanceWeight : 0);
    collideWithFloor(world, body);
  }
  const { positions, neighbours } = world;
  const diameter = world.params.bodyRadius * 2;
  rebuildSpatialHash(world.hash, positions, world.activeCount);
  for (let body = 0; body < world.activeCount; body += 1) {
    const base = body * VECTOR_SIZE;
    const count = queryNeighbours(world.hash, positions, positions[base], positions[base + 1],
      positions[base + 2], diameter, neighbours);
    // Only higher indices, so each touching pair is resolved once per step.
    for (let slot = 0; slot < count; slot += 1) {
      if (neighbours[slot] > body) separatePair(world, body, neighbours[slot], diameter);
    }
  }
}

/** Semi-implicit Euler for one body: velocity from forces first, then position from it. */
function integrateBody(world, body, weight) {
  const { params, positions, velocities, targets } = world;
  const dt = params.fixedStepSeconds;
  const base = body * VECTOR_SIZE;
  for (let index = base; index < base + VECTOR_SIZE; index += 1) {
    const spring = params.springStiffness * (targets[index] - positions[index]) - params.springDamping * velocities[index];
    const gravity = index === base + 1 ? params.gravity * (1 - weight) : 0;
    velocities[index] += (gravity + weight * spring) * dt;
    positions[index] += velocities[index] * dt;
  }
  spinBody(world, body, weight);
}

/** Damps and integrates the spin; guidance also turns the letter back to face the camera. */
function spinBody(world, body, weight) {
  const { params, quaternions, angularVelocities } = world;
  const dt = params.fixedStepSeconds;
  const base = body * VECTOR_SIZE;
  const upright = Math.min(weight * params.springStiffness * dt, 1);
  const damping = params.angularDamping * (1 - upright);
  const wx = (angularVelocities[base] *= damping) * dt / 2;
  const wy = (angularVelocities[base + 1] *= damping) * dt / 2;
  const wz = (angularVelocities[base + 2] *= damping) * dt / 2;
  const q = body * QUATERNION_SIZE;
  const x = quaternions[q], y = quaternions[q + 1], z = quaternions[q + 2], w = quaternions[q + 3];
  // dq = 0.5 * (omega, 0) * q * dt, then a blend towards identity (upright) and renormalise.
  const keep = 1 - upright;
  const nx = (x + wx * w + wy * z - wz * y) * keep;
  const ny = (y + wy * w + wz * x - wx * z) * keep;
  const nz = (z + wz * w + wx * y - wy * x) * keep;
  const nw = (w - wx * x - wy * y - wz * z) * keep + upright;
  const length = Math.hypot(nx, ny, nz, nw);
  quaternions[q] = nx / length; quaternions[q + 1] = ny / length;
  quaternions[q + 2] = nz / length; quaternions[q + 3] = nw / length;
}

/** Floor at y = 0: bounce with restitution, friction on the sliding part, roll from the slide. */
function collideWithFloor(world, body) {
  const { params, positions, velocities, angularVelocities } = world;
  const base = body * VECTOR_SIZE;
  if (positions[base + 1] >= params.bodyRadius) return;
  positions[base + 1] = params.bodyRadius;
  if (velocities[base + 1] < 0) velocities[base + 1] *= -params.restitution;
  velocities[base] *= 1 - params.friction;
  velocities[base + 2] *= 1 - params.friction;
  // Rolling without slipping: spin about the axis perpendicular to the slide and the normal.
  angularVelocities[base] = velocities[base + 2] / params.bodyRadius;
  angularVelocities[base + 2] = -velocities[base] / params.bodyRadius;
}

/**
 * Pushes two overlapping bodies apart and removes their approaching normal velocity. A title
 * letter's inverse mass falls to 0 as guidance grows, so the crowd yields its slot.
 */
function separatePair(world, first, second, diameter) {
  const { params, positions, velocities } = world;
  const a = first * VECTOR_SIZE, b = second * VECTOR_SIZE;
  const dx = positions[b] - positions[a];
  const dy = positions[b + 1] - positions[a + 1];
  const dz = positions[b + 2] - positions[a + 2];
  const distance = Math.hypot(dx, dy, dz);
  const inverseMassA = first < world.guidedCount ? 1 - world.guidanceWeight : 1;
  const inverseMassB = second < world.guidedCount ? 1 - world.guidanceWeight : 1;
  const inverseMassSum = inverseMassA + inverseMassB;
  if (distance >= diameter || distance < COINCIDENT_DISTANCE || inverseMassSum === 0) return;
  // Both factors are divided by distance once more because they scale the unnormalised offset.
  const push = (diameter - distance) / inverseMassSum / distance;
  const closing = (velocities[b] - velocities[a]) * dx + (velocities[b + 1] - velocities[a + 1]) * dy
    + (velocities[b + 2] - velocities[a + 2]) * dz;
  const impulse = closing < 0 ? (-(1 + params.restitution) * closing) / inverseMassSum / (distance * distance) : 0;
  // Re-reading the offset from positions per axis keeps the loop free of a temporary array.
  for (let axis = 0; axis < VECTOR_SIZE; axis += 1) {
    const offset = positions[b + axis] - positions[a + axis];
    positions[a + axis] -= offset * push * inverseMassA;
    positions[b + axis] += offset * push * inverseMassB;
    velocities[a + axis] -= offset * impulse * inverseMassA;
    velocities[b + axis] += offset * impulse * inverseMassB;
  }
}
