// Lookahead sequencer: pure scheduling math (step windows, swing, dropout
// bars, riser gain, uKick envelope) plus the AudioContext wiring. The musical
// material (notes, Euclidean patterns) arrives through the onStep callback, so
// this module stays independent of the core note/rhythm tables and of scenes.
import { TIMING, DROP_BARS } from "../config.js";

// Audio-engine constants (named, never bare numbers; contract rule 5).
const LOOKAHEAD_SECONDS = 0.1; // schedule 100 ms ahead of audioContext.currentTime
const TIMER_INTERVAL_MS = 25; // wake up every 25 ms to fill the window
const KICK_DECAY_SECONDS = 0.25; // uKick exponential decay time constant
const MAX_SWING = 0.5; // swing above a half-step would collapse the grid

/**
 * Swings only the off-beat (odd) 16ths: each is delayed by a fraction of one
 * step. Even steps stay on the straight grid.
 * @param {number} step16 0-based 16th step within the bar (0..15)
 * @param {number} swingAmount fraction of a step in [0, 0.5]; 0 is straight
 * @param {number} secondsPerStep duration of one 16th step (seconds)
 * @returns {number} delay to add to this step (seconds)
 */
export function swingOffsetSeconds(step16, swingAmount, secondsPerStep) {
  if (step16 % 2 === 0) {
    return 0;
  }
  const amount = Math.min(MAX_SWING, Math.max(0, swingAmount));
  return amount * secondsPerStep;
}

/**
 * Absolute audioContext time of a step, including its swing offset.
 * @param {number} stepIndex global 0-based step index (bar * stepsPerBar + step16)
 * @param {{ startTime: number, secondsPerStep: number, stepsPerBar: number, swingAmount: number }} grid
 * @returns {number} scheduled time in seconds (audioContext.currentTime units)
 */
export function stepTimeSeconds(stepIndex, grid) {
  const { startTime, secondsPerStep, stepsPerBar, swingAmount } = grid;
  const base = startTime + stepIndex * secondsPerStep;
  return base + swingOffsetSeconds(stepIndex % stepsPerBar, swingAmount, secondsPerStep);
}

/**
 * The lookahead window: which not-yet-scheduled steps have entered the horizon
 * (currentTime + lookahead). Pure so the scheduling decision is testable.
 * @param {object} options scheduling state and grid
 * @param {number} options.currentTime current audioContext time (seconds)
 * @param {number} options.lookaheadSeconds how far ahead to schedule (seconds)
 * @param {number} options.startTime audioContext time of step 0 (seconds)
 * @param {number} options.secondsPerStep duration of one step (seconds)
 * @param {number} options.stepsPerBar steps per bar
 * @param {number} options.swingAmount swing fraction in [0, 0.5]
 * @param {number} options.nextStepIndex first step not yet scheduled
 * @param {number} options.totalSteps total steps in the timeline
 * @returns {number[]} consecutive step indices to schedule now (may be empty)
 */
export function stepsInWindow(options) {
  const {
    currentTime,
    lookaheadSeconds,
    startTime,
    secondsPerStep,
    stepsPerBar,
    swingAmount,
    nextStepIndex,
    totalSteps,
  } = options;
  const horizon = currentTime + lookaheadSeconds;
  const due = [];
  let index = nextStepIndex;
  while (index < totalSteps && stepTimeSeconds(index, { startTime, secondsPerStep, stepsPerBar, swingAmount }) <= horizon) {
    due.push(index);
    index += 1;
  }
  return due;
}

/**
 * A dropout bar is the one bar immediately before a drop (spec: "dropout de 1
 * compasso antes de cada drop").
 * @param {number} bar 1-based bar number
 * @param {number[]} [dropBars=DROP_BARS] first bar of each act that drops
 * @returns {boolean} true when this bar is a dropout bar
 */
export function isDropoutBar(bar, dropBars = DROP_BARS) {
  return dropBars.some((dropBar) => dropBar === bar + 1);
}

