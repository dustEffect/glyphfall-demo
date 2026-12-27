// Act 4 pure helpers: the CPU-step seed field, the Gray-Scott parameter
// mapping and the living-skin palette coefficients. Pure over (params, rng):
// no DOM, no three, node-testable like the core layer.

import { grayScottStep, GRAY_SCOTT_DEFAULTS } from "../core/fields.js";
import { PALETTE } from "../config.js";

/** Grid edge of the GPU simulation (spec: 512x512). */
export const SIM_SIZE = 512;

/** Simulation iterations per rendered frame (spec). */
export const SIM_ITERATIONS = 12;

const DEFAULT_SEED_SPOTS = 16;
const DEFAULT_SEED_RADIUS = 4; // grid cells
const DEFAULT_WARMUP_STEPS = 32;

// Parameter-mapping drift targets: the act moves from the classic spots
// regime toward the denser coral regime; the kick lifts feed so the skin
// breathes on the beat. Endpoints keep the pair inside the alive region
// (feed <= 0.061, kill <= 0.062) where patterns neither die nor flood.
const FEED_END = 0.055;
const KILL_END = 0.062;
const KICK_FEED_BUMP = 0.006;

/**
 * Builds the initial Gray-Scott state for the act 4 simulation: uniform
 * u=1/v=0 with scattered round seed spots, advanced by `warmupSteps` CPU
 * steps (the shared grayScottStep) so the GPU starts from an already living
 * pattern instead of bare disks. Deterministic per rng.
 * @param {{ size?: number, spots?: number, spotRadius?: number, warmupSteps?: number }} [params] size: grid edge (default SIM_SIZE); spots: seed count; spotRadius: spot radius in grid cells; warmupSteps: CPU steps before the field is handed over
 * @param {() => number} rng seeded generator (mulberry32); equal seeds give equal fields
 * @returns {{ u: Float32Array, v: Float32Array }} size*size fields with values in [0, 1]
 * @throws {Error} when size is not a positive integer
 */
export function buildSeedField(params = {}, rng) {
  const size = params.size ?? SIM_SIZE;
  if (!Number.isInteger(size) || size <= 0) {
    throw new Error(`buildSeedField: size must be a positive integer, got ${size}`);
  }
  const spots = params.spots ?? DEFAULT_SEED_SPOTS;
  const spotRadius = params.spotRadius ?? DEFAULT_SEED_RADIUS;
  const warmupSteps = params.warmupSteps ?? DEFAULT_WARMUP_STEPS;
  const cellCount = size * size;
  const state = {
    width: size,
    height: size,
    u: new Float32Array(cellCount).fill(1),
    v: new Float32Array(cellCount),
  };
  for (let s = 0; s < spots; s += 1) {
    stampSpot(state, Math.floor(rng() * size), Math.floor(rng() * size), spotRadius);
  }
  const scratch = { u: new Float32Array(cellCount), v: new Float32Array(cellCount) };
  for (let step = 0; step < warmupSteps; step += 1) {
    grayScottStep(state, GRAY_SCOTT_DEFAULTS, scratch);
    const tu = state.u;
    state.u = scratch.u;
    scratch.u = tu;
    const tv = state.v;
    state.v = scratch.v;
    scratch.v = tv;
  }
  return { u: state.u, v: state.v };
}

/**
 * Maps act position to Gray-Scott parameters: feed and kill drift from the
 * CPU defaults (spots regime) toward the coral-regime end values across the
 * act, and the kick envelope lifts feed so patterns bloom on the beat.
 * Pure and allocation-free by contract: it writes into `out`.
 * @param {number} progress act progress in [0, 1] (clamped)
 * @param {number} kick uKick envelope in [0, 1] (clamped)
 * @param {{ diffusionU?: number, diffusionV?: number, feed?: number, kill?: number }} [out] pre-allocated target filled in place (default a fresh object; the scene passes one it owns so steady frames allocate nothing)
 * @returns {object} the same `out` object, for chaining
 */
export function grayScottParamsAt(progress, kick, out = {}) {
  const p = clamp01(progress);
  const k = clamp01(kick);
  out.diffusionU = GRAY_SCOTT_DEFAULTS.diffusionU;
  out.diffusionV = GRAY_SCOTT_DEFAULTS.diffusionV;
  out.feed = GRAY_SCOTT_DEFAULTS.feed + (FEED_END - GRAY_SCOTT_DEFAULTS.feed) * p + KICK_FEED_BUMP * k;
  out.kill = GRAY_SCOTT_DEFAULTS.kill + (KILL_END - GRAY_SCOTT_DEFAULTS.kill) * p;
  return out;
}

function clamp01(value) {
  return Math.min(Math.max(value, 0), 1);
}

// The living skin is colored by the shared cosine-palette chunk, ramping
// through the restricted palette minus gold (spec: gold is fractals only).
// Fixing the frequency at 0.5 and solving per channel for a, b, d makes the
// ramp pass exactly through ink (t=0), signal (t=0.5) and paper (t=1) in
// linear light, matching the demo's linear HDR pipeline.
const PALETTE_FREQUENCY = 0.5;

// IEC 61966-2-1 sRGB -> linear for one 8-bit channel. The demo renders in
// linear light and tone-maps at the end, so palette colors must be linear.
function srgbChannelToLinear(channel8) {
  const c = channel8 / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function hexToLinear(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255].map(srgbChannelToLinear);
}

/**
 * Cosine-palette coefficients (the shape cosinePaletteChunk consumes) for the
 * living skin: a ramp through ink -> signal -> paper at t = 0, 0.5, 1 in
 * linear light, gold excluded. Deterministic and pure.
 * @returns {{ a: number[], b: number[], c: number, d: number[] }} per-channel
 *   coefficients; call cosinePalette(t, a, b, c, d) with t in [0, 1]
 */
export function livingSkinPaletteCoefficients() {
  const ink = hexToLinear(PALETTE.ink);
  const signal = hexToLinear(PALETTE.signal);
  const paper = hexToLinear(PALETTE.paper);
  const a = [0, 0, 0];
  const b = [0, 0, 0];
  const d = [0, 0, 0];
  for (let channel = 0; channel < 3; channel += 1) {
    // With c = 0.5, color(0) and color(1) are symmetric about a and
    // color(0.5) = a - b*sin(TAU*d); solve a, b, d from the three stops.
    const mid = (ink[channel] + paper[channel]) / 2;
    const cosPart = (ink[channel] - paper[channel]) / 2; // b*cos(TAU*d)
    const sinPart = mid - signal[channel]; // b*sin(TAU*d)
    a[channel] = mid;
    b[channel] = Math.hypot(cosPart, sinPart);
    d[channel] = Math.atan2(sinPart, cosPart) / (2 * Math.PI);
  }
  return { a, b, c: PALETTE_FREQUENCY, d };
}

// Stamps one round spot with u = v = 0.5 (the convention of the CPU step
// tests); positions wrap so edge spots stay whole on the periodic grid.
function stampSpot(state, cx, cy, radius) {
  for (let y = cy - radius; y <= cy + radius; y += 1) {
    for (let x = cx - radius; x <= cx + radius; x += 1) {
      if ((x - cx) ** 2 + (y - cy) ** 2 > radius * radius) continue;
      const i = ((y + state.height) % state.height) * state.width + ((x + state.width) % state.width);
      state.u[i] = 0.5;
      state.v[i] = 0.5;
    }
  }
}