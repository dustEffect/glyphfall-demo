// Pure Gray-Scott seed and camera controls.
import { createRandom } from './random.js';

const ACT4_START_SECONDS = 88;
const ACT4_END_SECONDS = 120;
const ACT4_TRANSITION_SECONDS = 2;

/** @param {number} timeSeconds Global time in seconds. @returns {number} Act progress in 0..1. */
export function act4Progress(timeSeconds) {
  return Math.min(1, Math.max(0,
    (timeSeconds - ACT4_START_SECONDS) / (ACT4_END_SECONDS - ACT4_START_SECONDS)));
}

/** @param {number} timeSeconds Global time in seconds. @param {object} pose Reused output. @returns {object} Camera pose. */
export function act4CameraAt(timeSeconds, pose) {
  const progress = act4Progress(timeSeconds);
  pose.x = Math.sin(progress * Math.PI * 0.6) * 80;
  pose.y = -160 + progress * 160;
  pose.z = 680 + progress * 370;
  pose.targetX = 0;
  pose.targetY = 0;
  pose.targetZ = 0;
  return pose;
}

/** @param {number} timeSeconds Global time in seconds. @returns {number} Transition progress in 0..1. */
export function act4TransitionAt(timeSeconds) {
  return Math.min(1, Math.max(0,
    (timeSeconds - ACT4_START_SECONDS) / ACT4_TRANSITION_SECONDS));
}

/**
 * Build deterministic chemical concentrations.
 * @param {number} side Simulation width and height in cells.
 * @param {number} seed Stable 32-bit seed.
 * @returns {Float32Array} RGBA values where red is A and green is B.
 */
export function createGrayScottSeedData(side, seed = 0x47f411) {
  if (!Number.isInteger(side) || side < 1) {
    throw new RangeError('Gray-Scott simulation side must be a positive integer.');
  }
  const random = createRandom(seed);
  const data = new Float32Array(side * side * 4);
  for (let cell = 0; cell < side * side; cell += 1) {
    const offset = cell * 4;
    data[offset] = 1;
    data[offset + 1] = random() * 0.001;
    data[offset + 3] = 1;
  }
  return data;
}
