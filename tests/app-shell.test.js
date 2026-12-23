// T11 pure app-shell logic: the resolution auto-scaler rule and the __DEMO__
// counts assembly (ticket contract). Frame deltas use 1/64 s so the sustain
// windows sum exactly in binary floating point.
import test from "node:test";
import assert from "node:assert/strict";
import { createResolutionScaler, effectivePixelRatio, RESOLUTION_SCALER } from "../src/ui/hud.js";
import { assembleCounts, createDebug } from "../src/app/debug.js";
import { createSceneManager } from "../src/app/scene-manager.js";

const FRAME = 1 / 64; // exact binary fraction: 64 frames sum to exactly 1 s

test("scaler starts at full scale and holds on fast frames below the sustain", () => {
  const scaler = createResolutionScaler();
  assert.equal(scaler.scale, 1);
  for (let i = 0; i < 128; i += 1) {
    assert.equal(scaler.observe(10, FRAME), false);
  }
  assert.equal(scaler.scale, 1);
});

test("frames over 22 ms step the scale down by 0.1 after a 1 s sustain", () => {
  const scaler = createResolutionScaler();
  for (let i = 0; i < 63; i += 1) {
    assert.equal(scaler.observe(25, FRAME), false, `unexpected change at frame ${i}`);
  }
  assert.equal(scaler.observe(25, FRAME), true, "the 64th slow frame completes the 1 s window");
  assert.ok(Math.abs(scaler.scale - 0.9) < 1e-12, `expected 0.9, got ${scaler.scale}`);
});

test("sustained slow frames bottom out at the 0.6 floor and stop changing", () => {
  const scaler = createResolutionScaler();
  for (let i = 0; i < 64 * 7; i += 1) {
    scaler.observe(25, FRAME);
  }
  assert.equal(scaler.scale, RESOLUTION_SCALER.minScale);
  assert.equal(scaler.observe(25, FRAME), false);
  assert.equal(scaler.scale, RESOLUTION_SCALER.minScale);
});

test("frames under 14 ms step the scale up after a 3 s sustain, capped at 1", () => {
  const scaler = createResolutionScaler();
  for (let i = 0; i < 64; i += 1) {
    scaler.observe(25, FRAME); // down one step to 0.9
  }
  assert.ok(Math.abs(scaler.scale - 0.9) < 1e-12);
  for (let i = 0; i < 191; i += 1) {
    assert.equal(scaler.observe(10, FRAME), false);
  }
  assert.equal(scaler.observe(10, FRAME), true, "the 192nd fast frame completes the 3 s window");
  assert.ok(Math.abs(scaler.scale - 1) < 1e-12, `expected 1, got ${scaler.scale}`);
  assert.equal(scaler.observe(10, FRAME), false, "the scale is capped at the maximum");
});

test("a neutral frame resets both sustain windows", () => {
  const scaler = createResolutionScaler();
  for (let i = 0; i < 56; i += 1) {
    scaler.observe(25, FRAME); // 0.875 s of slow frames
  }
  scaler.observe(18, FRAME); // neutral frame: resets the window
  for (let i = 0; i < 56; i += 1) {
    scaler.observe(25, FRAME); // 0.875 s again, below the sustain
  }
  assert.equal(scaler.scale, 1, "two sub-second slow windows must not reduce the scale");
});

test("effective pixel ratio caps the device ratio at 2 and applies the scale", () => {
  assert.equal(effectivePixelRatio(3, 1), 2);
  assert.equal(effectivePixelRatio(1, 1), 1);
  assert.ok(Math.abs(effectivePixelRatio(1.5, 0.6) - 0.9) < 1e-12);
});

test("assembleCounts produces the __DEMO__ counts contract shape", () => {
  const counts = assembleCounts({
    instances: 400,
    particles: 500000,
    drawCalls: 23,
    triangles: 1500,
    textures: 11,
    geometries: 9,
    textureSets: 5,
    simulationStages: 4,
  });
  assert.deepEqual(Object.keys(counts), [
    "particles",
    "instances",
    "drawCalls",
    "triangles",
    "textures",
    "geometries",
    "textureSets",
    "simulationStages",
  ]);
  assert.equal(counts.particles, 500000);
  assert.equal(counts.instances, 400);
  assert.equal(counts.drawCalls, 23);
  assert.equal(counts.triangles, 1500);
  assert.equal(counts.textures, 11);
  assert.equal(counts.geometries, 9);
  assert.equal(counts.textureSets, 5);
  assert.equal(counts.simulationStages, 4);
});

