/**
 * The director/controller loop (ticket T10): derives the piece time from
 * the audio clock (audio mode) or the synthetic clock (seek/idle mode),
 * updates the shared AudioFeatures grid and the frame context in place,
 * dispatches update/render per act through the scene registry, and owns
 * resize (renderer, cameras of ALL scenes, every render target, the
 * composer, the resolution uniforms and the luma readback window). One
 * requestAnimationFrame loop; the frame context is preallocated, so a
 * frame allocates nothing.
 */
import {
  actForTime,
  barForTime,
  beatInBarForTime,
  isDropBar,
  stepInBarForTime,
} from '../core/timeline.js';
import { TOTAL_SECONDS } from '../core/config.js';
import { clampedPixelRatio } from '../ui/scaler.js';

/** Largest frame delta the synthetic clock accepts (tab pauses clamp). */
const MAX_FRAME_MS = 250;

/**
 * Create the controller.
 *
 * @param {{
 *   renderer: object,
 *   canvas: HTMLCanvasElement,
 *   scenes: Record<string, object>,
 *   features: object,
 *   frame: object,
 *   post: object,
 *   hud: object,
 *   scroller: object,
 *   scaler: { scale: number, step: (frameMs: number) => number },
 *   debug: object,
 *   transitions?: object,
 *   onFirstFrame: () => void,
 * }} options Every collaborator is injected (contract rule 2); scenes is
 *   the registry keyed by scene id, and transitions (T11) claims the
 *   frames strictly inside a transition window.
 * @returns {{
 *   start: (options: { mode: string, seekTime?: number }) => void,
 *   setAudio: (options: { engine: object, pieceStartAt: number }) => void,
 *   seekTo: (seconds: number) => void,
 *   resize: () => void,
 *   stop: () => void,
 * }} start accepts mode 'idle' (piece parked at t=0 until Start) or
 *   'seek' (the synthetic clock from seekTime); setAudio switches the
 *   running loop to the audio clock; seekTo jumps the synthetic clock.
 */
// The controller record: the injected collaborators plus every mutable
// field a step touches, so the steps are plain functions and the
// factory stays thin.
function createControllerState({
  renderer,
  canvas,
  scenes,
  features,
  frame,
  post,
  hud,
  scroller,
  scaler,
  debug,
  transitions = null,
  onFirstFrame,
}) {
  return {
    renderer,
    canvas,
    scenes,
    features,
    frame,
    post,
    hud,
    scroller,
    scaler,
    debug,
    transitions,
    onFirstFrame,
    rafId: null,
    running: false,
    mode: 'idle',
    engine: null,
    pieceStartAt: 0,
    seekTime: 0,
    lastStamp: null,
    lastScale: null,
    lastAct: null,
    firstFrameDone: false,
  };
}

// Piece time for the frame: the audio clock owns it in audio mode, the
// synthetic clock in seek mode, and the piece start while idle.
function deriveTime(state, frameMs) {
  if (state.mode === 'audio') {
    state.engine.updateFeatures();
    return Math.min(Math.max(state.engine.context.currentTime - state.pieceStartAt, 0), TOTAL_SECONDS);
  }
  if (state.mode === 'seek') {
    state.seekTime = Math.min(state.seekTime + frameMs / 1000, TOTAL_SECONDS);
    return state.seekTime;
  }
  return 0; // idle: parked at the piece start until Start is pressed
}

// The controller owns the bar/beat/step grid fields (contracts.js).
function updateGridAndFrame(state, time) {
  state.features.bar = barForTime(time);
  state.features.beat = beatInBarForTime(time);
  state.features.step = stepInBarForTime(time);
  state.frame.time = time;
  state.frame.act = actForTime(time);
}

function dispatchScene(state) {
  const act = state.frame.act;
  const scene = act ? state.scenes[act.scene] : null;
  if (!scene) return;
  if (act !== state.lastAct) {
    state.lastAct = act;
    state.hud.setAct(act);
  }
  // Inside a transition window the transition module claims the frame:
  // both scenes render to its targets and a stage mixes them into the
  // chain read buffer (T11). Outside it the live scene renders
  // directly, and its render is the chain's render pass.
  if (state.transitions && state.transitions.present({ frame: state.frame, scenes: state.scenes, renderer: state.renderer, target: state.post.readBuffer() })) {
    return;
  }
  scene.update(state.frame);
  scene.render(state.renderer, state.post.readBuffer());
}

