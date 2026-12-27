/**
 * The Act 3 attractor shader chunks (T08): the full-screen vertex stage,
 * the step pass (one fragment per particle texel, integrating the blended
 * Lorenz/Aizawa/Thomas field), the trail fade pass, the particle draw
 * vertex/fragment (velocity ramp sprite) and the composite (time-weighted
 * trail mean over the background). The step shader mirrors
 * core/attractors.js line for line; the velocity ramp is the restricted
 * palette, not a generic gradient. Chunks are defined once here and
 * imported by gfx/simulations/attractors.js.
 */
import { PALETTE, TRAIL_FADE } from '../../core/config.js';
import {
  AIZAWA_PARAMS,
  ATTRACTOR_CENTERS,
  ATTRACTOR_MORPH_RANGE,
  ATTRACTOR_SCALES,
  ATTRACTOR_STEP_DT,
  ATTRACTOR_SUBSTEPS,
  LORENZ_PARAMS,
  THOMAS_B,
} from '../../core/attractors.js';
import { hash } from '../glsl.js';

/** Per-particle contribution of the velocity ramp to the color sum. */
const PARTICLE_CONTRIBUTION = 0.4;

/** Scale of the per-pixel count sum stored in the feedback alpha channel. */
const PARTICLE_COUNT_SCALE = 0.001;

/** Blend of ink toward paper for the slow end of the velocity ramp. */
const SLOW_BLEND = 0.3;

/**
 * Format a JS number as a GLSL float literal (integers get a decimal
 * point so the constant stays a float constant expression).
 * @param {number} value
 * @returns {string}
 */
const glslFloat = (value) => (Number.isInteger(value) ? `${value}.0` : String(value));

/**
 * A #rrggbb hex to [r, g, b] in 0..1 (same approach as gfx/pbr.js,
 * which keeps its copy private).
 * @param {string} hex
 * @returns {number[]}
 */
const hexToRgb01 = (hex) => [
  parseInt(hex.slice(1, 3), 16) / 255,
  parseInt(hex.slice(3, 5), 16) / 255,
  parseInt(hex.slice(5, 7), 16) / 255,
];

/**
 * The velocity ramp endpoints, computed from the palette: slow is ink
 * blended toward paper (a warm dark), fast is the signal red. Named
 * GLSL constants in the draw shader.
 */
const slowChannels = hexToRgb01(PALETTE.ink).map(
  (channel, index) =>
    channel * (1 - SLOW_BLEND) + hexToRgb01(PALETTE.paper)[index] * SLOW_BLEND,
);
const fastChannels = hexToRgb01(PALETTE.signal);
const velocitySlow = slowChannels.map((channel) => channel.toFixed(4)).join(', ');
const velocityFast = fastChannels.map((channel) => channel.toFixed(4)).join(', ');

/** Shared fullscreen vertex: the quad covers the bound target. */
export const attractorVert = /* glsl */ `
varying vec2 vUv;

void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

/**
 * The step pass: one fragment per particle texel, integrating the
 * blended field with ATTRACTOR_SUBSTEPS Euler substeps. The ODE bodies,
 * parameters, frame scales, dt and substep count are named constants
 * mirroring core/attractors.js; the first frame seeds the field from
 * the shared hash chunk in the Lorenz basin.
 */
export const attractorStepFrag = /* glsl */ `
uniform sampler2D uState;
uniform float uMorph;
uniform float uFirstFrame;
uniform vec2 uSimSize;
uniform float uCount;

