// Act 2 GLSL: the fullscreen-quad vertex pass, the half-res Mandelbulb
// raymarch fragment and the bilinear upsample fragment. Each chunk is
// defined here once (contract rule 6); the march composes hashChunk.

import { hashChunk } from "../gfx/glsl-chunks.js";

export const QUAD_VERTEX = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

// Dependencies: hashChunk (hash13 for the march dither).
export const RAYMARCH_FRAGMENT =
  hashChunk +
  /* glsl */ `
varying vec2 vUv;
uniform vec3 uCamPos;
uniform vec3 uCamTarget;
uniform float uFovTan; // tan(fov / 2)
uniform float uAspect;
uniform float uPower;
uniform float uTime;
uniform sampler2D uPalette;
uniform vec3 uBackdrop; // PALETTE.ink in linear light
uniform vec3 uHalo; // PALETTE.gold in linear light

const int MAX_MARCH_STEPS = 90; // spec: max 90 steps
const int MAX_SHADOW_STEPS = 24;
const int AO_SAMPLE_COUNT = 5;
const int MANDEL_ITERATIONS = 8;
const float BAILOUT_RADIUS = 2.0;
const float MAX_DISTANCE = 8.0;
const float HIT_EPSILON = 0.0008;
const float TRAP_FAR = 8.0; // >= any orbit minimum within MAX_DISTANCE
const float TRAP_SCALE = 0.85;
const float DITHER_AMOUNT = 0.02;
const float DE_HALF = 0.5;
const float LOG_R_GUARD = 0.0001;
const vec3 KEY_LIGHT_DIR = vec3(0.557, 0.6583, -0.5064); // normalize(0.55, 0.65, -0.5)
const float SHADOW_SOFTNESS = 12.0;
const float SHADOW_MIN_STEP = 0.012;
const float SHADOW_MAX_STEP = 0.25;
const float SHADOW_MAX_DISTANCE = 3.0;
const float SHADOW_EPSILON = 0.004;
const float AO_NEAR = 0.02;
const float AO_FAR = 0.16;
const float AO_FALLOFF = 0.8;
const float AO_STRENGTH = 3.0;
const float AMBIENT_LEVEL = 0.18;
const vec3 SPECULAR_COLOR = vec3(1.0, 0.96, 0.88);
const float SPECULAR_INTENSITY = 0.55;
const float SHININESS = 24.0;
const float HALO_INTENSITY = 0.22;
const float HALO_SHARPNESS = 10.0;
const float BACKDROP_DARK = 0.55;
const float SURFACE_OFFSET = 0.004;

// Mandelbulb distance estimator (Quilez) plus an orbit trap: the minimum
// orbit radius, which bands the surface for the palette LUT coloring.
// Returns vec2(distance, orbitTrap).
vec2 mandelbulb(vec3 p, float power) {
  vec3 z = p;
  float dr = 1.0;
  float trap = TRAP_FAR;
  float r = 0.0;
  for (int i = 0; i < MANDEL_ITERATIONS; i += 1) {
    r = length(z);
    trap = min(trap, r);
    if (r > BAILOUT_RADIUS) break;
    float theta = acos(clamp(z.z / r, -1.0, 1.0));
    float phi = atan(z.y, z.x);
    dr = pow(r, power - 1.0) * power * dr + 1.0;
    float zr = pow(r, power);
    theta *= power;
    phi *= power;
    z = zr * vec3(sin(theta) * cos(phi), sin(theta) * sin(phi), cos(theta)) + p;
  }
  return vec2(DE_HALF * log(max(r, LOG_R_GUARD)) * r / dr, trap);
}

float map(vec3 p) {
  return mandelbulb(p, uPower).x;
}

vec3 calcNormal(vec3 p) {
  const vec2 e = vec2(0.0015, -0.0015);
  return normalize(
    e.xyy * map(p + e.xyy) +
    e.yyx * map(p + e.yyx) +
    e.yxy * map(p + e.yxy) +
    e.xxx * map(p + e.xxx));
}

float softShadow(vec3 ro, vec3 rd) {
  float result = 1.0;
  float t = SHADOW_MIN_STEP;
  for (int i = 0; i < MAX_SHADOW_STEPS; i += 1) {
    float h = map(ro + rd * t);
    result = min(result, SHADOW_SOFTNESS * h / t);
    t += clamp(h, SHADOW_MIN_STEP, SHADOW_MAX_STEP);
    if (result < SHADOW_EPSILON || t > SHADOW_MAX_DISTANCE) break;
  }
  return clamp(result, 0.0, 1.0);
}

float calcAO(vec3 p, vec3 n) {
  float occlusion = 0.0;
  float scale = 1.0;
  for (int i = 0; i < AO_SAMPLE_COUNT; i += 1) {
    float h = mix(AO_NEAR, AO_FAR, float(i) / float(AO_SAMPLE_COUNT - 1));
    occlusion += (h - map(p + n * h)) * scale;
    scale *= AO_FALLOFF;
  }
  return clamp(1.0 - AO_STRENGTH * occlusion, 0.0, 1.0);
}

// Not flat (contract: no constant-color shaders): ink gradient plus a soft
// gold halo toward the view center, which also lifts mean luma.
vec3 background(vec3 rd, vec3 viewDir) {
  float vertical = rd.y * 0.5 + 0.5;
  vec3 color = mix(uBackdrop * BACKDROP_DARK, uBackdrop, vertical);
  float halo = pow(max(dot(rd, viewDir), 0.0), HALO_SHARPNESS);
  return color + uHalo * halo * HALO_INTENSITY;
}

vec3 shade(vec3 p, vec3 n, vec3 rd, float trap) {
  vec3 trapColor = texture2D(uPalette, vec2(clamp(trap * TRAP_SCALE, 0.0, 1.0), 0.5)).rgb;
  float diffuse = max(dot(n, KEY_LIGHT_DIR), 0.0);
  float shadow = softShadow(p + n * SURFACE_OFFSET, KEY_LIGHT_DIR);
  float occlusion = calcAO(p, n);
  float specular = pow(max(dot(reflect(-KEY_LIGHT_DIR, n), rd), 0.0), SHININESS);
  vec3 color = trapColor * (AMBIENT_LEVEL * occlusion + diffuse * shadow);
  color += SPECULAR_COLOR * specular * shadow * SPECULAR_INTENSITY;
  return color;
}

void main() {
  vec2 ndc = vUv * 2.0 - 1.0;
  vec3 forward = normalize(uCamTarget - uCamPos);
  vec3 right = normalize(cross(forward, vec3(0.0, 1.0, 0.0)));
  vec3 up = cross(right, forward);
  vec3 rd = normalize(forward + right * (ndc.x * uAspect * uFovTan) + up * (ndc.y * uFovTan));

  float t = DITHER_AMOUNT * hash13(vec3(gl_FragCoord.xy, uTime));
  float trap = 0.0;
  bool hit = false;
  for (int i = 0; i < MAX_MARCH_STEPS; i += 1) {
    vec2 de = mandelbulb(uCamPos + rd * t, uPower);
    if (de.x < HIT_EPSILON * (1.0 + t)) {
      hit = true;
      trap = de.y;
      break;
    }
    t += de.x;
    if (t > MAX_DISTANCE) break;
  }

  vec3 color;
  if (hit) {
    vec3 p = uCamPos + rd * t;
    color = shade(p, calcNormal(p), rd, trap);
  } else {
    color = background(rd, forward);
  }
  gl_FragColor = vec4(color, 1.0);
}
`;

// Bilinear upsample of the half-res pass (LinearFilter on the target).
export const UPSAMPLE_FRAGMENT = /* glsl */ `
varying vec2 vUv;
uniform sampler2D uScene;
void main() {
  gl_FragColor = vec4(texture2D(uScene, vUv).rgb, 1.0);
}
`;
