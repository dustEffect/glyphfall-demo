/**
 * The first act scene: kinetic typography. LETTER_COUNT SDF letters in one
 * InstancedMesh, each a body in the core letter-physics world: they rain in
 * at a kick-driven rate, pile up on the floor, and the pile settles into
 * the word GLYPHFALL as the act ends. The camera follows the act's
 * dolly-then-tilt cameraPath from the timeline and shakes with the shared
 * uKick. THREE is injected at init; this module never imports three or
 * audio, and the frame context is its only source of bars and features.
 * The word layout (act1-word-layout.js), the camera path (act1-camera.js),
 * the built sets (act1-sets.js) and the shaders (gfx/shaders/act1.js) live
 * in their own modules; the factory is a thin record + named step builders
 * (legibility rule).
 */
import { actProgress } from '../core/timeline.js';
import { LETTER_COUNT } from '../core/config.js';
import { createLetterPhysicsWorld, stepLetterPhysics } from '../core/letter-physics.js';
import { CAMERA_FOV_FALLBACK, CAMERA_SHAKE_UNITS, dollyThenTilt } from './act1-camera.js';
import { WORD, createWordTargets } from './act1-word-layout.js';
import { buildFloorSet, buildLettersSet, buildRainSet, buildSpawnPlan } from './act1-sets.js';
import { createSdfAtlasTexture } from '../gfx/sdf-atlas.js';

export { WORD, WORD_SCALE, WORD_LETTER_SPACING, WORD_LATERAL_SPREAD, WORD_DEPTH, createWordTargets } from './act1-word-layout.js';
export { CAMERA_FOV_FALLBACK, CAMERA_SHAKE_UNITS, CAMERA_POSES, dollyThenTilt } from './act1-camera.js';

/** Guide spring stiffness, in 1/s^2 (pulls each letter to its word slot). */
export const WORD_GUIDE_STIFFNESS = 40;
/** Guide spring damping, in 1/s (near-critical for the stiffness). */
export const WORD_GUIDE_DAMPING = 14;
/** Act progress at which the rain stops and the pile stops growing. */
export const SPAWN_END_PROGRESS = 0.72;
/** Act progress at which the letters start settling into the word. */
export const GUIDE_START_PROGRESS = 0.75;

// Scene choreography, in world units and act-progress fractions: the scene
// holds no bars or seconds (timeline rule), only fractions of its own act.
const BASE_SPAWN_RATE = 24; // letters/s; alone fits all 400 in the spawn phase
const KICK_SPAWN_RATE = 30; // extra letters/s at full uKick
const MAX_STEP_DT = 0.1; // seconds; clamps seek jumps for the physics
const ORIENTATION_GUIDE_RATE = 8; // 1/s; faces re-align during the settle

// The preallocated scene record: every field a step builder touches lives
// here, so the builders are plain functions and the factory stays thin.
function createInitialState(id) {
  return {
    id,
    three: null,
    world: null,
    scene: null,
    camera: null,
    letterGeometry: null,
    letterMaterial: null,
    lettersMesh: null,
    rainGeometry: null,
    rainMaterial: null,
    rainPoints: null,
    floorGeometry: null,
    floorMaterial: null,
    floorMesh: null,
    atlasData: null,
    atlasTexture: null,
    registerResource: null,
    guide: { targets: null, stiffness: WORD_GUIDE_STIFFNESS, damping: WORD_GUIDE_DAMPING },
    pose: { position: { x: 0, y: 0, z: 0 }, target: { x: 0, y: 0, z: 0 }, fovDegrees: 0 },
    spawnPlan: { positions: null, velocity: null, scale: null, spin: null, glyph: null, seed: null },
    scratchPosition: null,
    scratchQuaternion: null,
    scratchScale: null,
    scratchMatrix: null,
    scratchTarget: null,
    lastTime: null,
    spawnCursor: 0,
    spawnBudget: 0,
    released: false,
  };
}

