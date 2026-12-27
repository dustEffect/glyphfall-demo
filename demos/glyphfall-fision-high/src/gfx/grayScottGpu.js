// The one shared GPU Gray-Scott simulation (S:24, S:27): ping-pong float targets stepped with
// the CPU rule of src/core/grayScott.js, seeded on kicks, read by the ink transition and act 4.
import {
  Color, FloatType, HalfFloatType, LinearFilter, Mesh, NearestFilter, OrthographicCamera, PlaneGeometry,
  RepeatWrapping, Scene, ShaderMaterial, Vector2,
} from 'three';
import { config } from '../core/config.js';
import { simulationWindows } from '../core/timeline.js';
import { createRenderTarget } from './resources.js';
import { defineBlock } from './glsl/defines.js';
import { fullscreenVertex } from './glsl/fullscreen.js';
import { grayScottSeedFragment, grayScottStepFragment } from './glsl/grayScott.js';

/**
 * Rest state (u = 1, v = 0) and seed values (u = 0.5, v = 0.25) of the reaction. They mirror the
 * private model constants of src/core/grayScott.js (REST_* and SEED_*), which that module does
 * not export; keep both in sync.
 */
const REST_SUBSTRATE = 1;
const REST_CATALYST = 0;
const SEED_SUBSTRATE = 0.5;
const SEED_CATALYST = 0.25;
/** Bars are inclusive, so the window ends one bar after endBar starts. */
const INCLUSIVE_BAR_SPAN = 1;
/** Full-screen quad size in clip space. */
const CLIP_QUAD_SIZE = 2;

/**
 * Float targets when the GPU can render to them; HalfFloatType otherwise (C:25). Half floats
 * lose the small feed increments near u = 1, so float is preferred for the simulation.
 * @returns {{ type: number, filter: number }}
 */
function chooseStateFormat(renderer) {
  const { extensions } = renderer;
  if (!extensions.has('EXT_color_buffer_float')) return { type: HalfFloatType, filter: LinearFilter };
  return { type: FloatType, filter: extensions.has('OES_texture_float_linear') ? LinearFilter : NearestFilter };
}

/** @returns {string} The #define block both simulation shaders share. */
function simulationDefines() {
  const { simulationSize, diffusionU, diffusionV, feed, kill, timeStep, laplacian, seedsPerKick, titleMaskThreshold } = config.grayScott;
  return defineBlock({
    SIM_SIZE: BigInt(simulationSize), MAX_SEEDS: BigInt(seedsPerKick),
    DIFFUSION_U: diffusionU, DIFFUSION_V: diffusionV, FEED: feed, KILL: kill, TIME_STEP: timeStep,
    LAPLACIAN_CENTER: laplacian.center, LAPLACIAN_EDGE: laplacian.edge, LAPLACIAN_CORNER: laplacian.corner,
    SEED_STATE: [SEED_SUBSTRATE, SEED_CATALYST], MASK_THRESHOLD: titleMaskThreshold,
  });
}

/** Step and seed materials plus the quad that draws them, all tracked by the registry. */
function createPasses(registry) {
  const defines = simulationDefines();
  const seedCenters = Array.from({ length: config.grayScott.seedsPerKick }, () => new Vector2());
  const step = registry.track(new ShaderMaterial({
    vertexShader: fullscreenVertex, fragmentShader: defines + grayScottStepFragment, uniforms: { uState: { value: null } },
  }));
  const seed = registry.track(new ShaderMaterial({
    vertexShader: fullscreenVertex, fragmentShader: defines + grayScottSeedFragment,
    uniforms: {
      uState: { value: null }, uMask: { value: null }, uUseMask: { value: 0 }, uSeedCenters: { value: seedCenters },
      uSeedCount: { value: 0 }, uSeedRadius: { value: config.grayScott.seedRadiusPixels },
    },
  }));
  const geometry = registry.track(new PlaneGeometry(CLIP_QUAD_SIZE, CLIP_QUAD_SIZE));
  const quad = new Mesh(geometry, step);
  const scene = new Scene();
  scene.add(quad);
  return { step, seed, geometry, quad, scene, camera: new OrthographicCamera(-1, 1, 1, -1, 0, 1) };
}

/**
 * Whether a bar is inside simulationWindows.grayScott (1-based bars, inclusive).
 * @param {number} barFloat
 * @returns {boolean}
 */
function isInsideWindow(barFloat) {
  const { startBar, endBar } = simulationWindows.grayScott;
  return barFloat >= startBar && barFloat < endBar + INCLUSIVE_BAR_SPAN;
}

