// Act 1 "kinetic typography": 400 instanced 3D letters rain on the kick and pile
// into GLYPHFALL. Pure math in ./act1-physics.js; three.js loads lazily (node --test).

import { ACCEPTANCE, PALETTE, TIMING } from "../config.js";
import { TIMELINE } from "../core/timeline.js";
import {
  WORD,
  LETTER_RADIUS,
  LETTER_HEIGHT,
  GLYPH_STROKES,
  buildSpawnLayout,
  buildGlyphTargets,
  createPhysicsState,
  stepPhysics,
} from "./act1-physics.js";

// Scene-local presentation constants (world units, seconds, radians).
const LETTER_COUNT = ACCEPTANCE.minInstances; // acceptance floor: config is the source
const STROKE_WIDTH = 0.16; // extruded stroke thickness
const EXTRUDE_DEPTH = 0.35; // letter depth
const BEVEL = 0.03; // small bevel (spec)
const FORMATION_BARS = 3; // act-relative: letters converge on the pile
const FORMATION_PULL = 30; // spring stiffness toward pile targets
const FORMATION_DAMP = 6; // velocity damping during formation
const KICK_RISE = 0.25; // kick envelope rise treated as a new kick
const CAMERA_FOV = 20; // spec: ortho-ish
const CAMERA_DISTANCE = 26; // camera z, fixed

// Module state: created in init(), released in dispose(); guards prevent mid-frame throws.
let THREE = null;
let registry = null;
let world = null;
let camera = null;
let letterMaterial = null;
let glyphMeshes = [];
let physics = null;
let spawnLayout = null;
let pile = null;
let glyphMeshOf = null;
let instanceSlot = null;
let scratch = null;
let actEntry = null;
let released = 0;
let prevKick = 0;
let prevBeat = 0;
let lastTime = 0;

// First bar of the formation window, derived from the timeline (no hard bars).
function formationStartBar() {
  return Math.max(actEntry.startBar, actEntry.endBar - FORMATION_BARS + 1);
}

// Extruded glyph geometry: every stroke segment becomes a thick rectangle
// Shape; overlapping closed solids render as a union under the depth buffer.
function buildLetterGeometry(char) {
  const scale = LETTER_HEIGHT / 6;
  const letterWidth = 4 * scale;
  const shapes = [];
  for (const stroke of GLYPH_STROKES[char]) {
    for (let s = 0; s + 1 < stroke.length; s += 1) {
      const [x1, y1] = stroke[s];
      const [x2, y2] = stroke[s + 1];
      const len = Math.hypot(x2 - x1, y2 - y1);
      const ux = (x2 - x1) / len;
      const uy = (y2 - y1) / len;
      const h = STROKE_WIDTH / 2;
      // Each end is extended by h so joints stay covered where strokes meet.
      const ax = (x1 - ux * h) * scale - letterWidth / 2;
      const ay = (y1 - uy * h) * scale - LETTER_HEIGHT / 2;
      const bx = (x2 + ux * h) * scale - letterWidth / 2;
      const by = (y2 + uy * h) * scale - LETTER_HEIGHT / 2;
      const nx = -uy * h;
      const ny = ux * h;
      const shape = new THREE.Shape();
      shape.moveTo(ax + nx, ay + ny);
      shape.lineTo(bx + nx, by + ny);
      shape.lineTo(bx - nx, by - ny);
      shape.lineTo(ax - nx, ay - ny);
      shape.closePath();
      shapes.push(shape);
    }
  }
  const geometry = new THREE.ExtrudeGeometry(shapes, {
    depth: EXTRUDE_DEPTH,
    bevelEnabled: true,
    bevelThickness: BEVEL,
    bevelSize: BEVEL,
    bevelSegments: 1,
  });
  geometry.translate(0, 0, -EXTRUDE_DEPTH / 2);
  return geometry;
}

