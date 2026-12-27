/**
 * The second act scene: the Mandelbulb, raymarched in one fullscreen pass
 * at half resolution and upsampled. Power animates 8 -> 3.2 across the act
 * through a pure helper; the camera flies inward along the fractal axis
 * from the timeline's cameraPath, with shake driven by the shared uKick.
 * THREE is injected at init; this module never imports three or audio.
 */
import { actProgress } from '../core/timeline.js';
import { createHdRenderTargetManager } from '../gfx/renderer.js';
import {
  mandelbulbBlitFrag,
  mandelbulbFrag,
  mandelbulbVert,
} from '../gfx/shaders/mandelbulb.js';

/** Power exponent at the act start: the dense, spiky shape. */
export const MANDELBULB_POWER_START = 8;

/** Power exponent at the act end: the smooth, heart-like shape. */
export const MANDELBULB_POWER_END = 3.2;

/** Camera radius at the act start, in fractal units. */
export const FLIGHT_START_RADIUS = 3.2;

/** Camera radius at the act end, inside the surface detail. */
export const FLIGHT_END_RADIUS = 1.05;

/** Field of view at the act start, in degrees. */
export const FLIGHT_FOV_START_DEGREES = 60;

/** Field of view at the act end, in degrees. */
export const FLIGHT_FOV_END_DEGREES = 35;

/** Camera shake amplitude in fractal units at full uKick. */
export const FLIGHT_SHAKE_UNITS = 0.02;

/** Extra field of view in degrees added at full uKick. */
export const FLIGHT_KICK_FOV_DEGREES = 4;

/**
 * Linear mix of two values by a factor in [0, 1]; exact at both ends,
 * which the act's first and last frames rely on.
 * @param {number} start
 * @param {number} end
 * @param {number} factor
 * @returns {number}
 */
const mixValues = (start, end, factor) =>
  factor === 1 ? end : start + (end - start) * factor;

/**
 * The Mandelbulb power exponent for an act-local progress: 8 at the act
 * start, 3.2 at its end, linear in between; out-of-range progress clamps.
 * @param {number} progress Act progress in [0, 1].
 * @returns {number} Power exponent in [3.2, 8].
 */
export function mandelbulbPower(progress) {
  const clamped = Math.min(Math.max(progress, 0), 1);
  return mixValues(MANDELBULB_POWER_START, MANDELBULB_POWER_END, clamped);
}

/**
 * The half-resolution render target size: floor-halved per axis, never
 * below 1 px, so the upsample pass always has a valid texture.
 * @param {number} width Full size in pixels.
 * @param {number} height Full size in pixels.
 * @returns {{ width: number, height: number }} Target size in pixels.
 */
export function halfTargetSize(width, height) {
  return {
    width: Math.max(1, Math.floor(width / 2)),
    height: Math.max(1, Math.floor(height / 2)),
  };
}

/**
 * The 0-based iteration where a Mandelbulb orbit escapes its escape
 * radius, or maxSteps when it never escapes (inside the set or stuck at
 * the origin). JS mirror of the shader's inner orbit loop, so node:test
 * pins the step cap; the GLSL keeps the same structure.
 * @param {{ x: number, y: number, z: number }} position Orbit start.
 * @param {number} power Power exponent.
 * @param {number} maxSteps Step budget; the result never exceeds it.
 * @returns {number} Completed iterations in [0, maxSteps].
 */
export function mandelbulbEscapeSteps(position, power, maxSteps) {
  let orbitX = position.x;
  let orbitY = position.y;
  let orbitZ = position.z;
  let radius = Math.hypot(orbitX, orbitY, orbitZ);
  for (let step = 0; step < maxSteps; step += 1) {
    if (radius > 2.0) return step;
    if (radius < 0.0001) return maxSteps;
    const theta = Math.acos(Math.min(Math.max(orbitZ / radius, -1), 1)) * power;
    const phi = Math.atan2(orbitY, orbitX) * power;
    const nextRadius = radius ** power;
    orbitX = nextRadius * Math.sin(theta) * Math.cos(phi) + position.x;
    orbitY = nextRadius * Math.sin(theta) * Math.sin(phi) + position.y;
    orbitZ = nextRadius * Math.cos(theta) + position.z;
    radius = Math.hypot(orbitX, orbitY, orbitZ);
  }
  return maxSteps;
}

