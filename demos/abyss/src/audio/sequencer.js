// Lookahead sequencer: setTimeout pump scheduling on audioContext.currentTime
// (never wall clocks); deterministic 16th grid from core/music.js.

import { CONFIG } from '../core/config.js';
import { generateBarEvents } from '../core/music.js';

const STEPS_PER_BAR = CONFIG.stepsPerBar;
const TOTAL_STEPS = CONFIG.bars * STEPS_PER_BAR;
const STEP_SECONDS = CONFIG.barSeconds / STEPS_PER_BAR;
const WINDOW_SECONDS = CONFIG.audio.scheduleWindowMs / 1000;
const BEATS_PER_BAR = CONFIG.beatsPerBar;

/**
 * Creates the lookahead sequencer.
 * @param {object} deps {voices, onStep, onKick}. voices is the voice kit;
 *   onStep(bar, beat, step16) notifies the director; onKick(audioTime) drives
 *   the sidechain duck and the uKick envelope.
 * @returns {{start: (ctx: AudioContext) => void, stop: () => void,
 *   isRunning: () => boolean}} The sequencer API.
 */
export function createSequencer({ voices, onStep, onKick }) {
  let ctx = null;
  let timerId = 0;
  let running = false;
  let nextStep = 0;
  let nextStepTime = 0;
  let currentBar = 0;
  let barEvents = [];

  // Trigger one event at its scheduled audio time.
  function triggerVoice(event, time) {
    switch (event.voice) {
      case 'kick': voices.kick(time, event.velocity); onKick(time); break;
      case 'impact': voices.impact(time, event.velocity); break;
      case 'sub': voices.sub(time, event.velocity, event.note); break;
      case 'pad': voices.pad(time, event.velocity); break;
      case 'perc': voices.perc(time, event.velocity); break;
      case 'hat': voices.hat(time, event.velocity); break;
      case 'drone': voices.drone(time, event.velocity, event.note); break;
      case 'noise': voices.noise(time, event.velocity); break;
      default: break; // unknown voice: ignore (never crash the grid)
    }
  }

  // Schedule every event of one 16th step, then notify the director.
  function scheduleStep(step, time) {
    const stepInBar = step % STEPS_PER_BAR;
    const bar = Math.floor(step / STEPS_PER_BAR) + 1;
    if (bar !== currentBar) {
      currentBar = bar;
      barEvents = generateBarEvents(bar, CONFIG.seed);
    }
    // Configurable swing delays the off-beat 16th (the "and" of each beat);
    // CONFIG.swing defaults to 0, so the grid is untouched by default.
    const eventTime = time + (stepInBar % 4 === 2 ? CONFIG.swing * STEP_SECONDS : 0);
    for (const event of barEvents) {
      if (event.step === stepInBar) triggerVoice(event, eventTime);
    }
    if (onStep) onStep(bar, Math.floor(stepInBar / BEATS_PER_BAR), stepInBar);
  }

  // The pump: schedule everything inside the window, then wait and repeat.
  function scheduleLoop() {
    if (!running) return;
    const now = ctx.currentTime;
    // A throttled pump (background tabs clamp the 25 ms timer to >= 1 s) runs
    // the 100 ms window dry; scheduling the missed steps at past times would
    // make Web Audio fire them at once. Skip them instead (grid phase kept):
    // silence instead of bursts.
    if (nextStepTime < now) {
      const missed = Math.ceil((now - nextStepTime) / STEP_SECONDS);
      nextStep += missed;
      nextStepTime += missed * STEP_SECONDS;
    }
    while (nextStepTime < now + WINDOW_SECONDS && nextStep < TOTAL_STEPS) {
      scheduleStep(nextStep, nextStepTime);
      nextStep += 1;
      nextStepTime += STEP_SECONDS;
    }
    if (nextStep >= TOTAL_STEPS) {
      running = false; // the 70-bar piece is over; let the tails ring out
      return;
    }
    timerId = setTimeout(scheduleLoop, CONFIG.audio.lookaheadMs);
  }

  /**
   * Restarts the grid from bar 0 at the given context and starts the pump.
   * @param {AudioContext} ctx The running audio context.
   */
  function start(audioCtx) {
    ctx = audioCtx;
    nextStep = 0;
    nextStepTime = ctx.currentTime;
    currentBar = 0;
    barEvents = [];
    running = true;
    scheduleLoop();
  }

  /** Stops the pump (scheduled audio still rings out). */
  function stop() {
    running = false;
    clearTimeout(timerId);
  }

  /** @returns {boolean} True while the pump is scheduling. */
  function isRunning() {
    return running;
  }

  return { start, stop, isRunning };
}