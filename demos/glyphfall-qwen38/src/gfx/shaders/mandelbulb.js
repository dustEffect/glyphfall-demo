/**
 * The Mandelbulb raymarcher for the second act: one fullscreen pass (plus
 * the half-resolution upsample blit) with at most RAYMARCH_MAX_STEPS march
 * steps, orbit-trap coloring composed from the shared cosine palette chunk,
 * soft shadows and ambient occlusion. Power arrives as a uniform:
 * scenes/act2.js owns the 8 -> 3.2 animation, so the shader holds no bars.
 */
import { RAYMARCH_MAX_STEPS } from '../../core/config.js';
import { cosinePalette } from '../glsl.js';

/** Orbit-iteration budget of one distance evaluation, at or under the cap. */
const ORBIT_STEPS = 32;

/** Raymarch budget of the soft-shadow probe, at or under the cap. */
const SHADOW_STEPS = 24;

/** Sample taps of the ambient occlusion probe, at or under the cap. */
const AO_STEPS = 4;

/**
 * Normalized sun direction, precomputed in JS: GLSL ES 1.00 const
 * initializers must stay literal for every driver.
 * @type {string}
 */
const SUN_DIRECTION = (() => {
  // z is positive: the light sits on the camera's side of the fractal, so
  // the surface the flight faces is the lit one.
  const direction = [0.65, 0.55, 0.52];
  const length = Math.hypot(...direction);
  return direction.map((component) => (component / length).toFixed(6)).join(', ');
})();

/**
 * The warm gold ramp the orbit trap feeds into the shared cosine palette:
 * the same coefficients as the LUT in gfx/volume.js, so the fractal and the
 * LUT-colored elements share one palette family.
 * @type {{ offset: [number, number, number], amplitude: [number, number, number] }}
 */
const GOLD_PALETTE = Object.freeze({
  offset: Object.freeze([0.54, 0.39, 0.12]),
  amplitude: Object.freeze([0.32, 0.24, 0.12]),
});

/** Fullscreen pass: the quad covers the screen; the camera math lives in the fragment. */
export const mandelbulbVert = /* glsl */ `
varying vec2 vUv;

void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

/**
 * The raymarch fragment. ES 1.00 on purpose: three's default ShaderMaterial
 * compiles as 1.00 on WebGL2, and the shared chunks are written for it.
 * The march loop is bounded by the config's RAYMARCH_MAX_STEPS; every other
 * loop carries its own named constant at or under that cap.
 */
export const mandelbulbFrag = /* glsl */ `
precision highp int;

uniform vec2 uResolution;
uniform float uPower;
uniform float uKick;
uniform vec3 uCameraPosition;
uniform vec3 uCameraRight;
uniform vec3 uCameraUp;
uniform vec3 uCameraForward;
uniform float uTanHalfFov;

const int MANDELBULB_MAX_STEPS = ${RAYMARCH_MAX_STEPS};
const int MANDELBULB_ORBIT_STEPS = ${ORBIT_STEPS};
const int MANDELBULB_SHADOW_STEPS = ${SHADOW_STEPS};
const int MANDELBULB_AO_STEPS = ${AO_STEPS};
const float MANDELBULB_ESCAPE_RADIUS = 2.0;
const float MANDELBULB_MIN_ORBIT_RADIUS = 0.0001;
const float MANDELBULB_SURFACE_EPSILON = 0.0005;
const float MANDELBULB_MIN_MARCH_STEP = 0.0005;
const float MANDELBULB_STEP_SAFETY = 0.7;
const float MANDELBULB_MAX_DISTANCE = 12.0;
const float MANDELBULB_SHADOW_T_MIN = 0.02;
const float MANDELBULB_SHADOW_CONTRAST = 8.0;
const float MANDELBULB_SHADOW_MAX_DISTANCE = 0.35;
const float MANDELBULB_NORMAL_EPSILON = 0.0008;
const float MANDELBULB_AO_STEP_SPACING = 0.05;
const float MANDELBULB_AO_STRENGTH = 0.8;
const float MANDELBULB_AMBIENT_LIGHT = 0.25;
const float MANDELBULB_SPECULAR_STRENGTH = 0.35;
const float MANDELBULB_SPECULAR_SHININESS = 32.0;
const float MANDELBULB_KICK_GLOW = 0.25;
const vec3 MANDELBULB_SUN_DIRECTION = vec3(${SUN_DIRECTION});
const vec3 MANDELBULB_PAL_OFFSET = vec3(${GOLD_PALETTE.offset.join(', ')});
const vec3 MANDELBULB_PAL_AMPLITUDE = vec3(${GOLD_PALETTE.amplitude.join(', ')});
const vec3 MANDELBULB_PAL_FREQUENCY = vec3(1.0, 1.0, 1.0);
const vec3 MANDELBULB_PAL_PHASE = vec3(0.0, 0.10, 0.20);
const vec3 MANDELBULB_BACKGROUND_TOP = vec3(0.13, 0.12, 0.10);
const vec3 MANDELBULB_BACKGROUND_BOTTOM = vec3(0.05, 0.045, 0.05);

