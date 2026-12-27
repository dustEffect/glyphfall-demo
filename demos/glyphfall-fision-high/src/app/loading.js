// Loading screen (C:22, C:63): a real progress bar fed by every generator, and the place a startup
// failure is shown, so a broken run never ends on a blank page.

/** Progress is shown in whole percent; the label says which generator is running. */
const PERCENT = 100;
const MS_PER_SECOND = 1000;

/**
 * Binds the loading screen markup of index.html and times the startup against its budget (C:22).
 * @param {HTMLElement} rootElement The #loading element; holds .loading-fill and .loading-label.
 * @param {{ budgetSeconds: number, warn: (message: string) => void }} budget warn is called by
 *   hide() when the startup took longer than budgetSeconds (seconds).
 * @returns {{ setProgress: (fraction: number, label: string) => void, fail: (message: string) => void,
 *   hide: () => number }} fraction is 0..1 of the whole startup; hide returns the startup in seconds.
 */
export function createLoadingScreen(rootElement, { budgetSeconds, warn }) {
  // Startup is wall time, not demo time, so performance.now is right here (the timeline never uses it).
  const startMs = performance.now();
  const fill = rootElement.querySelector('.loading-fill');
  const label = rootElement.querySelector('.loading-label');
  return {
    setProgress(fraction, text) {
      const percent = Math.round(Math.min(Math.max(fraction, 0), 1) * PERCENT);
      fill.style.width = `${percent}%`;
      label.textContent = `${text} ${percent}%`;
    },
    fail(message) {
      rootElement.classList.add('failed');
      label.textContent = `startup failed: ${message}`;
    },
    hide() {
      rootElement.hidden = true;
      const seconds = (performance.now() - startMs) / MS_PER_SECOND;
      if (seconds > budgetSeconds) warn(`startup took ${seconds.toFixed(1)} s, over the ${budgetSeconds} s budget`);
      return seconds;
    },
  };
}

/**
 * The yield the generators await between heavy tasks (C:22): `await new Promise(requestAnimationFrame)`,
 * raced with a short timer because headless Chrome under --virtual-time-budget may never run a
 * frame callback during startup, which would stall the browser check before it gets its report.
 * @param {{ requestFrame: (callback: () => void) => unknown, setTimer: (callback: () => void, delayMs: number) => unknown,
 *   timeoutMs: number }} scheduler requestAnimationFrame, setTimeout and the race timeout in milliseconds.
 * @returns {() => Promise<void>} Resolves on the next frame or after timeoutMs, whichever is first.
 */
export function createFrameYield({ requestFrame, setTimer, timeoutMs }) {
  return () => new Promise((resolve) => {
    requestFrame(() => resolve());
    setTimer(resolve, timeoutMs);
  });
}
