// Final pass of the post chain (C:14): ACES, radial chromatic aberration by uAberration, vignette,
// time-varying film grain, and scanlines plus block glitch gated by uGlitch.
import { hashChunk } from './hash.js';
import { acesChunk } from './tonemap.js';

/**
 * Final full-screen pass, last in the EffectComposer, so it also encodes for the screen
 * (linearToOutputTexel). uGlitch is 0 unless uKick > the glitch threshold on a drop bar
 * (core/bands.js writePostDrive decides, scaled by the high band); everything glitch-related is multiplied by it, so 0 means no glitch.
 * Needs the defines EXPOSURE, CHROMATIC_ABERRATION_MAX, VIGNETTE_STRENGTH, GRAIN_STRENGTH,
 * GLITCH_BLOCK_ROWS, GLITCH_MAX_SHIFT, SCANLINE_DENSITY (floats).
 * Uniforms: tDiffuse (bloomed HDR), uTime (seconds), uKick, uAberration (max of kick and low), uHigh,
 * uGlitch (0..1).
 * @type {string}
 */
export const finalPassFragment = /* glsl */ `
${hashChunk}
${acesChunk}

const float GLITCH_RATE_HZ = 24.0;
const float GLITCH_BLOCK_CHANCE = 0.55;
const float SCANLINE_DEPTH = 0.18;
const float VIGNETTE_FALLOFF = 2.0;
const float GRAIN_TIME_OFFSET = 113.0;
const float GRAIN_HIGH_BOOST = 1.0;
const float PI = 3.14159265359;

varying vec2 vUv;
uniform sampler2D tDiffuse;
uniform float uTime;
uniform float uKick;
uniform float uAberration;
uniform float uHigh;
uniform float uGlitch;

vec2 glitchUv(vec2 uv) {
  float row = floor(uv.y * GLITCH_BLOCK_ROWS);
  float tick = floor(uTime * GLITCH_RATE_HZ);
  float chance = hash21(vec2(row, tick));
  float shift = (hash21(vec2(tick, row)) * 2.0 - 1.0) * GLITCH_MAX_SHIFT;
  return vec2(uv.x + uGlitch * step(GLITCH_BLOCK_CHANCE, chance) * shift, uv.y);
}

vec3 aberratedSample(vec2 uv) {
  vec2 offset = (uv - 0.5) * CHROMATIC_ABERRATION_MAX * uAberration;
  return vec3(texture2D(tDiffuse, uv + offset).r, texture2D(tDiffuse, uv).g, texture2D(tDiffuse, uv - offset).b);
}

void main() {
  vec2 uv = glitchUv(vUv);
  vec3 color = acesFilm(aberratedSample(uv) * EXPOSURE);
  vec2 centered = vUv - 0.5;
  color *= 1.0 - VIGNETTE_STRENGTH * VIGNETTE_FALLOFF * dot(centered, centered);
  float scanline = 0.5 + 0.5 * sin(vUv.y * SCANLINE_DENSITY * PI);
  color *= 1.0 - uGlitch * SCANLINE_DEPTH * scanline;
  float grain = hash21(gl_FragCoord.xy + fract(uTime) * GRAIN_TIME_OFFSET) - 0.5;
  color += grain * GRAIN_STRENGTH * (1.0 + GRAIN_HIGH_BOOST * uHigh);
  gl_FragColor = linearToOutputTexel(vec4(clamp(color, 0.0, 1.0), 1.0));
}
`;
