// Shaders of the act 2 Mandelbulb (S:22): the half-resolution raymarch with orbit-trap colour,
// soft shadows, AO and volumetric fog from the 3D noise volume (S:18), and the depth-aware upsample back to full resolution.
import { Color } from 'three';
import { config } from '../../core/config.js';
import { defineBlock } from './defines.js';
import { hashChunk } from './hash.js';

/**
 * Raymarches the Mandelbulb distance estimator (power from uPower) at most MAX_STEPS steps.
 * Colour comes from the orbit trap through the palette LUT (gold, S:9); light is a key light
 * with soft shadows plus AO; volumetric fog sampled from uNoiseVolume lies over it. Writes HDR rgb and the hit distance, normalised to 0..1, in alpha
 * for upsampleFragment. Prepend mandelbulbDefines().
 * @type {string}
 */
export const mandelbulbFragment = /* glsl */ `
${hashChunk}

const float MAX_DISTANCE = 8.0;
const float BOUND_RADIUS = 1.6;
const float MIN_RADIUS = 1.0e-4;
const float TRAP_START = 1.0e4;
const float TRAP_RANGE = 1.4;
// Only the warm first third of the cosine cycle: past it the palette turns blue (no gold, S:9).
const float PALETTE_SPAN = 0.35;
const float STEP_SAFETY = 0.85;
const float SHADOW_MIN_STEP = 0.01;
const float SHADOW_MAX_STEP = 0.2;
const float SHADOW_START = 0.01;
const float AO_STEP = 0.06;
const float AO_FALLOFF = 0.75;
const float AO_STRENGTH = 2.5;
const vec3 LIGHT_DIRECTION = vec3(0.55, 0.65, 0.5);
const float AMBIENT = 0.18;
const float KEY_LIGHT = 1.2;
const float RIM_POWER = 3.0;
const float RIM_GAIN = 1.4;
const float KICK_GLOW = 0.9;
const float LOW_GLOW = 0.5;
const float HAZE_GAIN = 0.08;
const float HAZE_FALLOFF = 1.8;
const float DITHER = 0.004;
const float FOG_JITTER_OFFSET = 17.0;
const float FOG_BASE_GLOW = 0.1;
const float FOG_KICK_GLOW = 0.3;
const float FOG_LOW_GLOW = 0.1;

varying vec2 vUv;
uniform vec3 uCameraPosition;
uniform vec3 uCameraRight;
uniform vec3 uCameraUp;
uniform vec3 uCameraForward;
uniform float uTanHalfFov;
uniform float uAspect;
uniform float uPower;
uniform float uKick;
uniform float uLow;
uniform sampler2D uPaletteLut;
uniform highp sampler3D uNoiseVolume;
uniform float uTime;

// Hubbard-Douady potential estimate: 0.5 * log(r) * r / dr. The trap keeps the closest
// squared radius the orbit reaches, which is what the palette is indexed by.
float mandelbulbDistance(vec3 point, out float trap) {
  vec3 orbit = point;
  float derivative = 1.0;
  float radius = length(orbit);
  trap = TRAP_START;
  for (int iteration = 0; iteration < MAX_ITERATIONS; iteration++) {
    radius = max(length(orbit), MIN_RADIUS);
    if (radius > BAILOUT) break;
    float theta = acos(clamp(orbit.z / radius, -1.0, 1.0)) * uPower;
    float phi = atan(orbit.y, orbit.x) * uPower;
    derivative = pow(radius, uPower - 1.0) * uPower * derivative + 1.0;
    orbit = pow(radius, uPower) * vec3(sin(theta) * cos(phi), sin(theta) * sin(phi), cos(theta)) + point;
    trap = min(trap, dot(orbit, orbit));
  }
  return 0.5 * log(radius) * radius / derivative;
}

float sceneDistance(vec3 point) {
  float trap;
  return mandelbulbDistance(point, trap);
}

vec3 sceneNormal(vec3 point) {
  vec2 offset = vec2(SURFACE_EPSILON, 0.0);
  return normalize(vec3(
    sceneDistance(point + offset.xyy) - sceneDistance(point - offset.xyy),
    sceneDistance(point + offset.yxy) - sceneDistance(point - offset.yxy),
    sceneDistance(point + offset.yyx) - sceneDistance(point - offset.yyx)));
}

// Entry and exit of the bounding sphere, so rays that miss the bulb cost no march at all.
vec2 boundInterval(vec3 origin, vec3 direction) {
  float along = dot(origin, direction);
  float discriminant = along * along - dot(origin, origin) + BOUND_RADIUS * BOUND_RADIUS;
  if (discriminant < 0.0) return vec2(-1.0);
  float halfChord = sqrt(discriminant);
  return vec2(max(-along - halfChord, 0.0), min(-along + halfChord, MAX_DISTANCE));
}

float marchRay(vec3 origin, vec3 direction, out float trap) {
  vec2 interval = boundInterval(origin, direction);
  trap = TRAP_START;
  if (interval.y <= 0.0) return -1.0;
  float travelled = interval.x;
  for (int marchStep = 0; marchStep < MAX_STEPS; marchStep++) {
    float stepDistance = mandelbulbDistance(origin + direction * travelled, trap);
    if (stepDistance < SURFACE_EPSILON * travelled) return travelled;
    travelled += stepDistance * STEP_SAFETY;
    if (travelled > interval.y) break;
  }
  return -1.0;
}

// Penumbra from the closest miss along the shadow ray (Quilez soft shadows).
float softShadow(vec3 origin, vec3 direction) {
  float light = 1.0;
  float travelled = SHADOW_START;
  for (int marchStep = 0; marchStep < SHADOW_STEPS; marchStep++) {
    float stepDistance = sceneDistance(origin + direction * travelled);
    light = min(light, SHADOW_SOFTNESS * stepDistance / travelled);
    if (light < 0.0 || travelled > BOUND_RADIUS * 2.0) break;
    travelled += clamp(stepDistance, SHADOW_MIN_STEP, SHADOW_MAX_STEP);
  }
  return clamp(light, 0.0, 1.0);
}

float ambientOcclusion(vec3 point, vec3 normal) {
  float occlusion = 0.0;
  float weight = 1.0;
  for (int aoStep = 1; aoStep <= AO_STEPS; aoStep++) {
    float probe = AO_STEP * float(aoStep);
    occlusion += weight * (probe - sceneDistance(point + normal * probe));
    weight *= AO_FALLOFF;
  }
  return clamp(1.0 - AO_STRENGTH * occlusion, 0.0, 1.0);
}

vec3 background(vec3 direction) {
  float haze = pow(max(dot(direction, -normalize(uCameraPosition)), 0.0), HAZE_FALLOFF);
  return mix(INK_COLOR, PAPER_COLOR, haze * HAZE_GAIN * (1.0 + uLow));
}

vec3 shadeSurface(vec3 point, vec3 direction, float trap) {
  vec3 normal = sceneNormal(point);
  vec3 lightDirection = normalize(LIGHT_DIRECTION);
  vec3 albedo = texture2D(uPaletteLut, vec2(clamp(sqrt(trap) / TRAP_RANGE, 0.0, 1.0) * PALETTE_SPAN, 0.5)).rgb;
  float diffuse = max(dot(normal, lightDirection), 0.0);
  float shadow = diffuse > 0.0 ? softShadow(point + normal * SURFACE_EPSILON, lightDirection) : 0.0;
  float occlusion = ambientOcclusion(point, normal);
  float rim = pow(1.0 - max(dot(normal, -direction), 0.0), RIM_POWER) * RIM_GAIN;
  vec3 color = albedo * (AMBIENT * occlusion + KEY_LIGHT * diffuse * shadow);
  return color + GOLD_COLOR * rim * occlusion * (uKick * KICK_GLOW + uLow * LOW_GLOW);
}

// Volumetric fog (S:18): marches the view ray through the drifting 3D noise volume up to the
// hit (or FOG_MAX_DISTANCE), jittered per pixel, and blends an ink-to-gold glow by transmittance.
vec3 applyFog(vec3 color, vec3 direction, float hit) {
  float reach = hit < 0.0 ? FOG_MAX_DISTANCE : min(hit, FOG_MAX_DISTANCE);
  float stepLength = reach / float(FOG_STEPS);
  float jitter = hash21(gl_FragCoord.xy + FOG_JITTER_OFFSET);
  vec3 drift = vec3(0.0, 0.0, uTime * FOG_DRIFT_PER_SECOND);
  float transmittance = 1.0;
  for (int fogStep = 0; fogStep < FOG_STEPS; fogStep++) {
    vec3 point = uCameraPosition + direction * (float(fogStep) + jitter) * stepLength;
    float noise = texture(uNoiseVolume, point * FOG_NOISE_SCALE + drift).r;
    transmittance *= exp(-max(noise - FOG_THRESHOLD, 0.0) * FOG_DENSITY * stepLength);
  }
  float glow = clamp(FOG_BASE_GLOW + uKick * FOG_KICK_GLOW + uLow * FOG_LOW_GLOW, 0.0, 1.0);
  return mix(mix(INK_COLOR, GOLD_COLOR, glow), color, transmittance);
}

void main() {
  vec2 screen = vUv * 2.0 - 1.0;
  vec3 direction = normalize(uCameraForward
    + (screen.x * uAspect * uCameraRight + screen.y * uCameraUp) * uTanHalfFov);
  float trap;
  float hit = marchRay(uCameraPosition, direction, trap);
  vec3 color = hit < 0.0 ? background(direction) : shadeSurface(uCameraPosition + direction * hit, direction, trap);
  color = applyFog(color, direction, hit);
  color += (hash21(gl_FragCoord.xy) - 0.5) * DITHER;
  float depth = hit < 0.0 ? 1.0 : hit / MAX_DISTANCE;
  gl_FragColor = vec4(color, depth);
}
`;

