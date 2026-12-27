// Act 4 vent: half-resolution raymarch (chimney SDF + plume) upsampled
// into the scene target; act-4 gating lives in the scene.

import * as THREE from 'three';
import {
  GLSL_MATH, GLSL_HASH, GLSL_NOISE, GLSL_SDF, GLSL_SMIN,
} from '../../gfx/glsl/chunks.js';
import { GLSL_THERMAL_RAMP } from '../../gfx/glsl/thermal.js';

const VENT_VERTEX = /* glsl */ `
varying vec2 vNdc;
void main() {
  vNdc = position.xy;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

// March loop counts: CONFIG values interpolate into named #defines (rule 5).
function buildRaymarchFragment(ventConfig) {
  return GLSL_MATH + GLSL_HASH + GLSL_NOISE + GLSL_SDF + GLSL_SMIN
    + GLSL_THERMAL_RAMP + /* glsl */ `
#define VENT_MARCH_STEPS ${ventConfig.marchSteps}
#define VENT_PLUME_STEPS ${ventConfig.plumeSteps}
#define VENT_MARCH_START 0.5
#define VENT_ROCK_GAIN 0.62
#define VENT_ROCK_GAIN_2 0.38
#define VENT_ROCK_OCTAVE_OFFSET 7.3
#define VENT_SDF_EPS 0.02
#define VENT_TRUNK_K 0.6
#define VENT_BASE_K 0.9
#define VENT_TRUNK_MID 0.55
#define VENT_TOP_LEAN 0.06
#define VENT_BULB_RADIUS 1.12
#define VENT_BULB_HEIGHT 0.12
#define VENT_PLUME_REACH_PAD 10.0
#define VENT_PLUME_INNER 0.35
#define VENT_PLUME_WISP_LO 0.42
#define VENT_PLUME_WISP_HI 0.78
#define VENT_PLUME_FADE 0.55
#define VENT_PLUME_DENS_MIN 0.003
#define VENT_PLUME_TRANS_MIN 0.02
#define VENT_TEMP_RADIAL 0.55
#define VENT_CRACK_POWER 3.0
#define VENT_CRACK_SCALE 1.35
#define VENT_CRACK_SEED 3.7
#define VENT_CRACK_HEIGHT_MIX 0.35
#define VENT_LAMBERT_GLOW 0.12
#define VENT_BASALT vec3(0.02, 0.025, 0.035)
#define VENT_BASE_AMBIENT 0.4
#define VENT_JIN_SCALE 52.9829189
#define VENT_JIN_X 0.06711056
#define VENT_JIN_Y 0.00583715
#define VENT_JIN_TIME 61.0
#define VENT_ROCK_SEED vec3(11.7, 3.1, 7.3)
#define VENT_TAP_GAIN 0.62
#define VENT_TAP_GAIN_2 0.38
#define VENT_TAP_OFFSET vec3(0.37, 0.11, 0.53)
#define VENT_TAP_FAR_SCALE 0.5

uniform mat4 uInvProjection;
uniform mat4 uCameraMatrix;
uniform sampler3D uNoise3D;
uniform vec3 uChimneyBase;
uniform float uChimneyHeight, uChimneyBaseRadius, uChimneyTopRadius;
uniform float uPlumeHeight, uPlumeTopRadius;
uniform float uTime;
uniform float uMarchRelax, uDisplacement, uDisplacementScale;
uniform float uPlumeNoiseScale, uPlumeRiseSpeed;
uniform float uPlumeEmission, uPlumeAbsorption, uCrackGlow;
uniform float uMaxDistance;
uniform vec3 uVentGlow;

varying vec2 vNdc;

// Two-octave fBM from the shared value noise (chimney rock + cracks).
float ventRockNoise(vec3 p) {
  return VENT_ROCK_GAIN * valueNoise3(p)
    + VENT_ROCK_GAIN_2 * valueNoise3(p * 2.0 + VENT_ROCK_OCTAVE_OFFSET);
}

