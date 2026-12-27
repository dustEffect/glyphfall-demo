/**
 * Act 1 letter physics, pure core (node:test-exercisable, no three or DOM):
 * semi-implicit Euler over preallocated typed arrays, floor collision, and
 * sphere-sphere collision through a preallocated spatial hash. A step
 * mutates its world only and allocates nothing, which is what keeps the
 * Act 1 loop inside the zero-allocation rule.
 */
import { LETTER_COUNT, LETTER_RESTITUTION } from './config.js';

/** Collision radius of one letter, in world units. */
export const LETTER_RADIUS = 0.35;
/** Downward acceleration, in world units per second squared. */
export const LETTER_GRAVITY = 9.8;
/** Height of the floor plane, in world units. */
export const LETTER_FLOOR_Y = 0;
/** Air velocity damping rate, in 1/s (applied as an exponential). */
export const LETTER_AIR_DAMPING = 0.15;
/** Tangential friction rate while a letter touches the floor, in 1/s. */
export const LETTER_FLOOR_FRICTION = 6;
/** Angular-velocity damping rate, in 1/s. */
export const LETTER_ANGULAR_DAMPING = 0.8;
/** Fraction of a floor impact speed turned into roll, in [0, 1]. */
export const LETTER_SPIN_FRACTION = 0.5;
/** Default spatial hash cell count: a power of two so hashing is a mask. */
export const DEFAULT_HASH_CELLS = 4096;

// Large primes for the 3D cell hash; the mask keeps them in cell space.
const HASH_PRIME_X = 92837111;
const HASH_PRIME_Y = 689287499;
const HASH_PRIME_Z = 283923481;

// The option resolution and validation: count, radius, floor, gravity,
// restitution and the spatial-hash cell count, with the same RangeErrors.
function resolveWorldOptions(options) {
  const count = options.count ?? LETTER_COUNT;
  const radius = options.radius ?? LETTER_RADIUS;
  const floorY = options.floorY ?? LETTER_FLOOR_Y;
  const gravity = options.gravity ?? LETTER_GRAVITY;
  const restitution = options.restitution ?? LETTER_RESTITUTION;
  const airDamping = options.airDamping ?? LETTER_AIR_DAMPING;
  const floorFriction = options.floorFriction ?? LETTER_FLOOR_FRICTION;
  const angularDamping = options.angularDamping ?? LETTER_ANGULAR_DAMPING;
  const hashCells = options.hashCells ?? DEFAULT_HASH_CELLS;
  if (!Number.isInteger(count) || count < 1) throw new RangeError('count must be a positive integer.');
  if (!(radius > 0)) throw new RangeError('radius must be positive.');
  if (!Number.isFinite(floorY)) throw new RangeError('floorY must be finite.');
  if (!Number.isFinite(gravity) || gravity < 0) throw new RangeError('gravity must be finite and >= 0.');
  if (!Number.isFinite(restitution) || restitution < 0 || restitution > 1) {
    throw new RangeError('restitution must be in [0, 1].');
  }
  if (!Number.isInteger(hashCells) || hashCells < 16 || (hashCells & (hashCells - 1)) !== 0) {
    throw new RangeError('hashCells must be a power of two of at least 16.');
  }
  return { count, radius, floorY, gravity, restitution, airDamping, floorFriction, angularDamping, hashCells };
}

/**
 * Create a preallocated letter physics world. Every buffer the step will
 * ever touch is allocated here; the step itself allocates nothing.
 *
 * @param {{ count?: number, radius?: number, floorY?: number, gravity?: number,
 *   restitution?: number, airDamping?: number, floorFriction?: number,
 *   angularDamping?: number, hashCells?: number }} [options] The letter
 *   count (LETTER_COUNT) and physical parameters in the units of the
 *   module constants.
 * @returns {{ count: number, radius: number, floorY: number, gravity: number,
 *   restitution: number, airDamping: number, floorFriction: number,
 *   angularDamping: number, hashCells: number, active: Uint8Array,
 *   positions: Float32Array, velocities: Float32Array, orientations: Float32Array,
 *   angularVelocities: Float32Array, cellHead: Int32Array, cellNext: Int32Array }}
 *   positions, velocities and angularVelocities hold xyz triples per letter;
 *   orientations hold quaternions (x, y, z, w), starting identity.
 */
export function createLetterPhysicsWorld(options = {}) {
  const {
    count, radius, floorY, gravity, restitution,
    airDamping, floorFriction, angularDamping, hashCells,
  } = resolveWorldOptions(options);
  const orientations = new Float32Array(count * 4);
  for (let index = 0; index < count; index += 1) orientations[index * 4 + 3] = 1;
  return {
    count,
    radius,
    floorY,
    gravity,
    restitution,
    airDamping,
    floorFriction,
    angularDamping,
    hashCells,
    active: new Uint8Array(count),
    positions: new Float32Array(count * 3),
    velocities: new Float32Array(count * 3),
    orientations,
    angularVelocities: new Float32Array(count * 3),
    cellHead: new Int32Array(hashCells),
    cellNext: new Int32Array(count),
  };
}

