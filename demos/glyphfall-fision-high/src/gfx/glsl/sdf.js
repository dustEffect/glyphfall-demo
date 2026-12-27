// Shared GLSL signed distance primitives, smooth min and glyph-atlas lookup (C:57), defined once.

/**
 * Primitives (negative inside): `sdSphere(p, radius)`, `sdBox(p, halfSize)`,
 * `sdRoundBox(p, halfSize, radius)`, `sdTorus(p, vec2(major, minor))`, `sdBox2(p, halfSize)`
 * in 2D; and `smin(a, b, k)` / `smax(a, b, k)`, polynomial smooth union and intersection
 * with blend width k in distance units.
 * @type {string}
 */
export const sdfChunk = /* glsl */ `
float sdSphere(vec3 point, float radius) {
  return length(point) - radius;
}

float sdBox(vec3 point, vec3 halfSize) {
  vec3 outside = abs(point) - halfSize;
  return length(max(outside, 0.0)) + min(max(outside.x, max(outside.y, outside.z)), 0.0);
}

float sdRoundBox(vec3 point, vec3 halfSize, float radius) {
  return sdBox(point, halfSize - radius) - radius;
}

float sdTorus(vec3 point, vec2 radii) {
  return length(vec2(length(point.xz) - radii.x, point.y)) - radii.y;
}

float sdBox2(vec2 point, vec2 halfSize) {
  vec2 outside = abs(point) - halfSize;
  return length(max(outside, 0.0)) + min(max(outside.x, outside.y), 0.0);
}

float smin(float a, float b, float blend) {
  float weight = clamp(0.5 + 0.5 * (b - a) / blend, 0.0, 1.0);
  return mix(b, a, weight) - blend * weight * (1.0 - weight);
}

float smax(float a, float b, float blend) {
  return -smin(-a, -b, blend);
}
`;

/**
 * `glyphAtlasUv(float glyphIndex, vec2 glyphUv, vec2 atlasGrid) -> vec2` and
 * `glyphCoverage(sampler2D atlas, float glyphIndex, vec2 glyphUv, vec2 atlasGrid) -> 0..1`.
 * glyphIndex is glyphIndex() from core/glyphs.js; glyphUv is 0..1 inside the glyph tile with
 * v up; atlasGrid is (columns, rows) of tiles. Assumes the atlas texture built by
 * gfx/assets.js, whose rows are flipped so v = 1 is the top of the atlas (core/sdf.js stores
 * the top row first). Atlas bytes put the glyph edge at 0.5 and grow inside.
 * @type {string}
 */
export const glyphAtlasChunk = /* glsl */ `
const float GLYPH_EDGE = 0.5;

vec2 glyphAtlasUv(float glyphIndex, vec2 glyphUv, vec2 atlasGrid) {
  float column = mod(glyphIndex, atlasGrid.x);
  float rowFromTop = floor(glyphIndex / atlasGrid.x);
  return vec2((column + glyphUv.x) / atlasGrid.x, 1.0 - (rowFromTop + 1.0 - glyphUv.y) / atlasGrid.y);
}

float glyphCoverage(sampler2D atlas, float glyphIndex, vec2 glyphUv, vec2 atlasGrid) {
  float field = texture2D(atlas, glyphAtlasUv(glyphIndex, glyphUv, atlasGrid)).r;
  float edgeWidth = fwidth(field);
  return smoothstep(GLYPH_EDGE - edgeWidth, GLYPH_EDGE + edgeWidth, field);
}
`;
