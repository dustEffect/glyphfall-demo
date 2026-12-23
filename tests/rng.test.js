// mulberry32 contract: seeded, deterministic, floats in [0, 1).
import test from "node:test";
import assert from "node:assert/strict";
import { mulberry32 } from "../src/core/rng.js";

// Golden values from the canonical published mulberry32 reference
// (increment 0x6D2B79F5, shifts 15/7/61/14, divide by 2^32). They pin
// the exact algorithm so a silent swap for another PRNG fails here.
const GOLDEN = {
  0: [0.26642920868471265, 0.0003297457005828619, 0.2232720274478197],
  1: [0.6270739405881613, 0.002735721180215478, 0.5274470399599522],
};

test("mulberry32 returns a generator function", () => {
  assert.equal(typeof mulberry32(1), "function");
});

test("same seed produces the same stream (determinism)", () => {
  const a = mulberry32(42);
  const b = mulberry32(42);
  for (let i = 0; i < 100; i += 1) {
    assert.equal(a(), b(), `sample ${i} differs between equal seeds`);
  }
});

test("different seeds diverge", () => {
  const a = mulberry32(1);
  const b = mulberry32(2);
  let differs = false;
  for (let i = 0; i < 16; i += 1) {
    if (a() !== b()) {
      differs = true;
      break;
    }
  }
  assert.ok(differs, "seeds 1 and 2 produced identical streams");
});

test("every sample stays in [0, 1)", () => {
  const rng = mulberry32(123);
  for (let i = 0; i < 1000; i += 1) {
    const value = rng();
    assert.ok(value >= 0 && value < 1, `sample ${i} out of range: ${value}`);
  }
});

test("stream is not degenerate (mean near 0.5)", () => {
  const rng = mulberry32(7);
  let sum = 0;
  const count = 10000;
  for (let i = 0; i < count; i += 1) {
    sum += rng();
  }
  const mean = sum / count;
  assert.ok(mean > 0.45 && mean < 0.55, `mean ${mean} far from 0.5`);
});

test("matches canonical mulberry32 golden values", () => {
  for (const [seed, expected] of Object.entries(GOLDEN)) {
    const rng = mulberry32(Number(seed));
    expected.forEach((value, i) => {
      assert.equal(rng(), value, `seed ${seed} sample ${i} differs from reference`);
    });
  }
});