/**
 * Advance the world by one frame. Semi-implicit Euler: velocities take the
 * forces first, positions move with the new velocities, so resting contact
 * stays stable at the frame rates the act runs. `guides` (or null) is a
 * prebuilt { targets, stiffness, damping } object; when present, each active
 * letter is also pulled toward its slot with a damped spring, which is how
 * the pile settles into the word.
 *
 * @param {object} world A world from createLetterPhysicsWorld, mutated in place.
 * @param {number} dt Frame duration in seconds; non-positive or NaN is a no-op.
 * @param {{ targets: Float32Array, stiffness: number, damping: number } | null} [guides]
 *   Optional spring targets, one xyz triple per letter index.
 * @returns {undefined}
 */
export function stepLetterPhysics(world, dt, guides = null) {
  if (!(dt > 0)) return;
  integrateLetters(world, dt, guides);
  integrateOrientations(world, dt);
  resolveFloor(world, dt);
  rebuildSpatialHash(world);
  resolveSphereCollisions(world);
  // Pair resolution can push a letter through the floor; one more cheap
  // floor pass keeps the pile on top of it.
  resolveFloor(world, dt);
}

function integrateLetters(world, dt, guides) {
  const { count, gravity, airDamping, positions, velocities, active } = world;
  const velocityDamp = Math.exp(-airDamping * dt);
  for (let index = 0; index < count; index += 1) {
    if (!active[index]) continue;
    const i3 = index * 3;
    let vx = velocities[i3];
    let vy = velocities[i3 + 1];
    let vz = velocities[i3 + 2];
    if (guides) {
      vx += (guides.stiffness * (guides.targets[i3] - positions[i3]) - guides.damping * vx) * dt;
      vy += (guides.stiffness * (guides.targets[i3 + 1] - positions[i3 + 1]) - guides.damping * vy) * dt;
      vz += (guides.stiffness * (guides.targets[i3 + 2] - positions[i3 + 2]) - guides.damping * vz) * dt;
    }
    vy -= gravity * dt;
    vx *= velocityDamp;
    vy *= velocityDamp;
    vz *= velocityDamp;
    velocities[i3] = vx;
    velocities[i3 + 1] = vy;
    velocities[i3 + 2] = vz;
    positions[i3] += vx * dt;
    positions[i3 + 1] += vy * dt;
    positions[i3 + 2] += vz * dt;
  }
}

function integrateOrientations(world, dt) {
  const { count, angularDamping, orientations, angularVelocities, active } = world;
  const angularDamp = Math.exp(-angularDamping * dt);
  const halfDt = 0.5 * dt;
  for (let index = 0; index < count; index += 1) {
    if (!active[index]) continue;
    const i3 = index * 3;
    const i4 = index * 4;
    const wx = angularVelocities[i3];
    const wy = angularVelocities[i3 + 1];
    const wz = angularVelocities[i3 + 2];
    const qx = orientations[i4];
    const qy = orientations[i4 + 1];
    const qz = orientations[i4 + 2];
    const qw = orientations[i4 + 3];
    const dx = halfDt * (qw * wx + wy * qz - wz * qy);
    const dy = halfDt * (qw * wy + wz * qx - wx * qz);
    const dz = halfDt * (qw * wz + wx * qy - wy * qx);
    const dw = halfDt * (-wx * qx - wy * qy - wz * qz);
    const length = Math.hypot(qx + dx, qy + dy, qz + dz, qw + dw) || 1;
    orientations[i4] = (qx + dx) / length;
    orientations[i4 + 1] = (qy + dy) / length;
    orientations[i4 + 2] = (qz + dz) / length;
    orientations[i4 + 3] = (qw + dw) / length;
    angularVelocities[i3] = wx * angularDamp;
    angularVelocities[i3 + 1] = wy * angularDamp;
    angularVelocities[i3 + 2] = wz * angularDamp;
  }
}

