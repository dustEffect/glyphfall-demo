// Fish school GLSL: the GPU boids velocity + position compute and the
// instanced swim/render pair; shared chunks imported from gfx/glsl.

import { GLSL_MATH, GLSL_HASH } from '../../gfx/glsl/chunks.js';
import { GLSL_CAUSTICS } from '../../gfx/glsl/caustics.js';

// Boids velocity: 32 hash-offset neighbor samples, torus-wrapped. The
// GPUComputationRenderer prepends the dependency samplers + `resolution`.
export const BOIDS_VELOCITY_FRAGMENT = GLSL_MATH + GLSL_HASH + /* glsl */ `
#define BOID_SAMPLES 32
#define BOID_HASH_SCALE 4096.0
#define BOID_HASH_K_STEP 17.0
#define BOID_MIN_DIST_SQ 0.00000001
#define BOID_WANDER_PHASE 91.7

uniform float uDelta, uTime;
uniform vec3 uAttractor;
uniform float uNeighborRadius, uSeparationRadius;
uniform float uWSeparation, uWAlignment, uWCohesion, uWAttractor, UWander;
uniform float uMaxSpeed, uMinSpeed, uDrag;
uniform vec4 uBoundary; // halfWidth, minY, maxY, softness

void main() {
  vec2 uv = gl_FragCoord.xy / resolution.xy;
  vec3 pos = texture2D(texturePosition, uv).xyz;
  vec3 vel = texture2D(textureVelocity, uv).xyz;
  vec3 sep = vec3(0.0); vec3 ali = vec3(0.0); vec3 coh = vec3(0.0);
  float nearCount = 0.0; float closeCount = 0.0;
  for (int k = 0; k < BOID_SAMPLES; k++) {
    vec2 offset = hash22(uv * BOID_HASH_SCALE
      + vec2(float(k) * BOID_HASH_K_STEP, float(k)));
    vec2 neighborUv = fract(uv + offset);
    vec3 neighborPos = texture2D(texturePosition, neighborUv).xyz;
    float distSq = dot(neighborPos - pos, neighborPos - pos);
    if (distSq < uNeighborRadius * uNeighborRadius) {
      ali += texture2D(textureVelocity, neighborUv).xyz;
      coh += neighborPos;
      nearCount += 1.0;
      if (distSq < uSeparationRadius * uSeparationRadius
          && distSq > BOID_MIN_DIST_SQ) {
        sep += (pos - neighborPos) / distSq;
        closeCount += 1.0;
      }
    }
  }
  vec3 acc = vec3(0.0);
  if (nearCount > 0.0) {
    acc += (ali / nearCount - vel) * uWAlignment;
    acc += (coh / nearCount - pos) * uWCohesion;
  }
  if (closeCount > 0.0) acc += (sep / closeCount) * uWSeparation;
  acc += (uAttractor - pos) * uWAttractor;
  // Wander: smooth per-fish sinusoidal meander (cheap curl feel).
  float phase = hash21(uv * BOID_WANDER_PHASE) * TAU;
  acc.x += sin(uTime * 0.9 + phase) * UWander;
  acc.z += cos(uTime * 0.7 + phase * 1.3) * UWander;
  // Soft boundary steering back into the swim volume.
  acc.x -= smoothstep(uBoundary.x * 0.75, uBoundary.x, abs(pos.x))
    * sign(pos.x) * uBoundary.w;
  acc.y += (1.0 - smoothstep(uBoundary.y, uBoundary.y + uBoundary.w, pos.y)) * uBoundary.w;
  acc.y -= smoothstep(uBoundary.z - uBoundary.w, uBoundary.z, pos.y) * uBoundary.w;
  vel += acc * uDelta;
  vel *= exp(-uDrag * uDelta); // frame-rate independent damping
  float speed = length(vel);
  if (speed > uMaxSpeed) vel *= uMaxSpeed / speed;
  if (speed < uMinSpeed && speed > 0.001) vel *= uMinSpeed / speed;
  gl_FragColor = vec4(vel, 1.0);
}
`;

export const BOIDS_POSITION_FRAGMENT = /* glsl */ `
uniform float uDelta;
void main() {
  vec2 uv = gl_FragCoord.xy / resolution.xy;
  vec3 pos = texture2D(texturePosition, uv).xyz;
  vec3 vel = texture2D(textureVelocity, uv).xyz;
  gl_FragColor = vec4(pos + vel * uDelta, 1.0);
}
`;

