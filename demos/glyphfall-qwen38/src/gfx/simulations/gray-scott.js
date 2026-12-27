/**
 * The Act 4 GPU Gray-Scott simulation: exactly two state render targets
 * ping-ponged through the same update the pure CPU step implements
 * (src/core/gray-scott.js), plus the pure title seed mask the kicks
 * inject. THREE is injected, never imported.
 */
import { GRAY_SCOTT } from '../../core/gray-scott.js';
import { GRAY_SCOTT_SIZE, GRAY_SCOTT_ITERATIONS, SDF_GLYPH_SIZE, SDF_ATLAS_CELLS } from '../../core/config.js';
import { createSdfAtlasData } from '../sdf-atlas.js';

/** Empty fraction of the mask side kept clear around the title, per axis. */
const TITLE_SEED_MARGIN = 0.1;

/**
 * Rasterize the title's SDF atlas mask at the simulation's resolution:
 * the word laid out in equal cells across the inner rectangle, one bit of
 * mask per texel (1 where the atlas is inside the stroke contour). Pure
 * (word, options) -> Uint8Array, the same font Act 1 prints, so the
 * letters "grow" out of the pattern the GPU runs.
 * @param {string} word The title; every character must be in the font table.
 * @param {{ size?: number, margin?: number }} [options] Mask side in pixels
 *   (defaults to GRAY_SCOTT_SIZE) and the margin fraction (defaults to 0.1).
 * @returns {Uint8Array} Binary mask, size^2 bytes.
 */
export function createTitleSeedData(word, options = {}) {
  const size = options.size ?? GRAY_SCOTT_SIZE;
  const margin = options.margin ?? TITLE_SEED_MARGIN;
  if (typeof word !== 'string' || word.length === 0) throw new RangeError('word must be a non-empty string.');
  if (!Number.isInteger(size) || size < 2) throw new RangeError('Seed side must be an integer of at least 2.');
  if (!(margin >= 0 && margin < 0.5)) throw new RangeError('Seed margin must be in [0, 0.5).');
  const atlas = createSdfAtlasData({});
  for (const character of word) {
    if (atlas.glyphIndex[character] === undefined) throw new RangeError(`Unsupported glyph: ${character}`);
  }
  const cellWidth = (1 - 2 * margin) / word.length;
  const output = new Uint8Array(size * size);
  for (let y = 0; y < size; y += 1) {
    const rowV = (y + 0.5) / size;
    if (rowV < margin || rowV > 1 - margin) continue;
    const rowY = Math.min(SDF_GLYPH_SIZE - 1, Math.floor(((rowV - margin) / (1 - 2 * margin)) * SDF_GLYPH_SIZE));
    const rowBase = y * size;
    for (let x = 0; x < size; x += 1) {
      const colV = (x + 0.5) / size;
      if (colV < margin || colV > 1 - margin) continue;
      const letter = Math.min(word.length - 1, Math.floor((colV - margin) / cellWidth));
      const localU = (colV - margin - letter * cellWidth) / cellWidth;
      const colX = Math.min(SDF_GLYPH_SIZE - 1, Math.floor(localU * SDF_GLYPH_SIZE));
      const glyph = atlas.glyphIndex[word[letter]];
      const atlasX = (glyph % SDF_ATLAS_CELLS) * SDF_GLYPH_SIZE + colX;
      const atlasY = Math.floor(glyph / SDF_ATLAS_CELLS) * SDF_GLYPH_SIZE + rowY;
      output[rowBase + x] = atlas.data[atlasY * atlas.width + atlasX] > 128 ? 1 : 0;
    }
  }
  return output;
}

const simVert = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

