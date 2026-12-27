// Marine snow: the one shared 200k GPU particle system; descending drift +
// curl meander with boundary recycling, convergence API for "ABYSS".

import * as THREE from 'three';
import { buildComputeCandidate } from '../../gfx/gpuCompute.js';
import { GLSL_HASH, GLSL_NOISE } from '../../gfx/glsl/chunks.js';

// Step shader: GPUComputationRenderer prepends the `resolution` define and
// the `textureSnow` dependency sampler (GLSL1 style).
const SNOW_STEP_FRAGMENT = GLSL_HASH + GLSL_NOISE + /* glsl */ `
#define CURL_EPSILON 0.35
#define CURL_OFFSET_A vec3(31.4, 7.2, 11.9)
#define CURL_OFFSET_B vec3(-17.7, 23.1, 5.3)
#define CURL_SCALE_INV 2.8571428

uniform float uDelta;        // seconds
uniform float uTime;         // seconds (curl drift phase)
uniform vec4 uBounds;        // halfWidth, topY, bottomY, spanY
uniform float uFallSpeed, uCurlStrength; // m/s fall, m/s meander
uniform float uCurlScale, uCurlDrift;    // 1/m field scale, 1/s drift
uniform float uConverge;     // 0..1 blend toward the convergence targets
uniform sampler2D uTargets;

// Divergence-free meander: curl of a two-field noise potential by central
// differences (single octave keeps the 200k-particle compute budget sane).
vec3 curlNoise(vec3 p) {
  vec3 a = p + CURL_OFFSET_A;
  vec3 b = p + CURL_OFFSET_B;
  float dAdz = valueNoise3(a + vec3(0.0, 0.0, CURL_EPSILON))
            - valueNoise3(a - vec3(0.0, 0.0, CURL_EPSILON));
  float dAdy = valueNoise3(a + vec3(0.0, CURL_EPSILON, 0.0))
            - valueNoise3(a - vec3(0.0, CURL_EPSILON, 0.0));
  float dBdz = valueNoise3(b + vec3(0.0, 0.0, CURL_EPSILON))
            - valueNoise3(b - vec3(0.0, 0.0, CURL_EPSILON));
  float dBdx = valueNoise3(b + vec3(CURL_EPSILON, 0.0, 0.0))
            - valueNoise3(b - vec3(CURL_EPSILON, 0.0, 0.0));
  return vec3(-dBdz, dAdz, dBdx - dAdy) * (CURL_EPSILON * CURL_SCALE_INV);
}

void main() {
  vec2 uv = gl_FragCoord.xy / resolution.xy;
  vec4 data = texture2D(textureSnow, uv);
  vec3 pos = data.xyz;
  pos.y -= uFallSpeed * uDelta;
  pos += curlNoise(pos * uCurlScale + uTime * uCurlDrift) * uCurlStrength * uDelta;
  // Boundary recycling: wrap y down the column, x/z inside the half-width box.
  pos.y = uBounds.z + mod(pos.y - uBounds.z, uBounds.w);
  pos.x = mod(pos.x + uBounds.x, 2.0 * uBounds.x) - uBounds.x;
  pos.z = mod(pos.z + uBounds.x, 2.0 * uBounds.x) - uBounds.x;
  // Convergence last, so weight 1 lands exactly on the caller's targets.
  pos = mix(pos, texture2D(uTargets, uv).xyz, uConverge);
  gl_FragColor = vec4(pos, data.w);
}
`;

const SNOW_RENDER_VERTEX = /* glsl */ `
#define POINT_SIZE_MIN 2.0
#define POINT_SIZE_MAX 8.0
#define POINT_MIN_DEPTH 0.1
#define POINT_SEED_LOW 0.6
#define POINT_SEED_RANGE 0.8

uniform sampler2D uPositions;
uniform float uSize, uHeightScale, uPointRefDistance, uLightFalloff, uMaxDepth;
attribute vec2 aRef; // simulation texel of this particle
varying float vLight, vDepth01, vSeed;

void main() {
  vec4 data = texture2D(uPositions, aRef);
  vec3 world = data.xyz;
  vec4 mvPosition = modelViewMatrix * vec4(world, 1.0);
  float depthBelow = max(0.0, -world.y);
  vLight = exp(-depthBelow * uLightFalloff);
  vDepth01 = clamp(depthBelow / uMaxDepth, 0.0, 1.0);
  vSeed = data.w;
  gl_Position = projectionMatrix * mvPosition;
  float size = uSize * uHeightScale
    * (uPointRefDistance / max(-mvPosition.z, POINT_MIN_DEPTH));
  gl_PointSize = clamp(size * (POINT_SEED_LOW + POINT_SEED_RANGE * vSeed),
    POINT_SIZE_MIN, POINT_SIZE_MAX);
}
`;