// Ink floor, key light and the shared letter material; scene-created resources
// are tracked in the run's dispose registry (contract rule 8).
function buildWorld() {
  world = new THREE.Scene();
  world.background = new THREE.Color(PALETTE.ink);
  camera = new THREE.PerspectiveCamera(CAMERA_FOV, 16 / 9, 0.1, 200);
  const key = new THREE.DirectionalLight(0xffffff, 2.2);
  key.position.set(8, 14, 10);
  world.add(key);
  world.add(new THREE.AmbientLight(0xffffff, 0.5));
  const floorGeometry = new THREE.PlaneGeometry(80, 80);
  floorGeometry.rotateX(-Math.PI / 2);
  const floorMaterial = new THREE.MeshStandardMaterial({ color: PALETTE.ink, roughness: 0.95 });
  world.add(new THREE.Mesh(floorGeometry, floorMaterial));
  letterMaterial = new THREE.MeshStandardMaterial({
    color: PALETTE.paper,
    roughness: 0.55,
    metalness: 0.1,
    emissive: new THREE.Color(PALETTE.signal),
    emissiveIntensity: 0.12,
  });
  registry.track(floorGeometry);
  registry.track(floorMaterial);
  registry.track(letterMaterial);
}

// One InstancedMesh per unique glyph of the word; each letter's mesh and slot
// come from its pile target's glyph index.
function buildLetterMeshes() {
  const unique = [...new Set([...WORD])];
  glyphMeshOf = new Uint8Array(LETTER_COUNT);
  instanceSlot = new Uint16Array(LETTER_COUNT);
  const cursor = new Uint16Array(unique.length);
  for (let i = 0; i < LETTER_COUNT; i += 1) {
    glyphMeshOf[i] = pile.glyphIndices[i];
    instanceSlot[i] = cursor[glyphMeshOf[i]]++;
  }
  unique.forEach((char, glyph) => {
    const geometry = buildLetterGeometry(char);
    const mesh = new THREE.InstancedMesh(geometry, letterMaterial, cursor[glyph]);
    mesh.frustumCulled = false; // instance positions move far beyond the cached sphere
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    world.add(mesh);
    glyphMeshes.push(mesh);
    registry.track(geometry);
  });
}

async function init(context) {
  // Lazy import keeps this module (and act1-physics.js) loadable under
  // node --test; the importmap resolves "three" in the browser.
  THREE = await import("three");
  registry = context.registry;
  actEntry = TIMELINE.find((entry) => entry.scene === act1Scene.id);
  const rng = context.rng;
  spawnLayout = buildSpawnLayout(LETTER_COUNT, rng);
  pile = buildGlyphTargets(WORD, LETTER_COUNT, rng);
  physics = createPhysicsState(LETTER_COUNT, LETTER_RADIUS);
  physics.active.fill(0); // letters wait above the field for their kick
  physics.positions.set(spawnLayout);
  for (let i = 0; i < LETTER_COUNT; i += 1) {
    const b = i * 3;
    physics.angularVelocities[b] = (rng() - 0.5) * 4;
    physics.angularVelocities[b + 1] = (rng() - 0.5) * 4;
    physics.angularVelocities[b + 2] = (rng() - 0.5) * 4;
  }
  buildWorld();
  buildLetterMeshes();
  scratch = {
    matrix: new THREE.Matrix4(),
    quaternion: new THREE.Quaternion(),
    euler: new THREE.Euler(),
    position: new THREE.Vector3(),
    scale: new THREE.Vector3(),
  };
  released = 0;
  prevKick = 0;
  prevBeat = 0;
  lastTime = 0;
}

function update(frame) {
  if (!physics) return;
  const elapsed = frame.time - lastTime;
  const dt = Math.min(Math.max(elapsed, 0), 1 / 20); // clamp: never explode
  lastTime = frame.time;
  releaseLetters(frame, elapsed > 1); // elapsed > 1 s means a seek: dump all
  applyFormation(frame, dt);
  stepPhysics(physics, dt);
  writeInstances();
  updateCamera(frame);
  letterMaterial.emissiveIntensity = 0.12 + frame.audio.kick * 0.55;
}

// Rain on kick: each rising kick edge releases a budget batch over the beats
// left before formation, so every letter lands in time; a seek dumps all.
function releaseLetters(frame, seek) {
  const audio = frame.audio;
  // Beat-grid edge too: the silent clock never moves uKick (audio-only).
  const triggered = audio.beat !== prevBeat || audio.kick > prevKick + KICK_RISE;
  prevBeat = audio.beat;
  prevKick = audio.kick;
  if (released >= LETTER_COUNT) return;
  const bar = Math.max(1, audio.bar);
  const pending = LETTER_COUNT - released;
  const beforeFormation = bar < formationStartBar();
  if (!seek && beforeFormation && !triggered) return;
  const kicksLeft = Math.max(1, (formationStartBar() - bar) * TIMING.beatsPerBar);
  const batch = seek || !beforeFormation ? pending : Math.min(pending, Math.max(1, Math.ceil(pending / kicksLeft)));
  for (let k = 0; k < batch; k += 1) {
    const i = released + k;
    const b = i * 3;
    physics.active[i] = 1;
    physics.positions[b] = spawnLayout[b];
    physics.positions[b + 1] = spawnLayout[b + 1];
    physics.positions[b + 2] = spawnLayout[b + 2];
    physics.velocities[b + 1] = -2 - (i % 4) * 0.5; // staggered drop speed
  }
  released += batch;
}