/**
 * The camera pose for the fractal-axis flight: the radius flies from start
 * to end along the fractal's z axis and the field of view narrows with
 * progress. A cameraPath of any other type (or none) parks the camera at
 * the act start: the timeline data, not this scene, picks the behavior.
 * @param {number} progress Act progress in [0, 1].
 * @param {{ type: string } | null} cameraPath The act's timeline cameraPath.
 * @returns {{ position: {x: number, y: number, z: number}, target: {x: number, y: number, z: number}, fovDegrees: number }}
 */
export function fractalAxisFlight(progress, cameraPath) {
  const clamped = Math.min(Math.max(progress, 0), 1);
  const factor = cameraPath && cameraPath.type === 'fractal-axis-flight' ? clamped : 0;
  return {
    position: { x: 0, y: 0, z: mixValues(FLIGHT_START_RADIUS, FLIGHT_END_RADIUS, factor) },
    target: { x: 0, y: 0, z: 0 },
    fovDegrees: mixValues(FLIGHT_FOV_START_DEGREES, FLIGHT_FOV_END_DEGREES, factor),
  };
}

/**
 * Create the second act scene.
 *
 * @param {{ id?: string }} [options] Override the scene id (defaults to
 *   'mandelbulb', matching the timeline act table).
 * @returns {Scene} A scene implementing the contract in core/contracts.js.
 *   init additionally receives THREE in its context: the injected three.js
 *   namespace (contract rule 2 - no imported singletons).
 */
// The preallocated scene record: every field a step touches lives here,
// so the steps are plain functions and the factory stays thin.
function createMandelbulbState() {
  return {
    three: null,
    targetManager: null,
    halfTarget: null,
    quadGeometry: null,
    fullScreenCamera: null,
    raymarchScene: null,
    raymarchMesh: null,
    blitScene: null,
    blitMesh: null,
    raymarchMaterial: null,
    blitMaterial: null,
    cameraPosition: null,
    cameraTarget: null,
    cameraForward: null,
    cameraRight: null,
    cameraUp: null,
    worldUp: null,
    shakeOffset: null,
    released: false,
  };
}

// The init step: the pre-allocated per-frame vectors (the zero-allocation
// rule) and the raymarch + blit materials.
function initScene(state, ctx) {
  state.three = ctx.THREE;
  const { Vector2, Vector3 } = state.three;
  state.cameraPosition = new Vector3();
  state.cameraTarget = new Vector3();
  state.cameraForward = new Vector3();
  state.cameraRight = new Vector3();
  state.cameraUp = new Vector3();
  state.worldUp = new Vector3(0, 1, 0);
  state.shakeOffset = new Vector3();
  state.raymarchMaterial = new state.three.ShaderMaterial({
    uniforms: {
      uResolution: { value: new Vector2() },
      uPower: { value: MANDELBULB_POWER_START },
      uKick: { value: 0 },
      uCameraPosition: { value: state.cameraPosition },
      uCameraRight: { value: state.cameraRight },
      uCameraUp: { value: state.cameraUp },
      uCameraForward: { value: state.cameraForward },
      uTanHalfFov: { value: Math.tan((FLIGHT_FOV_START_DEGREES * Math.PI) / 360) },
    },
    vertexShader: mandelbulbVert,
    fragmentShader: mandelbulbFrag,
  });
  state.blitMaterial = new state.three.ShaderMaterial({
    uniforms: { uTexture: { value: null } },
    vertexShader: mandelbulbVert,
    fragmentShader: mandelbulbBlitFrag,
  });
  buildSceneGraph(state);
  ctx.dispose.register(() => releaseResources(state));
}

// One shared quad and camera feed two single-mesh scenes: the raymarch
// and the upsample blit. The quad is the whole screen, so it never
// frustum-culls.
function buildSceneGraph(state) {
  const three = state.three;
  state.quadGeometry = new three.PlaneGeometry(2, 2);
  state.fullScreenCamera = new three.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  state.raymarchScene = new three.Scene();
  state.raymarchMesh = new three.Mesh(state.quadGeometry, state.raymarchMaterial);
  state.raymarchMesh.frustumCulled = false;
  state.raymarchScene.add(state.raymarchMesh);
  state.blitScene = new three.Scene();
  state.blitMesh = new three.Mesh(state.quadGeometry, state.blitMaterial);
  state.blitMesh.frustumCulled = false;
  state.blitScene.add(state.blitMesh);
}

