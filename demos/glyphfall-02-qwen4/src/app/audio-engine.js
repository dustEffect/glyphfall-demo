// The audio engine: builds the Web Audio graph (voices, sidechain, reverb,
// delay, analyser bands) around the lookahead sequencer and publishes the
// AudioFeatures bridge. The AudioContext is created on the user gesture that
// starts the piece; before that the demo runs silent and the loop derives the
// beat grid from the piece clock.
import { mulberry32 } from "../core/rng.js";
import { noteNameToFrequency, HARMONIC_MINOR_A_SEMITONES } from "../core/notes.js";
import { HAT_PATTERN, PERC_PATTERN } from "../core/rhythm.js";
import { TIMING } from "../config.js";
import { createAudioFeatures, createSequencer, createKickEnvelope, isDropoutBar, riserGain } from "../audio/sequencer.js";
import { createFmVoice, createSubVoice, createPercussionVoice, createPadVoice, generateNoiseSamples } from "../audio/synth.js";
import { createReverb, createDelay, createSidechain, createAnalyserBands } from "../audio/fx.js";

const MASTER_GAIN = 0.8;
const SWING_AMOUNT = 0.18; // odd 16ths late, the piece's groove
const KICK_FREQUENCY_HZ = noteNameToFrequency("A1"); // 55 Hz kick body
const KICK_NOTE_SECONDS = 0.14;
const KICK_GAIN = 0.9;
const CLICK_GAIN = 0.22;
const CLICK_SECONDS = 0.02;
const HAT_GAIN = 0.2;
const HAT_SECONDS = 0.04;
const PERC_GAIN = 0.38;
const PERC_SECONDS = 0.12;
const SUB_GAIN = 0.5;
const SUB_NOTE_SECONDS = 1.9; // just under a bar: the sidechain duck shapes the tail
const PAD_GAIN = 0.25;
const FM_GAIN = 0.26;
const FM_NOTE_SECONDS = 0.2;
const ARPEGGIO_ROOT_HZ = noteNameToFrequency("A3"); // two octaves above the sub
const ARPEGGIO_PROBABILITY = 0.6; // seeded probability per even 16th
const ARPEGGIO_SEED = 0x4a3f21; // fixed seeds: the performance is deterministic
const RISER_SEED = 0x5153;
const RISER_STEPS = 8; // riser gain automation points per bar
const RISER_PEAK = 0.2;
const RISER_FILTER_HZ = 900;

// Per-engine state: created once by createAudioEngine and mutated by the
// module-level helpers below, so no factory body exceeds the size cap.
function createEngineState() {
  return {
    features: createAudioFeatures(),
    arpeggioRng: mulberry32(ARPEGGIO_SEED),
    riserRng: mulberry32(RISER_SEED),
    ctx: null,
    master: null,
    sidechain: null,
    reverb: null,
    delay: null,
    analyserBands: null,
    kick: null,
    click: null,
    hats: null,
    perc: null,
    sub: null,
    pad: null,
    fm: null,
    kickEnv: null,
    sequencer: null,
    riserBuffer: null,
    pieceStart: 0,
    padRunning: false,
  };
}

function buildRiser(engine) {
  const samples = Math.round(TIMING.secondsPerBar * engine.ctx.sampleRate);
  engine.riserBuffer = engine.ctx.createBuffer(1, samples, engine.ctx.sampleRate);
  engine.riserBuffer.getChannelData(0).set(generateNoiseSamples(samples, engine.riserRng));
}

// The riser leads into every drop: noise through a closing low-pass, its
// gain following the shared ease-in curve, one bar long (the dropout bar).
function scheduleRiser(engine, startTime) {
  const length = TIMING.secondsPerBar;
  const source = engine.ctx.createBufferSource();
  source.buffer = engine.riserBuffer;
  const filter = engine.ctx.createBiquadFilter();
  filter.type = "lowpass";
  filter.frequency.value = RISER_FILTER_HZ;
  const amp = engine.ctx.createGain();
  amp.gain.setValueAtTime(0.0001, startTime);
  for (let k = 1; k <= RISER_STEPS; k += 1) {
    amp.gain.setValueAtTime(RISER_PEAK * riserGain(k / RISER_STEPS), startTime + (length * k) / RISER_STEPS);
  }
  source.connect(filter);
  filter.connect(amp);
  amp.connect(engine.master);
  source.start(startTime);
  source.stop(startTime + length);
}

function onStep(engine, bar, beat, step16, timeSeconds) {
  engine.features.bar = bar;
  engine.features.beat = beat;
  engine.features.step = step16;
  if (isDropoutBar(bar)) {
    // Dropout: the groove drops out for the bar before the drop; the riser
    // leads into it. (Spec: "dropout de 1 compasso antes de cada drop".)
    if (step16 === 0) {
      scheduleRiser(engine, timeSeconds);
    }
    return;
  }
  if (step16 % 4 === 0) {
    // Four-on-the-floor: kick body + click, and the sidechain duck.
    engine.kick.trigger(timeSeconds);
    engine.click.trigger(timeSeconds);
    engine.kickEnv.trigger(timeSeconds);
    engine.sidechain.duck(timeSeconds);
  }
  if (HAT_PATTERN[step16] === 1) {
    engine.hats.trigger(timeSeconds);
  }
  if (PERC_PATTERN[step16] === 1) {
    engine.perc.trigger(timeSeconds);
  }
  if (step16 === 0) {
    engine.sub.trigger(timeSeconds);
  }
  if (step16 % 2 === 0 && engine.arpeggioRng() < ARPEGGIO_PROBABILITY) {
    const degree = (bar * 8 + step16 / 2) % HARMONIC_MINOR_A_SEMITONES.length;
    const frequency = ARPEGGIO_ROOT_HZ * 2 ** (HARMONIC_MINOR_A_SEMITONES[degree] / 12);
    engine.fm.trigger(timeSeconds, { frequency });
  }
}

