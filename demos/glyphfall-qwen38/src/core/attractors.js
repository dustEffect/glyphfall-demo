/**
 * The Act 3 attractor math, pure (T08): the Lorenz, Aizawa and Thomas ODEs
 * evaluated in one shared normalized frame, the single-uniform morph
 * weights, the Euler step and the texture-grid particle budget with its
 * auto-reduction. The GLSL step shader in gfx/simulations/attractors.js
 * mirrors this module line for line; the constants below are the single
 * source of truth for both sides. No DOM, no three, no Web Audio.
 */

/** Lorenz parameters, the canonical 1963 values. */
export const LORENZ_PARAMS = Object.freeze({
  sigma: 10,
  rho: 28,
  beta: 8 / 3,
});

/** Aizawa parameters, the canonical 1982 values. */
export const AIZAWA_PARAMS = Object.freeze({
  a: 0.95,
  b: 0.7,
  c: 0.6,
  d: 3.5,
  e: 0.25,
  f: 0.1,
});

/** The Thomas system's coupling constant (b = 0.208186). */
export const THOMAS_B = 0.208186;

/**
 * Per-attractor frame scales: each ODE is evaluated in its own frame at
 * p / S and rescaled back, so all three attractors live in one shared
 * frame where each fits in roughly [-2, 2]^3 (Lorenz lobes reach |x|,|y|
 * of ~20, the Aizawa torus ~1.6, the Thomas box ~4).
 * @type {Readonly<{ lorenz: number, aizawa: number, thomas: number }>}
 */
export const ATTRACTOR_SCALES = Object.freeze({
  lorenz: 10,
  aizawa: 1,
  thomas: 2,
});

/** Fixed simulation step in seconds of attractor time per substep. */
export const ATTRACTOR_STEP_DT = 0.008;

/** Substeps of ATTRACTOR_STEP_DT integrated per rendered frame. */
export const ATTRACTOR_SUBSTEPS = 2;

/**
 * The single morph uniform's range: phase 0 is pure Lorenz, 1 pure
 * Aizawa, 2 pure Thomas (two linear segments, one uniform).
 */
export const ATTRACTOR_MORPH_RANGE = 2;

/**
 * Each attractor's center in the shared frame: the camera target drifts
 * from the Lorenz center (z ~ 25/10) to the origin as the morph runs.
 * @type {Readonly<{ lorenz: number[], aizawa: number[], thomas: number[] }>}
 */
export const ATTRACTOR_CENTERS = Object.freeze({
  lorenz: Object.freeze([0, 0, 2.5]),
  aizawa: Object.freeze([0, 0, 0]),
  thomas: Object.freeze([0, 0, 0]),
});

/**
 * The Lorenz derivative at a Lorenz-frame point.
 * @param {{ x: number, y: number, z: number }} state Lorenz-frame point.
 * @param {{ sigma?: number, rho?: number, beta?: number }} [params] Override the parameter set.
 * @returns {{ x: number, y: number, z: number }} The derivative in Lorenz-frame units.
 */
export function lorenzDerivative(state, params = LORENZ_PARAMS) {
  const { sigma, rho, beta } = params;
  return {
    x: sigma * (state.y - state.x),
    y: state.x * (rho - state.z) - state.y,
    z: state.x * state.y - beta * state.z,
  };
}

/**
 * The Aizawa derivative at an Aizawa-frame point.
 * @param {{ x: number, y: number, z: number }} state Aizawa-frame point.
 * @param {{ a?: number, b?: number, c?: number, d?: number, e?: number, f?: number }} [params] Override the parameter set.
 * @returns {{ x: number, y: number, z: number }} The derivative in Aizawa-frame units.
 */
export function aizawaDerivative(state, params = AIZAWA_PARAMS) {
  const { a, b, c, d, e, f } = params;
  const radius2 = state.x * state.x + state.y * state.y;
  return {
    x: (state.z - b) * state.x - d * state.y,
    y: d * state.x + (state.z - b) * state.y,
    z:
      c +
      a * state.z -
      (state.z * state.z * state.z) / 3 -
      radius2 * (1 + e * state.z) +
      f * state.z * state.x * state.x * state.x,
  };
}

