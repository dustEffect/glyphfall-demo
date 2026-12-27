// Vent smoke: 500k GPU particles (buoyancy, turbulence, thermal ramp),
// pre-populated at init so act 4 opens on a developed plume.

import * as THREE from 'three';
import { buildComputeCandidate } from '../../gfx/gpuCompute.js';
import { GLSL_MATH, GLSL_HASH, GLSL_NOISE } from '../../gfx/glsl/chunks.js';
import { GLSL_THERMAL_RAMP } from '../../gfx/glsl/thermal.js';

// Step shader: GPUComputationRenderer prepends the `resolution` define and
// the `textureSmoke` dependency sampler (same contract as the snow system).
const SMOKE_STEP_FRAGMENT = GLSL_MATH + GLSL_HASH + GLSL_NOISE + /* glsl */ `
#define SMOKE_TURB_SCALE 0.35
#define SMOKE_TURB_OFFSET_A vec3(13.1, 7.7, 2.9)
#define SMOKE_TURB_OFFSET_B vec3(-5.3, 9.2, 4.4)
#define SMOKE_TURB_DRIFT_Y -0.2
#define SMOKE_TURB_DRIFT_Z 0.13
#define SMOKE_COLD_KILL 0.02
#define SMOKE_RESPAWN_RADIUS 0.55
#define SMOKE_RESPAWN_LIFT 0.3
#define SMOKE_HOT_MIN 0.85
#define SMOKE_HOT_RANGE 0.15
#define SMOKE_RECYCLE_BELOW -1.0
#define SMOKE_SEED_A 57.3
#define SMOKE_SEED_B 91.7
#define SMOKE_SEED_C 13.1

uniform float uDelta;        // seconds
uniform float uTime;         // seconds
uniform vec3 uMouth;         // chimney mouth (world metres)
uniform float uBuoyancy, uTurbulence, uCoolRate, uSpread; // m/s, m/s, 1/s, m/s
uniform float uPlumeHeight;  // metres above the mouth (recycle bound)

void main() {
  vec2 uv = gl_FragCoord.xy / resolution.xy;
  vec4 data = texture2D(textureSmoke, uv);
  vec3 pos = data.xyz;
  float temp = data.w;
  // Buoyancy: rise proportional to temperature; the plume slows as it cools.
  pos.y += uBuoyancy * temp * uDelta;
  // Turbulence: two offset noise fields push x/z (a meander, not a curl).
  vec3 np = pos * SMOKE_TURB_SCALE
    + vec3(0.0, uTime * SMOKE_TURB_DRIFT_Y, uTime * SMOKE_TURB_DRIFT_Z);
  pos.x += (valueNoise3(np + SMOKE_TURB_OFFSET_A) - 0.5) * 2.0 * uTurbulence * uDelta;
  pos.z += (valueNoise3(np + SMOKE_TURB_OFFSET_B) - 0.5) * 2.0 * uTurbulence * uDelta;
  // Radial spread grows as the particle cools (the plume widens with height).
  vec2 fromAxis = pos.xz - uMouth.xz;
  float axisLength = max(length(fromAxis), 0.001);
  pos.xz += (fromAxis / axisLength) * uSpread * (1.0 - temp) * uDelta;
  // Cooling; spent particles and those past the plume top recycle at the
  // mouth with a fresh temperature (hash-seeded: deterministic per frame).
  temp -= uCoolRate * uDelta;
  float above = pos.y - uMouth.y;
  if (temp <= SMOKE_COLD_KILL || above > uPlumeHeight || above < SMOKE_RECYCLE_BELOW) {
    float reseed = fract(uTime);
    float angle = hash21(uv * SMOKE_SEED_A + reseed) * TAU;
    float radius = hash21(uv * SMOKE_SEED_B + reseed * 1.7) * SMOKE_RESPAWN_RADIUS;
    pos = uMouth + vec3(cos(angle) * radius,
      hash21(uv + uTime) * SMOKE_RESPAWN_LIFT, sin(angle) * radius);
    temp = SMOKE_HOT_MIN + SMOKE_HOT_RANGE * hash21(uv * SMOKE_SEED_C + uTime);
  }
  gl_FragColor = vec4(pos, temp);
}
`;

