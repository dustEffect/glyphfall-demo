/**
 * The Act 3 scene (T08): 500,000 GPU particles integrated on the Lorenz,
 * Aizawa and Thomas attractors, morphing between the three through the
 * simulation's single uMorph uniform driven by the act's timeline
 * progress. Trails are the simulation's ping-pong feedback (fade 0.96,
 * exactly two FBOs); every particle draws in the simulation's one draw
 * call, colored by velocity. The camera is the elliptical orbit from the
 * act's cameraPath, its radius modulated by the mid band, with shake from
 * the shared uKick. THREE is injected at init; this module never imports
 * three or audio, and update allocates nothing per frame.
 */
import {
  ATTRACTOR_CENTERS,
  ATTRACTOR_MORPH_RANGE,
  attractorPhaseForProgress,
} from '../core/attractors.js';
import { ATTRACTOR_PARTICLES } from '../core/config.js';
import { actProgress } from '../core/timeline.js';
import { createAttractorSimulation } from '../gfx/simulations/attractors.js';

/** Semi-major axis of the orbit, in shared-frame units. */
export const ORBIT_SEMI_MAJOR = 5.5;

/** Semi-minor axis of the orbit, in shared-frame units. */
export const ORBIT_SEMI_MINOR = 4.0;

/** Tilt of the orbit plane from the horizontal, in radians. */
export const ORBIT_TILT = 0.55;

/** Orbit radius scale at full mid band (1.75 at mid = 1). */
export const ORBIT_MID_RADIUS_GAIN = 0.75;

/** Camera shake in shared-frame units at full uKick. */
export const ORBIT_SHAKE_UNITS = 0.05;

/** Field of view of the orbit camera, in degrees. */
export const ORBIT_FOV_DEGREES = 50;

/** One full turn, for the one-orbit-per-act sweep. */
const ORBIT_TAU = Math.PI * 2;

/**
 * The elliptical orbit pose for an act progress and mid band: the
 * camera sweeps one full ellipse per act (progress 0 to 1 is theta 0 to
 * 2 pi) around the morph-weighted field center, and the mid band scales
 * the orbit radius up from its base. The orbit plane is tilted
 * ORBIT_TILT from the horizontal, so the semi-minor extreme lifts off
 * the x-z plane. A cameraPath of any other type (or none) parks the
 * camera at the start angle: the timeline data, not this scene, picks
 * the behavior.
 *
 * The morph-weighted field center is zero in x and y for all three
 * attractors; only the lorenz lobe raises it in z. The lorenz weight is
 * the first morph segment (the shared segment of morphWeights), inlined
 * here so the per-frame update allocates nothing.
 *
 * @param {number} progress Act progress in [0, 1].
 * @param {number} mid The mid band energy in [0, 1].
 * @param {{ type: string } | null} cameraPath The act's timeline cameraPath.
 * @param {{ position: { x: number, y: number, z: number }, target: { x: number, y: number, z: number }, fovDegrees: number }} result Pre-allocated pose to fill in place.
 */
export function ellipticalOrbitPose(progress, mid, cameraPath, result) {
  const clamped = Math.min(Math.max(progress, 0), 1);
  const phase = clamped * ATTRACTOR_MORPH_RANGE;
  const lorenzWeight = phase <= 1 ? 1 - phase : 0;
  const centerZ = lorenzWeight * ATTRACTOR_CENTERS.lorenz[2];
  const active = cameraPath && cameraPath.type === 'elliptical-orbit';
  const theta = ORBIT_TAU * (active ? clamped : 0);
  const scale = 1 + ORBIT_MID_RADIUS_GAIN * Math.min(Math.max(mid, 0), 1);
  const minor = ORBIT_SEMI_MINOR * scale * Math.sin(theta);
  result.position.x = ORBIT_SEMI_MAJOR * scale * Math.cos(theta);
  result.position.y = minor * Math.sin(ORBIT_TILT);
  result.position.z = centerZ + minor * Math.cos(ORBIT_TILT);
  result.target.x = 0;
  result.target.y = 0;
  result.target.z = centerZ;
  result.fovDegrees = ORBIT_FOV_DEGREES;
}

/**
 * Create the third act scene.
 *
 * @param {{ id?: string, particleCount?: number }} [options] Override the
 *   scene id (defaults to 'attractors', matching the timeline act table)
 *   or the requested particle count (defaults to the config count; the
 *   simulation auto-reduces it, with a warning, when the GPU cannot fit
 *   the grid, and `particleCount` then reports the real count).
 * @returns {Scene} A scene implementing the contract in core/contracts.js.
 *   init additionally receives THREE in its context (contract rule 2 -
 *   no imported singletons). The simulation is created on the first
 *   render, because it needs the renderer's GL context; the `simulation`
 *   getter exposes it to the debug module, and is null until then.
 */
// The preallocated scene record: every field a step touches lives here,
// so the steps are plain functions and the factory stays thin.
function createAttractorsState(options) {
  return {
    requestedCount: options.particleCount ?? ATTRACTOR_PARTICLES,
    three: null,
    simulation: null,
    lastFrame: null,
    cameraPosition: null,
    cameraTarget: null,
    cameraForward: null,
    cameraRight: null,
    cameraUp: null,
    worldUp: null,
    shakeOffset: null,
    pose: null,
    targetSize: null,
    released: false,
  };
}

