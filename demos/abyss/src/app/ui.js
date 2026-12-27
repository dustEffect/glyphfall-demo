// Contract UI overlay: Start Demo button, Canvas 2D title scroller, act
// indicator, progress bar, FPS counter and the act-skip button.

import { ACTS } from '../core/timeline.js';
import { CONFIG } from '../core/config.js';

const TITLE_TEXT = 'ABYSS';
const TITLE_HEIGHT = 44; // canvas height in CSS px (font size lives in CSS)

/**
 * Creates the UI overlay.
 * @param {object} deps {audio: object (engine start seam), clock: object,
 *   getFps: () => number}.
 * @returns {{render: (frame: object) => void, dispose: () => void}} The UI
 *   API; render() is called by main.js once per demo frame.
 */
export function createUi({ audio, clock, getFps }) {
  const ui = CONFIG.ui;
  const root = document.createElement('div');
  root.className = 'ui-root';

  const title = document.createElement('canvas');
  title.className = 'ui-title';
  title.height = TITLE_HEIGHT;
  root.appendChild(title);

  const actLabel = document.createElement('div');
  actLabel.className = 'ui-act';
  root.appendChild(actLabel);

  const fpsLabel = document.createElement('div');
  fpsLabel.className = 'ui-fps';
  root.appendChild(fpsLabel);

  const progress = document.createElement('div');
  progress.className = 'ui-progress';
  const progressFill = document.createElement('div');
  progressFill.className = 'ui-progress-fill';
  progress.appendChild(progressFill);
  root.appendChild(progress);

  const startButton = document.createElement('button');
  startButton.className = 'ui-button ui-start';
  startButton.type = 'button';
  startButton.textContent = 'Start Demo';
  root.appendChild(startButton);

  const skipButton = document.createElement('button');
  skipButton.className = 'ui-button ui-skip';
  skipButton.type = 'button';
  skipButton.textContent = 'Skip act >';
  root.appendChild(skipButton);

  document.body.appendChild(root);

  const ctx2d = title.getContext('2d');
  let charWidth = 18; // monospace fallback until the first measure

  function sizeTitle() {
    title.width = Math.max(1, window.innerWidth);
    ctx2d.font = '700 30px monospace';
    charWidth = ctx2d.measureText('M').width;
  }

  /** Draws the title: horizontal scroll + per-character sine vertical offset. */
  function drawTitle(t) {
    ctx2d.clearRect(0, 0, title.width, TITLE_HEIGHT);
    const span = TITLE_TEXT.length * charWidth;
    const travel = title.width + span;
    const x0 = title.width - ((t * ui.scrollerSpeed) % travel);
    ctx2d.fillStyle = 'rgba(159, 232, 255, 0.9)';
    for (let i = 0; i < TITLE_TEXT.length; i += 1) {
      const y = 30
        + Math.sin(i * ui.waveFrequency + t * ui.waveSpeed) * ui.waveAmplitude;
      ctx2d.fillText(TITLE_TEXT[i], x0 + i * charWidth, y);
    }
  }

  /** Draws one UI state from the frame main.js just ticked. */
  function render(frame) {
    drawTitle(frame.t);
    const act = frame.act;
    actLabel.textContent = act
      ? 'ACT ' + act.number + '/' + ACTS.length + ' - ' + act.id.toUpperCase()
      : '';
    progressFill.style.width =
      (Math.min(1, frame.t / CONFIG.totalSeconds) * 100).toFixed(2) + '%';
    fpsLabel.textContent = getFps() + ' FPS';
  }

  startButton.addEventListener('click', () => {
    audio.start(); // D7: engine restarts the timeline from bar 0 + audio clock
    startButton.hidden = true;
  });

  skipButton.addEventListener('click', () => {
    const index = ACTS.indexOf(clock.act);
    clock.seekToAct(ACTS[(index + 1) % ACTS.length].id);
  });

  window.addEventListener('resize', sizeTitle);
  sizeTitle();

  return {
    render,
    dispose() {
      window.removeEventListener('resize', sizeTitle);
      root.remove();
    },
  };
}