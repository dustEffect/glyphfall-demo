// Act 3 scene (S:23, S:30): 500 000 GPU particles integrating a Lorenz -> Aizawa -> Thomas morph,
// ping-pong trails and an elliptic orbit camera whose radius breathes with the mid band.
import {
  AdditiveBlending, BufferAttribute, BufferGeometry, Color, DataTexture, FloatType, HalfFloatType, Mesh, NearestFilter,
  OrthographicCamera, PerspectiveCamera, PlaneGeometry, Points, RGBAFormat, Scene, ShaderMaterial,
} from 'three';
import { config } from '../core/config.js';
import { clamp01, smoothstep } from '../core/easing.js';
import { writeAtlasSeedPositions } from '../core/sdf.js';
import { acts } from '../core/timeline.js';
import { createRenderTarget } from '../gfx/resources.js';
import { defineBlock } from '../gfx/glsl/defines.js';
import { fullscreenVertex } from '../gfx/glsl/fullscreen.js';
import { attractorStepFragment, particleFragment, particleVertex, trailFadeFragment } from '../gfx/glsl/attractors.js';

const SCENE_ID = 'attractors';
const ATTRACTOR_COUNT = 3;
const RGBA = 4;
const TAU = Math.PI * 2;

/** @returns {string} #define lines of the attractor constants, all from config (C:56). */
function attractorDefines() {
  const { lorenz, aizawa, thomas } = config.attractors;
  return defineBlock({
    LORENZ_SIGMA: lorenz.sigma, LORENZ_RHO: lorenz.rho, LORENZ_BETA: lorenz.beta, LORENZ_SCALE: lorenz.scale,
    // The Lorenz butterfly sits around z = rho - 1 in native space; recentre it on the origin.
    LORENZ_CENTER: [0, 0, lorenz.rho - 1],
    AIZAWA_A: aizawa.a, AIZAWA_B: aizawa.b, AIZAWA_C: aizawa.c, AIZAWA_D: aizawa.d, AIZAWA_E: aizawa.e,
    AIZAWA_F: aizawa.f, AIZAWA_SCALE: aizawa.scale, AIZAWA_CENTER: [0, 0, aizawa.centerZ],
    THOMAS_B: thomas.b, THOMAS_SCALE: thomas.scale,
  });
}

/**
 * Particle count the GPU can hold (C:25): halves the requested count until its square
 * simulation texture fits maxTextureSize and a float target of that size is complete.
 * @returns {{ count: number, side: number, reduced: boolean }}
 */
function fitParticleCount(renderer, registry, type) {
  const { particleCount, minParticleCount } = config.attractors;
  let count = particleCount;
  for (;;) {
    const side = Math.ceil(Math.sqrt(count));
    if (count <= minParticleCount || (side <= renderer.capabilities.maxTextureSize && isTargetComplete(renderer, registry, side, type))) {
      return { count, side, reduced: count < particleCount };
    }
    count = Math.floor(count / 2);
  }
}

/** Whether a side x side RGBA target of `type` can be rendered to on this GPU. */
function isTargetComplete(renderer, registry, side, type) {
  const probe = createRenderTarget(registry, side, side, { type, depthBuffer: false });
  renderer.setRenderTarget(probe);
  const gl = renderer.getContext();
  const complete = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
  renderer.setRenderTarget(null);
  registry.release(probe);
  return complete;
}

/**
 * Seed positions rejection-sampled inside the SDF atlas glyphs (S:16); particles respawn on them.
 * Lifetimes are hashed per particle in the shader, so respawns do not pulse.
 */
function createSeedTexture(registry, rng, side, atlas) {
  const data = new Float32Array(side * side * RGBA);
  writeAtlasSeedPositions(data, RGBA, atlas, rng, config.attractors.seed);
  const texture = registry.track(new DataTexture(data, side, side, RGBAFormat, FloatType));
  Object.assign(texture, { minFilter: NearestFilter, magFilter: NearestFilter, needsUpdate: true });
  return texture;
}

/** A full-screen quad pass with its own scene and camera; everything tracked. */
function createQuadPass(registry, fragmentShader, uniforms) {
  const material = registry.track(new ShaderMaterial({ vertexShader: fullscreenVertex, fragmentShader, uniforms, depthTest: false, depthWrite: false }));
  const scene = new Scene();
  scene.add(new Mesh(registry.track(new PlaneGeometry(2, 2)), material));
  return { scene, camera: new OrthographicCamera(-1, 1, 1, -1, 0, 1), material };
}

/** Ping-pong position targets and the step pass; `source` starts at the seed texture. */
function createSimulation(ctx, side, type) {
  const options = { type, minFilter: NearestFilter, magFilter: NearestFilter, depthBuffer: false };
  const targets = [createRenderTarget(ctx.registry, side, side, options), createRenderTarget(ctx.registry, side, side, options)];
  const seed = createSeedTexture(ctx.registry, ctx.rng, side, ctx.assets.sdfAtlas.atlas);
  const pass = createQuadPass(ctx.registry, attractorDefines() + attractorStepFragment, {
    uPositions: { value: seed }, uSeed: { value: seed }, uWeights: { value: [1, 0, 0] }, uTimeStep: { value: 0 },
    uDeltaSeconds: { value: 0 },
  });
  return { targets, seed, pass, writeIndex: 0, source: seed };
}

