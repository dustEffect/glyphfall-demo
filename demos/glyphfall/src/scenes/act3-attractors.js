// Act 3 "attractors": 500k GPU particles integrating the Lorenz, Aizawa and
// Thomas vector fields with uniform morphing, ping-pong feedback trails
// (fade 0.96) and speed coloring; the count auto-reduces with a warning under
// frame pressure. Pure logic lives in ./act3-physics.js, the GPU pipeline in
// ./act3-gpgpu.js and the GLSL in ./act3-shaders.js; three.js is imported
// lazily inside init() only, so this module loads under `node --test`
// (three is browser-only). init() is async: a manager that does not await
// simply gets no-op frames until three has loaded (no GL work, no crash,
// before the module is ready).

import { ACCEPTANCE, ACTS, TIMING } from "../config.js";
import {
  SIM_UNIFORM_LAYOUT,
  attractorWeights,
  createSimUniformHolder,
  morphPhase,
  writeSimUniforms,
} from "./act3-physics.js";
import { createAct3Gpgpu } from "./act3-gpgpu.js";
import {
  COMPOSITE_FRAGMENT,
  POINTS_FRAGMENT,
  POINTS_VERTEX,
  QUAD_VERTEX,
  SIM_FRAGMENT,
  TRAIL_FRAGMENT,
} from "./act3-shaders.js";

/** Particle budget for the act (acceptance floor, single source: config). */
export const PARTICLE_COUNT = ACCEPTANCE.minParticles;

/** Trail feedback fade per frame (spec: accumulation with fade 0.96). */
export const TRAIL_FADE = 0.96;

// Act timing derived from the config bar map (contract rule 4: no scene
// hard-codes bars or seconds).
const ACT3 = ACTS.find((act) => act.name === "attractors");
const ACT3_START_SECONDS = (ACT3.startBar - 1) * TIMING.secondsPerBar;
const ACT3_DURATION_SECONDS = (ACT3.endBar - ACT3.startBar + 1) * TIMING.secondsPerBar;

// Camera: elliptical orbit with the radius modulated by the mid band and
// kick shake (spec camera section, act 3).
const CAMERA_FOV = 60;
const CAMERA_NEAR = 0.1;
const CAMERA_FAR = 400;
const ORBIT_RADIUS = 30; // world units
const ORBIT_ECCENTRICITY = 1.35; // x/z axis ratio of the ellipse
const ORBIT_SPEED = 0.1; // radians per second
const ORBIT_MID_GAIN = 8; // radius growth per unit of mid band
const ORBIT_HEIGHT = 12; // camera height, world units
const KICK_SHAKE = 0.5; // shake amplitude per unit of uKick, world units
const LOOK_AT_LORENZ_Z = 18; // look-at height while Lorenz dominates

// Points: world size and band response (contract: size/brightness follow the bands).
const POINT_BASE_SIZE = 0.09; // world units
const POINT_BAND_GAIN = 1.5; // size multiplier per unit of high band
const GLOW_BASE = 0.6;
const GLOW_BAND_GAIN = 0.9; // brightness multiplier per unit of mid band

const MAX_SIM_DELTA = 0.05; // clamp spikes (tab switches) so the sim stays stable

// Per-scene state: created once by createAct3Scene and mutated by the
// module-level helpers below, so no factory body exceeds the size cap.
function createAct3State() {
  return {
    three: null, // three module namespace; set by init()
    disposed: false,
    lastFrameTime: null,
    viewportWidth: ACCEPTANCE.targetWidth,
    viewportHeight: ACCEPTANCE.targetHeight,
    weights: { lorenz: 1, aizawa: 0, thomas: 0 }, // preallocated scratch
    simHolder: createSimUniformHolder(),
    gpgpu: createAct3Gpgpu(), // GPU rig, targets, passes, pressure
    camera: null,
  };
}

function pointScale(state) {
  return state.viewportHeight / (2 * Math.tan((CAMERA_FOV * Math.PI) / 360));
}

// Builds three.js uniforms from the pure SIM_UNIFORM_LAYOUT: one entry per
// uniform, vec3 entries becoming preallocated Vector3s.
function uniformsFromLayout(state, layout) {
  const uniforms = {};
  for (const entry of layout) {
    uniforms[entry.name] = { value: entry.type === "vec3" ? new state.three.Vector3() : 0 };
  }
  return uniforms;
}

async function initAct3(state, ctx) {
  state.three = await import("three");
  if (typeof ctx.rng !== "function") {
    throw new Error("act3 init: ctx.rng (seeded generator) is required");
  }
  state.camera = new state.three.PerspectiveCamera(
    CAMERA_FOV,
    state.viewportWidth / state.viewportHeight,
    CAMERA_NEAR,
    CAMERA_FAR,
  );
  state.gpgpu.bind(state.three, ctx.rng);
  state.gpgpu.buildRig();
  createMaterials(state);
  state.gpgpu.simScene.add(new state.three.Mesh(state.gpgpu.quadGeometry, state.gpgpu.simMaterial));
}

// The four scene materials share depth-off options; only blending differs.
function makeMaterial(state, vertexShader, fragmentShader, uniforms, extra) {
  return new state.three.ShaderMaterial({
    vertexShader,
    fragmentShader,
    uniforms,
    depthTest: false,
    depthWrite: false,
    ...extra,
  });
}

