// Audio engine: lazy AudioContext (created only on start), master chain
// with the analyser tap, uKick envelope and the clock handoff to the timeline.

import { CONFIG } from '../core/config.js';
import { createFx } from './fx.js';
import { createVoices } from './voices.js';
import { createAnalyser } from './analyser.js';
import { createSequencer } from './sequencer.js';

// uKick envelope decay rate: exp(-rate * t) reaches ~0 at kickDecaySeconds.
const KICK_DECAY_RATE = 6 / CONFIG.audio.kickDecaySeconds;
const KICK_FLOOR = 0.001; // below this the envelope is silent; snap to 0

/**
 * Creates the audio engine. Lazy by construction: no AudioContext, no Web Audio
 * node exists until start() is called (decision D7), so importing this module
 * and constructing the engine are side-effect free.
 * @param {object} deps {features: AudioFeatures, uKick: {value: number},
 *   clock: object, onStep?: (bar, beat, step16) => void}. onStep is the
 *   director hook (T6); omitted until a director exists.
 * @returns {{start: () => void, stop: () => void, update: () => void,
 *   isRunning: () => boolean}} The engine API.
 */
export function createAudioEngine({ features, uKick, clock, onStep }) {
  let ctx = null;
  let master = null;
  let fx = null;
  let analyser = null;
  let sequencer = null;
  let running = false;
  let startTime = 0;     // ctx.currentTime at start: the clock offset (D7 restart)
  let lastKickTime = 0;  // ctx.currentTime of the most recently fired kick
  const pendingKicks = []; // scheduled kick times awaiting playback (uKick sync)
  let pendingKickIndex = 0;

  // Sidechain duck scheduled on the kick's audio time, and the kick queued for
  // the uKick envelope so the visual pulse fires when the audio is heard.
  function onKick(audioTime) {
    fx.duck(audioTime);
    pendingKicks.push(audioTime);
  }

  // Builds the graph once, on the first start() (the lazy AudioContext, D7).
  function ensureGraph() {
    if (ctx) return;
    const AudioContextClass = globalThis.AudioContext || globalThis.webkitAudioContext;
    ctx = new AudioContextClass();
    master = ctx.createGain();
    master.connect(ctx.destination);
    fx = createFx(ctx, master);
    const voices = createVoices(ctx, {
      master, reverbSend: fx.reverbSend, delaySend: fx.delaySend,
      bassGain: fx.bassGain, padGain: fx.padGain,
    });
    analyser = createAnalyser(ctx, master, features);
    sequencer = createSequencer({ voices, onStep, onKick });
  }

  /**
   * Starts or restarts the audio: creates and resumes the context, hands the
   * audio clock to the timeline (D6) restarting from bar 0 (D7), and starts the
   * sequencer at the same instant.
   */
  function start() {
    ensureGraph();
    ctx.resume();
    startTime = ctx.currentTime;
    clock.setAudioClock(() => ctx.currentTime - startTime);
    pendingKicks.length = 0;
    pendingKickIndex = 0;
    uKick.value = 0;
    lastKickTime = startTime;
    sequencer.start(ctx);
    running = true;
  }

  /** Suspends the context and stops the pump; scheduled audio still rings out. */
  function stop() {
    if (!ctx) return;
    sequencer.stop();
    ctx.suspend();
    running = false;
  }

  /**
   * Per-frame update while running: fires uKick for kicks whose audio time has
   * arrived (so the envelope syncs with the audio, not the lookahead schedule),
   * decays it exponentially, and refreshes the analyser bands into features in
   * place. A cheap no-op before start(); allocates nothing.
   */
  function update() {
    if (!running || !ctx) return;
    const now = ctx.currentTime;
    while (pendingKickIndex < pendingKicks.length
        && pendingKicks[pendingKickIndex] <= now) {
      lastKickTime = pendingKicks[pendingKickIndex];
      pendingKickIndex += 1;
      uKick.value = 1;
    }
    if (pendingKickIndex === pendingKicks.length) {
      pendingKicks.length = 0;
      pendingKickIndex = 0;
    }
    if (uKick.value > 0) {
      uKick.value = Math.exp(-(now - lastKickTime) * KICK_DECAY_RATE);
      if (uKick.value < KICK_FLOOR) uKick.value = 0;
    }
    analyser.update();
  }

  /** @returns {boolean} True between start() and stop(). */
  function isRunning() {
    return running;
  }

  return { start, stop, update, isRunning };
}