test("assembleCounts reflects an auto-reduced particle count as-is", () => {
  const counts = assembleCounts({
    instances: 400,
    particles: 62500,
    drawCalls: 18,
    triangles: 0,
    textures: 9,
    geometries: 7,
    textureSets: 5,
    simulationStages: 4,
  });
  assert.equal(counts.particles, 62500);
});

// --- scene manager: transition windows, act lookups and the error boundary ---

// A minimal scene honoring the contract, recording every call.
function fakeScene(id, behavior = {}) {
  const calls = { init: 0, update: 0, render: 0, resize: 0, dispose: 0 };
  return {
    id,
    calls,
    async init() {
      calls.init += 1;
      if (behavior.initThrows) throw new Error(`${id} init failed`);
    },
    update() {
      calls.update += 1;
      if (behavior.updateThrows) throw new Error(`${id} update failed`);
    },
    render() {
      calls.render += 1;
      if (behavior.renderThrows) throw new Error(`${id} render failed`);
    },
    resize() {
      calls.resize += 1;
    },
    dispose() {
      calls.dispose += 1;
    },
  };
}

// A minimal transition rig recording seeds and mixes.
function fakeRig() {
  return {
    seeds: 0,
    mixes: [],
    targetA: { texture: { id: "A" } },
    targetB: { texture: { id: "B" } },
    seedInk() {
      this.seeds += 1;
    },
    mix(_renderer, technique, progress, from, to, out) {
      this.mixes.push({ technique, progress, from, to, out });
    },
    resize() {},
  };
}

function managerWith(scenes) {
  const errors = [];
  const rig = fakeRig();
  const registry = {
    registerScene() {},
    getScene(id) {
      return scenes.find((scene) => scene.id === id) ?? null;
    },
    listScenes() {
      return scenes;
    },
    track(resource) {
      return resource;
    },
    disposeAll() {},
  };
  const manager = createSceneManager({ registry, rig, onError: (error) => errors.push(error) });
  return { manager, rig, errors };
}

test("the manager derives bar, beat and step in place from the piece clock", () => {
  const act1 = fakeScene("act1");
  const act2 = fakeScene("act2");
  const { manager } = managerWith([act1, act2]);
  const frame = { time: 25, audio: { bar: 0, beat: 0, step: 0 }, width: 1280, height: 720 };
  manager.update(frame);
  assert.equal(frame.audio.bar, 13, "25 s is bar 13 (bars are 1-based)");
  assert.equal(frame.audio.beat, 2, "beat is 0-based within the bar: 25 s is 1 s into bar 13");
  assert.equal(frame.audio.step, 8, "step is 0-based within the bar: 25 s is step 8");
});

test("the manager opens a 1 s transition window around each act boundary", () => {
  const act1 = fakeScene("act1");
  const act2 = fakeScene("act2");
  const { manager, rig } = managerWith([act1, act2]);
  // Act 1 ends at bar 12 = 24 s; the ink-spread window is [23.5, 24.5].
  manager.update({ time: 23.0, audio: {}, width: 1280, height: 720 });
  assert.equal(act2.calls.update, 0, "no window before 23.5 s");
  manager.update({ time: 23.75, audio: {}, width: 1280, height: 720 });
  assert.equal(act2.calls.update, 1, "the incoming act updates inside the window");
  assert.equal(rig.seeds, 1, "the ink field is seeded on the window's rising edge");
  const target = { id: "out" };
  manager.renderInto({}, target);
  assert.equal(act1.calls.render, 1);
  assert.equal(act2.calls.render, 1);
  assert.equal(rig.mixes.length, 1, "the rig mixes the two scene targets");
  assert.equal(rig.mixes[0].technique, "ink-spread");
  assert.ok(Math.abs(rig.mixes[0].progress - 0.25) < 1e-12, "progress is 0.25 at 23.75 s");
  assert.equal(rig.mixes[0].out, target);
  manager.update({ time: 25.0, audio: {}, width: 1280, height: 720 });
  assert.equal(act1.calls.render, 1, "the window closed: only act 2 renders again");
});

