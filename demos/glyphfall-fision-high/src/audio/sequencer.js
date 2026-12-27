// Lookahead step scheduler: a 25 ms timer schedules every 16th that falls inside the next 100 ms
// of the audio clock (C:9), so notes land sample-accurately even when the main thread stutters.

import { config } from '../core/config.js';
import { barToSeconds } from '../core/timeline.js';

const { beatsPerBar, stepsPerBeat, totalBars, swing } = config.music;
const { timerIntervalMs, lookaheadSeconds } = config.scheduler;
const stepsPerBar = beatsPerBar * stepsPerBeat;
const totalSteps = totalBars * stepsPerBar;

/**
 * Timing of the track: one 16th at the config BPM and the config swing.
 * @type {Readonly<{ secondsPerStep: number, swing: number }>}
 */
export const trackTiming = Object.freeze({
  secondsPerStep: (barToSeconds(2) - barToSeconds(1)) / stepsPerBar,
  swing,
});

/**
 * Audio time of a step. Even steps sit on the grid; odd steps are pushed late by `swing` of a
 * step, the classic 16th shuffle.
 * @param {number} stepIndex Step since the start of the track (0-based, integer).
 * @param {number} startSeconds Audio time of step 0, in seconds.
 * @param {{ secondsPerStep: number, swing: number }} timing Step length in seconds and swing as a
 *   share of a step (0 = straight).
 * @returns {number} Audio time in seconds.
 */
export function stepTimeSeconds(stepIndex, startSeconds, timing) {
  const swingDelay = stepIndex % 2 === 1 ? timing.swing * timing.secondsPerStep : 0;
  return startSeconds + stepIndex * timing.secondsPerStep + swingDelay;
}

/**
 * Calls onStep for every step from `run.nextStepIndex` whose time falls before the end of the
 * lookahead window, skipping those already in the past, and advances `run.nextStepIndex`.
 */
function scheduleWindow(run, now, onStep) {
  const windowEnd = now + lookaheadSeconds;
  while (run.nextStepIndex < totalSteps) {
    const stepIndex = run.nextStepIndex;
    const timeSeconds = stepTimeSeconds(stepIndex, run.startSeconds, trackTiming);
    if (timeSeconds >= windowEnd) return;
    if (timeSeconds >= now) {
      const step16 = stepIndex % stepsPerBar;
      onStep(1 + Math.floor(stepIndex / stepsPerBar), Math.floor(step16 / stepsPerBeat), step16, timeSeconds);
    }
    run.nextStepIndex = stepIndex + 1;
  }
}

/**
 * Creates the scheduler. Clock and timer are injected so tests run on a fake clock; in the browser
 * `clock` is `() => audioContext.currentTime` and the timers are setTimeout/clearTimeout.
 * Steps whose time has already passed when the timer wakes (a throttled tab) are skipped, not
 * played late in a burst. The sequencer stops by itself after the last step of the track.
 * @param {{ clock: () => number, setTimer: (callback: () => void, delayMs: number) => any,
 *   clearTimer: (handle: any) => void,
 *   onStep: (bar: number, beat: number, step16: number, timeSeconds: number) => void }} options
 *   clock in seconds; onStep gets bar 1-based, beat 0..3, step16 0..15 and the audio time in
 *   seconds at which the step must sound.
 * @returns {{ start: (startSeconds: number) => void, stop: () => void, readonly isRunning: boolean }}
 *   start takes the audio time of bar 1 step 0, in seconds.
 */
export function createSequencer({ clock, setTimer, clearTimer, onStep }) {
  const run = { running: false, timerHandle: null, nextStepIndex: 0, startSeconds: 0 };

  // Declared once: the timer callback is the same closure for the whole run, never per tick.
  function tick() {
    run.timerHandle = null;
    if (!run.running) return;
    scheduleWindow(run, clock(), onStep);
    run.running = run.nextStepIndex < totalSteps;
    if (run.running) run.timerHandle = setTimer(tick, timerIntervalMs);
  }

  function stop() {
    run.running = false;
    if (run.timerHandle !== null) clearTimer(run.timerHandle);
    run.timerHandle = null;
  }

  return {
    start(startSeconds) {
      stop();
      run.startSeconds = startSeconds;
      run.nextStepIndex = 0;
      run.running = true;
      tick();
    },
    stop,
    get isRunning() {
      return run.running;
    },
  };
}
