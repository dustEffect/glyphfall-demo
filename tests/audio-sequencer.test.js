// Pure scheduling math for the audio sequencer: step windows, swing, dropout
// bars, noise-riser gain and the uKick envelope. No Web Audio, no DOM, no
// unseeded randomness -- deterministic and node-testable.
import test from "node:test";
import assert from "node:assert/strict";
import {
  swingOffsetSeconds,
  stepTimeSeconds,
  stepsInWindow,
  isDropoutBar,
  riserGain,
  kickEnvelope,
  createKickEnvelope,
  createAudioFeatures,
  createSequencer,
} from "../src/audio/sequencer.js";

// 16th-note grid at 120 BPM: 16 steps per 2 s bar => 0.125 s per step.
const STEP = 0.125;
const STEPS_PER_BAR = 16;
const EPS = 1e-9;

function near(actual, expected, message) {
  assert.ok(
    Math.abs(actual - expected) < EPS,
    `${message ?? "value"}: expected ${expected}, got ${actual}`,
  );
}

test("swingOffsetSeconds delays only odd 16ths, proportional to the step", () => {
  const swing = 0.33;
  near(swingOffsetSeconds(0, swing, STEP), 0, "even step 0 is straight");
  near(swingOffsetSeconds(2, swing, STEP), 0, "even step 2 is straight");
  near(swingOffsetSeconds(14, swing, STEP), 0, "even step 14 is straight");
  near(swingOffsetSeconds(1, swing, STEP), swing * STEP, "odd step 1 is delayed");
  near(swingOffsetSeconds(15, swing, STEP), swing * STEP, "odd step 15 is delayed");
});

test("swingOffsetSeconds clamps the amount into [0, 0.5] and 0 means straight", () => {
  near(swingOffsetSeconds(1, 0, STEP), 0, "zero swing never offsets");
  near(swingOffsetSeconds(1, 0.9, STEP), 0.5 * STEP, "swing above 0.5 clamps to 0.5");
  near(swingOffsetSeconds(1, -0.5, STEP), 0, "negative swing clamps to 0");
});

test("stepTimeSeconds lays steps on the grid from the start time", () => {
  const base = { startTime: 0, secondsPerStep: STEP, stepsPerBar: STEPS_PER_BAR, swingAmount: 0 };
  near(stepTimeSeconds(0, base), 0, "step 0 is at the start");
  near(stepTimeSeconds(1, base), STEP, "step 1 is one step later");
  near(stepTimeSeconds(16, base), 2.0, "step 16 is one full bar later");
});

test("stepTimeSeconds adds the swing offset to odd steps", () => {
  const base = { startTime: 0, secondsPerStep: STEP, stepsPerBar: STEPS_PER_BAR, swingAmount: 0.5 };
  near(stepTimeSeconds(0, base), 0, "even step stays on the grid");
  near(stepTimeSeconds(1, base), STEP + 0.5 * STEP, "odd step is pushed by the swing");
  near(stepTimeSeconds(2, base), 2 * STEP, "next even step stays on the grid");
});

test("stepsInWindow returns exactly the steps whose time has entered the lookahead", () => {
  const win = {
    startTime: 0,
    secondsPerStep: STEP,
    stepsPerBar: STEPS_PER_BAR,
    swingAmount: 0,
    lookaheadSeconds: 0.1,
    totalSteps: 960,
  };
  // horizon = 0.10: only step 0 (t=0) is due; step 1 (t=0.125) is not.
  assert.deepEqual(stepsInWindow({ ...win, currentTime: 0, nextStepIndex: 0 }), [0]);
  // horizon = 0.15: steps 0 and 1 are due.
  assert.deepEqual(stepsInWindow({ ...win, currentTime: 0.05, nextStepIndex: 0 }), [0, 1]);
  // already-scheduled steps are not re-emitted.
  assert.deepEqual(stepsInWindow({ ...win, currentTime: 0.05, nextStepIndex: 2 }), []);
  // horizon = 1.10 from step 8: only step 8 (t=1.0) is due.
  assert.deepEqual(stepsInWindow({ ...win, currentTime: 1.0, nextStepIndex: 8 }), [8]);
});

test("stepsInWindow never emits past the last step of the timeline", () => {
  const win = {
    startTime: 0,
    secondsPerStep: STEP,
    stepsPerBar: STEPS_PER_BAR,
    swingAmount: 0,
    lookaheadSeconds: 0.2,
    totalSteps: 2,
  };
  assert.deepEqual(stepsInWindow({ ...win, currentTime: 0, nextStepIndex: 0 }), [0, 1]);
  assert.deepEqual(stepsInWindow({ ...win, currentTime: 0, nextStepIndex: 2 }), []);
});

