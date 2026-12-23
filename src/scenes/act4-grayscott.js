// Act 4 "living skin": GPU Gray-Scott reaction-diffusion (512x512, CPU-step seeded,
// kick re-seeded) as a palette heightmap skin. three injected; GLSL in
// ./act4-shaders.js, constants and pass construction in ./act4-setup.js,
// pure helpers in ./act4-physics.js.

import { TIMING } from "../config.js";
import { TIMELINE } from "../core/timeline.js";
import { SIM_ITERATIONS, SIM_SIZE, grayScottParamsAt } from "./act4-physics.js";
import {
  CAMERA_HEIGHT_END,
  CAMERA_HEIGHT_START,
  CAMERA_OFFSET_END,
  CAMERA_OFFSET_START,
  KICK_RISE,
  KICK_SHAKE,
  SEEDS_PER_KICK,
  SHAKE_FREQUENCY,
  createDisplay,
  createSeedTexture,
  createSimPasses,
} from "./act4-setup.js";

const SCENE_ID = "act4";

// Per-scene state: created once by createAct4Scene and mutated by the
// module-level helpers below, so no factory body exceeds the size cap.
function createAct4State() {
  return {
    three: null, // three module namespace; set by init()
    readTarget: null,
    writeTarget: null,
    seedTexture: null,
    quadScene: null,
    quadCamera: null,
    quadMesh: null,
    quadGeometry: null,
    simMaterial: null,
    seedMaterial: null,
    injectMaterial: null,
    displayScene: null,
    displayCamera: null,
    planeGeometry: null,
    displayMaterial: null,
    rng: null,
    actStartSeconds: 0,
    actEndSeconds: 0,
    prevKick: 0,
    seedCount: 0,
    params: {}, // reused Gray-Scott target: steady frames allocate nothing
    seedSlots: [], // pre-allocated kick seed positions, filled in init
  };
}

// Targets made on first render (float-ext test); CPU seed uploads once; RepeatWrapping periodic.
function ensureTargets(state, renderer) {
  if (state.readTarget) return;
  const THREE = state.three;
  const type = renderer.extensions.has("EXT_color_buffer_float")
    ? THREE.FloatType
    : THREE.HalfFloatType;
  const makeTarget = () => {
    const target = new THREE.WebGLRenderTarget(SIM_SIZE, SIM_SIZE, {
      type,
      format: THREE.RGBAFormat,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: false,
      stencilBuffer: false,
    });
    target.texture.wrapS = THREE.RepeatWrapping;
    target.texture.wrapT = THREE.RepeatWrapping;
    return target;
  };
  state.readTarget = makeTarget();
  state.writeTarget = makeTarget();
  state.quadMesh.material = state.seedMaterial;
  renderer.setRenderTarget(state.readTarget);
  renderer.render(state.quadScene, state.quadCamera);
}

function swapTargets(state) {
  const swap = state.readTarget;
  state.readTarget = state.writeTarget;
  state.writeTarget = swap;
}

function updateCamera(state, frame, progress) {
  const height = CAMERA_HEIGHT_START + (CAMERA_HEIGHT_END - CAMERA_HEIGHT_START) * progress;
  const offset = CAMERA_OFFSET_START + (CAMERA_OFFSET_END - CAMERA_OFFSET_START) * progress;
  const shake = frame.audio.kick * KICK_SHAKE;
  state.displayCamera.position.set(
    shake * Math.sin(frame.time * SHAKE_FREQUENCY),
    height,
    offset + shake * Math.cos(frame.time * SHAKE_FREQUENCY),
  );
  state.displayCamera.lookAt(0, 0, 0);
}

function initAct4(state, THREE, ctx) {
  const act = TIMELINE.find((entry) => entry.scene === SCENE_ID);
  if (!act) {
    throw new Error(`act4: timeline has no entry for scene "${SCENE_ID}"`);
  }
  state.actStartSeconds = (act.startBar - 1) * TIMING.secondsPerBar;
  state.actEndSeconds = act.endBar * TIMING.secondsPerBar;
  state.three = THREE;
  state.rng = ctx.rng;
  for (let i = 0; i < SEEDS_PER_KICK; i += 1) state.seedSlots.push({ x: 0, y: 0 });
  state.seedTexture = createSeedTexture(THREE, state.rng);
  createSimPasses(state, THREE);
  createDisplay(state, THREE);
}

