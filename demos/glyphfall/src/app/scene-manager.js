// Runs the four acts from the timeline data: knows only the scene contract
// {id, init, update, render, resize, dispose} and the timeline. Owns the
// transition windows (both scenes render, the rig mixes) and the error
// boundary: a broken scene is recorded and skipped, never a white screen.
import { TIMELINE, timeToBar, timeToBeat, timeToStep16, actAtBar } from "../core/timeline.js";
import { TIMING, ACTS, DROP_BARS } from "../config.js";

const TRANSITION_SECONDS = 1; // hero transitions span 1 s around the act boundary
const TRANSITION_HALF = TRANSITION_SECONDS / 2;

// Per-manager state: created once by createSceneManager and mutated by the
// module-level helpers below, so no factory body exceeds the size cap.
function createManagerState({ registry, rig, onError }) {
  return {
    registry,
    rig,
    onError,
    brokenScenes: new Set(),
    // Both views are mutated in place: the loop and debug read them every frame
    // without allocating (contract: zero allocation in the loop).
    stateView: { act: "", actName: "", actNumber: 0, scene: "" },
    transitionView: { entry: null, next: null, progress: 0 },
    currentEntry: TIMELINE[0],
    incomingEntry: null,
    transitionProgress: 0,
    wasTransitioning: false,
  };
}

function sceneOf(mgr, entry) {
  return entry === null ? null : mgr.registry.getScene(entry.scene);
}

function isBroken(mgr, scene) {
  return scene === null || mgr.brokenScenes.has(scene.id);
}

function runUpdate(mgr, scene, frame) {
  if (isBroken(mgr, scene)) {
    return;
  }
  try {
    scene.update(frame);
  } catch (error) {
    mgr.brokenScenes.add(scene.id);
    mgr.onError(error);
  }
}

async function initManager(mgr, ctx) {
  for (const scene of mgr.registry.listScenes()) {
    try {
      await scene.init(ctx);
    } catch (error) {
      mgr.brokenScenes.add(scene.id);
      mgr.onError(error);
    }
  }
}

// The transition window around an act boundary: null outside a window.
// Both acts of a window update and render; the rig mixes their targets.
function transitionAt(mgr, time) {
  const entry = actAtBar(timeToBar(time));
  const next = TIMELINE[TIMELINE.indexOf(entry) + 1];
  if (next === undefined || entry.transition === null) {
    return null;
  }
  const boundarySeconds = entry.endBar * TIMING.secondsPerBar;
  const progress = (time - (boundarySeconds - TRANSITION_HALF)) / TRANSITION_SECONDS;
  if (progress < 0 || progress > 1) {
    return null;
  }
  mgr.transitionView.entry = entry;
  mgr.transitionView.next = next;
  mgr.transitionView.progress = progress;
  return mgr.transitionView;
}

function updateManager(mgr, frame) {
  // The beat grid is derived from the piece clock in place: one code path
  // for audio and silent mode (contract: AudioFeatures updated in place).
  frame.audio.bar = timeToBar(frame.time);
  frame.audio.beat = timeToBeat(frame.time) - 1; // 0-based, matching onStep
  frame.audio.step = timeToStep16(frame.time);
  mgr.currentEntry = actAtBar(frame.audio.bar);
  const transition = transitionAt(mgr, frame.time);
  mgr.incomingEntry = transition === null ? null : transition.next;
  mgr.transitionProgress = transition === null ? 0 : transition.progress;
  const transitioning = transition !== null;
  // Rising edge of an ink-spread window: re-seed the reaction field.
  if (transitioning && !mgr.wasTransitioning && transition.entry.transition === "ink-spread") {
    mgr.rig.seedInk();
  }
  mgr.wasTransitioning = transitioning;
  runUpdate(mgr, sceneOf(mgr, mgr.currentEntry), frame);
  if (transitioning) {
    runUpdate(mgr, sceneOf(mgr, transition.next), frame);
  }
  const scene = sceneOf(mgr, mgr.currentEntry);
  mgr.stateView.act = mgr.currentEntry.id;
  mgr.stateView.actNumber = TIMELINE.indexOf(mgr.currentEntry) + 1;
  mgr.stateView.actName = ACTS[mgr.stateView.actNumber - 1].name;
  mgr.stateView.scene = scene === null ? "" : scene.id;
}

