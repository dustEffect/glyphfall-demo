/**
 * The shared GLSL chunks, defined ONCE here and composed by import
 * (contract rule 6): hash, noise, cosine palette, ACES (Narkowicz), SDF
 * primitives and smin. Scene shaders import the chunks they use; a shader
 * string duplicated in another file counts as a failure.
 */

/** 2D integer-lattice hash to [0, 1). */
export const hash = /* glsl */ `
const vec2 HASH_SCALE = vec2(127.1, 311.7);
const float HASH_MULTIPLIER = 43758.5453123;

float hash(vec2 point) {
  return fract(sin(dot(point, HASH_SCALE)) * HASH_MULTIPLIER);
}
`;

/** Value noise built on the shared hash; smooth, used for grain. */
export const noise = /* glsl */ `
const float NOISE_CURVE_A = 3.0;
const float NOISE_CURVE_B = 2.0;

float noise(vec2 point) {
  vec2 cell = floor(point);
  vec2 local = fract(point);
  local = local * local * (NOISE_CURVE_A - NOISE_CURVE_B * local);
  float lower = mix(hash(cell), hash(cell + vec2(1.0, 0.0)), local.x);
  float upper = mix(hash(cell + vec2(0.0, 1.0)), hash(cell + vec2(1.0, 1.0)), local.x);
  return mix(lower, upper, local.y);
}
`;

/** Inigo Quilez' cosine palette: offset + amplitude * cos(tau * (frequency * t + phase)). */
export const cosinePalette = /* glsl */ `
const float PALETTE_TAU = 6.28318530718;

vec3 cosinePalette(float t, vec3 offset, vec3 amplitude, vec3 frequency, vec3 phase) {
  return offset + amplitude * cos(PALETTE_TAU * (frequency * t + phase));
}
`;

/** Narkowicz' ACES filmic approximation to [0, 1]. */
export const aces = /* glsl */ `
const float ACES_A = 2.51;
const float ACES_B = 0.03;
const float ACES_C = 2.43;
const float ACES_D = 0.59;
const float ACES_E = 0.14;

vec3 aces(vec3 color) {
  return clamp(
    (color * (ACES_A * color + ACES_B)) / (color * (ACES_C * color + ACES_D) + ACES_E),
    0.0,
    1.0
  );
}
`;

/** Analytic SDF primitives for the raymarchers. */
export const sdfPrimitives = /* glsl */ `
float sdSphere(vec3 point, float radius) {
  return length(point) - radius;
}

float sdBox(vec3 point, vec3 halfSize) {
  vec3 distance = abs(point) - halfSize;
  return length(max(distance, 0.0)) + min(max(distance.x, max(distance.y, distance.z)), 0.0);
}

float sdTorus(vec3 point, vec2 radii) {
  return length(vec2(length(point.xz) - radii.x, point.y)) - radii.y;
}

float sdPlane(vec3 point, vec3 normal, float offset) {
  return dot(point, normal) + offset;
}
`;

/** Polynomial smooth minimum; radius is the blend width. */
export const smoothMin = /* glsl */ `
const float SMOOTH_MIN_FACTOR = 0.25;

float smin(float first, float second, float radius) {
  float blend = max(radius - abs(first - second), 0.0) / radius;
  return min(first, second) - blend * blend * radius * SMOOTH_MIN_FACTOR;
}
`;