${cosinePalette}

// Distance evaluation plus orbit trap: the inner orbit loop mirrors
// mandelbulbEscapeSteps in scenes/act2.js, which node:test pins.
vec2 mandelbulbMap(vec3 position) {
  vec3 orbit = position;
  float radius = length(orbit);
  float derivative = 1.0;
  float trap = radius;
  for (int i = 0; i < MANDELBULB_ORBIT_STEPS; i += 1) {
    if (radius > MANDELBULB_ESCAPE_RADIUS) break;
    if (radius < MANDELBULB_MIN_ORBIT_RADIUS) {
      radius = 0.0;
      break;
    }
    float theta = acos(clamp(orbit.z / radius, -1.0, 1.0)) * uPower;
    float phi = atan(orbit.y, orbit.x) * uPower;
    derivative = pow(radius, uPower - 1.0) * uPower * derivative + 1.0;
    float nextRadius = pow(radius, uPower);
    orbit = nextRadius * vec3(sin(theta) * cos(phi), sin(theta) * sin(phi), cos(theta)) + position;
    radius = length(orbit);
    trap = min(trap, radius);
  }
  float surfaceDistance = 0.0;
  if (radius > MANDELBULB_MIN_ORBIT_RADIUS) {
    surfaceDistance = 0.5 * radius * log(radius) / derivative;
  }
  return vec2(max(surfaceDistance, 0.0), trap);
}

// Marches to the surface; returns the hit distance or -1 for the background.
float marchFractal(vec3 rayOrigin, vec3 rayDirection, out float orbitTrap) {
  float t = 0.0;
  for (int i = 0; i < MANDELBULB_MAX_STEPS; i += 1) {
    vec2 mapped = mandelbulbMap(rayOrigin + rayDirection * t);
    if (mapped.x < MANDELBULB_SURFACE_EPSILON) {
      orbitTrap = mapped.y;
      return t;
    }
    t += max(mapped.x * MANDELBULB_STEP_SAFETY, MANDELBULB_MIN_MARCH_STEP);
    if (t > MANDELBULB_MAX_DISTANCE) break;
  }
  orbitTrap = 0.0;
  return -1.0;
}

vec3 calculateSurfaceNormal(vec3 point) {
  float east = mandelbulbMap(point + vec3(MANDELBULB_NORMAL_EPSILON, 0.0, 0.0)).x;
  float west = mandelbulbMap(point - vec3(MANDELBULB_NORMAL_EPSILON, 0.0, 0.0)).x;
  float north = mandelbulbMap(point + vec3(0.0, MANDELBULB_NORMAL_EPSILON, 0.0)).x;
  float south = mandelbulbMap(point - vec3(0.0, MANDELBULB_NORMAL_EPSILON, 0.0)).x;
  return normalize(vec3(east - west, north - south, 2.0 * MANDELBULB_NORMAL_EPSILON));
}