test("isDropoutBar flags the bar right before each drop, using the config drop bars", () => {
  // config DROP_BARS = [13, 29, 45]; the dropout bar is the one before each.
  assert.equal(isDropoutBar(12), true);
  assert.equal(isDropoutBar(28), true);
  assert.equal(isDropoutBar(44), true);
  assert.equal(isDropoutBar(13), false, "the drop bar itself is not a dropout");
  assert.equal(isDropoutBar(1), false);
  assert.equal(isDropoutBar(11), false);
});

test("isDropoutBar honours an explicit drop-bar list", () => {
  assert.equal(isDropoutBar(7, [8]), true);
  assert.equal(isDropoutBar(7, [9]), false);
  assert.equal(isDropoutBar(8, [8]), false);
});

test("riserGain is a bounded, monotonic ease-in from 0 to 1", () => {
  near(riserGain(0), 0, "riser starts silent");
  near(riserGain(1), 1, "riser peaks at the drop");
  near(riserGain(0.5), 0.25, "quadratic ease-in is a quarter at the midpoint");
  assert.ok(riserGain(0.2) < riserGain(0.5), "riser rises");
  assert.ok(riserGain(0.5) < riserGain(0.8), "riser keeps rising");
  near(riserGain(-0.5), 0, "progress below 0 clamps to 0");
  near(riserGain(1.5), 1, "progress above 1 clamps to 1");
});

test("kickEnvelope decays exponentially from 1 with a 0.25 s time constant", () => {
  near(kickEnvelope(0, 0.25), 1, "kick peaks at 1 on trigger");
  near(kickEnvelope(0.25, 0.25), Math.exp(-1), "one time constant later it is 1/e");
  assert.ok(kickEnvelope(0) > kickEnvelope(0.1), "envelope falls");
  assert.ok(kickEnvelope(0.1) > kickEnvelope(0.3), "envelope keeps falling");
  assert.ok(kickEnvelope(10, 0.25) < 1e-6, "envelope vanishes well after the decay");
  assert.ok(kickEnvelope(0.05, 0.25) > 0 && kickEnvelope(0.05, 0.25) <= 1, "stays within (0, 1]");
});

test("createKickEnvelope tracks a trigger time and reports the shared uKick value", () => {
  const env = createKickEnvelope(0.25);
  near(env.valueAt(0), 0, "silent before the first kick");
  env.trigger(1.0);
  near(env.valueAt(1.0), 1, "uKick is 1 at the kick");
  near(env.valueAt(1.25), Math.exp(-1), "uKick decays one constant after the kick");
  assert.ok(env.valueAt(3.0) < 1e-3, "uKick is effectively zero a couple of seconds after the kick");
});

test("createAudioFeatures returns the in-place bridge object with neutral defaults", () => {
  const features = createAudioFeatures();
  assert.deepEqual(Object.keys(features).sort(), ["bar", "beat", "high", "kick", "low", "mid", "step"]);
  near(features.low, 0);
  near(features.mid, 0);
  near(features.high, 0);
  near(features.kick, 0);
  assert.equal(features.bar, 1, "bar is 1-based");
  assert.equal(features.beat, 0);
  assert.equal(features.step, 0);
});

test("createSequencer rebase jumps the grid forward while steps stay on the original bar grid", async () => {
  // The skip wiring (T11) rebases the music so it stays locked to the
  // timeline: after rebase(delta) the next step sounds at the new origin and
  // keeps its original bar/step identity. A plain object stands in for the
  // AudioContext (only currentTime is read), so this stays node-testable.
  const seen = [];
  const fakeContext = { currentTime: 0 };
  const sequencer = createSequencer({
    audioContext: fakeContext,
    onStep: (bar, beat, step16, timeSeconds) => seen.push({ bar, beat, step16, timeSeconds }),
  });
  sequencer.start();
  try {
    await new Promise((resolve) => setTimeout(resolve, 100)); // a few 25 ms ticks
    assert.equal(seen.length, 1, "only step 0 is inside the first 100 ms window");
    assert.equal(seen[0].bar, 1);
    sequencer.rebase(4); // jump 4 s = 2 bars = 32 steps forward
    fakeContext.currentTime = 0.05;
    seen.length = 0;
    await new Promise((resolve) => setTimeout(resolve, 100));
  } finally {
    sequencer.stop(); // never leak the lookahead timer, even when an assertion fails
  }
  assert.ok(seen.length > 0, "steps schedule after the rebase");
  assert.equal(seen[0].bar, 3, "the music jumped to bar 3 on the original grid");
  assert.equal(seen[0].step16, 0);
  assert.ok(seen[0].timeSeconds >= 0 && seen[0].timeSeconds < 0.2, `the step sounds near the new origin, got ${seen[0].timeSeconds}`);
});