// Swim wave along the body axis (model +x): per-instance phase, amplitude
// grows toward the tail and scales with speed (spec ASSETS PROCEDURAIS 1).
export const FISH_VERTEX = GLSL_MATH + GLSL_HASH + /* glsl */ `
#define FISH_FORWARD_EPSILON 0.001
#define FISH_UP_BLEND 0.98
#define FISH_HEAD_STIFF 0.15
#define FISH_SEED_SCALE 91.7
#define FISH_SPEED_LOW 0.4
#define FISH_SPEED_RANGE 0.6
#define FISH_SPEED_CAP 1.5

uniform sampler2D uPositions, uVelocities;
uniform float uTime, uFishScale, uSwimFrequency, uSwimSpeed, uSwimAmplitude;
uniform float uCruiseSpeed;
attribute float axial;  // body-lengths: tail fin < 0, head = 1
attribute vec2 aRef;    // boids texel of this instance
varying vec3 vNormalW, vWorldPos;
varying float vSeed;

void main() {
  vec3 fishPos = texture2D(uPositions, aRef).xyz;
  vec3 velocity = texture2D(uVelocities, aRef).xyz;
  float speed = length(velocity);
  vec3 forward = speed > FISH_FORWARD_EPSILON ? velocity / speed : vec3(1.0, 0.0, 0.0);
  vec3 refUp = abs(forward.y) > FISH_UP_BLEND ? vec3(0.0, 0.0, 1.0) : vec3(0.0, 1.0, 0.0);
  vec3 right = normalize(cross(refUp, forward));
  vec3 up = cross(forward, right);
  float seed = hash21(aRef * FISH_SEED_SCALE + 3.1);
  vSeed = seed;
  float envelope = mix(1.0, FISH_HEAD_STIFF, clamp(axial, 0.0, 1.0));
  float speedFactor = FISH_SPEED_LOW + FISH_SPEED_RANGE
    * clamp(speed / uCruiseSpeed, 0.0, FISH_SPEED_CAP);
  vec3 local = position;
  local.z += sin(axial * uSwimFrequency - uTime * uSwimSpeed
    * (0.5 + speed / uCruiseSpeed) + seed * TAU)
    * uSwimAmplitude * envelope * speedFactor;
  vec3 world = fishPos + (forward * local.x + up * local.y + right * local.z) * uFishScale;
  vNormalW = forward * normal.x + up * normal.y + right * normal.z;
  vWorldPos = world;
  gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
}
`;

// Half-lambert under the surface light, palette gradient albedo per instance,
// caustics projected from above (spec: on the fish), exp2 fog like the reef.
export const FISH_FRAGMENT = GLSL_MATH + GLSL_CAUSTICS + /* glsl */ `
#define FISH_LAMBERT_BIAS 0.5
#define FISH_SEED_POWER 3.0
#define FISH_SEED_GAIN 2.0

uniform vec3 uColorFrom, uColorTo, uLightDir, uLightColor, uAmbientColor;
uniform vec3 uCausticColor, uFogColor;
uniform float uColorVariation, uCausticScale, uCausticStrength, uFogDensity;
uniform float uTime;
varying vec3 vNormalW, vWorldPos;
varying float vSeed;

void main() {
  vec3 normalW = normalize(vNormalW);
  if (!gl_FrontFacing) normalW = -normalW; // DoubleSide + arbitrary winding
  float tint = pow(vSeed, FISH_SEED_POWER) * uColorVariation * FISH_SEED_GAIN;
  vec3 albedo = mix(uColorFrom, uColorTo, clamp(tint, 0.0, 1.0));
  float lambert = dot(normalW, uLightDir) * FISH_LAMBERT_BIAS + FISH_LAMBERT_BIAS;
  vec3 color = albedo * (uAmbientColor + uLightColor * lambert);
  float caustic = causticsTileable(vWorldPos.xz * uCausticScale, uTime)
    * uCausticStrength * max(normalW.y, 0.0);
  color += uCausticColor * caustic;
  float viewDepth = length(vWorldPos - cameraPosition);
  float fogFactor = 1.0 - exp(-uFogDensity * uFogDensity * viewDepth * viewDepth);
  color = mix(color, uFogColor, clamp(fogFactor, 0.0, 1.0));
  gl_FragColor = vec4(color, 1.0);
}
`;
