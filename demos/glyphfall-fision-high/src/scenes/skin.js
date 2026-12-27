// Act 4 scene (S:24, S:30): the shared Gray-Scott state as the heightmap of a PBR plane, the
// GLYPHFALL title seeded into it from the SDF atlas, and a slow camera pull-up to a top view.
import {
  Color, Mesh, OrthographicCamera, PerspectiveCamera, PlaneGeometry, Scene, ShaderMaterial,
} from 'three';
import { config } from '../core/config.js';
import { clamp01, easeInOutCubic, lerp } from '../core/easing.js';
import { glyphIndex } from '../core/glyphs.js';
import { acts } from '../core/timeline.js';
import { createRenderTarget } from '../gfx/resources.js';
import { defineBlock } from '../gfx/glsl/defines.js';
import { fullscreenVertex } from '../gfx/glsl/fullscreen.js';
import { skinDefines, skinFragment, skinVertex, titleMaskFragment } from '../gfx/glsl/skin.js';

const SCENE_ID = 'skin';
const { cameraFov, pullUpStartGroundDistance, titleWidthFraction, titleSeedIntervalBars } = config.grayScott;
/** Phase between the shake's x and z, so the two axes do not move in lockstep. */
const SHAKE_PHASE_Z = 1.7;
/** Screen up of the camera: -z, the direction of uv v, so the top view keeps the title upright. */
const TOP_VIEW_UP = Object.freeze([0, 0, -1]);
const TAU = Math.PI * 2;
const HALF = 0.5;
/** The plane is built in xy; this turns it to lie in xz with +y up and uv v along -z. */
const LAY_FLAT_RADIANS = -Math.PI / 2;
/** Full-screen quad size in clip space and the clip-space camera bounds that frame it. */
const QUAD_SIZE = 2;
const CLIP_MIN = -1, CLIP_MAX = 1, CLIP_NEAR = 0, CLIP_FAR = 1;

/**
 * pullUp (timeline cameraPath of act 4): rises from cameraStartHeight to cameraEndHeight
 * while the ground offset shrinks to 0, ending in a top view of the plane centre, with kick
 * shake. camera.up is -z, so the top view keeps the title upright. Writes into `camera`.
 * @param {number} progress 0..1 across the act.
 * @param {number} timeSeconds Seconds since the demo start (shake phase).
 * @param {number} kick uKick envelope, 0..1.
 * @param {PerspectiveCamera} camera
 * @returns {void}
 */
function writePullUp(progress, timeSeconds, kick, camera) {
  const { grayScott, camera: cameraConfig } = config;
  const eased = easeInOutCubic(progress);
  const shake = cameraConfig.shakeAmplitude * kick;
  const shakePhase = TAU * cameraConfig.shakeFrequencyHz * timeSeconds;
  camera.position.set(
    Math.sin(shakePhase) * shake,
    lerp(grayScott.cameraStartHeight, grayScott.cameraEndHeight, eased),
    lerp(pullUpStartGroundDistance, 0, eased) + Math.sin(shakePhase + SHAKE_PHASE_Z) * shake);
  camera.lookAt(0, 0, 0);
}

/** Camera paths this scene knows, by the timeline's cameraPath id. */
const CAMERA_PATHS = Object.freeze({ pullUp: writePullUp });

/**
 * The act that shows this scene, with its index and camera path.
 * @returns {{ act: object, actIndex: number, writeCamera: typeof writePullUp }}
 * @throws {Error} When the timeline has no act for this scene or an unknown camera path.
 */
function findOwnAct() {
  const actIndex = acts.findIndex((candidate) => candidate.scene === SCENE_ID);
  if (actIndex < 0) throw new Error(`${SCENE_ID}: no act in the timeline shows this scene`);
  const act = acts[actIndex];
  const writeCamera = CAMERA_PATHS[act.cameraPath];
  if (!writeCamera) throw new Error(`${SCENE_ID}: unknown camera path "${act.cameraPath}"`);
  return { act, actIndex, writeCamera };
}

/**
 * Renders the title mask once into its own target (simulation size, red = glyph coverage);
 * the pass material and quad are released at once, only the target stays.
 * @returns {import('three').WebGLRenderTarget}
 */
function renderTitleMask(renderer, registry, sdfAtlas) {
  const { title } = config.letters;
  const size = config.grayScott.simulationSize;
  const cellSize = titleWidthFraction / title.length;
  const { atlas } = sdfAtlas;
  const material = registry.track(new ShaderMaterial({
    vertexShader: fullscreenVertex,
    fragmentShader: defineBlock({ TITLE_LENGTH: BigInt(title.length) }) + titleMaskFragment,
    uniforms: {
      uSdfAtlas: { value: sdfAtlas.texture }, uAtlasGrid: { value: [atlas.columns, atlas.height / atlas.glyphSize] },
      uGlyphs: { value: Array.from(title, glyphIndex) }, uCellSize: { value: cellSize },
      uOrigin: { value: [(1 - titleWidthFraction) * HALF, (1 - cellSize) * HALF] },
    },
  }));
  const geometry = registry.track(new PlaneGeometry(QUAD_SIZE, QUAD_SIZE));
  const target = createRenderTarget(registry, size, size, { depthBuffer: false });
  const scene = new Scene();
  scene.add(new Mesh(geometry, material));
  const previousTarget = renderer.getRenderTarget();
  renderer.setRenderTarget(target);
  renderer.render(scene, new OrthographicCamera(CLIP_MIN, CLIP_MAX, CLIP_MAX, CLIP_MIN, CLIP_NEAR, CLIP_FAR));
  renderer.setRenderTarget(previousTarget);
  registry.release(material);
  registry.release(geometry);
  return target;
}

