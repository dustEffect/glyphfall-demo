/**
 * Every demo-wide constant in one place (contract rule 5): palette, tempo,
 * timeline structure, texture sizes, particle counts and budgets. No magic
 * number may live in a scene, shader, or the app instead of here.
 */

/**
 * The restricted palette (Swiss brutalist). signal is the red used by the
 * data stripes; gold is only used in the fractal context.
 * @type {Readonly<{ paper: string, ink: string, signal: string, gold: string }>}
 */
export const PALETTE = Object.freeze({
  paper: '#e9e4d8',
  ink: '#0d0d0f',
  signal: '#ff3b1f',
  gold: '#d4a74a',
});

/** Tempo in beats per minute (120 BPM per the spec). */
export const BPM = 120;

/** Beats per bar (4/4, so 60 bars at 120 BPM is exactly 120 s). */
export const BEATS_PER_BAR = 4;

/** 16th-note steps per bar (the sequencer's step16 callback). */
export const STEPS_PER_BAR = 16;

/** Total number of bars in the piece (60). */
export const BAR_COUNT = 60;

/** Total duration in seconds (120 = 60 bars at 120 BPM in 4/4). */
export const TOTAL_SECONDS = (BAR_COUNT * BEATS_PER_BAR * 60) / BPM;

/**
 * The bars where the drops land (1-based): the start of acts 2, 3 and 4.
 * @type {readonly number[]}
 */
export const DROP_BARS = Object.freeze([13, 29, 45]);

/** Side length in pixels of each tileable PBR texture set (1024). */
export const PBR_TEXTURE_SIZE = 1024;

/** Side length in pixels of one SDF glyph cell (64). */
export const SDF_GLYPH_SIZE = 64;

/**
 * Cells per atlas row/column: 16x16 = 256 cells, enough for A-Z, 0-9 and
 * the data-stripe symbols.
 */
export const SDF_ATLAS_CELLS = 16;

/** Side length in pixels of the Gray-Scott simulation texture (512). */
export const GRAY_SCOTT_SIZE = 512;

/** Side length in pixels of the Act 4 heightmap plane (1024). */
export const HEIGHTMAP_SIZE = 1024;

/** Edge length in voxels of the 3D noise volume (32^3). */
export const NOISE_VOLUME_SIZE = 32;

/** Number of instanced letters in Act 1 (400). */
export const LETTER_COUNT = 400;

/** Number of attractor particles in Act 3 (500,000). */
export const ATTRACTOR_PARTICLES = 500000;

/** Startup budget in seconds: loading must finish in under 6. */
export const STARTUP_BUDGET_SECONDS = 6;

/** Mean frame time in ms above which the render scale lowers (22). */
export const FRAME_TIME_LOWER_MS = 22;

/** Window in ms the high frame time must hold for a scale-down (1000). */
export const FRAME_TIME_LOWER_WINDOW_MS = 1000;

/** Mean frame time in ms below which the render scale raises (14). */
export const FRAME_TIME_RAISE_MS = 14;

/** Window in ms the low frame time must hold for a scale-up (3000). */
export const FRAME_TIME_RAISE_WINDOW_MS = 3000;

/** Lowest allowed render scale (0.6). */
export const RENDER_SCALE_MIN = 0.6;

/** Render scale step per adjustment (0.1). */
export const RENDER_SCALE_STEP = 0.1;

/** Pixel ratio cap: Math.min(devicePixelRatio, 2). */
export const PIXEL_RATIO_MAX = 2;

/** frameMeanLuma acceptance floor: below 0.02 the screen counts as black. */
export const LUMA_FLOOR = 0.02;

/** Luma readback size, in texels (16x9). */
export const LUMA_READBACK_WIDTH = 16;
export const LUMA_READBACK_HEIGHT = 9;

/** Draw-call acceptance ceiling: the report must stay under 50. */
export const MAX_DRAW_CALLS = 50;

/** AnalyserNode FFT size (2048). */
export const FFT_SIZE = 2048;

/** AnalyserNode time constant (0.8). */
export const ANALYSER_SMOOTHING = 0.8;

/** Low band edges in Hz, [20, 150). */
export const BAND_LOW_HZ = Object.freeze([20, 150]);

/** Mid band edges in Hz, [150, 2000). */
export const BAND_MID_HZ = Object.freeze([150, 2000]);

/** High band edges in Hz, [2000, 12000). */
export const BAND_HIGH_HZ = Object.freeze([2000, 12000]);

/** uKick exponential-decay time constant in seconds (~0.25). */
export const U_KICK_DECAY_SECONDS = 0.25;

/** Sequencer timer interval in ms (25 ms lookahead scheduling). */
export const SEQUENCER_LOOKAHEAD_MS = 25;

/** Lookahead window in ms the sequencer keeps scheduled (100). */
export const SEQUENCER_WINDOW_MS = 100;

/** Bloom threshold (~0.85, so only the hot spots bloom). */
export const BLOOM_THRESHOLD = 0.85;

/** Neutral bloom strength (0.5): the band-driven value orbits this base, inside the contract's 0.4-0.7 band. */
export const BLOOM_STRENGTH = 0.5;

/** Bloom strength floor (0.4): the band-driven value is clamped up to it. */
export const BLOOM_STRENGTH_MIN = 0.4;

/** Bloom strength ceiling (0.7): the band-driven value is clamped down to it. */
export const BLOOM_STRENGTH_MAX = 0.7;

/** Pull the high band applies to the bloom strength around its neutral base (0.4). */
export const BLOOM_BAND_SPAN = 0.4;

/** Bloom radius (0.4). */
export const BLOOM_RADIUS = 0.4;

/** uKick level above which scanlines and glitch displacement run (0.8). */
export const GLITCH_KICK_THRESHOLD = 0.8;

/** Raymarch step cap in the Mandelbulb pass (90). */
export const RAYMARCH_MAX_STEPS = 90;

/** Gray-Scott iterations per frame (12). */
export const GRAY_SCOTT_ITERATIONS = 12;

/** Act 3 trail fade per frame in the ping-pong accumulation (0.96). */
export const TRAIL_FADE = 0.96;

/** Act 1 letter collision restitution (0.3). */
export const LETTER_RESTITUTION = 0.3;

/** Debug surface and luma readback update interval in ms (1x/s). */
export const DEBUG_INTERVAL_MS = 1000;