/** The point cloud: one vertex per particle, x = per-particle random for size jitter. */
function createParticles(ctx, count, side) {
  const randoms = new Float32Array(count * 3);
  for (let index = 0; index < count; index += 1) randoms[index * 3] = ctx.rng();
  const geometry = ctx.registry.track(new BufferGeometry());
  geometry.setAttribute('position', new BufferAttribute(randoms, 3));
  const material = ctx.registry.track(new ShaderMaterial({
    vertexShader: attractorDefines() + particleVertex, fragmentShader: particleFragment,
    blending: AdditiveBlending, depthTest: false, depthWrite: false, transparent: true,
    uniforms: {
      uPositions: { value: null }, uWeights: { value: [1, 0, 0] }, uSide: { value: side },
      uPointSize: { value: config.attractors.pointSizePixels }, uLow: { value: 0 }, uKick: { value: 0 },
      uReferenceDistance: { value: config.attractors.orbitRadiusX },
      uColorSlow: { value: new Color(config.palette.ink) }, uColorMid: { value: new Color(config.palette.signal) },
      uColorFast: { value: new Color(config.palette.paper) },
    },
  }));
  const points = new Points(geometry, material);
  points.frustumCulled = false; // Positions live on the GPU: the CPU bounding sphere means nothing.
  const scene = new Scene();
  scene.add(points);
  return { scene, material };
}

/** Accumulation targets (HDR) and the fade and composite passes over them. */
function createTrails(ctx, width, height) {
  const targets = [createRenderTarget(ctx.registry, width, height, { depthBuffer: false }),
    createRenderTarget(ctx.registry, width, height, { depthBuffer: false })];
  const fade = createQuadPass(ctx.registry, trailFadeFragment,
    { uSource: { value: null }, uFade: { value: config.attractors.trailFade }, uBase: { value: new Color(0, 0, 0) } });
  const composite = createQuadPass(ctx.registry, trailFadeFragment,
    { uSource: { value: null }, uFade: { value: 1 }, uBase: { value: new Color(config.palette.ink) } });
  return { targets, fade, composite, writeIndex: 0, clearPending: true };
}

/**
 * Morph weights (Lorenz, Aizawa, Thomas) across the act: three equal phases with a smooth
 * crossfade of config.attractors.morphBlendShare of a phase at each boundary. Writes into `out`, no allocation.
 */
function writeMorphWeights(progress, out) {
  const phase = clamp01(progress) * ATTRACTOR_COUNT;
  const half = config.attractors.morphBlendShare / 2;
  const toAizawa = smoothstep(1 - half, 1 + half, phase);
  const toThomas = smoothstep(2 - half, 2 + half, phase);
  out[0] = 1 - toAizawa;
  out[1] = toAizawa - toThomas;
  out[2] = toThomas;
}

/** Elliptic orbit (S:30): radius grows with mid, height bobs, kick shakes (config.camera). */
function placeOrbitCamera(camera, sceneBarFloat, frame) {
  const { orbitRadiusX, orbitRadiusZ, orbitMidRadiusGain, orbitRadiansPerBar } = config.attractors;
  const angle = sceneBarFloat * orbitRadiansPerBar;
  const radiusScale = 1 + (orbitMidRadiusGain - 1) * frame.features.mid;
  const shake = config.camera.shakeAmplitude * frame.features.kick
    * Math.sin(TAU * config.camera.shakeFrequencyHz * frame.timeSeconds);
  camera.position.set(
    Math.cos(angle) * orbitRadiusX * radiusScale + shake,
    Math.sin(angle * ATTRACTOR_COUNT / 2) * orbitRadiusZ * config.attractors.cameraHeightRatio + shake,
    Math.sin(angle) * orbitRadiusZ * radiusScale);
  camera.lookAt(0, 0, 0);
}

/** Camera paths by timeline id; the scene picks its own from timeline data, never a hard-coded bar. */
const cameraPaths = Object.freeze({ ellipticOrbit: placeOrbitCamera });

/** One integration step: read `source`, write the other target, swap. */
function stepSimulation(renderer, simulation, frame) {
  const { uniforms } = simulation.pass.material;
  uniforms.uPositions.value = simulation.source;
  uniforms.uDeltaSeconds.value = frame.deltaSeconds;
  uniforms.uTimeStep.value = config.attractors.integrationStep * frame.deltaSeconds * config.budgets.targetFps;
  const target = simulation.targets[simulation.writeIndex];
  renderer.setRenderTarget(target);
  renderer.render(simulation.pass.scene, simulation.pass.camera);
  renderer.setRenderTarget(null);
  simulation.source = target.texture;
  simulation.writeIndex = 1 - simulation.writeIndex;
}

