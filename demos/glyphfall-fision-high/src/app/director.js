// Director: launch options, the visual clock (audio or silent) and the one frame object written
// from the timeline each tick. Pure (core only), so node:test covers seeking and skipping.
import { writeFeaturesAt } from '../core/music.js';
import {
  actStartSeconds, acts, findActIndex, isDropBar, secondsToBarFloat, totalSeconds, writePosition, writeTransition,
} from '../core/timeline.js';

/** A stalled tab (or a debugger pause) must not jump the visuals: frame deltas are capped, in seconds. */
const MAX_DELTA_SECONDS = 0.1;

/**
 * Reads the URL query. ?act=N starts at act N (1-based); ?t=S seeks S seconds (from the start, or
 * into act N when ?act is given, so act=2&t=4 is 4 s into act 2). Either one runs silent: no
 * audio and no Start click (C:20, C:32).
 * @param {string} search location.search, e.g. "?debug=1&act=2&t=4".
 * @returns {{ debug: boolean, seekSeconds: number, actNumber: number | null, silent: boolean }}
 *   seekSeconds in seconds from the start of the demo.
 */
export function parseLaunchOptions(search) {
  const params = new URLSearchParams(search);
  const seconds = Number.parseFloat(params.get('t') ?? '');
  const act = Number.parseInt(params.get('act') ?? '', 10);
  const actNumber = Number.isFinite(act) ? act : null;
  const offsetSeconds = Number.isFinite(seconds) ? Math.max(seconds, 0) : 0;
  return {
    debug: params.get('debug') === '1',
    seekSeconds: (actNumber === null ? 0 : actStartSeconds(actNumber)) + offsetSeconds,
    actNumber,
    silent: actNumber !== null || Number.isFinite(seconds),
  };
}

/**
 * Silent clock for ?t / ?act: advanced by the requestAnimationFrame delta.
 * @param {number} startSeconds Demo time to start at, in seconds.
 * @returns {{ now: () => number, advance: (deltaSeconds: number) => void, seek: (seconds: number) => void }}
 */
export function createSilentClock(startSeconds) {
  let seconds = startSeconds;
  return {
    now: () => seconds,
    advance(deltaSeconds) {
      seconds += deltaSeconds;
    },
    seek(targetSeconds) {
      seconds = targetSeconds;
    },
  };
}

/**
 * Audio clock: demo time is audioContext.currentTime minus the audio time of bar 1, so the visuals
 * stay locked to the scheduled notes (C:9). advance() is a no-op: the audio hardware drives time.
 * @param {{ currentTime: number }} audioContext
 * @param {number} startSeconds Demo time that the current audio time maps to, in seconds.
 * @returns {{ now: () => number, advance: () => void, seek: (seconds: number) => void,
 *   readonly originSeconds: number }} originSeconds is the audio time of bar 1 step 0, the value
 *   sequencer.start takes.
 */
export function createAudioClock(audioContext, startSeconds) {
  let originSeconds = audioContext.currentTime - startSeconds;
  return {
    now: () => audioContext.currentTime - originSeconds,
    advance: () => undefined, // the audio hardware moves this clock, not the frame loop
    seek(targetSeconds) {
      originSeconds = audioContext.currentTime - targetSeconds;
    },
    get originSeconds() {
      return originSeconds;
    },
  };
}

/** @returns {object} The frame of ARCHITECTURE.md section 3, created once and mutated in place. */
function createFrame(features, silent) {
  return {
    timeSeconds: 0, deltaSeconds: 0, barFloat: 1, actIndex: 0, actBarFloat: 0, actProgress: 0, isDrop: false,
    seeked: true, transition: { active: false, fromIndex: 0, toIndex: 0, type: null, progress: 0 },
    features, width: 1, height: 1, renderScale: 1, silent,
  };
}

/** Writes time, bar, act, drop and transition of `seconds` into the frame (no allocation). */
function writeTimeline(frame, position, seconds) {
  frame.timeSeconds = seconds;
  writePosition(seconds, position);
  frame.barFloat = position.barFloat;
  frame.actIndex = findActIndex(position.barFloat);
  const act = acts[frame.actIndex];
  frame.actBarFloat = Math.max(position.barFloat - act.startBar, 0);
  frame.actProgress = Math.min(1, frame.actBarFloat / (act.endBar - act.startBar + 1));
  frame.isDrop = isDropBar(position.bar);
  writeTransition(position.barFloat, frame.transition);
  frame.features.bar = position.bar;
  frame.features.beat = position.beat;
  frame.features.step = position.step;
}

/** Silent features: shaped from the music patterns (SPEC.md), so the same t gives the same picture. */
function readPatternFeatures(features, seconds) {
  writeFeaturesAt(seconds, features);
}

/**
 * Creates the director. tick() reads the clock, wraps at the end of the track and writes the frame;
 * a seek (skip, wrap, start) sets frame.seeked for exactly one tick so scenes replay their state.
 * @param {{ clock: ReturnType<typeof createSilentClock>, features: object, silent?: boolean,
 *   readFeatures?: (features: object, seconds: number, deltaSeconds: number) => void,
 *   onStepEvents?: (bar: number, beat: number, step16: number, timeSeconds: number) => void,
 *   onSeek?: (seconds: number) => void }} options
 *   features is the shared AudioFeatures; readFeatures fills its bands and kick each tick (default:
 *   music patterns, silent mode); onStepEvents plays a scheduled step (audio mode); onSeek gets the
 *   new demo time in seconds after a skip or wrap (audio mode restarts the sequencer there).
 * @returns {{ frame: object, tick: (deltaSeconds: number) => void,
 *   onStep: (bar: number, beat: number, step16: number, timeSeconds: number) => void, skipAct: () => void }}
 *   tick takes the real frame delta in seconds; onStep is the sequencer callback (bar 1-based,
 *   beat 0..3, step16 0..15, audio time in seconds).
 */
export function createDirector({
  clock, features, silent = true, readFeatures = readPatternFeatures, onStepEvents = () => undefined, onSeek = () => undefined,
}) {
  const frame = createFrame(features, silent);
  const position = { barFloat: 1, bar: 1, beat: 0, step: 0 };
  let pendingSeek = true;
  function seek(seconds) {
    clock.seek(seconds);
    pendingSeek = true;
    onSeek(seconds);
  }
  return {
    frame,
    tick(deltaSeconds) {
      frame.deltaSeconds = Math.min(Math.max(deltaSeconds, 0), MAX_DELTA_SECONDS);
      clock.advance(frame.deltaSeconds);
      if (clock.now() >= totalSeconds()) seek(0);
      frame.seeked = pendingSeek;
      pendingSeek = false;
      writeTimeline(frame, position, Math.max(clock.now(), 0));
      readFeatures(features, frame.timeSeconds, frame.deltaSeconds);
    },
    onStep(bar, beat, step16, timeSeconds) {
      onStepEvents(bar, beat, step16, timeSeconds);
    },
    skipAct() {
      const nextIndex = findActIndex(secondsToBarFloat(clock.now())) + 1;
      seek(nextIndex < acts.length ? actStartSeconds(nextIndex + 1) : 0);
    },
  };
}