test("act and next-act start seconds come from the timeline", () => {
  const act1 = fakeScene("act1");
  const { manager } = managerWith([act1]);
  assert.equal(manager.actStartSeconds(1), 0);
  assert.equal(manager.actStartSeconds(3), 56, "act 3 starts at bar 29 = 56 s");
  assert.equal(manager.nextActStartSeconds(10), 24, "from act 1 the next start is 24 s");
  assert.equal(manager.nextActStartSeconds(100), 120, "after the last act the piece end");
});

test("a scene that fails init is recorded and skipped, never thrown", async () => {
  const broken = fakeScene("act1", { initThrows: true });
  const good = fakeScene("act2");
  const errors = [];
  const registry = {
    registerScene() {},
    getScene(id) {
      return [broken, good].find((scene) => scene.id === id) ?? null;
    },
    listScenes: () => [broken, good],
    track: (resource) => resource,
    disposeAll() {},
  };
  const manager = createSceneManager({ registry, rig: fakeRig(), onError: (error) => errors.push(error) });
  await manager.init({ registry, audio: {}, rng: () => 0.5 });
  assert.equal(errors.length, 1, "the init failure reached the error boundary");
  assert.match(errors[0].message, /act1 init failed/);
  // 10 s is act 1: the broken scene is the current one and must be skipped.
  manager.update({ time: 10, audio: {}, width: 1280, height: 720 });
  manager.renderInto({}, {});
  assert.equal(broken.calls.update, 0, "the broken scene is skipped in update");
  assert.equal(broken.calls.render, 0, "the broken scene is skipped in render");
  assert.equal(errors.length, 1, "no repeated errors from the broken scene");
  // 50 s is act 2: the healthy scene keeps running.
  manager.update({ time: 50, audio: {}, width: 1280, height: 720 });
  assert.equal(good.calls.update, 1, "the healthy scene keeps running");
});

test("a scene that fails update mid-run is recorded once and skipped after", () => {
  const act1 = fakeScene("act1");
  const act2 = fakeScene("act2", { updateThrows: true });
  const errors = [];
  const registry = {
    registerScene() {},
    getScene(id) {
      return [act1, act2].find((scene) => scene.id === id) ?? null;
    },
    listScenes: () => [act1, act2],
    track: (resource) => resource,
    disposeAll() {},
  };
  const manager = createSceneManager({ registry, rig: fakeRig(), onError: (error) => errors.push(error) });
  // 25 s is bar 13 = act 2's first bar: act2 is the current scene and throws.
  manager.update({ time: 25, audio: {}, width: 1280, height: 720 });
  assert.equal(errors.length, 1, "the update failure reached the boundary");
  assert.match(errors[0].message, /act2 update failed/);
  assert.equal(act2.calls.update, 1, "act2 ran once before being marked broken");
  manager.update({ time: 25.1, audio: {}, width: 1280, height: 720 });
  assert.equal(act2.calls.update, 1, "the broken scene is not called again");
  assert.equal(act1.calls.update, 0, "act1 is not current at 25 s");
  assert.equal(errors.length, 1, "no repeated errors from the broken scene");
});

// --- debug: the __DEMO__ state shape and error recording ---

test("createDebug publishes the __DEMO__ state shape and records errors", () => {
  const debug = createDebug({ params: new URLSearchParams("") });
  const state = debug.state;
  assert.equal(state.ready, false);
  assert.deepEqual(state.glslErrors, []);
  assert.deepEqual(state.consoleErrors, []);
  for (const key of ["particles", "instances", "drawCalls", "triangles", "textures", "geometries", "textureSets", "simulationStages"]) {
    assert.ok(key in state.counts, `counts.${key} is present`);
  }
  assert.equal(state.counts.instances, 400, "instances default to the acceptance number");
  assert.equal(state.counts.simulationStages, 4, "simulationStages defaults to the acceptance number");
  debug.recordError(new Error("boom"));
  debug.recordError("plain string");
  assert.deepEqual(state.consoleErrors, ["Error: boom", "plain string"]);
});