/**
 * Uniforms of the skin material: the PBR maps of the paper and iron sets and the signal
 * emissive map (S:16); uState is set every frame from the shared simulation.
 * @returns {Record<string, { value: unknown }>}
 */
function createSkinUniforms(pbr) {
  const { paper, iron, signal } = pbr;
  return {
    uState: { value: null },
    uPaperAlbedo: { value: paper.albedo }, uPaperNormal: { value: paper.normal },
    uPaperRoughness: { value: paper.roughness }, uPaperAo: { value: paper.ao },
    uIronAlbedo: { value: iron.albedo }, uIronNormal: { value: iron.normal },
    uIronRoughness: { value: iron.roughness }, uIronAo: { value: iron.ao },
    uSignalEmissive: { value: signal.emissive }, uHigh: { value: 0 }, uKick: { value: 0 },
  };
}

/**
 * The displaced plane: planeSegments squared quads over planeWorldSize, laid flat.
 * @returns {{ geometry: PlaneGeometry, material: ShaderMaterial, mesh: Mesh }}
 */
function createSkinMesh(registry, pbr) {
  const { planeWorldSize, planeSegments } = config.grayScott;
  const geometry = registry.track(new PlaneGeometry(planeWorldSize, planeWorldSize, planeSegments, planeSegments));
  geometry.rotateX(LAY_FLAT_RADIANS);
  const defines = skinDefines();
  const material = registry.track(new ShaderMaterial({
    vertexShader: defines + skinVertex, fragmentShader: defines + skinFragment, uniforms: createSkinUniforms(pbr),
  }));
  return { geometry, material, mesh: new Mesh(geometry, material) };
}

/**
 * Builds the GPU objects of the scene. Needs the shared Gray-Scott simulation in ctx: the
 * skin continues the state the ink transition showed, so it never makes its own.
 * @returns {object} Scene state read by the contract methods.
 * @throws {Error} When ctx.grayScott is missing.
 */
function buildState(ctx, camera) {
  const { renderer, registry, assets, grayScott } = ctx;
  if (!grayScott) throw new Error(`${SCENE_ID}: needs the shared Gray-Scott simulation in ctx.grayScott`);
  const own = findOwnAct();
  const skin = createSkinMesh(registry, assets.pbr);
  const scene = new Scene();
  scene.background = new Color(config.palette.ink);
  scene.add(skin.mesh);
  camera.up.set(TOP_VIEW_UP[0], TOP_VIEW_UP[1], TOP_VIEW_UP[2]);
  return {
    ...own, registry, grayScott, skin, scene, camera, lastSeedSlot: -1,
    titleMask: renderTitleMask(renderer, registry, assets.sdfAtlas),
  };
}

/**
 * Seeds the title into the simulation on the first frame of the act, after a seek and then
 * every config.grayScott.titleSeedIntervalBars bars, so the letters keep growing out of the pattern.
 * @returns {void}
 */
function seedTitle(state, frame, barsIntoAct) {
  if (frame.actIndex !== state.actIndex) return;
  const slot = Math.floor(barsIntoAct / titleSeedIntervalBars);
  if (slot === state.lastSeedSlot && !frame.seeked) return;
  state.lastSeedSlot = slot;
  state.grayScott.seedFromMask(state.titleMask.texture);
}

/**
 * Seeds the title, moves the camera and reads the simulation texture (no allocation). The
 * texture swaps on every step, so it is read here each frame, after any seeding.
 * @returns {void}
 */
function updateState(state, frame) {
  const { act, writeCamera, skin, camera } = state;
  const barsIntoAct = frame.barFloat - act.startBar;
  seedTitle(state, frame, barsIntoAct);
  const { kick, high } = frame.features;
  writeCamera(clamp01(barsIntoAct / (act.endBar - act.startBar + 1)), frame.timeSeconds, kick, camera);
  const { uniforms } = skin.material;
  uniforms.uState.value = state.grayScott.texture;
  uniforms.uHigh.value = high;
  uniforms.uKick.value = kick;
}

/**
 * Creates the act 4 scene (scene contract of docs/ARCHITECTURE.md section 3). It draws one
 * mesh per frame; seeding the title costs one simulation pass every few bars.
 * @returns {{ id: string, init(ctx: object): void, update(frame: object): void,
 *   render(renderer: import('three').WebGLRenderer, target: import('three').WebGLRenderTarget): void,
 *   resize(width: number, height: number): void, dispose(): void }}
 */
export function createSkinScene() {
  const camera = new PerspectiveCamera(cameraFov, 1, config.camera.near, config.camera.far);
  let state = null;
  function resize(width, height) {
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
  }
  return {
    id: SCENE_ID,
    init(ctx) {
      state = buildState(ctx, camera);
      resize(ctx.width, ctx.height);
      ctx.onProgress(1);
    },
    update(frame) {
      updateState(state, frame);
    },
    render(renderer, target) {
      renderer.setRenderTarget(target);
      renderer.render(state.scene, camera);
      renderer.setRenderTarget(null);
    },
    resize,
    dispose() {
      const { registry, skin, titleMask } = state;
      for (const resource of [skin.material, skin.geometry, titleMask]) registry.release(resource);
      state = null;
    },
  };
}
