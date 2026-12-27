// GPU Gray-Scott reaction-diffusion: ping-pong HalfFloat targets and a
// startup loader task; the CPU reference lives in core/grayScott.js.

import * as THREE from 'three';
import { createGrayScottState, seedGrayScottSpots } from '../core/grayScott.js';
import { createDataTextures } from '../gfx/dataTextures.js';

const QUAD_VERTEX = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

// Same equations as stepGrayScott() in core/grayScott.js (D13 duality):
//   u' = u + Du*lap(u) - u*v*v + feed*(1 - u)
//   v' = v + Dv*lap(v) + u*v*v - (feed + kill)*v
// clamped to [0, 1]. RepeatWrapping makes the neighbour reads toroidal,
// matching the CPU reference's wrapped Laplacian.
const STEP_FRAGMENT = /* glsl */ `
#define CENTER_WEIGHT -4.0
#define NEIGHBOR_WEIGHT 1.0

uniform sampler2D uState;
uniform vec2 uTexel;
uniform float uDu;
uniform float uDv;
uniform float uFeed;
uniform float uKill;
varying vec2 vUv;

void main() {
  vec4 c = texture2D(uState, vUv);
  float lapU = NEIGHBOR_WEIGHT * (
    texture2D(uState, vUv - vec2(uTexel.x, 0.0)).r
    + texture2D(uState, vUv + vec2(uTexel.x, 0.0)).r
    + texture2D(uState, vUv - vec2(0.0, uTexel.y)).r
    + texture2D(uState, vUv + vec2(0.0, uTexel.y)).r)
    + CENTER_WEIGHT * c.r;
  float lapV = NEIGHBOR_WEIGHT * (
    texture2D(uState, vUv - vec2(uTexel.x, 0.0)).g
    + texture2D(uState, vUv + vec2(uTexel.x, 0.0)).g
    + texture2D(uState, vUv - vec2(0.0, uTexel.y)).g
    + texture2D(uState, vUv + vec2(0.0, uTexel.y)).g)
    + CENTER_WEIGHT * c.g;
  float reaction = c.r * c.g * c.g;
  float u = c.r + uDu * lapU - reaction + uFeed * (1.0 - c.r);
  float v = c.g + uDv * lapV + reaction - (uFeed + uKill) * c.g;
  gl_FragColor = vec4(clamp(u, 0.0, 1.0), clamp(v, 0.0, 1.0), 0.0, 1.0);
}
`;

// Readback pass: the activator channel V as grayscale into an 8-bit target
// (readPixels from a HalfFloat FBO is invalid on this stack - D17).
const READBACK_FRAGMENT = /* glsl */ `
uniform sampler2D uState;
varying vec2 vUv;
void main() {
  float v = texture2D(uState, vUv).g;
  gl_FragColor = vec4(v, v, v, 1.0);
}
`;

const STATE_TARGET_OPTIONS = {
  type: THREE.HalfFloatType,
  minFilter: THREE.NearestFilter, // exact texel reads: no interpolation drift
  magFilter: THREE.NearestFilter,
  wrapS: THREE.RepeatWrapping, // toroidal Laplacian
  wrapT: THREE.RepeatWrapping,
  depthBuffer: false,
  stencilBuffer: false,
};

/**
 * Creates the GPU Gray-Scott pipeline for the coral albedo/bump textures.
 * @param {object} deps {renderer, registry, config, rng, coral} where coral
 *   = {albedoLow: [r,g,b], albedoHigh: [r,g,b], gamma} (0..1, parsed by the
 *   caller from CONFIG).
 * @returns {{run: (reportProgress: (fraction: number) => void | Promise<void>)
 *   => Promise<{albedo: THREE.DataTexture, bump: THREE.DataTexture}>}} run()
 *   performs the seeding, the 800 iterations (progress + yields per chunk)
 *   and the readback; throws into the loader error path on GPU failure.
 */