function resolveFloor(world, dt) {
  const { count, radius, floorY, restitution, floorFriction, positions, velocities, angularVelocities, active } = world;
  const frictionDamp = Math.exp(-floorFriction * dt);
  for (let index = 0; index < count; index += 1) {
    if (!active[index]) continue;
    const i3 = index * 3;
    if (positions[i3 + 1] - radius >= floorY) continue;
    positions[i3 + 1] = floorY + radius;
    const impact = -velocities[i3 + 1];
    if (impact > 0) {
      velocities[i3 + 1] = impact * restitution;
      if (impact > 0.05) {
        // Roll: the bounce imparts spin around the contact axis, so the
        // letters tumble realistically while falling into the pile.
        const spinScale = (LETTER_SPIN_FRACTION * impact) / radius;
        angularVelocities[i3] += velocities[i3 + 2] * spinScale;
        angularVelocities[i3 + 2] -= velocities[i3] * spinScale;
      }
    }
    velocities[i3] *= frictionDamp;
    velocities[i3 + 2] *= frictionDamp;
  }
}

function cellBucket(world, x, y, z) {
  const cellSize = world.radius * 2;
  const mask = world.hashCells - 1;
  const cellX = Math.floor(x / cellSize);
  const cellY = Math.floor(y / cellSize);
  const cellZ = Math.floor(z / cellSize);
  return (Math.imul(cellX, HASH_PRIME_X) ^ Math.imul(cellY, HASH_PRIME_Y) ^ Math.imul(cellZ, HASH_PRIME_Z)) & mask;
}

function rebuildSpatialHash(world) {
  const { count, positions, active, cellHead, cellNext } = world;
  cellHead.fill(-1);
  for (let index = 0; index < count; index += 1) {
    if (!active[index]) {
      cellNext[index] = -1;
      continue;
    }
    const i3 = index * 3;
    const bucket = cellBucket(world, positions[i3], positions[i3 + 1], positions[i3 + 2]);
    cellNext[index] = cellHead[bucket];
    cellHead[bucket] = index;
  }
}

function resolveSphereCollisions(world) {
  const { count, active, cellHead, cellNext } = world;
  for (let i = 0; i < count; i += 1) {
    if (!active[i]) continue;
    const i3 = i * 3;
    for (let offsetX = -1; offsetX <= 1; offsetX += 1) {
      for (let offsetY = -1; offsetY <= 1; offsetY += 1) {
        for (let offsetZ = -1; offsetZ <= 1; offsetZ += 1) {
          const bucket = neighborBucket(world, i3, offsetX, offsetY, offsetZ);
          for (let j = cellHead[bucket]; j !== -1; j = cellNext[j]) {
            if (j <= i) continue;
            resolveLetterPair(world, i3, j * 3);
          }
        }
      }
    }
  }
}

function neighborBucket(world, i3, offsetX, offsetY, offsetZ) {
  const cellSize = world.radius * 2;
  const mask = world.hashCells - 1;
  const cellX = Math.floor(world.positions[i3] / cellSize) + offsetX;
  const cellY = Math.floor(world.positions[i3 + 1] / cellSize) + offsetY;
  const cellZ = Math.floor(world.positions[i3 + 2] / cellSize) + offsetZ;
  return (Math.imul(cellX, HASH_PRIME_X) ^ Math.imul(cellY, HASH_PRIME_Y) ^ Math.imul(cellZ, HASH_PRIME_Z)) & mask;
}

function resolveLetterPair(world, i3, j3) {
  const { radius, restitution, positions, velocities } = world;
  const dx = positions[j3] - positions[i3];
  const dy = positions[j3 + 1] - positions[i3 + 1];
  const dz = positions[j3 + 2] - positions[i3 + 2];
  const distanceSq = dx * dx + dy * dy + dz * dz;
  const diameter = radius * 2;
  if (distanceSq >= diameter * diameter || distanceSq < 1e-12) return;
  const distance = Math.sqrt(distanceSq);
  const nx = dx / distance;
  const ny = dy / distance;
  const nz = dz / distance;
  // Split the overlap equally, then rebound the approaching component of
  // the relative velocity with the restitution (equal unit masses).
  const overlap = (diameter - distance) * 0.5;
  positions[i3] -= nx * overlap;
  positions[i3 + 1] -= ny * overlap;
  positions[i3 + 2] -= nz * overlap;
  positions[j3] += nx * overlap;
  positions[j3 + 1] += ny * overlap;
  positions[j3 + 2] += nz * overlap;
  const approach =
    (velocities[j3] - velocities[i3]) * nx +
    (velocities[j3 + 1] - velocities[i3 + 1]) * ny +
    (velocities[j3 + 2] - velocities[i3 + 2]) * nz;
  if (approach < 0) {
    const impulse = -(1 + restitution) * approach * 0.5;
    velocities[i3] -= nx * impulse;
    velocities[i3 + 1] -= ny * impulse;
    velocities[i3 + 2] -= nz * impulse;
    velocities[j3] += nx * impulse;
    velocities[j3 + 1] += ny * impulse;
    velocities[j3 + 2] += nz * impulse;
  }
}