function buildEngine(engine) {
  engine.master = engine.ctx.createGain();
  engine.master.gain.value = MASTER_GAIN;
  const compressor = engine.ctx.createDynamicsCompressor(); // tames summed transients
  engine.analyserBands = createAnalyserBands(engine.ctx);
  engine.master.connect(engine.analyserBands.analyser);
  engine.analyserBands.analyser.connect(compressor);
  compressor.connect(engine.ctx.destination);
  engine.sidechain = createSidechain(engine.ctx);
  engine.sidechain.output.connect(engine.master);
  engine.reverb = createReverb(engine.ctx);
  engine.reverb.output.connect(engine.master);
  engine.delay = createDelay(engine.ctx);
  engine.delay.output.connect(engine.master);
  engine.kick = createSubVoice(engine.ctx, { output: engine.master, frequency: KICK_FREQUENCY_HZ, gain: KICK_GAIN, noteSeconds: KICK_NOTE_SECONDS });
  engine.click = createPercussionVoice(engine.ctx, { output: engine.master, gain: CLICK_GAIN, hitSeconds: CLICK_SECONDS });
  engine.hats = createPercussionVoice(engine.ctx, { output: engine.master, gain: HAT_GAIN, hitSeconds: HAT_SECONDS });
  engine.perc = createPercussionVoice(engine.ctx, { output: engine.master, gain: PERC_GAIN, hitSeconds: PERC_SECONDS });
  engine.sub = createSubVoice(engine.ctx, { output: engine.sidechain.input, gain: SUB_GAIN, noteSeconds: SUB_NOTE_SECONDS });
  engine.pad = createPadVoice(engine.ctx, { output: engine.sidechain.input, gain: PAD_GAIN });
  engine.fm = createFmVoice(engine.ctx, { output: engine.master, gain: FM_GAIN, noteSeconds: FM_NOTE_SECONDS });
  engine.fm.output.connect(engine.delay.input); // the arpeggio sends to delay and reverb
  engine.fm.output.connect(engine.reverb.input);
  engine.kickEnv = createKickEnvelope();
  engine.sequencer = createSequencer({
    audioContext: engine.ctx,
    onStep: (bar, beat, step16, timeSeconds) => onStep(engine, bar, beat, step16, timeSeconds),
    swingAmount: SWING_AMOUNT,
  });
  buildRiser(engine);
}

function startEngine(engine) {
  if (engine.ctx === null) {
    engine.ctx = new AudioContext();
    buildEngine(engine);
  }
  if (engine.ctx.state === "suspended") {
    engine.ctx.resume();
  }
  engine.pieceStart = engine.ctx.currentTime;
  engine.pad.start(engine.pieceStart);
  engine.padRunning = true;
  engine.sequencer.start();
}

function stopEngine(engine) {
  if (engine.sequencer !== null) {
    engine.sequencer.stop();
  }
  if (engine.ctx !== null && engine.padRunning) {
    engine.pad.stop(engine.ctx.currentTime);
    engine.padRunning = false;
  }
}

function rebaseEngine(engine, deltaSeconds) {
  engine.pieceStart -= deltaSeconds;
  if (engine.sequencer !== null) {
    engine.sequencer.rebase(deltaSeconds);
  }
}

// Per-frame: reads the analyser bands and the uKick envelope into features, in place.
function updateFrameEngine(engine) {
  if (engine.ctx === null || !engine.sequencer.isRunning()) {
    return;
  }
  const now = engine.ctx.currentTime;
  engine.features.kick = engine.kickEnv.valueAt(now);
  const bands = engine.analyserBands.read();
  engine.features.low = bands.low;
  engine.features.mid = bands.mid;
  engine.features.high = bands.high;
  if (engine.padRunning && now - engine.pieceStart >= TIMING.totalSeconds) {
    engine.pad.stop(now);
    engine.padRunning = false;
  }
}

function disposeEngine(engine) {
  stopEngine(engine);
  if (engine.ctx !== null) {
    engine.ctx.close();
    engine.ctx = null;
  }
}

/**
 * Creates the audio engine. Nothing is built until start() (the AudioContext
 * must be created on a user gesture); before that every method is inert and
 * pieceTime() reports 0.
 * @returns {{
 *   features: object,
 *   start: () => void,
 *   stop: () => void,
 *   pieceTime: () => number,
 *   rebase: (deltaSeconds: number) => void,
 *   updateFrame: () => void,
 *   dispose: () => void
 * }} the engine
 */
export function createAudioEngine() {
  const engine = createEngineState();
  return {
    features: engine.features,
    /** Starts the piece: creates the AudioContext (user gesture), the graph and the sequencer. */
    start: () => startEngine(engine),
    stop: () => stopEngine(engine),
    /** @returns {number} piece time in seconds (0 before start) */
    pieceTime: () => (engine.ctx === null ? 0 : engine.ctx.currentTime - engine.pieceStart),
    /**
     * Shifts the piece clock and the music grid together (skip): the piece
     * jumps forward by delta and the sequencer retimes to the same bar, so
     * the soundtrack stays locked to the timeline (spec story 3).
     * @param {number} deltaSeconds seconds to jump forward
     */
    rebase: (deltaSeconds) => rebaseEngine(engine, deltaSeconds),
    /** Per-frame: reads the analyser bands and the uKick envelope into features, in place. */
    updateFrame: () => updateFrameEngine(engine),
    dispose: () => disposeEngine(engine),
  };
}