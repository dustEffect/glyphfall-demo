/**
 * The fourth act scene: the living skin. A Gray-Scott simulation
 * (src/gfx/simulations/gray-scott.js) drives the HEIGHTMAP_SIZE x
 * HEIGHTMAP_SIZE plane as a heightmap, its normals come from the
 * simulation texture through the Sobel kernel (src/core/gray-scott.js),
 * and every kick re-injects the title's SDF mask so GLYPHFALL grows out
 * of the pattern. The camera follows the act's pull-up-to-top
 * cameraPath from the timeline and shakes with the shared uKick. THREE
 * is injected at init; this module never imports three or audio, and the
 * frame context is its only source of bars and features.
 */
import { actProgress } from '../core/timeline.js';
import { GRAY_SCOTT_SIZE, GRAY_SCOTT_ITERATIONS, HEIGHTMAP_SIZE, PALETTE } from '../core/config.js';
import { SOBEL_X, SOBEL_Y } from '../core/gray-scott.js';
import { createGrayScottSimulation, createTitleSeedData } from '../gfx/simulations/gray-scott.js';

/** The word the simulation grows: the demo title, the same as Act 1's pile. */
export const WORD = 'GLYPHFALL';

/** World size of the heightmap plane, per axis, in world units. */
const PLANE_SIZE = 24;

/** World relief of a full-height simulation value (v = 1). */
const HEIGHT_SCALE = 1.6;

/** Field of view in degrees at the pull-up's start. */
export const PULLUP_FOV_START_DEGREES = 35;

/** Field of view in degrees at the pull-up's end. */
export const PULLUP_FOV_END_DEGREES = 60;

/** Camera shake amplitude at full uKick, in world units. */
export const PULLUP_SHAKE_UNITS = 0.3;

/** Camera path keyframes, in world units. */
export const PULLUP_POSES = Object.freeze({
  start: Object.freeze({ position: Object.freeze({ x: 0, y: 5, z: 24 }), target: Object.freeze({ x: 0, y: 0.5, z: 0 }) }),
  end: Object.freeze({ position: Object.freeze({ x: 0, y: 26, z: 0.01 }), target: Object.freeze({ x: 0, y: 0, z: 0 }) }),
});

const SOBEL_TAP_NAMES = ['TL', 'TC', 'TR', 'ML', 'MC', 'MR', 'BL', 'BC', 'BR'];

// The weights are generated from the core kernels, so the shader and the
// pinned CPU reference cannot drift apart.
function sobelConstants(prefix, kernel) {
  return SOBEL_TAP_NAMES.map((tapName, index) => {
    const weight = kernel[index];
    return `const float ${prefix}_${tapName} = ${weight < 0 ? `-${Math.abs(weight)}` : weight}.0;`;
  }).join('\n');
}

const planeVert = /* glsl */ `
uniform sampler2D uHeightmap;
uniform float uHeightScale;
varying vec2 vUv;
void main() {
  vUv = uv;
  float height = texture2D(uHeightmap, uv).g;
  vec3 displaced = position + vec3(0.0, 0.0, height * uHeightScale);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(displaced, 1.0);
}
`;

