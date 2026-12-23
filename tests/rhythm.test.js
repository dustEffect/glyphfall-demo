// Rhythm contract: Bjorklund Euclidean patterns (spec: hats E(7,16),
// perc E(5,16)) and 16th-step swing. Golden patterns are the maximally
// even distributions; the invariant sweep pins Euclidean-ness itself.
import test from "node:test";
import assert from "node:assert/strict";
import { bjorklund, HAT_PATTERN, PERC_PATTERN, swungStepPosition } from "../src/core/rhythm.js";

test("degenerate patterns: no pulses, all pulses, single pulse", () => {
  assert.deepEqual(bjorklund(0, 4), [0, 0, 0, 0]);
  assert.deepEqual(bjorklund(0, 0), []);
  assert.deepEqual(bjorklund(4, 4), [1, 1, 1, 1]);
  assert.deepEqual(bjorklund(1, 4), [1, 0, 0, 0]);
});

test("canonical small Euclidean patterns", () => {
  // E(2,5) and E(3,4): the textbook Euclidean rhythms.
  assert.deepEqual(bjorklund(2, 5), [1, 0, 1, 0, 0]);
  assert.deepEqual(bjorklund(3, 4), [1, 1, 1, 0]);
});

test("the demo's rhythms: hats E(7,16) and perc E(5,16) (spec)", () => {
  assert.deepEqual(bjorklund(7, 16), [1, 0, 0, 1, 0, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0]);
  assert.deepEqual(bjorklund(5, 16), [1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 0]);
});

test("Euclidean invariant: cyclic gaps take at most two values differing by 1", () => {
  for (let steps = 8; steps <= 16; steps += 1) {
    for (let pulses = 0; pulses <= steps; pulses += 1) {
      const pattern = bjorklund(pulses, steps);
      assert.equal(pattern.length, steps, `E(${pulses},${steps}) length`);
      assert.equal(
        pattern.reduce((sum, hit) => sum + hit, 0),
        pulses,
        `E(${pulses},${steps}) pulse count`,
      );
      for (const value of pattern) {
        assert.ok(value === 0 || value === 1, `E(${pulses},${steps}) has non 0/1 value ${value}`);
      }
      if (pulses === 0 || pulses === steps) {
        continue;
      }
      const onsets = [];
      pattern.forEach((value, index) => {
        if (value === 1) onsets.push(index);
      });
      const gaps = onsets.map((onset, i) => {
        const next = onsets[(i + 1) % onsets.length];
        return i + 1 < onsets.length ? next - onset : steps - onset + next;
      });
      const distinct = new Set(gaps);
      assert.ok(
        distinct.size <= 2,
        `E(${pulses},${steps}): gaps ${gaps.join(",")} have ${distinct.size} distinct values`,
      );
      assert.ok(
        Math.max(...gaps) - Math.min(...gaps) <= 1,
        `E(${pulses},${steps}): gaps ${gaps.join(",")} differ by more than 1`,
      );
    }
  }
});

test("patterns are deterministic", () => {
  assert.deepEqual(bjorklund(7, 16), bjorklund(7, 16));
  assert.deepEqual(bjorklund(5, 16), bjorklund(5, 16));
});

test("invalid generator arguments are rejected", () => {
  assert.throws(() => bjorklund(17, 16), "more pulses than steps");
  assert.throws(() => bjorklund(-1, 4), "negative pulses");
  assert.throws(() => bjorklund(1.5, 4), "fractional pulses");
  assert.throws(() => bjorklund(4, 2.5), "fractional steps");
  assert.throws(() => bjorklund("7", 16), "non-numeric pulses");
});

test("named patterns expose the spec rhythms as frozen data", () => {
  assert.deepEqual(HAT_PATTERN, bjorklund(7, 16));
  assert.deepEqual(PERC_PATTERN, bjorklund(5, 16));
  assert.equal(HAT_PATTERN.length, 16);
  assert.equal(PERC_PATTERN.length, 16);
  assert.equal(HAT_PATTERN.reduce((sum, hit) => sum + hit, 0), 7);
  assert.equal(PERC_PATTERN.reduce((sum, hit) => sum + hit, 0), 5);
  assert.ok(Object.isFrozen(HAT_PATTERN));
  assert.ok(Object.isFrozen(PERC_PATTERN));
});

test("swing keeps even steps on the grid and delays odd steps", () => {
  assert.equal(swungStepPosition(0, 0.5), 0);
  assert.equal(swungStepPosition(2, 0.5), 2);
  assert.equal(swungStepPosition(14, 0.5), 14);
  assert.equal(swungStepPosition(1, 0.5), 1.5);
  assert.equal(swungStepPosition(15, 0.5), 15.5);
  assert.equal(swungStepPosition(1, 0), 1, "zero swing is the straight grid");
  assert.equal(swungStepPosition(1, 1), 2, "full swing lands the odd step on the next even step");
  assert.equal(swungStepPosition(15, 1), 16);
});

test("swing never inverts step order within a bar", () => {
  for (const swing of [0, 0.25, 0.5, 0.75, 1]) {
    let previous = -1;
    for (let step = 0; step < 16; step += 1) {
      const position = swungStepPosition(step, swing);
      assert.ok(position >= step - 1e-12, `step ${step} moved before its grid slot`);
      assert.ok(position >= previous - 1e-12, `step ${step} inverted after step ${step - 1}`);
      previous = position;
    }
  }
});

test("invalid swing arguments are rejected", () => {
  assert.throws(() => swungStepPosition(-1, 0.5), "negative step");
  assert.throws(() => swungStepPosition(16, 0.5), "step past the bar");
  assert.throws(() => swungStepPosition(1.5, 0.5), "fractional step");
  assert.throws(() => swungStepPosition(1, -0.1), "negative swing");
  assert.throws(() => swungStepPosition(1, 1.1), "swing past maximum");
  assert.throws(() => swungStepPosition(1, "0.5"), "non-numeric swing");
});