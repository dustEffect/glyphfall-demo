/**
 * The DOM HUD (contract UI rule): monospaced title, the sinusoidal
 * scroller canvas, the act/scene indicator, a thin progress bar, the FPS
 * counter, discrete skip-act buttons and the discrete Start Demo button.
 * Pure DOM: it signals the app through injected callbacks and never owns
 * the audio or the timeline.
 */
import { ACTS } from '../core/timeline.js';

/** The demo title, in the monospaced HUD face. */
const TITLE = 'GLYPHFALL';

/** Format the act/scene indicator line for a timeline act.
 * @param {object|null} act The act from the timeline, or null before the
 *   demo runs
 * @returns {string} The indicator text, e.g. "ACT 2 - MANDELBULB"
 */
function indicatorFor(act) {
  if (!act) return 'READY';
  return `ACT ${act.id.replace('act-', '').toUpperCase()} - ${act.scene.toUpperCase()}`;
}

/**
 * Build the HUD into a container element.
 *
 * @param {HTMLElement} container Element the HUD is appended to (the app
 *   root). The HUD is one bar plus a thin progress line, all laid out by
 *   src/ui/styles.css.
 * @param {{ onSkipAct: (act: object) => void, onStart: () => void }} handlers
 *   onSkipAct receives the timeline act a skip button was pressed for;
 *   onStart fires when the Start Demo button is pressed (the app starts
 *   audio and timeline together from that one signal).
 * @returns {{ root: HTMLElement, canvas: HTMLCanvasElement,
 *   setAct: (act: object|null) => void,
 *   setProgress: (fraction: number) => void,
 *   setFps: (fps: number) => void,
 *   dismissStart: () => void,
 *   dispose: () => void }}
 *   canvas is the scroller canvas, ready for createScroller. setAct and
 *   setFps only touch the DOM when the displayed value changes;
 *   setProgress(fraction) fills the thin bar over the whole piece.
 */
// The skip buttons: one per act, wired to the onSkipAct handler.
function buildSkipButtons(handlers) {
  const skips = document.createElement('nav');
  skips.className = 'hud-skips';
  skips.setAttribute('aria-label', 'Skip to act');
  for (const act of ACTS) {
    const button = document.createElement('button');
    button.className = 'hud-skip';
    const number = act.id.replace('act-', '');
    button.textContent = number;
    button.setAttribute('aria-label', `Skip to act ${number} (${act.scene})`);
    button.addEventListener('click', () => {
      if (handlers.onSkipAct) handlers.onSkipAct(act);
    });
    skips.appendChild(button);
  }
  return skips;
}

// The bar: title, the scroller canvas, the act indicator, the FPS line,
// the skips and the start button.
function buildHudBar(handlers) {
  const bar = document.createElement('header');
  bar.className = 'hud-bar';

  const title = document.createElement('h1');
  title.className = 'hud-title';
  title.textContent = TITLE;

  const canvas = document.createElement('canvas');
  canvas.className = 'hud-scroller';

  const indicator = document.createElement('div');
  indicator.className = 'hud-indicator';
  indicator.textContent = indicatorFor(null);

  const fps = document.createElement('div');
  fps.className = 'hud-fps';
  fps.textContent = 'FPS';

  const start = document.createElement('button');
  start.className = 'hud-start';
  start.textContent = 'Start Demo';
  start.addEventListener('click', () => {
    if (handlers.onStart) handlers.onStart();
  });

  bar.appendChild(title);
  bar.appendChild(canvas);
  bar.appendChild(indicator);
  bar.appendChild(fps);
  bar.appendChild(buildSkipButtons(handlers));
  bar.appendChild(start);
  return { bar, canvas, indicator, fps, start };
}

// The thin progress bar over the whole piece, under the bar.
function buildHudProgress() {
  const progress = document.createElement('div');
  progress.className = 'hud-progress';
  const fill = document.createElement('div');
  fill.className = 'hud-progress-fill';
  fill.style.width = '0%';
  progress.appendChild(fill);
  return { progress, fill };
}

function setProgress(dom, fraction) {
  if (!Number.isFinite(fraction)) return;
  const percent = Math.round(Math.min(Math.max(fraction, 0), 1) * 100);
  if (percent === dom.lastPercent) return;
  dom.lastPercent = percent;
  dom.fill.style.width = `${percent}%`;
}

function setFps(dom, value) {
  if (!Number.isFinite(value)) return;
  const rounded = Math.round(value);
  if (rounded === dom.lastFps) return;
  dom.lastFps = rounded;
  dom.fps.textContent = `${rounded} FPS`;
}

export function createHud(container, handlers = {}) {
  const root = document.createElement('div');
  root.className = 'hud';
  const { bar, canvas, indicator, fps, start } = buildHudBar(handlers);
  const { progress, fill } = buildHudProgress();
  const dom = { root, indicator, fps, start, fill, lastPercent: -1, lastFps: -1 };
  root.appendChild(bar);
  root.appendChild(progress);
  container.appendChild(root);
  return {
    root,
    canvas,
    setAct(act) {
      indicator.textContent = indicatorFor(act);
    },
    setProgress: (fraction) => setProgress(dom, fraction),
    setFps: (value) => setFps(dom, value),
    dismissStart() {
      start.hidden = true;
    },
    dispose() {
      root.remove();
    },
  };
}
