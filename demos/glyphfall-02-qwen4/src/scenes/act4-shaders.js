// Act 4 GLSL: the fullscreen-quad vertex pass, the Gray-Scott simulation,
// seed-upload and kick-injection fragments, and the displaced display
// vertex/fragment pair. Each chunk is defined here once (contract rule 6);
// the display composes cosinePaletteChunk.

import { cosinePaletteChunk } from "../gfx/glsl-chunks.js";

// Fullscreen-quad vertex shader for the simulation / seed / injection passes.
export const QUAD_VERTEX = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

// Explicit-Euler Gray-Scott step; the 9-point Laplacian weights mirror core/fields.js.
export const SIM_FRAGMENT = /* glsl */ `
uniform sampler2D uState;
uniform vec2 uTexel;
uniform float uDiffusionU;
uniform float uDiffusionV;
uniform float uFeed;
uniform float uKill;
varying vec2 vUv;

const float LAPLACIAN_CENTER = -1.0;
const float LAPLACIAN_ORTHOGONAL = 0.2;
const float LAPLACIAN_DIAGONAL = 0.05;

vec2 stateAt(vec2 offset) {
  return texture2D(uState, vUv + offset * uTexel).rg;
}

void main() {
  vec2 center = stateAt(vec2(0.0));
  vec2 laplacian = LAPLACIAN_CENTER * center;
  laplacian += LAPLACIAN_ORTHOGONAL * (
    stateAt(vec2(1.0, 0.0)) + stateAt(vec2(-1.0, 0.0)) +
    stateAt(vec2(0.0, 1.0)) + stateAt(vec2(0.0, -1.0)));
  laplacian += LAPLACIAN_DIAGONAL * (
    stateAt(vec2(1.0, 1.0)) + stateAt(vec2(-1.0, -1.0)) +
    stateAt(vec2(1.0, -1.0)) + stateAt(vec2(-1.0, 1.0)));
  float uvv = center.x * center.y * center.y;
  float u = center.x + uDiffusionU * laplacian.x - uvv + uFeed * (1.0 - center.x);
  float v = center.y + uDiffusionV * laplacian.y + uvv - (uFeed + uKill) * center.y;
  gl_FragColor = vec4(u, v, 0.0, 1.0);
}
`;

// Seed upload: copies the CPU-generated seed texture into a ping-pong target.
export const SEED_FRAGMENT = /* glsl */ `
uniform sampler2D uSeed;
varying vec2 vUv;
void main() {
  gl_FragColor = texture2D(uSeed, vUv);
}
`;

// Kick injection: blends a seed spot (u = v = SEED_VALUE) into the live state.
export const INJECT_FRAGMENT = /* glsl */ `
uniform sampler2D uState;
uniform vec2 uSeedCenter;
uniform float uSeedRadius;
uniform float uSeedValue;
varying vec2 vUv;
void main() {
  vec2 state = texture2D(uState, vUv).rg;
  float d = distance(vUv, uSeedCenter);
  float spot = 1.0 - smoothstep(uSeedRadius * 0.5, uSeedRadius, d);
  gl_FragColor = vec4(mix(state, vec2(uSeedValue), spot), 0.0, 1.0);
}
`;

// Heightmap displacement: the field's v channel lifts the plane along its normal.
export const DISPLAY_VERTEX = /* glsl */ `
uniform sampler2D uField;
uniform float uHeightScale;
varying vec2 vUv;
void main() {
  vUv = uv;
  float field = texture2D(uField, uv).g;
  vec3 displaced = position + normal * field * uHeightScale;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(displaced, 1.0);
}
`;

// Sobel normals + cosine-palette colour + local-frame lighting (cosinePaletteChunk).
export const DISPLAY_FRAGMENT =
  cosinePaletteChunk +
  /* glsl */ `
uniform sampler2D uField;
uniform vec2 uTexel;
uniform vec3 uPaletteA;
uniform vec3 uPaletteB;
uniform vec3 uPaletteC;
uniform vec3 uPaletteD;
uniform vec3 uLightDir;
uniform float uFieldToColor;
uniform float uSobelScale;
varying vec2 vUv;

const float AMBIENT = 0.28;

float fieldAt(vec2 uv) {
  return texture2D(uField, uv).g;
}

void main() {
  // Standard Sobel kernel (1,2,1) over the height field gives the gradient.
  float tl = fieldAt(vUv + vec2(-uTexel.x,  uTexel.y));
  float tc = fieldAt(vUv + vec2(0.0,         uTexel.y));
  float tr = fieldAt(vUv + vec2( uTexel.x,  uTexel.y));
  float ml = fieldAt(vUv + vec2(-uTexel.x, 0.0));
  float mc = fieldAt(vUv);
  float mr = fieldAt(vUv + vec2( uTexel.x, 0.0));
  float bl = fieldAt(vUv + vec2(-uTexel.x, -uTexel.y));
  float bc = fieldAt(vUv + vec2(0.0,        -uTexel.y));
  float br = fieldAt(vUv + vec2( uTexel.x, -uTexel.y));
  float gx = (tr + 2.0 * mr + br) - (tl + 2.0 * ml + bl);
  float gy = (bl + 2.0 * bc + br) - (tl + 2.0 * tc + tr);
  vec3 normal = normalize(vec3(-gx * uSobelScale, -gy * uSobelScale, 1.0));

  float t = clamp(mc * uFieldToColor, 0.0, 1.0);
  vec3 base = cosinePalette(t, uPaletteA, uPaletteB, uPaletteC, uPaletteD);
  float diffuse = max(dot(normal, uLightDir), 0.0);
  gl_FragColor = vec4(base * (AMBIENT + (1.0 - AMBIENT) * diffuse), 1.0);
}
`;
