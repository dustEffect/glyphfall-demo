// Scene manager: creates the scenes named by the timeline, updates and renders the one (or two,
// during a transition) the frame shows, and hands the HDR composite to the post chain.
// It only knows the scene contract (C:54), never a concrete scene.
import { createRenderTarget } from '../gfx/resources.js';

/** @returns {string[]} The scene ids of the acts, in play order, each once. */
function sceneIdsOf(acts) {
  return [...new Set(acts.map((act) => act.scene))];
}

/** Creates and initialises every scene in act order, reporting progress across all of them. */
async function initScenes(manager, sceneContext, onProgress) {
  const ids = sceneIdsOf(manager.acts);
  for (let index = 0; index < ids.length; index += 1) {
    const factory = manager.sceneFactories[ids[index]];
    if (!factory) throw new Error(`no scene factory registered for "${ids[index]}"`);
    const scene = factory();
    const report = (fraction) => onProgress((index + fraction) / ids.length, `scene ${ids[index]}`);
    await scene.init({ ...sceneContext, rng: sceneContext.createRng(index), onProgress: report });
    report(1);
    manager.scenes.set(ids[index], scene);
  }
  manager.sceneByAct = manager.acts.map((act) => manager.scenes.get(act.scene));
}

/** Draws the outgoing and incoming scenes into their targets and blends them into the composite. */
function renderTransition(manager, frame) {
  const { renderer, targets, transitions, sceneByAct } = manager;
  const { fromIndex, toIndex, type, progress } = frame.transition;
  sceneByAct[fromIndex].render(renderer, targets.from);
  sceneByAct[toIndex].render(renderer, targets.to);
  transitions.render(type, targets.from.texture, targets.to.texture, progress, frame, targets.composite);
  return targets.composite.texture;
}

/**
 * Creates the manager. Draw counts are summed over every pass of one frame: renderer.info must have
 * autoReset off, and update() resets it once, before the simulations draw (S:36).
 * @param {{ renderer: import('three').WebGLRenderer, registry: object,
 *   sceneFactories: Readonly<Record<string, () => object>>, acts: ReadonlyArray<{ scene: string }>,
 *   transitions: { render: Function, resize: (width: number, height: number) => void },
 *   post: { render: Function, resize: (width: number, height: number) => void },
 *   simulations: Array<{ update: (frame: object) => void }> }} options
 *   simulations are shared GPU simulations (the Gray-Scott) updated before the scenes.
 * @returns {{ init: (sceneContext: object, onProgress: (fraction: number, label: string) => void) => Promise<void>,
 *   update: (frame: object) => void, render: (frame: object) => void,
 *   resize: (width: number, height: number) => void, dispose: () => void }}
 *   init takes the scene ctx of ARCHITECTURE.md (with width and height in drawing-buffer pixels)
 *   plus createRng(streamIndex) for each scene's own prng stream; progress is 0..1.
 */
export function createSceneManager({ renderer, registry, sceneFactories, acts, transitions, post, simulations }) {
  const manager = { renderer, sceneFactories, acts, transitions, scenes: new Map(), sceneByAct: [], targets: null };
  return {
    async init(sceneContext, onProgress) {
      const { width, height } = sceneContext;
      manager.targets = {
        from: createRenderTarget(registry, width, height),
        to: createRenderTarget(registry, width, height),
        composite: createRenderTarget(registry, width, height),
      };
      await initScenes(manager, sceneContext, onProgress);
    },
    update(frame) {
      renderer.info.reset();
      for (const simulation of simulations) simulation.update(frame);
      const { active, fromIndex, toIndex } = frame.transition;
      if (active) manager.sceneByAct[fromIndex].update(frame);
      manager.sceneByAct[toIndex].update(frame);
    },
    render(frame) {
      let source = manager.targets.to.texture;
      if (frame.transition.active) source = renderTransition(manager, frame);
      else manager.sceneByAct[frame.transition.toIndex].render(renderer, manager.targets.to);
      post.render(source, frame);
    },
    resize(width, height) {
      if (!manager.targets) return; // before init the scenes do not exist yet; init reads the size from ctx
      for (const target of Object.values(manager.targets)) target.setSize(width, height);
      for (const scene of manager.scenes.values()) scene.resize(width, height);
      transitions.resize(width, height);
      post.resize(width, height);
    },
    dispose() {
      for (const scene of manager.scenes.values()) scene.dispose();
      for (const target of Object.values(manager.targets ?? {})) registry.release(target);
      manager.scenes.clear();
    },
  };
}
