// Gray-Scott reaction-diffusion CPU reference step. Deterministic and pure.
// The demo runs the real simulation on the GPU; this exists as the test oracle.
// Grid is float32, [0, 1] in [0, N) x [0, N) with wrap-around boundaries.

// @param {Float32Array} u update is U -> V for one iteration (in place would be
//          faster but allocates nothing; here we allocate a scratch each call).
// @param {Float32Array} v
// @param {number} N grid size (square)
// @param {number} Du diffusion coeff for U
// @param {number} Dv diffusion coeff for V
// @param {number} F feed rate
// @param {number} k kill rate
// @param {number} dt
// @param {Float32Array|null} scratch reusable output vector (allocation-free path)
// @returns {{ u: Float32Array, v: Float32Array }}
export function grayScottStep(u, v, N, Du, Dv, F, k, dt, scratch) {
  const uOut = scratch || new Float32Array(N * N);
  const vOut = scratch ? new Float32Array(N * N) : new Float32Array(N * N);
  for (let y = 0; y < N; y++) {
    const yUp = ((y - 1 + N) % N) * N, yDown = ((y + 1) % N) * N, yRow = y * N;
    for (let x = 0; x < N; x++) {
      const xL = (x - 1 + N) % N, xR = (x + 1) % N;
      const i = yRow + x;
      const luma = u[yUp + x] + u[yDown + x] + u[yRow + xL] + u[yRow + xR] - 4 * u[i];
      const lv = v[yUp + x] + v[yDown + x] + v[yRow + xL] + v[yRow + xR] - 4 * v[i];
      const uv2 = u[i] * v[i] * v[i];
      uOut[i] = u[i] + (Du * luma - uv2 + F * (1 - u[i])) * dt;
      vOut[i] = v[i] + (Dv * lv + uv2 - (F + k) * v[i]) * dt;
    }
  }
  return { u: uOut, v: vOut };
}
