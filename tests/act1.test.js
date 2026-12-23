// Act 1 pure logic: spawn layout, glyph pile targets, collision step, contract shape.
// The scene module must load under node (three is imported lazily in init only).
import test from "node:test";
import assert from "node:assert/strict";
import { mulberry32 } from "../src/core/rng.js";
import {
  buildSpawnLayout,
  buildGlyphTargets,
  createPhysicsState,
  stepPhysics,
  LETTER_RADIUS,
} from "../src/scenes/act1-physics.js";
import { createRegistry } from "../src/core/registry.js";
import { act1Scene } from "../src/scenes/act1-typography.js";

test("spawn layout fills count*3 finite positions inside the play envelope", () => {
  const layout = buildSpawnLayout(400, mulberry32(7));
  assert.equal(layout.length, 1200);
  for (let i = 0; i < layout.length; i += 1) {
    assert.ok(Number.isFinite(layout[i]), `sample ${i} is not finite`);
  }
  for (let i = 0; i < 400; i += 1) {
    const x = layout[i * 3];
    const y = layout[i * 3 + 1];
    const z = layout[i * 3 + 2];
    assert.ok(Math.abs(x) <= 15 && Math.abs(z) <= 15, `letter ${i} outside field`);
    assert.ok(y >= 5 && y <= 40, `letter ${i} outside spawn band`);
  }
});

test("spawn layout is deterministic under a seed and diverges across seeds", () => {
  const a = buildSpawnLayout(64, mulberry32(42));
  const b = buildSpawnLayout(64, mulberry32(42));
  const c = buildSpawnLayout(64, mulberry32(43));
  assert.deepEqual(a, b);
  assert.ok(a.some((value, i) => value !== c[i]), "seeds 42 and 43 produced identical layouts");
});

test("spawn layout spreads letters instead of stacking them at one point", () => {
  const layout = buildSpawnLayout(64, mulberry32(1));
  const distinct = new Set();
  for (let i = 0; i < 64; i += 1) distinct.add(layout[i * 3].toFixed(4));
  assert.ok(distinct.size >= 60, `only ${distinct.size} distinct x positions`);
});

test("glyph targets cover every letter and stay inside the word volume", () => {
  const pile = buildGlyphTargets("GLYPHFALL", 400, mulberry32(11));
  assert.equal(pile.targets.length, 1200);
  assert.equal(pile.glyphIndices.length, 400);
  const used = new Set(pile.glyphIndices);
  assert.equal(used.size, 7, "every unique glyph of GLYPHFALL receives letters");
  for (let i = 0; i < 400; i += 1) {
    const b = i * 3;
    assert.ok(pile.glyphIndices[i] >= 0 && pile.glyphIndices[i] < 7, `letter ${i} glyph out of range`);
    for (let k = 0; k < 3; k += 1) {
      assert.ok(Number.isFinite(pile.targets[b + k]), `letter ${i} target not finite`);
    }
    assert.ok(pile.targets[b + 1] >= 0 && pile.targets[b + 1] <= 4, `letter ${i} outside height band`);
    assert.ok(Math.abs(pile.targets[b]) <= 10, `letter ${i} outside word width`);
  }
});

test("glyph targets read left to right: the first glyph sits left of the last", () => {
  const pile = buildGlyphTargets("GLYPHFALL", 400, mulberry32(11));
  // "G" is the first char (glyph 0); "A" is the last distinct char (glyph 6).
  let sumG = 0;
  let countG = 0;
  let sumA = 0;
  let countA = 0;
  for (let i = 0; i < 400; i += 1) {
    if (pile.glyphIndices[i] === 0) {
      sumG += pile.targets[i * 3];
      countG += 1;
    } else if (pile.glyphIndices[i] === 6) {
      sumA += pile.targets[i * 3];
      countA += 1;
    }
  }
  assert.ok(countG > 0 && countA > 0, "G and A must both receive letters");
  assert.ok(sumG / countG < sumA / countA - 1, "G centroid must sit clearly left of A centroid");
});

test("glyph targets are deterministic under a seed", () => {
  const a = buildGlyphTargets("GLYPHFALL", 200, mulberry32(5));
  const b = buildGlyphTargets("GLYPHFALL", 200, mulberry32(5));
  assert.deepEqual(a.targets, b.targets);
  assert.deepEqual(a.glyphIndices, b.glyphIndices);
});

const DT = 1 / 60;

function setBall(state, i, x, y, z, vx, vy, vz) {
  const b = i * 3;
  state.positions[b] = x;
  state.positions[b + 1] = y;
  state.positions[b + 2] = z;
  state.velocities[b] = vx;
  state.velocities[b + 1] = vy;
  state.velocities[b + 2] = vz;
}

