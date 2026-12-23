// Gray-Scott and noise volume contract: deterministic bounded stepping,
// seeded structured volume generation.
import test from "node:test";
import assert from "node:assert/strict";
import {
  GRAY_SCOTT_DEFAULTS,
  grayScottStep,
  createNoiseVolume,
} from "../src/core/fields.js";
import { mulberry32 } from "../src/core/rng.js";

function makeState(width, height) {
  const size = width * height;
  return {
    width,
    height,
    u: new Float32Array(size).fill(1),
    v: new Float32Array(size),
  };
}

function seedSpot(state, cx, cy, radius) {
  for (let y = cy - radius; y <= cy + radius; y += 1) {
    for (let x = cx - radius; x <= cx + radius; x += 1) {
      const i =
        ((y + state.height) % state.height) * state.width +
        ((x + state.width) % state.width);
      state.u[i] = 0.5;
      state.v[i] = 0.5;
    }
  }
}

function countActive(field, threshold) {
  let count = 0;
  for (const value of field) {
    if (value > threshold) {
      count += 1;
    }
  }
  return count;
}

test("the uniform state u=1, v=0 is a fixed point of the step", () => {
  const state = makeState(16, 16);
  const out = { u: new Float32Array(256), v: new Float32Array(256) };
  grayScottStep(state, GRAY_SCOTT_DEFAULTS, out);
  for (let i = 0; i < 256; i += 1) {
    assert.ok(Math.abs(out.u[i] - 1) < 1e-12, `u drifted: ${out.u[i]}`);
    assert.equal(out.v[i], 0);
  }
});

test("the step is deterministic for equal inputs", () => {
  const run = () => {
    const state = makeState(24, 24);
    seedSpot(state, 12, 12, 2);
    const out = { u: new Float32Array(576), v: new Float32Array(576) };
    grayScottStep(state, GRAY_SCOTT_DEFAULTS, out);
    return out;
  };
  assert.deepEqual(run().u, run().u);
  assert.deepEqual(run().v, run().v);
});

test("seeded spots survive, spread and stay bounded", () => {
  const width = 48;
  const height = 48;
  const state = makeState(width, height);
  const rng = mulberry32(11);
  for (let s = 0; s < 4; s += 1) {
    seedSpot(state, Math.floor(rng() * width), Math.floor(rng() * height), 2);
  }
  const seedActive = countActive(state.v, 0.1);
  const scratch = {
    u: new Float32Array(width * height),
    v: new Float32Array(width * height),
  };
  for (let step = 0; step < 200; step += 1) {
    grayScottStep(state, GRAY_SCOTT_DEFAULTS, scratch);
    const tu = state.u;
    state.u = scratch.u;
    scratch.u = tu;
    const tv = state.v;
    state.v = scratch.v;
    scratch.v = tv;
  }
  for (let i = 0; i < state.u.length; i += 1) {
    assert.ok(
      Number.isFinite(state.u[i]) && state.u[i] >= 0 && state.u[i] <= 1,
      `u out of bounds: ${state.u[i]}`,
    );
    assert.ok(
      Number.isFinite(state.v[i]) && state.v[i] >= 0 && state.v[i] <= 1,
      `v out of bounds: ${state.v[i]}`,
    );
  }
  const finalActive = countActive(state.v, 0.1);
  assert.ok(
    finalActive > seedActive,
    `pattern did not spread: ${seedActive} -> ${finalActive}`,
  );
});

test("diffusion wraps across the periodic boundary", () => {
  const state = makeState(16, 16);
  state.u.fill(0);
  state.u[0] = 1; // single spike at the corner; v stays 0
  const params = { ...GRAY_SCOTT_DEFAULTS, feed: 0, kill: 0 }; // pure diffusion
  const out = { u: new Float32Array(256), v: new Float32Array(256) };
  grayScottStep(state, params, out);
  assert.ok(out.u[1] > 0, "the spike did not wrap to the row neighbor");
  assert.ok(out.u[255] > 0, "the spike did not wrap to the opposite corner");
});

test("the noise volume is 32^3 floats in [0, 1]", () => {
  const volume = createNoiseVolume({}, mulberry32(5));
  assert.equal(volume.length, 32 ** 3);
  for (const value of volume) {
    assert.ok(value >= 0 && value <= 1, `value out of range: ${value}`);
  }
});

test("the noise volume is deterministic per seed", () => {
  const a = createNoiseVolume({}, mulberry32(5));
  const b = createNoiseVolume({}, mulberry32(5));
  const c = createNoiseVolume({}, mulberry32(6));
  assert.deepEqual(a, b);
  assert.notDeepEqual(a, c);
});

test("the noise volume is structured, not white noise, and tiles smoothly", () => {
  const size = 32;
  const volume = createNoiseVolume({}, mulberry32(5));
  const at = (x, y, z) => volume[(z * size + y) * size + x];
  let maxStep = 0;
  let sum = 0;
  for (let z = 0; z < size; z += 1) {
    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1) {
        const value = at(x, y, z);
        sum += value;
        // Axis neighbors wrap, so the check also covers the periodic seams.
        maxStep = Math.max(maxStep, Math.abs(at((x + 1) % size, y, z) - value));
        maxStep = Math.max(maxStep, Math.abs(at(x, (y + 1) % size, z) - value));
        maxStep = Math.max(maxStep, Math.abs(at(x, y, (z + 1) % size) - value));
      }
    }
  }
  const mean = sum / volume.length;
  assert.ok(maxStep < 0.5, `adjacent samples jump too far: ${maxStep} (white-noise signature)`);
  assert.ok(Math.abs(mean - 0.5) < 0.1, `mean ${mean} far from 0.5`);
});