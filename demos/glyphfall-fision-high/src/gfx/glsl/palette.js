// Shared GLSL cosine palette (C:57), the formula behind the orbit-trap LUT of textureGen.js.

/**
 * `cosinePalette(float t, vec3 offset, vec3 amplitude, vec3 frequency, vec3 phase)`:
 * offset + amplitude * cos(2 * pi * (frequency * t + phase)), the same formula as
 * generatePaletteLut, so a shader can evaluate the palette exactly where the LUT is too coarse.
 * @type {string}
 */
export const cosinePaletteChunk = /* glsl */ `
const float PALETTE_TAU = 6.28318530718;

vec3 cosinePalette(float t, vec3 offset, vec3 amplitude, vec3 frequency, vec3 phase) {
  return offset + amplitude * cos(PALETTE_TAU * (frequency * t + phase));
}
`;
