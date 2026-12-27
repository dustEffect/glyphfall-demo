// Loading overlay with real progress; also the error path: a failing
// generator shows its message here and aborts cleanly, never blank.

/**
 * Creates the loader bound to the overlay element (filled with bar+status).
 * @param {HTMLElement} overlayElement Container element from index.html.
 * @param {number} yieldTimeoutMs Between-task yield fallback in ms; rAF wins
 *   in real browsers, headless virtual-time runs need the fallback (D18).
 * @returns {{run: (tasks: Array<{name: string, weight: number, run:
 *   (reportProgress: (fraction: number) => void) => void | Promise<void>}>)
 *   => Promise<boolean>}} run() resolves true when every task succeeded
 *   (overlay hidden); false when one failed (message shown, clean abort).
 */
export function createLoader(overlayElement, yieldTimeoutMs) {
  const fill = document.createElement('div');
  fill.className = 'loader-fill';
  const bar = document.createElement('div');
  bar.className = 'loader-bar';
  bar.appendChild(fill);
  const status = document.createElement('div');
  status.className = 'loader-status';
  overlayElement.appendChild(bar);
  overlayElement.appendChild(status);

  function setProgress(fraction, label) {
    const clamped = Math.min(Math.max(fraction, 0), 1);
    const percent = Math.round(clamped * 100);
    fill.style.width = percent + '%';
    status.textContent = label + ' ' + percent + '%';
  }

  /**
   * Runs tasks sequentially with weighted progress; yields the event loop
   * (requestAnimationFrame) between tasks so heavy generators keep the page
   * responsive (T4 registers the heavy ones here).
   * @param {Array} tasks Task list { name, weight, run(reportProgress) }.
   * @returns {Promise<boolean>} True when all tasks succeeded.
   */
  async function run(tasks) {
    const totalWeight = tasks.reduce((sum, task) => sum + task.weight, 0);
    let doneWeight = 0;
    for (const task of tasks) {
      try {
        await task.run((fraction) => {
          setProgress((doneWeight + task.weight * fraction) / totalWeight, task.name);
        });
      } catch (error) {
        // The overlay is the error path: show the message, abort cleanly.
        const message = error && error.message ? error.message : String(error);
        status.textContent = task.name + ' failed: ' + message;
        overlayElement.classList.add('loader-error');
        return false;
      }
      doneWeight += task.weight;
      setProgress(doneWeight / totalWeight, task.name);
      // Yield between tasks: rAF first (contract: frame-aligned yield in
      // real browsers); the timeout fallback keeps headless virtual-time
      // runs moving (no frame cadence - D18). First resolve wins.
      await new Promise((resolve) => {
        requestAnimationFrame(resolve);
        setTimeout(resolve, yieldTimeoutMs);
      });
    }
    overlayElement.classList.add('loader-hidden');
    return true;
  }

  return { run };
}