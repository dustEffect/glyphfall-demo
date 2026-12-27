// Act 3 pure logic: attractor morph weights, simulation uniform layout,
// particle auto-reduce rules, seed layout and palette/half-float encoders.
// The scene module must load under node (three is imported lazily in init only).
import test from "node:test";
import assert from "node:assert/strict";
import { mulberry32 } from "../src/core/rng.js";
import { createRegistry } from "../src/core/registry.js";
import {
  PARTICLE_COUNT,
  TRAIL_FADE,
  createAct3Scene,
} from "../src/scenes/act3-attractors.js";
import {
  ATTRACTOR_MORPH,
  PARTICLE_PRESSURE,
  SIM_UNIFORM_LAYOUT,
  attractorWeights,
  buildSeedPositions,
  clampCountToMaxTexture,
  createPressureReducer,
  createSimUniformHolder,
  encodeHalfFloats,
  morphPhase,
  paletteLinear,
  simTextureSize,
  writeSimUniforms,
} from "../src/scenes/act3-physics.js";

test("the trail fade and particle budget pin the spec numbers", () => {
  assert.equal(TRAIL_FADE, 0.96); // spec: feedback accumulation fade
  assert.equal(PARTICLE_COUNT, 500000); // spec: 500k particles
});

test("morph phase spans [0, 3] across the act and clamps outside it", () => {
  assert.equal(morphPhase(0, 32), 0);
  assert.equal(morphPhase(16, 32), 1.5);
  assert.equal(morphPhase(32, 32), 3);
  assert.equal(morphPhase(-5, 32), 0);
  assert.equal(morphPhase(100, 32), 3);
});

test("weights are pure at slot centers and at the end of the act", () => {
  assert.deepEqual(attractorWeights(0), { lorenz: 1, aizawa: 0, thomas: 0 });
  assert.deepEqual(attractorWeights(1), { lorenz: 0, aizawa: 1, thomas: 0 });
  assert.deepEqual(attractorWeights(2), { lorenz: 0, aizawa: 0, thomas: 1 });
  assert.deepEqual(attractorWeights(3), { lorenz: 0, aizawa: 0, thomas: 1 });
});

test("weights hold, then smoothstep-morph, summing to 1 everywhere", () => {
  const hold = ATTRACTOR_MORPH.holdFraction;
  // Mid-hold and end-of-hold: the slot's attractor is still pure.
  assert.deepEqual(attractorWeights(hold / 2), { lorenz: 1, aizawa: 0, thomas: 0 });
  assert.deepEqual(attractorWeights(hold), { lorenz: 1, aizawa: 0, thomas: 0 });
  // Mid-morph (smoothstep(0.5) = 0.5): an even blend of the two attractors.
  const mid = attractorWeights(hold + (1 - hold) / 2);
  assert.ok(Math.abs(mid.lorenz - 0.5) < 1e-9, `lorenz ${mid.lorenz}`);
  assert.ok(Math.abs(mid.aizawa - 0.5) < 1e-9, `aizawa ${mid.aizawa}`);
  assert.equal(mid.thomas, 0);
  // Sweep: weights sum to 1 and stay in [0, 1] at every phase.
  for (let i = 0; i <= 60; i += 1) {
    const w = attractorWeights((i / 60) * 3);
    const sum = w.lorenz + w.aizawa + w.thomas;
    assert.ok(Math.abs(sum - 1) < 1e-9, `sum ${sum} at phase ${(i / 60) * 3}`);
    for (const key of ["lorenz", "aizawa", "thomas"]) {
      assert.ok(w[key] >= 0 && w[key] <= 1, `${key} out of range: ${w[key]}`);
    }
  }
});

test("weights clamp outside [0, 3] and reset a reused output object", () => {
  assert.deepEqual(attractorWeights(-1), { lorenz: 1, aizawa: 0, thomas: 0 });
  assert.deepEqual(attractorWeights(4), { lorenz: 0, aizawa: 0, thomas: 1 });
  const out = { lorenz: 0.5, aizawa: 0.5, thomas: 0.5 }; // dirty on purpose
  const result = attractorWeights(0, out);
  assert.equal(result, out); // mutates and returns the same object (zero allocation)
  assert.deepEqual(out, { lorenz: 1, aizawa: 0, thomas: 0 });
});

