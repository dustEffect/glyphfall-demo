/**
 * Coordinates timeline entry, audio, scene lifecycles, and cross-act blends.
 * The controller has no DOM dependency so timeline and cleanup behavior stay testable.
 */

import { createSceneLifecycle } from '../core/lifecycle.js';
import { BAR_SECONDS, DURATION_SECONDS, TIMELINE, getTimelinePosition } from '../core/timeline.js';
import { createAudioStepPlan, createSeededRandom, getStepTime } from '../audio/sequencer.js';
const TRANSITION_SECONDS = 2, DEFAULT_SEED = 0x474C5950;

function makeKickTimes(seed, swing) {
  const random = createSeededRandom(seed);
  const times = [];
  for (let bar = 0; bar < 60; bar += 1) {
    for (let step = 0; step < 16; step += 1) {
      const index = bar * 16 + step;
      if (createAudioStepPlan(bar, step, random).kick) {
        times.push(getStepTime(index, 0, 120, swing));
      }
    }
  }
  return Object.freeze(times);
}

/**
 * Resolve URL entry without starting audio. A valid `act` selects the scene when both are supplied.
 * @param {string} search URL query string. @returns {{seconds:number,act:number,visualOnly:boolean,debug:boolean}} Initial entry state.
 */
export function resolveEntry(search = '') {
  const query = new URLSearchParams(search);
  const debug = query.get('debug') === '1';
  const actId = Number(query.get('act'));
  const act = TIMELINE.find((entry) => entry.id === actId);
  if (query.has('act') && act) {
    const seconds = (act.startBar - 1) * BAR_SECONDS;
    return { seconds, act: act.id, visualOnly: true, debug };
  }
  const time = Number(query.get('t'));
  if (query.has('t') && Number.isFinite(time)) {
    const position = getTimelinePosition(time);
    return { seconds: position.seconds, act: position.act, visualOnly: true, debug };
  }
  return { seconds: 0, act: 1, visualOnly: false, debug };
}

function updateFrame(frame, time, delta, act, bands, audioFeatures, kickTimes) {
  const start = (act.startBar - 1) * BAR_SECONDS;
  const duration = (act.endBar - act.startBar + 1) * BAR_SECONDS;
  frame.time = frame.t = time;
  frame.delta = delta;
  frame.bands = bands;
  frame.audioFeatures = audioFeatures;
  frame.progress = Math.max(0, Math.min(1, (time - start) / duration));
  frame.transition = Math.max(0, Math.min(1, (time - start) / TRANSITION_SECONDS));
  frame.kickTimes = kickTimes;
}

function findTransition(time, result) {
  for (let index = 1; index < TIMELINE.length; index += 1) {
    const incoming = TIMELINE[index];
    const boundary = (incoming.startBar - 1) * BAR_SECONDS;
    const start = boundary - TRANSITION_SECONDS;
    const end = boundary + TRANSITION_SECONDS;
    if (time >= start && time < end) {
      result.outgoing = TIMELINE[index - 1];
      result.incoming = incoming;
      result.mix = Math.max(0, Math.min(1, (time - start) / (end - start)));
      return result;
    }
  }
  return null;
}

/**
 * Create the app's deterministic clock and lazy scene lifecycle manager.
 * @param {object} options Scene instances and injected audio/context dependencies. @returns {object} Controller controls.
 */
