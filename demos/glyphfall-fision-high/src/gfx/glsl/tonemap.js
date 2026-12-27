// Shared GLSL tone mapping (C:14, C:57): the ACES fit, written out by hand as the contract asks.

/**
 * `acesFilm(vec3 linearHdr) -> vec3` in 0..1: Krzysztof Narkowicz's ACES filmic fit,
 * (x * (a * x + b)) / (x * (c * x + d) + e). Output is still linear; encode for display after.
 * @type {string}
 */
export const acesChunk = /* glsl */ `
const float ACES_A = 2.51;
const float ACES_B = 0.03;
const float ACES_C = 2.43;
const float ACES_D = 0.59;
const float ACES_E = 0.14;

vec3 acesFilm(vec3 color) {
  return clamp((color * (ACES_A * color + ACES_B)) / (color * (ACES_C * color + ACES_D) + ACES_E), 0.0, 1.0);
}
`;