// Soft round sprite, palette-tinted (never pure white) and brightened by the
// light falloff plus the low/mid bands (contract: particles react to audio).
const SNOW_RENDER_FRAGMENT = /* glsl */ `
#define SPRITE_SOFT 0.12
#define SPRITE_FLOOR 0.25
#define SPRITE_SEED_LOW 0.7
#define SPRITE_SEED_RANGE 0.6

uniform vec3 uSurfaceColor, uAbyssMidColor;
uniform float uBrightness, uLowBoost, uMidBoost, uLow, uMid;
varying float vLight, vDepth01, vSeed;

void main() {
  float distanceToCenter = length(gl_PointCoord - vec2(0.5));
  float sprite = 1.0 - smoothstep(SPRITE_SOFT, 0.5, distanceToCenter);
  vec3 tint = mix(uSurfaceColor, uAbyssMidColor, vDepth01);
  float bands = 1.0 + uLow * uLowBoost + uMid * uMidBoost;
  float alpha = sprite * uBrightness * (SPRITE_FLOOR + vLight) * bands
    * (SPRITE_SEED_LOW + SPRITE_SEED_RANGE * vSeed);
  gl_FragColor = vec4(tint, alpha);
}
`;

/** Fills one particle slot: random point in the snow box + size seed. */
function fillParticle(data, offset, rng, snowConfig) {
  data[offset] = (rng() * 2 - 1) * snowConfig.halfWidth;
  data[offset + 1] = snowConfig.bottomY + rng() * (snowConfig.topY - snowConfig.bottomY);
  data[offset + 2] = (rng() * 2 - 1) * snowConfig.halfWidth;
  data[offset + 3] = rng();
}

/**
 * Creates the shared marine-snow system.
 * @param {object} deps {renderer: THREE.WebGLRenderer, registry: object,
 *   config: object, rng: () => number}.
 * @returns {{render: (renderer: object, target: object, camera: object) => void,
 *   update: (frame: object) => void, resize: (w: number, h: number) => void,
 *   dispose: () => void,
 *   convergeTo: (targets: Float32Array, weight01: number) => void,
 *   setConvergeWeight: (weight01: number) => void,
 *   count: number}} Snow API; `count` is the achieved particle count (D12).
 */
