// Kelp forest: 3000 instanced ribbons bent in the vertex shader (sines +
// curl noise); a pure function of (along, time, seed), so seeking is exact.

import * as THREE from 'three';
import { CONFIG } from '../core/config.js';
import { GLSL_MATH, GLSL_HASH, GLSL_NOISE } from '../gfx/glsl/chunks.js';

// Bend = sum of sines (two travelling waves) + divergence-free 2D curl of a
// value-noise potential; amplitude grows toward the tip and with height.
const KELP_VERTEX = GLSL_MATH + GLSL_HASH + GLSL_NOISE + /* glsl */ `
#define KELP_BEND_FREQ_A 2.1
#define KELP_BEND_FREQ_B 4.7
#define KELP_BEND_AMP_A 0.34
#define KELP_BEND_AMP_B 0.11
#define KELP_BEND_TIME 0.55
#define KELP_BEND_POWER 1.3
#define KELP_BEND_X_MIX 0.6
#define KELP_CURL 0.42
#define KELP_CURL_SCALE 1.6
#define KELP_CURL_EPS 0.08
#define KELP_CURL_TIME 0.25
#define KELP_SEED_SCALE 91.7

uniform float uTime;
uniform float uMinHeight, uMaxHeight;
attribute vec3 aOffset;  // instance base position on the sea floor
attribute float aSeed;   // per-instance rng draw
attribute float along;   // 0 base .. 1 tip (T4 generator attribute)
varying float vAlong, vSeed;
varying vec3 vNormalW, vWorldPos;

void main() {
  float seed = hash21(vec2(aSeed * KELP_SEED_SCALE, 17.3));
  vSeed = seed;
  vAlong = along;
  float height = mix(uMinHeight, uMaxHeight, seed);
  float phase = seed * TAU;
  float bendAmp = pow(along, KELP_BEND_POWER) * height;

  // Sum of sines: two travelling waves with per-instance phase.
  float swayX = sin(along * KELP_BEND_FREQ_A + uTime * KELP_BEND_TIME + phase)
      * KELP_BEND_AMP_A
    + sin(along * KELP_BEND_FREQ_B - uTime * KELP_BEND_TIME * 1.7 + phase * 1.7)
      * KELP_BEND_AMP_B;
  float swayZ = sin(along * KELP_BEND_FREQ_B * 0.7
    - uTime * KELP_BEND_TIME * 1.3 + phase * 2.3) * KELP_BEND_AMP_B;

  // 2D curl of a value-noise potential (central differences, torus-free).
  vec2 curlUv = vec2(along * KELP_CURL_SCALE + phase, uTime * KELP_CURL_TIME + seed * 7.0);
  vec2 curl = vec2(
    valueNoise2(curlUv + vec2(0.0, KELP_CURL_EPS))
      - valueNoise2(curlUv - vec2(0.0, KELP_CURL_EPS)),
    -(valueNoise2(curlUv + vec2(KELP_CURL_EPS, 0.0))
      - valueNoise2(curlUv - vec2(KELP_CURL_EPS, 0.0))))
    / (2.0 * KELP_CURL_EPS);

  vec3 world = aOffset + vec3(
    position.x + (swayX * KELP_BEND_X_MIX + curl.x * KELP_CURL) * bendAmp,
    along * height, // the ribbon grows from its base; geometry y is along*3
    position.z + (swayZ + curl.y * KELP_CURL) * bendAmp);
  vNormalW = normal; // instances are unrotated; bend is a small tilt
  vWorldPos = world;
  gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
}
`;

