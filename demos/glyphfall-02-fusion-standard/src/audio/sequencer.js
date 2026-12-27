// Pure rhythm helpers and the audio-clock lookahead scheduler.

const STEPS_PER_BAR = 16;
const BEATS_PER_BAR = 4;
const DROP_BARS = Object.freeze([12, 28, 44]);
const BREAK_BARS = Object.freeze([11, 27, 43]);
const HARMONIC_MINOR_MIDI = Object.freeze([69, 71, 72, 74, 76, 77, 80]);
const HATS = Object.freeze(euclideanPattern(7, 16));
const PERCUSSION = Object.freeze(euclideanPattern(5, 16, 1));

/**
 * Return a rotated Bjorklund pattern.
 * @param {number} pulses Number of hits.
 * @param {number} steps Number of steps.
 * @param {number} rotation Left rotation in steps.
 * @returns {number[]} One binary value per step.
 */
export function euclideanPattern(pulses, steps, rotation = 0) {
  if (!Number.isInteger(steps) || steps < 1
      || !Number.isInteger(pulses) || pulses < 0 || pulses > steps) {
    throw new RangeError("pulses and steps must satisfy 0 <= pulses <= steps");
  }
  if (pulses === 0) return Array(steps).fill(0);
  if (pulses === steps) return Array(steps).fill(1);

  const counts = [];
  const remainders = [pulses];
  let divisor = steps - pulses;
  let level = 0;
  while (true) {
    counts[level] = Math.floor(divisor / remainders[level]);
    remainders[level + 1] = divisor % remainders[level];
    divisor = remainders[level];
    level += 1;
    if (remainders[level] <= 1) break;
  }
  counts[level] = divisor;

  const pattern = [];
  const build = (depth) => {
    if (depth === -1) pattern.push(0);
    else if (depth === -2) pattern.push(1);
    else {
      for (let index = 0; index < counts[depth]; index += 1) build(depth - 1);
      if (remainders[depth] !== 0) build(depth - 2);
    }
  };
  build(level);

  const firstHit = pattern.indexOf(1);
  const offset = ((firstHit + rotation) % steps + steps) % steps;
  return pattern.slice(offset).concat(pattern.slice(0, offset));
}

/** @param {number} seed Integer seed. @returns {Function} Deterministic values in 0..1. */
export function createSeededRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state += 0x6D2B79F5;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

/** @param {number} note MIDI note number. @returns {number} Frequency in Hz. */
export function midiFrequency(note) {
  return 440 * 2 ** ((note - 69) / 12);
}

/**
 * Plan musical layers at one zero-based bar and 16th-note position.
 * @param {number} bar Zero-based bar number.
 * @param {number} step16 Zero-based 16th-note position in the bar.
 * @param {Function} random Seeded source returning values in 0..1.
 * @returns {object} Deterministic layer decisions and optional MIDI notes.
 */
export function createAudioStepPlan(bar, step16, random) {
  const inBreak = BREAK_BARS.includes(bar);
  let arpNote = null;
  let fmNote = null;
  if (!inBreak && step16 % 2 === 0 && random() < 0.72) {
    arpNote = HARMONIC_MINOR_MIDI[Math.floor(random() * HARMONIC_MINOR_MIDI.length)];
  }
  if (!inBreak && random() < 0.16) {
    fmNote = HARMONIC_MINOR_MIDI[2 + Math.floor(random() * 5)];
  }
  return {
    break: inBreak,
    pad: step16 === 0,
    riser: inBreak && step16 === 0,
    drop: DROP_BARS.includes(bar) && step16 === 0,
    kick: !inBreak && step16 % 4 === 0,
    sub: !inBreak && step16 % 8 === 0,
    hat: !inBreak && HATS[step16] === 1,
    percussion: !inBreak && PERCUSSION[step16] === 1,
    arpNote,
    fmNote,
  };
}

