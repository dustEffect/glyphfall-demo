// Central configuration: every constant the demo needs. No magic
// numbers live outside this module (GLSL uses named #defines).

export const SEED = 1337;

export const BPM = 128;
export const TOTAL_BARS = 64;
export const BARS_PER_CHORD = 2;
export const SWING = 0.18;

export const PALETTE = {
  concreteDark: 0x1b1c1e,
  concreteLight: 0x8a8780,
  amber: 0xff9b2f,
  coldBlue: 0x7fd0ff,
  rust: 0xb5451b,
  dust: 0xd8c9a8,
};

export const TEXTURE_SIZE = 1024;
export const PARTICLE_SIZE = 1024;
export const PARTICLE_FALLBACK_SIZE = 512;
export const PILLAR_COUNT = 240;
export const VAULT_COUNT = 16;
export const MONOLITH_COUNT = 24;
export const SPARK_COUNT = 20000;

export const NAVE_RADIUS = 42;
export const PILLAR_HEIGHT = 26;
export const GROUND_SIZE = 240;

export const BLOOM = { threshold: 0.85, strength: 0.55, radius: 0.4 };
export const RAYMARCH_STEPS = 80;
export const RAYMARCH_SHADOW_STEPS = 16;
export const RAYMARCH_AO_STEPS = 5;
export const GODRAY_SAMPLES = 48;

// Acts are data: startBar inclusive, endBar exclusive. Drops fall on
// every act start after the first. Camera paths are point lists;
// scenes build curves from them and never hard-code bars or seconds.
export const ACTS = [
  { id: 'nave', label: 'Act 1 - Nave', startBar: 1, endBar: 17, scene: 'nave', transition: 'none', camera: 'dolly' },
  { id: 'river', label: 'Act 2 - Dissolution', startBar: 17, endBar: 33, scene: 'river', transition: 'noise', camera: 'orbit' },
  { id: 'core', label: 'Act 3 - Core', startBar: 33, endBar: 49, scene: 'core', transition: 'iris', camera: 'flythrough' },
  { id: 'title', label: 'Act 4 - Reconstruction', startBar: 49, endBar: 65, scene: 'title', transition: 'noise', camera: 'pullback' },
];

// [x, y, z] points for each camera path, in world units.
export const CAMERA_PATHS = {
  dolly: [[0, 14, 44], [-6, 15, 32], [5, 16, 20], [-5, 17, 8], [4, 18, -6], [0, 19, -20], [-4, 20, -34]],
  lookAhead: [[0, 15, 36], [-6, 16, 24], [5, 17, 12], [-5, 18, 0], [4, 19, -14], [0, 20, -28], [-4, 21, -42]],
  orbit: [[0, 10, 38], [30, 9, 18], [34, 8, -18], [0, 7, -30], [-34, 8, -18], [-30, 9, 18]],
  pullback: [[0, 6, 18], [0, 7, 26], [0, 9, 36], [0, 12, 48]],
  flythrough: [[0, 0, 14], [2, 1, 7], [-1, -1, 0], [1, 1, -7], [0, 0, -13]],
};

export const TEXT_TARGET = { width: 18, height: 6, word: 'SEDIMENT' };
export const FOG = { density: 0.012, height: 6 };
export const KICK_DECAY_SECONDS = 0.25;
export const MIN_RENDER_SCALE = 0.6;
export const MAX_PIXEL_RATIO = 2;