// The constants are interpolated from core/gray-scott.js, so the GPU update
// and the CPU step cannot drift apart.
const simFrag = /* glsl */ `
uniform sampler2D uState;
uniform sampler2D uSeed;
uniform float uKick;
uniform vec2 uTexel;
const float FEED = ${GRAY_SCOTT.feed.toFixed(4)};
const float KILL = ${GRAY_SCOTT.kill.toFixed(4)};
const float DIFFUSION_U = ${GRAY_SCOTT.diffusionU.toFixed(4)};
const float DIFFUSION_V = ${GRAY_SCOTT.diffusionV.toFixed(4)};
const float SEED_STRENGTH = ${GRAY_SCOTT.seedStrength.toFixed(4)};
varying vec2 vUv;
void main() {
  vec2 uv = vUv;
  vec4 state = texture2D(uState, uv);
  float u = state.r;
  float v = state.g;
  vec4 left = texture2D(uState, uv - vec2(uTexel.x, 0.0));
  vec4 right = texture2D(uState, uv + vec2(uTexel.x, 0.0));
  vec4 up = texture2D(uState, uv - vec2(0.0, uTexel.y));
  vec4 down = texture2D(uState, uv + vec2(0.0, uTexel.y));
  float laplacianU = left.r + right.r + up.r + down.r - 4.0 * u;
  float laplacianV = left.g + right.g + up.g + down.g - 4.0 * v;
  float reaction = u * v * v;
  float nextU = u + DIFFUSION_U * laplacianU - reaction + KILL * (1.0 - u);
  float nextV = v + DIFFUSION_V * laplacianV - reaction + FEED * u;
  nextV = max(nextV, SEED_STRENGTH * uKick * texture2D(uSeed, uv).r);
  gl_FragColor = vec4(clamp(nextU, 0.0, 1.0), clamp(nextV, 0.0, 1.0), 0.0, 1.0);
}
`;

// One-shot fill: the empty feed field (u = 1, v = 0) the kicks seed into.
const initFrag = /* glsl */ `
void main() {
  gl_FragColor = vec4(1.0, 0.0, 0.0, 1.0);
}
`;

/**
 * The GPU simulation: two HalfFloat RGBA targets on a torus (neighbour
 * sampling wraps, matching the CPU step), stepped GRAY_SCOTT_ITERATIONS
 * times per frame through one full-screen pass. If the first pass fails
 * because the texture size is unsupported, the targets are rebuilt at
 * half size once and the degradation is exposed on `degraded`.
 * @param {object} THREE The injected three.js namespace.
 * @param {{ size?: number, iterations?: number, seed?: (size: number) => Uint8Array }} [options]
 *   Simulation side in pixels, passes per frame, and the seed-mask builder
 *   (defaults to no injection).
 * @returns {{ size: () => number, degraded: boolean, texture: () => object|null, step: (kick: number, renderer: object) => void, dispose: () => void }}
 */
// The preallocated simulation record: every field a builder or pass
// touches lives here, so the builders are plain functions and the
// factory stays thin.
function createGrayScottState(THREE, options) {
  const iterations = options.iterations ?? GRAY_SCOTT_ITERATIONS;
  const currentSize = options.size ?? GRAY_SCOTT_SIZE;
  if (!Number.isInteger(currentSize) || currentSize < 2) {
    throw new RangeError('Simulation size must be an integer of at least 2.');
  }
  if (!Number.isInteger(iterations) || iterations < 1) throw new RangeError('Iteration count must be a positive integer.');
  return {
    THREE,
    iterations,
    seed: options.seed,
    currentSize,
    targets: null,
    seedTexture: null,
    material: null,
    initMaterial: null,
    quadGeometry: null,
    fullScreenCamera: null,
    passScene: null,
    passMesh: null,
    readIndex: 0,
    initialized: false,
    degraded: false,
    released: false,
  };
}

// The pass graph: the quad, the fixed camera, the sim material and the
// init material, one mesh whose material swaps.
function buildPassGraph(state) {
  const THREE = state.THREE;
  state.quadGeometry = new THREE.PlaneGeometry(2, 2);
  state.fullScreenCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  state.material = new THREE.ShaderMaterial({
    uniforms: {
      uState: { value: null },
      uSeed: { value: null },
      uKick: { value: 0 },
      uTexel: { value: new THREE.Vector2() },
    },
    vertexShader: simVert,
    fragmentShader: simFrag,
  });
  state.initMaterial = new THREE.ShaderMaterial({ vertexShader: simVert, fragmentShader: initFrag });
  state.passScene = new THREE.Scene();
  state.passMesh = new THREE.Mesh(state.quadGeometry, state.material);
  state.passMesh.frustumCulled = false;
  state.passScene.add(state.passMesh);
}

