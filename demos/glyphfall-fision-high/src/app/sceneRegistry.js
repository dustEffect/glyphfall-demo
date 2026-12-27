// Scene registry: one line per scene factory, keyed by the scene id that timeline.acts names.
// Adding a scene is one file in src/scenes, one line here and one act in the timeline (C:54).
import { createAttractorsScene } from '../scenes/attractors.js';
import { createLettersScene } from '../scenes/letters.js';
import { createMandelbulbScene } from '../scenes/mandelbulb.js';
import { createSkinScene } from '../scenes/skin.js';

/**
 * Scene factories by id; each returns an object with the scene contract of ARCHITECTURE.md.
 * @type {Readonly<Record<string, () => { id: string, init(ctx: object): void | Promise<void>,
 *   update(frame: object): void, render(renderer: object, target: object): void,
 *   resize(width: number, height: number): void, dispose(): void }>>}
 */
export const sceneFactories = Object.freeze({
  letters: createLettersScene,
  mandelbulb: createMandelbulbScene,
  attractors: createAttractorsScene,
  skin: createSkinScene,
});
