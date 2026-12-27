// Tileable caustics chunk: interfering wave trains with integer components
// (period 1 in uv). Requires GLSL_MATH (TAU) before this chunk.

import { GLSL_MATH } from './chunks.js';

export { GLSL_MATH };

/** Tileable animated caustics field; uv in tile space, time in seconds. */
export const GLSL_CAUSTICS = /* glsl */ `
#define CAUSTICS_WAVES 6
#define CAUSTICS_BASE_FREQUENCY 2.0
#define CAUSTICS_TIME_SCALE 0.15
#define CAUSTICS_SHARPNESS 2.5
#define CAUSTICS_GAIN 1.6
#define CAUSTICS_HALF 0.5

float causticsTileable(vec2 uv, float time) {
  float sum = 0.0;
  for (int i = 0; i < CAUSTICS_WAVES; ++i) {
    float fi = float(i);
    // Integer direction components keep each wave periodic in uv (tiles).
    vec2 direction = vec2(mod(fi, 3.0) - 1.0, floor(fi / 3.0) + 1.0);
    float frequency = CAUSTICS_BASE_FREQUENCY * (1.0 + mod(fi, 2.0));
    sum += sin(TAU * (dot(uv * frequency, direction)
      + time * CAUSTICS_TIME_SCALE * (1.0 + fi)));
  }
  float v = sum / float(CAUSTICS_WAVES) * CAUSTICS_HALF + CAUSTICS_HALF;
  return pow(v, CAUSTICS_SHARPNESS) * CAUSTICS_GAIN;
}
`;