/** @param {object} options Seeded planner and instrument callbacks. @returns {Function} Step dispatcher. */
export function createAudioStepDispatcher({ random, layers }) {
  return (bar, beat, step16, time) => {
    const plan = createAudioStepPlan(bar, step16, random);
    if (plan.pad) layers.pad(bar, time);
    if (plan.riser) layers.riser(time);
    if (plan.kick) layers.kick(time);
    if (plan.sub) layers.sub(time);
    if (plan.hat) layers.hat(time);
    if (plan.percussion) layers.percussion(time);
    if (plan.arpNote !== null) layers.arp(time, plan.arpNote);
    if (plan.fmNote !== null) layers.fm(time, plan.fmNote);
    if (plan.drop) layers.drop(time);
  };
}

/**
 * Return a step's absolute audio time in seconds.
 * @param {number} index Zero-based 16th-note index.
 * @param {number} startTime AudioContext start time in seconds.
 * @param {number} bpm Tempo in beats per minute.
 * @param {number} swing Delay fraction for alternating 16th notes, 0..1.
 * @returns {number} Scheduled AudioContext time in seconds.
 */
export function getStepTime(index, startTime, bpm, swing = 0) {
  if (!(bpm > 0) || !Number.isInteger(index) || index < 0) {
    throw new RangeError("index must be non-negative and bpm must be positive");
  }
  const stepDuration = 60 / bpm / 4;
  const swingAmount = Math.max(0, Math.min(1, swing));
  return startTime + index * stepDuration + (index % 2 ? swingAmount * stepDuration : 0);
}

/**
 * Schedule callbacks from an AudioContext clock with bounded lookahead.
 * @param {object} options Audio clock, tempo, callbacks and timer functions.
 * @returns {{start: Function, stop: Function, getPosition: Function}} Controls.
 */
export function createLookaheadSequencer({
  context,
  bpm = 120,
  totalBars = 60,
  swing = 0,
  lookaheadSeconds = 0.1,
  intervalMs = 25,
  onStep = () => {},
  scheduleStep = () => {},
  setTimeoutFn = (callback, delay) => setTimeout(callback, delay),
  clearTimeoutFn = (handle) => clearTimeout(handle),
}) {
  let startTime = null;
  let nextIndex = 0;
  let timer = null;
  let running = false;
  const stepDuration = 60 / bpm / 4;
  const stepCount = totalBars * STEPS_PER_BAR;

  function tick() {
    if (!running) return;
    const now = context.currentTime;
    while (nextIndex < stepCount) {
      const audioTime = getStepTime(nextIndex, startTime, bpm, swing);
      if (audioTime > now + lookaheadSeconds) break;
      if (audioTime >= now) {
        const step16 = nextIndex % STEPS_PER_BAR;
        const beat = Math.floor(step16 / (STEPS_PER_BAR / BEATS_PER_BAR));
        const step = {
          bar: Math.floor(nextIndex / STEPS_PER_BAR),
          beat,
          step16,
          index: nextIndex,
        };
        scheduleStep(audioTime, step);
        onStep(step.bar, step.beat, step.step16);
      }
      nextIndex += 1;
    }
    if (nextIndex < stepCount) timer = setTimeoutFn(tick, intervalMs);
    else running = false;
  }

  return {
    start() {
      if (running) return startTime;
      startTime = context.currentTime;
      nextIndex = 0;
      running = true;
      tick();
      return startTime;
    },
    stop() {
      running = false;
      if (timer !== null) clearTimeoutFn(timer);
      timer = null;
    },
    getPosition(output = {}) {
      if (startTime === null) {
        output.time = output.bar = output.beat = output.step16 = 0;
        return output;
      }
      const elapsed = Math.max(0, context.currentTime - startTime);
      const index = Math.min(stepCount - 1, Math.floor(elapsed / stepDuration));
      const step16 = index % STEPS_PER_BAR;
      output.time = Math.min(totalBars * 4 * 60 / bpm, elapsed);
      output.bar = Math.floor(index / STEPS_PER_BAR);
      output.beat = Math.floor(step16 / (STEPS_PER_BAR / BEATS_PER_BAR));
      output.step16 = step16;
      return output;
    },
  };
}