// The init step: THREE and the pre-allocated per-frame vectors and pose
// (the zero-allocation rule).
function initScene(state, ctx) {
  state.three = ctx.THREE;
  const { Vector3 } = state.three;
  state.cameraPosition = new Vector3();
  state.cameraTarget = new Vector3();
  state.cameraForward = new Vector3();
  state.cameraRight = new Vector3();
  state.cameraUp = new Vector3();
  state.worldUp = new Vector3(0, 1, 0);
  state.shakeOffset = new Vector3();
  state.pose = {
    position: { x: 0, y: 0, z: 0 },
    target: { x: 0, y: 0, z: 0 },
    fovDegrees: ORBIT_FOV_DEGREES,
  };
  state.targetSize = { width: 0, height: 0 };
  ctx.dispose.register(() => releaseResources(state));
}

// The per-frame camera and uniform state, computed in place from one
// frame context; called from update, and once more right after the
// simulation is created so the first rendered frame is fully driven.
function applyFrame(state, frame) {
  const progress = frame.act ? actProgress(frame.act, frame.time) : 0;
  const mid = frame.features ? frame.features.mid : 0;
  const kick = frame.features ? frame.features.kick : 0;
  const cameraPath = frame.act ? frame.act.cameraPath : null;
  ellipticalOrbitPose(progress, mid, cameraPath, state.pose);
  const shake = ORBIT_SHAKE_UNITS * kick;
  // Deterministic shake from piece time, scaled by the shared uKick.
  state.shakeOffset.set(
    Math.sin(frame.time * 31.0) * shake,
    Math.sin(frame.time * 47.0 + 1.7) * shake,
    Math.sin(frame.time * 39.0 + 2.9) * shake,
  );
  state.cameraPosition.set(
    state.pose.position.x + state.shakeOffset.x,
    state.pose.position.y + state.shakeOffset.y,
    state.pose.position.z + state.shakeOffset.z,
  );
  state.cameraTarget.set(state.pose.target.x, state.pose.target.y, state.pose.target.z);
  state.cameraForward.subVectors(state.cameraTarget, state.cameraPosition).normalize();
  state.cameraRight.crossVectors(state.cameraForward, state.worldUp).normalize();
  state.cameraUp.crossVectors(state.cameraRight, state.cameraForward).normalize();
  const uniforms = state.simulation.uniforms;
  uniforms.uMorph.value = attractorPhaseForProgress(progress);
  uniforms.uKick.value = kick;
  uniforms.uBand.value = mid;
  uniforms.uTanHalfFov.value = Math.tan((state.pose.fovDegrees * Math.PI) / 360);
}

// The render step: the simulation is created here, on the first render,
// because it needs the renderer's GL context.
function renderScene(state, renderer, target) {
  if (!state.three) return;
  if (!state.simulation) {
    state.simulation = createAttractorSimulation(state.three, {
      renderer,
      particleCount: state.requestedCount,
    });
    // The simulation's camera uniforms become the scene's pre-allocated
    // vectors: one source of truth, no per-frame copies.
    const uniforms = state.simulation.uniforms;
    uniforms.uCameraPosition.value = state.cameraPosition;
    uniforms.uCameraRight.value = state.cameraRight;
    uniforms.uCameraUp.value = state.cameraUp;
    uniforms.uCameraForward.value = state.cameraForward;
    if (state.targetSize.width > 0 && state.targetSize.height > 0) {
      state.simulation.resize(state.targetSize.width, state.targetSize.height);
    }
    if (state.lastFrame) applyFrame(state, state.lastFrame);
  }
  state.simulation.step(renderer);
  state.simulation.drawTrails(renderer, target);
}

// The resize step: the pending target size, applied to the live sim.
function resizeScene(state, width, height) {
  if (!state.targetSize) return;
  state.targetSize.width = width;
  state.targetSize.height = height;
  if (state.simulation) state.simulation.resize(width, height);
}

function releaseResources(state) {
  if (state.released) return;
  state.released = true;
  if (state.simulation) state.simulation.dispose();
  state.simulation = null;
  state.three = null;
  state.lastFrame = null;
  state.cameraPosition = null;
  state.cameraTarget = null;
  state.cameraForward = null;
  state.cameraRight = null;
  state.cameraUp = null;
  state.worldUp = null;
  state.shakeOffset = null;
  state.pose = null;
  state.targetSize = null;
}

export function createAttractorsScene(options = {}) {
  const id = options.id || 'attractors';
  const state = createAttractorsState(options);
  return {
    id,
    init: (ctx) => initScene(state, ctx),
    update: (frame) => {
      if (!state.three) return;
      state.lastFrame = frame;
      if (state.simulation) applyFrame(state, frame);
    },
    render: (renderer, target) => renderScene(state, renderer, target),
    resize: (width, height) => resizeScene(state, width, height),
    dispose: () => releaseResources(state),
    get particleCount() {
      return state.simulation ? state.simulation.count : state.requestedCount;
    },
    get simulation() {
      return state.simulation;
    },
  };
}
