// Act 2: Mandelbulb raymarch -- power morph 8 -> 3.2, orbit-trap coloring,
// half-res render + bilinear upsample, camera fly-in with dynamic FOV.
// Pure helpers are exported for node tests; three is injected via
// createAct2Scene(THREE) instead of imported, because the run folder has no
// node_modules and tests/act2.test.js must import this module under node.
// GLSL lives in ./act2-shaders.js; constants and material setup in
// ./act2-setup.js (the tested constants are re-exported here).

import { TIMING } from "../config.js";
import { TIMELINE } from "../core/timeline.js";
import {
  CAMERA_AXIS_UNIT,
  CAMERA_DISTANCE_END,
  CAMERA_DISTANCE_START,
  CAMERA_FOV_END,
  CAMERA_FOV_START,
  KICK_SHAKE,
  POWER_END,
  POWER_START,
  RENDER_SCALE,
  SHAKE_FREQUENCIES,
  createPaletteTexture,
  createQuadMaterial,
  createUniforms,
} from "./act2-setup.js";
import { RAYMARCH_FRAGMENT, UPSAMPLE_FRAGMENT } from "./act2-shaders.js";

export {
  CAMERA_DISTANCE_END,
  CAMERA_DISTANCE_START,
  CAMERA_FOV_END,
  CAMERA_FOV_START,
  POWER_END,
  POWER_START,
};

const SCENE_ID = "act2";

function clamp01(value) {
  return Math.min(Math.max(value, 0), 1);
}

// Symmetric cubic ease; the golden pin lives in tests/act2.test.js.
function easeInOutCubic(value) {
  const t = clamp01(value);
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function easedLerp(from, to, progress) {
  return from + (to - from) * easeInOutCubic(progress);
}

/**
 * Mandelbulb power at an act progress: eased morph POWER_START -> POWER_END.
 * @param {number} progress act progress in [0, 1], clamped
 * @returns {number} fractal power in [POWER_END, POWER_START]
 */
export function mandelbulbPowerAt(progress) {
  return easedLerp(POWER_START, POWER_END, progress);
}

/**
 * Camera distance to the fractal center during the fly-in.
 * @param {number} progress act progress in [0, 1], clamped
 * @returns {number} distance in world units, strictly decreasing
 */
export function flyInDistanceAt(progress) {
  return easedLerp(CAMERA_DISTANCE_START, CAMERA_DISTANCE_END, progress);
}

/**
 * Camera field of view during the fly-in; widens as the camera dives in.
 * @param {number} progress act progress in [0, 1], clamped
 * @returns {number} FOV in degrees, strictly increasing
 */
export function flyInFovAt(progress) {
  return easedLerp(CAMERA_FOV_START, CAMERA_FOV_END, progress);
}

// Per-scene state: created once by createAct2Scene and mutated by the
// module-level helpers below, so no factory body exceeds the size cap.
function createAct2State() {
  return {
    halfTarget: null,
    quadScene: null,
    quadCamera: null,
    quadMesh: null,
    quadGeometry: null,
    raymarchMaterial: null,
    upsampleMaterial: null,
    paletteTexture: null,
    uniforms: null,
    actStartSeconds: 0,
    actEndSeconds: 0,
  };
}

function initAct2(state, THREE) {
  const act = TIMELINE.find((entry) => entry.scene === SCENE_ID);
  if (!act) {
    throw new Error(`act2: timeline has no entry for scene "${SCENE_ID}"`);
  }
  state.actStartSeconds = (act.startBar - 1) * TIMING.secondsPerBar;
  state.actEndSeconds = act.endBar * TIMING.secondsPerBar;

  state.paletteTexture = createPaletteTexture(THREE);
  state.uniforms = createUniforms(THREE, state.paletteTexture);

  state.quadScene = new THREE.Scene();
  state.quadCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  state.quadGeometry = new THREE.PlaneGeometry(2, 2);
  state.raymarchMaterial = createQuadMaterial(THREE, state.uniforms, RAYMARCH_FRAGMENT);
  state.upsampleMaterial = createQuadMaterial(THREE, { uScene: { value: null } }, UPSAMPLE_FRAGMENT);
  state.quadMesh = new THREE.Mesh(state.quadGeometry, state.raymarchMaterial);
  state.quadScene.add(state.quadMesh);

  state.halfTarget = new THREE.WebGLRenderTarget(2, 2, {
    type: THREE.HalfFloatType,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    depthBuffer: false,
    stencilBuffer: false,
  });
  state.upsampleMaterial.uniforms.uScene.value = state.halfTarget.texture;
}

function updateAct2(state, frame) {
  const progress = clamp01((frame.time - state.actStartSeconds) / (state.actEndSeconds - state.actStartSeconds));
  state.uniforms.uPower.value = mandelbulbPowerAt(progress);
  state.uniforms.uTime.value = frame.time;
  state.uniforms.uFovTan.value = Math.tan((flyInFovAt(progress) * Math.PI) / 360);
  const distance = flyInDistanceAt(progress);
  const shake = frame.audio.kick * KICK_SHAKE;
  state.uniforms.uCamPos.value.set(
    CAMERA_AXIS_UNIT[0] * distance + shake * Math.sin(frame.time * SHAKE_FREQUENCIES[0]),
    CAMERA_AXIS_UNIT[1] * distance + shake * Math.sin(frame.time * SHAKE_FREQUENCIES[1]),
    CAMERA_AXIS_UNIT[2] * distance + shake * Math.sin(frame.time * SHAKE_FREQUENCIES[2]),
  );
}

function renderAct2(state, renderer, target) {
  state.quadMesh.material = state.raymarchMaterial;
  renderer.setRenderTarget(state.halfTarget);
  renderer.render(state.quadScene, state.quadCamera);
  state.quadMesh.material = state.upsampleMaterial;
  renderer.setRenderTarget(target);
  renderer.render(state.quadScene, state.quadCamera);
}

function resizeAct2(state, w, h) {
  state.halfTarget.setSize(Math.max(1, Math.floor(w * RENDER_SCALE)), Math.max(1, Math.floor(h * RENDER_SCALE)));
  state.uniforms.uAspect.value = w / Math.max(1, h);
}

function disposeAct2(state) {
  state.halfTarget.dispose();
  state.quadGeometry.dispose();
  state.raymarchMaterial.dispose();
  state.upsampleMaterial.dispose();
  state.paletteTexture.dispose();
}

/**
 * Creates the act 2 scene honoring the scene contract
 * {id, init, update, render, resize, dispose}. three is injected, never
 * imported (see header); main.js passes the three.js r170 namespace.
 * @param {object} THREE the three.js module namespace
 * @returns {object} the scene
 */
export function createAct2Scene(THREE) {
  const state = createAct2State();
  return {
    id: SCENE_ID,

    // ctx (registry, audio, rng) is not required: every resource is private.
    init: () => initAct2(state, THREE),
    update: (frame) => updateAct2(state, frame),
    render: (renderer, target) => renderAct2(state, renderer, target),
    resize: (w, h) => resizeAct2(state, w, h),
    dispose: () => disposeAct2(state),
  };
}