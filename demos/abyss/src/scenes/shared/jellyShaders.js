// Jellyfish GLSL: the bell pulse (one function shared by both vertex
// shaders) and the tentacle cascade lag; bell fresnel + hi-hat emissive.

import { GLSL_MATH } from '../../gfx/glsl/chunks.js';

// The pulse shape, shared by the bell and the tentacles: u is the phase
// within the period (0..1); contraction takes the first PULSE_CONTRACT of
// the period (fast), relaxation the rest (slow).
const PULSE_CHUNK = GLSL_MATH + /* glsl */ `
#define PULSE_CONTRACT 0.3

float pulseAmount(float u) {
  float contract = smoothstep(0.0, PULSE_CONTRACT, u);
  float relax = 1.0 - smoothstep(PULSE_CONTRACT, 1.0, u);
  return min(contract, relax);
}
`;

const BELL_VERTEX = PULSE_CHUNK + /* glsl */ `
#define BELL_RIM_CENTER 0.3
#define BELL_RIM_RANGE 0.5
#define BELL_RIM_MIX 0.45
#define BELL_BOB_PHASE 6.2831853

uniform float uTime, uPulsePeriod, uPhase;
uniform float uContract, uStretch, uBobAmp, uBobFreq;
varying vec3 vNormalW, vWorldPos;
varying float vPulse;

void main() {
  float u = fract(uTime / uPulsePeriod + uPhase);
  float pulse = pulseAmount(u);
  vPulse = pulse;
  // Rim-weighted contraction: the bell mouth pulls in and up more than the
  // apex (the jet pushes water out of the contracting bell).
  float rimWeight = clamp((BELL_RIM_CENTER - position.y) / BELL_RIM_RANGE, 0.0, 1.0);
  float radial = 1.0 - uContract * pulse * (1.0 - BELL_RIM_MIX * rimWeight);
  vec3 pos = vec3(position.x * radial,
    position.y * (1.0 + uStretch * pulse), position.z * radial);
  vec4 world = modelMatrix * vec4(pos, 1.0);
  world.y += sin(uTime * uBobFreq + uPhase * BELL_BOB_PHASE) * uBobAmp;
  vWorldPos = world.xyz;
  vNormalW = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

const BELL_FRAGMENT = GLSL_MATH + /* glsl */ `
#define BELL_GLOW_DEPTH_MIX 0.65
#define BELL_SHIMMER_DEPTH 0.15
#define BELL_FLASH_RISE 0.3
#define BELL_ALPHA_FLOOR 0.3
#define BELL_LUT_ALPHA_MIX 0.4
#define BELL_AMBIENT_GAIN 0.25

uniform sampler2D uLut;
uniform vec3 uGlowColor, uRimColor, uAmbientColor, uFogColor;
uniform float uFresnelPower, uRimGain, uOpacity, uFogDensity;
uniform float uEmissiveBase, uPulseEmissive, uHighBoost;
uniform float uIgnitionHold, uIgnitionFlash, uHigh, uStepPhase, uIgnition;
varying vec3 vNormalW, vWorldPos;
varying float vPulse;

void main() {
  vec3 n = normalize(vNormalW);
  if (!gl_FrontFacing) n = -n;
  vec3 viewDir = normalize(cameraPosition - vWorldPos);
  float ndv = abs(dot(n, viewDir));
  // Fake thickness from normal.view: facing = thin (glowing), grazing = thick.
  float thickness = 1.0 - ndv;
  vec4 lut = texture2D(uLut, vec2(thickness, 0.5));
  float fresnel = pow(1.0 - ndv, uFresnelPower);
  // Emission: base biolum + contraction pulse + hi-hat band (the hat schedule
  // is audio data; only the band arrives here) + beat-step shimmer + hero
  // ignition (a held glow plus a flash while the wave front passes).
  float shimmer = 1.0 - BELL_SHIMMER_DEPTH * (1.0 - sin(TAU * uStepPhase)) * 0.5;
  float flash = smoothstep(0.0, BELL_FLASH_RISE, uIgnition)
    * (1.0 - smoothstep(BELL_FLASH_RISE, 1.0, uIgnition));
  float emission = (uEmissiveBase + uPulseEmissive * vPulse + uHigh * uHighBoost)
    * shimmer + uIgnition * uIgnitionHold + flash * uIgnitionFlash;
  vec3 color = lut.rgb * (BELL_AMBIENT_GAIN + emission)
    + uRimColor * fresnel * uRimGain;
  color += uGlowColor * emission * ndv * BELL_GLOW_DEPTH_MIX;
  float alpha = uOpacity * (BELL_ALPHA_FLOOR + (1.0 - BELL_ALPHA_FLOOR) * ndv)
    * (1.0 - BELL_LUT_ALPHA_MIX + BELL_LUT_ALPHA_MIX * lut.a);
  float viewDepth = length(vWorldPos - cameraPosition);
  float fogFactor = 1.0 - exp(-uFogDensity * uFogDensity * viewDepth * viewDepth);
  color = mix(color, uFogColor, clamp(fogFactor, 0.0, 1.0));
  gl_FragColor = vec4(color, alpha);
}
`;

const TENTACLE_VERTEX = PULSE_CHUNK + /* glsl */ `
#define TENTACLE_RIM_FOLLOW 0.8
#define TENTACLE_LEVER_LOW 0.25
#define TENTACLE_PULSE_SYNC 0.4
#define TENTACLE_AZIMUTH_SPREAD 3.0
#define TENTACLE_SWAY_RATIO 0.8
#define TENTACLE_BOB_PHASE 6.2831853

