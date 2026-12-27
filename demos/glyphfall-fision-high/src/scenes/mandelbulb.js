// Act 2 scene (S:22, S:30): a raymarched Mandelbulb at half resolution, upsampled into the act
// target, with the camera flying down the fractal's polar axis under a narrowing field of view.
import {
  MathUtils, Mesh, OrthographicCamera, PlaneGeometry, Scene, ShaderMaterial, Vector2, Vector3,
} from 'three';
import { config } from '../core/config.js';
import { clamp01, easeInOutCubic, lerp } from '../core/easing.js';
import { acts } from '../core/timeline.js';
import { createRenderTarget } from '../gfx/resources.js';
import { fullscreenVertex } from '../gfx/glsl/fullscreen.js';
import { mandelbulbDefines, mandelbulbFragment, upsampleFragment } from '../gfx/glsl/mandelbulb.js';

const SCENE_ID = 'mandelbulb';
/** Lateral drift around the axis (world units) that shrinks to 0, so the dive ends centred. */
const DRIFT_RADIUS = 0.35;
const DRIFT_RADIANS_PER_SECOND = 0.21;
/** Slow roll of the view about its own forward axis: motion without orbiting the origin (C:36). */
const ROLL_RADIANS_PER_SECOND = 0.12;
/** Phase between the shake's x and y, so the two axes do not move in lockstep. */
const SHAKE_PHASE_Y = 1.7;
const TAU = Math.PI * 2;
const HALF = 0.5;
/** Full-screen quad size in clip space and the clip-space camera bounds that frame it. */
const QUAD_SIZE = 2;
const CLIP_MIN = -1, CLIP_MAX = 1, CLIP_NEAR = 0, CLIP_FAR = 1;

/**
 * axisFlight (timeline cameraPath of act 2): from flightStartDistance to flightEndDistance on
 * +z looking at the origin, with a shrinking drift, a roll and kick shake. Writes into `camera`.
 * @param {number} progress 0..1 across the act.
 * @param {number} timeSeconds Seconds since the demo start (drift, roll and shake phase).
 * @param {number} kick uKick envelope, 0..1.
 * @param {{ position: Vector3, forward: Vector3, right: Vector3, up: Vector3, fovDegrees: number }} camera
 * @returns {void}
 */
function writeAxisFlight(progress, timeSeconds, kick, camera) {
  const { mandelbulb, camera: cameraConfig } = config;
  const eased = easeInOutCubic(progress);
  const drift = DRIFT_RADIUS * (1 - eased);
  const driftAngle = timeSeconds * DRIFT_RADIANS_PER_SECOND;
  const shake = cameraConfig.shakeAmplitude * kick;
  const shakePhase = TAU * cameraConfig.shakeFrequencyHz * timeSeconds;
  camera.position.set(
    Math.cos(driftAngle) * drift + Math.sin(shakePhase) * shake,
    Math.sin(driftAngle) * drift + Math.sin(shakePhase + SHAKE_PHASE_Y) * shake,
    lerp(mandelbulb.flightStartDistance, mandelbulb.flightEndDistance, eased));
  camera.forward.copy(camera.position).negate().normalize();
  const roll = timeSeconds * ROLL_RADIANS_PER_SECOND;
  camera.up.set(Math.cos(roll), Math.sin(roll), 0);
  camera.right.crossVectors(camera.forward, camera.up).normalize();
  camera.up.crossVectors(camera.right, camera.forward).normalize();
  camera.fovDegrees = lerp(mandelbulb.fovStart, mandelbulb.fovEnd, eased);
}

/** Camera paths this scene knows, by the timeline's cameraPath id. */
const CAMERA_PATHS = Object.freeze({ axisFlight: writeAxisFlight });

/**
 * The act that shows this scene, with its camera path. The scene reads bars only from this
 * timeline entry, so a transition out of act 2 keeps the camera where act 2 left it.
 * @returns {{ act: object, writeCamera: typeof writeAxisFlight }}
 * @throws {Error} When the timeline has no act for this scene or an unknown camera path.
 */
function findOwnAct() {
  const act = acts.find((candidate) => candidate.scene === SCENE_ID);
  if (!act) throw new Error(`${SCENE_ID}: no act in the timeline shows this scene`);
  const writeCamera = CAMERA_PATHS[act.cameraPath];
  if (!writeCamera) throw new Error(`${SCENE_ID}: unknown camera path "${act.cameraPath}"`);
  return { act, writeCamera };
}

/**
 * One full-screen pass: a quad, its material and a scene to render it with.
 * @returns {{ scene: Scene, material: ShaderMaterial }}
 */
function createPass(registry, geometry, fragmentShader, uniforms) {
  const material = registry.track(new ShaderMaterial({
    vertexShader: fullscreenVertex, fragmentShader: mandelbulbDefines() + fragmentShader, uniforms,
  }));
  const scene = new Scene();
  scene.add(new Mesh(geometry, material));
  return { scene, material };
}

/**
 * Uniforms of the raymarch; the camera vectors are shared by reference, so update() only
 * writes into them.
 * @returns {Record<string, { value: unknown }>}
 */