// Dark base -> brighter tip gradient with per-instance variation, half-
// lambert under the surface light, a faint tip translucency and exp2 fog.
const KELP_FRAGMENT = GLSL_MATH + /* glsl */ `
#define KELP_TIP_MIX 0.75
#define KELP_SEED_MIX 0.25
#define KELP_TIP_GLOW 0.18
#define KELP_AMBIENT_GAIN 1.2
#define KELP_LIGHT_GAIN 0.9
#define KELP_LAMBERT_BIAS 0.5

uniform vec3 uColorBase, uColorTip, uLightDir, uLightColor, uAmbientColor;
uniform vec3 uFogColor;
uniform float uFogDensity;
varying float vAlong, vSeed;
varying vec3 vNormalW, vWorldPos;

void main() {
  vec3 normalW = normalize(vNormalW);
  if (!gl_FrontFacing) normalW = -normalW; // DoubleSide + arbitrary winding
  vec3 albedo = mix(uColorBase, uColorTip,
    vAlong * KELP_TIP_MIX + vSeed * KELP_SEED_MIX);
  float lambert = dot(normalW, uLightDir) * KELP_LAMBERT_BIAS + KELP_LAMBERT_BIAS;
  vec3 color = albedo * (uAmbientColor * KELP_AMBIENT_GAIN + uLightColor * lambert * KELP_LIGHT_GAIN);
  // Thin blades near the tip catch a little surface light (fake translucency).
  color += uColorTip * pow(vAlong, 2.0) * KELP_TIP_GLOW;
  float viewDepth = length(vWorldPos - cameraPosition);
  float fogFactor = 1.0 - exp(-uFogDensity * uFogDensity * viewDepth * viewDepth);
  color = mix(color, uFogColor, clamp(fogFactor, 0.0, 1.0));
  gl_FragColor = vec4(color, 1.0);
}
`;

/** Places the 3000 ribbons into clusters on the sea floor (rng-seeded). */
function placeKelp(offsets, seeds, rng, kelpConfig, floorY) {
  const count = CONFIG.kelp;
  const perCluster = Math.ceil(count / kelpConfig.clusters);
  let placed = 0;
  for (let cluster = 0; cluster < kelpConfig.clusters && placed < count; cluster += 1) {
    const angle = rng() * Math.PI * 2;
    const radius = kelpConfig.minClearing
      + rng() * (kelpConfig.scatterRadius - kelpConfig.minClearing);
    const centerX = Math.cos(angle) * radius;
    const centerZ = Math.sin(angle) * radius;
    for (let member = 0; member < perCluster && placed < count; member += 1) {
      // Triangular jitter keeps clusters dense in the middle, thin at edges.
      offsets[placed * 3] = centerX + (rng() + rng() - 1) * kelpConfig.clusterRadius;
      offsets[placed * 3 + 1] = floorY - 0.35; // bases sink into the sand
      offsets[placed * 3 + 2] = centerZ + (rng() + rng() - 1) * kelpConfig.clusterRadius;
      seeds[placed] = rng();
      placed += 1;
    }
  }
}

/**
 * Creates the kelp forest.
 * @param {object} deps {registry: object, config: object, rng: () => number,
 *   assets: {kelp: ribbon data}, floorY: number, fogColor: THREE.Color}.
 * @returns {{mesh: THREE.Mesh, update: (frame: object) => void}} Kelp API.
 */
export function createKelpForest({ registry, config, rng, assets, floorY, fogColor }) {
  const kelpConfig = config.reef.kelp;
  const ribbon = assets.kelp;

  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setIndex(new THREE.BufferAttribute(ribbon.indices, 1));
  geometry.setAttribute('position', new THREE.BufferAttribute(ribbon.positions, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(ribbon.normals, 3));
  geometry.setAttribute('along', new THREE.BufferAttribute(ribbon.along, 1));
  const offsets = new Float32Array(CONFIG.kelp * 3);
  const seeds = new Float32Array(CONFIG.kelp);
  placeKelp(offsets, seeds, rng, kelpConfig, floorY);
  geometry.setAttribute('aOffset', new THREE.InstancedBufferAttribute(offsets, 3));
  geometry.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seeds, 1));
  geometry.instanceCount = CONFIG.kelp;
  registry.register(geometry);

  const material = registry.register(new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uMinHeight: { value: kelpConfig.minHeight },
      uMaxHeight: { value: kelpConfig.maxHeight },
      uColorBase: { value: new THREE.Color(kelpConfig.colorBase) },
      uColorTip: { value: new THREE.Color(kelpConfig.colorTip) },
      uLightDir: { value: new THREE.Vector3(...config.reef.light.direction).normalize() },
      uLightColor: { value: new THREE.Color(config.palette.surface) },
      uAmbientColor: { value: new THREE.Color(config.palette.abyssMid) },
      uFogColor: { value: fogColor },
      uFogDensity: { value: config.reef.fog.density },
    },
    vertexShader: KELP_VERTEX,
    fragmentShader: KELP_FRAGMENT,
    side: THREE.DoubleSide, // T4 note: winding is arbitrary
  }));
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  registry.countInstances(CONFIG.kelp); // D15 acceptance counter

  /** Animates the bend (pure function of time: seeking is exact). */
  function update(frame) {
    material.uniforms.uTime.value = frame.t;
  }

  return { mesh, update };
}