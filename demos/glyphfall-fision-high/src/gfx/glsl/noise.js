// Shared GLSL value noise and fbm (C:57). Needs hashChunk earlier in the same shader.

/**
 * `valueNoise2(vec2)` and `valueNoise3(vec3)` in [-1, 1]; `fbm2(vec2, int octaves)` and
 * `fbm3(vec3, int octaves)` normalised to [-1, 1], up to FBM_MAX_OCTAVES octaves.
 * Include after `hashChunk`.
 * @type {string}
 */
export const noiseChunk = /* glsl */ `
const int FBM_MAX_OCTAVES = 8;
const float FBM_LACUNARITY = 2.0;
const float FBM_GAIN = 0.5;

float valueNoise2(vec2 point) {
  vec2 cell = floor(point);
  vec2 weight = smoothstep(0.0, 1.0, fract(point));
  float bottom = mix(hash21(cell), hash21(cell + vec2(1.0, 0.0)), weight.x);
  float top = mix(hash21(cell + vec2(0.0, 1.0)), hash21(cell + vec2(1.0, 1.0)), weight.x);
  return mix(bottom, top, weight.y) * 2.0 - 1.0;
}

float latticeValue3(vec3 cell) {
  return hash33(cell).x;
}

float valueNoise3(vec3 point) {
  vec3 cell = floor(point);
  vec3 weight = smoothstep(0.0, 1.0, fract(point));
  vec2 step10 = vec2(1.0, 0.0);
  float near = mix(
    mix(latticeValue3(cell), latticeValue3(cell + step10.xyy), weight.x),
    mix(latticeValue3(cell + step10.yxy), latticeValue3(cell + step10.xxy), weight.x), weight.y);
  float far = mix(
    mix(latticeValue3(cell + step10.yyx), latticeValue3(cell + step10.xyx), weight.x),
    mix(latticeValue3(cell + step10.yxx), latticeValue3(cell + step10.xxx), weight.x), weight.y);
  return mix(near, far, weight.z) * 2.0 - 1.0;
}

float fbm2(vec2 point, int octaves) {
  float sum = 0.0;
  float amplitude = 1.0;
  float amplitudeSum = 0.0;
  for (int octave = 0; octave < FBM_MAX_OCTAVES; octave++) {
    if (octave >= octaves) break;
    sum += amplitude * valueNoise2(point);
    amplitudeSum += amplitude;
    point *= FBM_LACUNARITY;
    amplitude *= FBM_GAIN;
  }
  return sum / amplitudeSum;
}

float fbm3(vec3 point, int octaves) {
  float sum = 0.0;
  float amplitude = 1.0;
  float amplitudeSum = 0.0;
  for (int octave = 0; octave < FBM_MAX_OCTAVES; octave++) {
    if (octave >= octaves) break;
    sum += amplitude * valueNoise3(point);
    amplitudeSum += amplitude;
    point *= FBM_LACUNARITY;
    amplitude *= FBM_GAIN;
  }
  return sum / amplitudeSum;
}
`;
