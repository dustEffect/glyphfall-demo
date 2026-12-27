// Shaders of tools/preview.html: an asset test pattern that uses every shared chunk (so a GLSL
// error in any chunk shows in the preview report) and the plain display pass (ACES, no post).
import { Color } from 'three';
import { config } from '../../core/config.js';
import { defineBlock } from './defines.js';
import { hashChunk } from './hash.js';
import { noiseChunk } from './noise.js';
import { cosinePaletteChunk } from './palette.js';
import { glyphAtlasChunk, sdfChunk } from './sdf.js';
import { acesChunk } from './tonemap.js';

/**
 * Test pattern in a 3x2 grid: lit paper, iron and signal sets (emissive above 1 for HDR),
 * an SDF glyph over smooth-min blobs, a noise-volume slice against fbm3, and the palette LUT
 * against cosinePalette. Prepend previewPatternDefines().
 * @type {string}
 */
export const previewPatternFragment = /* glsl */ `
${hashChunk}
${noiseChunk}
${cosinePaletteChunk}
${sdfChunk}
${glyphAtlasChunk}

const vec2 PANEL_GRID = vec2(3.0, 2.0);
const float TILE_REPEAT = 2.0;
const float DRIFT_PER_SECOND = 0.03;
const vec3 LIGHT_DIRECTION = vec3(0.45, 0.55, 0.7);
const float AMBIENT = 0.25;
const float EMISSIVE_GAIN = 3.0;
const float BLOB_RADIUS = 0.18;
const float BLOB_BLEND = 0.12;
const float SLICE_PER_SECOND = 0.05;
const float NOISE_SCALE = 4.0;
const int NOISE_OCTAVES = 4;
const float GRAIN = 0.03;

varying vec2 vUv;
uniform sampler2D uPaperAlbedo;
uniform sampler2D uPaperNormal;
uniform sampler2D uIronAlbedo;
uniform sampler2D uIronNormal;
uniform sampler2D uSignalAlbedo;
uniform sampler2D uSignalNormal;
uniform sampler2D uSignalEmissive;
uniform sampler2D uSdfAtlas;
uniform vec2 uAtlasGrid;
uniform float uGlyphIndex;
uniform highp sampler3D uNoiseVolume;
uniform sampler2D uPaletteLut;
uniform float uTime;
uniform float uKick;
uniform float uHigh;

vec3 litSurface(sampler2D albedoMap, sampler2D normalMap, vec2 uv) {
  vec3 normal = normalize(texture2D(normalMap, uv).xyz * 2.0 - 1.0);
  float diffuse = max(dot(normal, normalize(LIGHT_DIRECTION)), 0.0);
  return texture2D(albedoMap, uv).rgb * (AMBIENT + diffuse);
}

vec3 glyphPanel(vec2 local) {
  vec2 centered = local - 0.5;
  float blobs = smin(length(centered - vec2(BLOB_RADIUS, 0.0)) - BLOB_RADIUS,
    length(centered + vec2(BLOB_RADIUS, 0.0)) - BLOB_RADIUS * (1.0 + uKick), BLOB_BLEND);
  float inBlobs = 1.0 - step(0.0, smax(blobs, sdBox2(centered, vec2(0.5 - BLOB_BLEND)), BLOB_BLEND));
  vec3 ground = mix(PAPER_COLOR, INK_COLOR, inBlobs);
  float glyph = glyphCoverage(uSdfAtlas, uGlyphIndex, local, uAtlasGrid);
  return mix(ground, mix(INK_COLOR, PAPER_COLOR, inBlobs), glyph);
}

vec3 noisePanel(vec2 local) {
  float volume = texture(uNoiseVolume, vec3(local, uTime * SLICE_PER_SECOND)).r;
  float fractal = fbm3(vec3(local * NOISE_SCALE, uTime * SLICE_PER_SECOND), NOISE_OCTAVES) * 0.5 + 0.5;
  return vec3(local.y > 0.5 ? volume : fractal);
}

vec3 palettePanel(vec2 local) {
  vec3 lut = texture2D(uPaletteLut, vec2(local.x, 0.5)).rgb;
  vec3 exact = cosinePalette(local.x, PALETTE_OFFSET, PALETTE_AMPLITUDE, PALETTE_FREQUENCY, PALETTE_PHASE);
  return local.y > 0.5 ? lut : exact;
}

void main() {
  vec2 panel = floor(vUv * PANEL_GRID);
  vec2 local = fract(vUv * PANEL_GRID);
  float index = panel.x + (PANEL_GRID.y - 1.0 - panel.y) * PANEL_GRID.x;
  vec2 tileUv = local * TILE_REPEAT + vec2(uTime * DRIFT_PER_SECOND, 0.0);
  vec3 color;
  if (index < 0.5) color = litSurface(uPaperAlbedo, uPaperNormal, tileUv);
  else if (index < 1.5) color = litSurface(uIronAlbedo, uIronNormal, tileUv);
  else if (index < 2.5) color = litSurface(uSignalAlbedo, uSignalNormal, tileUv)
    + texture2D(uSignalEmissive, tileUv).rgb * EMISSIVE_GAIN * (0.5 + uHigh);
  else if (index < 3.5) color = glyphPanel(local);
  else if (index < 4.5) color = noisePanel(local);
  else color = palettePanel(local);
  color += (hash21(gl_FragCoord.xy + uTime) - 0.5) * GRAIN;
  gl_FragColor = vec4(color, 1.0);
}
`;

