// Timeline contract: acts as data over bars 1-60, plus pure time lookups.
// Bar ranges come from the demo spec (acts at bars 1-12, 13-28, 29-44, 45-60).
import test from "node:test";
import assert from "node:assert/strict";
import {
  TIMELINE,
  ACT_BOUNDARY_BARS,
  timeToBar,
  timeToBeat,
  timeToStep16,
  actAtBar,
} from "../src/core/timeline.js";

// Spec: 120 BPM, 4/4, 60 bars = 120 s; a bar is 2 s, a beat 0.5 s, a 16th 0.125 s.
test("timeline holds four acts with the spec bar ranges", () => {
  assert.equal(TIMELINE.length, 4);
  const ranges = TIMELINE.map((act) => [act.startBar, act.endBar]);
  assert.deepEqual(ranges, [
    [1, 12],
    [13, 28],
    [29, 44],
    [45, 60],
  ]);
});

test("timeline entries carry the contract shape (id, scene, transition, cameraPath)", () => {
  for (const act of TIMELINE) {
    assert.equal(typeof act.id, "string");
    assert.ok(act.id.length > 0);
    assert.equal(typeof act.scene, "string");
    assert.ok(act.scene.length > 0);
    assert.equal(typeof act.cameraPath, "string");
    assert.ok(act.cameraPath.length > 0);
    assert.ok(
      act.transition === null || typeof act.transition === "string",
      `transition must be a string or null, got ${act.transition}`,
    );
  }
  // Acts are contiguous and cover the whole piece.
  assert.equal(TIMELINE[0].startBar, 1);
  for (let i = 1; i < TIMELINE.length; i += 1) {
    assert.equal(TIMELINE[i].startBar, TIMELINE[i - 1].endBar + 1);
  }
  assert.equal(TIMELINE[TIMELINE.length - 1].endBar, 60);
  // At least two transition techniques exist across the demo (contract rule).
  const techniques = new Set(
    TIMELINE.map((act) => act.transition).filter((t) => t !== null),
  );
  assert.ok(techniques.size >= 2, `expected >= 2 transition types, got ${techniques.size}`);
});

test("timeline data is frozen", () => {
  assert.ok(Object.isFrozen(TIMELINE));
  for (const act of TIMELINE) {
    assert.ok(Object.isFrozen(act));
  }
});

test("timeToBar maps seconds to 1-based bars and clamps to the piece", () => {
  assert.equal(timeToBar(0), 1);
  assert.equal(timeToBar(1.999), 1);
  assert.equal(timeToBar(2), 2);
  assert.equal(timeToBar(117.999), 59);
  assert.equal(timeToBar(118), 60);
  assert.equal(timeToBar(120), 60, "end of piece clamps to the last bar");
  assert.equal(timeToBar(500), 60, "far past the end clamps to the last bar");
  assert.equal(timeToBar(-5), 1, "before the start clamps to bar 1");
});

test("timeToBeat maps seconds to 1-based beats within the bar", () => {
  assert.equal(timeToBeat(0), 1);
  assert.equal(timeToBeat(0.499), 1);
  assert.equal(timeToBeat(0.5), 2, "a beat is 0.5 s at 120 BPM");
  assert.equal(timeToBeat(1.5), 4);
  assert.equal(timeToBeat(2), 1, "bar 2 starts again at beat 1");
  assert.equal(timeToBeat(119.9), 4);
  assert.equal(timeToBeat(-5), 1, "before the start clamps to beat 1");
  assert.equal(timeToBeat(120), 4, "the end reports the last beat of the last bar");
});

test("timeToStep16 maps seconds to 0-based 16th steps within the bar", () => {
  assert.equal(timeToStep16(0), 0);
  assert.equal(timeToStep16(0.124), 0);
  assert.equal(timeToStep16(0.125), 1, "a 16th is 0.125 s at 120 BPM");
  assert.equal(timeToStep16(0.25), 2);
  assert.equal(timeToStep16(1.875), 15);
  assert.equal(timeToStep16(2), 0, "bar 2 starts again at step 0");
  assert.equal(timeToStep16(-5), 0, "before the start clamps to step 0");
  assert.equal(timeToStep16(120), 15, "the end reports the last step of the last bar");
});

test("actAtBar returns the act covering a bar, including both sides of boundaries", () => {
  assert.equal(actAtBar(1).id, TIMELINE[0].id);
  assert.equal(actAtBar(12).id, TIMELINE[0].id, "bar 12 is inside act 1");
  assert.equal(actAtBar(13).id, TIMELINE[1].id, "bar 13 starts act 2");
  assert.equal(actAtBar(28).id, TIMELINE[1].id);
  assert.equal(actAtBar(29).id, TIMELINE[2].id);
  assert.equal(actAtBar(44).id, TIMELINE[2].id);
  assert.equal(actAtBar(45).id, TIMELINE[3].id);
  assert.equal(actAtBar(60).id, TIMELINE[3].id);
});

test("act boundary bars are 12, 28 and 44, derived from the act map", () => {
  assert.deepEqual(ACT_BOUNDARY_BARS, [12, 28, 44]);
  assert.ok(Object.isFrozen(ACT_BOUNDARY_BARS));
});

test("actAtBar rejects bars outside the piece", () => {
  assert.throws(() => actAtBar(0));
  assert.throws(() => actAtBar(61));
  assert.throws(() => actAtBar(2.5));
});

test("lookups are pure: repeated calls agree", () => {
  for (const t of [0, 0.375, 3.25, 59.9, 120]) {
    assert.equal(timeToBar(t), timeToBar(t));
    assert.equal(timeToBeat(t), timeToBeat(t));
    assert.equal(timeToStep16(t), timeToStep16(t));
  }
});