// All constants for the demo. No magic numbers elsewhere.
// Palette, BPM, sizes, counts, budgets.

export const PALETTE = {
  abyss: "#020b14",      // deep background
  abyssMid: "#06304a",  // mid background
  biolume: "#1de9b6",   // bioluminescence
  magenta: "#ff3d9a",   // accent
  surfaceLight: "#9fe8ff", // surface light
  fissure: "#5a0a1c",   // fissure wall
  fissureCore: "#ff6a1a", // fissure core
};

export const BPM = 140;
export const BARS = 70; // 120 s total
export const TOTAL_SECONDS = 120;
export const SECONDS_PER_BEAT = 60 / BPM;
export const SECONDS_PER_BAR = 4 * SECONDS_PER_BEAT;

export const SCENE_DEPTH = 60;      // world depth of the ocean column (units)
export const CAMERA_WIDE = 55;       // act 1 start FOV
export const CAMERA_WIDE_END = 70;  // act 1 end FOV

export const COUNTS = {
  fish: 4096,
  kelp: 3000,
  medusae: 12,
  tentaclesPerMedusa: 40,
  tentacleSegments: 12,
  snowParticles: 200000,
  smokeParticles: 500000,
  textConvergenceStartBar: 65, // convergence of snow to "ABYSS" near the end
};

export const TEXTURE_SIZE = 1024;      // PBR textures
export const GRAY_SCOTT_SIZE = 256;    // coral reaction-diffusion grid
export const GRAY_SCOTT_ITERATIONS = 800; // at load
export const NORMAL_NORMALS = 1024;
export const LUT_SIZE = 256;           // translucency LUT 1D
export const VOLUME_NOISE_SIZE = 32;   // Data3DTexture

export const PARTICLE_LIMIT_BYTES = 512 * 1024 * 1024; // budget for particle buffers

export const POST = {
  bloomThreshold: 0.85,
  bloomStrength: 0.30,
  bloomRadius: 0.4,
  minRenderScale: 0.6,
  startRenderScale: 1.0,
  frameTimeSlowMs: 22,
  frameTimeFastMs: 14,
  slowSustainMs: 1000,
  fastSustainMs: 3000,
};

export const AUDIO = {
  lookaheadMs: 25,
  horizonMs: 100,
  reverbSeconds: 2.5,
  delayFeedback: 0.35,
  delayTimeMs: 350,
  lowBandRange: [20, 150],
  midBandRange: [150, 2000],
  highBandRange: [2000, 12000],
  analyserFftSize: 2048,
  analyserSmoothing: 0.8,
  kickDecaySeconds: 0.25,
};

export const FX = {
  grain: 0.06,
  vignette: 0.45,
  chromaticAberration: 0.0035, // radial px per unit of kick
  scanlineThreshold: 0.8,      // kick above this -> scanlines/glitch
  glitchMax: 0.012,
};

export const SEED = 1337;

// Names of acts registered in scenes/index.js, in timeline order.
export const SCENE_IDS = ["descent", "reef", "medusa", "fissure"];
