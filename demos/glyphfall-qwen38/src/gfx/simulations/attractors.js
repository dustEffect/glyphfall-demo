/**
 * The Act 3 GPU particle simulation (T08): one pass per frame integrates
 * every particle in a square state grid (one texel per particle), morphing
 * Lorenz/Aizawa/Thomas from the single uMorph uniform; the step shader
 * mirrors core/attractors.js line for line. Trails are a ping-pong
 * feedback between exactly two FBOs (the only trail buffers: the state
 * ping-pong pair carries integration, the feedback pair carries the
 * accumulation with the TRAIL_FADE of 0.96). The feedback FBOs store a
 * per-pixel color sum plus count sum; the composite pass divides them
 * into the time-weighted mean, so the trail brightness is independent of
 * resolution, zoom and particle overlap. All particles draw in one
 * draw call: a vertex-stage fetch of the state texture feeds a Points
 * object. The GLSL chunks live in gfx/shaders/attractors.js and the
 * FBO/uniform pipeline in attractor-pipeline.js; this module keeps the
 * public createAttractorSimulation factory, the per-frame passes and the
 * dispose. THREE is injected; this module never imports three or audio.
 */
import {
  ATTRACTOR_PARTICLES,
  PALETTE,
  TRAIL_FADE,
} from '../../core/config.js';
import { resolveParticleBudget } from '../../core/attractors.js';
import {
  attractorVert,
  attractorStepFrag,
  attractorFadeFrag,
  attractorDrawVert,
  attractorDrawFrag,
  attractorCompositeFrag,
  buildFadeFrag,
} from '../shaders/attractors.js';
import {
  createStateGrid,
  resolveSimCount,
  createSharedUniforms,
  createPointsGeometry,
  createTrailTargets,
} from './attractor-pipeline.js';

export {
  attractorVert,
  attractorStepFrag,
  attractorFadeFrag,
  attractorDrawVert,
  attractorDrawFrag,
  attractorCompositeFrag,
} from '../shaders/attractors.js';

// The preallocated simulation record: every field a pass or builder
// touches lives here, so the builders are plain functions and the
// factory stays thin.
function createSimState(THREE, options) {
  const renderer = options.renderer;
  const particleCount = options.particleCount ?? ATTRACTOR_PARTICLES;
  const gl = renderer.getContext();
  const budget = resolveParticleBudget(particleCount, gl.getParameter(gl.MAX_TEXTURE_SIZE));
  const grid = createStateGrid(THREE, renderer, budget);
  return {
    THREE,
    renderer,
    particleCount,
    trailFade: options.trailFade ?? TRAIL_FADE,
    backgroundColor: options.backgroundColor ?? PALETTE.ink,
    count: resolveSimCount(budget, grid.side, particleCount),
    side: grid.side,
    stateTargets: grid.targets,
    shared: null,
    stepMaterial: null,
    fadeMaterial: null,
    pointsMaterial: null,
    compositeMaterial: null,
    screenScene: null,
    screenMesh: null,
    pointsScene: null,
    points: null,
    quadGeometry: null,
    pointsGeometry: null,
    screenCamera: null,
    trailSize: { width: grid.side, height: grid.side },
    trailTargets: null,
    trailReadIndex: 0,
    stateReadIndex: 0,
    firstStep: true,
    released: false,
  };
}

// The step and fade materials over the shared uniform record.
function buildStepMaterials(state) {
  const THREE = state.THREE;
  state.stepMaterial = new THREE.ShaderMaterial({
    name: 'attractor-step',
    uniforms: {
      uState: state.shared.uState,
      uMorph: state.shared.uMorph,
      uFirstFrame: state.shared.uFirstFrame,
      uSimSize: state.shared.uSimSize,
      uCount: state.shared.uCount,
    },
    vertexShader: attractorVert,
    fragmentShader: attractorStepFrag,
  });
  state.fadeMaterial = new THREE.ShaderMaterial({
    name: 'attractor-fade',
    uniforms: { uTrail: state.shared.uTrail },
    vertexShader: attractorVert,
    fragmentShader: state.trailFade === TRAIL_FADE ? attractorFadeFrag : buildFadeFrag(state.trailFade),
  });
}

// The points and composite materials over the shared uniform record.
function buildPointsMaterials(state) {
  const THREE = state.THREE;
  state.pointsMaterial = new THREE.ShaderMaterial({
    name: 'attractor-points',
    uniforms: {
      uState: state.shared.uState,
      uCameraPosition: state.shared.uCameraPosition,
      uCameraRight: state.shared.uCameraRight,
      uCameraUp: state.shared.uCameraUp,
      uCameraForward: state.shared.uCameraForward,
      uTanHalfFov: state.shared.uTanHalfFov,
      uKick: state.shared.uKick,
      uBand: state.shared.uBand,
      uPointScale: state.shared.uPointScale,
    },
    vertexShader: attractorDrawVert,
    fragmentShader: attractorDrawFrag,
    blending: THREE.AdditiveBlending,
    depthTest: false,
    depthWrite: false,
    transparent: true,
  });
  state.compositeMaterial = new THREE.ShaderMaterial({
    name: 'attractor-composite',
    uniforms: {
      uTrail: state.shared.uTrail,
      uBackground: state.shared.uBackground,
      uKick: state.shared.uKick,
      uBand: state.shared.uBand,
    },
    vertexShader: attractorVert,
    fragmentShader: attractorCompositeFrag,
  });
}

