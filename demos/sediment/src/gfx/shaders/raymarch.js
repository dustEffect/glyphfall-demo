// Mechanical core raymarcher: KIFS folds, rotations and polar
// repetition, smin blends, soft shadows (16 steps), AO (5 steps),
// Fresnel + simplified GGX. Max 80 steps. Rendered at half
// resolution and upsampled with a luminance-weighted filter.

import { noiseChunk, sdfChunk } from './chunks.js';

export const raymarchFrag = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform vec2 uResolution;
uniform float uTime;
uniform vec3 uCameraPosition;
uniform float uCameraFov;
uniform float uKick;
uniform float uBandLow;
uniform float uBandMid;
#define MAX_STEPS 80
#define SHADOW_STEPS 16
#define AO_STEPS 5
${noiseChunk}
${sdfChunk}
vec3 coreMap(vec3 p, float time) {
  vec3 q = p;
  float scale = 1.0;
  for (int i = 0; i < 3; i++) {
    q.xz = rot2(time * 0.12 + float(i) * 0.7) * q.xz;
    q = abs(q);
    q.y = abs(q.y) - 0.55;
    float r = length(q.xy);
    float theta = atan(q.y, q.x);
    float sector = 6.2831853 / 6.0;
    theta = mod(theta + sector * 0.5, sector) - sector * 0.5;
    q.xy = vec2(cos(theta), sin(theta)) * r;
    q = q * 1.9 - vec3(0.35, 0.25, 0.35) * scale;
    scale *= 1.9;
  }
  return q;
}
float sceneDistance(vec3 p, float time) {
  vec3 q = coreMap(p, time);
  float core = sdBox(q, vec3(0.42, 0.42, 0.42));
  float ring = length(p.xz) - 2.6;
  ring = abs(ring) - 0.12;
  float column = sdCylinder(p, 3.2, 0.55);
  float body = smin(core, column, 0.35);
  body = smin(body, ring, 0.2);
  float detail = snoise(p * 3.0 + time * 0.2) * 0.06;
  return body + detail;
}
vec3 estimateNormalVec(vec3 p, float time) {
  float e = 0.02;
  float d0 = sceneDistance(p, time);
  return normalize(vec3(
    sceneDistance(p + vec3(e, 0.0, 0.0), time) - d0,
    sceneDistance(p + vec3(0.0, e, 0.0), time) - d0,
    sceneDistance(p + vec3(0.0, 0.0, e), time) - d0));
}
float softShadow(vec3 ro, vec3 rd, float time) {
  float shadow = 1.0;
  float distance = 0.1;
  for (int i = 0; i < SHADOW_STEPS; i++) {
    float height = sceneDistance(ro + rd * distance, time);
    if (height < 0.001) return 0.0;
    shadow = min(shadow, 8.0 * height / distance);
    distance += height;
    if (distance > 12.0) break;
  }
  return clamp(shadow, 0.0, 1.0);
}
float ambientOcclusion(vec3 p, vec3 normal, float time) {
  float occlusion = 0.0;
  float step = 0.06;
  for (int i = 1; i <= AO_STEPS; i++) {
    float distance = float(i) * step;
    occlusion += (distance - sceneDistance(p + normal * distance, time)) / distance;
  }
  return clamp(1.0 - 0.18 * occlusion, 0.0, 1.0);
}
void main() {
  vec2 uv = vUv * 2.0 - 1.0;
  uv.x *= uResolution.x / uResolution.y;
  float focal = 1.0 / tan(uCameraFov * 0.5);
  vec3 forward = normalize(vec3(0.0, 0.0, -1.0));
  vec3 right = vec3(1.0, 0.0, 0.0);
  vec3 up = vec3(0.0, 1.0, 0.0);
  vec3 rayDirection = normalize(uv.x * right + uv.y * up + focal * forward);
  vec3 origin = uCameraPosition;
  float time = uTime * 0.35;
  float distance = 0.1;
  float hit = -1.0;
  for (int i = 0; i < MAX_STEPS; i++) {
    vec3 p = origin + rayDirection * distance;
    float d = sceneDistance(p, time);
    if (d < 0.002) { hit = distance; break; }
    distance += min(d * 0.85, 0.35);
    if (distance > 30.0) break;
  }
  vec3 color;
  if (hit > 0.0) {
    vec3 p = origin + rayDirection * hit;
    vec3 normal = estimateNormalVec(p, time);
    vec3 lightDirection = normalize(vec3(0.45, 0.75, 0.35));
    float diffuse = max(dot(normal, lightDirection), 0.0);
    float shadow = softShadow(p + normal * 0.03, lightDirection, time);
    float ao = ambientOcclusion(p, normal, time);
    float fresnel = pow(1.0 - max(dot(normal, -rayDirection), 0.0), 3.0);
    vec3 halfway = normalize(lightDirection - rayDirection);
    float spec = pow(max(dot(normal, halfway), 0.0), 48.0);
    vec3 base = mix(vec3(0.12, 0.12, 0.13), vec3(0.55, 0.52, 0.47), fbm3(p * 2.0, 2));
    vec3 glow = vec3(1.0, 0.61, 0.18) * (0.12 + uBandLow * 0.6 + uKick * 0.4);
    color = base * (0.18 + diffuse * shadow * ao * 1.1)
      + glow * fresnel * 0.5
      + vec3(0.49, 0.82, 1.0) * spec * shadow;
  } else {
    color = mix(vec3(0.03, 0.03, 0.04), vec3(0.16, 0.18, 0.20),
      pow(max(uv.y * 0.5 + 0.5, 0.0), 1.5));
    color += vec3(1.0, 0.61, 0.18) * pow(max(1.0 - length(uv), 0.0), 6.0) * (0.3 + uKick);
  }
  gl_FragColor = vec4(color, 1.0);
}
`;

export const upsampleFrag = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform sampler2D tDiffuse;
uniform vec2 uTexel;
void main() {
  vec3 center = texture2D(tDiffuse, vUv).rgb;
  float centerLuma = dot(center, vec3(0.299, 0.587, 0.114));
  vec3 sum = center;
  float weights = 1.0;
  vec2 offsets[4];
  offsets[0] = vec2(uTexel.x, 0.0);
  offsets[1] = vec2(-uTexel.x, 0.0);
  offsets[2] = vec2(0.0, uTexel.y);
  offsets[3] = vec2(0.0, -uTexel.y);
  for (int i = 0; i < 4; i++) {
    vec3 sampleColor = texture2D(tDiffuse, vUv + offsets[i]).rgb;
    float weight = exp(-abs(dot(sampleColor, vec3(0.299, 0.587, 0.114)) - centerLuma) * 8.0);
    sum += sampleColor * weight;
    weights += weight;
  }
  gl_FragColor = vec4(sum / weights, 1.0);
}
`;

export const quadVertex = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;
