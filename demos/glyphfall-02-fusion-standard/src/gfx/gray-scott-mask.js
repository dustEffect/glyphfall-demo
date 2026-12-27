// Small CPU Gray-Scott state shared with the Act One-to-Two transition mask.

const FEED = 0.0367;
const KILL = 0.0649;

function sample(field, x, y, side) {
  return field[((y + side) % side) * side + (x + side) % side];
}

/** @returns {{side:number,a:Float32Array,b:Float32Array,nextA:Float32Array,nextB:Float32Array}} */
export function createGrayScottMaskState(side, seed = 1) {
  if (!Number.isInteger(side) || side < 4) throw new RangeError('Gray-Scott mask side must be at least four.');
  const a = new Float32Array(side * side).fill(1);
  const b = new Float32Array(side * side);
  let state = seed >>> 0;
  const center = Math.floor(side / 2);
  for (let y = center - 3; y <= center + 3; y += 1) for (let x = center - 3; x <= center + 3; x += 1) {
    state = (state + 0x6d2b79f5) >>> 0;
    const cell = y * side + x;
    if (((state ^ (state >>> 15)) & 3) !== 0) b[cell] = 0.45;
  }
  return { side, a, b, nextA: new Float32Array(a.length), nextB: new Float32Array(b.length) };
}

/** Advance the shared Gray-Scott state in place by one stable reaction-diffusion step. */
export function stepGrayScottMask(state) {
  const { side, a, b, nextA, nextB } = state;
  for (let y = 0; y < side; y += 1) for (let x = 0; x < side; x += 1) {
    const index = y * side + x, centerA = a[index], centerB = b[index];
    const lapA = -centerA + 0.2 * (sample(a, x - 1, y, side) + sample(a, x + 1, y, side) + sample(a, x, y - 1, side) + sample(a, x, y + 1, side))
      + 0.05 * (sample(a, x - 1, y - 1, side) + sample(a, x + 1, y - 1, side) + sample(a, x - 1, y + 1, side) + sample(a, x + 1, y + 1, side));
    const lapB = -centerB + 0.2 * (sample(b, x - 1, y, side) + sample(b, x + 1, y, side) + sample(b, x, y - 1, side) + sample(b, x, y + 1, side))
      + 0.05 * (sample(b, x - 1, y - 1, side) + sample(b, x + 1, y - 1, side) + sample(b, x - 1, y + 1, side) + sample(b, x + 1, y + 1, side));
    const reaction = centerA * centerB * centerB;
    nextA[index] = Math.max(0, Math.min(1, centerA + lapA - reaction + FEED * (1 - centerA)));
    nextB[index] = Math.max(0, Math.min(1, centerB + 0.5 * lapB + reaction - (KILL + FEED) * centerB));
  }
  state.a.set(nextA);
  state.b.set(nextB);
  return state;
}

/** Encode the live chemical concentration as a reusable RGBA transition-mask buffer. */
export function writeGrayScottMask(state, output) {
  if (!(output instanceof Uint8Array) || output.length !== state.b.length * 4) {
    throw new RangeError('Gray-Scott mask buffer must contain one RGBA pixel per cell.');
  }
  for (let cell = 0; cell < state.b.length; cell += 1) {
    const value = Math.max(0, Math.min(255, Math.round(state.b[cell] * 510)));
    const offset = cell * 4;
    output[offset] = value;
    output[offset + 1] = value;
    output[offset + 2] = value;
    output[offset + 3] = 255;
  }
  return output;
}
