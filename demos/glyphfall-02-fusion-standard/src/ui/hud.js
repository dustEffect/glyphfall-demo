// Bind controller-provided state and gestures to the interface.
import { createLoading, getProgress } from './loading.js';
import { mountScroller } from './scroller.js';

const ACT_NAMES = ['KINETIC TYPOGRAPHY', 'MANDELBULB', 'ATTRACTORS', 'LIVING SKIN'];

function bindControls(start, previous, next, onStart, onActSkip, showWarning) {
  let started = false;
  async function startDemo() {
    start.disabled = true;
    started = true;
    showWarning('');
    try { await onStart(); } catch (error) {
      started = false;
      start.disabled = false;
      showWarning(`Unable to start: ${error.message}`);
    }
  }
  function previousAct() { onActSkip(-1); }
  function nextAct() { onActSkip(1); }
  start.addEventListener('click', startDemo);
  previous.addEventListener('click', previousAct);
  next.addEventListener('click', nextAct);
  return {
    setReady(ready) {
      start.disabled = !ready || started;
      previous.disabled = !ready;
      next.disabled = !ready;
    },
    dispose() {
      start.removeEventListener('click', startDemo);
      previous.removeEventListener('click', previousAct);
      next.removeEventListener('click', nextAct);
    },
  };
}

function showQuery(queryDisplay) {
  const query = new URLSearchParams(document.location.search);
  const inspection = ['act', 't'].filter((key) => query.has(key))
    .map((key) => `${key}=${query.get(key)}`).join(' / ');
  queryDisplay.textContent = inspection;
  queryDisplay.hidden = !inspection;
}

/**
 * @param {{onStart: () => void, onActSkip: (delta: -1 | 1) => void}} callbacks Controller actions.
 * @returns {{update: (state: {act: 1 | 2 | 3 | 4, progress: number, fps: number}) => void, setLoading: (progress: number) => void, dispose: () => void}} UI controls.
 */
export function mountUI({ onStart, onActSkip }) {
  const start = document.getElementById('start-demo');
  const previous = document.getElementById('previous-act');
  const next = document.getElementById('next-act');
  const actNumber = document.getElementById('act-number');
  const actName = document.getElementById('act-name');
  const fps = document.getElementById('fps');
  const bar = document.getElementById('demo-progress');
  const queryDisplay = document.getElementById('query-display');
  const allocationWarning = document.getElementById('allocation-warning');
  const startError = document.getElementById('start-error');
  const setLoadingState = createLoading(
    document.getElementById('loading'),
    document.getElementById('loading-progress'),
    document.getElementById('loading-percent'),
  );
  const stopScroller = mountScroller(document.getElementById('text-scroller'));
  function showWarning(message) {
    if (!allocationWarning) return;
    allocationWarning.textContent = message;
    allocationWarning.hidden = !message;
  }
  function showStartError(message) {
    if (!startError) return;
    startError.textContent = message;
    startError.hidden = !message;
  }
  const controls = bindControls(start, previous, next, onStart, onActSkip, showStartError);
  showQuery(queryDisplay);

  return {
    update(state) {
      actNumber.textContent = String(state.act).padStart(2, '0');
      actName.textContent = ACT_NAMES[state.act - 1];
      fps.textContent = String(Math.max(0, Math.round(state.fps)));
      const progress = getProgress(state.progress, 1);
      bar.value = progress;
      bar.textContent = `${Math.round(progress * 100)}%`;
    },
    setLoading(progress) {
      controls.setReady(setLoadingState(progress));
    },
    showWarning,
    dispose() {
      controls.dispose();
      stopScroller();
    },
  };
}