test("a dropped ball never sinks into the floor and rebounds at restitution 0.3", () => {
  const state = createPhysicsState(1, LETTER_RADIUS);
  setBall(state, 0, 0, 5, 0, 0, 0, 0);
  let bounced = false;
  let peak = 0;
  for (let step = 0; step < 600; step += 1) {
    stepPhysics(state, DT);
    const y = state.positions[1];
    const vy = state.velocities[1];
    assert.ok(y >= LETTER_RADIUS - 1e-6, `ball sank to ${y} at step ${step}`);
    if (vy > 0) bounced = true;
    if (bounced) peak = Math.max(peak, y);
    if (bounced && vy <= 0) break;
  }
  assert.ok(bounced, "ball never bounced");
  const ratio = (peak - LETTER_RADIUS) / (5 - LETTER_RADIUS);
  // Rebound height ~ e^2 * drop height (e = 0.3 from the spec); the loose
  // band absorbs discretization without admitting e = 0 or e >= 0.35.
  assert.ok(ratio > 0.04 && ratio < 0.16, `rebound ratio ${ratio} far from e^2 = 0.09`);
});

test("sphere-sphere contact conserves momentum and reverses relative speed at 0.3", () => {
  const state = createPhysicsState(2, LETTER_RADIUS);
  // Overlap 0.1 along x, approaching at 5 each: equal masses, e = 0.3 give
  // post-contact velocities -1.5 and +1.5 (impulse -(1+e)*vrel/2 = 6.5).
  setBall(state, 0, -0.25, 5, 0, 5, 0, 0);
  setBall(state, 1, 0.25, 5, 0, -5, 0, 0);
  stepPhysics(state, DT);
  const v0 = state.velocities[0];
  const v1 = state.velocities[3];
  assert.ok(Math.abs(v0 + 1.5) < 1e-3, `expected -1.5, got ${v0}`);
  assert.ok(Math.abs(v1 - 1.5) < 1e-3, `expected +1.5, got ${v1}`);
  assert.ok(Math.abs(v0 + v1) < 1e-6, "momentum not conserved");
  const dx = state.positions[3] - state.positions[0];
  assert.ok(dx >= 2 * LETTER_RADIUS - 1e-6, "overlapping spheres were not separated");
});

test("the spatial hash finds every contact: a settled cluster never overlaps", () => {
  const rng = mulberry32(5);
  const state = createPhysicsState(80, LETTER_RADIUS);
  for (let i = 0; i < 80; i += 1) {
    setBall(state, i, (rng() - 0.5) * 6, 1 + rng() * 2, (rng() - 0.5) * 6, 0, 0, 0);
  }
  for (let step = 0; step < 900; step += 1) stepPhysics(state, DT);
  let maxSpeed = 0;
  for (let i = 0; i < 80; i += 1) {
    const b = i * 3;
    assert.ok(state.positions[b + 1] >= LETTER_RADIUS - 1e-6, `letter ${i} sank`);
    for (let j = i + 1; j < 80; j += 1) {
      const c = j * 3;
      const dist = Math.hypot(
        state.positions[c] - state.positions[b],
        state.positions[c + 1] - state.positions[b + 1],
        state.positions[c + 2] - state.positions[b + 2],
      );
      // Tolerance covers floor-clamp jitter; a missed hash contact overlaps far deeper.
      assert.ok(dist >= 2 * LETTER_RADIUS - 1e-2, `pair ${i},${j} overlap at ${dist}`);
    }
    maxSpeed = Math.max(maxSpeed, Math.abs(state.velocities[b]), Math.abs(state.velocities[b + 1]), Math.abs(state.velocities[b + 2]));
  }
  assert.ok(maxSpeed < 0.6, `cluster still moving at ${maxSpeed}`);
});

test("the collision step is deterministic for identical initial states", () => {
  const make = () => {
    const state = createPhysicsState(24, LETTER_RADIUS);
    const rng = mulberry32(3);
    for (let i = 0; i < 24; i += 1) {
      setBall(state, i, (rng() - 0.5) * 8, 2 + rng() * 6, (rng() - 0.5) * 8,
        (rng() - 0.5) * 4, -rng() * 2, (rng() - 0.5) * 4);
    }
    return state;
  };
  const a = make();
  const b = make();
  for (let step = 0; step < 300; step += 1) {
    stepPhysics(a, DT);
    stepPhysics(b, DT);
  }
  assert.deepEqual(a.positions, b.positions);
  assert.deepEqual(a.velocities, b.velocities);
  assert.deepEqual(a.angles, b.angles);
});

test("inactive letters are ghosts: they neither move nor collide", () => {
  const state = createPhysicsState(2, LETTER_RADIUS);
  setBall(state, 0, 0, 4, 0, 0, 0, 0); // active, falls
  setBall(state, 1, 0, 1.5, 0, 0, 0, 0); // ghost directly in its path
  state.active[1] = 0;
  for (let step = 0; step < 300; step += 1) stepPhysics(state, DT);
  assert.equal(state.positions[4], 1.5);
  assert.equal(state.velocities[4], 0);
  assert.equal(state.angularVelocities[4], 0);
  assert.ok(state.positions[1] < 1, "the active letter did not fall past the ghost");
  assert.ok(state.positions[1] >= LETTER_RADIUS - 1e-6);
});

test("the act1 scene honors the scene contract and registers", () => {
  assert.equal(act1Scene.id, "act1");
  for (const method of ["init", "update", "render", "resize", "dispose"]) {
    assert.equal(typeof act1Scene[method], "function", `${method} is missing`);
  }
  const registry = createRegistry();
  assert.equal(registry.registerScene(act1Scene), act1Scene);
});