// The init step: the physics world, the word layout, the preallocated
// scratch objects, the built sets, the camera and the scene graph.
function initScene(state, ctx) {
  state.three = ctx.THREE;
  state.registerResource = ctx.dispose.register;
  state.world = createLetterPhysicsWorld();
  const layout = createWordTargets(WORD);
  state.guide.targets = layout.targets;
  const { Vector3, Quaternion, Matrix4 } = state.three;
  state.scratchPosition = new Vector3();
  state.scratchQuaternion = new Quaternion();
  state.scratchScale = new Vector3(1, 1, 1);
  state.scratchMatrix = new Matrix4();
  state.scratchTarget = new Vector3();
  buildSpawnPlan(state, layout);
  buildLettersSet(state);
  // The signal emissive map comes from the startup bag: the pbr-sets
  // generator runs before the scenes generator, so it is ready at init.
  state.letterMaterial.uniforms.uEmissive.value = ctx.pbr ? ctx.pbr.signal.emissive : null;
  buildRainSet(state);
  buildFloorSet(state);
  state.camera = new state.three.PerspectiveCamera(CAMERA_FOV_FALLBACK, 1, 0.1, 300);
  state.scene = new state.three.Scene();
  state.scene.add(state.lettersMesh, state.rainPoints, state.floorMesh);
  ctx.dispose.register(() => releaseResources(state));
}

// The update step: spawn, settle, physics and camera, all allocation-free
// over the preallocated state.
function updateScene(state, frame) {
  if (!state.three || !state.world) return;
  const time = frame.time;
  const dt = state.lastTime === null ? 0 : Math.min(time - state.lastTime, MAX_STEP_DT);
  state.lastTime = time;
  const progress = frame.act ? actProgress(frame.act, time) : 0;
  const kick = frame.features ? frame.features.kick : 0;
  spawnLetters(state, dt, progress, kick);
  const guiding = progress >= GUIDE_START_PROGRESS;
  if (guiding) settleOrientations(state, dt);
  stepLetterPhysics(state.world, dt, guiding ? state.guide : null);
  updateCamera(state, progress, kick, time, frame.act ? frame.act.cameraPath : null);
  state.letterMaterial.uniforms.uKick.value = kick;
  state.letterMaterial.uniforms.uHigh.value = frame.features ? frame.features.high : 0;
  state.rainMaterial.uniforms.uTime.value = time;
  state.rainMaterial.uniforms.uKick.value = kick;
}

// The spawn step: a kick-driven rate on top of a baseline that guarantees
// the whole pile is airborne before the settle.
function spawnLetters(state, dt, progress, kick) {
  if (progress >= SPAWN_END_PROGRESS || state.spawnCursor >= LETTER_COUNT) return;
  state.spawnBudget += dt * (BASE_SPAWN_RATE + KICK_SPAWN_RATE * kick);
  while (state.spawnBudget >= 1 && state.spawnCursor < LETTER_COUNT) {
    state.spawnBudget -= 1;
    const index = state.spawnCursor;
    const i3 = index * 3;
    state.world.active[index] = 1;
    state.world.positions[i3] = state.spawnPlan.positions[i3];
    state.world.positions[i3 + 1] = state.spawnPlan.positions[i3 + 1];
    state.world.positions[i3 + 2] = state.spawnPlan.positions[i3 + 2];
    state.world.velocities[i3] = state.spawnPlan.velocity[i3];
    state.world.velocities[i3 + 1] = state.spawnPlan.velocity[i3 + 1];
    state.world.velocities[i3 + 2] = 0;
    state.world.angularVelocities[i3 + 2] = state.spawnPlan.spin[i3 + 2];
    state.spawnCursor += 1;
  }
}

// The settle step: the word only reads with faces toward the camera, so
// the orientations are pulled to identity and the spin is killed.
function settleOrientations(state, dt) {
  const keep = Math.exp(-ORIENTATION_GUIDE_RATE * dt);
  const blend = 1 - keep;
  const orientations = state.world.orientations;
  const angularVelocities = state.world.angularVelocities;
  for (let index = 0; index < LETTER_COUNT; index += 1) {
    if (!state.world.active[index]) continue;
    const i3 = index * 3;
    angularVelocities[i3] = 0;
    angularVelocities[i3 + 1] = 0;
    angularVelocities[i3 + 2] = 0;
    const i4 = index * 4;
    const qx = orientations[i4] * keep;
    const qy = orientations[i4 + 1] * keep;
    const qz = orientations[i4 + 2] * keep;
    const qw = orientations[i4 + 3] * keep + blend;
    const length = Math.hypot(qx, qy, qz, qw) || 1;
    orientations[i4] = qx / length;
    orientations[i4 + 1] = qy / length;
    orientations[i4 + 2] = qz / length;
    orientations[i4 + 3] = qw / length;
  }
}