function createStateTarget(state, size) {
  const THREE = state.THREE;
  return new THREE.WebGLRenderTarget(size, size, {
    type: THREE.HalfFloatType,
    format: THREE.RGBAFormat,
    minFilter: THREE.NearestFilter,
    magFilter: THREE.NearestFilter,
    wrapS: THREE.RepeatWrapping,
    wrapT: THREE.RepeatWrapping,
  });
}

// The seed mask texture for the current size (the kick writes it in).
function buildSeedTexture(state) {
  const THREE = state.THREE;
  const data = state.seed ? state.seed(state.currentSize) : new Uint8Array(state.currentSize * state.currentSize);
  if (state.seedTexture) state.seedTexture.dispose();
  state.seedTexture = new THREE.DataTexture(data, state.currentSize, state.currentSize, THREE.RedFormat, THREE.UnsignedByteType);
  state.seedTexture.wrapS = state.seedTexture.wrapT = THREE.ClampToEdgeWrapping;
  state.seedTexture.minFilter = THREE.NearestFilter;
  state.seedTexture.magFilter = THREE.NearestFilter;
  state.seedTexture.colorSpace = THREE.NoColorSpace;
  state.seedTexture.unpackAlignment = 1;
  state.seedTexture.needsUpdate = true;
  state.material.uniforms.uSeed.value = state.seedTexture;
}

// Rebuild the exact two targets at a new size; the seed follows it.
function buildTargets(state, newSize) {
  if (state.targets) {
    for (const target of state.targets) target.dispose();
  }
  state.targets = [createStateTarget(state, newSize), createStateTarget(state, newSize)];
  state.material.uniforms.uTexel.value.set(1 / newSize, 1 / newSize);
  buildSeedTexture(state);
  state.readIndex = 0;
  state.initialized = false;
  state.currentSize = newSize;
}

// The frame step: paint the empty field once, then the iterations.
function step(state, kick, renderer) {
  if (!state.targets || !state.material) return;
  try {
    if (!state.initialized) {
      // The first frame paints the empty field once, into the read target.
      state.passMesh.material = state.initMaterial;
      renderer.setRenderTarget(state.targets[state.readIndex]);
      renderer.render(state.passScene, state.fullScreenCamera);
      state.passMesh.material = state.material;
      state.initialized = true;
    }
    for (let iteration = 0; iteration < state.iterations; iteration += 1) {
      state.material.uniforms.uState.value = state.targets[state.readIndex].texture;
      state.material.uniforms.uKick.value = kick;
      renderer.setRenderTarget(state.targets[1 - state.readIndex]);
      renderer.render(state.passScene, state.fullScreenCamera);
      state.readIndex = 1 - state.readIndex;
    }
  } catch {
    // Unsupported texture size: halve once, retry the frame, else go inert.
    if (!state.degraded) {
      state.degraded = true;
      buildTargets(state, Math.max(2, Math.floor(state.currentSize / 2)));
      step(state, kick, renderer);
    }
  }
}

function releaseResources(state) {
  if (state.released) return;
  state.released = true;
  if (state.targets) {
    for (const target of state.targets) target.dispose();
  }
  if (state.seedTexture) state.seedTexture.dispose();
  if (state.material) state.material.dispose();
  if (state.initMaterial) state.initMaterial.dispose();
  if (state.quadGeometry) state.quadGeometry.dispose();
  state.targets = null;
  state.seedTexture = null;
  state.material = null;
  state.initMaterial = null;
  state.quadGeometry = null;
  state.fullScreenCamera = null;
  state.passScene = null;
  state.passMesh = null;
}

export function createGrayScottSimulation(THREE, options = {}) {
  const state = createGrayScottState(THREE, options);
  buildPassGraph(state);
  buildTargets(state, state.currentSize);
  return {
    get size() {
      return state.currentSize;
    },
    get degraded() {
      return state.degraded;
    },
    get texture() {
      return state.targets ? state.targets[state.readIndex].texture : null;
    },
    step: (kick, renderer) => step(state, kick, renderer),
    dispose: () => releaseResources(state),
  };
}
