// Shared GLSL chunk library, defined once and composed by import (rule 6):
// math, hashes, noise, palette, ACES, SDF, smin; every constant a #define.

/** Shared constants (PI, TAU, EPSILON) for all shader chunks. */
export const GLSL_MATH = /* glsl */ `
#define PI 3.141592653589793
#define TAU 6.283185307179586
#define EPSILON 0.0001
`;

/** 2D/3D integer-free hashes (Hoskins-style, named constants). */
export const GLSL_HASH = /* glsl */ `
#define HASH_SCALE_2D 0.1031
#define HASH_SCALE_3D vec3(0.1031, 0.1030, 0.0973)
#define HASH_OFFSET 33.155
#define HASH_DECORRELATE vec2(0.5, 0.25)

float hash21(vec2 p) {
  vec3 h = fract(vec3(p.xyx) * HASH_SCALE_2D);
  h += dot(h, h.yzx + HASH_OFFSET);
  return fract((h.x + h.y) * h.z);
}

vec2 hash22(vec2 p) {
  return vec2(hash21(p), hash21(p + HASH_DECORRELATE));
}

float hash31(vec3 p) {
  vec3 h = fract(p * HASH_SCALE_3D);
  h += dot(h, h.yzx + HASH_OFFSET);
  return fract((h.x + h.y) * h.z);
}
`;

/** Value noise (2D/3D) and fBM built on the hash chunk. */
export const GLSL_NOISE = /* glsl */ `
#define FBM_OCTAVES 5
#define FBM_LACUNARITY 2.0
#define FBM_GAIN 0.5
#define NOISE_CELL_OFFSET vec2(1.0, 0.0)

float valueNoise2(vec2 p) {
  vec2 cell = floor(p);
  vec2 f = fract(p);
  vec2 fade = f * f * (3.0 - 2.0 * f);
  float a = hash21(cell);
  float b = hash21(cell + NOISE_CELL_OFFSET);
  float c = hash21(cell + NOISE_CELL_OFFSET.yx);
  float d = hash21(cell + vec2(1.0, 1.0));
  return mix(mix(a, b, fade.x), mix(c, d, fade.x), fade.y);
}

float fbm2(vec2 p) {
  float sum = 0.0;
  float amplitude = FBM_GAIN;
  for (int i = 0; i < FBM_OCTAVES; ++i) {
    sum += amplitude * valueNoise2(p);
    p *= FBM_LACUNARITY;
    amplitude *= FBM_GAIN;
  }
  return sum;
}

float valueNoise3(vec3 p) {
  vec3 cell = floor(p);
  vec3 f = fract(p);
  vec3 fade = f * f * (3.0 - 2.0 * f);
  float n000 = hash31(cell);
  float n100 = hash31(cell + vec3(1.0, 0.0, 0.0));
  float n010 = hash31(cell + vec3(0.0, 1.0, 0.0));
  float n110 = hash31(cell + vec3(1.0, 1.0, 0.0));
  float n001 = hash31(cell + vec3(0.0, 0.0, 1.0));
  float n101 = hash31(cell + vec3(1.0, 0.0, 1.0));
  float n011 = hash31(cell + vec3(0.0, 1.0, 1.0));
  float n111 = hash31(cell + vec3(1.0, 1.0, 1.0));
  return mix(
    mix(mix(n000, n100, fade.x), mix(n010, n110, fade.x), fade.y),
    mix(mix(n001, n101, fade.x), mix(n011, n111, fade.x), fade.y),
    fade.z);
}

float fbm3(vec3 p) {
  float sum = 0.0;
  float amplitude = FBM_GAIN;
  for (int i = 0; i < FBM_OCTAVES; ++i) {
    sum += amplitude * valueNoise3(p);
    p *= FBM_LACUNARITY;
    amplitude *= FBM_GAIN;
  }
  return sum;
}
`;

/** Inigo Quilez cosine gradient: palette(t) = a + b * cos(TAU * (c * t + d)). */
export const GLSL_PALETTE = /* glsl */ `
vec3 cosinePalette(float t, vec3 a, vec3 b, vec3 c, vec3 d) {
  return a + b * cos(TAU * (c * t + d));
}
`;

/** ACES filmic approximation (Krzysztof Narkowicz fit), clamped to [0, 1]. */
export const GLSL_ACES = /* glsl */ `
#define ACES_A 2.51
#define ACES_B 0.03
#define ACES_C 2.43
#define ACES_D 0.59
#define ACES_E 0.14

vec3 acesFilm(vec3 color) {
  return clamp(
    (color * (ACES_A * color + ACES_B)) /
    (color * (ACES_C * color + ACES_D) + ACES_E),
    0.0, 1.0);
}
`;

/** Signed-distance primitives for raymarching (vent, rocks). */
export const GLSL_SDF = /* glsl */ `
float sdSphere(vec3 p, float radius) {
  return length(p) - radius;
}

float sdBox(vec3 p, vec3 halfExtents) {
  vec3 d = abs(p) - halfExtents;
  return length(max(d, 0.0)) + min(max(d.x, max(d.y, d.z)), 0.0);
}

float sdCapsule(vec3 p, vec3 a, vec3 b, float radius) {
  vec3 pa = p - a;
  vec3 ba = b - a;
  float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);
  return length(pa - ba * h) - radius;
}

float sdPlane(vec3 p, vec3 planeNormal, vec3 pointOnPlane) {
  return dot(p - pointOnPlane, planeNormal);
}
`;

/** Polynomial smooth minimum (Inigo Quilez); k > 0 is the blend radius. */
export const GLSL_SMIN = /* glsl */ `
#define SMIN_HALF 0.5

float sminPolynomial(float a, float b, float k) {
  float h = clamp(SMIN_HALF + SMIN_HALF * (b - a) / k, 0.0, 1.0);
  return mix(b, a, h) - k * h * (1.0 - h);
}
`;