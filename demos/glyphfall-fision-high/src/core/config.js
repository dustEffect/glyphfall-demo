// Every tunable number of GLYPHFALL in one frozen, pure data module (C:56). The per-scene sections
// live in sceneConfig.js (to keep files <= 300 lines) and are merged here; import only `config`.
// Act bars are not here: they are timeline data in src/core/timeline.js (C:55).
import { sceneConfig } from './sceneConfig.js';

/**
 * Freezes an object and every object reachable from it, so no module can mutate
 * shared tuning at runtime (C:53: no mutable global state).
 * @template T
 * @param {T} value
 * @returns {Readonly<T>}
 */
function deepFreeze(value) {
  for (const child of Object.values(value)) {
    if (child !== null && typeof child === 'object') deepFreeze(child);
  }
  return Object.freeze(value);
}

/**
 * Tuning for the whole demo. Units are in the key name or the comment:
 * seconds, bars (1-based), Hz, milliseconds, pixels, world units.
 * @type {Readonly<Record<string, any>>}
 */
export const config = deepFreeze({
  /** Root seed of the mulberry32 prng; every stream is derived from it. */
  seed: 0x9e3779b9,

  music: {
    bpm: 120,
    beatsPerBar: 4,
    stepsPerBeat: 4,
    totalBars: 60,
    /** A1 as MIDI note: the sub plays here, the rest of the scale is built on it. */
    rootMidi: 33,
    /** A harmonic minor, semitones above the root. */
    scaleIntervals: [0, 2, 3, 5, 7, 8, 11],
    /** Share of a 16th step that odd steps are delayed by (0 = straight). */
    swing: 0.12,
    /** Chance that an arp step sounds, evaluated per step with the seeded prng. */
    arpProbability: 0.62,
    /** Arp range in scale degrees above the root octave. */
    arpDegreeSpan: 10,
    /** Octave offset of the arp and bells above the sub. */
    arpOctaveOffset: 3,
    masterGain: 0.8,
  },

  rhythm: {
    hats: { pulses: 7, steps: 16 },
    percussion: { pulses: 5, steps: 16 },
    /** Steps of a bar where the kick sounds: four on the floor. */
    kickSteps: [0, 4, 8, 12],
  },

  synth: {
    /** FM modulator to carrier frequency ratio (S:33). */
    fmRatio: 3.5,
    fmIndexPeak: 6,
    fmIndexDecaySeconds: 0.18,
    pluckDecaySeconds: 0.3,
    bellDecaySeconds: 1.6,
    subDecaySeconds: 0.45,
    kickStartHz: 150,
    kickEndHz: 42,
    kickPitchDropSeconds: 0.08,
    kickDecaySeconds: 0.32,
    noiseHitDecaySeconds: 0.05,
    hatHighpassHz: 7000,
    percBandpassHz: 1800,
    padOctaves: 3,
    /** Length of one quasi-Shepard crossfade cycle, in bars. */
    padCycleBars: 8,
    padGain: 0.18,
    dropoutBars: 1,
    riserStartHz: 300,
    riserEndHz: 9000,
    noiseBufferSeconds: 1,
    /** Peak gain of each voice in the mix. */
    mix: { kick: 0.9, sub: 0.45, pluck: 0.16, bell: 0.1, hat: 0.12, perc: 0.2, riser: 0.22 },
    /** Resonance (Q) of the hat highpass, the percussion bandpass and the riser sweep. */
    filterQ: { hat: 1, perc: 6, riser: 4 },
    /** Percussion decay as a multiple of noiseHitDecaySeconds (it rings longer than hats). */
    percDecayScale: 2.5,
    /** Bell FM index decay as a share of bellDecaySeconds (slower than the pluck's). */
    bellIndexDecayShare: 0.5,
    /** The pad's lowest octave sits this many octaves above the sub root. */
    padBaseOctave: 2,
  },

  effects: {
    reverbSeconds: 2.8,
    reverbDecayPower: 3,
    reverbSend: 0.28,
    delayBeats: 0.75,
    delayFeedback: 0.38,
    delayFilterHz: 2400,
    delaySend: 0.2,
    /** Gain the kick ducks bass and pad to, and how fast they recover. */
    sidechainFloor: 0.35,
    sidechainReleaseSeconds: 0.22,
  },

  scheduler: {
    timerIntervalMs: 25,
    lookaheadSeconds: 0.1,
  },

  kick: {
    /** Decay of the shared uKick envelope (C:12). */
    decaySeconds: 0.25,
  },

  analyser: {
    fftSize: 2048,
    smoothing: 0.8,
    bandsHz: {
      low: [20, 150],
      mid: [150, 2000],
      high: [2000, 12000],
    },
    /** Rolling max falls by this factor per second, so gain adapts to quiet parts. */
    autoGainDecayPerSecond: 0.5,
    /** Smallest rolling max, so silence does not amplify the noise floor to 1. */
    autoGainFloor: 0.02,
  },

  post: {
    bloom: { threshold: 0.85, strengthMin: 0.4, strengthMax: 0.7, radius: 0.4 },
    chromaticAberrationMax: 0.006,
    vignetteStrength: 0.35,
    grainStrength: 0.045,
    glitch: { kickThreshold: 0.8, blockRows: 24, maxShift: 0.04, scanlineDensity: 720 },
    exposure: 1,
  },

  transitions: {
    /** Length of every act-to-act blend, in bars from the new act start. */
    durationBars: 1,
    edgeWidth: 0.06,
    glyphWipeCells: 18,
    dissolveNoiseScale: 2.5,
  },

  scaler: {
    slowFrameMs: 22,
    slowWindowSeconds: 1,
    fastFrameMs: 14,
    fastWindowSeconds: 3,
    step: 0.1,
    minScale: 0.6,
    maxScale: 1,
    maxPixelRatio: 2,
  },

  budgets: {
    maxDrawCalls: 50,
    startupSeconds: 6,
    /** The loading yield waits for requestAnimationFrame or this many ms, whichever is first (C:22). */
    yieldTimeoutMs: 50,
    targetFps: 60,
    referenceWidth: 1280,
    referenceHeight: 720,
  },

  debug: {
    reportIntervalSeconds: 1,
    lumaWidth: 16,
    lumaHeight: 9,
    /** Lowest frameMeanLuma that is not treated as a black screen (C:88). */
    blackScreenLuma: 0.02,
  },

  hud: {
    title: 'GLYPHFALL',
    scrollerText: 'GLYPHFALL  -  TYPE MEETS MATH  -  A HARMONIC MINOR  -  120 BPM  -  ',
    scrollerSpeedPixelsPerSecond: 90,
    scrollerWaveAmplitudePixels: 6,
    scrollerWaveLength: 0.03,
    scrollerFontPixels: 14,
  },

  palette: {
    paper: '#e9e4d8',
    ink: '#0d0d0f',
    signal: '#ff3b1f',
    gold: '#d4a74a',
  },

  /** Cosine palette a + b*cos(2*pi*(c*t + d)) for the orbit-trap LUT, warm and gold. */
  cosinePalette: {
    offset: [0.52, 0.43, 0.3],
    amplitude: [0.42, 0.34, 0.24],
    frequency: [1, 1, 1],
    phase: [0, 0.08, 0.2],
  },

  textures: {
    pbrSize: 1024,
    /** Size used if the 6 s startup budget fails in the browser check (SPEC.md). */
    pbrFallbackSize: 512,
    noiseVolumeSize: 32,
    paletteLutSize: 256,
    noisePeriod: 8,
    noiseOctaves: 5,
    normalStrength: 2.5,
    paperFiberStretch: 6,
    paperCreaseCount: 4,
    dataStripeRows: 32,
    dataStripeColumns: 32,
    dataStripeFill: 0.45,
  },

  glyphs: {
    /** A-Z, 0-9 and the symbols SPEC.md fixes. */
    characters: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789+-*/=<>#',
    gridColumns: 5,
    gridRows: 7,
    sdfSize: 64,
    /** Distance in SDF pixels that maps to the full 0..1 range of the atlas. */
    sdfSpreadPixels: 8,
    cellWorldSize: 0.12,
    extrudeDepth: 0.18,
    bevelSize: 0.015,
    bevelSegments: 2,
  },

  ...sceneConfig,
});