/**
 * Noise-riser gain envelope: a quadratic ease-in from silence to full over the
 * riser (the dropout bar), so the build accelerates into the drop.
 * @param {number} progress 0 at riser start, 1 at the drop (clamped to [0, 1])
 * @returns {number} gain in [0, 1]
 */
export function riserGain(progress) {
  const clamped = Math.min(1, Math.max(0, progress));
  return clamped * clamped;
}

/**
 * The shared uKick envelope: exponential decay from 1 with a time constant of
 * decaySeconds (contract: "~0.25 s"). Read by every shader as uKick.
 * @param {number} elapsedSeconds seconds since the kick (clamped to >= 0)
 * @param {number} [decaySeconds=KICK_DECAY_SECONDS] decay time constant (seconds)
 * @returns {number} envelope value in (0, 1]
 */
export function kickEnvelope(elapsedSeconds, decaySeconds = KICK_DECAY_SECONDS) {
  const elapsed = Math.max(0, elapsedSeconds);
  return Math.exp(-elapsed / decaySeconds);
}

/**
 * Stateful uKick: remembers when the last kick fired and reports the current
 * envelope value. One instance feeds AudioFeatures.kick for all shaders.
 * @param {number} [decaySeconds=KICK_DECAY_SECONDS] decay time constant (seconds)
 * @returns {{ trigger: (timeSeconds: number) => void, valueAt: (timeSeconds: number) => number }}
 */
export function createKickEnvelope(decaySeconds = KICK_DECAY_SECONDS) {
  let lastKickTime = -Infinity;
  return {
    trigger(timeSeconds) {
      lastKickTime = timeSeconds;
    },
    valueAt(timeSeconds) {
      return kickEnvelope(timeSeconds - lastKickTime, decaySeconds);
    },
  };
}

/**
 * Creates the AudioFeatures bridge object {low, mid, high, kick, bar, beat,
 * step}. Created once by the audio engine, updated in place every frame, read
 * by scenes; audio and scenes never import each other.
 * @returns {{ low: number, mid: number, high: number, kick: number, bar: number, beat: number, step: number }}
 */
export function createAudioFeatures() {
  return { low: 0, mid: 0, high: 0, kick: 0, bar: 1, beat: 0, step: 0 };
}

// Per-sequencer state: created once by createSequencer and mutated by the
// module-level helpers below, so no factory body exceeds the size cap.
function createSequencerState(options) {
  const {
    audioContext,
    onStep = () => {},
    swingAmount = 0,
    lookaheadSeconds = LOOKAHEAD_SECONDS,
    bpm = TIMING.bpm,
    beatsPerBar = TIMING.beatsPerBar,
    stepsPerBar = TIMING.stepsPerBar,
    totalBars = TIMING.totalBars,
  } = options;
  const stepsPerBeat = stepsPerBar / beatsPerBar;
  const secondsPerStep = 60 / bpm / stepsPerBeat;
  const totalSteps = totalBars * stepsPerBar;
  const grid = { startTime: 0, secondsPerStep, stepsPerBar, swingAmount };
  return {
    audioContext,
    onStep,
    lookaheadSeconds,
    stepsPerBeat,
    secondsPerStep,
    totalSteps,
    grid,
    nextStepIndex: 0,
    timerId: null,
    running: false,
  };
}

/**
 * Schedules every step that has entered the lookahead window and reschedules
 * the timer while running.
 * @param {object} sequencer per-sequencer state
 */
function sequencerTick(sequencer) {
  const currentTime = sequencer.audioContext.currentTime;
  const due = stepsInWindow({
    currentTime,
    lookaheadSeconds: sequencer.lookaheadSeconds,
    nextStepIndex: sequencer.nextStepIndex,
    totalSteps: sequencer.totalSteps,
    ...sequencer.grid,
  });
  for (const stepIndex of due) {
    const timeSeconds = stepTimeSeconds(stepIndex, sequencer.grid);
    const bar = Math.floor(stepIndex / sequencer.grid.stepsPerBar) + 1;
    const stepInBar = stepIndex % sequencer.grid.stepsPerBar;
    const beat = Math.floor(stepInBar / sequencer.stepsPerBeat);
    sequencer.onStep(bar, beat, stepInBar, timeSeconds);
  }
  sequencer.nextStepIndex += due.length;
  if (sequencer.running) {
    sequencer.timerId = setTimeout(() => sequencerTick(sequencer), TIMER_INTERVAL_MS);
  }
}