// Formation: over the act's last bars a spring pulls each landed letter onto
// its pile target while the collision step keeps the pile from interpenetrating.
function applyFormation(frame, dt) {
  const secondsPerBar = TIMING.secondsPerBar;
  const start = (formationStartBar() - 1) * secondsPerBar;
  const progress = Math.min(Math.max((frame.time - start) / (FORMATION_BARS * secondsPerBar), 0), 1);
  if (progress <= 0) return;
  const pull = FORMATION_PULL * progress;
  const damp = FORMATION_DAMP * progress;
  const { positions: p, velocities: v, active } = physics;
  for (let i = 0; i < LETTER_COUNT; i += 1) {
    if (!active[i]) continue;
    const b = i * 3;
    v[b] += ((pile.targets[b] - p[b]) * pull - v[b] * damp) * dt;
    v[b + 1] += ((pile.targets[b + 1] - p[b + 1]) * pull - v[b + 1] * damp) * dt;
    v[b + 2] += ((pile.targets[b + 2] - p[b + 2]) * pull - v[b + 2] * damp) * dt;
  }
}

// Push every letter transform into its glyph mesh; waiting letters scale 0.
function writeInstances() {
  const { positions: p, angles, active } = physics;
  const lift = LETTER_HEIGHT / 2 - LETTER_RADIUS; // resting letter touches floor
  for (let i = 0; i < LETTER_COUNT; i += 1) {
    const b = i * 3;
    const size = active[i] ? 1 : 0;
    scratch.position.set(p[b], p[b + 1] + lift, p[b + 2]);
    scratch.euler.set(angles[b], angles[b + 1], angles[b + 2]);
    scratch.quaternion.setFromEuler(scratch.euler);
    scratch.scale.set(size, size, size);
    scratch.matrix.compose(scratch.position, scratch.quaternion, scratch.scale);
    glyphMeshes[glyphMeshOf[i]].setMatrixAt(instanceSlot[i], scratch.matrix);
  }
  for (const mesh of glyphMeshes) mesh.instanceMatrix.needsUpdate = true;
}

// Spec camera: ortho-ish (FOV 20) lateral dolly, then a tilt down onto the
// pile. Progress is act-relative from the timeline data, never hard bars.
function updateCamera(frame) {
  const secondsPerBar = TIMING.secondsPerBar;
  const actStart = (actEntry.startBar - 1) * secondsPerBar;
  const actLength = (actEntry.endBar - actEntry.startBar + 1) * secondsPerBar;
  const progress = Math.min(Math.max((frame.time - actStart) / actLength, 0), 1);
  const dolly = Math.min(progress / 0.65, 1);
  const tilt = Math.min(Math.max((progress - 0.55) / 0.45, 0), 1);
  camera.position.set((dolly * 2 - 1) * 7 + frame.audio.kick * 0.12, 7.5 - progress * 2, CAMERA_DISTANCE);
  scratch.position.set(0, 4 - tilt * 2.8, 0);
  camera.lookAt(scratch.position);
}

function render(renderer, target) {
  renderer.setRenderTarget(target);
  renderer.render(world, camera);
}

function resize(width, height) {
  if (!camera) return;
  camera.aspect = width / height;
  camera.updateProjectionMatrix();
}

function dispose() {
  if (!world) return;
  world.traverse((node) => {
    if (node.isMesh) {
      node.geometry.dispose();
      if (node.material !== letterMaterial) node.material.dispose();
    }
  });
  letterMaterial.dispose();
  world.clear();
  glyphMeshes.length = 0;
  physics = null;
  THREE = null;
  world = null;
  camera = null;
}

export const act1Scene = {
  id: "act1",
  init,
  update,
  render,
  resize,
  dispose,
};
