/**
 * The act 1 (kinetic typography) scene shaders: the SDF letter quad
 * (atlas lookup, relief light, kick pulse and the high-band-modulated
 * signal emissive grid), the rain curtain points, and the paper floor
 * grid. The floor composes the shared hash/noise chunks (rule 6); the
 * other stages compose none. THREE is injected by the scene, never here.
 */
import { hash, noise } from '../glsl.js';

/** The instanced SDF letter quad vertex stage: per-instance glyph and seed. */
export const letterVert = /* glsl */ `
attribute float aGlyph;
attribute float aSeed;
varying vec2 vUv;
varying float vGlyph;
varying float vSeed;
varying vec3 vNormal;
void main() {
  vUv = uv;
  vGlyph = aGlyph;
  vSeed = aSeed;
  vNormal = normalize((modelMatrix * instanceMatrix * vec4(normal, 0.0)).xyz);
  gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
}
`;

/**
 * The SDF letter quad fragment stage: the atlas distance field cuts the
 * glyph, the relief fakes bevel light, and the seed gate picks the
 * signal-red letters (kick pulse + the high-band-modulated emissive grid).
 */
export const letterFrag = /* glsl */ `
uniform sampler2D uAtlas;
uniform float uAtlasCells;
uniform float uKick;
uniform sampler2D uEmissive;
uniform float uHigh;
uniform vec3 uInk;
uniform vec3 uSignal;
varying vec2 vUv;
varying float vGlyph;
varying float vSeed;
varying vec3 vNormal;
const float EMISSIVE_HIGH_GAIN = 0.6;
void main() {
  vec2 cell = vec2(mod(vGlyph, uAtlasCells), floor(vGlyph / uAtlasCells));
  vec2 uv = (cell + vec2(vUv.x, 1.0 - vUv.y)) / uAtlasCells;
  float distance = texture2D(uAtlas, uv).r;
  float edge = fwidth(distance) + 0.0001;
  float coverage = smoothstep(0.5 - edge, 0.5 + edge, distance);
  if (coverage <= 0.002) discard;
  float relief = smoothstep(0.3, 0.5, distance);
  vec3 baseColor = mix(uInk, uSignal, step(0.92, vSeed));
  vec3 lightDirection = normalize(vec3(0.35, 0.75, 0.55));
  float diffuse = 0.45 + 0.55 * abs(dot(normalize(vNormal), lightDirection));
  vec3 color = baseColor * diffuse * mix(0.6, 1.0, relief);
  color += uSignal * uKick * 0.35 * step(0.92, vSeed);
  // The data-stripe emissive grid, modulated by the high band (spec: the
  // signal emissive is band-driven; the map itself is static per pbr.js).
  color += texture2D(uEmissive, vUv).rgb * uHigh * EMISSIVE_HIGH_GAIN * step(0.92, vSeed);
  gl_FragColor = vec4(color, 1.0);
}
`;

/** The rain curtain vertex stage: the shader animates the fall. */
export const rainVert = /* glsl */ `
attribute float aSeed;
uniform float uTime;
uniform float uKick;
uniform float uRainHeight;
varying float vAlpha;
void main() {
  float speed = 7.0 + aSeed * 7.0;
  float y = mod(position.y - uTime * speed, uRainHeight);
  vec3 falling = vec3(position.x + (aSeed - 0.5) * 0.4 * sin(uTime + aSeed * 40.0), y, position.z);
  float density = 0.15 + 0.85 * uKick;
  vAlpha = step(aSeed, density) * (0.2 + 0.8 * uKick);
  vec4 mvPosition = modelViewMatrix * vec4(falling, 1.0);
  gl_PointSize = (2.0 + 4.0 * uKick) * (14.0 / -mvPosition.z);
  gl_Position = projectionMatrix * mvPosition;
}
`;

/** The rain curtain fragment stage: thin vertical ink bars. */
export const rainFrag = /* glsl */ `
uniform vec3 uInk;
varying float vAlpha;
void main() {
  vec2 centered = gl_PointCoord - 0.5;
  float bar = smoothstep(0.12, 0.03, abs(centered.x)) * (1.0 - abs(centered.y) * 2.0);
  if (bar * vAlpha < 0.02) discard;
  gl_FragColor = vec4(uInk, bar * vAlpha);
}
`;

/** The paper floor vertex stage: world position for the grid. */
export const floorVert = /* glsl */ `
varying vec3 vWorld;
void main() {
  vec4 worldPosition = modelMatrix * vec4(position, 1.0);
  vWorld = worldPosition.xyz;
  gl_Position = projectionMatrix * viewMatrix * worldPosition;
}
`;

// The grid and paper grain come from the shared chunks (rule 6).
export const floorFrag = hash + noise + /* glsl */ `
uniform vec3 uPaper;
uniform vec3 uInk;
varying vec3 vWorld;
void main() {
  vec2 cell = fract(vWorld.xz);
  vec2 grid = abs(cell - 0.5);
  float line = smoothstep(0.47, 0.5, max(grid.x, grid.y));
  float grain = (noise(vWorld.xz * 2.0) - 0.5) * 0.06;
  float fade = 1.0 - smoothstep(8.0, 22.0, length(vWorld.xz));
  vec3 color = mix(uPaper, uInk, line * 0.16 * fade) + grain * fade;
  gl_FragColor = vec4(color, 1.0);
}
`;