/**
 * Starts the lookahead timer from the current audioContext time.
 * @param {object} sequencer per-sequencer state
 */
function sequencerStart(sequencer) {
  if (sequencer.running) {
    return;
  }
  sequencer.running = true;
  sequencer.grid.startTime = sequencer.audioContext.currentTime;
  sequencer.nextStepIndex = 0;
  sequencerTick(sequencer);
}

/**
 * Stops the lookahead timer and clears it.
 * @param {object} sequencer per-sequencer state
 */
function sequencerStop(sequencer) {
  sequencer.running = false;
  if (sequencer.timerId !== null) {
    clearTimeout(sequencer.timerId);
    sequencer.timerId = null;
  }
}

/**
 * Shifts the schedule grid by deltaSeconds (skip: the piece jumps forward
 * and the music must stay locked to it). The step that belongs to the new
 * origin sounds now; every later step keeps its original bar/beat/step
 * identity, so onStep stays on the timeline grid after a skip.
 * @param {object} sequencer per-sequencer state
 * @param {number} deltaSeconds seconds to jump forward (the skip amount)
 */
function sequencerRebase(sequencer, deltaSeconds) {
  if (!sequencer.running) {
    return;
  }
  const currentTime = sequencer.audioContext.currentTime;
  const pieceTimeNow = currentTime - sequencer.grid.startTime;
  const targetStep = Math.round((pieceTimeNow + deltaSeconds) / sequencer.secondsPerStep);
  const clamped = Math.min(Math.max(targetStep, 0), sequencer.totalSteps);
  sequencer.grid.startTime = currentTime - clamped * sequencer.secondsPerStep;
  sequencer.nextStepIndex = clamped;
}

/**
 * Builds the lookahead sequencer wired to an AudioContext. A timer wakes every
 * TIMER_INTERVAL_MS and schedules every step that has entered the 100 ms
 * window, all timed from audioContext.currentTime (never Date.now or
 * performance.now), then notifies onStep(bar, beat, step16, timeSeconds).
 * @param {object} options sequencer options
 * @param {AudioContext} options.audioContext the run's audio context
 * @param {(bar: number, beat: number, step16: number, timeSeconds: number) => void} [options.onStep] director callback
 * @param {number} [options.swingAmount=0] swing fraction in [0, 0.5]
 * @param {number} [options.lookaheadSeconds=LOOKAHEAD_SECONDS] schedule-ahead window (seconds)
 * @param {number} [options.bpm=TIMING.bpm] tempo
 * @param {number} [options.totalBars=TIMING.totalBars] timeline length in bars
 * @returns {{ start: () => void, stop: () => void, isRunning: () => boolean, secondsPerStep: number, totalSteps: number }}
 */
export function createSequencer(options) {
  const sequencer = createSequencerState(options);
  return {
    start: () => sequencerStart(sequencer),
    stop: () => sequencerStop(sequencer),
    /**
     * Shifts the schedule grid by deltaSeconds (skip: the piece jumps forward
     * and the music must stay locked to it). The step that belongs to the new
     * origin sounds now; every later step keeps its original bar/beat/step
     * identity, so onStep stays on the timeline grid after a skip.
     * @param {number} deltaSeconds seconds to jump forward (the skip amount)
     */
    rebase: (deltaSeconds) => sequencerRebase(sequencer, deltaSeconds),
    isRunning: () => sequencer.running,
    secondsPerStep: sequencer.secondsPerStep,
    totalSteps: sequencer.totalSteps,
  };
}