// HUD (C:19): monospace title, sine-wave scroller on Canvas 2D, act indicator, thin progress bar,
// FPS counter, a discreet skip-act button and the Start Demo button. No allocation per frame.
import { config } from '../core/config.js';
import { acts, totalSeconds } from '../core/timeline.js';

/** Unit and layout facts of the scroller, not tunables: radians per cycle and baseline at mid height. */
const TAU = Math.PI * 2;
const BASELINE_SHARE = 0.5;
/** The progress bar is redrawn only when its width moves by a whole per-mille step. */
const PROGRESS_STEPS = 1000;
const PERCENT = 100;

/** Draws the scroller text along a sine wave; characters are pre-split so drawing allocates nothing. */
function createScroller(canvas) {
  const { scrollerText, scrollerSpeedPixelsPerSecond, scrollerWaveAmplitudePixels, scrollerWaveLength, scrollerFontPixels } = config.hud;
  const context = canvas.getContext('2d');
  const characters = [...scrollerText];
  const state = { offset: 0, characterWidth: 1, pixelRatio: 1 };
  function resize(pixelRatio) {
    state.pixelRatio = pixelRatio;
    canvas.width = Math.max(1, Math.round(canvas.clientWidth * pixelRatio));
    canvas.height = Math.max(1, Math.round(canvas.clientHeight * pixelRatio));
    context.font = `${scrollerFontPixels * pixelRatio}px monospace`;
    context.textBaseline = 'middle';
    context.fillStyle = config.palette.paper;
    state.characterWidth = context.measureText(characters[0]).width;
  }
  function draw(deltaSeconds) {
    const { characterWidth, pixelRatio } = state;
    const textWidth = characterWidth * characters.length;
    state.offset = (state.offset + scrollerSpeedPixelsPerSecond * pixelRatio * deltaSeconds) % textWidth;
    context.clearRect(0, 0, canvas.width, canvas.height);
    const baseline = canvas.height * BASELINE_SHARE;
    for (let x = -state.offset, index = 0; x < canvas.width; x += characterWidth, index += 1) {
      const y = baseline + scrollerWaveAmplitudePixels * pixelRatio * Math.sin(TAU * scrollerWaveLength * x / pixelRatio);
      context.fillText(characters[index % characters.length], x, y);
    }
  }
  // The canvas has no layout size while the HUD is hidden, so showing the HUD measures it again.
  return { resize, draw, remeasure: () => resize(state.pixelRatio) };
}

/** Counts frames over the report interval and shows FPS once per interval. */
function createFpsCounter(element) {
  const sample = { seconds: 0, frames: 0 };
  return function countFrame(deltaSeconds) {
    sample.seconds += deltaSeconds;
    sample.frames += 1;
    if (sample.seconds < config.debug.reportIntervalSeconds) return;
    element.textContent = `${Math.round(sample.frames / sample.seconds)} FPS`;
    sample.seconds = 0;
    sample.frames = 0;
  };
}

/** Act labels built once, so switching acts sets a ready string. */
function actLabels() {
  return acts.map((act, index) => `ACT ${index + 1} / ${act.name.toUpperCase()}`);
}

/**
 * Binds the HUD markup of index.html and wires its buttons.
 * @param {HTMLElement} rootElement The #hud element; holds .hud-title, .hud-scroller (canvas),
 *   .hud-act, .hud-progress-fill, .hud-fps, .hud-skip and .hud-start.
 * @param {{ registry: object, onStart: () => void, onSkipAct: () => void }} options registry tracks
 *   the scroller canvas; onStart runs on the Start Demo click, onSkipAct on the skip button.
 * @returns {{ update: (frame: object) => void, resize: (pixelRatio: number) => void,
 *   showStart: () => void, setStarted: () => void }} update reads frame.actIndex,
 *   frame.timeSeconds and frame.deltaSeconds (seconds); resize takes the canvas pixel ratio.
 */
export function createHud(rootElement, { registry, onStart, onSkipAct }) {
  const find = (selector) => rootElement.querySelector(selector);
  const [actElement, progressFill, startButton] = [find('.hud-act'), find('.hud-progress-fill'), find('.hud-start')];
  find('.hud-title').textContent = config.hud.title;
  const scroller = createScroller(registry.track(find('.hud-scroller')));
  const countFrame = createFpsCounter(find('.hud-fps'));
  const labels = actLabels();
  const shown = { actIndex: -1, progressStep: -1 };
  startButton.addEventListener('click', () => onStart());
  find('.hud-skip').addEventListener('click', () => onSkipAct());
  return {
    update(frame) {
      if (frame.actIndex !== shown.actIndex) actElement.textContent = labels[frame.actIndex];
      shown.actIndex = frame.actIndex;
      const progressStep = Math.floor((frame.timeSeconds / totalSeconds()) * PROGRESS_STEPS);
      if (progressStep !== shown.progressStep) progressFill.style.width = `${(progressStep * PERCENT) / PROGRESS_STEPS}%`;
      shown.progressStep = progressStep;
      countFrame(frame.deltaSeconds);
      scroller.draw(frame.deltaSeconds);
    },
    resize: (pixelRatio) => scroller.resize(pixelRatio),
    showStart() {
      rootElement.hidden = false;
      startButton.hidden = false;
      scroller.remeasure();
    },
    setStarted() {
      rootElement.hidden = false;
      startButton.hidden = true;
      scroller.remeasure();
    },
  };
}
