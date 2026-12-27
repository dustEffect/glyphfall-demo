/**
 * The Web Audio engine: owns the audio clock (the AudioContext, the
 * only clock in the demo), builds the graph (buses, reverb, delay,
 * sidechain, analyser), and wires the lookahead sequencer to the score.
 * It updates the shared AudioFeatures object in place - low/mid/high/kick;
 * the bar/beat/step grid fields belong to the app controller.
 *
 * The engine is created in the composition root (main.js) and injected
 * everywhere; it imports core and sibling audio modules only.
 */

import {
  ANALYSER_SMOOTHING,
  BAND_HIGH_HZ,
  BAND_LOW_HZ,
  BAND_MID_HZ,
  BAR_COUNT,
  BEATS_PER_BAR,
  BPM,
  FFT_SIZE,
  SEQUENCER_LOOKAHEAD_MS,
  SEQUENCER_WINDOW_MS,
  STEPS_PER_BAR,
  U_KICK_DECAY_SECONDS,
} from '../core/config.js';
import { mulberry32 } from '../core/prng.js';
import { createBandNormalizer, createBandReader } from './bands.js';
import {
  createDelay,
  createHat,
  createNoiseBuffer,
  createPercussion,
  createRiser,
  createReverb,
  createSidechain,
  kickEnvelope,
} from './fx.js';
import { chordForBar, isRiserBar, scoreStep } from './score.js';
import { createSequencer } from './sequencer.js';
import {
  createBell,
  createKick,
  createPadBar,
  createPluck,
  createSub,
} from './synth.js';

/** Master output gain (headroom so the summed buses do not clip). */
export const MASTER_GAIN = 0.85;

/** Wet send levels per bus: how much of each bus feeds reverb/delay. */
export const SENDS = Object.freeze({
  pad: { reverb: 0.5, delay: 0 },
  pluck: { reverb: 0.25, delay: 0.3 },
  bell: { reverb: 0.3, delay: 0.25 },
  perc: { reverb: 0.15, delay: 0 },
});

/** Shared noise buffer length in seconds (a riser needs a full bar). */
export const NOISE_BUFFER_SECONDS = 2;

/**
 * Create the audio engine.
 *
 * @param {{
 *   context: BaseAudioContext,
 *   seed: number,
 *   features: object,
 *   onStep: (bar: number, beat: number, step16: number) => void,
 * }} options context is created by the composition root inside the user
 *   gesture that starts the demo; seed drives every audio PRNG stream
 *   (the score pluck, the noise buffer, the reverb impulse) so the run
 *   is deterministic; features is the shared AudioFeatures object,
 *   updated in place; onStep is the director callback the app
 *   controller receives at each step's audio time (contract
 *   signature).
 * @returns {{
 *   context: BaseAudioContext,
 *   start: () => Promise<void>,
 *   stop: () => void,
 *   setSwing: (swing: number) => void,
 *   updateFeatures: () => void,
 * }} start() begins the lookahead loop and resolves once the context is
 *   resumed (the caller reports a rejection - never a silent stall);
 *   stop() halts the sequencer; updateFeatures() refreshes the band and
 *   kick fields of `features` and is called once per frame by the
 *   controller.
 */
// The master chain: buses -> master -> analyser -> destination.
function buildMasterChain(context) {
  const master = context.createGain();
  master.gain.value = MASTER_GAIN;
  const analyser = context.createAnalyser();
  analyser.fftSize = FFT_SIZE;
  analyser.smoothingTimeConstant = ANALYSER_SMOOTHING;
  master.connect(analyser);
  analyser.connect(context.destination);
  return { master, analyser };
}

// The six buses wired to the master, with the reverb/delay sends (bass
// stays dry: the contract's "kick seco") and the bass-sidechain onto the
// pad bus.
function buildBuses(context, master, seed) {
  const bassBus = context.createGain();
  const padBus = context.createGain();
  const pluckBus = context.createGain();
  const bellBus = context.createGain();
  const percBus = context.createGain();
  const riserBus = context.createGain();
  for (const bus of [bassBus, padBus, pluckBus, bellBus, percBus, riserBus]) {
    bus.connect(master);
  }
  const reverb = createReverb(context, seed);
  const delay = createDelay(context);
  connectSend(padBus, reverb, SENDS.pad.reverb);
  connectSend(pluckBus, reverb, SENDS.pluck.reverb);
  connectSend(pluckBus, delay, SENDS.pluck.delay);
  connectSend(bellBus, reverb, SENDS.bell.reverb);
  connectSend(bellBus, delay, SENDS.bell.delay);
  connectSend(percBus, reverb, SENDS.perc.reverb);
  const sidechain = createSidechain(bassBus, padBus);
  return { bassBus, padBus, pluckBus, bellBus, percBus, riserBus, reverb, delay, sidechain };
}