function createMaterials(state) {
  state.gpgpu.simMaterial = makeMaterial(state, QUAD_VERTEX, SIM_FRAGMENT, {
    ...uniformsFromLayout(state, SIM_UNIFORM_LAYOUT),
    uPositions: { value: null },
  });
  state.gpgpu.pointsMaterial = makeMaterial(
    state,
    POINTS_VERTEX,
    POINTS_FRAGMENT,
    {
      uPositions: { value: null },
      uWeights: { value: new state.three.Vector3(1, 0, 0) },
      uPointSize: { value: POINT_BASE_SIZE },
      uPointScale: { value: pointScale(state) },
      uGlow: { value: GLOW_BASE },
    },
    { blending: state.three.AdditiveBlending, transparent: true },
  );
  // Trail materials: the feedback fade pass and the composite into the
  // composer's HDR target; both overwrite every pixel (NoBlending).
  state.gpgpu.feedbackMaterial = makeMaterial(state, QUAD_VERTEX, TRAIL_FRAGMENT, {
    uTrail: { value: null },
    uFade: { value: TRAIL_FADE },
  });
  state.gpgpu.compositeMaterial = makeMaterial(state, QUAD_VERTEX, COMPOSITE_FRAGMENT, {
    uTrail: { value: null },
  });
}

// Elliptical orbit with mid-modulated radius and kick shake (spec camera).
// Deterministic: theta and the shake come from the piece clock, not state.
function updateCamera(state, frame, time) {
  const theta = time * ORBIT_SPEED;
  const radius = ORBIT_RADIUS + frame.audio.mid * ORBIT_MID_GAIN;
  const shake = frame.audio.kick * KICK_SHAKE;
  state.camera.position.set(
    Math.cos(theta) * radius * ORBIT_ECCENTRICITY + shake * Math.sin(time * 47.0),
    ORBIT_HEIGHT + shake * Math.sin(time * 31.0),
    Math.sin(theta) * radius + shake * Math.cos(time * 53.0),
  );
  // Look where the attractors are: Lorenz sits high on z, the others at origin.
  state.camera.lookAt(0, 0, state.weights.lorenz * LOOK_AT_LORENZ_Z);
}

function updateAct3(state, frame) {
  if (!state.gpgpu.ready || state.disposed) {
    return;
  }
  const time = frame.time;
  const delta =
    state.lastFrameTime === null ? 0 : Math.min(Math.max(time - state.lastFrameTime, 0), MAX_SIM_DELTA);
  state.lastFrameTime = time;

  // Morph schedule from act-local time (config bar map: no hard-coded bars).
  const phase = morphPhase(time - ACT3_START_SECONDS, ACT3_DURATION_SECONDS);
  attractorWeights(phase, state.weights);
  writeSimUniforms(state.simHolder, time, delta, state.weights);
  state.gpgpu.simMaterial.uniforms.uTime.value = state.simHolder.uTime;
  state.gpgpu.simMaterial.uniforms.uDelta.value = state.simHolder.uDelta;
  const w = state.simHolder.uWeights;
  state.gpgpu.simMaterial.uniforms.uWeights.value.set(w[0], w[1], w[2]);
  state.gpgpu.pointsMaterial.uniforms.uWeights.value.set(w[0], w[1], w[2]);

  // Bands drive point size and glow (contract: particles react to the music).
  state.gpgpu.pointsMaterial.uniforms.uPointSize.value =
    POINT_BASE_SIZE * (1 + frame.audio.high * POINT_BAND_GAIN);
  state.gpgpu.pointsMaterial.uniforms.uGlow.value = GLOW_BASE * (1 + frame.audio.mid * GLOW_BAND_GAIN);

  // Auto-reduce rule 2: sustained slow frames halve the particle count.
  if (state.gpgpu.observePressure(delta)) {
    console.warn(`act3: frame pressure auto-reduced particles to ${state.gpgpu.particleCount}`);
  }

  updateCamera(state, frame, time);
}

function renderAct3(state, renderer, target) {
  if (state.disposed || !state.three) {
    return; // init() has not finished loading three yet
  }
  state.gpgpu.ensureGpu(renderer, PARTICLE_COUNT);
  const previousAutoClear = renderer.autoClear;
  renderer.autoClear = false;
  state.gpgpu.renderPasses(renderer, target, state.camera);
  renderer.autoClear = previousAutoClear;
}

function resizeAct3(state, width, height) {
  state.viewportWidth = Math.max(Math.floor(width), 1);
  state.viewportHeight = Math.max(Math.floor(height), 1);
  if (state.camera) {
    state.camera.aspect = state.viewportWidth / state.viewportHeight;
    state.camera.updateProjectionMatrix();
  }
  if (state.gpgpu.ready) {
    state.gpgpu.resize(state.viewportWidth, state.viewportHeight);
    state.gpgpu.pointsMaterial.uniforms.uPointScale.value = pointScale(state);
  }
}

function disposeAct3(state) {
  if (state.disposed) {
    return;
  }
  state.disposed = true;
  state.gpgpu.dispose(); // every GPU resource lives in the gpgpu owner now
}

/**
 * Creates the act 3 scene (scene contract: {id, init, update, render,
 * resize, dispose}). The app shell registers it and surfaces `particleCount`
 * in __DEMO__.counts (the auto-reduction is reflected there, contract rule).
 * @returns {object} the scene
 */
export function createAct3Scene() {
  const state = createAct3State();
  return {
    id: "act3",
    // Current particle count after any auto-reduction; the app shell surfaces
    // this in __DEMO__.counts (the reduction is reflected there).
    particleCount: PARTICLE_COUNT,
    init: (ctx) => initAct3(state, ctx),
    update: (frame) => updateAct3(state, frame),
    render: (renderer, target) => renderAct3(state, renderer, target),
    resize: (width, height) => resizeAct3(state, width, height),
    dispose: () => disposeAct3(state),
  };
}