export function createSnowSystem({ renderer, registry, config, rng }) {
  const snowConfig = config.snow;
  const context = renderer.getContext();
  let gpuCompute = null;
  let snowVariable = null;
  let initialTexture = null;
  let sizeX = snowConfig.gridX;
  let sizeY = snowConfig.gridY;
  let staticMode = false;

  /** Builds one simulation candidate; null when its compute fails (D12). */
  function buildCandidate(factor, halfFloat) {
    const gridX = Math.round(sizeX * factor), gridY = Math.round(sizeY * factor);
    const built = buildComputeCandidate({
      renderer, gridX, gridY, halfFloat,
      variables: [{
        name: 'textureSnow',
        fragment: SNOW_STEP_FRAGMENT,
        dependencies: [0],
        uniforms: {
          uDelta: 0, uTime: 0,
          uBounds: new THREE.Vector4(snowConfig.halfWidth, snowConfig.topY,
            snowConfig.bottomY, snowConfig.topY - snowConfig.bottomY),
          uFallSpeed: snowConfig.fallSpeed, uCurlStrength: snowConfig.curlStrength,
          uCurlScale: snowConfig.curlScale, uCurlDrift: snowConfig.curlDrift,
          uConverge: 0, uTargets: null,
        },
      }],
      fillInitial: (textures) => {
        const data = textures[0].image.data;
        for (let i = 0; i < gridX * gridY; i += 1) fillParticle(data, i * 4, rng, snowConfig);
      },
    });
    if (!built) return null;
    return { gpu: built.gpu, variable: built.variables[0], initial: built.textures[0], gridX, gridY };
  }

  // D12 ladder: full grid first, HalfFloat when EXT_color_buffer_float is missing, halved grids on failure.
  const halfFloatFirst = context.getExtension('EXT_color_buffer_float') === null;
  for (const factor of snowConfig.reduceFactors) {
    const built = buildCandidate(factor, halfFloatFirst)
      || buildCandidate(factor, !halfFloatFirst);
    if (built) {
      gpuCompute = built.gpu;
      snowVariable = built.variable;
      initialTexture = built.initial;
      sizeX = built.gridX;
      sizeY = built.gridY;
      break;
    }
  }
  if (!gpuCompute) {
    // Last resort: static motes from a plain texture (no compute targets).
    staticMode = true;
    initialTexture = new THREE.DataTexture(new Float32Array(sizeX * sizeY * 4),
      sizeX, sizeY, THREE.RGBAFormat, THREE.FloatType);
    for (let i = 0; i < sizeX * sizeY; i += 1) fillParticle(initialTexture.image.data, i * 4, rng, snowConfig);
    initialTexture.needsUpdate = true;
    console.warn('snow: GPU simulation unavailable; rendering static marine snow');
  }
  const count = sizeX * sizeY;
  registry.countParticles(count); // D15 acceptance counter

  const renderMaterial = registry.register(new THREE.ShaderMaterial({
    uniforms: {
      uPositions: { value: gpuCompute ? gpuCompute.getCurrentRenderTarget(snowVariable).texture : initialTexture },
      uSize: { value: snowConfig.pointSize }, uHeightScale: { value: 1 },
      uPointRefDistance: { value: snowConfig.pointRefDistance }, uLightFalloff: { value: snowConfig.lightFalloff },
      uMaxDepth: { value: config.water.maxDepth }, uSurfaceColor: { value: new THREE.Color(config.palette.surface) },
      uAbyssMidColor: { value: new THREE.Color(config.palette.abyssMid) }, uBrightness: { value: snowConfig.brightness },
      uLowBoost: { value: snowConfig.lowBoost }, uMidBoost: { value: snowConfig.midBoost }, uLow: { value: 0 }, uMid: { value: 0 },
    },
    vertexShader: SNOW_RENDER_VERTEX,
    fragmentShader: SNOW_RENDER_FRAGMENT,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthTest: false,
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
  const pointsScene = new THREE.Scene();
  pointsScene.add(points);

  /** Advances the simulation one frame (skipped in static mode). */
  function update(frame) {
    renderMaterial.uniforms.uLow.value = frame.features.low;
    renderMaterial.uniforms.uMid.value = frame.features.mid;
    if (staticMode) return;
    const uniforms = snowVariable.material.uniforms;
    uniforms.uDelta.value = frame.dt;
    uniforms.uTime.value = frame.t;
    gpuCompute.compute();
    renderMaterial.uniforms.uPositions.value =
      gpuCompute.getCurrentRenderTarget(snowVariable).texture;
  }

  /**
   * Draws the snow into an already-bound scene target (no clear). The camera
   * comes from the rendering scene because the particles live in world space.
   */
  function renderPass(renderer, target, camera) {
    const previousAutoClear = renderer.autoClear;
    renderer.autoClear = false;
    renderer.setRenderTarget(target);
    renderer.render(pointsScene, camera);
    renderer.autoClear = previousAutoClear;
  }

  /** Scales point size with the drawing-buffer height (resize fanout). */
  function resize(width, height) {
    renderMaterial.uniforms.uHeightScale.value = height / snowConfig.pointReferenceHeight;
  }

  /**
   * Blends every particle toward caller-supplied world-space targets
   * (decision D8: the act-3 "ABYSS" text). One upload per call, never per
   * frame; `weight01` 0 = simulation, 1 = exactly on target.
   */
  function convergeTo(targets, weight01) {
    const usable = Math.min(count, Math.floor(targets.length / 3));
    if (usable < count) {
      console.warn('snow.convergeTo: targets cover ' + usable + ' of ' + count + ' particles');
    }
    const data = new Float32Array(sizeX * sizeY * 4);
    for (let i = 0; i < usable; i += 1) {
      data[i * 4] = targets[i * 3];
      data[i * 4 + 1] = targets[i * 3 + 1];
      data[i * 4 + 2] = targets[i * 3 + 2];
      data[i * 4 + 3] = 1;
    }
    const texture = registry.register(new THREE.DataTexture(
      data, sizeX, sizeY, THREE.RGBAFormat, THREE.FloatType));
    texture.needsUpdate = true;
    if (staticMode) {
      renderMaterial.uniforms.uPositions.value = texture;
      return;
    }
    snowVariable.material.uniforms.uTargets.value = texture;
    snowVariable.material.uniforms.uConverge.value = weight01;
  }

  /**
   * Sets the convergence weight without re-uploading targets (convergeTo
   * uploads once; the act-4 weight ramps per frame). Static mode: no-op.
   * @param {number} weight01 0 = simulation, 1 = exactly on target.
   */
  function setConvergeWeight(weight01) {
    if (!staticMode && snowVariable) snowVariable.material.uniforms.uConverge.value = weight01;
  }

  /** Frees the compute targets; registered resources go through the registry. */
  function dispose() {
    if (gpuCompute) gpuCompute.dispose();
    gpuCompute = null; snowVariable = null;
  }

  return { render: renderPass, update, resize, convergeTo, setConvergeWeight, dispose, count };
}