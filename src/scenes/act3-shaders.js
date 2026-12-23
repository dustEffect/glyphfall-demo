// Act 3 GLSL: the attractor vector-field chunk, the quad vertex pass, the
// RK2 simulation fragment, the speed-colored points shaders and the trail
// fade and composite fragments. Each chunk is defined here once (contract
// rule 6); the sim and points compose the shared gfx chunks and the physics
// module's seed layout.

import { PALETTE } from "../config.js";
import { hashChunk, sdfChunk } from "../gfx/glsl-chunks.js";
import { SEED_SPREAD_XY, SEED_Z_MIN, SEED_Z_MAX, paletteLinear } from "./act3-physics.js";

// --- GLSL chunks: scene-specific, composed from the shared chunks ---------
// The attractor parameters interpolate from JS so the seed cloud and the
// shader reseed share one source (contract rule 5: named constants only).

const ATTRACTOR_FIELD_CHUNK = /* glsl */ `
// Lorenz, Aizawa and Thomas vector fields (classic parameters) and their
// weighted blend. Dependencies: none.
#define LORENZ_SIGMA 10.0
#define LORENZ_RHO 28.0
#define LORENZ_BETA ${(8 / 3).toFixed(7)}
#define AIZAWA_A 0.95
#define AIZAWA_B 0.7
#define AIZAWA_C 0.6
#define AIZAWA_D 3.5
#define AIZAWA_E 0.25
#define AIZAWA_F 0.1
#define THOMAS_BETA 0.19
#define SIM_SUBSTEPS 4
#define RESEED_BOUND 60.0
#define SEED_SPREAD_XY ${SEED_SPREAD_XY.toFixed(1)}
#define SEED_Z_MIN ${SEED_Z_MIN.toFixed(1)}
#define SEED_Z_SPAN ${(SEED_Z_MAX - SEED_Z_MIN).toFixed(1)}

vec3 fieldLorenz(vec3 p) {
  return vec3(
    LORENZ_SIGMA * (p.y - p.x),
    p.x * (LORENZ_RHO - p.z) - p.y,
    p.x * p.y - LORENZ_BETA * p.z);
}

vec3 fieldAizawa(vec3 p) {
  return vec3(
    (p.z - AIZAWA_B) * p.x - AIZAWA_D * p.y,
    AIZAWA_D * p.x + (p.z - AIZAWA_B) * p.y,
    AIZAWA_C + AIZAWA_A * p.z - p.z * p.z * p.z / 3.0
      - (p.x * p.x + p.y * p.y) * (1.0 + AIZAWA_E * p.z)
      + AIZAWA_F * p.z * p.x * p.x * p.x);
}

vec3 fieldThomas(vec3 p) {
  return vec3(
    sin(p.y) - THOMAS_BETA * p.x,
    sin(p.z) - THOMAS_BETA * p.y,
    sin(p.x) - THOMAS_BETA * p.z);
}

vec3 attractorField(vec3 p, vec3 weights) {
  return weights.x * fieldLorenz(p)
    + weights.y * fieldAizawa(p)
    + weights.z * fieldThomas(p);
}
`;

export const QUAD_VERTEX = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