function presentFrame(state, stamp, time, frameMs) {
  state.post.uniforms.uTime.value = time;
  state.post.uniforms.uKick.value = state.features.kick;
  state.post.uniforms.uDrop.value = isDropBar(state.features.bar) ? 1 : 0;
  state.post.setHighBand(state.features.high); // band-driven bloom intensity, clamped to 0.4-0.7 in the chain
  state.post.render(frameMs / 1000);
  const scale = state.scaler.step(frameMs);
  if (scale !== state.lastScale) {
    state.lastScale = scale;
    resizeController(state);
  }
  state.debug.noteFrame(stamp);
  state.hud.setProgress(time / TOTAL_SECONDS);
  state.scroller.draw(time);
}

function loop(state, stamp) {
  if (!state.running) return;
  state.rafId = requestAnimationFrame((s) => loop(state, s));
  const frameMs = state.lastStamp === null ? 0 : Math.min(stamp - state.lastStamp, MAX_FRAME_MS);
  state.lastStamp = stamp;
  state.renderer.info.reset(); // per-frame totals: info.autoReset is off
  const time = deriveTime(state, frameMs);
  updateGridAndFrame(state, time);
  dispatchScene(state);
  presentFrame(state, stamp, time, frameMs);
  if (!state.firstFrameDone) {
    state.firstFrameDone = true;
    state.onFirstFrame();
  }
}

function resizeController(state) {
  const cssWidth = state.canvas.clientWidth || window.innerWidth;
  const cssHeight = state.canvas.clientHeight || window.innerHeight;
  const pixelRatio = clampedPixelRatio(window.devicePixelRatio) * (state.lastScale ?? 1);
  const bufferWidth = Math.round(cssWidth * pixelRatio);
  const bufferHeight = Math.round(cssHeight * pixelRatio);
  state.renderer.setPixelRatio(pixelRatio);
  state.renderer.setSize(cssWidth, cssHeight, false);
  for (const scene of Object.values(state.scenes)) scene.resize(bufferWidth, bufferHeight);
  if (state.transitions) state.transitions.resize(bufferWidth, bufferHeight);
  state.post.resize(bufferWidth, bufferHeight);
  state.debug.setBufferSize(bufferWidth, bufferHeight);
}

function startController(state, { mode, seekTime: seekFrom = 0 }) {
  state.mode = mode;
  state.seekTime = Math.min(Math.max(seekFrom, 0), TOTAL_SECONDS);
  state.lastStamp = null;
  state.lastAct = null;
  state.firstFrameDone = false;
  state.running = true;
  resizeController(state);
  // Build the transition targets, sim and stages now, while the show is
  // still loading, so the first drop pays no build cost (T11).
  if (state.transitions) state.transitions.prepare();
  state.rafId = requestAnimationFrame((s) => loop(state, s));
}

function setAudio(state, { engine, pieceStartAt }) {
  state.engine = engine;
  state.pieceStartAt = pieceStartAt;
  state.mode = 'audio';
}

function seekTo(state, seconds) {
  state.mode = 'seek';
  state.seekTime = Math.min(Math.max(seconds, 0), TOTAL_SECONDS);
  state.lastStamp = null; // the next frame is a jump, not a delta
}

function stopController(state) {
  state.running = false;
  if (state.rafId !== null) cancelAnimationFrame(state.rafId);
}

export function createController({
  renderer,
  canvas,
  scenes,
  features,
  frame,
  post,
  hud,
  scroller,
  scaler,
  debug,
  transitions = null,
  onFirstFrame,
}) {
  const state = createControllerState({ renderer, canvas, scenes, features, frame, post, hud, scroller, scaler, debug, transitions, onFirstFrame });
  return {
    start: (options) => startController(state, options),
    setAudio: (options) => setAudio(state, options),
    seekTo: (seconds) => seekTo(state, seconds),
    resize: () => resizeController(state),
    stop: () => stopController(state),
  };
}
