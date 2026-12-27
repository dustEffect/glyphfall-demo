// HUD widgets plus the resolution auto-scaler rule: both are driven by frame
// times. The scaler is pure (node-testable); the DOM wiring lives in createHud.

/**
 * Resolution auto-scaler limits (contract): mean frame time over 22 ms for
 * 1 s steps the render scale down by 0.1 to a 0.6 floor; under 14 ms for 3 s
 * steps it back up; the device pixel ratio is capped at 2.
 */
export const RESOLUTION_SCALER = Object.freeze({
  downThresholdMs: 22,
  downSustainSeconds: 1,
  upThresholdMs: 14,
  upSustainSeconds: 3,
  step: 0.1,
  minScale: 0.6,
  maxScale: 1,
  maxPixelRatio: 2,
});

// One decimal of scale: kills binary floating-point drift across steps.
function roundStep(value) {
  return Math.round(value * 10) / 10;
}

// Per-scaler state: created once by createResolutionScaler and mutated by
// the module-level helper below, so no factory body exceeds the size cap.
function createScalerState(limits) {
  return { limits, scale: limits.maxScale, overSeconds: 0, underSeconds: 0 };
}

/**
 * One observation of the auto-scaler: sustained slow frames reduce the scale,
 * sustained fast frames restore it; a frame inside the neutral band resets
 * both windows (a calm frame must not carry a reduction over).
 * @param {object} scaler per-scaler state
 * @param {number} frameMs this frame's wall-clock duration in ms
 * @param {number} dtSeconds seconds since the previous frame
 * @returns {boolean} true when this frame stepped the scale
 */
function observeScaler(scaler, frameMs, dtSeconds) {
  const limits = scaler.limits;
  if (frameMs > limits.downThresholdMs) {
    scaler.underSeconds = 0;
    scaler.overSeconds += dtSeconds;
    if (scaler.overSeconds >= limits.downSustainSeconds) {
      scaler.overSeconds = 0;
      if (scaler.scale > limits.minScale) {
        scaler.scale = Math.max(limits.minScale, roundStep(scaler.scale - limits.step));
        return true;
      }
    }
    return false;
  }
  if (frameMs < limits.upThresholdMs) {
    scaler.overSeconds = 0;
    scaler.underSeconds += dtSeconds;
    if (scaler.underSeconds >= limits.upSustainSeconds) {
      scaler.underSeconds = 0;
      if (scaler.scale < limits.maxScale) {
        scaler.scale = Math.min(limits.maxScale, roundStep(scaler.scale + limits.step));
        return true;
      }
    }
    return false;
  }
  scaler.overSeconds = 0;
  scaler.underSeconds = 0;
  return false;
}

/**
 * Creates the deterministic auto-scaler state machine: feed it one frame at
 * a time; it reports whether this frame changed the scale. Sustained slow
 * frames reduce, sustained fast frames restore; a frame inside the neutral
 * band resets both windows (a calm frame must not carry a reduction over).
 * @param {object} [limits] rule values; defaults to RESOLUTION_SCALER
 * @returns {{ scale: number, observe: (frameMs: number, dtSeconds: number) => boolean }}
 */
export function createResolutionScaler(limits = RESOLUTION_SCALER) {
  const scaler = createScalerState(limits);
  return {
    get scale() {
      return scaler.scale;
    },
    /**
     * @param {number} frameMs this frame's wall-clock duration in ms
     * @param {number} dtSeconds seconds since the previous frame
     * @returns {boolean} true when this frame stepped the scale
     */
    observe(frameMs, dtSeconds) {
      return observeScaler(scaler, frameMs, dtSeconds);
    },
  };
}

/**
 * The pixel ratio actually applied to the renderer: the device ratio capped
 * at 2 (contract), times the auto-scaler's current scale.
 * @param {number} devicePixelRatio window.devicePixelRatio
 * @param {number} scale render scale in [RESOLUTION_SCALER.minScale, maxScale]
 * @returns {number} the pixel ratio to hand to renderer.setPixelRatio
 */
export function effectivePixelRatio(devicePixelRatio, scale) {
  return Math.min(devicePixelRatio, RESOLUTION_SCALER.maxPixelRatio) * scale;
}

/**
 * Creates the HUD controller over the index.html markup: act indicator, thin
 * progress bar, FPS counter, the discreet skip button and the Start button
 * (which starts audio and timeline together via the injected callback).
 * @param {object} options HUD options
 * @param {Document} options.document the page document
 * @param {() => void} options.onStart Start button callback
 * @param {() => void} options.onSkip skip button callback (jump to next act)
 * @returns {{ show: () => void, hideStart: () => void, setAct: (text: string) => void, setProgress: (fraction: number) => void, setFps: (fps: number) => void }}
 */
export function createHud({ document, onStart, onSkip }) {
  const root = document.getElementById("hud");
  const actLabel = document.getElementById("hud-act");
  const fpsLabel = document.getElementById("hud-fps");
  const progressFill = document.getElementById("hud-progress-fill");
  const startButton = document.getElementById("hud-start");
  const skipButton = document.getElementById("hud-skip");
  startButton.addEventListener("click", onStart);
  skipButton.addEventListener("click", onSkip);
  return {
    show() {
      root.hidden = false;
    },
    hideStart() {
      startButton.style.display = "none";
    },
    /** @param {string} text act indicator, e.g. "ACT 2/4 - mandelbulb" */
    setAct(text) {
      actLabel.textContent = text;
    },
    /** @param {number} fraction piece progress in [0, 1] */
    setProgress(fraction) {
      progressFill.style.width = `${(Math.min(Math.max(fraction, 0), 1) * 100).toFixed(2)}%`;
    },
    /** @param {number} fps frames per second of the last report window */
    setFps(fps) {
      fpsLabel.textContent = `${fps} FPS`;
    },
  };
}