// Act-to-act transition shaders (C:16, S:27): Gray-Scott ink spread, 3D-noise dissolve with a
// chromatic edge, and an SDF glyph-grid wipe from the centre. Never a cut, never via black.
import { hashChunk } from './hash.js';
import { glyphAtlasChunk } from './sdf.js';

/**
 * Shared head of the three transitions: uniforms and `revealAmount`, which maps a field value
 * (0..1, higher reveals first) and the progress to 0..1 of scene B. At progress 0 nothing is
 * revealed and at progress 1 everything is, whatever the field, so A and B are always blended,
 * never cut. Needs the define EDGE_WIDTH (float).
 */
const transitionHead = /* glsl */ `
varying vec2 vUv;
uniform sampler2D uSourceA;
uniform sampler2D uSourceB;
uniform float uProgress;
uniform float uTime;
uniform float uAspect;

const float EDGE_BAND_PEAK = 4.0;

float cornerDistance() {
  return 0.5 * length(vec2(uAspect, 1.0));
}

float revealThreshold(float progress) {
  return 1.0 - progress * (1.0 + EDGE_WIDTH);
}

float revealAmount(float field, float progress) {
  float threshold = revealThreshold(progress);
  return smoothstep(threshold, threshold + EDGE_WIDTH, field);
}

float edgeBand(float reveal) {
  return reveal * (1.0 - reveal) * EDGE_BAND_PEAK;
}
`;

/**
 * 1 -> 2 (S:27, the hero moment): the ink spreads across the screen following the live
 * Gray-Scott catalyst v (green of uGrayScott): a radial front from the centre guarantees the
 * whole screen is covered by the end, and cells with catalyst run ahead of it by up to
 * PATTERN_LEAD, so the ink creeps along the reaction-diffusion pattern. The front is drawn in ink.
 * Needs EDGE_WIDTH, INK_COLOR (vec3, linear). Extra uniform: uGrayScott.
 * @type {string}
 */
export const inkSpreadFragment = /* glsl */ `
${transitionHead}
uniform sampler2D uGrayScott;

const float CATALYST_PEAK = 0.35;
const float PATTERN_LEAD = 0.5;
const float INK_EDGE_OPACITY = 0.85;

void main() {
  float catalyst = clamp(texture2D(uGrayScott, vUv).g / CATALYST_PEAK, 0.0, 1.0);
  vec2 centered = (vUv - 0.5) * vec2(uAspect, 1.0);
  float nearCenter = 1.0 - clamp(length(centered) / cornerDistance(), 0.0, 1.0);
  float field = clamp(nearCenter + PATTERN_LEAD * catalyst, 0.0, 1.0);
  float reveal = revealAmount(field, uProgress);
  vec3 blended = mix(texture2D(uSourceA, vUv).rgb, texture2D(uSourceB, vUv).rgb, reveal);
  gl_FragColor = vec4(mix(blended, INK_COLOR, edgeBand(reveal) * INK_EDGE_OPACITY), 1.0);
}
`;

/**
 * 2 -> 3: threshold dissolve over a slowly drifting slice of the 3D noise volume; each colour
 * channel crosses the threshold at a slightly different field value, so the front is a
 * chromatic fringe.
 * Needs EDGE_WIDTH, DISSOLVE_NOISE_SCALE (float). Extra uniform: uNoiseVolume (sampler3D).
 * @type {string}
 */
export const noiseDissolveFragment = /* glsl */ `
${transitionHead}
uniform highp sampler3D uNoiseVolume;

const float SLICE_DRIFT_PER_SECOND = 0.04;
const float CHROMATIC_SPLIT = 0.6;

void main() {
  vec2 noiseUv = vUv * vec2(uAspect, 1.0) * DISSOLVE_NOISE_SCALE;
  float field = texture(uNoiseVolume, vec3(noiseUv, uTime * SLICE_DRIFT_PER_SECOND)).r;
  float split = EDGE_WIDTH * CHROMATIC_SPLIT;
  vec3 reveal = vec3(revealAmount(clamp(field + split, 0.0, 1.0), uProgress), revealAmount(field, uProgress),
    revealAmount(clamp(field - split, 0.0, 1.0), uProgress));
  vec3 colorA = texture2D(uSourceA, vUv).rgb;
  vec3 colorB = texture2D(uSourceB, vUv).rgb;
  gl_FragColor = vec4(mix(colorA, colorB, reveal), 1.0);
}
`;

/**
 * 3 -> 4 (S:27): a square grid of glyphs over the screen; each cell shows a hashed glyph whose
 * SDF grows from the outline until it fills its cell, cells near the centre first (the delay grows with the distance to the centre, corners last). The growing
 * glyph edges glow in the signal colour.
 * Needs EDGE_WIDTH, GLYPH_WIPE_CELLS (cells across the height), GLYPH_COUNT (floats),
 * SIGNAL_COLOR (vec3, linear). Extra uniforms: uSdfAtlas, uAtlasGrid (columns, rows).
 * @type {string}
 */
export const glyphWipeFragment = /* glsl */ `
${hashChunk}
${glyphAtlasChunk}
${transitionHead}
uniform sampler2D uSdfAtlas;
uniform vec2 uAtlasGrid;

const float CENTER_DELAY_SPREAD = 1.5;
const float SIGNAL_EDGE_GAIN = 1.5;

void main() {
  vec2 gridPoint = (vUv - 0.5) * vec2(uAspect, 1.0) * GLYPH_WIPE_CELLS;
  vec2 cell = floor(gridPoint);
  vec2 cellCenter = (cell + 0.5) / GLYPH_WIPE_CELLS;
  float delay = clamp(length(cellCenter) / cornerDistance(), 0.0, 1.0);
  float cellProgress = clamp(uProgress * (1.0 + CENTER_DELAY_SPREAD) - delay * CENTER_DELAY_SPREAD, 0.0, 1.0);
  float glyph = floor(hash21(cell) * GLYPH_COUNT);
  float field = texture2D(uSdfAtlas, glyphAtlasUv(glyph, fract(gridPoint), uAtlasGrid)).r;
  float reveal = revealAmount(field, cellProgress);
  vec3 blended = mix(texture2D(uSourceA, vUv).rgb, texture2D(uSourceB, vUv).rgb, reveal);
  gl_FragColor = vec4(blended + SIGNAL_COLOR * edgeBand(reveal) * SIGNAL_EDGE_GAIN, 1.0);
}
`;