function renderAct(mgr, renderer, target) {
  if (mgr.incomingEntry !== null) {
    const from = sceneOf(mgr, mgr.currentEntry);
    const to = sceneOf(mgr, mgr.incomingEntry);
    const fromOk = !isBroken(mgr, from);
    const toOk = !isBroken(mgr, to);
    if (fromOk && toOk) {
      from.render(renderer, mgr.rig.targetA);
      to.render(renderer, mgr.rig.targetB);
      mgr.rig.mix(renderer, mgr.currentEntry.transition, mgr.transitionProgress, mgr.rig.targetA.texture, mgr.rig.targetB.texture, target);
      return;
    }
    // Degrade: render whichever scene still works (never a white screen).
    if (fromOk) {
      from.render(renderer, target);
    } else if (toOk) {
      to.render(renderer, target);
    }
    return;
  }
  const scene = sceneOf(mgr, mgr.currentEntry);
  if (!isBroken(mgr, scene)) {
    scene.render(renderer, target);
  }
}

function renderIntoManager(mgr, renderer, target) {
  try {
    renderAct(mgr, renderer, target);
  } catch (error) {
    // A render throw (e.g. a GLSL link failure) marks the current act; the
    // next frame degrades instead of freezing on a stale or white canvas.
    mgr.brokenScenes.add(mgr.currentEntry.scene);
    mgr.onError(error);
  }
}

function resizeManager(mgr, width, height) {
  for (const scene of mgr.registry.listScenes()) {
    try {
      scene.resize(width, height);
    } catch (error) {
      mgr.onError(error); // a resize failure is recorded but does not break the scene
    }
  }
  mgr.rig.resize(width, height);
}

function onDropManager(time) {
  return DROP_BARS.includes(timeToBar(time));
}

function actStartSecondsManager(actId) {
  const entry = TIMELINE.find((item) => item.id === `act${actId}`);
  return entry === undefined ? 0 : (entry.startBar - 1) * TIMING.secondsPerBar;
}

function nextActStartSecondsManager(time) {
  const entry = actAtBar(timeToBar(time));
  const next = TIMELINE[TIMELINE.indexOf(entry) + 1];
  return next === undefined ? TIMING.totalSeconds : (next.startBar - 1) * TIMING.secondsPerBar;
}

function disposeManager(mgr) {
  for (const scene of mgr.registry.listScenes()) {
    try {
      scene.dispose();
    } catch (error) {
      mgr.onError(error);
    }
  }
}

/**
 * Creates the scene manager over the injected registry and transition rig.
 * @param {object} options manager options
 * @param {object} options.registry the run's scene registry
 * @param {object} options.rig the transition rig (seedInk, mix, targetA/B, resize)
 * @param {(error: Error) => void} options.onError error boundary sink (__DEMO__)
 * @returns {{
 *   init: (ctx: object) => Promise<void>,
 *   update: (frame: object) => void,
 *   renderInto: (renderer: object, target: object) => void,
 *   resize: (width: number, height: number) => void,
 *   onDrop: (time: number) => boolean,
 *   actStartSeconds: (actId: number) => number,
 *   nextActStartSeconds: (time: number) => number,
 *   dispose: () => void,
 *   state: () => object
 * }} the manager
 */
export function createSceneManager({ registry, rig, onError }) {
  const mgr = createManagerState({ registry, rig, onError });
  return {
    init: (ctx) => initManager(mgr, ctx),
    update: (frame) => updateManager(mgr, frame),
    renderInto: (renderer, target) => renderIntoManager(mgr, renderer, target),
    resize: (width, height) => resizeManager(mgr, width, height),
    onDrop: onDropManager,
    actStartSeconds: actStartSecondsManager,
    nextActStartSeconds: nextActStartSecondsManager,
    dispose: () => disposeManager(mgr),
    /** @returns {object} the state view {act, actName, actNumber, scene}, mutated in place */
    state: () => mgr.stateView,
  };
}