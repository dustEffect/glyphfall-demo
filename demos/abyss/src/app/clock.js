// Visual clock: monotonic fallback locked to the bar grid, with a
// setAudioClock seam to switch the source to audioContext.currentTime.

import { CONFIG } from '../core/config.js';
import { actAtBar, barAtTime, barOfAct, secondsPerBar } from '../core/timeline.js';

/**
 * Creates the visual clock. The returned object carries live fields
 * (t, bar, beat, step, act, sceneId) updated in place by tick(), plus the
 * seek/audio seams; nothing allocates per tick.
 * @param {object} deps {features: AudioFeatures, uKick: {value: number}}.
 * @returns {object} The clock.
 */
export function createClock({ features, uKick }) {
  const startMs = performance.now();
  let seekOffsetSeconds = 0;
  let audioClockSeconds = null; // T2 seam: () => audioContext.currentTime

  const initialAct = actAtBar(1);
  const clock = {
    t: 0,
    bar: 1,
    beat: 0,
    step: 0,
    act: initialAct,
    sceneId: initialAct.scene,
  };

  // The active time source (audio clock when installed, decision D6). seek()
  // and tick() both measure against it, so a seek applies on either path.
  function activeSeconds(nowMs) {
    return audioClockSeconds ? audioClockSeconds() : (nowMs - startMs) / 1000;
  }

  /**
   * Jumps the timeline to an absolute second (?t=NN; visual only, no audio).
   * @param {number} seconds Seconds from the timeline start.
   */
  function seek(seconds) {
    seekOffsetSeconds = seconds - activeSeconds(performance.now());
  }

  /**
   * Jumps to the start bar of an act (?act=N; visual only).
   * @param {string} actId Act id (descida/recife/medusas/fenda).
   */
  function seekToAct(actId) {
    seek((barOfAct(actId) - 1) * secondsPerBar());
  }

  /**
   * Switches the time source (decision D6). T2 passes
   * () => audioContext.currentTime (+ offset) once audio starts; null
   * restores the monotonic fallback.
   * @param {null | (() => number)} fn Audio clock function, or null.
   */
  function setAudioClock(fn) {
    audioClockSeconds = fn;
    // Switching the source invalidates the old source's seek offset: the
    // audio clock carries its own bar-0 baseline (engine startTime, D7/D26),
    // so a pre-Start seek must not leak into the audio path (D7 restart).
    seekOffsetSeconds = 0;
  }

  /**
   * Advances the clock to nowMs and writes the bar grid into features.
   * @param {number} nowMs performance.now() timestamp of the current frame.
   */
  function tick(nowMs) {
    const rawT = activeSeconds(nowMs) + seekOffsetSeconds;
    const t = Math.max(0, rawT);
    const bar = barAtTime(t);
    const withinBar = t - (bar - 1) * secondsPerBar();
    const act = actAtBar(bar);
    clock.t = t;
    clock.bar = bar;
    clock.beat = Math.min(CONFIG.beatsPerBar - 1, Math.max(0,
      Math.floor((withinBar / secondsPerBar()) * CONFIG.beatsPerBar)));
    clock.step = Math.min(CONFIG.stepsPerBar - 1, Math.max(0,
      Math.floor((withinBar / secondsPerBar()) * CONFIG.stepsPerBar)));
    clock.act = act;
    clock.sceneId = act.scene;
    // In-place writes: the single AudioFeatures bridge object (contract 1).
    features.bar = bar;
    features.beat = clock.beat;
    features.step = clock.step;
    features.kick = uKick.value;
  }

  clock.tick = tick;
  clock.seek = seek;
  clock.seekToAct = seekToAct;
  clock.setAudioClock = setAudioClock;
  return clock;
}