// Frame loop: one requestAnimationFrame callback, created once, that runs director -> scenes ->
// post -> debug -> HUD -> scaler each frame (ARCHITECTURE.md section 4) and allocates nothing.

/** Milliseconds per second, for requestAnimationFrame timestamps. */
const MS_PER_SECOND = 1000;

/**
 * Starts the loop and switches the HUD to its running state. The first frame is the seek frame
 * (scenes and simulations replay to the start time, shaders compile); the second one, the first
 * steady frame, is drawn at once too, so the first picture and the first debug report never carry
 * the one-off seek cost, and headless checks (which may dump before any requestAnimationFrame)
 * still see a steady frame.
 * @param {{ director: { frame: object, tick: (deltaSeconds: number) => void },
 *   sceneManager: { update: (frame: object) => void, render: (frame: object) => void },
 *   viewport: { width: number, height: number, renderScale: number, sample: (deltaSeconds: number) => void },
 *   debug: { update: (frame: object, stats: object, deltaSeconds: number) => void },
 *   hud: { update: (frame: object) => void, setStarted: () => void },
 *   stats: { particles: number, instances: number } }} parts every dependency of a frame, created in main.js.
 * @returns {void}
 */
export function startFrameLoop({ director, sceneManager, viewport, debug, hud, stats }) {
  const { frame } = director;
  let lastMs = null;
  function drawFrame(deltaSeconds) {
    director.tick(deltaSeconds);
    frame.width = viewport.width;
    frame.height = viewport.height;
    frame.renderScale = viewport.renderScale;
    sceneManager.update(frame);
    sceneManager.render(frame);
    debug.update(frame, stats, deltaSeconds);
    hud.update(frame);
    viewport.sample(deltaSeconds);
  }
  function tick(nowMs) {
    const deltaSeconds = lastMs === null ? 0 : (nowMs - lastMs) / MS_PER_SECOND;
    lastMs = nowMs;
    drawFrame(deltaSeconds);
    requestAnimationFrame(tick);
  }
  hud.setStarted();
  drawFrame(0);
  drawFrame(0);
  requestAnimationFrame(tick);
}