// The resize step: the half-resolution target, created or resized.
function resizeScene(state, width, height) {
  if (!state.three) return;
  const size = halfTargetSize(width, height);
  if (!state.targetManager) {
    state.targetManager = createHdRenderTargetManager(state.three, size);
    state.halfTarget = state.targetManager.createTarget(size.width, size.height);
  } else {
    state.targetManager.resize(size.width, size.height);
  }
}

function updateScene(state, frame) {
  if (!state.three) return;
  const progress = frame.act ? actProgress(frame.act, frame.time) : 0;
  const pose = fractalAxisFlight(progress, frame.act ? frame.act.cameraPath : null);
  const kick = frame.features ? frame.features.kick : 0;
  // Deterministic shake from piece time, scaled by the shared uKick.
  const shake = FLIGHT_SHAKE_UNITS * kick;
  state.shakeOffset.set(
    Math.sin(frame.time * 31.0) * shake,
    Math.sin(frame.time * 47.0 + 1.7) * shake,
    Math.sin(frame.time * 39.0 + 2.9) * shake,
  );
  state.cameraPosition.set(
    pose.position.x + state.shakeOffset.x,
    pose.position.y + state.shakeOffset.y,
    pose.position.z + state.shakeOffset.z,
  );
  state.cameraTarget.set(pose.target.x, pose.target.y, pose.target.z);
  state.cameraForward.subVectors(state.cameraTarget, state.cameraPosition).normalize();
  state.cameraRight.crossVectors(state.cameraForward, state.worldUp).normalize();
  state.cameraUp.crossVectors(state.cameraRight, state.cameraForward).normalize();
  state.raymarchMaterial.uniforms.uPower.value = mandelbulbPower(progress);
  state.raymarchMaterial.uniforms.uKick.value = kick;
  const fovDegrees = pose.fovDegrees + kick * FLIGHT_KICK_FOV_DEGREES;
  state.raymarchMaterial.uniforms.uTanHalfFov.value = Math.tan((fovDegrees * Math.PI) / 360);
}

function renderScene(state, renderer, target) {
  if (!state.three || !state.halfTarget) return;
  state.raymarchMaterial.uniforms.uResolution.value.set(state.halfTarget.width, state.halfTarget.height);
  state.blitMaterial.uniforms.uTexture.value = state.halfTarget.texture;
  // One raymarch pass at half resolution, then the upsample blit.
  renderer.setRenderTarget(state.halfTarget);
  renderer.render(state.raymarchScene, state.fullScreenCamera);
  renderer.setRenderTarget(target);
  renderer.render(state.blitScene, state.fullScreenCamera);
  renderer.setRenderTarget(null);
}

function releaseResources(state) {
  if (state.released) return;
  state.released = true;
  if (state.targetManager) state.targetManager.dispose();
  if (state.raymarchMaterial) state.raymarchMaterial.dispose();
  if (state.blitMaterial) state.blitMaterial.dispose();
  if (state.quadGeometry) state.quadGeometry.dispose();
  state.targetManager = null;
  state.halfTarget = null;
  state.quadGeometry = null;
  state.fullScreenCamera = null;
  state.raymarchScene = null;
  state.raymarchMesh = null;
  state.blitScene = null;
  state.blitMesh = null;
  state.raymarchMaterial = null;
  state.blitMaterial = null;
  state.cameraPosition = null;
  state.cameraTarget = null;
  state.cameraForward = null;
  state.cameraRight = null;
  state.cameraUp = null;
  state.worldUp = null;
  state.shakeOffset = null;
}

export function createMandelbulbScene(options = {}) {
  const id = options.id || 'mandelbulb';
  const state = createMandelbulbState();
  return {
    id,
    init: (ctx) => initScene(state, ctx),
    update: (frame) => updateScene(state, frame),
    render: (renderer, target) => renderScene(state, renderer, target),
    resize: (width, height) => resizeScene(state, width, height),
    dispose: () => releaseResources(state),
  };
}