/**
 * The Thomas derivative at a Thomas-frame point.
 * @param {{ x: number, y: number, z: number }} state Thomas-frame point.
 * @param {number} [b] Override the coupling constant.
 * @returns {{ x: number, y: number, z: number }} The derivative in Thomas-frame units.
 */
export function thomasDerivative(state, b = THOMAS_B) {
  return {
    x: Math.sin(state.y) - b * state.x,
    y: Math.sin(state.z) - b * state.y,
    z: Math.sin(state.x) - b * state.z,
  };
}

/**
 * The three morph weights for one value of the single morph uniform:
 * [0, 1] blends Lorenz into Aizawa, [1, 2] blends Aizawa into Thomas.
 * Piecewise linear, never negative, always summing to one; phases
 * outside [0, ATTRACTOR_MORPH_RANGE] clamp to the endpoint attractor.
 * @param {number} phase The single morph uniform, in [0, 2].
 * @returns {{ lorenz: number, aizawa: number, thomas: number }} Weights summing to one.
 */
export function morphWeights(phase) {
  const clamped = Math.min(Math.max(phase, 0), ATTRACTOR_MORPH_RANGE);
  const lorenz = clamped <= 1 ? 1 - clamped : 0;
  const thomas = clamped >= 1 ? clamped - 1 : 0;
  const aizawa = 1 - lorenz - thomas;
  return { lorenz, aizawa, thomas };
}

/**
 * The morph phase for an act progress: 0 at the act's first bar (pure
 * Lorenz), 2 at its last (pure Thomas), clamped outside [0, 1].
 * @param {number} progress Act progress in [0, 1] (core/timeline.js actProgress).
 * @returns {number} Morph phase in [0, ATTRACTOR_MORPH_RANGE].
 */
export function attractorPhaseForProgress(progress) {
  return ATTRACTOR_MORPH_RANGE * Math.min(Math.max(progress, 0), 1);
}

/**
 * The blended field velocity at a shared-frame point: the weighted sum
 * of the three ODEs, each evaluated in its own frame (p / S) and
 * rescaled back. At a weight of one this reproduces that attractor's
 * dynamics in the shared frame exactly, so the morph is a smooth
 * bridge between three real trajectories, not a crossfade of positions.
 * @param {{ x: number, y: number, z: number }} state Shared-frame point.
 * @param {number} phase The single morph uniform, in [0, 2].
 * @returns {{ x: number, y: number, z: number }} The blended derivative in shared-frame units.
 */
export function blendedDerivative(state, phase) {
  const weights = morphWeights(phase);
  const lorenz = lorenzDerivative({
    x: state.x / ATTRACTOR_SCALES.lorenz,
    y: state.y / ATTRACTOR_SCALES.lorenz,
    z: state.z / ATTRACTOR_SCALES.lorenz,
  });
  const aizawa = aizawaDerivative(state);
  const thomas = thomasDerivative({
    x: state.x / ATTRACTOR_SCALES.thomas,
    y: state.y / ATTRACTOR_SCALES.thomas,
    z: state.z / ATTRACTOR_SCALES.thomas,
  });
  return {
    x:
      (weights.lorenz * lorenz.x) / ATTRACTOR_SCALES.lorenz +
      weights.aizawa * aizawa.x +
      (weights.thomas * thomas.x) / ATTRACTOR_SCALES.thomas,
    y:
      (weights.lorenz * lorenz.y) / ATTRACTOR_SCALES.lorenz +
      weights.aizawa * aizawa.y +
      (weights.thomas * thomas.y) / ATTRACTOR_SCALES.thomas,
    z:
      (weights.lorenz * lorenz.z) / ATTRACTOR_SCALES.lorenz +
      weights.aizawa * aizawa.z +
      (weights.thomas * thomas.z) / ATTRACTOR_SCALES.thomas,
  };
}

