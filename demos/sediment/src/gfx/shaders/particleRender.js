// Particle point rendering: reads the GPU position texture by
// particle index, cosine-palette colour by age, perspective size,
// additive blending. Particles spawn as the dissolve front passes
// their individual hash threshold.

import { hashChunk, paletteChunk } from './chunks.js';

export const particleVertex = /* glsl */ `
attribute vec2 aParticleIndex;
uniform sampler2D tPosition;
uniform float uParticleSize;
uniform float uTime;
uniform float uBandHigh;
uniform float uKick;
uniform float uDissolve;
varying vec2 vUv;
varying float vSpawn;
varying float vAge;
${hashChunk}
void main() {
  vUv = aParticleIndex / uParticleSize;
  vec3 position = texture2D(tPosition, vUv).xyz;
  vSpawn = hash12(aParticleIndex);
  vAge = fract(uTime * 0.05 + vSpawn);
  vec4 modelViewPosition = modelViewMatrix * vec4(position, 1.0);
  float size = (0.7 + uBandHigh * 1.2 + uKick * 1.0) * (60.0 / max(1.0, -modelViewPosition.z));
  gl_PointSize = clamp(size, 1.0, 8.0);
  gl_Position = projectionMatrix * modelViewPosition;
}
`;

export const particleFragment = /* glsl */ `
uniform float uBandLow;
uniform float uDissolve;
varying vec2 vUv;
varying float vSpawn;
varying float vAge;
${paletteChunk}
void main() {
  if (uDissolve < vSpawn * 0.85) discard;
  vec2 centered = gl_PointCoord - 0.5;
  float mask = smoothstep(0.5, 0.15, length(centered));
  vec3 color = sedimentPalette(vAge * 0.6 + 0.15);
  color = mix(color, vec3(1.0, 0.61, 0.18), uBandLow * 0.4);
  gl_FragColor = vec4(color * (0.12 + 0.35 * uBandLow), mask * 0.35);
}
`;