const float LORENZ_SIGMA = ${glslFloat(LORENZ_PARAMS.sigma)};
const float LORENZ_RHO = ${glslFloat(LORENZ_PARAMS.rho)};
const float LORENZ_BETA = ${glslFloat(LORENZ_PARAMS.beta)};
const float AIZAWA_A = ${glslFloat(AIZAWA_PARAMS.a)};
const float AIZAWA_B = ${glslFloat(AIZAWA_PARAMS.b)};
const float AIZAWA_C = ${glslFloat(AIZAWA_PARAMS.c)};
const float AIZAWA_D = ${glslFloat(AIZAWA_PARAMS.d)};
const float AIZAWA_E = ${glslFloat(AIZAWA_PARAMS.e)};
const float AIZAWA_F = ${glslFloat(AIZAWA_PARAMS.f)};
const float THOMAS_B = ${glslFloat(THOMAS_B)};
const float SCALE_LORENZ = ${glslFloat(ATTRACTOR_SCALES.lorenz)};
const float SCALE_AIZAWA = ${glslFloat(ATTRACTOR_SCALES.aizawa)};
const float SCALE_THOMAS = ${glslFloat(ATTRACTOR_SCALES.thomas)};
const float MORPH_RANGE = ${glslFloat(ATTRACTOR_MORPH_RANGE)};
const float ATTRACTOR_STEP_DT = ${glslFloat(ATTRACTOR_STEP_DT)};
const int ATTRACTOR_SUBSTEPS = ${ATTRACTOR_SUBSTEPS};
const float BASIN_DIAMETER = 0.8;
const float BASIN_CENTER_Z = ${glslFloat(ATTRACTOR_CENTERS.lorenz[2])};

${hash}

vec3 morphWeights(float phase) {
  float t = clamp(phase, 0.0, MORPH_RANGE);
  float lorenz = t <= 1.0 ? 1.0 - t : 0.0;
  float thomas = t >= 1.0 ? t - 1.0 : 0.0;
  return vec3(lorenz, 1.0 - lorenz - thomas, thomas);
}

vec3 blended(vec3 p) {
  vec3 w = morphWeights(uMorph);
  vec3 lorenzFrame = p / SCALE_LORENZ;
  vec3 aizawaFrame = p / SCALE_AIZAWA;
  vec3 thomasFrame = p / SCALE_THOMAS;
  vec3 dLorenz = vec3(
    LORENZ_SIGMA * (lorenzFrame.y - lorenzFrame.x),
    lorenzFrame.x * (LORENZ_RHO - lorenzFrame.z) - lorenzFrame.y,
    lorenzFrame.x * lorenzFrame.y - LORENZ_BETA * lorenzFrame.z
  );
  float radius2 = aizawaFrame.x * aizawaFrame.x + aizawaFrame.y * aizawaFrame.y;
  vec3 dAizawa = vec3(
    (aizawaFrame.z - AIZAWA_B) * aizawaFrame.x - AIZAWA_D * aizawaFrame.y,
    AIZAWA_D * aizawaFrame.x + (aizawaFrame.z - AIZAWA_B) * aizawaFrame.y,
    AIZAWA_C + AIZAWA_A * aizawaFrame.z
      - (aizawaFrame.z * aizawaFrame.z * aizawaFrame.z) / 3.0
      - radius2 * (1.0 + AIZAWA_E * aizawaFrame.z)
      + AIZAWA_F * aizawaFrame.z * aizawaFrame.x * aizawaFrame.x * aizawaFrame.x
  );
  vec3 dThomas = vec3(
    sin(thomasFrame.y) - THOMAS_B * thomasFrame.x,
    sin(thomasFrame.z) - THOMAS_B * thomasFrame.y,
    sin(thomasFrame.x) - THOMAS_B * thomasFrame.z
  );
  return w.x * dLorenz / SCALE_LORENZ + w.y * dAizawa / SCALE_AIZAWA + w.z * dThomas / SCALE_THOMAS;
}

void main() {
  vec2 texel = gl_FragCoord.xy - 0.5;
  float index = gl_FragCoord.y * uSimSize.x + gl_FragCoord.x - 0.5;
  if (index >= uCount) discard;
  vec3 position;
  if (uFirstFrame > 0.5) {
    vec3 seed = vec3(
      hash(texel),
      hash(texel + vec2(31.7, 11.9)),
      hash(texel + vec2(71.3, 27.1))
    );
    position = vec3(
      (seed.x - 0.5) * BASIN_DIAMETER,
      (seed.y - 0.5) * BASIN_DIAMETER,
      BASIN_CENTER_Z + (seed.z - 0.5) * BASIN_DIAMETER
    );
  } else {
    position = texture2D(uState, (texel + 0.5) / uSimSize).rgb;
  }
  for (int i = 0; i < ATTRACTOR_SUBSTEPS; i += 1) {
    position += ATTRACTOR_STEP_DT * blended(position);
  }
  gl_FragColor = vec4(position, length(blended(position)));
}
`;

/**
 * The fade fragment for a trail fade value: the ping-pong feedback
 * multiplies the previous accumulation by the fade before new
 * particles are added on top.
 * @param {number} fade The fade per frame (0..1).
 * @returns {string}
 */
export const buildFadeFrag = (fade) =>
  /* glsl */ `