float chimneySDF(vec3 p) {
  vec3 q = p - uChimneyBase;
  vec3 mid = vec3(0.0, uChimneyHeight * VENT_TRUNK_MID, 0.0);
  vec3 top = vec3(uChimneyHeight * VENT_TOP_LEAN, uChimneyHeight, 0.0);
  float d = sdCapsule(q, vec3(0.0), mid, uChimneyBaseRadius);
  d = sminPolynomial(d, sdCapsule(q, mid, top, uChimneyTopRadius), VENT_TRUNK_K);
  float bulb = sdSphere(q - vec3(0.0, uChimneyHeight * VENT_BULB_HEIGHT, 0.0),
    uChimneyBaseRadius * VENT_BULB_RADIUS);
  d = sminPolynomial(d, bulb, VENT_BASE_K);
  d += (ventRockNoise(q * uDisplacementScale + VENT_ROCK_SEED) - 0.5)
    * uDisplacement;
  return d;
}

vec3 chimneyNormal(vec3 p) {
  vec2 e = vec2(VENT_SDF_EPS, -VENT_SDF_EPS);
  return normalize(e.xyy * chimneySDF(p + e.xyy) + e.yyx * chimneySDF(p + e.yyx)
    + e.yxy * chimneySDF(p + e.yxy) + e.xxx * chimneySDF(p + e.xxx));
}

// Two-tap fBM from the tileable 32^3 Data3DTexture (T4 asset).
float plumeWisps(vec3 np) {
  return VENT_TAP_GAIN * texture(uNoise3D, np * VENT_TAP_FAR_SCALE).r
    + VENT_TAP_GAIN_2 * texture(uNoise3D, np + VENT_TAP_OFFSET).r;
}

float plumeDensity(vec3 p, out float height01) {
  vec3 q = p - uChimneyBase - vec3(0.0, uChimneyHeight, 0.0);
  height01 = q.y / uPlumeHeight;
  if (height01 < 0.0 || height01 > 1.0) return 0.0;
  float radius = mix(uChimneyBaseRadius * 0.7, uPlumeTopRadius, height01);
  float radial = 1.0 - smoothstep(radius * VENT_PLUME_INNER, radius, length(q.xz));
  vec3 np = q * uPlumeNoiseScale
    + vec3(0.0, -uTime * uPlumeRiseSpeed, 0.0);
  float wisps = smoothstep(VENT_PLUME_WISP_LO, VENT_PLUME_WISP_HI, plumeWisps(np));
  return radial * wisps * (1.0 - height01 * VENT_PLUME_FADE);
}

float plumeTemperature(vec3 p, float height01) {
  vec3 q = p - uChimneyBase - vec3(0.0, uChimneyHeight, 0.0);
  float radius = max(mix(uChimneyBaseRadius * 0.7, uPlumeTopRadius, height01), 0.001);
  float radial01 = clamp(length(q.xz) / radius, 0.0, 1.0);
  return clamp((1.0 - height01) * (1.0 - radial01 * VENT_TEMP_RADIAL), 0.0, 1.0);
}

// Interleaved gradient noise: blue-noise-style per-pixel dither, re-rolled
// per frame by the time term.
float jin(vec2 p) {
  return fract(VENT_JIN_SCALE * fract(VENT_JIN_X * p.x + VENT_JIN_Y * p.y
    + uTime * VENT_JIN_TIME));
}

