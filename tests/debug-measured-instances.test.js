// Review round 1, finding 4: __DEMO__.counts.instances must report the
// measured instance total carried by the sample (the scene's real count,
// set once at boot like sample.particles), not the acceptance floor, so
// scene drift is visible in the report. The floor stays the pre-measurement
// default (tests/app-shell.test.js pins the initial state at 400).
import test from "node:test";
import assert from "node:assert/strict";
import { createDebug } from "../src/app/debug.js";

// A renderer stand-in: tick() reads info.render/info.memory and samples luma.
function fakeRenderer() {
  return {
    // attachRenderer hooks renderer.debug.onShaderError; the stand-in only
    // needs the slot to exist.
    debug: {},
    info: {
      render: { calls: 1, triangles: 2 },
      memory: { textures: 1, geometries: 1 },
    },
    getContext: () => ({
      drawingBufferWidth: 1280,
      drawingBufferHeight: 720,
      readPixels: () => {},
    }),
  };
}

function sampleWith(instances) {
  return {
    act: "act1",
    scene: "act1",
    time: 1,
    bands: { low: 0, mid: 0, high: 0 },
    renderScale: 1,
    particles: 500000,
    textureSets: 5,
    instances,
  };
}

test("debug.tick reports the measured instance count from the sample", () => {
  const debug = createDebug({ params: new URLSearchParams("") });
  debug.attachRenderer(fakeRenderer());
  debug.tick(2, sampleWith(380)); // a scene that drifted below the floor
  assert.equal(debug.state.counts.instances, 380, "the measured total reaches the report");
});

test("debug.tick keeps the acceptance floor before a measurement exists", () => {
  const debug = createDebug({ params: new URLSearchParams("") });
  debug.attachRenderer(fakeRenderer());
  debug.tick(2, sampleWith(undefined));
  assert.equal(debug.state.counts.instances, 400, "the pre-measurement default stays the acceptance number");
});