const planeFrag = /* glsl */ `
${sobelConstants('SOBEL_X', SOBEL_X)}
${sobelConstants('SOBEL_Y', SOBEL_Y)}
uniform sampler2D uHeightmap;
uniform vec2 uTexel;
uniform float uHeightScale;
uniform float uKick;
uniform vec3 uPaper;
uniform vec3 uInk;
uniform vec3 uSignal;
varying vec2 vUv;
void main() {
  vec2 uv = vUv;
  float hTL = texture2D(uHeightmap, uv - vec2(uTexel.x, uTexel.y)).g;
  float hTC = texture2D(uHeightmap, uv - vec2(0.0, uTexel.y)).g;
  float hTR = texture2D(uHeightmap, uv + vec2(uTexel.x, -uTexel.y)).g;
  float hML = texture2D(uHeightmap, uv - vec2(uTexel.x, 0.0)).g;
  float hMC = texture2D(uHeightmap, uv).g;
  float hMR = texture2D(uHeightmap, uv + vec2(uTexel.x, 0.0)).g;
  float hBL = texture2D(uHeightmap, uv + vec2(-uTexel.x, uTexel.y)).g;
  float hBC = texture2D(uHeightmap, uv + vec2(0.0, uTexel.y)).g;
  float hBR = texture2D(uHeightmap, uv + vec2(uTexel.x, uTexel.y)).g;
  float gradientX = SOBEL_X_TL * hTL + SOBEL_X_TC * hTC + SOBEL_X_TR * hTR
                  + SOBEL_X_ML * hML + SOBEL_X_MC * hMC + SOBEL_X_MR * hMR
                  + SOBEL_X_BL * hBL + SOBEL_X_BC * hBC + SOBEL_X_BR * hBR;
  float gradientY = SOBEL_Y_TL * hTL + SOBEL_Y_TC * hTC + SOBEL_Y_TR * hTR
                  + SOBEL_Y_ML * hML + SOBEL_Y_MC * hMC + SOBEL_Y_MR * hMR
                  + SOBEL_Y_BL * hBL + SOBEL_Y_BC * hBC + SOBEL_Y_BR * hBR;
  // Sobel runs in uv space; the plane's local +y maps to world -z after
  // its rotation, which flips the gradient's z sign in world space.
  vec3 normal = normalize(vec3(-gradientX * uHeightScale, 1.0, gradientY * uHeightScale));
  float pattern = smoothstep(0.15, 0.4, hMC);
  vec3 lightDirection = normalize(vec3(0.35, 0.75, 0.55));
  float diffuse = 0.45 + 0.55 * max(dot(normal, lightDirection), 0.0);
  vec3 color = mix(uPaper, uInk, pattern) * diffuse;
  color += uSignal * smoothstep(0.55, 0.85, hMC) * uKick;
  gl_FragColor = vec4(color, 1.0);
}
`;

function smoothstep01(value) {
  const t = Math.min(Math.max(value, 0), 1);
  return t * t * (3 - 2 * t);
}

function copyPose(from, out) {
  out.position.x = from.position.x;
  out.position.y = from.position.y;
  out.position.z = from.position.z;
  out.target.x = from.target.x;
  out.target.y = from.target.y;
  out.target.z = from.target.z;
}

function mixPose(from, to, mix, out) {
  if (mix <= 0) copyPose(from, out);
  else if (mix >= 1) copyPose(to, out);
  else {
    out.position.x = from.position.x + (to.position.x - from.position.x) * mix;
    out.position.y = from.position.y + (to.position.y - from.position.y) * mix;
    out.position.z = from.position.z + (to.position.z - from.position.z) * mix;
    out.target.x = from.target.x + (to.target.x - from.target.x) * mix;
    out.target.y = from.target.y + (to.target.y - from.target.y) * mix;
    out.target.z = from.target.z + (to.target.z - from.target.z) * mix;
  }
}

/**
 * The camera pose for the pull-up-to-top path: a slow, eased lift from a
 * low graze of the skin to a straight top view of the whole plane. Any
 * other cameraPath type (or none) parks the camera at the start pose:
 * the timeline data, not this scene, picks the behavior. Writes into
 * `out` when given, so the per-frame call allocates nothing.
 * @param {number} progress Act progress in [0, 1].
 * @param {{ type: string } | null} cameraPath The act's timeline cameraPath.
 * @param {{ position: {x: number, y: number, z: number}, target: {x: number, y: number, z: number}, fovDegrees: number }} [out]
 *   Preallocated pose to write into; a fresh one is created when omitted.
 * @returns {{ position: {x: number, y: number, z: number}, target: {x: number, y: number, z: number}, fovDegrees: number }}
 */
export function pullUpToTop(progress, cameraPath, out) {
  const target =
    out ?? { position: { x: 0, y: 0, z: 0 }, target: { x: 0, y: 0, z: 0 }, fovDegrees: PULLUP_FOV_START_DEGREES };
  const clamped = Math.min(Math.max(progress, 0), 1);
  const factor = cameraPath && cameraPath.type === 'pull-up-to-top' ? clamped : 0;
  const eased = smoothstep01(factor);
  mixPose(PULLUP_POSES.start, PULLUP_POSES.end, eased, target);
  target.fovDegrees = PULLUP_FOV_START_DEGREES + (PULLUP_FOV_END_DEGREES - PULLUP_FOV_START_DEGREES) * eased;
  return target;
}

/**
 * Create the fourth act scene.
 *
 * @param {{ id?: string }} [options] Override the scene id (defaults to
 *   'living-skin', matching the timeline act table).
 * @returns {Scene} A scene implementing the contract in core/contracts.js.
 *   init additionally receives THREE in its context: the injected three.js
 *   namespace (contract rule 2 - no imported singletons).
 */
