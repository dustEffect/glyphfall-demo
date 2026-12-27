/**
 * Shared GLSL building blocks composed by the demo's scene shaders.
 */

export const hash = /* glsl */ `
const vec2 HASH_SCALE = vec2(127.1, 311.7);
const float HASH_MULTIPLIER = 43758.5453123;

float hash(vec2 point) {
  return fract(sin(dot(point, HASH_SCALE)) * HASH_MULTIPLIER);
}
`;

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

export const cosinePalette = /* glsl */ `
vec3 cosinePalette(float position, vec3 offset, vec3 amplitude, vec3 frequency, vec3 phase) {
  const float PALETTE_TAU = 6.28318530718;
  return offset + amplitude * cos(PALETTE_TAU * (frequency * position + phase));
}
`;

export const aces = /* glsl */ `
vec3 aces(vec3 color) {
  const float ACES_A = 2.51;
  const float ACES_B = 0.03;
  const float ACES_C = 2.43;
  const float ACES_D = 0.59;
  const float ACES_E = 0.14;
  return clamp(
    (color * (ACES_A * color + ACES_B)) / (color * (ACES_C * color + ACES_D) + ACES_E),
    0.0,
    1.0
  );
}
`;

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

export const smoothMin = /* glsl */ `
const float SMOOTH_MIN_FACTOR = 0.25;

float smin(float first, float second, float radius) {
  float blend = max(radius - abs(first - second), 0.0) / radius;
  return min(first, second) - blend * blend * radius * SMOOTH_MIN_FACTOR;
}
`;