// The screen pass: one quad on a fixed ortho camera, swapped per pass.
function buildScreenPass(state) {
  const THREE = state.THREE;
  state.quadGeometry = new THREE.PlaneGeometry(2, 2);
  state.screenCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  state.screenScene = new THREE.Scene();
  state.screenMesh = new THREE.Mesh(state.quadGeometry, state.stepMaterial);
  state.screenMesh.frustumCulled = false;
  state.screenScene.add(state.screenMesh);
}

// The points pass: the particle Points object on its own scene.
function buildPointsPass(state) {
  const THREE = state.THREE;
  state.pointsGeometry = createPointsGeometry(THREE, state.count, state.side);
  state.points = new THREE.Points(state.pointsGeometry, state.pointsMaterial);
  state.points.frustumCulled = false;
  state.pointsScene = new THREE.Scene();
  state.pointsScene.add(state.points);
}

/** Integrate every particle once; call before drawTrails each frame. */
function step(state, targetRenderer) {
  state.shared.uState.value = state.stateTargets[state.stateReadIndex].texture;
  state.shared.uFirstFrame.value = state.firstStep ? 1 : 0;
  state.screenMesh.material = state.stepMaterial;
  targetRenderer.setRenderTarget(state.stateTargets[1 - state.stateReadIndex]);
  targetRenderer.render(state.screenScene, state.screenCamera);
  state.firstStep = false;
  state.stateReadIndex = 1 - state.stateReadIndex;
}

/** Fade the feedback, add every particle in one draw, composite to the target. */
function drawTrails(state, targetRenderer, target) {
  if (!state.trailTargets) {
    state.trailTargets = createTrailTargets(state.THREE, state.trailSize);
  }
  const trailWrite = state.trailTargets[1 - state.trailReadIndex];
  state.shared.uTrail.value = state.trailTargets[state.trailReadIndex].texture;
  state.screenMesh.material = state.fadeMaterial;
  targetRenderer.setRenderTarget(trailWrite);
  targetRenderer.render(state.screenScene, state.screenCamera);

  state.shared.uState.value = state.stateTargets[state.stateReadIndex].texture;
  state.shared.uPointScale.value = (0.5 * state.trailSize.height) / state.shared.uTanHalfFov.value;
  const previousAutoClear = targetRenderer.autoClear;
  targetRenderer.autoClear = false;
  targetRenderer.render(state.pointsScene, state.screenCamera);
  targetRenderer.autoClear = previousAutoClear;

  state.screenMesh.material = state.compositeMaterial;
  targetRenderer.setRenderTarget(target);
  targetRenderer.render(state.screenScene, state.screenCamera);
  targetRenderer.setRenderTarget(null);
  state.trailReadIndex = 1 - state.trailReadIndex;
}

/** Size the feedback pair; before the first draw it only records the pending size. */
function resize(state, width, height) {
  state.trailSize.width = width;
  state.trailSize.height = height;
  if (state.trailTargets) {
    for (const target of state.trailTargets) target.setSize(width, height);
  }
}

/** Dispose the state and trail FBOs and every material and geometry once. */
function dispose(state) {
  if (state.released) return;
  state.released = true;
  for (const target of state.stateTargets) target.dispose();
  if (state.trailTargets) {
    for (const target of state.trailTargets) target.dispose();
  }
  state.stepMaterial.dispose();
  state.fadeMaterial.dispose();
  state.pointsMaterial.dispose();
  state.compositeMaterial.dispose();
  state.quadGeometry.dispose();
  state.pointsGeometry.dispose();
}

/**
 * Create the Act 3 simulation on an injected renderer.
 *
 * FBO accounting (contract, T08): the state ping-pong owns two FBOs
 * (integration only); the trail feedback owns exactly two FBOs
 * (accumulation with the fade, no history buffers). The particle count
 * is reduced automatically, with a warning, when the state grid cannot
 * fit MAX_TEXTURE_SIZE or an FBO fails to complete; `count` always
 * holds the real number the scene should report.
 *
 * @param {object} THREE The injected three.js namespace.
 * @param {{ renderer: object, particleCount?: number, trailFade?: number, backgroundColor?: string }} options
 *   The renderer (for the GL context and the render target calls), the
 *   configured particle count, the trail fade, and the background hex.
 * @returns {{
 *   count: number,
 *   size: { width: number, height: number },
 *   uniforms: object,
 *   step: (renderer: object) => void,
 *   drawTrails: (renderer: object, target: object) => void,
 *   resize: (width: number, height: number) => void,
 *   dispose: () => void
 * }}
 */
export function createAttractorSimulation(THREE, options = {}) {
  const state = createSimState(THREE, options);
  state.shared = createSharedUniforms(THREE, state);
  buildStepMaterials(state);
  buildPointsMaterials(state);
  buildScreenPass(state);
  buildPointsPass(state);
  return {
    count: state.count,
    size: { width: state.side, height: state.side },
    uniforms: state.shared,
    step: (renderer) => step(state, renderer),
    drawTrails: (renderer, target) => drawTrails(state, renderer, target),
    resize: (width, height) => resize(state, width, height),
    dispose: () => dispose(state),
  };
}