function createRaymarchUniforms(camera, paletteLut, noiseVolume) {
  return {
    uCameraPosition: { value: camera.position }, uCameraRight: { value: camera.right },
    uCameraUp: { value: camera.up }, uCameraForward: { value: camera.forward },
    uTanHalfFov: { value: 1 }, uAspect: { value: 1 }, uPower: { value: config.mandelbulb.powerStart },
    uKick: { value: 0 }, uLow: { value: 0 }, uPaletteLut: { value: paletteLut },
    uNoiseVolume: { value: noiseVolume }, uTime: { value: 0 },
  };
}

/**
 * Half-resolution size of the raymarch target for a full render size.
 * @param {number} pixels Full size in pixels.
 * @returns {number} Pixels, at least 1.
 */
function lowResolution(pixels) {
  return Math.max(1, Math.round(pixels * config.mandelbulb.resolutionScale));
}

/**
 * Builds the GPU objects of the scene: the shared quad, the half-resolution target and both
 * passes, all tracked by the registry.
 * @returns {object} Scene state read by the contract methods.
 */
function buildState(ctx, camera, sourceTexel) {
  const { registry, assets, width, height } = ctx;
  const { act, writeCamera } = findOwnAct();
  const geometry = registry.track(new PlaneGeometry(QUAD_SIZE, QUAD_SIZE));
  const lowTarget = createRenderTarget(registry, lowResolution(width), lowResolution(height), { depthBuffer: false });
  const raymarch = createPass(registry, geometry, mandelbulbFragment, createRaymarchUniforms(camera, assets.paletteLut, assets.noiseVolume));
  const upsample = createPass(registry, geometry, upsampleFragment, {
    uSource: { value: lowTarget.texture }, uSourceTexel: { value: sourceTexel },
  });
  return { registry, act, writeCamera, geometry, lowTarget, raymarch, upsample, camera, sourceTexel };
}

/**
 * Moves the camera and the fractal power to the frame (no allocation). Progress comes from the
 * frame's bar and this scene's act, clamped, so the scene holds still when shown outside it.
 * @returns {void}
 */
function updateState(state, frame) {
  const { act, writeCamera, raymarch, camera } = state;
  const progress = clamp01((frame.barFloat - act.startBar) / (act.endBar - act.startBar + 1));
  const { kick, low } = frame.features;
  writeCamera(progress, frame.timeSeconds, kick, camera);
  const uniforms = raymarch.material.uniforms;
  uniforms.uTanHalfFov.value = Math.tan(MathUtils.degToRad(camera.fovDegrees) * HALF);
  uniforms.uPower.value = lerp(config.mandelbulb.powerStart, config.mandelbulb.powerEnd, easeInOutCubic(progress));
  uniforms.uKick.value = kick;
  uniforms.uLow.value = low;
  uniforms.uTime.value = frame.timeSeconds;
}

/**
 * Resizes the half-resolution target and the resolution uniforms.
 * @returns {void}
 */
function resizeState(state, width, height) {
  const lowWidth = lowResolution(width);
  const lowHeight = lowResolution(height);
  state.lowTarget.setSize(lowWidth, lowHeight);
  state.sourceTexel.set(1 / lowWidth, 1 / lowHeight);
  state.raymarch.material.uniforms.uAspect.value = width / height;
}

/**
 * Creates the act 2 scene (scene contract of docs/ARCHITECTURE.md section 3). Power animates
 * from powerStart to powerEnd and the FOV from fovStart to fovEnd across the act.
 * @returns {{ id: string, init(ctx: object): void, update(frame: object): void,
 *   render(renderer: import('three').WebGLRenderer, target: import('three').WebGLRenderTarget): void,
 *   resize(width: number, height: number): void, dispose(): void }}
 */
export function createMandelbulbScene() {
  const camera = { position: new Vector3(), forward: new Vector3(), right: new Vector3(), up: new Vector3(), fovDegrees: 0 };
  const sourceTexel = new Vector2();
  const screenCamera = new OrthographicCamera(CLIP_MIN, CLIP_MAX, CLIP_MAX, CLIP_MIN, CLIP_NEAR, CLIP_FAR);
  let state = null;
  return {
    id: SCENE_ID,
    init(ctx) {
      state = buildState(ctx, camera, sourceTexel);
      resizeState(state, ctx.width, ctx.height);
      ctx.onProgress(1);
    },
    update(frame) {
      updateState(state, frame);
    },
    render(renderer, target) {
      renderer.setRenderTarget(state.lowTarget);
      renderer.render(state.raymarch.scene, screenCamera);
      renderer.setRenderTarget(target);
      renderer.render(state.upsample.scene, screenCamera);
      renderer.setRenderTarget(null);
    },
    resize(width, height) {
      resizeState(state, width, height);
    },
    dispose() {
      const { registry, geometry, lowTarget, raymarch, upsample } = state;
      for (const resource of [raymarch.material, upsample.material, geometry, lowTarget]) registry.release(resource);
      state = null;
    },
  };
}
