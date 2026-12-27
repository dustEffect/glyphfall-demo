// Act 4 pure logic: the CPU-step seed field, the act parameter mapping, the
// living-skin palette coefficients and the scene contract shape. Pure logic
// only: no DOM, no three, runs under node --test.
import test from "node:test";
import assert from "node:assert/strict";
import { mulberry32 } from "../src/core/rng.js";
import { GRAY_SCOTT_DEFAULTS } from "../src/core/fields.js";
import {
  SIM_SIZE,
  SIM_ITERATIONS,
  buildSeedField,
  grayScottParamsAt,
  livingSkinPaletteCoefficients,
} from "../src/scenes/act4-physics.js";
import { createRegistry } from "../src/core/registry.js";
import { createAct4Scene } from "../src/scenes/act4-grayscott.js";

test("simulation constants match the spec numbers", () => {
  assert.equal(SIM_SIZE, 512); // spec: 512x512 GPU grid
  assert.equal(SIM_ITERATIONS, 12); // spec: 12 iterations per frame
});

test("the seed field is size x size and stays bounded after warmup", () => {
  const field = buildSeedField({ size: 64, spots: 5, spotRadius: 2, warmupSteps: 32 }, mulberry32(3));
  assert.equal(field.u.length, 64 * 64);
  assert.equal(field.v.length, 64 * 64);
  for (let i = 0; i < field.u.length; i += 1) {
    assert.ok(Number.isFinite(field.u[i]) && field.u[i] >= 0 && field.u[i] <= 1, `u out of bounds: ${field.u[i]}`);
    assert.ok(Number.isFinite(field.v[i]) && field.v[i] >= 0 && field.v[i] <= 1, `v out of bounds: ${field.v[i]}`);
  }
});

test("the seed field is deterministic per seed and diverges across seeds", () => {
  const params = { size: 48, spots: 4, spotRadius: 2, warmupSteps: 24 };
  const a = buildSeedField(params, mulberry32(9));
  const b = buildSeedField(params, mulberry32(9));
  const c = buildSeedField(params, mulberry32(10));
  assert.deepEqual(a.u, b.u);
  assert.deepEqual(a.v, b.v);
  assert.notDeepEqual(a.v, c.v);
});

test("the seed field holds a living pattern: some activity, not saturated", () => {
  const size = 64;
  const field = buildSeedField({ size, spots: 5, spotRadius: 2, warmupSteps: 32 }, mulberry32(4));
  let active = 0;
  for (const value of field.v) {
    if (value > 0.1) active += 1;
  }
  assert.ok(active > 0, "the warmup erased every seed");
  assert.ok(active < size * size, "the field saturated; the seed is not a pattern");
});

test("buildSeedField rejects a non-positive or fractional size", () => {
  assert.throws(() => buildSeedField({ size: 0 }, mulberry32(1)));
  assert.throws(() => buildSeedField({ size: 12.5 }, mulberry32(1)));
});

test("parameter mapping anchors the act start to the CPU defaults", () => {
  const start = grayScottParamsAt(0, 0);
  assert.equal(start.feed, GRAY_SCOTT_DEFAULTS.feed);
  assert.equal(start.kill, GRAY_SCOTT_DEFAULTS.kill);
});

test("feed and kill drift upward as the act progresses", () => {
  let prevFeed = -Infinity;
  let prevKill = -Infinity;
  for (const progress of [0, 0.25, 0.5, 0.75, 1]) {
    const { feed, kill } = grayScottParamsAt(progress, 0);
    assert.ok(feed > prevFeed, `feed not increasing at progress ${progress}`);
    assert.ok(kill > prevKill, `kill not increasing at progress ${progress}`);
    prevFeed = feed;
    prevKill = kill;
  }
});

test("the kick lifts feed at equal progress and leaves kill alone", () => {
  const calm = grayScottParamsAt(0.5, 0);
  const hit = grayScottParamsAt(0.5, 1);
  assert.ok(hit.feed > calm.feed, "kick did not lift feed");
  assert.equal(hit.kill, calm.kill);
});

test("mapped parameters stay inside the alive Gray-Scott region", () => {
  // Classic self-replicating window: feed in (0.02, 0.07], kill in (0.045, 0.065].
  // Outside it the pattern dies out or floods; the mapping must never leave it.
  for (const progress of [0, 0.33, 0.66, 1]) {
    for (const kick of [0, 0.5, 1]) {
      const { feed, kill } = grayScottParamsAt(progress, kick);
      assert.ok(feed > 0.02 && feed <= 0.07, `feed out of alive region: ${feed}`);
      assert.ok(kill > 0.045 && kill <= 0.065, `kill out of alive region: ${kill}`);
    }
  }
});

test("out-of-range progress and kick are clamped to the endpoints", () => {
  assert.deepEqual(grayScottParamsAt(-0.5, -0.5), grayScottParamsAt(0, 0));
  assert.deepEqual(grayScottParamsAt(1.5, 1.5), grayScottParamsAt(1, 1));
});

// Independent golden values: linear-light RGB of PALETTE.ink / signal / paper
// (IEC 61966-2-1 sRGB -> linear), computed separately from the helper so the
// solve is checked against literals, not against its own conversion.
const LINEAR_INK = [0.004025, 0.004025, 0.004777];
const LINEAR_SIGNAL = [1.0, 0.043735, 0.013702];
const LINEAR_PAPER = [0.814847, 0.775822, 0.686685];

function cosineChannel(coefficients, t, channel) {
  const tau = 2 * Math.PI;
  return (
    coefficients.a[channel] +
    coefficients.b[channel] * Math.cos(tau * (coefficients.c * t + coefficients.d[channel]))
  );
}

test("the living-skin coefficients are a bounded, non-flat ramp", () => {
  const coefficients = livingSkinPaletteCoefficients();
  assert.ok(coefficients.c > 0 && coefficients.c <= 1, `c out of range: ${coefficients.c}`);
  for (let channel = 0; channel < 3; channel += 1) {
    assert.ok(Number.isFinite(coefficients.a[channel]), `a[${channel}] not finite`);
    assert.ok(Number.isFinite(coefficients.b[channel]), `b[${channel}] not finite`);
    assert.ok(Number.isFinite(coefficients.d[channel]), `d[${channel}] not finite`);
    assert.ok(coefficients.b[channel] > 0, `b[${channel}] is flat; the ramp would be constant`);
  }
});

test("the living-skin ramp hits ink, signal and paper at t = 0, 0.5, 1", () => {
  const coefficients = livingSkinPaletteCoefficients();
  const stops = [
    { t: 0, linear: LINEAR_INK },
    { t: 0.5, linear: LINEAR_SIGNAL },
    { t: 1, linear: LINEAR_PAPER },
  ];
  for (const { t, linear } of stops) {
    for (let channel = 0; channel < 3; channel += 1) {
      const value = cosineChannel(coefficients, t, channel);
      assert.ok(
        Math.abs(value - linear[channel]) < 1e-4,
        `channel ${channel} at t=${t}: got ${value}, want ${linear[channel]}`
      );
    }
  }
});

test("the act4 scene honors the scene contract and registers", () => {
  // three is injected and only touched inside init(), so a placeholder is
  // enough to inspect the contract shape under node (the run has no node_modules).
  const scene = createAct4Scene({});
  assert.equal(scene.id, "act4");
  for (const method of ["init", "update", "render", "resize", "dispose"]) {
    assert.equal(typeof scene[method], "function", `${method} is missing`);
  }
  const registry = createRegistry();
  assert.equal(registry.registerScene(scene), scene);
});