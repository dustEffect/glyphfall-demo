// Post shaders: two scene transitions (noise dissolve and iris)
// and the final pass: manual ACES, radial chromatic aberration by
// uKick, vignette, time-varying grain, scanlines + block glitch
// only when uKick > 0.8 and in a drop, plus 48-tap radial god rays
// accumulated from the bloom buffer.

import { hashChunk, acesChunk, noiseChunk } from './chunks.js';
import { GODRAY_SAMPLES } from '../../config.js';

export const transitionFrag = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform sampler2D tDiffuseA;
uniform sampler2D tDiffuseB;
uniform float uProgress;
uniform int uType;
uniform float uTime;
${hashChunk}
${noiseChunk}
void main() {
  vec3 colorA = texture2D(tDiffuseA, vUv).rgb;
  vec3 colorB = texture2D(tDiffuseB, vUv).rgb;
  float threshold;
  if (uType == 0) {
    threshold = fbm3(vec3(vUv * 6.0, uTime * 0.05), 3) * 0.7 + hash12(vUv * 240.0) * 0.3;
    float mixValue = smoothstep(uProgress - 0.08, uProgress + 0.08, threshold);
    vec3 mixed = mix(colorA, colorB, mixValue);
    float edge = 1.0 - abs(threshold - uProgress) * 6.0;
    gl_FragColor = vec4(mixed + vec3(1.0, 0.61, 0.18) * clamp(edge, 0.0, 1.0) * 0.6, 1.0);
  } else {
    float radius = length(vUv - 0.5) * 1.4142;
    float mixValue = smoothstep(uProgress - 0.12, uProgress + 0.12, radius);
    gl_FragColor = vec4(mix(colorA, colorB, mixValue), 1.0);
  }
}
`;

export const finalFrag = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform sampler2D tDiffuse;
uniform vec2 uResolution;
uniform float uTime;
uniform float uKick;
uniform float uBandMid;
uniform float uGlitch;
uniform vec2 uLightScreen;
#define GODRAY_SAMPLES ${GODRAY_SAMPLES}
${hashChunk}
${acesChunk}
vec3 godRays(vec2 uv) {
  vec3 sum = vec3(0.0);
  vec2 delta = (uLightScreen - uv) / float(GODRAY_SAMPLES);
  float weight = 0.55;
  for (int i = 0; i < ${GODRAY_SAMPLES}; i++) {
    vec2 sampleUv = uv + delta * float(i);
    sum += texture2D(tDiffuse, sampleUv).rgb * weight;
    weight *= 0.965;
  }
  return sum / float(GODRAY_SAMPLES);
}
void main() {
  vec2 centered = vUv - 0.5;
  float distance = length(centered);
  float aberration = 0.002 + uKick * 0.012;
  vec2 offset = centered * aberration;
  vec3 color;
  color.r = texture2D(tDiffuse, vUv + offset).r;
  color.g = texture2D(tDiffuse, vUv).g;
  color.b = texture2D(tDiffuse, vUv - offset).b;
  if (uKick > 0.8 && uGlitch > 0.5) {
    float row = floor(vUv.y * 36.0);
    if (hash12(vec2(row, floor(uTime * 24.0))) > 0.82) {
      float shift = (hash12(vec2(row, 7.0)) - 0.5) * 0.05;
      color.r = texture2D(tDiffuse, vUv + vec2(shift, 0.0)).r;
      color.b = texture2D(tDiffuse, vUv - vec2(shift, 0.0)).b;
    }
    float scanline = 0.82 + 0.18 * sin(vUv.y * uResolution.y * 3.14159);
    color *= scanline;
  }
  color += godRays(vUv) * (0.25 + uBandMid * 0.5);
  color = acesTonemap(color * 1.15);
  color *= 1.0 - 0.42 * distance * distance;
  float grain = hash12(vUv * uResolution + fract(uTime) * 91.7) - 0.5;
  color += grain * 0.035;
  gl_FragColor = vec4(color, 1.0);
}
`;

export const quadVertex = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;