const SMOKE_RENDER_VERTEX = /* glsl */ `
#define SMOKE_POINT_SIZE_MIN 1.5
#define SMOKE_POINT_SIZE_MAX 9.0
#define SMOKE_POINT_MIN_DEPTH 0.1

uniform sampler2D uPositions;
uniform float uSize, uHeightScale, uPointRefDistance;
attribute vec2 aRef; // simulation texel of this particle
varying float vTemp;

void main() {
  vec4 data = texture2D(uPositions, aRef);
  vec3 world = data.xyz;
  vTemp = data.w;
  vec4 mvPosition = modelViewMatrix * vec4(world, 1.0);
  gl_Position = projectionMatrix * mvPosition;
  float size = uSize * uHeightScale
    * (uPointRefDistance / max(-mvPosition.z, SMOKE_POINT_MIN_DEPTH));
  gl_PointSize = clamp(size, SMOKE_POINT_SIZE_MIN, SMOKE_POINT_SIZE_MAX);
}
`;

// Additive thermal sprites: hot = orange core glow, spent = near-black and
// effectively invisible (the plume dissipates into the water). The high band
// brightens the whole column (contract: particles react to audio).
const SMOKE_RENDER_FRAGMENT = GLSL_THERMAL_RAMP + /* glsl */ `
#define SMOKE_SPRITE_SOFT 0.15
#define SMOKE_SPRITE_FLOOR 0.2
#define SMOKE_COLOR_FLOOR 0.3

uniform float uOpacity, uHigh, uHighBoost;
varying float vTemp;

void main() {
  float distanceToCenter = length(gl_PointCoord - vec2(0.5));
  float sprite = 1.0 - smoothstep(SMOKE_SPRITE_SOFT, 0.5, distanceToCenter);
  vec3 color = thermalRampColor(vTemp) * (SMOKE_COLOR_FLOOR + vTemp);
  float alpha = sprite * uOpacity * (SMOKE_SPRITE_FLOOR + vTemp)
    * (1.0 + uHigh * uHighBoost);
  gl_FragColor = vec4(color, alpha);
}
`;

/** Fills one pre-populated plume slot: cone column + temperature seed. */
function fillPlume(data, offset, rng, smokeConfig, mouth, plumeHeight) {
  const height01 = Math.pow(rng(), 0.8); // denser near the mouth
  const radius = (smokeConfig.spawnRadius + smokeConfig.spawnSpread * height01)
    * Math.sqrt(rng());
  const angle = rng() * Math.PI * 2;
  data[offset] = mouth.x + Math.cos(angle) * radius;
  data[offset + 1] = mouth.y + height01 * plumeHeight;
  data[offset + 2] = mouth.z + Math.sin(angle) * radius;
  data[offset + 3] = Math.min(1, Math.max(0.05,
    1 - height01 * 0.75 + (rng() - 0.5) * 0.2));
}

/**
 * Creates the vent smoke system.
 * @param {object} deps {renderer: THREE.WebGLRenderer, registry: object,
 *   config: object, rng: () => number, mouth: {x: number, y: number, z: number},
 *   plumeHeight: number}.
 * @returns {{points: THREE.Points, update: (frame: object, active: boolean) => void,
 *   render: (renderer: object, target: object, camera: object) => void,
 *   resize: (w: number, h: number) => void, dispose: () => void,
 *   count: number}} Smoke API; `count` is the achieved particle count (D12).
 */
