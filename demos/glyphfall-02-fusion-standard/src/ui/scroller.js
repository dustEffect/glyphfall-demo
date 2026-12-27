// Calculate the repeating position of the canvas text.

/**
 * @param {number} elapsedSeconds Elapsed time in seconds.
 * @param {number} cycleLength Repeating width in pixels.
 * @param {number} pixelsPerSecond Scroll speed in pixels per second.
 * @returns {number} Wrapped pixel offset.
 */
export function getScrollerOffset(elapsedSeconds, cycleLength, pixelsPerSecond) {
  if (cycleLength <= 0) return 0;
  const offset = (elapsedSeconds * pixelsPerSecond) % cycleLength;
  return offset < 0 ? offset + cycleLength : offset || 0;
}

const MESSAGE = 'GLYPHFALL   /   TYPE IN MOTION   /   MATHEMATICS MADE VISIBLE   /   ';
const SCROLL_SPEED = 45;
const WAVE_HEIGHT = 5;
const WAVE_LENGTH = 36;

function drawText(context, widths, width, height, cycleLength, seconds) {
  let x = -getScrollerOffset(seconds, cycleLength, SCROLL_SPEED);
  context.clearRect(0, 0, width, height);
  if (cycleLength <= 0) return;
  while (x < width) {
    for (let i = 0; i < MESSAGE.length; i++) {
      if (x + widths[i] >= 0 && x < width) {
        context.fillText(MESSAGE[i], x, height / 2 + Math.sin(x / WAVE_LENGTH + seconds) * WAVE_HEIGHT);
      }
      x += widths[i];
    }
  }
}

function createRenderer(canvas, context) {
  const widths = new Float32Array(MESSAGE.length);
  let width = 0;
  let height = 0;
  let cycleLength = 0;
  return {
    resize() {
      width = canvas.clientWidth;
      height = canvas.clientHeight;
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      context.font = `bold ${Math.max(12, Math.min(20, height * 0.45))}px monospace`;
      context.textBaseline = 'middle';
      context.fillStyle = '#0d0d0f';
      cycleLength = 0;
      for (let i = 0; i < MESSAGE.length; i++) {
        widths[i] = context.measureText(MESSAGE[i]).width;
        cycleLength += widths[i];
      }
    },
    draw(seconds) { drawText(context, widths, width, height, cycleLength, seconds); },
  };
}

/**
 * @param {HTMLCanvasElement} canvas Canvas used for the decorative scroller.
 * @returns {() => void} Stop animation and release canvas resources.
 */
export function mountScroller(canvas) {
  const context = canvas.getContext('2d');
  if (!context) return () => { canvas.width = 0; canvas.height = 0; };
  const renderer = createRenderer(canvas, context);
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  let animation = 0;
  let startTime;

  function resize() {
    renderer.resize();
    if (reducedMotion.matches) renderer.draw(0);
  }

  function draw(timestamp) {
    if (startTime === undefined) startTime = timestamp;
    const seconds = reducedMotion.matches ? 0 : (timestamp - startTime) / 1000;
    renderer.draw(seconds);
    if (!reducedMotion.matches) animation = window.requestAnimationFrame(draw);
  }

  function motionChanged() {
    window.cancelAnimationFrame(animation);
    startTime = undefined;
    if (reducedMotion.matches) draw(0);
    else animation = window.requestAnimationFrame(draw);
  }

  window.addEventListener('resize', resize);
  reducedMotion.addEventListener('change', motionChanged);
  resize();
  if (!reducedMotion.matches) animation = window.requestAnimationFrame(draw);
  return () => {
    window.cancelAnimationFrame(animation);
    window.removeEventListener('resize', resize);
    reducedMotion.removeEventListener('change', motionChanged);
    canvas.width = 0;
    canvas.height = 0;
  };
}