function updateAct4(state, frame) {
  if (!state.rng) return;
  const progress = clamp01((frame.time - state.actStartSeconds) / (state.actEndSeconds - state.actStartSeconds));
  grayScottParamsAt(progress, frame.audio.kick, state.params);
  state.simMaterial.uniforms.uDiffusionU.value = state.params.diffusionU;
  state.simMaterial.uniforms.uDiffusionV.value = state.params.diffusionV;
  state.simMaterial.uniforms.uFeed.value = state.params.feed;
  state.simMaterial.uniforms.uKill.value = state.params.kill;
  // A rising kick edge queues a fresh seed cluster for this frame's render.
  if (frame.audio.kick > state.prevKick + KICK_RISE) {
    for (let i = 0; i < SEEDS_PER_KICK; i += 1) {
      state.seedSlots[i].x = state.rng();
      state.seedSlots[i].y = state.rng();
    }
    state.seedCount = SEEDS_PER_KICK;
  }
  state.prevKick = frame.audio.kick;
  updateCamera(state, frame, progress);
}

function renderAct4(state, renderer, target) {
  if (!state.rng) return; // init has not run (or already disposed)
  ensureTargets(state, renderer);
  // Inject queued kick seeds first so they react within this frame's steps.
  for (let i = 0; i < state.seedCount; i += 1) {
    state.injectMaterial.uniforms.uState.value = state.readTarget.texture;
    state.injectMaterial.uniforms.uSeedCenter.value.set(state.seedSlots[i].x, state.seedSlots[i].y);
    state.quadMesh.material = state.injectMaterial;
    renderer.setRenderTarget(state.writeTarget);
    renderer.render(state.quadScene, state.quadCamera);
    swapTargets(state);
  }
  state.seedCount = 0;
  for (let i = 0; i < SIM_ITERATIONS; i += 1) {
    state.simMaterial.uniforms.uState.value = state.readTarget.texture;
    state.quadMesh.material = state.simMaterial;
    renderer.setRenderTarget(state.writeTarget);
    renderer.render(state.quadScene, state.quadCamera);
    swapTargets(state);
  }
  state.displayMaterial.uniforms.uField.value = state.readTarget.texture;
  renderer.setRenderTarget(target);
  renderer.render(state.displayScene, state.displayCamera);
}

function resizeAct4(state, w, h) {
  if (!state.displayCamera) return;
  state.displayCamera.aspect = w / Math.max(1, h);
  state.displayCamera.updateProjectionMatrix();
}

function disposeAct4(state) {
  if (state.readTarget) state.readTarget.dispose();
  if (state.writeTarget) state.writeTarget.dispose();
  if (state.seedTexture) state.seedTexture.dispose();
  if (state.quadGeometry) state.quadGeometry.dispose();
  if (state.planeGeometry) state.planeGeometry.dispose();
  if (state.simMaterial) state.simMaterial.dispose();
  if (state.seedMaterial) state.seedMaterial.dispose();
  if (state.injectMaterial) state.injectMaterial.dispose();
  if (state.displayMaterial) state.displayMaterial.dispose();
  state.readTarget = state.writeTarget = state.seedTexture = null;
  state.quadGeometry = state.planeGeometry = null;
  state.simMaterial = state.seedMaterial = state.injectMaterial = state.displayMaterial = null;
  state.rng = null;
}

/**
 * Creates the act 4 scene honoring the scene contract {id, init, update,
 * render, resize, dispose}; three is injected by main.js (r170 namespace).
 * @param {object} THREE the three.js module namespace
 * @returns {object} the scene
 */
export function createAct4Scene(THREE) {
  const state = createAct4State();
  return {
    id: SCENE_ID,
    init: (ctx) => initAct4(state, THREE, ctx),
    update: (frame) => updateAct4(state, frame),
    render: (renderer, target) => renderAct4(state, renderer, target),
    resize: (w, h) => resizeAct4(state, w, h),
    dispose: () => disposeAct4(state),
  };
}

function clamp01(value) {
  return Math.min(Math.max(value, 0), 1);
}