/** Draws one pass from the current target into the other and swaps them. */
function drawPass(state, material) {
  const { renderer, targets, passes } = state;
  const previousTarget = renderer.getRenderTarget();
  material.uniforms.uState.value = targets[state.current].texture;
  passes.quad.material = material;
  renderer.setRenderTarget(targets[1 - state.current]);
  renderer.render(passes.scene, passes.camera);
  renderer.setRenderTarget(previousTarget);
  state.current = 1 - state.current;
}

/** Runs `count` reaction-diffusion steps. */
function runSteps(state, count) {
  for (let index = 0; index < count; index += 1) drawPass(state, state.passes.step);
}

/** Drops config.grayScott.seedsPerKick seed discs at prng positions (no allocation). */
function seedAtRandom(state) {
  const { size, seedsPerKick, rng } = state;
  const { uSeedCenters, uSeedCount, uUseMask } = state.passes.seed.uniforms;
  for (let index = 0; index < seedsPerKick; index += 1) uSeedCenters.value[index].set(rng() * size, rng() * size);
  uSeedCount.value = seedsPerKick;
  uUseMask.value = 0;
  drawPass(state, state.passes.seed);
}

/** Seeds where the mask is above the threshold, then lets go of the mask texture. */
function seedFromMask(state, maskTexture) {
  const { uMask, uSeedCount, uUseMask } = state.passes.seed.uniforms;
  uMask.value = maskTexture;
  uSeedCount.value = 0;
  uUseMask.value = 1;
  drawPass(state, state.passes.seed);
  uMask.value = null;
  uUseMask.value = 0;
}

/** Clears both targets to the rest state, keeping the renderer's clear colour and target. */
function resetState(state) {
  const { renderer, savedClearColor } = state;
  const previousTarget = renderer.getRenderTarget();
  renderer.getClearColor(savedClearColor);
  const savedAlpha = renderer.getClearAlpha();
  renderer.setClearColor(state.restColor, 1);
  for (const target of state.targets) {
    renderer.setRenderTarget(target);
    renderer.clear(true, false, false);
  }
  renderer.setClearColor(savedClearColor, savedAlpha);
  renderer.setRenderTarget(previousTarget);
  state.current = 0;
}

/**
 * One frame: after a seek restart from rest (and warm up inside the window); inside the
 * window seed on a kick onset (the envelope rose since last frame) and run the steps.
 */
function updateState(state, frame) {
  const { kick } = frame.features;
  const inside = isInsideWindow(frame.barFloat);
  if (frame.seeked) {
    resetState(state);
    if (inside) {
      seedAtRandom(state);
      runSteps(state, config.grayScott.seekWarmupIterations);
    }
  }
  if (inside) {
    if (kick > state.lastKick) seedAtRandom(state);
    runSteps(state, state.iterationsPerFrame);
  }
  state.lastKick = kick;
}

/**
 * Creates the shared simulation, at rest. main.js makes one and injects it into the
 * transitions and the skin scene (SPEC.md).
 * @param {{ renderer: import('three').WebGLRenderer,
 *   registry: ReturnType<import('./resources.js').createResourceRegistry>, rng: () => number }} context
 *   rng places the kick seeds, so the same seed gives the same pattern.
 * @returns {{ readonly texture: import('three').Texture, update: (frame: object) => void,
 *   seedFromMask: (maskTexture: import('three').Texture) => void, reset: () => void, dispose: () => void }}
 *   texture is the current state (u in red, v in green, size config.grayScott.simulationSize);
 *   it swaps every step, so read it each frame. update(frame) runs config.grayScott.iterationsPerFrame
 *   steps only inside simulationWindows.grayScott, seeds on each kick and warms up after a seek.
 *   seedFromMask writes seeds where the mask's red channel is above titleMaskThreshold.
 */
export function createGrayScottGpu({ renderer, registry, rng }) {
  const { simulationSize: size, iterationsPerFrame, seedsPerKick } = config.grayScott;
  const { type, filter } = chooseStateFormat(renderer);
  const targetOptions = { type, minFilter: filter, magFilter: filter, wrapS: RepeatWrapping, wrapT: RepeatWrapping, depthBuffer: false };
  const state = {
    renderer, rng, size, iterationsPerFrame, seedsPerKick, current: 0, lastKick: 0,
    targets: [createRenderTarget(registry, size, size, targetOptions), createRenderTarget(registry, size, size, targetOptions)],
    passes: createPasses(registry),
    savedClearColor: new Color(), restColor: new Color(REST_SUBSTRATE, REST_CATALYST, 0),
  };
  resetState(state);
  return {
    get texture() {
      return state.targets[state.current].texture;
    },
    update: (frame) => updateState(state, frame),
    seedFromMask: (maskTexture) => seedFromMask(state, maskTexture),
    reset: () => resetState(state),
    dispose() {
      const { targets, passes } = state;
      for (const resource of [...targets, passes.step, passes.seed, passes.geometry]) registry.release(resource);
    },
  };
}