/**
 * Upsamples the half-resolution raymarch: a cross of five taps, each neighbour weighted by how
 * close its depth (alpha) is to the centre, so silhouettes stay sharp instead of bleeding into
 * the background. Prepend mandelbulbDefines().
 * @type {string}
 */
export const upsampleFragment = /* glsl */ `
const float NEIGHBOUR_WEIGHT = 0.5;
const float DEPTH_SHARPNESS = 60.0;
const vec2 TAP_OFFSETS[4] = vec2[4](vec2(1.0, 0.0), vec2(-1.0, 0.0), vec2(0.0, 1.0), vec2(0.0, -1.0));

varying vec2 vUv;
uniform sampler2D uSource;
uniform vec2 uSourceTexel;

void main() {
  vec4 center = texture2D(uSource, vUv);
  vec3 sum = center.rgb;
  float weightSum = 1.0;
  for (int tap = 0; tap < 4; tap++) {
    vec4 neighbour = texture2D(uSource, vUv + TAP_OFFSETS[tap] * uSourceTexel);
    float weight = NEIGHBOUR_WEIGHT * exp(-abs(neighbour.a - center.a) * DEPTH_SHARPNESS);
    sum += neighbour.rgb * weight;
    weightSum += weight;
  }
  gl_FragColor = vec4(sum / weightSum, 1.0);
}
`;