export const SIM_FRAGMENT = hashChunk + ATTRACTOR_FIELD_CHUNK + /* glsl */ `
uniform sampler2D uPositions;
uniform float uDelta;
uniform float uTime;
uniform vec3 uWeights;
varying vec2 vUv;

// Reseed diverged or NaN particles back into the seed cloud. Deterministic
// in (uv, time): no Math.random anywhere (contract: seeded PRNG only).
vec3 reseed(vec2 uv) {
  vec3 r = vec3(
    hash12(uv * 91.7 + uTime),
    hash12(uv * 57.3 - uTime),
    hash12(uv * 23.9 + uTime * 0.5));
  return vec3(
    (r.x * 2.0 - 1.0) * SEED_SPREAD_XY,
    (r.y * 2.0 - 1.0) * SEED_SPREAD_XY,
    SEED_Z_MIN + r.z * SEED_Z_SPAN);
}

void main() {
  vec3 p = texture2D(uPositions, vUv).xyz;
  // Midpoint (RK2) substeps: the Lorenz field is too stiff for one real step.
  float h = uDelta / float(SIM_SUBSTEPS);
  for (int i = 0; i < SIM_SUBSTEPS; i += 1) {
    vec3 k1 = attractorField(p, uWeights);
    vec3 k2 = attractorField(p + 0.5 * h * k1, uWeights);
    p += h * k2;
  }
  bool diverged = any(notEqual(p, p)) || any(greaterThan(abs(p), vec3(RESEED_BOUND)));
  if (diverged) {
    p = reseed(vUv);
  }
  gl_FragColor = vec4(p, 1.0);
}
`;

export const POINTS_VERTEX = ATTRACTOR_FIELD_CHUNK + /* glsl */ `
uniform sampler2D uPositions;
uniform vec3 uWeights;
uniform float uPointSize; // world units, band-modulated from JS
uniform float uPointScale; // viewport pixels per world unit at unit distance
varying float vSpeedT;
// Characteristic speed per attractor: the blended reference keeps the color
// ramp meaningful across the morph.
#define SPEED_REF_LORENZ 30.0
#define SPEED_REF_AIZAWA 8.0
#define SPEED_REF_THOMAS 1.5

void main() {
  // GPGPU pattern: the position attribute carries the texture reference
  // (u, v, 0); the real position lives in the simulation texture.
  vec3 p = texture2D(uPositions, position.xy).xyz;
  vec3 velocity = attractorField(p, uWeights);
  float speedRef = dot(uWeights, vec3(SPEED_REF_LORENZ, SPEED_REF_AIZAWA, SPEED_REF_THOMAS));
  vSpeedT = clamp(length(velocity) / speedRef, 0.0, 1.0);
  vec4 mvPosition = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mvPosition;
  gl_PointSize = max(uPointSize * uPointScale / max(-mvPosition.z, 0.1), 1.0);
}
`;

// Speed ramp through the restricted palette: signal -> paper by speed. Ink
// belongs to the typography and gold to the Mandelbulb (spec), so this act
// never uses them; on a black trail background dark points would vanish.
const rampVec3 = (hex) => {
  const [r, g, b] = paletteLinear(hex);
  return `vec3(${r.toFixed(4)}, ${g.toFixed(4)}, ${b.toFixed(4)})`;
};

export const POINTS_FRAGMENT = sdfChunk + /* glsl */ `
uniform float uGlow; // band-modulated brightness (contract: particles react to the music)
varying float vSpeedT;
const vec3 RAMP_SIGNAL = ${rampVec3(PALETTE.signal)};
const vec3 RAMP_PAPER = ${rampVec3(PALETTE.paper)};

vec3 speedRamp(float t) {
  return mix(RAMP_SIGNAL, RAMP_PAPER, t);
}

void main() {
  float d = sdCircle(gl_PointCoord - vec2(0.5), 0.5);
  float mask = 1.0 - smoothstep(-0.08, 0.0, d);
  if (mask <= 0.001) {
    discard;
  }
  gl_FragColor = vec4(speedRamp(vSpeedT) * uGlow * mask, mask);
}
`;

export const TRAIL_FRAGMENT = /* glsl */ `
uniform sampler2D uTrail;
uniform float uFade; // TRAIL_FADE from JS: single source for the 0.96 spec fade
varying vec2 vUv;
void main() {
  gl_FragColor = vec4(texture2D(uTrail, vUv).rgb * uFade, 1.0);
}
`;

export const COMPOSITE_FRAGMENT = /* glsl */ `
uniform sampler2D uTrail;
varying vec2 vUv;
void main() {
  gl_FragColor = vec4(texture2D(uTrail, vUv).rgb, 1.0);
}
`;
