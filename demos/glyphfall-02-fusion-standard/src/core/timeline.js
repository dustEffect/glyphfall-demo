/** Pure timing data and lookups for the 120-second Glyphfall composition. */
export const BPM = 120;
export const BEATS_PER_BAR = 4;
export const BARS = 60;
export const BAR_SECONDS = BEATS_PER_BAR * 60 / BPM;
export const DURATION_SECONDS = BARS * BAR_SECONDS;
const SIXTEENTH_SECONDS = BAR_SECONDS / 16;

/** Each act occupies an inclusive range of one-based bars. */
export const TIMELINE = Object.freeze([
  Object.freeze({
    id: 1,
    startBar: 1,
    endBar: 12,
    scene: 'typography',
    transition: null,
    cameraPath: 'typography',
  }),
  Object.freeze({
    id: 2,
    startBar: 13,
    endBar: 28,
    scene: 'mandelbulb',
    transition: 'gray-scott',
    cameraPath: 'fractal-flight',
  }),
  Object.freeze({
    id: 3,
    startBar: 29,
    endBar: 44,
    scene: 'attractors',
    transition: 'morph',
    cameraPath: 'elliptical-orbit',
  }),
  Object.freeze({
    id: 4,
    startBar: 45,
    endBar: 60,
    scene: 'gray-scott',
    transition: 'glyph-sdf',
    cameraPath: 'top-down-pull-up',
  }),
]);

const EVENTS = Object.freeze([13, 29, 45].map((bar) => Object.freeze({
  type: 'drop',
  bar,
})));

/**
 * Return the act active at a one-based bar, or undefined outside the run.
 * @param {number} bar
 * @returns {typeof TIMELINE[number] | undefined}
 */
export function getActAtBar(bar) {
  for (let index = 0; index < TIMELINE.length; index += 1) {
    const act = TIMELINE[index];
    if (bar >= act.startBar && bar <= act.endBar) return act;
  }
}

/**
 * Return deterministic events scheduled at a one-based bar.
 * @param {number} bar
 * @returns {Array<{type: string, bar: number}>}
 */
export function getTimelineEvents(bar) {
  return EVENTS.filter((event) => event.bar === bar);
}

/**
 * Map a seek in seconds to its clamped musical and act position.
 * @param {number} seconds
 * @returns {{seconds: number, bar: number, beat: number, step16: number, act: number, progress: number}}
 */
export function getTimelinePosition(seconds, output = {}) {
  if (!Number.isFinite(seconds)) {
    throw new TypeError('seconds must be a finite number');
  }

  const boundedSeconds = Math.min(Math.max(seconds, 0), DURATION_SECONDS);
  const barIndex = Math.min(Math.floor(boundedSeconds / BAR_SECONDS), BARS - 1);
  const secondsIntoBar = Math.min(
    boundedSeconds - barIndex * BAR_SECONDS,
    BAR_SECONDS - Number.EPSILON,
  );
  const bar = barIndex + 1;
  const act = getActAtBar(bar);

  output.seconds = boundedSeconds;
  output.bar = bar;
  output.beat = Math.floor(secondsIntoBar / (BAR_SECONDS / BEATS_PER_BAR)) + 1;
  output.step16 = Math.min(Math.floor(secondsIntoBar / SIXTEENTH_SECONDS), 15);
  output.act = act.id;
  output.progress = boundedSeconds / DURATION_SECONDS;
  return output;
}
