/**
 * The scene transition module (ticket T11): the timeline-driven window
 * math, the pure wipe grid layout and mix math, and the director that,
 * inside a window, renders scene A and scene B to its own two HalfFloat
 * targets and mixes them into the post-chain read buffer with one of the
 * stages in src/gfx/shaders/transitions.js - never a hard cut, never a
 * fade to black. Dispatch stays data-driven from the timeline transition
 * field. The Gray-Scott mask is a live simulation: this module owns one
 * (the act-4 scene keeps its own, so the act-4 behavior T09 verified is
 * untouched); the sim only steps while the 1 -> 2 window is open, plus a
 * bounded pre-roll at each window entry so the mask is alive on the
 * first window frame. The pure math lives in transition-math.js and is
 * re-exported for the importers that read it from here. THREE is
 * injected, never imported. The construction is split: the object is
 * cheap to create (the startup generator may build it without a WebGL
 * context), and prepare() - called by the controller at show start -
 * builds the targets, the sim and the stages once, before the first
 * frame.
 */
import { GRAY_SCOTT_ITERATIONS, GRAY_SCOTT_SIZE, SDF_ATLAS_CELLS } from '../core/config.js';
import { createGrayScottSimulation, createTitleSeedData } from '../gfx/simulations/gray-scott.js';
import {
  transitionVert,
  grayscottMaskFrag,
  glyphWipeFrag,
  targetMixFrag,
  WIPE_COLS,
  WIPE_ROWS,
} from '../gfx/shaders/transitions.js';
import { createWipeGrid, transitionWindow } from './transition-math.js';

export {
  TRANSITION_SECONDS,
  GRAYSCOTT_MASK_LOW,
  GRAYSCOTT_MASK_HIGH,
  MIX_COMPLETE_AT,
  WIPE_STAGGER,
  transitionWindow,
  createWipeGrid,
  grayScottMask,
  wipeGlyphGrown,
  mixFactor,
} from './transition-math.js';

/** The word the mask simulation grows: the demo title, the same as act 1's pile. */
const MASK_WORD = 'GLYPHFALL';

/**
 * Sim steps the mask pre-rolls with a full kick at each window entry:
 * enough iterations for the seed to become visible ink (the kick writes
 * the seed into v directly, then these iterations diffuse it), bounded so
 * a re-entry seek costs the same again. Two steps also keep the window's
 * first frame under the 50 draw-call acceptance ceiling.
 */
export const PRE_ROLL_STEPS = 2;

// The preallocated director record: every field a builder or pass
// touches lives here, so the builders are plain functions and the
// factory stays thin.
function createDirectorState(THREE, renderer, atlas, simulationFactory) {
  const grid = createWipeGrid({});
  return {
    THREE,
    renderer,
    atlas,
    simulationFactory,
    cellDistances: new Float32Array(grid.cells.map((cell) => cell.distance)),
    cellGlyphs: new Float32Array(grid.cells.map((cell) => cell.glyph)),
    simulation: null,
    targetA: null,
    targetB: null,
    quadGeometry: null,
    mixCamera: null,
    mixScene: null,
    mixMaterial: null,
    grayscottMaterial: null,
    wipeMaterial: null,
    stages: null,
    mixMesh: null,
    preRollArmed: false,
    built: false,
    released: false,
  };
}

// The mask simulation, seeded with the title mask on a full kick.
function buildSimulation(state) {
  state.simulation = state.simulationFactory(state.THREE, {
    size: GRAY_SCOTT_SIZE,
    iterations: GRAY_SCOTT_ITERATIONS,
    seed: (size) => createTitleSeedData(MASK_WORD, { size }),
  });
}

// The two scene targets, sized to the drawing buffer.
function buildSceneTargets(state) {
  const THREE = state.THREE;
  const createSceneTarget = (width, height) => new THREE.WebGLRenderTarget(width, height, {
    type: THREE.HalfFloatType,
    format: THREE.RGBAFormat,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
  });
  const sizeVector = new THREE.Vector2();
  state.renderer.getDrawingBufferSize(sizeVector);
  state.targetA = createSceneTarget(sizeVector.x, sizeVector.y);
  state.targetB = createSceneTarget(sizeVector.x, sizeVector.y);
}

// The two plain mix stages (target-mix and grayscott-mask).
function buildMixMaterials(state) {
  const THREE = state.THREE;
  state.mixMaterial = new THREE.ShaderMaterial({
    uniforms: { tA: { value: null }, tB: { value: null }, uProgress: { value: 0 } },
    vertexShader: transitionVert,
    fragmentShader: targetMixFrag,
  });
  state.grayscottMaterial = new THREE.ShaderMaterial({
    uniforms: { tA: { value: null }, tB: { value: null }, uState: { value: null }, uProgress: { value: 0 } },
    vertexShader: transitionVert,
    fragmentShader: grayscottMaskFrag,
  });
}

// The glyph wipe stage, carrying the atlas and the tested wipe grid.
function buildWipeMaterial(state) {
  const THREE = state.THREE;
  state.wipeMaterial = new THREE.ShaderMaterial({
    uniforms: {
      tA: { value: null },
      tB: { value: null },
      uAtlas: { value: state.atlas },
      uProgress: { value: 0 },
      uAtlasCells: { value: SDF_ATLAS_CELLS },
      uCols: { value: WIPE_COLS },
      uRows: { value: WIPE_ROWS },
      uCellDistance: { value: state.cellDistances },
      uCellGlyph: { value: state.cellGlyphs },
    },
    vertexShader: transitionVert,
    fragmentShader: glyphWipeFrag,
  });
}

