/**
 * The lookahead sequencer: a setTimeout loop (25 ms ticks) walks the
 * 16th-note grid of the piece and, while a step's audio time is inside the
 * 100 ms window, (a) pre-schedules it so the score can place Web Audio
 * nodes at the exact audioContext time, and (b) fires the director
 * callback onStep(bar, beat, step16) once that audio time has arrived.
 * The grid is derived only from the injected clock
 * (audioContext.currentTime) - never from Date.now() or
 * performance.now() - which is what locks the visuals to the bar grid.
 */

/**
 * Time offset, in seconds from the piece start, of one global 16th note.
 * Swing, a fraction of one 16th (0..0.5), delays the odd notes so the
 * even-odd pairs lean together.
 *
 * @param {number} globalStep 0-based index of the 16th note in the piece.
 * @param {number} stepSeconds Seconds per 16th note (60 / bpm / 4).
 * @param {number} swing Swing as a fraction of a 16th note, 0..0.5.
 * @returns {number} Offset in seconds from the piece start.
 */
export function stepTimeSeconds(globalStep, stepSeconds, swing) {
  const offset = globalStep + (globalStep % 2 === 1 ? swing : 0);
  return offset * stepSeconds;
}

/**
 * Create the lookahead sequencer.
 *
 * @param {{
 *   clock: { currentTime: number },
 *   onStep: (bar: number, beat: number, step16: number) => void,
 *   onSchedule: (bar: number, beat: number, step16: number, when: number) => void,
 *   bpm: number,
 *   stepsPerBar: number,
 *   barCount: number,
 *   swing?: number,
 *   lookaheadMs: number,
 *   windowMs: number,
 * }} options clock exposes audioContext.currentTime; onStep is the
 *   director callback (contract signature, fired at the audio time);
 *   onSchedule is the early hook the score uses to pre-place audio at
 *   `when` (seconds on the same clock); bpm, stepsPerBar and barCount
 *   shape the grid; swing defaults to 0 (straight 16ths); lookaheadMs is
 *   the timer interval and windowMs how far ahead scheduling runs.
 * @returns {{
 *   start: () => void,
 *   stop: () => void,
 *   tick: () => void,
 *   setSwing: (swing: number) => void,
 *   startTime: number,
 * }} start() arms the loop (the piece starts one window ahead of now, so
 * the first notes have full lookahead); stop() disarms it; tick() runs
 * one scheduling pass (the timer does this in the browser; tests drive it
 * by hand against a fake clock); setSwing clamps to 0..0.5; startTime is
 * the audio-clock time of step 0, set at start().
 */

// The preallocated sequencer record: every field tick/loop/start/stop
// touches lives here, so the steps are plain functions and the factory
// stays thin.
function createSequencerState({
  clock,
  onStep,
  onSchedule,
  bpm,
  stepsPerBar,
  barCount,
  swing = 0,
  lookaheadMs,
  windowMs,
}) {
  return {
    clock,
    onStep,
    onSchedule,
    stepsPerBar,
    stepSeconds: 60 / bpm / (stepsPerBar / 4),
    totalSteps: barCount * stepsPerBar,
    windowSeconds: windowMs / 1000,
    lookaheadMs,
    startTime: 0,
    nextToSchedule: 0,
    nextToFire: 0,
    timerId: null,
    running: false,
    swing,
  };
}

function barOf(state, globalStep) {
  return Math.floor(globalStep / state.stepsPerBar) + 1;
}

function beatOf(state, globalStep) {
  return Math.floor((globalStep % state.stepsPerBar) / (state.stepsPerBar / 4)) + 1;
}

function step16Of(state, globalStep) {
  return globalStep % state.stepsPerBar;
}

function whenOf(state, globalStep) {
  return state.startTime + stepTimeSeconds(globalStep, state.stepSeconds, state.swing);
}

// The scheduling pass: pre-schedule inside the window, then fire what
// has arrived (the timer does this in the browser; tests drive it by
// hand against a fake clock).
function tick(state) {
  // A stopped (or not yet started) sequencer does nothing: the timer
  // only runs while running, and hand-driven ticks obey the same rule.
  if (!state.running) return;
  const now = state.clock.currentTime;

  // Pre-schedule every step whose audio time still lies inside the
  // window: the score places its nodes at `when`, ahead of playback.
  while (state.nextToSchedule < state.totalSteps) {
    const when = whenOf(state, state.nextToSchedule);
    if (when >= now + state.windowSeconds) break;
    state.onSchedule(barOf(state, state.nextToSchedule), beatOf(state, state.nextToSchedule), step16Of(state, state.nextToSchedule), when);
    state.nextToSchedule += 1;
  }

  // Fire the director for every step whose audio time has arrived.
  while (state.nextToFire < state.totalSteps && whenOf(state, state.nextToFire) <= now) {
    state.onStep(barOf(state, state.nextToFire), beatOf(state, state.nextToFire), step16Of(state, state.nextToFire));
    state.nextToFire += 1;
  }
}

// The timer loop: keep ticking until the whole piece is scheduled AND
// fired, then the loop ends by itself (the audio tail rings out).
function loop(state) {
  if (!state.running) return;
  tick(state);
  if (state.nextToSchedule >= state.totalSteps && state.nextToFire >= state.totalSteps) {
    state.running = false;
  } else {
    state.timerId = setTimeout(() => loop(state), state.lookaheadMs);
  }
}

// The arm step: the piece starts one window ahead of now, so the first
// notes have full lookahead.
function start(state) {
  if (state.running) return;
  state.running = true;
  state.startTime = state.clock.currentTime + state.windowSeconds;
  state.timerId = setTimeout(() => loop(state), state.lookaheadMs);
}

// The disarm step: stop the loop and clear the pending timer.
function stop(state) {
  state.running = false;
  if (state.timerId !== null) {
    clearTimeout(state.timerId);
    state.timerId = null;
  }
}

export function createSequencer(options) {
  const state = createSequencerState(options);

  return {
    get startTime() {
      return state.startTime;
    },

    start: () => start(state),

    stop: () => stop(state),

    tick: () => tick(state),

    setSwing(value) {
      // The setter is what makes swing "configurable": it clamps to the
      // 0..0.5 range the step math assumes.
      state.swing = Math.min(0.5, Math.max(0, value));
    },
  };
}