/** Fades the previous trails into the write target, adds this frame's points, swaps. */
function drawTrails(renderer, trails, particles, camera) {
  const read = trails.targets[1 - trails.writeIndex];
  const write = trails.targets[trails.writeIndex];
  if (trails.clearPending) {
    renderer.setRenderTarget(read);
    renderer.clear();
    trails.clearPending = false;
  }
  trails.fade.material.uniforms.uSource.value = read.texture;
  renderer.setRenderTarget(write);
  renderer.render(trails.fade.scene, trails.fade.camera);
  const autoClear = renderer.autoClear;
  renderer.autoClear = false;
  renderer.render(particles.scene, camera);
  renderer.autoClear = autoClear;
  trails.writeIndex = 1 - trails.writeIndex;
  return write.texture;
}

/** Builds every GPU object; resources go through `owner`, so dispose() releases exactly these. */
function initScene(state, ctx) {
  const type = ctx.renderer.extensions.has('EXT_color_buffer_float') ? FloatType : HalfFloatType;
  const owner = { track: (resource) => { state.owned.push(resource); return ctx.registry.track(resource); } };
  const fit = fitParticleCount(ctx.renderer, ctx.registry, type);
  if (fit.reduced) ctx.warn(`attractors: particles auto-reduced from ${config.attractors.particleCount} to ${fit.count} (simulation texture too large)`);
  ctx.stats.particles = fit.count;
  const sceneContext = { ...ctx, registry: owner };
  state.renderer = ctx.renderer;
  state.registry = ctx.registry;
  state.act = acts.find((act) => act.scene === SCENE_ID);
  state.camera = new PerspectiveCamera(config.attractors.cameraFov, ctx.width / ctx.height, config.camera.near, config.camera.far);
  state.simulation = createSimulation(sceneContext, fit.side, type);
  state.particles = createParticles(sceneContext, fit.count, fit.side);
  state.trails = createTrails(sceneContext, ctx.width, ctx.height);
}

/** Restarts from the seed and runs fixed warm-up steps under the current morph: same t, same picture. */
function replaySeek(state, frame) {
  const { simulation, warmupFrame } = state;
  simulation.source = simulation.seed;
  state.trails.clearPending = true;
  warmupFrame.deltaSeconds = 1 / config.budgets.targetFps;
  for (let step = 0; step < config.attractors.seekWarmupSteps; step += 1) {
    warmupFrame.timeSeconds = frame.timeSeconds + step * warmupFrame.deltaSeconds;
    stepSimulation(state.renderer, simulation, warmupFrame);
  }
}

/** Morph, one simulation step, particle uniforms and camera; the act comes from timeline data. */
function updateScene(state, frame) {
  const { simulation, particles, act } = state;
  const sceneBarFloat = frame.barFloat - act.startBar;
  writeMorphWeights(sceneBarFloat / (act.endBar - act.startBar + 1), state.weights);
  simulation.pass.material.uniforms.uWeights.value = state.weights;
  if (frame.seeked) replaySeek(state, frame);
  stepSimulation(state.renderer, simulation, frame);
  const { uniforms } = particles.material;
  uniforms.uWeights.value = state.weights;
  uniforms.uPositions.value = simulation.source;
  uniforms.uLow.value = frame.features.low;
  uniforms.uKick.value = frame.features.kick;
  cameraPaths[act.cameraPath](state.camera, sceneBarFloat, frame);
}

/** Trails, then the composite over the ink background into the caller's HDR target. */
function renderScene(state, renderer, target) {
  const trailTexture = drawTrails(renderer, state.trails, state.particles, state.camera);
  state.trails.composite.material.uniforms.uSource.value = trailTexture;
  renderer.setRenderTarget(target);
  renderer.render(state.trails.composite.scene, state.trails.composite.camera);
  renderer.setRenderTarget(null);
}

/** New aspect and trail target size; the trails restart empty rather than stretch. */
function resizeScene(state, width, height) {
  state.camera.aspect = width / height;
  state.camera.updateProjectionMatrix();
  for (const trail of state.trails.targets) trail.setSize(width, height);
  state.trails.clearPending = true;
}

/**
 * Creates the act 3 scene (scene contract, ARCHITECTURE.md section 3). Particle count is
 * config.attractors.particleCount unless the GPU cannot hold it: then it is halved down to
 * minParticleCount and ctx.warn names the reduction (C:25).
 * @returns {{ id: string, init(ctx: object): void, update(frame: object): void,
 *   render(renderer: object, target: object): void, resize(width: number, height: number): void, dispose(): void }}
 */
export function createAttractorsScene() {
  const state = { renderer: null, registry: null, act: null, camera: null, simulation: null, particles: null,
    trails: null, weights: [1, 0, 0], owned: [], warmupFrame: { deltaSeconds: 0, timeSeconds: 0 } };
  return {
    id: SCENE_ID,
    init: (ctx) => initScene(state, ctx),
    update: (frame) => updateScene(state, frame),
    render: (renderer, target) => renderScene(state, renderer, target),
    resize: (width, height) => resizeScene(state, width, height),
    dispose() {
      for (const resource of state.owned) state.registry.release(resource);
      state.owned.length = 0;
    },
  };
}