/**
 * One Euler step of the blended field: substeps of ATTRACTOR_STEP_DT
 * seconds at a constant phase, returned as a new point (pure).
 * @param {{ x: number, y: number, z: number }} state Shared-frame point.
 * @param {number} phase The single morph uniform for this frame, in [0, 2].
 * @param {number} [dt] Seconds per substep.
 * @param {number} [substeps] Substeps to run.
 * @returns {{ x: number, y: number, z: number }} The integrated point.
 */
export function stepAttractor(
  state,
  phase,
  dt = ATTRACTOR_STEP_DT,
  substeps = ATTRACTOR_SUBSTEPS,
) {
  let x = state.x;
  let y = state.y;
  let z = state.z;
  for (let step = 0; step < substeps; step += 1) {
    const derivative = blendedDerivative({ x, y, z }, phase);
    x += derivative.x * dt;
    y += derivative.y * dt;
    z += derivative.z * dt;
  }
  return { x, y, z };
}

/**
 * The field speed at a shared-frame point: the blended derivative's
 * magnitude, the quantity the GPU packs into the state texture's alpha
 * channel and the draw pass maps onto the velocity color ramp.
 * @param {{ x: number, y: number, z: number }} state Shared-frame point.
 * @param {number} phase The single morph uniform, in [0, 2].
 * @returns {number} Speed in shared-frame units per second.
 */
export function speedOf(state, phase) {
  const derivative = blendedDerivative(state, phase);
  return Math.hypot(derivative.x, derivative.y, derivative.z);
}

/**
 * The attractor field's center at a morph phase: the morph-weighted
 * blend of the three attractor centers, the point the camera orbits.
 * @param {number} phase The single morph uniform, in [0, 2].
 * @returns {number[]} [x, y, z] in the shared frame.
 */
export function attractorFieldCenter(phase) {
  const weights = morphWeights(phase);
  return [
    weights.lorenz * ATTRACTOR_CENTERS.lorenz[0] +
      weights.aizawa * ATTRACTOR_CENTERS.aizawa[0] +
      weights.thomas * ATTRACTOR_CENTERS.thomas[0],
    weights.lorenz * ATTRACTOR_CENTERS.lorenz[1] +
      weights.aizawa * ATTRACTOR_CENTERS.aizawa[1] +
      weights.thomas * ATTRACTOR_CENTERS.thomas[1],
    weights.lorenz * ATTRACTOR_CENTERS.lorenz[2] +
      weights.aizawa * ATTRACTOR_CENTERS.aizawa[2] +
      weights.thomas * ATTRACTOR_CENTERS.thomas[2],
  ];
}

/**
 * The square state-grid side that holds a particle count: ceil(sqrt),
 * never below 1. One texel per particle; the grid's extra texels
 * beyond the count are never seeded, stepped, or drawn.
 * @param {number} count Particle count.
 * @returns {{ width: number, height: number }} Texture size in pixels.
 */
export function simulationSizeForCount(count) {
  const side = Math.max(1, Math.ceil(Math.sqrt(count)));
  return { width: side, height: side };
}

/**
 * The documented auto-reduction (contract robustness rule): if the
 * square grid for the requested count exceeds the GPU's
 * MAX_TEXTURE_SIZE, the grid shrinks to it and the count drops to what
 * the grid holds. The scene warns and reports the real count.
 * @param {number} requestedCount The configured particle count.
 * @param {number} maxTextureSize The GL MAX_TEXTURE_SIZE.
 * @returns {{ count: number, width: number, height: number }} The real budget.
 */
export function resolveParticleBudget(requestedCount, maxTextureSize) {
  const side = Math.max(
    1,
    Math.min(Math.ceil(Math.sqrt(requestedCount)), maxTextureSize),
  );
  const count = Math.min(requestedCount, side * side);
  return { count, width: side, height: side };
}