float calculateSoftShadow(vec3 rayOrigin, vec3 rayDirection) {
  float shadow = 1.0;
  float t = MANDELBULB_SHADOW_T_MIN;
  for (int i = 0; i < MANDELBULB_SHADOW_STEPS; i += 1) {
    float hitDistance = mandelbulbMap(rayOrigin + rayDirection * t).x;
    shadow = min(shadow, MANDELBULB_SHADOW_CONTRAST * hitDistance / t);
    if (hitDistance < MANDELBULB_SURFACE_EPSILON || t > MANDELBULB_SHADOW_MAX_DISTANCE) break;
    t += max(hitDistance * MANDELBULB_STEP_SAFETY, MANDELBULB_MIN_MARCH_STEP);
  }
  return clamp(shadow, 0.0, 1.0);
}

float calculateAmbientOcclusion(vec3 point, vec3 normal) {
  float occlusion = 0.0;
  for (int i = 0; i < MANDELBULB_AO_STEPS; i += 1) {
    float sampleDistance = MANDELBULB_AO_STEP_SPACING * float(i + 1);
    occlusion += (sampleDistance - mandelbulbMap(point + normal * sampleDistance).x) / sampleDistance;
  }
  occlusion /= float(MANDELBULB_AO_STEPS);
  return clamp(1.0 - MANDELBULB_AO_STRENGTH * occlusion, 0.0, 1.0);
}

void main() {
  vec2 screenPosition = (gl_FragCoord.xy - 0.5 * uResolution) / uResolution.y;
  vec3 rayDirection = normalize(
    uCameraForward + uTanHalfFov * (screenPosition.x * uCameraRight + screenPosition.y * uCameraUp)
  );

  float orbitTrap = 0.0;
  float distanceToSurface = marchFractal(uCameraPosition, rayDirection, orbitTrap);
  if (distanceToSurface < 0.0) {
    vec3 background = mix(
      MANDELBULB_BACKGROUND_BOTTOM,
      MANDELBULB_BACKGROUND_TOP,
      gl_FragCoord.y / uResolution.y
    );
    gl_FragColor = vec4(background, 1.0);
    return;
  }

  vec3 surfacePoint = uCameraPosition + rayDirection * distanceToSurface;
  vec3 surfaceNormal = calculateSurfaceNormal(surfacePoint);
  float softShadow = calculateSoftShadow(
    surfacePoint + surfaceNormal * MANDELBULB_SHADOW_T_MIN,
    MANDELBULB_SUN_DIRECTION
  );
  float ambient = calculateAmbientOcclusion(surfacePoint, surfaceNormal);

  // Orbit-trap coloring through the shared cosine palette, gold-locked.
  float trapT = clamp(orbitTrap * 0.5, 0.0, 1.0);
  vec3 albedo = cosinePalette(
    trapT,
    MANDELBULB_PAL_OFFSET,
    MANDELBULB_PAL_AMPLITUDE,
    MANDELBULB_PAL_FREQUENCY,
    MANDELBULB_PAL_PHASE
  );

  float diffuse = clamp(dot(surfaceNormal, MANDELBULB_SUN_DIRECTION), 0.0, 1.0);
  vec3 halfway = normalize(MANDELBULB_SUN_DIRECTION - rayDirection);
  float specular = pow(clamp(dot(surfaceNormal, halfway), 0.0, 1.0), MANDELBULB_SPECULAR_SHININESS);

  vec3 color = albedo * (MANDELBULB_AMBIENT_LIGHT * ambient + diffuse * softShadow);
  color += MANDELBULB_SPECULAR_STRENGTH * specular * softShadow;
  color += MANDELBULB_KICK_GLOW * uKick * albedo;
  gl_FragColor = vec4(color, 1.0);
}
`;

/** The upsample blit: the half-resolution HDR target into the output target. */
export const mandelbulbBlitFrag = /* glsl */ `
uniform sampler2D uTexture;
varying vec2 vUv;

void main() {
  gl_FragColor = texture2D(uTexture, vUv);
}
`;
