/**
 * The shared scene contract (contract rule 3) and the frame context that
 * carries AudioFeatures (rule 1): the shapes every scene, the audio layer
 * and the app agree on, plus the factories for the two shared objects.
 * Pure: no DOM, no window, no three, no Web Audio.
 */

/**
 * The one audio-to-visuals object (rule 1): created once in the
 * composition root, updated in place, passed through the frame context.
 * The audio layer writes low/mid/high/kick; the controller writes
 * bar/beat/step.
 *
 * @typedef {Object} AudioFeatures
 * @property {number} low Band energy in [0, 1] (20-150 Hz)
 * @property {number} mid Band energy in [0, 1] (150-2000 Hz)
 * @property {number} high Band energy in [0, 1] (2-12 kHz)
 * @property {number} kick Shared uKick envelope value in [0, 1]
 * @property {number} bar Current bar, 1-based
 * @property {number} beat Current beat in the bar, 1-based
 * @property {number} step Current 16th-note step in the bar, 0-based
 */

/**
 * One entry of the timeline act table (rule 4); owned by core/timeline.js.
 *
 * @typedef {Object} ActData
 * @property {string} id Act id
 * @property {number} startBar First bar of the act, 1-based
 * @property {number} endBar Last bar of the act, 1-based, inclusive
 * @property {string} scene The scene id this act renders
 * @property {string} transition The transition type name into the next act
 * @property {object} cameraPath Per-act camera behavior, timeline-owned
 */

/**
 * The per-frame object the controller reuses for the whole run (no
 * per-frame allocation, rule 2). The controller updates it in place.
 *
 * @typedef {Object} FrameContext
 * @property {AudioFeatures} features The shared AudioFeatures object
 * @property {number} time Seconds since the piece started
 * @property {ActData|null} act The act covering time, or null out of range
 */

/**
 * What init() receives: the injected dependencies (rule 2), created in
 * main.js - never imported singletons.
 *
 * @typedef {Object} SceneInitContext
 * @property {Record<string, number>} config The config constants
 * @property {{ register: (resource: object | function) => void, dispose: () => void }} dispose The shared dispose registry
 */

/**
 * The scene contract (rule 3). SceneManager and the timeline only ever
 * touch these members; a new scene is one file plus a registry line plus a
 * timeline entry.
 *
 * @typedef {Object} Scene
 * @property {string} id The scene id used by the timeline act table
 * @property {function(SceneInitContext): void} init One-time setup
 * @property {function(FrameContext): void} update Advance one frame
 * @property {function(object, object): void} render Draw into the target
 * @property {function(number, number): void} resize Handle a size change
 * @property {function(): void} dispose Release scene-level references
 */

/**
 * The required scene members, in contract order. Consumers may check
 * conformance against this list instead of re-spelling the names.
 * @type {readonly string[]}
 */
export const SCENE_CONTRACT = Object.freeze([
  'id',
  'init',
  'update',
  'render',
  'resize',
  'dispose',
]);

/**
 * Create the one shared AudioFeatures object. Call this exactly once, in
 * the composition root; every consumer receives the same reference.
 *
 * @returns {AudioFeatures} All fields zeroed.
 */
export function createAudioFeatures() {
  return { low: 0, mid: 0, high: 0, kick: 0, bar: 0, beat: 0, step: 0 };
}

/**
 * Create the frame context the controller reuses every frame. Call this
 * once; the controller updates its fields in place and never allocates a
 * new one per frame.
 *
 * @param {AudioFeatures} features The shared AudioFeatures object
 * @returns {FrameContext} time zeroed, act unset.
 */
export function createFrameContext(features) {
  return { features, time: 0, act: null };
}