varying vec2 vUv;
uniform sampler2D uTrail;

const float TRAIL_FADE = ${glslFloat(fade)};

void main() {
  gl_FragColor = texture2D(uTrail, vUv) * TRAIL_FADE;
}
`;

/** The fade pass with the config's TRAIL_FADE (0.96). */
export const attractorFadeFrag = buildFadeFrag(TRAIL_FADE);

/**
 * The particle draw vertex: the position attribute is the draw-count
 * carrier (zeros); aUv selects the particle's texel, so every particle
 * fetches its own state in the vertex stage. The projection is done by
 * hand against the injected camera basis, matching the shared-frame
 * units of the state grid.
 */
export const attractorDrawVert = /* glsl */ `
attribute vec2 aUv;

uniform sampler2D uState;
uniform vec3 uCameraPosition;
uniform vec3 uCameraRight;
uniform vec3 uCameraUp;
uniform vec3 uCameraForward;
uniform float uTanHalfFov;
uniform float uKick;
uniform float uBand;
uniform float uPointScale;

varying float vSpeed;

const float SPEED_NORM = 4.0;
const float DRAW_NEAR = 0.5;

void main() {
  vec4 state = texture2D(uState, aUv);
  vSpeed = clamp(state.a / SPEED_NORM, 0.0, 1.0);
  vec3 relative = state.rgb - uCameraPosition;
  float depth = -dot(relative, uCameraForward);
  float lateral = dot(relative, uCameraRight);
  float vertical = dot(relative, uCameraUp);
  if (depth <= DRAW_NEAR) {
    gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
    gl_PointSize = 0.0;
    return;
  }
  gl_Position = vec4(lateral / (depth * uTanHalfFov), vertical / (depth * uTanHalfFov), 0.0, 1.0);
  float sizeBoost = 1.0 + 0.5 * uKick + 0.6 * uBand;
  gl_PointSize = clamp(uPointScale * sizeBoost / depth, 1.0, 8.0);
}
`;

/**
 * The particle draw fragment: a soft sprite adding its velocity-ramp
 * color to the color sum and a scaled one to the count sum. The sums
 * (not the mean) are what the additive blend accumulates race-free.
 */
export const attractorDrawFrag = /* glsl */ `
varying float vSpeed;

const vec3 VELOCITY_SLOW = vec3(${velocitySlow});
const vec3 VELOCITY_FAST = vec3(${velocityFast});
const float PARTICLE_CONTRIBUTION = ${PARTICLE_CONTRIBUTION};
const float PARTICLE_COUNT_SCALE = ${PARTICLE_COUNT_SCALE};

void main() {
  float distanceToCenter = length(gl_PointCoord - vec2(0.5));
  float falloff = smoothstep(0.5, 0.12, distanceToCenter);
  vec3 ramp = mix(VELOCITY_SLOW, VELOCITY_FAST, vSpeed);
  gl_FragColor = vec4(ramp * PARTICLE_CONTRIBUTION * falloff, PARTICLE_COUNT_SCALE * falloff);
}
`;

/**
 * The composite: divide the color sum by the count sum to get the
 * time-weighted trail mean, expose it with the band/kick brightness
 * boost, over the background. No depth: the mean flattens density, and
 * the velocity ramp carries the structure.
 */
export const attractorCompositeFrag = /* glsl */ `
varying vec2 vUv;
uniform sampler2D uTrail;
uniform vec3 uBackground;
uniform float uKick;
uniform float uBand;

const float COUNT_SCALE = ${PARTICLE_COUNT_SCALE};
const float COMPOSITE_EXPOSURE = 4.0;

void main() {
  vec4 trail = texture2D(uTrail, vUv);
  float count = trail.a / COUNT_SCALE;
  vec3 color = count > 0.01
    ? (trail.rgb / count) * COMPOSITE_EXPOSURE * (1.0 + 0.6 * uBand + 0.5 * uKick)
    : vec3(0.0);
  gl_FragColor = vec4(uBackground + color, 1.0);
}
`;
