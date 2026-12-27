// Shared GLSL hash functions (C:57): sine-free hashes, stable across GPUs, defined once here.

/**
 * `hash11(float)`, `hash21(vec2)` and `hash33(vec3)`, all in [0, 1). After Dave Hoskins'
 * "Hash without Sine" (MIT): fract-based, so precision does not collapse on mobile GPUs
 * the way the classic fract(sin(x) * big) hash does.
 * @type {string}
 */
export const hashChunk = /* glsl */ `
const float HASH_SCALE = 0.1031;
const vec3 HASH_SCALE3 = vec3(0.1031, 0.1030, 0.0973);
const float HASH_SHIFT = 33.33;

float hash11(float value) {
  value = fract(value * HASH_SCALE);
  value *= value + HASH_SHIFT;
  value *= value + value;
  return fract(value);
}

float hash21(vec2 point) {
  vec3 mixed = fract(vec3(point.xyx) * HASH_SCALE);
  mixed += dot(mixed, mixed.yzx + HASH_SHIFT);
  return fract((mixed.x + mixed.y) * mixed.z);
}

vec3 hash33(vec3 point) {
  vec3 mixed = fract(point * HASH_SCALE3);
  mixed += dot(mixed, mixed.yxz + HASH_SHIFT);
  return fract((mixed.xxy + mixed.yxx) * mixed.zyx);
}
`;
