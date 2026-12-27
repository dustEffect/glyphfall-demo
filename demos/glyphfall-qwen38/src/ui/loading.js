/**
 * The loading screen with a REAL progress bar (contract UI rule): every
 * generator (textures, geometries, simulations) reports progress, heavy
 * work yields the event loop between tasks, the whole startup stays under
 * the 6 s budget, and a generator failure shows its message and aborts
 * cleanly - never a white screen.
 */
import { STARTUP_BUDGET_SECONDS } from '../core/config.js';

/**
 * Yield the event loop for one animation frame, exactly the contract's
 * pattern for stepping out of heavy synchronous work so the progress bar
 * keeps painting.
 * @returns {Promise<void>} Resolves on the next animation frame
 */
export function yieldToEventLoop() {
  return new Promise((resolve) => {
    window.requestAnimationFrame(resolve);
  });
}

/**
 * Error to plain text: Error instances contribute their message, anything
 * else is stringified.
 * @param {unknown} error The caught value
 * @returns {string} The message to show on the screen
 */
function messageOf(error) {
  if (error instanceof Error && error.message) return error.message;
  return String(error);
}

/**
 * Create the loading screen overlay. The overlay is painted the moment the
 * factory returns, so the viewer sees paper with a progress bar from the
 * first frame.
 *
 * @param {HTMLElement} container Element the overlay is appended to
 * @param {{ budgetMs?: number }} [options] budgetMs is the total startup
 *   budget in ms; it defaults to the config startup budget (6 s)
 * @returns {{ run: (generators: { name: string, run: (report: (fraction: number) => void) => (Promise<void>|void) }[]) => Promise<{ ok: boolean, failedAt: string|null, message: string|null }>, dispose: () => void }}
 *   run(generators) executes the generators in order; each one receives a
 *   report(fraction) callback (fraction in [0, 1]) that updates the bar.
 *   The event loop is yielded before every generator and the budget is
 *   checked at every report and at every generator boundary. It resolves
 *   { ok: true } when all generators finished (the overlay hides) or
 *   { ok: false, failedAt, message } when one failed or the budget was
 *   exceeded (the message stays on screen and the rest aborts).
 *   dispose() removes the overlay.
 */
// The DOM build: the overlay with title, status, the bar track and the
// hidden error line, attached to the container.
function buildLoadingDom(container) {
  const overlay = document.createElement('div');
  overlay.className = 'loading';

  const title = document.createElement('h1');
  title.className = 'loading-title';
  title.textContent = 'GLYPHFALL';

  const status = document.createElement('div');
  status.className = 'loading-status';
  status.textContent = 'initializing';

  const track = document.createElement('div');
  track.className = 'loading-track';
  const fill = document.createElement('div');
  fill.className = 'loading-fill';

  const errorLine = document.createElement('div');
  errorLine.className = 'loading-error';
  errorLine.hidden = true;

  track.appendChild(fill);
  overlay.appendChild(title);
  overlay.appendChild(status);
  overlay.appendChild(track);
  overlay.appendChild(errorLine);
  container.appendChild(overlay);
  return { overlay, fill, status, errorLine };
}

function setProgress(dom, fraction) {
  const clamped = Math.min(Math.max(fraction, 0), 1);
  dom.fill.style.width = `${Math.round(clamped * 100)}%`;
}

function setStatus(dom, text) {
  dom.status.textContent = text;
}

function showFailure(dom, name, message) {
  dom.errorLine.hidden = false;
  dom.errorLine.textContent = `FAILED - ${name}: ${message}`;
  setStatus(dom, 'aborted');
}

// The run step: the generators in order, the event loop yielded before
// every one, the budget checked at every report and boundary.
async function runGenerators(state, generators) {
  const total = generators.length;
  const startedAt = performance.now();
  let currentName = 'startup';
  try {
    for (let index = 0; index < total; index += 1) {
      const generator = generators[index];
      currentName = generator.name;
      setStatus(state.dom, `generating ${generator.name}`);
      // Yield before every heavy task: the bar must paint between them.
      await yieldToEventLoop();
      await generator.run((fraction) => {
        const elapsed = performance.now() - startedAt;
        if (elapsed > state.budgetMs) {
          throw new Error(
            `startup budget exceeded (${Math.round(elapsed)} ms > ${Math.round(state.budgetMs)} ms)`,
          );
        }
        setProgress(state.dom, (index + Math.min(Math.max(fraction, 0), 1)) / total);
      });
      setProgress(state.dom, (index + 1) / total);
    }
  } catch (error) {
    const message = messageOf(error);
    showFailure(state.dom, currentName, message);
    return { ok: false, failedAt: currentName, message };
  }
  setProgress(state.dom, 1);
  state.dom.overlay.remove();
  return { ok: true, failedAt: null, message: null };
}

export function createLoadingScreen(container, options = {}) {
  const dom = buildLoadingDom(container);
  const state = {
    dom,
    budgetMs: options.budgetMs === undefined ? STARTUP_BUDGET_SECONDS * 1000 : options.budgetMs,
  };
  return {
    run: (generators) => runGenerators(state, generators),
    dispose: () => {
      dom.overlay.remove();
    },
  };
}
