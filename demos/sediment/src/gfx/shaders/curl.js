// Curl noise from simplex noise, shared by both simulation
// shaders. Epsilon 0.01, three octaves (scales 1, 2.5, 6 relative).

import { noiseChunk } from './chunks.js';

export const curlChunk = /* glsl */ `
${noiseChunk}
vec3 curlField(vec3 p) {
  const float eps = 0.01;
  float fxd = snoise(p + vec3(eps, 0.0, 17.3)) - snoise(p - vec3(eps, 0.0, 17.3));
  float fyd = snoise(p + vec3(19.2, eps, 0.0)) - snoise(p - vec3(19.2, eps, 0.0));
  float fzd = snoise(p + vec3(0.0, 11.7, eps)) - snoise(p - vec3(0.0, 11.7, eps));
  float fxy = snoise(p + vec3(0.0, eps, 17.3)) - snoise(p - vec3(0.0, eps, 17.3));
  float fyy = snoise(p + vec3(19.2, 0.0, eps)) - snoise(p - vec3(19.2, 0.0, eps));
  float fzz = snoise(p + vec3(eps, 11.7, 0.0)) - snoise(p - vec3(eps, 11.7, 0.0));
  return vec3(fzd - fxy, fzz - fxd, fyy - fyd) / (2.0 * eps);
}
vec3 curlNoise(vec3 p, float time) {
  vec3 flow = curlField(p * 0.08 + vec3(time * 0.03, 0.0, 0.0));
  flow += 0.5 * curlField(p * 0.2 + vec3(0.0, time * 0.05, 0.0));
  flow += 0.25 * curlField(p * 0.5 + vec3(time * 0.08, 0.0, 0.0));
  return normalize(flow + vec3(0.0001));
}
`;
