// Central constants: palette, timeline geometry, act/bar map, acceptance numbers.
// Pure data: imports nothing; no randomness is defined or implied here.

/** Restricted palette (spec: no neon). Gold is reserved for fractals. */
export const PALETTE = {
  paper: "#e9e4d8",
  ink: "#0d0d0f",
  signal: "#ff3b1f",
  gold: "#d4a74a",
};

/** Timeline geometry: 120 BPM, 60 bars = 120 s. Bars are 1-based and inclusive. */
export const TIMING = {
  bpm: 120,
  beatsPerBar: 4,
  stepsPerBar: 16,
  totalBars: 60,
  secondsPerBar: 2, // 4 beats at 120 BPM
  totalSeconds: 120,
};

/**
 * Act order and bar map. This is the bar map only: scene wiring, transitions
 * and camera paths live in the timeline data (core/timeline.js), which builds
 * on these bars.
 */
export const ACTS = [
  { id: 1, name: "kinetic-typography", startBar: 1, endBar: 12 },
  { id: 2, name: "mandelbulb", startBar: 13, endBar: 28 },
  { id: 3, name: "attractors", startBar: 29, endBar: 44 },
  { id: 4, name: "living-skin", startBar: 45, endBar: 60 },
];

/** Drop bars: first bar of every act except the first (derived, never duplicated). */
export const DROP_BARS = ACTS.slice(1).map((act) => act.startBar);

/**
 * Acceptance numbers, verified through __DEMO__.counts and the test suite.
 * Particles may auto-reduce under pressure (with a warning); the rest are hard.
 */
export const ACCEPTANCE = {
  minInstances: 400,
  minParticles: 500000,
  minPbrTextureSets: 3,
  simulationStages: 4,
  maxDrawCalls: 50, // exclusive bound: draw calls must stay strictly below
  targetWidth: 1280,
  targetHeight: 720,
  minTestFiles: 6,
  minAssertions: 30,
};