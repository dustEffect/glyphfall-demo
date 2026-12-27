// Shared GLSL chunks (contract rule 6): defined once here, composed by import.
// Duplicating chunk code in scene files is a review failure. Each chunk header
// names its chunk dependencies; a composed shader must include all of them.

/**
 * Hash family: deterministic pseudo-random floats from coordinates.
 * No dependencies.
 */
export const hashChunk = /* glsl */ `
float hash11(float p) {
  p = fract(p * 0.1031);
  p *= p + 33.33;
  p *= p + p;
  return fract(p);
}

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float hash13(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}
`;

/**
 * Value noise (2D/3D) and fbm. Dependencies: hashChunk (hash12, hash13).
 */
export const noiseChunk = /* glsl */ `
float noise2(vec2 p) {
  vec2 cell = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash12(cell);
  float b = hash12(cell + vec2(1.0, 0.0));
  float c = hash12(cell + vec2(0.0, 1.0));
  float d = hash12(cell + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

float noise3(vec3 p) {
  vec3 cell = floor(p);
  vec3 f = fract(p);
  vec3 u = f * f * (3.0 - 2.0 * f);
  float n000 = hash13(cell);
  float n100 = hash13(cell + vec3(1.0, 0.0, 0.0));
  float n010 = hash13(cell + vec3(0.0, 1.0, 0.0));
  float n110 = hash13(cell + vec3(1.0, 1.0, 0.0));
  float n001 = hash13(cell + vec3(0.0, 0.0, 1.0));
  float n101 = hash13(cell + vec3(1.0, 0.0, 1.0));
  float n011 = hash13(cell + vec3(0.0, 1.0, 1.0));
  float n111 = hash13(cell + vec3(1.0, 1.0, 1.0));
  float nx00 = mix(n000, n100, u.x);
  float nx10 = mix(n010, n110, u.x);
  float nx01 = mix(n001, n101, u.x);
  float nx11 = mix(n011, n111, u.x);
  float nxy0 = mix(nx00, nx10, u.y);
  float nxy1 = mix(nx01, nx11, u.y);
  return mix(nxy0, nxy1, u.z);
}

// Fixed octave count keeps the loop constant-bounded for every GLSL ES version.
float fbm2(vec2 p) {
  const int OCTAVES = 4;
  const vec2 OCTAVE_SHIFT = vec2(100.0); // decorrelates octave lattices
  float sum = 0.0;
  float amplitude = 0.5;
  for (int i = 0; i < OCTAVES; i += 1) {
    sum += amplitude * noise2(p);
    p = p * 2.0 + OCTAVE_SHIFT;
    amplitude *= 0.5;
  }
  return sum;
}
`;

/**
 * Cosine gradient palette (Inigo Quilez). No dependencies.
 */
export const cosinePaletteChunk = /* glsl */ `
const float PALETTE_TAU = 6.283185307179586;

vec3 cosinePalette(float t, vec3 a, vec3 b, vec3 c, vec3 d) {
  return a + b * cos(PALETTE_TAU * (c * t + d));
}
`;

/**
 * ACES filmic tone mapping (Narkowicz fit): HDR linear in, LDR out, clamped.
 * No dependencies.
 */
export const acesChunk = /* glsl */ `
vec3 acesNarkowicz(vec3 color) {
  const float a = 2.51;
  const float b = 0.03;
  const float c = 2.43;
  const float d = 0.59;
  const float e = 0.14;
  return clamp((color * (a * color + b)) / (color * (c * color + d) + e), 0.0, 1.0);
}
`;

/**
 * Signed-distance primitives for glyph shapes and transition wipes.
 * No dependencies.
 */
export const sdfChunk = /* glsl */ `
float sdCircle(vec2 p, float radius) {
  return length(p) - radius;
}

float sdBox(vec2 p, vec2 halfSize) {
  vec2 d = abs(p) - halfSize;
  return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0);
}

// Distance to the segment a-b: the building block of polyline glyphs.
float sdSegment(vec2 p, vec2 a, vec2 b) {
  vec2 pa = p - a;
  vec2 ba = b - a;
  float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);
  return length(pa - ba * h);
}
`;

/**
 * Polynomial smooth minimum (Inigo Quilez): blends two SDFs over radius k.
 * No dependencies.
 */
export const sminChunk = /* glsl */ `
float smin(float a, float b, float k) {
  float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0);
  return mix(b, a, h) - k * h * (1.0 - h);
}
`;