// The band reader and its per-band normalizers (the features feed).
function buildAnalysisGraph(analyser, context) {
  const bandReader = createBandReader(analyser, context.sampleRate, [
    BAND_LOW_HZ,
    BAND_MID_HZ,
    BAND_HIGH_HZ,
  ]);
  return {
    bandReader,
    normalizers: {
      low: createBandNormalizer(),
      mid: createBandNormalizer(),
      high: createBandNormalizer(),
    },
  };
}

// The score's seeded state: the noise buffer for percussion/risers and
// the score's own pluck-probability stream, so the audio assets and the
// step-by-step score never share state: same seed, same run, always.
function buildScoreState(context, seed) {
  return {
    noiseBuffer: createNoiseBuffer(context, mulberry32(seed + 101), NOISE_BUFFER_SECONDS),
    scoreRng: mulberry32(seed + 202),
  };
}

// The director: pre-place one step's audio at its exact time.
function scheduleStep(graph, state, bar, step16, when) {
  const { context, bassBus, padBus, pluckBus, bellBus, percBus, riserBus, sidechain, noiseBuffer, scoreRng } = graph;
  const event = scoreStep(bar, step16, scoreRng);

  if (event.kick) {
    createKick(context, when, bassBus);
    createSub(context, when, event.sub, bassBus);
    sidechain.duck(when);
    state.lastKickAt = when; // the uKick envelope anchors to every kick
  }
  if (event.hat) createHat(context, when, noiseBuffer, percBus);
  if (event.perc) createPercussion(context, when, noiseBuffer, percBus);
  if (event.pluck !== null) createPluck(context, when, event.pluck, pluckBus);
  if (event.bell !== null) createBell(context, when, event.bell, bellBus);
  if (step16 === 0) {
    createPadBar(context, when, chordForBar(bar), state.barSeconds, padBus);
    if (isRiserBar(bar)) {
      createRiser(context, when, noiseBuffer, state.barSeconds, riserBus);
    }
  }
}

function buildSequencer(graph, state, { context, onStep }) {
  return createSequencer({
    clock: context,
    onStep,
    onSchedule: (bar, _beat, step16, when) => scheduleStep(graph, state, bar, step16, when),
    bpm: BPM,
    stepsPerBar: STEPS_PER_BAR,
    barCount: BAR_COUNT,
    swing: 0,
    lookaheadMs: SEQUENCER_LOOKAHEAD_MS,
    windowMs: SEQUENCER_WINDOW_MS,
  });
}

export function createAudioEngine({ context, seed, features, onStep }) {
  const { master, analyser } = buildMasterChain(context);
  const buses = buildBuses(context, master, seed);
  const analysis = buildAnalysisGraph(analyser, context);
  const score = buildScoreState(context, seed);
  const graph = { context, ...buses, ...analysis, ...score };
  const state = { lastKickAt: null, barSeconds: (BEATS_PER_BAR * 60) / BPM };
  const sequencer = buildSequencer(graph, state, { context, onStep });
  return {
    get context() {
      return context;
    },

    start() {
      sequencer.start();
      // Resolving the resume is the caller's business (it reports a
      // rejection); the sequencer itself only needs the clock running.
      return context.resume();
    },

    stop() {
      sequencer.stop();
    },

    setSwing(value) {
      sequencer.setSwing(value);
    },

    updateFeatures() {
      const now = context.currentTime;
      features.kick = kickEnvelope(now, state.lastKickAt, U_KICK_DECAY_SECONDS);
      const raw = analysis.bandReader.read();
      features.low = analysis.normalizers.low.update(raw.low);
      features.mid = analysis.normalizers.mid.update(raw.mid);
      features.high = analysis.normalizers.high.update(raw.high);
    },
  };
}

/**
 * Route a share of one bus into an effect (reverb or delay) through a
 * dedicated send gain.
 *
 * @param {AudioNode} source The bus gain node.
 * @param {AudioNode} target The effect input.
 * @param {number} level Send level (0..1); 0 skips the send entirely.
 */
function connectSend(source, target, level) {
  if (level === 0) return;
  const send = source.context.createGain();
  send.gain.value = level;
  source.connect(send);
  send.connect(target);
}
