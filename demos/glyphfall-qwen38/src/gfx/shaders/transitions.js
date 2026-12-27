/**
 * The scene transition shaders (ticket T11): one full-screen vertex stage
 * and three fragment stages, all mixing scene A (tA) and scene B (tB) in a
 * target - never a hard cut, never a fade to black. The stages compose no
 * shared chunks (rule 6: nothing is duplicated, nothing is missing).
 *
 * grayscott-mask (1 -> 2): the mask is the live Gray-Scott state texture
 * (u = feed in red, v = pattern in green), so the ink spreads across the
 * screen following the reaction-diffusion pattern.
 *
 * sdf-glyph-wipe (3 -> 4): a grid of SDF glyphs from the act-1 atlas grows
 * from the center out; per-cell distance and glyph index arrive as uniform
 * arrays built by the pure layout in src/app/transitions.js.
 *
 * target-mix (2 -> 3): the simple crossfade the timeline still names;
 * kept data-driven so every act boundary stays a soft mix.
 *
 * The mix math mirrors the pure functions in src/app/transitions.js
 * (grayScottMask, wipeGlyphGrown, mixFactor), which node:test pins.
 */

/** Wipe grid columns (tuning constant of this module, like the pass constants). */
export const WIPE_COLS = 8;

/** Wipe grid rows. */
export const WIPE_ROWS = 5;

/** Wipe grid cell count: the uniform array length the GLSL needs at compile time. */
export const WIPE_CELLS = WIPE_COLS * WIPE_ROWS;

/**
 * The shared full-screen quad vertex stage: the same uv passthrough every
 * other full-screen stage in the demo uses.
 */
export const transitionVert = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

// The tuning constants are named here (contract rule 5): the config module
// is frozen for this ticket, so the stage owns its look, mirrored 1:1 by
// the pure functions in src/app/transitions.js.
const MASK_LOW = 0.15; // the act-4 pattern threshold band, low edge
const MASK_HIGH = 0.4; // the act-4 pattern threshold band, high edge
const COMPLETE_AT = 0.75; // the mix is guaranteed complete by this fraction
const STAGGER = 0.5; // farthest wipe glyph starts at half the window
const WIPE_EDGE = 0.015; // fixed AA edge on the glyph contour (no fwidth needed)

/**
 * Act 1 -> Act 2: ink spread by the live Gray-Scott state.
 */
export const grayscottMaskFrag = /* glsl */ `
uniform sampler2D tA;
uniform sampler2D tB;
uniform sampler2D uState;
uniform float uProgress;
varying vec2 vUv;

const float MASK_LOW = ${MASK_LOW};
const float MASK_HIGH = ${MASK_HIGH};
const float COMPLETE_AT = ${COMPLETE_AT};

void main() {
  vec2 uv = vUv;
  // v (green) is the pattern channel; u (red) is the decaying feed.
  float ink = smoothstep(MASK_LOW, MASK_HIGH, texture2D(uState, uv).g);
  float mask = ink * clamp(uProgress / COMPLETE_AT, 0.0, 1.0);
  float blend = max(mask, smoothstep(COMPLETE_AT, 1.0, uProgress));
  vec3 colorA = texture2D(tA, uv).rgb;
  vec3 colorB = texture2D(tB, uv).rgb;
  gl_FragColor = vec4(mix(colorA, colorB, blend), 1.0);
}
`;

/**
 * Act 3 -> Act 4: a grid of SDF glyphs expanding from the center.
 */
export const glyphWipeFrag = /* glsl */ `
uniform sampler2D tA;
uniform sampler2D tB;
uniform sampler2D uAtlas;
uniform float uProgress;
uniform float uAtlasCells;
uniform float uCols;
uniform float uRows;
uniform float uCellDistance[${WIPE_CELLS}];
uniform float uCellGlyph[${WIPE_CELLS}];
varying vec2 vUv;

const float STAGGER = ${STAGGER};
const float COMPLETE_AT = ${COMPLETE_AT};
const float WIPE_EDGE = ${WIPE_EDGE};

void main() {
  vec2 uv = vUv;
  float col = floor(uv.x * uCols);
  float row = floor(uv.y * uRows);
  int index = int(row * uCols + col + 0.5);
  // The cell glyph grows from its center as the window opens: nearer
  // cells start earlier, the farthest only at the stagger point.
  float grown = clamp((uProgress - uCellDistance[index] * STAGGER) / (1.0 - STAGGER), 0.0, 1.0);
  float coverage = 0.0;
  if (grown > 0.0) {
    // Scale the cell space by 1/grown: the glyph is sampled smaller and
    // its distance field scales back, so it expands from the cell center.
    // (sampleUv, not sample: 'sample' is reserved in GLSL ES 3.00.)
    vec2 local = vec2(fract(uv.x * uCols), fract(uv.y * uRows));
    vec2 sampleUv = (local - 0.5) / grown + 0.5;
    // Outside the own cell the sample would read a neighbor glyph; the
    // guard keeps the bleed at zero exactly.
    if (sampleUv.x >= 0.0 && sampleUv.x <= 1.0 && sampleUv.y >= 0.0 && sampleUv.y <= 1.0) {
      vec2 glyphCell = vec2(mod(uCellGlyph[index], uAtlasCells), floor(uCellGlyph[index] / uAtlasCells));
      vec2 atlasUv = (glyphCell + vec2(sampleUv.x, 1.0 - sampleUv.y)) / uAtlasCells;
      float distance = texture2D(uAtlas, atlasUv).r;
      coverage = smoothstep(0.5 + WIPE_EDGE, 0.5 - WIPE_EDGE, distance);
    }
  }
  float blend = max(coverage, smoothstep(COMPLETE_AT, 1.0, uProgress));
  vec3 colorA = texture2D(tA, uv).rgb;
  vec3 colorB = texture2D(tB, uv).rgb;
  gl_FragColor = vec4(mix(colorA, colorB, blend), 1.0);
}
`;

/**
 * Act 2 -> Act 3: the simple target mix (crossfade).
 */
export const targetMixFrag = /* glsl */ `
uniform sampler2D tA;
uniform sampler2D tB;
uniform float uProgress;
varying vec2 vUv;

void main() {
  vec2 uv = vUv;
  float blend = smoothstep(0.0, 1.0, uProgress);
  vec3 colorA = texture2D(tA, uv).rgb;
  vec3 colorB = texture2D(tB, uv).rgb;
  gl_FragColor = vec4(mix(colorA, colorB, blend), 1.0);
}
`;
