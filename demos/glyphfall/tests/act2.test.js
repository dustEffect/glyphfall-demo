// Act 2 pure helpers: Mandelbulb power curve and camera fly-in path.
// Pure logic only: no DOM, no three, runs under node --test.
import test from "node:test";
import assert from "node:assert/strict";
import {
  mandelbulbPowerAt,
  flyInDistanceAt,
  flyInFovAt,
  createAct2Scene,
  POWER_START,
  POWER_END,
  CAMERA_DISTANCE_START,
  CAMERA_DISTANCE_END,
  CAMERA_FOV_START,
  CAMERA_FOV_END,
} from "../src/scenes/act2-mandelbulb.js";
import { TIMELINE } from "../src/core/timeline.js";

// Golden easing pin: easeInOutCubic(0.25) = 4 * 0.25^3 = 0.0625, so the
// power at quarter act is 8 + (3.2 - 8) * 0.0625 = 7.7. Pinning one golden
// value documents the curve choice; a silent easing swap fails here.
const GOLDEN_POWER_AT_QUARTER = 7.7;

test("power curve: endpoints match the spec morph 8 -> 3.2", () => {
  assert.equal(POWER_START, 8);
  assert.equal(POWER_END, 3.2);
  assert.equal(mandelbulbPowerAt(0), POWER_START);
  assert.equal(mandelbulbPowerAt(1), POWER_END);
});

test("power curve: eased, non-increasing, midpoint is the exact middle", () => {
  const mid = mandelbulbPowerAt(0.5);
  assert.ok(Math.abs(mid - (POWER_START + POWER_END) / 2) < 1e-12, `mid ${mid}`);
  let previous = POWER_START;
  for (let i = 0; i <= 100; i += 1) {
    const value = mandelbulbPowerAt(i / 100);
    assert.ok(value <= previous + 1e-12, `not non-increasing at ${i / 100}: ${value}`);
    assert.ok(value >= POWER_END - 1e-12 && value <= POWER_START + 1e-12, `out of range: ${value}`);
    previous = value;
  }
  assert.ok(mandelbulbPowerAt(0.25) > mandelbulbPowerAt(0.5), "first half must drop");
  assert.ok(mandelbulbPowerAt(0.5) > mandelbulbPowerAt(0.75), "second half must drop");
});

test("power curve: golden easing value and clamping outside [0, 1]", () => {
  assert.ok(Math.abs(mandelbulbPowerAt(0.25) - GOLDEN_POWER_AT_QUARTER) < 1e-12);
  assert.equal(mandelbulbPowerAt(-1), POWER_START);
  assert.equal(mandelbulbPowerAt(2), POWER_END);
});

test("camera distance: strictly decreasing fly-in, endpoints and clamping", () => {
  assert.ok(Math.abs(flyInDistanceAt(0) - CAMERA_DISTANCE_START) < 1e-12);
  // Eased lerp lands on the endpoint within floating-point noise.
  assert.ok(Math.abs(flyInDistanceAt(1) - CAMERA_DISTANCE_END) < 1e-12);
  let previous = flyInDistanceAt(0);
  for (let i = 1; i <= 100; i += 1) {
    const value = flyInDistanceAt(i / 100);
    assert.ok(value < previous, `not strictly decreasing at ${i / 100}: ${value}`);
    assert.ok(value > CAMERA_DISTANCE_END - 1e-12, `below end distance: ${value}`);
    previous = value;
  }
  assert.ok(Math.abs(flyInDistanceAt(-0.5) - CAMERA_DISTANCE_START) < 1e-12);
  assert.ok(Math.abs(flyInDistanceAt(1.5) - CAMERA_DISTANCE_END) < 1e-12);
});

test("camera FOV: strictly increasing dynamic FOV in degrees, clamping", () => {
  assert.ok(Math.abs(flyInFovAt(0) - CAMERA_FOV_START) < 1e-12);
  assert.ok(Math.abs(flyInFovAt(1) - CAMERA_FOV_END) < 1e-12);
  assert.ok(CAMERA_FOV_END > CAMERA_FOV_START, "FOV must widen during the dive");
  let previous = flyInFovAt(0);
  for (let i = 1; i <= 100; i += 1) {
    const value = flyInFovAt(i / 100);
    assert.ok(value > previous, `not strictly increasing at ${i / 100}: ${value}`);
    previous = value;
  }
  assert.ok(Math.abs(flyInFovAt(-0.5) - CAMERA_FOV_START) < 1e-12);
  assert.ok(Math.abs(flyInFovAt(1.5) - CAMERA_FOV_END) < 1e-12);
});

test("camera path: helpers share the eased midpoint (symmetric ease)", () => {
  assert.ok(
    Math.abs(flyInDistanceAt(0.5) - (CAMERA_DISTANCE_START + CAMERA_DISTANCE_END) / 2) < 1e-12,
  );
  assert.ok(Math.abs(flyInFovAt(0.5) - (CAMERA_FOV_START + CAMERA_FOV_END) / 2) < 1e-12);
});

test("scene: createAct2Scene({}) honors the scene contract shape", () => {
  // three is injected, never touched at creation time: an empty object works.
  const scene = createAct2Scene({});
  assert.equal(scene.id, "act2");
  for (const method of ["init", "update", "render", "resize", "dispose"]) {
    assert.equal(typeof scene[method], "function", `missing ${method}()`);
  }
});

test("scene: id matches a timeline entry (wiring invariant)", () => {
  const scene = createAct2Scene({});
  const entry = TIMELINE.find((item) => item.scene === scene.id);
  assert.ok(entry, `no timeline entry references scene "${scene.id}"`);
  assert.equal(entry.id, "act2");
  assert.ok(entry.startBar < entry.endBar, "act 2 must span bars");
});