/**
 * Defines both Mandelbulb shaders need, from config.mandelbulb and config.palette (linear light).
 * @returns {string} GLSL #define block (defineBlock).
 */
export function mandelbulbDefines() {
  const { maxSteps, maxIterations, bailout, shadowSoftness, shadowSteps, aoSteps, surfaceEpsilon, fog } = config.mandelbulb;
  return defineBlock({
    FOG_STEPS: BigInt(fog.steps), FOG_MAX_DISTANCE: fog.maxDistance, FOG_NOISE_SCALE: fog.noiseScale,
    FOG_THRESHOLD: fog.threshold, FOG_DENSITY: fog.density, FOG_DRIFT_PER_SECOND: fog.driftPerSecond,
    MAX_STEPS: BigInt(maxSteps), MAX_ITERATIONS: BigInt(maxIterations), SHADOW_STEPS: BigInt(shadowSteps),
    AO_STEPS: BigInt(aoSteps), BAILOUT: bailout, SHADOW_SOFTNESS: shadowSoftness, SURFACE_EPSILON: surfaceEpsilon,
    PAPER_COLOR: new Color(config.palette.paper).toArray(),
    INK_COLOR: new Color(config.palette.ink).toArray(),
    GOLD_COLOR: new Color(config.palette.gold).toArray(),
  });
}
