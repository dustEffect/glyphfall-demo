// Scene manager: owns the scene switch, the target set, postfx and the
// A/B transition blend; knows only the scene contract, never a scene.

import * as THREE from 'three';
import { ACTS, isDrop } from '../core/timeline.js';
import { createTargets } from '../gfx/targets.js';
import { createPostfx } from '../gfx/postfx.js';
import { createTransitions } from '../gfx/transitions.js';
import { createSnowSystem } from './shared/snow.js';

// Copy blit: fullscreen quad sampling the output target; the colorspace
// include applies the sRGB screen transform (scene target stays linear).
const BLIT_VERTEX = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const BLIT_FRAGMENT = /* glsl */ `
uniform sampler2D uSceneTexture;
varying vec2 vUv;
void main() {
  gl_FragColor = texture2D(uSceneTexture, vUv);
  #include <colorspace_fragment>
}
`;

/**
 * Creates the scene manager.
 * @param {object} deps Dependencies injected by main.js.
 * @param {Object<string, Function>} deps.sceneFactories Scene id -> factory.
 * @param {object} deps.registry Resource/dispose registry.
 * @param {object} deps.config Project CONFIG.
 * @param {Function} deps.rng Seeded PRNG (passed to scenes via ctx).
 * @param {{value: number}} deps.uKick Shared kick envelope (T2 writes it).
 */
