// Monospace title scroller: Canvas-2D horizontal scroll with a sine-wave
// ripple per character (contract UI: "monospace title with a sinusoidal
// ripple in Canvas 2D").

const TITLE_TEXT = "GLYPHFALL";
const TITLE_CANVAS_WIDTH = 560;
const TITLE_CANVAS_HEIGHT = 56;
const TITLE_FONT = "28px 'Courier New', Courier, monospace";
const TITLE_SCROLL_PIXELS_PER_SECOND = 40;
const TITLE_WAVE_AMPLITUDE = 6; // pixels of sine ripple
const TITLE_WAVE_FREQUENCY = 0.045; // radians per pixel along the scroll
const TITLE_GAP_CHARACTERS = 4; // spaces between repeats of the word

/**
 * Creates the title scroller inside the given host element.
 * @param {HTMLElement} host container element (positioned by index.html CSS)
 * @returns {{ update: (timeSeconds: number) => void, dispose: () => void }}
 */
export function createTitle(host) {
  const canvas = document.createElement("canvas");
  canvas.width = TITLE_CANVAS_WIDTH;
  canvas.height = TITLE_CANVAS_HEIGHT;
  canvas.style.width = `${TITLE_CANVAS_WIDTH}px`;
  canvas.style.height = `${TITLE_CANVAS_HEIGHT}px`;
  host.appendChild(canvas);
  const context = canvas.getContext("2d");
  context.font = TITLE_FONT;
  context.textBaseline = "middle";
  const characterWidth = context.measureText("M").width;
  const repeatWidth = (TITLE_TEXT.length + TITLE_GAP_CHARACTERS) * characterWidth;

  return {
    /**
     * Redraws the scroller at a piece time: the word scrolls horizontally and
     * every character rides a sine wave (deterministic in time).
     * @param {number} timeSeconds piece time in seconds
     */
    update(timeSeconds) {
      context.clearRect(0, 0, TITLE_CANVAS_WIDTH, TITLE_CANVAS_HEIGHT);
      context.fillStyle = "#e9e4d8";
      const offset = (timeSeconds * TITLE_SCROLL_PIXELS_PER_SECOND) % repeatWidth;
      for (let x = -offset; x < TITLE_CANVAS_WIDTH; x += characterWidth) {
        for (let i = 0; i < TITLE_TEXT.length; i += 1) {
          const charX = x + i * characterWidth;
          if (charX < -characterWidth || charX > TITLE_CANVAS_WIDTH) {
            continue;
          }
          const wave = Math.sin(charX * TITLE_WAVE_FREQUENCY + timeSeconds * 2);
          const charY = TITLE_CANVAS_HEIGHT / 2 + wave * TITLE_WAVE_AMPLITUDE;
          context.fillText(TITLE_TEXT[i], charX, charY);
        }
      }
    },
    dispose() {
      canvas.width = 0; // zeroing a canvas releases its backing store
      canvas.height = 0;
      canvas.remove();
    },
  };
}