/**
 * Defines previewPatternFragment needs: paper and ink in linear light, the cosine palette vectors.
 * @returns {string} GLSL #define block (defineBlock).
 */
export function previewPatternDefines() {
  const { offset, amplitude, frequency, phase } = config.cosinePalette;
  return defineBlock({
    PAPER_COLOR: new Color(config.palette.paper).toArray(),
    INK_COLOR: new Color(config.palette.ink).toArray(),
    PALETTE_OFFSET: offset, PALETTE_AMPLITUDE: amplitude, PALETTE_FREQUENCY: frequency, PALETTE_PHASE: phase,
  });
}

/**
 * Uniforms of previewPatternFragment bound to the startup assets (see gfx/assets.js).
 * @param {object} assets - Result of buildAssets().
 * @param {number} glyph - Glyph index in the SDF atlas (core/glyphs.js glyphIndex).
 * @returns {Record<string, { value: unknown }>} Uniforms; uTime, uKick and uHigh start at 0.
 */
export function previewPatternUniforms(assets, glyph) {
  const { pbr, sdfAtlas, noiseVolume, paletteLut } = assets;
  const { atlas } = sdfAtlas;
  return {
    uPaperAlbedo: { value: pbr.paper.albedo }, uPaperNormal: { value: pbr.paper.normal },
    uIronAlbedo: { value: pbr.iron.albedo }, uIronNormal: { value: pbr.iron.normal },
    uSignalAlbedo: { value: pbr.signal.albedo }, uSignalNormal: { value: pbr.signal.normal },
    uSignalEmissive: { value: pbr.signal.emissive }, uSdfAtlas: { value: sdfAtlas.texture },
    uAtlasGrid: { value: [atlas.columns, atlas.height / atlas.glyphSize] }, uGlyphIndex: { value: glyph },
    uNoiseVolume: { value: noiseVolume }, uPaletteLut: { value: paletteLut },
    uTime: { value: 0 }, uKick: { value: 0 }, uHigh: { value: 0 },
  };
}

/**
 * Display pass of the preview when the post chain is not under test: exposure, ACES and the
 * output colour-space encode. Needs the define EXPOSURE (float).
 * @type {string}
 */
export const previewDisplayFragment = /* glsl */ `
${acesChunk}

varying vec2 vUv;
uniform sampler2D uSource;

void main() {
  vec3 color = acesFilm(texture2D(uSource, vUv).rgb * EXPOSURE);
  gl_FragColor = linearToOutputTexel(vec4(color, 1.0));
}
`;