test("the morph window is monotone: outgoing falls, incoming rises", () => {
  const hold = ATTRACTOR_MORPH.holdFraction;
  let previousOut = 1;
  let previousIn = 0;
  for (let i = 0; i <= 10; i += 1) {
    const w = attractorWeights(hold + ((1 - hold) * i) / 10);
    assert.ok(w.lorenz <= previousOut + 1e-9, "outgoing weight rose");
    assert.ok(w.aizawa >= previousIn - 1e-9, "incoming weight fell");
    previousOut = w.lorenz;
    previousIn = w.aizawa;
  }
});

test("the simulation uniform layout is frozen, ordered and holder-matched", () => {
  assert.ok(Object.isFrozen(SIM_UNIFORM_LAYOUT));
  assert.deepEqual(
    SIM_UNIFORM_LAYOUT.map((entry) => `${entry.name}:${entry.type}`),
    ["uTime:float", "uDelta:float", "uWeights:vec3"],
  );
  const holder = createSimUniformHolder();
  for (const entry of SIM_UNIFORM_LAYOUT) {
    assert.ok(entry.name in holder, `holder misses layout entry ${entry.name}`);
  }
});

test("writeSimUniforms mutates the holder in place, in layout order", () => {
  const holder = createSimUniformHolder();
  const weights = { lorenz: 0.25, aizawa: 0.5, thomas: 0.25 };
  const result = writeSimUniforms(holder, 12.5, 0.016, weights);
  assert.equal(result, holder); // same object: zero per-frame allocation
  assert.equal(holder.uTime, 12.5);
  assert.equal(holder.uDelta, 0.016);
  assert.deepEqual(holder.uWeights, [0.25, 0.5, 0.25]); // [lorenz, aizawa, thomas]
  // A second write overwrites; nothing accumulates.
  writeSimUniforms(holder, 0, 0, { lorenz: 1, aizawa: 0, thomas: 0 });
  assert.deepEqual(holder.uWeights, [1, 0, 0]);
  assert.equal(holder.uTime, 0);
  assert.equal(holder.uDelta, 0);
});

test("sim texture size covers the count with a wide aspect", () => {
  const { width, height } = simTextureSize(PARTICLE_COUNT);
  assert.equal(width * height >= PARTICLE_COUNT, true);
  assert.equal(width, 1000); // sqrt(2 * 500000) exactly
  assert.equal(height, 500);
  assert.ok(width >= height);
});

test("the count clamps down to the max texture size and stops at the floor", () => {
  assert.equal(clampCountToMaxTexture(PARTICLE_COUNT, 8192), PARTICLE_COUNT);
  assert.equal(clampCountToMaxTexture(PARTICLE_COUNT, 1000), PARTICLE_COUNT); // 1000x500 fits
  assert.equal(clampCountToMaxTexture(PARTICLE_COUNT, 750), 250000); // 708x354 fits
  // Even the floor does not fit a 300px texture: the documented floor is returned.
  assert.equal(clampCountToMaxTexture(PARTICLE_COUNT, 300), PARTICLE_PRESSURE.minParticles);
});

test("pressure reduces only after sustained slow frames, halving each time", () => {
  const reducer = createPressureReducer(PARTICLE_COUNT);
  assert.equal(reducer.count, PARTICLE_COUNT);
  // Calm frames never reduce.
  for (let i = 0; i < 100; i += 1) {
    assert.equal(reducer.observe(8, 0.008), false);
  }
  // Slow frames below the sustain window do not reduce yet (33 * 0.03 = 0.99 s).
  for (let i = 0; i < 33; i += 1) {
    assert.equal(reducer.observe(30, 0.03), false);
  }
  // Crossing the sustain window reduces once, by halving.
  assert.equal(reducer.observe(30, 0.03), true); // 1.02 s >= 1 s
  assert.equal(reducer.count, PARTICLE_COUNT / 2);
});

test("a calm frame resets the pressure window", () => {
  const reducer = createPressureReducer(PARTICLE_COUNT);
  for (let i = 0; i < 20; i += 1) {
    reducer.observe(30, 0.03); // 0.6 s of slow frames
  }
  assert.equal(reducer.observe(8, 0.03), false); // calm resets the window
  let reduced = false;
  for (let i = 0; i < 30; i += 1) {
    reduced = reduced || reducer.observe(30, 0.03); // 0.9 s after the reset
  }
  assert.equal(reduced, false); // 0.9 s < 1 s
});

