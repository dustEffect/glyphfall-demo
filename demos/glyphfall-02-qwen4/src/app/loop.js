// The frame loop and the piece clock. The clock is the AudioContext clock in
// audio mode (music and acts locked together) and performance.now in silent
// mode (before Start, or under a ?t/?act seek). Start begins the piece from 0
// with audio and visuals locked; the seek params enter the silent clock.
import { TIMING } from "../config.js";
import { effectivePixelRatio } from "../ui/hud.js";

const FRAME_MS = 16; // ~60 fps target

// Per-loop state: created once by createLoop and mutated by the
// module-level helpers below, so no factory body exceeds the size cap.
function createLoopState({ viewport, composer, manager, engine, scaler, hud, title, debug, features, sample }) {
  return {
    viewport,
    composer,
    manager,
    engine,
    scaler,
    hud,
    title,
    debug,
    features,
    sample,
    audioMode: false,
    silentStartMs: null,
    lastFrameMs: performance.now(),
    lastHudSecond: -1,
    rafId: 0,
    stallId: 0,
    frameCtx: { time: 0, audio: features, width: 0, height: 0 },
    onFrame: null, // preallocated rAF callback, set by createLoop
  };
}

function pieceTime(loop, nowMs) {
  if (loop.audioMode) {
    return Math.min(loop.engine.pieceTime(), TIMING.totalSeconds);
  }
  return loop.silentStartMs === null ? 0 : Math.min((nowMs - loop.silentStartMs) / 1000, TIMING.totalSeconds);
}

// rAF drives the loop; headless virtual-time mode fires rAF only sporadically,
// so a timeout takes over when rAF stalls. Real browsers never hit the
// fallback: every frame clears the stall timeout. The piece clock is
// wall-based, so the fallback changes the render rate, never the timing.
function schedule(loop) {
  cancelAnimationFrame(loop.rafId);
  loop.rafId = requestAnimationFrame(loop.onFrame);
  clearTimeout(loop.stallId);
  loop.stallId = setTimeout(() => {
    cancelAnimationFrame(loop.rafId);
    frame(loop, performance.now());
  }, 4 * FRAME_MS);
}

/** Applies the auto-scaler's current scale to the renderer and every scene. */
function applyRenderScale(loop) {
  const ratio = effectivePixelRatio(window.devicePixelRatio, loop.scaler.scale);
  const bufferWidth = Math.max(1, Math.floor(loop.viewport.width * ratio));
  const bufferHeight = Math.max(1, Math.floor(loop.viewport.height * ratio));
  loop.composer.renderer.setPixelRatio(ratio);
  loop.composer.renderer.setSize(loop.viewport.width, loop.viewport.height);
  loop.composer.setSize(bufferWidth, bufferHeight);
  loop.manager.resize(bufferWidth, bufferHeight);
}

function frame(loop, nowMs) {
  const frameMs = nowMs - loop.lastFrameMs;
  loop.lastFrameMs = nowMs;
  try {
    runFrame(loop, nowMs, frameMs);
  } catch (error) {
    // A frame error must never kill the loop silently: record it, publish
    // it right away (the report is the only error surface) and keep going.
    loop.debug.recordError(error);
    loop.debug.flush();
  }
  schedule(loop);
}

function runFrame(loop, nowMs, frameMs) {
  if (loop.scaler.observe(frameMs, frameMs / 1000)) {
    applyRenderScale(loop);
  }
  const time = pieceTime(loop, nowMs);
  if (loop.audioMode) {
    loop.engine.updateFrame();
  }
  loop.frameCtx.time = time;
  loop.frameCtx.width = loop.viewport.width;
  loop.frameCtx.height = loop.viewport.height;
  loop.manager.update(loop.frameCtx);
  loop.composer.setBands(loop.features);
  loop.composer.render(frameMs / 1000, time, loop.features, loop.manager.onDrop(time));
  loop.title.update(time);
  loop.sample.time = time;
  loop.sample.renderScale = loop.scaler.scale;
  const state = loop.manager.state();
  loop.sample.act = state.act;
  loop.sample.scene = state.scene;
  loop.debug.tick(nowMs / 1000, loop.sample);
  const second = Math.floor(time);
  if (second !== loop.lastHudSecond) {
    loop.lastHudSecond = second;
    loop.hud.setAct(`ACT ${state.actNumber}/4 - ${state.actName}`);
    loop.hud.setProgress(time / TIMING.totalSeconds);
    loop.hud.setFps(loop.debug.state.fps);
  }
}

function skipToNextAct(loop) {
  const now = pieceTime(loop, performance.now());
  const delta = loop.manager.nextActStartSeconds(now) - now;
  if (loop.audioMode) {
    loop.engine.rebase(delta);
  } else if (loop.silentStartMs !== null) {
    loop.silentStartMs -= delta * 1000;
  }
}

/**
 * Creates the frame loop over the injected shell dependencies. The loop
 * allocates nothing per frame: every per-frame object is preallocated here.
 * @param {object} options loop options
 * @param {object} options.viewport {width, height} in CSS px, updated by the resize listener
 * @param {object} options.composer the post chain
 * @param {object} options.manager the scene manager
 * @param {object} options.engine the audio engine
 * @param {object} options.scaler the resolution auto-scaler
 * @param {object} options.hud the HUD controller
 * @param {object} options.title the title scroller
 * @param {object} options.debug the debug module
 * @param {object} options.features the AudioFeatures bridge
 * @param {object} options.sample the __DEMO__ sample input, mutated in place
 * @returns {{
 *   start: () => void,
 *   skipToNextAct: () => void,
 *   seek: (seconds: number) => void,
 *   applyRenderScale: () => void,
 *   run: () => void
 * }} the loop
 */
export function createLoop({ viewport, composer, manager, engine, scaler, hud, title, debug, features, sample }) {
  const loop = createLoopState({ viewport, composer, manager, engine, scaler, hud, title, debug, features, sample });
  // Preallocated rAF callback: the loop allocates nothing per frame.
  loop.onFrame = (nowMs) => frame(loop, nowMs);
  return {
    /** The Start button: begins the piece from 0 with audio and visuals locked. */
    start() {
      loop.audioMode = true;
      loop.engine.start(); // the AudioContext is created on this user gesture
      loop.hud.hideStart();
    },
    /** Jumps to the next act; in audio mode the music grid retimes with it. */
    skipToNextAct: () => skipToNextAct(loop),
    /** Enters the silent clock at a piece time (?t / ?act seek). */
    seek: (seconds) => {
      loop.silentStartMs = performance.now() - seconds * 1000;
    },
    applyRenderScale: () => applyRenderScale(loop),
    /** Starts the frame loop (call once, after boot). */
    run: () => schedule(loop),
  };
}