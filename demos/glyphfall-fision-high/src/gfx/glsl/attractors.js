// Shaders of act 3 (S:23): GPU integration of the Lorenz, Aizawa and Thomas attractors, the
// particle points drawn from the position texture, and the ping-pong trail fade (fade 0.96).
import { hashChunk } from './hash.js';

/**
 * Blended velocity field shared by the step shader (to integrate) and the particle vertex
 * shader (to colour by speed), so both always agree. World position in, world velocity out.
 * Each attractor runs in its own native space: world = (native - centre) * scale. The *_SPEED
 * consts equalise their very different native time scales (Thomas is far slower than Lorenz).
 * Needs the defines of the scene (LORENZ_*, AIZAWA_*, THOMAS_*) and `uniform vec3 uWeights`.
 */
const attractorFieldChunk = /* glsl */ `
const float LORENZ_SPEED = 1.0;
const float AIZAWA_SPEED = 3.0;
const float THOMAS_SPEED = 18.0;
const float AIZAWA_CUBE_DIVISOR = 3.0;

uniform vec3 uWeights;

vec3 lorenzVelocity(vec3 world) {
  vec3 q = world / LORENZ_SCALE + LORENZ_CENTER;
  vec3 d = vec3(LORENZ_SIGMA * (q.y - q.x), q.x * (LORENZ_RHO - q.z) - q.y, q.x * q.y - LORENZ_BETA * q.z);
  return d * LORENZ_SCALE * LORENZ_SPEED;
}

vec3 aizawaVelocity(vec3 world) {
  vec3 q = world / AIZAWA_SCALE + AIZAWA_CENTER;
  float zb = q.z - AIZAWA_B;
  float radial = q.x * q.x + q.y * q.y;
  vec3 d = vec3(
    zb * q.x - AIZAWA_D * q.y,
    AIZAWA_D * q.x + zb * q.y,
    AIZAWA_C + AIZAWA_A * q.z - q.z * q.z * q.z / AIZAWA_CUBE_DIVISOR
      - radial * (1.0 + AIZAWA_E * q.z) + AIZAWA_F * q.z * q.x * q.x * q.x);
  return d * AIZAWA_SCALE * AIZAWA_SPEED;
}

vec3 thomasVelocity(vec3 world) {
  vec3 q = world / THOMAS_SCALE;
  vec3 d = sin(q.yzx) - THOMAS_B * q;
  return d * THOMAS_SCALE * THOMAS_SPEED;
}

vec3 attractorVelocity(vec3 world) {
  return uWeights.x * lorenzVelocity(world) + uWeights.y * aizawaVelocity(world) + uWeights.z * thomasVelocity(world);
}
`;

/**
 * One explicit Euler step of every particle (render into the other ping-pong target).
 * RGBA = world xyz and age in seconds. A particle respawns at its seed (uSeed, sampled inside
 * the SDF atlas glyphs, S:16) when its hashed lifetime runs out, when it escapes BOUND_RADIUS or turns NaN, so the cloud
 * never drains away while the field morphs. Prepend the scene defines; use fullscreenVertex.
 * @type {string}
 */
export const attractorStepFragment = /* glsl */ `
${hashChunk}
${attractorFieldChunk}

const float LIFE_MIN_SECONDS = 4.0;
const float LIFE_MAX_SECONDS = 12.0;
const float BOUND_RADIUS = 4.0;
const float HASH_DOMAIN = 4096.0;

varying vec2 vUv;
uniform sampler2D uPositions;
uniform float uTimeStep;
uniform float uDeltaSeconds;
uniform sampler2D uSeed;

void main() {
  vec4 state = texture2D(uPositions, vUv);
  vec3 world = state.xyz + attractorVelocity(state.xyz) * uTimeStep;
  float age = state.w + uDeltaSeconds;
  float life = mix(LIFE_MIN_SECONDS, LIFE_MAX_SECONDS, hash21(vUv * HASH_DOMAIN));
  bool lost = any(isnan(world)) || any(isinf(world)) || length(world) > BOUND_RADIUS;
  if (lost || age > life) {
    world = texture2D(uSeed, vUv).xyz;
    age = 0.0;
  }
  gl_FragColor = vec4(world, age);
}
`;

/**
 * Draws particle `gl_VertexID` from the position texture (side x side texels). Point size grows
 * with the low band and shrinks with distance; colour runs ink -> signal -> paper with speed
 * (S:23 "cor por velocidade"), never white 1 px dots. Prepend the scene defines.
 * @type {string}
 */
export const particleVertex = /* glsl */ `
${attractorFieldChunk}

const float SPEED_FOR_FULL_COLOR = 6.0;
const float SIGNAL_AT = 0.45;
const float SIZE_JITTER = 0.5;

uniform sampler2D uPositions;
uniform int uSide;
uniform float uPointSize;
uniform float uLow;
uniform float uReferenceDistance;
uniform vec3 uColorSlow;
uniform vec3 uColorMid;
uniform vec3 uColorFast;
varying vec3 vColor;

void main() {
  ivec2 texel = ivec2(gl_VertexID % uSide, gl_VertexID / uSide);
  vec3 world = texelFetch(uPositions, texel, 0).xyz;
  float speed = clamp(length(attractorVelocity(world)) / SPEED_FOR_FULL_COLOR, 0.0, 1.0);
  vColor = speed < SIGNAL_AT
    ? mix(uColorSlow, uColorMid, speed / SIGNAL_AT)
    : mix(uColorMid, uColorFast, (speed - SIGNAL_AT) / (1.0 - SIGNAL_AT));
  vec4 viewPosition = modelViewMatrix * vec4(world, 1.0);
  float jitter = 1.0 + SIZE_JITTER * (position.x - 0.5);
  gl_PointSize = uPointSize * jitter * (1.0 + uLow) * uReferenceDistance / max(-viewPosition.z, 1.0);
  gl_Position = projectionMatrix * viewPosition;
}
`;

/**
 * Soft round point, additive: each point adds a little light to the trail target, so dense
 * orbits glow while single particles stay faint (keeps the whites below the bloom threshold).
 * @type {string}
 */
export const particleFragment = /* glsl */ `
const float PARTICLE_INTENSITY = 0.0035;
const float EDGE_SOFTNESS = 0.5;

uniform float uKick;
varying vec3 vColor;

void main() {
  float radius = length(gl_PointCoord - 0.5) * 2.0;
  float falloff = 1.0 - smoothstep(1.0 - EDGE_SOFTNESS, 1.0, radius);
  if (falloff <= 0.0) discard;
  gl_FragColor = vec4(vColor * falloff * PARTICLE_INTENSITY * (1.0 + uKick), 1.0);
}
`;

/**
 * Trail pass: uBase + texture * uFade. With uFade = trail fade and uBase = 0 it is the
 * ping-pong decay (S:23, no history buffers); with uFade = 1 and uBase = ink it composites the
 * trails over the background into the scene target. Use fullscreenVertex.
 * @type {string}
 */
export const trailFadeFragment = /* glsl */ `
varying vec2 vUv;
uniform sampler2D uSource;
uniform float uFade;
uniform vec3 uBase;

void main() {
  gl_FragColor = vec4(uBase + texture2D(uSource, vUv).rgb * uFade, 1.0);
}
`;
