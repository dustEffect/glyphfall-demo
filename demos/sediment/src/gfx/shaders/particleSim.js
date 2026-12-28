// GPU particle simulation. Modes: 0 hold on pillar surfaces,
// 1 river flow under curl noise, 2 spring to the text target with a
// distance-staggered delay. Forces: three-octave curl noise
// (epsilon 0.01), animated attractor, floor restitution 0.35, drag.

import { curlChunk } from './curl.js';

export const particlePositionFrag = /* glsl */ `
uniform float uTime;
uniform float uDeltaTime;
uniform float uModeTime;
uniform int uMode;
uniform float uKick;
uniform float uBandLow;
uniform vec2 uResolution;
uniform vec3 uAttractor;
uniform sampler2D texPosition;
uniform sampler2D uPillarTarget;
uniform sampler2D uTextTarget;
${curlChunk}
void main() {
  vec2 uv = gl_FragCoord.xy / uResolution;
  vec3 position = texture2D(texPosition, uv).xyz;
  vec3 velocity = texture2D(texVelocity, uv).xyz;
  vec4 pillar = texture2D(uPillarTarget, uv);
  vec4 text = texture2D(uTextTarget, uv);
  float drag = exp(-1.2 * uDeltaTime);
  if (uMode == 0) {
    velocity += (pillar.xyz - position) * 2.0 * uDeltaTime;
    velocity += curlNoise(position, uTime) * 0.35 * uDeltaTime;
    velocity *= exp(-3.0 * uDeltaTime);
  } else if (uMode == 1) {
    velocity += curlNoise(position, uTime) * 3.5 * (0.7 + uKick) * uDeltaTime;
    velocity += normalize(uAttractor - position + vec3(0.001)) * 1.4 * uDeltaTime;
    velocity *= drag;
  } else {
    if (uModeTime > text.w * 8.0) {
      velocity += (text.xyz - position) * 3.5 * uDeltaTime;
      velocity *= exp(-4.0 * uDeltaTime);
    } else {
      velocity += (pillar.xyz - position) * 1.5 * uDeltaTime;
      velocity += curlNoise(position, uTime) * 0.25 * uDeltaTime;
      velocity *= exp(-3.0 * uDeltaTime);
    }
    // Anchor to the act clock, not only to simulated time, so a
    // seek to late in the act already shows the formed title.
    if (uModeTime > text.w * 8.0) {
      position = mix(position, text.xyz, clamp((uModeTime - text.w * 8.0) * 0.4, 0.0, 1.0));
    }
  }
  position += velocity * uDeltaTime;
  if (position.y < 0.3) {
    position.y = 0.3;
    velocity.y = abs(velocity.y) * 0.35;
    velocity.xz *= 0.9;
  }
  float radius = length(position);
  if (radius > 55.0) {
    velocity -= normalize(position) * (radius - 55.0) * 2.0 * uDeltaTime;
  }
  gl_FragColor = vec4(position, 1.0);
}
`;

export const particleVelocityFrag = /* glsl */ `
uniform float uTime;
uniform float uDeltaTime;
uniform float uModeTime;
uniform int uMode;
uniform float uKick;
uniform float uBandLow;
uniform vec2 uResolution;
uniform vec3 uAttractor;
uniform sampler2D texVelocity;
uniform sampler2D uPillarTarget;
uniform sampler2D uTextTarget;
${curlChunk}
void main() {
  vec2 uv = gl_FragCoord.xy / uResolution;
  vec3 position = texture2D(texPosition, uv).xyz;
  vec3 velocity = texture2D(texVelocity, uv).xyz;
  vec4 pillar = texture2D(uPillarTarget, uv);
  vec4 text = texture2D(uTextTarget, uv);
  float drag = exp(-1.2 * uDeltaTime);
  if (uMode == 0) {
    velocity += (pillar.xyz - position) * 2.0 * uDeltaTime;
    velocity += curlNoise(position, uTime) * 0.35 * uDeltaTime;
    velocity *= exp(-3.0 * uDeltaTime);
  } else if (uMode == 1) {
    velocity += curlNoise(position, uTime) * 3.5 * (0.7 + uKick) * uDeltaTime;
    velocity += normalize(uAttractor - position + vec3(0.001)) * 1.4 * uDeltaTime;
    velocity *= drag;
  } else if (uModeTime > text.w * 8.0) {
    velocity += (text.xyz - position) * 3.5 * uDeltaTime;
    velocity *= exp(-4.0 * uDeltaTime);
  } else {
    velocity += (pillar.xyz - position) * 1.5 * uDeltaTime;
    velocity += curlNoise(position, uTime) * 0.25 * uDeltaTime;
    velocity *= exp(-3.0 * uDeltaTime);
  }
  if (position.y < 0.3) velocity.y = abs(velocity.y) * 0.35;
  gl_FragColor = vec4(velocity, 1.0);
}
`;