// The preallocated scene record: every field a step touches lives here,
// so the steps are plain functions and the factory stays thin.
function createLivingSkinState() {
  return {
    three: null,
    simulation: null,
    scene: null,
    camera: null,
    planeGeometry: null,
    planeMaterial: null,
    planeMesh: null,
    lastKick: 0,
    released: false,
    pose: { position: { x: 0, y: 0, z: 0 }, target: { x: 0, y: 0, z: 0 }, fovDegrees: PULLUP_FOV_START_DEGREES },
  };
}

// The init step: the mask simulation (the title seed), the heightmap
// plane, the camera and the scene graph.
function initScene(state, ctx) {
  state.three = ctx.THREE;
  state.simulation = createGrayScottSimulation(state.three, {
    size: GRAY_SCOTT_SIZE,
    iterations: GRAY_SCOTT_ITERATIONS,
    seed: (size) => createTitleSeedData(WORD, { size }),
  });
  ctx.dispose.register(state.simulation.dispose);
  const three = state.three;
  state.planeGeometry = new three.PlaneGeometry(PLANE_SIZE, PLANE_SIZE, HEIGHTMAP_SIZE - 1, HEIGHTMAP_SIZE - 1);
  state.planeMaterial = new three.ShaderMaterial({
    uniforms: {
      uHeightmap: { value: null },
      uTexel: { value: new three.Vector2() },
      uHeightScale: { value: HEIGHT_SCALE },
      uKick: { value: 0 },
      uPaper: { value: new three.Color(PALETTE.paper) },
      uInk: { value: new three.Color(PALETTE.ink) },
      uSignal: { value: new three.Color(PALETTE.signal) },
    },
    vertexShader: planeVert,
    fragmentShader: planeFrag,
  });
  state.planeMesh = new three.Mesh(state.planeGeometry, state.planeMaterial);
  state.planeMesh.rotation.x = -Math.PI / 2;
  state.camera = new three.PerspectiveCamera(PULLUP_FOV_START_DEGREES, 1, 0.1, 300);
  state.scene = new three.Scene();
  state.scene.add(state.planeMesh);
  ctx.dispose.register(() => releaseResources(state));
}

// The update step: the pull-up camera path, the uKick shake and the
// plane's kick uniform.
function updateScene(state, frame) {
  if (!state.three || !state.simulation) return;
  const time = frame.time;
  const progress = frame.act ? actProgress(frame.act, time) : 0;
  state.lastKick = frame.features ? frame.features.kick : 0;
  const path = frame.act ? frame.act.cameraPath : null;
  pullUpToTop(progress, path, state.pose);
  if (state.camera.fov !== state.pose.fovDegrees) {
    state.camera.fov = state.pose.fovDegrees;
    state.camera.updateProjectionMatrix();
  }
  // Deterministic shake from piece time, scaled by the shared uKick.
  const shake = PULLUP_SHAKE_UNITS * state.lastKick;
  state.camera.position.set(
    state.pose.position.x + Math.sin(time * 31.0) * shake,
    state.pose.position.y + Math.sin(time * 47.0 + 1.7) * shake,
    state.pose.position.z + Math.sin(time * 39.0 + 2.9) * shake
  );
  state.camera.lookAt(state.pose.target.x, state.pose.target.y, state.pose.target.z);
  state.planeMaterial.uniforms.uKick.value = state.lastKick;
}

// The render step: the simulation advances its passes before the plane
// reads it.
function renderScene(state, renderer, target) {
  if (!state.three || !state.simulation) return;
  state.simulation.step(state.lastKick, renderer);
  state.planeMaterial.uniforms.uHeightmap.value = state.simulation.texture;
  state.planeMaterial.uniforms.uTexel.value.set(1 / state.simulation.size, 1 / state.simulation.size);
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

function releaseResources(state) {
  if (state.released) return;
  state.released = true;
  if (state.planeMesh) state.planeMesh.dispose();
  if (state.planeGeometry) state.planeGeometry.dispose();
  if (state.planeMaterial) state.planeMaterial.dispose();
  state.three = null;
  state.simulation = null;
  state.scene = null;
  state.camera = null;
  state.planeGeometry = null;
  state.planeMaterial = null;
  state.planeMesh = null;
  state.lastKick = 0;
}

export function createLivingSkinScene(options = {}) {
  const id = options.id || 'living-skin';
  const state = createLivingSkinState();
  return {
    id,
    init: (ctx) => initScene(state, ctx),
    update: (frame) => updateScene(state, frame),
    render: (renderer, target) => renderScene(state, renderer, target),
    resize: (width, height) => resizeScene(state, width, height),
    dispose: () => releaseResources(state),
  };
}
