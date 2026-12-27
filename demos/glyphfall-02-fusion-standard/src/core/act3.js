// Pure attractor controls and velocity fields.
/**
 * Map normalized act progress to the Lorenz, Aizawa, Thomas morph axis.
 * @param {number} progress Act progress in 0..1.
 * @returns {number} Morph position in 0..2.
 */
export function attractorMorph(progress) {
  const phase = Math.max(0, Math.min(1, progress)) * 2;
  const section = Math.min(1, Math.floor(phase));
  const local = phase - section;
  return section + local * local * (3 - 2 * local);
}
/**
 * Evaluate an attractor's velocity at a point.
 * @param {string} type Attractor name.
 * @param {number} x First coordinate.
 * @param {number} y Second coordinate.
 * @param {number} z Third coordinate.
 * @param {Float64Array} output Reused velocity vector.
 * @returns {Float64Array} The output vector.
 */
export function attractorVelocity(type, x, y, z, output) {
  if (type === 'lorenz') {
    output[0] = 10 * (y - x);
    output[1] = x * (28 - z) - y;
    output[2] = x * y - (8 / 3) * z;
  } else if (type === 'aizawa') {
    output[0] = (z - 0.7) * x - 3.5 * y;
    output[1] = 3.5 * x + (z - 0.7) * y;
    output[2] = 0.6 + 0.95 * z - z ** 3 / 3
      - (x * x + y * y) * (1 + 0.25 * z) + 0.1 * z * x ** 3;
  } else if (type === 'thomas') {
    output[0] = Math.sin(y) - 0.1325 * x;
    output[1] = Math.sin(z) - 0.1325 * y;
    output[2] = Math.sin(x) - 0.1325 * z;
  } else {
    throw new RangeError('Unknown attractor');
  }
  return output;
}
