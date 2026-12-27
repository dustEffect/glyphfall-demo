// Shared thermal color ramp: ONE implementation for the vent plume and the
// smoke particles (rule 6); ramp values come from CONFIG.thermal.

export const GLSL_THERMAL_RAMP = /* glsl */ `
#define THERMAL_MID_STOP 0.45
#define THERMAL_CORE_STOP 0.8

uniform vec3 uRampCold;
uniform vec3 uRampMid;
uniform vec3 uRampCore;

vec3 thermalRampColor(float temperature) {
  vec3 c = mix(uRampCold, uRampMid, smoothstep(0.0, THERMAL_MID_STOP, temperature));
  return mix(c, uRampCore, smoothstep(THERMAL_MID_STOP, THERMAL_CORE_STOP, temperature));
}
`;