// The camera step: the timeline pose (dolly-then-tilt) plus the uKick
// shake, written into the preallocated pose and camera.
function updateCamera(state, progress, kick, time, path) {
  dollyThenTilt(progress, path, state.pose);
  const camera = state.camera;
  if (camera.fov !== state.pose.fovDegrees) {
    camera.fov = state.pose.fovDegrees;
    camera.updateProjectionMatrix();
  }
  const shake = CAMERA_SHAKE_UNITS * kick;
  camera.position.set(
    state.pose.position.x + Math.sin(time * 31.0) * shake,
    state.pose.position.y + Math.sin(time * 47.0 + 1.7) * shake,
    state.pose.position.z + Math.sin(time * 39.0 + 2.9) * shake,
  );
  state.scratchTarget.set(state.pose.target.x, state.pose.target.y, state.pose.target.z);
  camera.lookAt(state.scratchTarget);
}

// The render step: push every letter's pose into the InstancedMesh (the
// atlas texture is built lazily on the first render), then draw the scene.
function renderScene(state, renderer, target) {
  if (!state.three || !state.lettersMesh) return;
  if (!state.atlasTexture) {
    // The atlas texture wants the renderer for max anisotropy, which the
    // scene only receives at render time: build it once, here.
    state.atlasTexture = createSdfAtlasTexture(state.three, renderer, state.atlasData);
    state.registerResource(state.atlasTexture);
    state.letterMaterial.uniforms.uAtlas.value = state.atlasTexture;
  }
  const positions = state.world.positions;
  const orientations = state.world.orientations;
  const active = state.world.active;
  for (let index = 0; index < LETTER_COUNT; index += 1) {
    const i3 = index * 3;
    const i4 = index * 4;
    const scale = active[index] ? state.spawnPlan.scale[index] : 0;
    state.scratchPosition.set(positions[i3], positions[i3 + 1], positions[i3 + 2]);
    state.scratchQuaternion.set(orientations[i4], orientations[i4 + 1], orientations[i4 + 2], orientations[i4 + 3]);
    state.scratchScale.set(scale, scale, scale);
    state.scratchMatrix.compose(state.scratchPosition, state.scratchQuaternion, state.scratchScale);
    state.lettersMesh.setMatrixAt(index, state.scratchMatrix);
  }
  state.lettersMesh.instanceMatrix.needsUpdate = true;
  renderer.setRenderTarget(target);
  renderer.render(state.scene, state.camera);
  renderer.setRenderTarget(null);
}

// The resize step: the camera aspect follows the drawing buffer.
function resizeScene(state, width, height) {
  if (!state.camera || width <= 0 || height <= 0) return;
  state.camera.aspect = width / height;
  state.camera.updateProjectionMatrix();
}

// The release step: dispose everything the scene built exactly once, then
// null the record.
function releaseResources(state) {
  if (state.released) return;
  state.released = true;
  if (state.lettersMesh) state.lettersMesh.dispose();
  if (state.letterGeometry) state.letterGeometry.dispose();
  if (state.letterMaterial) state.letterMaterial.dispose();
  if (state.rainGeometry) state.rainGeometry.dispose();
  if (state.rainMaterial) state.rainMaterial.dispose();
  if (state.floorGeometry) state.floorGeometry.dispose();
  if (state.floorMaterial) state.floorMaterial.dispose();
  if (state.atlasTexture) state.atlasTexture.dispose();
  state.three = null;
  state.world = null;
  state.scene = null;
  state.camera = null;
  state.lettersMesh = null;
  state.letterGeometry = null;
  state.letterMaterial = null;
  state.rainGeometry = null;
  state.rainMaterial = null;
  state.rainPoints = null;
  state.floorGeometry = null;
  state.floorMaterial = null;
  state.floorMesh = null;
  state.atlasData = null;
  state.atlasTexture = null;
  state.guide.targets = null;
  state.lastTime = null;
  state.spawnCursor = 0;
  state.spawnBudget = 0;
}

/**
 * Create the first act scene.
 *
 * @param {{ id?: string }} [options] Override the scene id (defaults to
 *   'kinetic-typography', matching the timeline act table).
 * @returns {Scene} A scene implementing the contract in core/contracts.js.
 *   init additionally receives THREE and the shared pbr set in its
 *   context: the injected three.js namespace (contract rule 2 - no
 *   imported singletons).
 */
export function createKineticTypographyScene(options = {}) {
  const state = createInitialState(options.id || 'kinetic-typography');
  return {
    id: state.id,
    init: (ctx) => initScene(state, ctx),
    update: (frame) => updateScene(state, frame),
    render: (renderer, target) => renderScene(state, renderer, target),
    resize: (width, height) => resizeScene(state, width, height),
    dispose: () => releaseResources(state),
  };
}