export function createSceneManager({ sceneFactories, registry, config, rng, uKick, assets, focus, landmark, cameraDirector }) {
  // Scene contract init context (contract rule 3). assets binds the T4 store
  // (D39); snow + renderer bind at the renderer seam (D8/D42; T5b smoke D12).
  const sceneContext = { config, rng, registry, uKick, assets, snow: null, renderer: null, camera: null, focus, landmark };

  const targets = createTargets(registry);
  const transitions = createTransitions(registry);
  const postfx = createPostfx({ registry, targets });

  let rendererApi = null;
  let scene = null;
  let sceneId = '';
  let width = 0;
  let height = 0;
  let bufferWidth = 0, bufferHeight = 0; // scaled drawing-buffer size, set by applySize()
  const warnedSceneIds = new Set();

  // Transition window state (decision D10): the outgoing scene lives in
  // transitionOut while the window is active; windowInfo is mutated in
  // place (zero per-frame allocations).
  let transitionOut = null; // { scene, id } or null
  let transitionType = null;
  let transitionProgress = 0;
  const windowInfo = { type: null, progress: 0, outId: '', inId: '' };
  let dropActive = 0; // uDrop uniform value: 1 on drop bars
  let lastTime = 0; // timeline seconds for the postfx grain/glitch
  let lastLow = 0; // features.low: bloom strength modulation

  const blitScene = new THREE.Scene();
  const blitCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const blitMaterial = registry.register(new THREE.ShaderMaterial({
    uniforms: { uSceneTexture: { value: null } },
    vertexShader: BLIT_VERTEX,
    fragmentShader: BLIT_FRAGMENT,
    depthTest: false,
    depthWrite: false,
  }));
  const blitQuad = new THREE.Mesh(
    registry.register(new THREE.PlaneGeometry(2, 2)),
    blitMaterial,
  );
  blitQuad.frustumCulled = false;
  blitScene.add(blitQuad);

  /** Renders a fullscreen quad with `material` into `target` (no allocs). */
  function renderQuad(renderer, material, target) {
    blitQuad.material = material;
    renderer.setRenderTarget(target);
    renderer.render(blitScene, blitCamera);
    blitQuad.material = blitMaterial;
  }

  /**
   * Forces compilation of both transition materials once (headless
   * glslErrors covers them before any transition runs).
   * @param {THREE.WebGLRenderer} renderer The three renderer.
   */
  function precompileTransitions(renderer) {
    const dummy = registry.register(new THREE.DataTexture(
      new Uint8Array([0, 0, 0, 255]), 1, 1));
    dummy.needsUpdate = true;
    const target = registry.register(new THREE.WebGLRenderTarget(4, 4));
    for (const type of transitions.types) {
      const material = transitions.material(type);
      material.uniforms.tA.value = dummy;
      material.uniforms.tB.value = dummy;
      material.uniforms.progress.value = 0.5;
      renderQuad(renderer, material, target);
    }
    renderer.setRenderTarget(null);
  }

  /**
   * Injects the renderer API (created by the loader's first task).
   * @param {object} api Renderer API {renderer, resize, tickFrame, ...}.
   */
  function setRenderer(api) {
    rendererApi = api;
    sceneContext.renderer = api.renderer; sceneContext.snow = createSnowSystem({ renderer: api.renderer, registry, config, rng }); // T5b renderer seam (smoke D12 ladder at scene init); snow D8/D42
    precompileTransitions(api.renderer);
  }

  /**
   * Switches to a scene by id. Unknown ids report once via console.error
   * and keep the current scene running (never crash).
   * @param {string} nextSceneId Scene id from the timeline.
   */
  function setScene(nextSceneId) {
    const factory = sceneFactories[nextSceneId];
    if (!factory) {
      if (!warnedSceneIds.has(nextSceneId)) {
        warnedSceneIds.add(nextSceneId);
        console.error('sceneManager: unknown scene id "' + nextSceneId + '"');
      }
      return;
    }
    if (scene) scene.dispose();
    scene = factory(sceneContext);
    sceneId = nextSceneId;
    scene.init(sceneContext);
    if (bufferWidth > 0) scene.resize(bufferWidth, bufferHeight);
  }

  /**
   * Transition window containing the frame's bar (2 bars at an act boundary
   * with a transition; D10). Mutates windowInfo in place; null outside.
   */
  function findTransitionWindow(frame) {
    for (let index = 0; index < ACTS.length; index += 1) {
      const act = ACTS[index];
      if (frame.bar < act.startBar) return null;
      if (act.transition === 'none') continue;
      if (frame.bar >= act.startBar + config.transitionWindowBars) continue;
      const windowStart = (act.startBar - 1) * config.barSeconds;
      windowInfo.type = act.transition;
      windowInfo.progress = Math.min(1, Math.max(0,
        (frame.t - windowStart) / (config.transitionWindowBars * config.barSeconds)));
      windowInfo.outId = ACTS[index - 1].scene;
      windowInfo.inId = act.scene;
      return windowInfo;
    }
    return null;
  }

  /**
   * Ensures the outgoing scene instance exists during a window: adopt the
   * live scene when it is the outgoing one, else build it from the factory.
   */
  function ensureTransitionOutgoing(outId) {
    if (transitionOut && transitionOut.id === outId) return;
    dropTransitionOut();
    if (outId === sceneId && scene) {
      transitionOut = { scene, id: outId }; // adopt: no re-init
      scene = null;
      sceneId = '';
      return;
    }
    const factory = sceneFactories[outId];
    if (!factory) return; // the incoming path reports unknown ids once
    const outgoing = factory(sceneContext);
    outgoing.init(sceneContext);
    if (bufferWidth > 0) outgoing.resize(bufferWidth, bufferHeight);
    transitionOut = { scene: outgoing, id: outId };
  }

  function dropTransitionOut() {
    if (transitionOut) {
      transitionOut.scene.dispose();
      transitionOut = null;
    }
  }

  /**
   * Advances scene(s), switches scenes, feeds the resolution scaler.
   * @param {object} frame { t, bar, beat, step, act, sceneId, features, dt }.
   */
  function update(frame) {
    lastTime = frame.t;
    lastLow = frame.features ? frame.features.low : 0;
    dropActive = isDrop(frame.bar) ? 1 : 0;
    const windowData = findTransitionWindow(frame);
    if (windowData) {
      transitionType = windowData.type;
      transitionProgress = windowData.progress;
      ensureTransitionOutgoing(windowData.outId);
    } else {
      transitionType = null;
      dropTransitionOut();
    }
    if (frame.sceneId !== sceneId) setScene(frame.sceneId);
    if (scene) scene.update(frame);
    if (cameraDirector && sceneContext.camera) cameraDirector.apply(frame, sceneContext.camera); // T6: after scenes publish landmarks
    if (transitionOut) transitionOut.scene.update(frame);
    if (rendererApi && rendererApi.tickFrame(frame.dt)) applySize();
  }

  /**
   * One frame: scene (or A/B blend) -> postfx -> output target -> blit.
   * @param {THREE.WebGLRenderer} renderer The three renderer.
   */
  function render(renderer) {
    if (!scene || !targets.scene) return;
    const material = transitionType ? transitions.material(transitionType) : null;
    if (material && transitionOut) {
      transitionOut.scene.render(renderer, targets.transitionA);
      scene.render(renderer, targets.transitionB);
      material.uniforms.tA.value = targets.transitionA.texture;
      material.uniforms.tB.value = targets.transitionB.texture;
      material.uniforms.progress.value = transitionProgress;
      renderQuad(renderer, material, targets.scene);
    } else {
      scene.render(renderer, targets.scene);
    }
    postfx.render(renderer, uKick.value, dropActive, lastTime, lastLow);
    // Screen blit of the output target (replaces the plain scene blit).
    renderer.setRenderTarget(null);
    blitMaterial.uniforms.uSceneTexture.value = targets.output.texture;
    renderer.render(blitScene, blitCamera);
  }

  /**
   * Applies the render scale to renderer, targets, postfx, transitions and
   * scenes (the single size fanout; also runs when the scaler steps).
   */
  function applySize() {
    const scale = rendererApi ? rendererApi.getRenderScale() : 1;
    bufferWidth = Math.max(1, Math.round(width * scale));
    bufferHeight = Math.max(1, Math.round(height * scale));
    if (rendererApi) rendererApi.resize(bufferWidth, bufferHeight);
    targets.resize(bufferWidth, bufferHeight);
    postfx.setSize(bufferWidth, bufferHeight);
    transitions.setSize(bufferWidth, bufferHeight);
    if (scene) scene.resize(bufferWidth, bufferHeight);
    if (transitionOut) transitionOut.scene.resize(bufferWidth, bufferHeight);
    if (sceneContext.snow) sceneContext.snow.resize(bufferWidth, bufferHeight);
  }

  /**
   * Resizes renderer, targets and scene together.
   * @param {number} nextWidth CSS pixels.
   * @param {number} nextHeight CSS pixels.
   */
  function resize(nextWidth, nextHeight) {
    width = nextWidth;
    height = nextHeight;
    applySize();
  }

  /** Current render scale (debug.js fills __DEMO__.renderScale from it). */
  function getRenderScale() {
    return rendererApi ? rendererApi.getRenderScale() : 1;
  }

  /** Disposes the scenes and every registered resource. */
  function dispose() {
    if (scene) scene.dispose();
    dropTransitionOut();
    scene = null;
    if (sceneContext.snow) sceneContext.snow.dispose();
    registry.disposeAll();
  }

  return {
    setRenderer,
    setScene,
    update,
    render,
    resize,
    dispose,
    getRenderScale,
    get sceneId() {
      return sceneId;
    },
    get target() {
      return targets.scene;
    },
    get output() {
      return targets.output;
    },
  };
}