// The mix quad on a fixed ortho camera, one mesh whose material swaps.
function buildMixQuad(state) {
  const THREE = state.THREE;
  state.quadGeometry = new THREE.PlaneGeometry(2, 2);
  state.mixCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  state.mixScene = new THREE.Scene();
  state.mixMesh = new THREE.Mesh(state.quadGeometry, state.mixMaterial);
  state.mixMesh.frustumCulled = false;
  state.mixScene.add(state.mixMesh);
}

// The build step, once: the sim, the targets, the stages, the quad.
function buildResources(state) {
  buildSimulation(state);
  buildSceneTargets(state);
  buildMixMaterials(state);
  buildWipeMaterial(state);
  buildMixQuad(state);
  state.stages = {
    'grayscott-mask': state.grayscottMaterial,
    'sdf-glyph-wipe': state.wipeMaterial,
    'target-mix': state.mixMaterial,
  };
}

// The prepare step: build everything exactly once, before the first frame.
function prepare(state) {
  if (state.built || state.released) return;
  state.built = true;
  buildResources(state);
}

/**
 * Claim a frame: true strictly inside a transition window, after both
 * scenes have rendered to the targets and the stage has mixed them
 * into the read buffer. Declined frames touch nothing.
 *
 * @param {object} state The director state record.
 * @param {{ frame: object, scenes: Record<string, object>, renderer: object, target: object }} args
 * @returns {boolean}
 */
function present(state, { frame, scenes, renderer: frameRenderer, target }) {
  prepare(state);
  const window = frame && frame.act ? transitionWindow(frame.act, frame.time) : null;
  if (!window || !window.active) {
    state.preRollArmed = false;
    return false;
  }
  const stage = state.stages[window.name];
  if (!stage) return false; // unknown timeline name: the controller renders the live scene
  const fromScene = scenes[window.fromAct.scene];
  const toScene = scenes[frame.act.scene];
  if (!fromScene || !toScene || !target) return false;
  const kick = frame.features ? frame.features.kick : 0;
  if (window.name === 'grayscott-mask') {
    if (!state.preRollArmed) {
      // A short headless pre-roll so the mask is alive on the first
      // window frame; bounded to the same step count per entry.
      for (let i = 0; i < PRE_ROLL_STEPS; i += 1) state.simulation.step(1, frameRenderer);
      state.preRollArmed = true;
    }
    state.simulation.step(kick, frameRenderer);
  }
  fromScene.update(frame);
  toScene.update(frame);
  fromScene.render(frameRenderer, state.targetA);
  toScene.render(frameRenderer, state.targetB);
  stage.uniforms.tA.value = state.targetA.texture;
  stage.uniforms.tB.value = state.targetB.texture;
  if (window.name === 'grayscott-mask') {
    stage.uniforms.uState.value = state.simulation.texture;
  }
  stage.uniforms.uProgress.value = window.progress;
  state.mixMesh.material = stage;
  frameRenderer.setRenderTarget(target);
  frameRenderer.render(state.mixScene, state.mixCamera);
  frameRenderer.setRenderTarget(null);
  return true;
}

// The resize step: the scene targets follow the drawing buffer.
function resize(state, width, height) {
  if (!width || !height || width <= 0 || height <= 0) return;
  prepare(state);
  state.targetA.setSize(width, height);
  state.targetB.setSize(width, height);
}

// The release step: dispose everything built, exactly once.
function releaseResources(state) {
  if (state.released) return;
  state.released = true;
  if (state.simulation) state.simulation.dispose();
  if (state.targetA) state.targetA.dispose();
  if (state.targetB) state.targetB.dispose();
  if (state.mixMaterial) state.mixMaterial.dispose();
  if (state.grayscottMaterial) state.grayscottMaterial.dispose();
  if (state.wipeMaterial) state.wipeMaterial.dispose();
  if (state.quadGeometry) state.quadGeometry.dispose();
}

/**
 * The transition director: owns the two scene targets, the mask
 * simulation, the mix quad and the three stages. present() claims a
 * frame strictly inside a transition window (both scenes updated and
 * rendered to the targets, the stage mixed into the chain read buffer)
 * and declines every other frame, which the controller renders the usual
 * way. Creation is cheap (pure layout only) so the startup generator may
 * build it before any WebGL work; prepare() builds the targets, the sim
 * and the stages once, and the controller calls it at show start, before
 * the first frame. THREE and the sim factory are injected (contract
 * rule 2), so the same module runs under node:test with mocks.
 *
 * @param {{
 *   THREE: object,
 *   renderer: object,
 *   dispose: { register: (resource: object | function) => void },
 *   atlas: object,
 *   simulationFactory?: (three: object, options: object) => object,
 * }} options The injected collaborators; the sim factory defaults to the
 *   real Gray-Scott simulation seeded with the title mask.
 * @returns {{
 *   prepare: () => void,
 *   present: ({ frame: object, scenes: Record<string, object>, renderer: object, target: object }) => boolean,
 *   resize: (width: number, height: number) => void,
 *   dispose: () => void,
 *   targetA: object|null,
 *   targetB: object|null,
 *   simulation: object|null,
 * }} prepare is idempotent; present returns true when it claimed the
 *   frame, and the getters read null until prepare has run.
 */
export function createTransitionDirector({ THREE, renderer, dispose, atlas, simulationFactory = createGrayScottSimulation }) {
  const state = createDirectorState(THREE, renderer, atlas, simulationFactory);
  dispose.register(() => releaseResources(state));

  return {
    prepare: () => prepare(state),
    present: (args) => present(state, args),
    resize: (width, height) => resize(state, width, height),
    dispose: () => releaseResources(state),
    get targetA() {
      return state.targetA;
    },
    get targetB() {
      return state.targetB;
    },
    get simulation() {
      return state.simulation;
    },
  };
}