export function createGrayScottAssets({ renderer, registry, config, rng, coral }) {
  const size = config.textures.reactionDiffusion;
  const params = config.assets.grayScott;
  const dataTextures = createDataTextures({ renderer, registry });

  let targetA = null;
  let targetB = null;
  let readTarget = null;
  let stepMaterial = null;
  let readMaterial = null;
  let quadScene = null;
  let quadCamera = null;
  let quad = null;

  /** Allocates the ping-pong targets, readback target and quad scene. */
  function allocate() {
    targetA = registry.register(new THREE.WebGLRenderTarget(size, size, STATE_TARGET_OPTIONS));
    targetB = registry.register(new THREE.WebGLRenderTarget(size, size, STATE_TARGET_OPTIONS));
    readTarget = registry.register(new THREE.WebGLRenderTarget(size, size, {
      type: THREE.UnsignedByteType,
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      depthBuffer: false,
      stencilBuffer: false,
    }));
    stepMaterial = registry.register(new THREE.ShaderMaterial({
      uniforms: {
        uState: { value: null },
        uTexel: { value: new THREE.Vector2(1 / size, 1 / size) },
        uDu: { value: params.du },
        uDv: { value: params.dv },
        uFeed: { value: params.feed },
        uKill: { value: params.kill },
      },
      vertexShader: QUAD_VERTEX,
      fragmentShader: STEP_FRAGMENT,
      depthTest: false,
      depthWrite: false,
    }));
    readMaterial = registry.register(new THREE.ShaderMaterial({
      uniforms: { uState: { value: null } },
      vertexShader: QUAD_VERTEX,
      fragmentShader: READBACK_FRAGMENT,
      depthTest: false,
      depthWrite: false,
    }));
    quadScene = new THREE.Scene();
    quadCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    quad = new THREE.Mesh(registry.register(new THREE.PlaneGeometry(2, 2)), stepMaterial);
    quad.frustumCulled = false;
    quadScene.add(quad);
  }

  /** Deterministic seed: CPU state (same logic the tests use) -> float texture. */
  function createSeedTexture() {
    const state = createGrayScottState(size);
    seedGrayScottSpots(state, params.seedSpots, rng, params.seedRadius, params.seedValue);
    const data = new Float32Array(size * size * 4);
    for (let i = 0; i < size * size; i += 1) {
      data[i * 4] = state.u[i];
      data[i * 4 + 1] = state.v[i];
      data[i * 4 + 3] = 1;
    }
    const texture = registry.register(new THREE.DataTexture(data, size, size,
      THREE.RGBAFormat, THREE.FloatType));
    texture.magFilter = THREE.NearestFilter;
    texture.minFilter = THREE.NearestFilter;
    texture.needsUpdate = true;
    return texture;
  }

  /** V channel -> 8-bit target -> bytes (D17: never read HalfFloat directly). */
  function readBackActivator(sourceTexture) {
    quad.material = readMaterial;
    readMaterial.uniforms.uState.value = sourceTexture;
    renderer.setRenderTarget(readTarget);
    renderer.render(quadScene, quadCamera);
    quad.material = stepMaterial;
    renderer.setRenderTarget(null);
    const pixels = new Uint8Array(size * size * 4);
    renderer.readRenderTargetPixels(readTarget, 0, 0, size, size, pixels);
    return pixels;
  }

  /** Readback bytes -> coral albedo (sRGB) + bump (linear) via the adapter. */
  function buildCoralTextures(pixels) {
    const albedo = { width: size, height: size, channels: 3,
      data: new Uint8ClampedArray(size * size * 3) };
    const bump = { width: size, height: size, channels: 1,
      data: new Uint8ClampedArray(size * size) };
    const { albedoLow: low, albedoHigh: high, gamma } = coral;
    for (let i = 0; i < size * size; i += 1) {
      const t = Math.pow(pixels[i * 4] / 255, gamma);
      const o = i * 3;
      albedo.data[o] = (low[0] + (high[0] - low[0]) * t) * 255;
      albedo.data[o + 1] = (low[1] + (high[1] - low[1]) * t) * 255;
      albedo.data[o + 2] = (low[2] + (high[2] - low[2]) * t) * 255;
      bump.data[i] = pixels[i * 4];
    }
    return {
      albedo: dataTextures.create2D(albedo, { srgb: true }),
      bump: dataTextures.create2D(bump),
    };
  }

  /**
   * Runs the whole pipeline: seed, 800 iterations (progress + rAF yields
   * per chunk), readback, coral textures. Throws on GPU failure so the
   * loader overlay shows the message (contract rule 9: never a white screen).
   * @param {(fraction: number) => void | Promise<void>} reportProgress
   * @returns {Promise<object>} {albedo, bump} coral textures.
   */
  async function run(reportProgress) {
    const report = reportProgress || (() => {});
    allocate();
    const seedTexture = createSeedTexture();
    const gl = renderer.getContext();
    gl.getError(); // drain errors pending from earlier loader tasks
    let readTexture = seedTexture;
    let writeTarget = targetA;
    for (let i = 0; i < params.iterations; i += 1) {
      stepMaterial.uniforms.uState.value = readTexture;
      renderer.setRenderTarget(writeTarget);
      renderer.render(quadScene, quadCamera);
      if (i === 0) {
        const glError = gl.getError();
        if (glError !== 0) {
          throw new Error('Gray-Scott float render targets failed (GL error ' + glError + ')');
        }
      }
      if ((i + 1) % params.iterationChunk === 0) {
        await report((i + 1) / params.iterations);
      }
      const nextWrite = writeTarget === targetA ? targetB : targetA;
      readTexture = writeTarget.texture;
      writeTarget = nextWrite;
    }
    renderer.setRenderTarget(null);
    return buildCoralTextures(readBackActivator(readTexture));
  }

  return { run };
}