void main() {
  // World-space ray through this pixel, unprojected with the live camera.
  vec4 farView = uInvProjection * vec4(vNdc, 1.0, 1.0);
  vec3 rayDir = normalize((uCameraMatrix * vec4(farView.xyz / farView.w, 0.0)).xyz);
  vec3 ro = cameraPosition;

  // Chimney: relaxed sphere trace (the fBM displacement breaks the
  // Lipschitz bound, so steps shrink under it).
  float t = VENT_MARCH_START;
  float hitT = -1.0;
  for (int i = 0; i < VENT_MARCH_STEPS; i += 1) {
    float d = chimneySDF(ro + rayDir * t);
    if (d < VENT_SDF_EPS * t) { hitT = t; break; }
    t += d * uMarchRelax;
    if (t > uMaxDistance) break;
  }
  float marchEnd = hitT > 0.0 ? hitT
    : min(uMaxDistance, uChimneyHeight + uPlumeHeight + VENT_PLUME_REACH_PAD);

  // Plume: absorption-emission accumulation with per-pixel jitter.
  vec3 emit = vec3(0.0);
  float transmittance = 1.0;
  float stepLen = marchEnd / float(VENT_PLUME_STEPS);
  float jitter = jin(gl_FragCoord.xy) * stepLen;
  for (int i = 0; i < VENT_PLUME_STEPS; i += 1) {
    float stepT = jitter + (float(i) + 0.5) * stepLen;
    if (stepT > marchEnd) break;
    float height01;
    float dens = plumeDensity(ro + rayDir * stepT, height01);
    if (dens > VENT_PLUME_DENS_MIN) {
      emit += transmittance
        * thermalRampColor(plumeTemperature(ro + rayDir * stepT, height01))
        * dens * stepLen * uPlumeEmission;
      transmittance *= exp(-dens * stepLen * uPlumeAbsorption);
      if (transmittance < VENT_PLUME_TRANS_MIN) break;
    }
  }

  vec3 color;
  float alpha;
  if (hitT > 0.0) {
    // Dark basalt lit by the mouth + glowing cracks rising to the core.
    vec3 hit = ro + rayDir * hitT;
    vec3 n = chimneyNormal(hit);
    vec3 toMouth = normalize(uChimneyBase + vec3(0.0, uChimneyHeight, 0.0) - hit);
    float lambert = max(dot(n, toMouth), 0.0);
    float height01 = clamp((hit.y - uChimneyBase.y) / uChimneyHeight, 0.0, 1.0);
    float cracks = pow(max(ventRockNoise(hit * VENT_CRACK_SCALE + VENT_CRACK_SEED),
      0.0), VENT_CRACK_POWER);
    color = VENT_BASALT * (VENT_BASE_AMBIENT + lambert)
      + uVentGlow * cracks * uCrackGlow
        * (VENT_CRACK_HEIGHT_MIX + (1.0 - VENT_CRACK_HEIGHT_MIX) * height01)
      + uVentGlow * lambert * VENT_LAMBERT_GLOW;
    color *= transmittance; // the plume in front of the rock dims it
    alpha = 1.0;
  } else {
    color = emit;
    alpha = 1.0 - transmittance;
  }
  gl_FragColor = vec4(color, alpha);
}
`;
}

// Upsample pass: the half-resolution raymarch result blended over the scene.
const VENT_COMPOSITE_FRAGMENT = /* glsl */ `
uniform sampler2D uVentTexture;
varying vec2 vNdc;
void main() {
  gl_FragColor = texture2D(uVentTexture, vNdc * 0.5 + 0.5);
}
`;

/**
 * Creates the vent system (chimney raymarch + plume + upsample composite).
 * @param {object} deps {registry, config, floorY: number, assets: {noise3D}}.
 * @returns {{mouth: {x, y, z}, plumeTopY: number, composite: THREE.Mesh,
 *   raymarch: (renderer, camera, time: number) => void, resize: (width,
 *   height) => void}} Vent API; everything disposable is registered (no
 *   dispose needed).
 */
export function createVent({ registry, config, floorY, assets }) {
  const ventConfig = config.vent;
  const thermal = config.thermal;
  const chimneyBase = new THREE.Vector3(ventConfig.position[0], floorY, ventConfig.position[1]);

  const halfTarget = registry.register(new THREE.WebGLRenderTarget(2, 2, {
    type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
  }));

  const raymarchMaterial = registry.register(new THREE.ShaderMaterial({
    uniforms: {
      // Both matrices are mutated in place per frame (zero allocations).
      uInvProjection: { value: new THREE.Matrix4() },
      uCameraMatrix: { value: new THREE.Matrix4() },
      uNoise3D: { value: assets.noise3D },
      uChimneyBase: { value: chimneyBase },
      uChimneyHeight: { value: ventConfig.height },
      uChimneyBaseRadius: { value: ventConfig.baseRadius },
      uChimneyTopRadius: { value: ventConfig.topRadius },
      uPlumeHeight: { value: ventConfig.plumeHeight },
      uPlumeTopRadius: { value: ventConfig.plumeTopRadius },
      uTime: { value: 0 },
      uMarchRelax: { value: ventConfig.marchRelax },
      uDisplacement: { value: ventConfig.displacement }, uDisplacementScale: { value: ventConfig.displacementScale },
      uPlumeNoiseScale: { value: ventConfig.plumeNoiseScale }, uPlumeRiseSpeed: { value: ventConfig.plumeRiseSpeed },
      uPlumeEmission: { value: ventConfig.plumeEmission }, uPlumeAbsorption: { value: ventConfig.plumeAbsorption }, uCrackGlow: { value: ventConfig.crackGlow },
      uMaxDistance: { value: ventConfig.maxDistance },
      uVentGlow: { value: new THREE.Color(config.palette.ventCore) },
      uRampCold: { value: new THREE.Color(thermal.cold) }, uRampMid: { value: new THREE.Color(thermal.mid) }, uRampCore: { value: new THREE.Color(config.palette[thermal.coreKey]) },
    },
    vertexShader: VENT_VERTEX,
    fragmentShader: buildRaymarchFragment(ventConfig),
    // No glslVersion: three compiles non-raw materials as "#version 300 es".
    depthTest: false,
    depthWrite: false,
  }));

  const compositeMaterial = registry.register(new THREE.ShaderMaterial({
    uniforms: { uVentTexture: { value: halfTarget.texture } },
    vertexShader: VENT_VERTEX,
    fragmentShader: VENT_COMPOSITE_FRAGMENT,
    transparent: true,
    depthTest: false,
    depthWrite: false,
  }));

  const quadGeometry = registry.register(new THREE.PlaneGeometry(2, 2));
  const quad = new THREE.Mesh(quadGeometry, raymarchMaterial);
  quad.frustumCulled = false;
  const ventScene = new THREE.Scene();
  ventScene.add(quad);

  // The composite quad lives in the caller's scene at renderOrder -2 (after
  // the opaque floor, before the transparent creatures) so jellies in front
  // of the chimney blend over it. Trade-off: creatures behind the chimney
  // still show through (the composite writes no depth).
  const composite = new THREE.Mesh(quadGeometry, compositeMaterial);
  composite.frustumCulled = false;
  composite.renderOrder = -2;

  const invProjection = raymarchMaterial.uniforms.uInvProjection.value;
  const cameraMatrix = raymarchMaterial.uniforms.uCameraMatrix.value;

  /**
   * Raymarches chimney + plume at half resolution into its own target; the
   * caller gates activation and draws `composite` inside its scene render.
   * `time` = timeline seconds.
   */
  function raymarch(renderer, camera, time) {
    invProjection.copy(camera.projectionMatrix).invert();
    cameraMatrix.copy(camera.matrixWorld);
    raymarchMaterial.uniforms.uTime.value = time;
    renderer.setRenderTarget(halfTarget);
    renderer.render(ventScene, camera);
  }

  /** Rebuilds the half-resolution target at half the drawing-buffer size. */
  function resize(width, height) {
    halfTarget.setSize(Math.max(1, width >> 1), Math.max(1, height >> 1));
  }

  return {
    mouth: { x: chimneyBase.x, y: floorY + ventConfig.height, z: chimneyBase.z },
    plumeTopY: floorY + ventConfig.height + ventConfig.plumeHeight,
    composite, raymarch, resize,
  };
}