test("reductions are deterministic, monotone and stop at the floor", () => {
  const run = () => {
    const reducer = createPressureReducer(PARTICLE_COUNT);
    const seen = [];
    for (let step = 0; step < 200; step += 1) {
      reducer.observe(50, 0.05); // sustained slow: 0.05 s per frame
      seen.push(reducer.count);
    }
    return seen;
  };
  const counts = run();
  assert.deepEqual(counts, run()); // deterministic
  assert.ok(counts.includes(250000), "missing the first halving");
  assert.ok(counts.includes(125000), "missing the second halving");
  assert.ok(counts.includes(62500), "missing the floor");
  for (let i = 1; i < counts.length; i += 1) {
    assert.ok(counts[i] <= counts[i - 1], "count rose after a reduction");
    assert.ok(counts[i] >= PARTICLE_PRESSURE.minParticles, "count below the floor");
  }
  // Once the floor is reached, sustained pressure reports no further reductions.
  const reducer = createPressureReducer(PARTICLE_COUNT);
  for (let i = 0; i < 100; i += 1) {
    reducer.observe(50, 0.05); // 5 s: reaches the floor
  }
  assert.equal(reducer.count, PARTICLE_PRESSURE.minParticles);
  for (let i = 0; i < 100; i += 1) {
    assert.equal(reducer.observe(50, 0.05), false);
  }
  assert.equal(reducer.count, PARTICLE_PRESSURE.minParticles);
});

test("seed positions fill count*4 slots inside the seed cloud", () => {
  const count = 1000;
  const seeds = buildSeedPositions(count, mulberry32(3));
  assert.equal(seeds.length, count * 4);
  for (let i = 0; i < count; i += 1) {
    const x = seeds[i * 4];
    const y = seeds[i * 4 + 1];
    const z = seeds[i * 4 + 2];
    assert.ok(Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z), `seed ${i} not finite`);
    assert.ok(Math.abs(x) <= 8 && Math.abs(y) <= 8, `seed ${i} outside the xy cloud`);
    assert.ok(z >= -6 && z <= 26, `seed ${i} outside the z band`);
    assert.equal(seeds[i * 4 + 3], 1); // w channel kept at 1
  }
});

test("seed positions are deterministic per seed and spread, not stacked", () => {
  const a = buildSeedPositions(256, mulberry32(42));
  const b = buildSeedPositions(256, mulberry32(42));
  const c = buildSeedPositions(256, mulberry32(43));
  assert.deepEqual(a, b);
  assert.ok(a.some((value, i) => value !== c[i]), "seeds 42 and 43 produced identical clouds");
  const distinct = new Set();
  for (let i = 0; i < 256; i += 1) {
    distinct.add(a[i * 4].toFixed(4));
  }
  assert.ok(distinct.size >= 250, `only ${distinct.size} distinct x positions`);
});

test("paletteLinear converts the fixed palette sRGB colors to linear", () => {
  assert.deepEqual(paletteLinear("#ffffff"), [1, 1, 1]);
  assert.deepEqual(paletteLinear("#000000"), [0, 0, 0]);
  const signal = paletteLinear("#ff3b1f");
  assert.ok(Math.abs(signal[0] - 1) < 1e-9, `signal red ${signal[0]}`);
  assert.ok(signal[1] > 0.04 && signal[1] < 0.05, `signal green ${signal[1]}`);
  assert.ok(signal[2] > 0.01 && signal[2] < 0.02, `signal blue ${signal[2]}`);
  assert.ok(signal[0] > signal[1] && signal[1] > signal[2], "signal channels not descending");
});

test("encodeHalfFloats matches the IEEE binary16 patterns", () => {
  const encoded = encodeHalfFloats([1.0, 2.0, 0.5, -1.0, 0.0, -2.0, 65504.0]);
  assert.deepEqual([...encoded], [0x3c00, 0x4000, 0x3800, 0xbc00, 0x0000, 0xc000, 0x7bff]);
});

test("the scene honors the contract shape and registers in the registry", () => {
  const scene = createAct3Scene();
  assert.equal(scene.id, "act3"); // the timeline data references this id
  const registry = createRegistry();
  registry.registerScene(scene); // throws on any contract violation
  assert.equal(registry.getScene("act3"), scene);
});
