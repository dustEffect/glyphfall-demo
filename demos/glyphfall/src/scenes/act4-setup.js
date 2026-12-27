// Act 4 scene-local setup: the presentation constants (single source; the
// scene module imports the ones it needs) and the three.js construction
// helpers for the seed texture and the sim / display passes. GLSL lives in
// ./act4-shaders.js, pure helpers in ./act4-physics.js.

import { PALETTE } from "../config.js";
import { GRAY_SCOTT_DEFAULTS } from "../core/fields.js";
import { SIM_SIZE, buildSeedField, livingSkinPaletteCoefficients } from "./act4-physics.js";
import {
  DISPLAY_FRAGMENT,
  DISPLAY_VERTEX,
  INJECT_FRAGMENT,
  QUAD_VERTEX,
  SEED_FRAGMENT,
  SIM_FRAGMENT,
} from "./act4-shaders.js";

// Skin plane: world extent + tessellation sampling the 512 field (mesh need not match sim res).
const PLANE_SIZE = 10;
const PLANE_SEGMENTS = 128;
const HEIGHT_SCALE = 0.35; // world units of relief at field value 1

/** Camera height at the act start, world units (pull-up to top-down). */
export const CAMERA_HEIGHT_START = 7;
/** Camera height at the act end, world units. */
export const CAMERA_HEIGHT_END = 13;
/** Camera z offset at the act start: angled view, ~0 = top-down. */
export const CAMERA_OFFSET_START = 6;
/** Camera z offset at the act end: top-down. */
export const CAMERA_OFFSET_END = 0.001;
// Camera: slow pull-up to a top-down view (timeline cameraPath "top-down-pullup").
const CAMERA_FOV = 50;
const CAMERA_NEAR = 0.1;
const CAMERA_FAR = 100;
/** World units of camera shake at full kick. */
export const KICK_SHAKE = 0.15;
/** Shake frequency in rad/s, off-beat so the shake stays loose. */
export const SHAKE_FREQUENCY = 37;

// Kick seeding: a rising kick edge injects spots (spec: "seeds are injected on each kick").
/** Kick envelope rise that counts as a new kick. */
export const KICK_RISE = 0.25;
/** Seed spots injected per kick. */
export const SEEDS_PER_KICK = 2;
const SEED_RADIUS = 0.012;
const SEED_VALUE = 0.5;

// Display shading: light in the plane's local frame (mostly +Z) reads as from above top-down.
const LIGHT_DIR = [0.3, 0.25, 1.0];
const FIELD_TO_COLOR = 2.0; // field value -> palette t spread
const SOBEL_SCALE = 6.0; // tangent-space normal strength from the gradient

/**
 * Builds the CPU-step seed texture the sim starts from: the act4-physics
 * seed field packed into an RGBA float DataTexture.
 * @param {object} THREE three.js module namespace
 * @param {() => number} rng seeded generator
 * @returns {object} the seed DataTexture
 */
export function createSeedTexture(THREE, rng) {
  const seed = buildSeedField({ size: SIM_SIZE }, rng);
  const data = new Float32Array(SIM_SIZE * SIM_SIZE * 4);
  for (let i = 0; i < seed.u.length; i += 1) {
    data[i * 4] = seed.u[i];
    data[i * 4 + 1] = seed.v[i];
    data[i * 4 + 3] = 1;
  }
  const texture = new THREE.DataTexture(data, SIM_SIZE, SIM_SIZE, THREE.RGBAFormat, THREE.FloatType);
  texture.needsUpdate = true;
  return texture;
}

/**
 * The fullscreen quad and the sim / seed-upload / kick-injection pass
 * materials; the scene renders through quadMesh with the material swapped.
 * @param {object} state the act 4 scene state (fields filled here)
 * @param {object} THREE three.js module namespace
 */
export function createSimPasses(state, THREE) {
  state.quadScene = new THREE.Scene();
  state.quadCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  state.quadGeometry = new THREE.PlaneGeometry(2, 2);
  const texel = new THREE.Vector2(1 / SIM_SIZE, 1 / SIM_SIZE);
  state.simMaterial = new THREE.ShaderMaterial({
    vertexShader: QUAD_VERTEX,
    fragmentShader: SIM_FRAGMENT,
    uniforms: {
      uState: { value: null },
      uTexel: { value: texel },
      uDiffusionU: { value: GRAY_SCOTT_DEFAULTS.diffusionU },
      uDiffusionV: { value: GRAY_SCOTT_DEFAULTS.diffusionV },
      uFeed: { value: GRAY_SCOTT_DEFAULTS.feed },
      uKill: { value: GRAY_SCOTT_DEFAULTS.kill },
    },
  });
  state.seedMaterial = new THREE.ShaderMaterial({
    vertexShader: QUAD_VERTEX,
    fragmentShader: SEED_FRAGMENT,
    uniforms: { uSeed: { value: state.seedTexture } },
  });
  state.injectMaterial = new THREE.ShaderMaterial({
    vertexShader: QUAD_VERTEX,
    fragmentShader: INJECT_FRAGMENT,
    uniforms: {
      uState: { value: null },
      uSeedCenter: { value: new THREE.Vector2() },
      uSeedRadius: { value: SEED_RADIUS },
      uSeedValue: { value: SEED_VALUE },
    },
  });
  state.quadMesh = new THREE.Mesh(state.quadGeometry, state.simMaterial);
  state.quadScene.add(state.quadMesh);
}

/**
 * The skin: a horizontal plane displaced by the field, Sobel-shaded,
 * palette-coloured; the scene renders it after the sim passes.
 * @param {object} state the act 4 scene state (fields filled here)
 * @param {object} THREE three.js module namespace
 */
export function createDisplay(state, THREE) {
  const palette = livingSkinPaletteCoefficients();
  state.displayScene = new THREE.Scene();
  state.displayScene.background = new THREE.Color(PALETTE.ink);
  state.displayCamera = new THREE.PerspectiveCamera(CAMERA_FOV, 1, CAMERA_NEAR, CAMERA_FAR);
  state.planeGeometry = new THREE.PlaneGeometry(PLANE_SIZE, PLANE_SIZE, PLANE_SEGMENTS, PLANE_SEGMENTS);
  state.displayMaterial = new THREE.ShaderMaterial({
    vertexShader: DISPLAY_VERTEX,
    fragmentShader: DISPLAY_FRAGMENT,
    side: THREE.DoubleSide,
    uniforms: {
      uField: { value: null },
      uTexel: { value: new THREE.Vector2(1 / SIM_SIZE, 1 / SIM_SIZE) },
      uHeightScale: { value: HEIGHT_SCALE },
      uPaletteA: { value: new THREE.Vector3(...palette.a) },
      uPaletteB: { value: new THREE.Vector3(...palette.b) },
      uPaletteC: { value: new THREE.Vector3(palette.c, palette.c, palette.c) },
      uPaletteD: { value: new THREE.Vector3(...palette.d) },
      uLightDir: { value: new THREE.Vector3(...LIGHT_DIR).normalize() },
      uFieldToColor: { value: FIELD_TO_COLOR },
      uSobelScale: { value: SOBEL_SCALE },
    },
  });
  const plane = new THREE.Mesh(state.planeGeometry, state.displayMaterial);
  plane.rotation.x = -Math.PI / 2; // lay the skin flat; relief rises along +Y
  state.displayScene.add(plane);
}