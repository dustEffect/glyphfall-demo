/**
 * The horizontal HUD scroller: a Canvas 2D strip drawing the sinusoidal
 * wave that rides the demo title (contract UI rule). The wave math is pure
 * (sampleWave, unit tested) and driven by the piece clock through
 * draw(time); the module never owns a wall clock.
 */
import { PALETTE } from '../core/config.js';
import { clampedPixelRatio } from './scaler.js';

/** Full sine periods visible across the whole strip at once (6). */
export const WAVE_CYCLES = 6;

/** Seconds for one full period of the wave to pass a fixed point (2). */
export const WAVE_PERIOD_SECONDS = 2;

/** Polyline segments per strip width: dense enough to look smooth, cheap
 *  to redraw every frame. */
const SAMPLES_PER_STRIP = 96;

/** Wave amplitude as a fraction of the strip height (0.35). */
const AMPLITUDE_FRACTION = 0.35;

/** Stroke width in CSS pixels (2). */
const LINE_WIDTH = 2;

/**
 * Amplitude of the scroller wave at a horizontal position and piece time.
 *
 * The wave is sin(2PI (x * WAVE_CYCLES - t / WAVE_PERIOD_SECONDS)): it
 * carries WAVE_CYCLES full periods across the strip and scrolls to the
 * right, one spatial period every WAVE_PERIOD_SECONDS of piece time.
 *
 * @param {number} x Position across the strip in [0, 1]
 * @param {number} time Seconds of piece time (the audio clock)
 * @returns {number} Amplitude in [-1, 1]
 */
export function sampleWave(x, time) {
  return Math.sin(2 * Math.PI * (x * WAVE_CYCLES - time / WAVE_PERIOD_SECONDS));
}

/**
 * Create the Canvas 2D wave scroller bound to a canvas element. The canvas
 * is sized by CSS (100% width); the bitmap follows the layout on resize,
 * capped at Math.min(devicePixelRatio, 2).
 *
 * @param {HTMLCanvasElement} canvas The scroller canvas from the HUD
 * @returns {{ resize: () => void, draw: (time: number) => void,
 *   dispose: () => void }}
 *   resize() resizes the bitmap to the current layout size; draw(time)
 *   paints one wave frame at a piece time in seconds; dispose() removes
 *   the resize listener and zeros the canvas (contract: canvases are
 *   released by zeroing width and height).
 */
// The preallocated scroller record: the canvas, its 2d context and the
// last measured layout size.
function createScrollerState(canvas, context) {
  return { canvas, context, width: 0, height: 0 };
}

// The resize step: the bitmap follows the layout, capped at the
// contract pixel ratio, with the context transform matched.
function resizeScroller(state) {
  state.width = state.canvas.clientWidth;
  state.height = state.canvas.clientHeight;
  const ratio = clampedPixelRatio(window.devicePixelRatio || 1);
  state.canvas.width = Math.round(state.width * ratio);
  state.canvas.height = Math.round(state.height * ratio);
  state.context.setTransform(ratio, 0, 0, ratio, 0, 0);
}

// The draw step: one wave frame at a piece time (no-op until resized).
function drawScroller(state, time) {
  const { context, width, height } = state;
  if (width === 0 || height === 0) return;
  context.clearRect(0, 0, width, height);
  context.beginPath();
  const midline = height / 2;
  const amplitude = height * AMPLITUDE_FRACTION;
  for (let index = 0; index <= SAMPLES_PER_STRIP; index += 1) {
    const x = (index / SAMPLES_PER_STRIP) * width;
    const y = midline + sampleWave(index / SAMPLES_PER_STRIP, time) * amplitude;
    if (index === 0) {
      context.moveTo(x, y);
    } else {
      context.lineTo(x, y);
    }
  }
  context.lineWidth = LINE_WIDTH;
  context.strokeStyle = PALETTE.ink;
  context.stroke();
}

export function createScroller(canvas) {
  const context = canvas.getContext('2d');
  if (!context) {
    // A canvas without a 2d context is a no-op scroller that still
    // releases the canvas on dispose.
    return {
      resize() {},
      draw() {},
      dispose() {
        canvas.width = 0;
        canvas.height = 0;
      },
    };
  }
  const state = createScrollerState(canvas, context);
  const handleWindowResize = () => resizeScroller(state);
  window.addEventListener('resize', handleWindowResize);
  resizeScroller(state);
  return {
    resize: () => resizeScroller(state),
    draw: (time) => drawScroller(state, time),
    dispose() {
      window.removeEventListener('resize', handleWindowResize);
      state.canvas.width = 0;
      state.canvas.height = 0;
    },
  };
}