export function createVentSmoke({ renderer, registry, config, rng, mouth, plumeHeight }) {
  const smokeConfig = config.smoke;
  const thermal = config.thermal;
  const context = renderer.getContext();
  let gpuCompute = null;
  let smokeVariable = null;
  let initialTexture = null;
  let sizeX = smokeConfig.gridX;
  let sizeY = smokeConfig.gridY;
  let staticMode = false;

  /** Builds one simulation candidate; null when its compute fails (D12). */
  function buildCandidate(factor, halfFloat) {
    const gridX = Math.round(sizeX * factor);
    const gridY = Math.round(sizeY * factor);
    const built = buildComputeCandidate({
      renderer, gridX, gridY, halfFloat,
      variables: [{
        name: 'textureSmoke',
        fragment: SMOKE_STEP_FRAGMENT,
        dependencies: [0],
        uniforms: {
          uDelta: 0, uTime: 0,
          uMouth: new THREE.Vector3(mouth.x, mouth.y, mouth.z),
          uBuoyancy: smokeConfig.buoyancy, uTurbulence: smokeConfig.turbulence,
          uCoolRate: smokeConfig.coolRate, uSpread: smokeConfig.spread,
          uPlumeHeight: plumeHeight,
        },
      }],
      fillInitial: (textures) => {
        const data = textures[0].image.data;
        for (let i = 0; i < gridX * gridY; i += 1) fillPlume(data, i * 4, rng, smokeConfig, mouth, plumeHeight);
      },
    });
    if (!built) return null;
    return { gpu: built.gpu, variable: built.variables[0], initial: built.textures[0], gridX, gridY };
  }

  // D12 ladder: full grid first, HalfFloat when EXT_color_buffer_float is
  // missing, halved grids on failure (the snow system runs the same ladder).
  const halfFloatFirst = context.getExtension('EXT_color_buffer_float') === null;
  for (const factor of smokeConfig.reduceFactors) {
    const built = buildCandidate(factor, halfFloatFirst)
      || buildCandidate(factor, !halfFloatFirst);
    if (built) {
      gpuCompute = built.gpu;
      smokeVariable = built.variable;
      initialTexture = built.initial;
      sizeX = built.gridX;
      sizeY = built.gridY;
      break;
    }
  }
  if (!gpuCompute) {
    // Last resort: the static pre-populated column (no compute targets).
    staticMode = true;
    initialTexture = new THREE.DataTexture(new Float32Array(sizeX * sizeY * 4),
      sizeX, sizeY, THREE.RGBAFormat, THREE.FloatType);
    for (let i = 0; i < sizeX * sizeY; i += 1) {
      fillPlume(initialTexture.image.data, i * 4, rng, smokeConfig, mouth, plumeHeight);
    }
    initialTexture.needsUpdate = true;
    console.warn('smoke: GPU simulation unavailable; rendering a static plume column');
  }
  const count = sizeX * sizeY;
  registry.countParticles(count); // D15 acceptance counter

  const renderMaterial = registry.register(new THREE.ShaderMaterial({
    uniforms: {
      uPositions: { value: gpuCompute
        ? gpuCompute.getCurrentRenderTarget(smokeVariable).texture
        : initialTexture },
      uSize: { value: smokeConfig.pointSize },
      uHeightScale: { value: 1 },
      uPointRefDistance: { value: smokeConfig.pointRefDistance },
      uOpacity: { value: smokeConfig.opacity },
      uHigh: { value: 0 },
      uHighBoost: { value: smokeConfig.highBoost },
      uRampCold: { value: new THREE.Color(thermal.cold) },
      uRampMid: { value: new THREE.Color(thermal.mid) },
      uRampCore: { value: new THREE.Color(config.palette[thermal.coreKey]) },
    },
    vertexShader: SMOKE_RENDER_VERTEX,
    fragmentShader: SMOKE_RENDER_FRAGMENT,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthTest: true,
    depthWrite: false,
  }));

  const geometry = registry.register(new THREE.BufferGeometry());
  const refs = new Float32Array(count * 2);
  for (let i = 0; i < count; i += 1) {
    refs[i * 2] = ((i % sizeX) + 0.5) / sizeX;
    refs[i * 2 + 1] = (Math.floor(i / sizeX) + 0.5) / sizeY;
  }
  // Zeroed position attribute: three needs it for the draw count only.
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
  geometry.setAttribute('aRef', new THREE.BufferAttribute(refs, 2));

  const points = new THREE.Points(geometry, renderMaterial);
  points.frustumCulled = false;
  points.visible = false; // act 4 only: update(frame, active) gates it
  const pointsScene = new THREE.Scene();
  pointsScene.add(points);

  /** Steps the simulation one frame while the vent is active. */
  function update(frame, active) {
    points.visible = active;
    renderMaterial.uniforms.uHigh.value = frame.features.high;
    if (staticMode || !active) return;
    const uniforms = smokeVariable.material.uniforms;
    uniforms.uDelta.value = frame.dt;
    uniforms.uTime.value = frame.t;
    gpuCompute.compute();
    renderMaterial.uniforms.uPositions.value =
      gpuCompute.getCurrentRenderTarget(smokeVariable).texture;
  }

  /**
   * Draws the smoke into an already-bound scene target (no clear); the
   * scene target keeps its depth buffer, so the floor occludes spent smoke.
   */
  function render(rendererArg, target, camera) {
    if (!points.visible) return;
    const previousAutoClear = rendererArg.autoClear;
    rendererArg.autoClear = false;
    rendererArg.setRenderTarget(target);
    rendererArg.render(pointsScene, camera);
    rendererArg.autoClear = previousAutoClear;
  }

  /** Scales point size with the drawing-buffer height (resize fanout). */
  function resize(width, height) {
    renderMaterial.uniforms.uHeightScale.value = height / smokeConfig.pointReferenceHeight;
  }

  /** Frees the compute targets; registered resources go through the registry. */
  function dispose() {
    if (gpuCompute) gpuCompute.dispose();
    gpuCompute = null; smokeVariable = null;
  }

  return { points, update, render, resize, dispose, count };
}