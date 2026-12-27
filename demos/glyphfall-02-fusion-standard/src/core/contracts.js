/**
 * Browser-independent contracts shared across the demo layers.
 * Runtime checks stay structural so scenes do not inherit from a base class.
 */

/** @typedef {{ low: number, mid: number, high: number, kick: number, bar: number, beat: number, step: number }} AudioFeatures */
/** @typedef {{ audioFeatures: AudioFeatures, resources: { track(resource: Disposable): Disposable }, [key: string]: unknown }} SceneContext */
/** @typedef {{ dispose(): void }} Disposable */
/**
 * @typedef {object} Scene
 * @property {string} id Stable scene identifier.
 * @property {(ctx: SceneContext) => unknown} init Receives injected dependencies.
 * @property {(frame: object) => unknown} update Receives the current frame.
 * @property {(renderer: unknown, target: unknown) => unknown} render Draws to a supplied target.
 * @property {(width: number, height: number) => unknown} resize Receives viewport pixels.
 * @property {() => unknown} dispose Releases scene-level state.
 */

const SCENE_METHODS = Object.freeze([
  'init',
  'update',
  'render',
  'resize',
  'dispose',
]);

/**
 * Check that a value provides the shared scene interface.
 * @param {unknown} scene Candidate scene.
 * @returns {scene is Scene} Whether all required members are present.
 */
export function isScene(scene) {
  return Boolean(
    scene
      && typeof scene === 'object'
      && typeof scene.id === 'string'
      && SCENE_METHODS.every((method) => typeof scene[method] === 'function'),
  );
}