export function createAppController({
  scenes,
  dependencies = {},
  audio = null,
  initialSeconds = 0,
  visualOnly = false,
  seed = DEFAULT_SEED,
  swing = 0,
  onState = () => {},
} = {}) {
  if (!scenes || typeof scenes !== 'object') throw new TypeError('Scene instances are required.');
  const audioFeatures = dependencies.audioFeatures ?? audio?.features
    ?? { low: 0, mid: 0, high: 0, kick: 0, bar: 0, beat: 0, step: 0 };
  const injected = { ...dependencies, audioFeatures, seed };
  const kickTimes = makeKickTimes(seed, swing);
  const lifecycles = new Map();
  let seconds = getTimelinePosition(initialSeconds).seconds;
  let visual = visualOnly;
  let audioStarted = false;
  let disposed = false;
  let starting = null;
  let width = 1;
  let height = 1;
  let hasFrame = false;
  const layerOne = { scene: null, frame: {} };
  const layerTwo = { scene: null, frame: {} };
  const layers = [layerOne];
  const transitionBuffer = {};
  const activeFrame = { mix: 1, layers, time: seconds, position: {}, bands: audioFeatures, kickTimes };
  let firstKept, secondKept;

  function getLifecycle(act) {
    let lifecycle = lifecycles.get(act.scene);
    if (lifecycle) return lifecycle;
    const scene = scenes[act.scene];
    if (!scene) throw new Error(`Missing scene for timeline entry "${act.scene}".`);
    lifecycle = createSceneLifecycle(scene, injected);
    try { lifecycle.init(); lifecycle.resize(width, height); } catch (error) { try { lifecycle.dispose(); } catch {} throw error; }
    lifecycles.set(act.scene, lifecycle);
    return lifecycle;
  }

  function pruneScenes(first, second) {
    if (first === firstKept && second === secondKept) return;
    for (const [name, lifecycle] of lifecycles) {
      if (name !== first && name !== second) {
        lifecycle.dispose();
        lifecycles.delete(name);
      }
    }
    firstKept = first;
    secondKept = second;
  }

  function buildLayers(time, delta, position, bands, allowTransitions) {
    const transition = allowTransitions ? findTransition(time, transitionBuffer) : null;
    if (transition) {
      const outgoingScene = getLifecycle(transition.outgoing);
      const incomingScene = getLifecycle(transition.incoming);
      pruneScenes(transition.outgoing.scene, transition.incoming.scene);
      layerOne.scene = outgoingScene;
      layerTwo.scene = incomingScene;
      updateFrame(layerOne.frame, time, delta, transition.outgoing, bands, audioFeatures, kickTimes);
      updateFrame(layerTwo.frame, time, delta, transition.incoming, bands, audioFeatures, kickTimes);
      layers[1] = layerTwo;
      activeFrame.mix = transition.mix;
      return;
    }
    const act = TIMELINE[position.act - 1];
    const scene = getLifecycle(act);
    pruneScenes(act.scene);
    layerOne.scene = scene;
    updateFrame(layerOne.frame, time, delta, act, bands, audioFeatures, kickTimes);
    layers.length = 1;
    activeFrame.mix = 1;
  }

  return {
    get position() {
      return getTimelinePosition(seconds);
    },
    get visualOnly() {
      return visual;
    },
    async start() {
      if (disposed) throw new Error('App controller has been disposed.');
      if (audioStarted) return;
      if (starting) return starting;
      starting = (async () => {
        if (audio?.start) await audio.start();
        audioStarted = true;
        visual = false;
      })();
      try {
        await starting;
      } finally {
        starting = null;
      }
    },
    seek(time, options = {}) {
      if (disposed) return;
      seconds = getTimelinePosition(time).seconds;
      visual = options.visualOnly !== false;
      if (visual && audioStarted) {
        audioStarted = false;
        audio?.stop?.().catch?.(() => {});
      }
    },
    skipAct(direction) {
      const current = this.position.act - 1;
      const next = (current + Math.sign(direction) + TIMELINE.length) % TIMELINE.length;
      audioStarted = false;
      audio?.stop?.().catch?.(() => {});
      this.seek((TIMELINE[next].startBar - 1) * BAR_SECONDS);
    },
    update(delta = 0) {
      if (disposed) return hasFrame ? activeFrame : undefined;
      const elapsed = Number.isFinite(delta) ? Math.max(0, delta) : 0;
      let bands = audioFeatures;
      if (audioStarted && audio) {
        bands = audio.update?.(elapsed) ?? audio.features ?? audioFeatures;
        seconds = audio.getPosition?.().time ?? seconds;
      } else if (visual) {
        seconds = Math.min(DURATION_SECONDS, seconds + elapsed);
      }
      const position = getTimelinePosition(seconds, activeFrame.position);
      buildLayers(seconds, elapsed, position, bands, audioStarted || visual);
      for (let index = 0; index < layers.length; index += 1) layers[index].scene.update(layers[index].frame);
      activeFrame.time = seconds;
      activeFrame.bands = bands;
      hasFrame = true;
      onState(activeFrame);
      return activeFrame;
    },
    render(renderer, target = null) {
      if (!hasFrame) return;
      for (let index = 0; index < layers.length; index += 1) layers[index].scene.render(renderer, target);
    },
    resize(nextWidth, nextHeight) {
      width = Math.max(1, nextWidth);
      height = Math.max(1, nextHeight);
      for (const lifecycle of lifecycles.values()) lifecycle.resize(width, height);
    },
    async dispose() {
      if (disposed) return;
      disposed = true;
      const errors = [];
      for (const lifecycle of lifecycles.values()) {
        try { lifecycle.dispose(); } catch (error) { errors.push(error); }
      }
      lifecycles.clear();
      try {
        if (audio?.dispose) await audio.dispose();
        else if (audio?.stop) await audio.stop();
      } catch (error) {
        errors.push(error);
      }
      if (errors.length) throw new AggregateError(errors, 'App shutdown had cleanup failures.');
    },
  };
}