uniform float uTime, uPulsePeriod, uSway, uLag, uSwayFreq;
uniform float uRimY, uRimRadius, uContract, uBobAmp, uBobFreq;
attribute vec3 aAnchor;  // jelly bell anchor (world metres)
attribute float aPhase;  // the owning jelly's pulse phase offset
attribute float aAzimuth; // attach angle around the bell rim
attribute float aSeed;
attribute float aScale;
attribute float along;   // 0 rim .. 1 tip (T4 generator attribute)
varying float vAlong, vSeed, vPulse;
varying vec3 vWorldPos, vNormalW;

void main() {
  float u = fract(uTime / uPulsePeriod + aPhase);
  float pulse = pulseAmount(u);
  // The attach point rides the contracting bell rim and the same bob.
  float rimRadius = uRimRadius * aScale
    * (1.0 - uContract * pulse * TENTACLE_RIM_FOLLOW);
  vec3 anchor = aAnchor + vec3(cos(aAzimuth) * rimRadius,
    uRimY * aScale + sin(uTime * uBobFreq + aPhase * TENTACLE_BOB_PHASE) * uBobAmp,
    sin(aAzimuth) * rimRadius);
  // Analytic cascade lag (decision D4): each segment follows its parent with
  // an index-proportional delay; the sway amplitude is synced to the bell
  // pulse (the jet wash shakes the tentacles) and grows along the lever.
  float delayed = uTime - along * uLag;
  float swayAmp = uSway * aScale * (TENTACLE_LEVER_LOW + (1.0 - TENTACLE_LEVER_LOW) * along)
    * (TENTACLE_PULSE_SYNC + (1.0 - TENTACLE_PULSE_SYNC) * pulse);
  float phase = aAzimuth * TENTACLE_AZIMUTH_SPREAD + aSeed * TAU;
  float swayX = sin(delayed * uSwayFreq + phase) * swayAmp;
  float swayZ = cos(delayed * uSwayFreq * TENTACLE_SWAY_RATIO + phase * 1.3) * swayAmp;
  vec3 world = anchor + vec3(position.x * aScale + swayX,
    -position.y * aScale, // the strip hangs downward from the rim
    position.z * aScale + swayZ);
  vAlong = along;
  vSeed = aSeed;
  vPulse = pulse;
  vWorldPos = world;
  vNormalW = normal; // instances are unrotated; the sway is a small tilt
  gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
}
`;

const TENTACLE_FRAGMENT = GLSL_MATH + /* glsl */ `
#define TENTACLE_GLOW_MIX 0.25
#define TENTACLE_SEED_MIX 0.1
#define TENTACLE_AMBIENT_GAIN 1.1
#define TENTACLE_BASE_GLOW 0.35
#define TENTACLE_TIP_DARK 0.55
#define TENTACLE_ALPHA 0.55
#define TENTACLE_TIP_FADE 0.35

uniform vec3 uColorDeep, uColorGlow, uGlowColor, uAmbientColor, uFogColor;
uniform float uFogDensity;
varying float vAlong, vSeed, vPulse;
varying vec3 vWorldPos, vNormalW;

void main() {
  vec3 n = normalize(vNormalW);
  if (!gl_FrontFacing) n = -n;
  vec3 albedo = mix(uColorDeep, uColorGlow,
    vAlong * TENTACLE_GLOW_MIX + vSeed * TENTACLE_SEED_MIX);
  vec3 color = albedo * uAmbientColor * TENTACLE_AMBIENT_GAIN
    + uGlowColor * vPulse * TENTACLE_BASE_GLOW * (1.0 - vAlong * TENTACLE_TIP_DARK);
  float viewDepth = length(vWorldPos - cameraPosition);
  float fogFactor = 1.0 - exp(-uFogDensity * uFogDensity * viewDepth * viewDepth);
  color = mix(color, uFogColor, clamp(fogFactor, 0.0, 1.0));
  float alpha = TENTACLE_ALPHA * (1.0 - vAlong * TENTACLE_TIP_FADE);
  gl_FragColor = vec4(color, alpha);
}
`;

export { BELL_VERTEX, BELL_FRAGMENT, TENTACLE_VERTEX, TENTACLE_FRAGMENT };