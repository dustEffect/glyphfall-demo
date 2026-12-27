/**
 * Act Four evolves a seeded Gray-Scott field into a glyph-revealed terrain.
 */

import { act4CameraAt, act4Progress, createGrayScottSeedData } from '../core/act4.js';
import { BAR_SECONDS, TIMELINE } from '../core/timeline.js';

const ACT4_START_SECONDS = (TIMELINE[3].startBar - 1) * BAR_SECONDS;
const SIMULATION_SIDE = 512;
const MIN_SIMULATION_SIDE = 64;
const SIMULATION_ITERATIONS = 12;
const EMPTY_FEATURES = Object.freeze({ low: 0, mid: 0, high: 0, kick: 0 });

const FULLSCREEN_VERTEX = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;

const GRAY_SCOTT_FRAGMENT = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform sampler2D uState;
uniform sampler2D uSeedMask;
uniform vec2 uTexel;
uniform float uLow;
uniform float uMid;
uniform float uHigh;
uniform float uKick;
void main() {
  vec2 center = texture2D(uState, vUv).rg;
  vec2 north = texture2D(uState, vUv + vec2(0.0, uTexel.y)).rg;
  vec2 south = texture2D(uState, vUv - vec2(0.0, uTexel.y)).rg;
  vec2 east = texture2D(uState, vUv + vec2(uTexel.x, 0.0)).rg;
  vec2 west = texture2D(uState, vUv - vec2(uTexel.x, 0.0)).rg;
  vec2 ne = texture2D(uState, vUv + uTexel).rg;
  vec2 nw = texture2D(uState, vUv + vec2(-uTexel.x, uTexel.y)).rg;
  vec2 se = texture2D(uState, vUv + vec2(uTexel.x, -uTexel.y)).rg;
  vec2 sw = texture2D(uState, vUv - uTexel).rg;
  vec2 laplacian = -center + 0.2 * (north + south + east + west)
    + 0.05 * (ne + nw + se + sw);
  float reaction = center.r * center.g * center.g;
  float feed = 0.035 + uLow * 0.003;
  float kill = 0.062 + uHigh * 0.002;
  float glyphSeed = smoothstep(0.48, 0.58, texture2D(uSeedMask, vUv).r);
  float kickSeed = glyphSeed * (0.008 + uKick * 0.045 + uMid * 0.004);
  float a = center.r + 0.16 * laplacian.r - reaction + feed * (1.0 - center.r);
  float b = center.g + 0.08 * laplacian.g + reaction - (kill + feed) * center.g + kickSeed;
  gl_FragColor = vec4(clamp(a, 0.0, 1.0), clamp(b, 0.0, 1.0), 0.0, 1.0);
}`;

const TERRAIN_VERTEX = /* glsl */ `
uniform sampler2D uState;
uniform vec2 uTexel;
uniform float uMid;
varying vec2 vUv;
varying vec3 vNormalView;
varying float vChemistry;
void main() {
  vUv = uv;
  vec2 state = texture2D(uState, uv).rg;
  float tl = texture2D(uState, uv + vec2(-uTexel.x, uTexel.y)).g;
  float t = texture2D(uState, uv + vec2(0.0, uTexel.y)).g;
  float tr = texture2D(uState, uv + uTexel).g;
  float l = texture2D(uState, uv - vec2(uTexel.x, 0.0)).g;
  float r = texture2D(uState, uv + vec2(uTexel.x, 0.0)).g;
  float bl = texture2D(uState, uv - uTexel).g;
  float b = texture2D(uState, uv - vec2(0.0, uTexel.y)).g;
  float br = texture2D(uState, uv + vec2(uTexel.x, -uTexel.y)).g;
  float sobelX = tl + 2.0 * l + bl - tr - 2.0 * r - br;
  float sobelY = bl + 2.0 * b + br - tl - 2.0 * t - tr;
  vec3 localNormal = normalize(vec3(sobelX * 0.06, sobelY * 0.06, 1.0));
  vec4 viewPosition = modelViewMatrix * vec4(position.xy, (state.g - 0.12) * (90.0 + uMid * 22.0), 1.0);
  vNormalView = normalize(normalMatrix * localNormal);
  vChemistry = state.g;
  gl_Position = projectionMatrix * viewPosition;
}`;

const TERRAIN_FRAGMENT = /* glsl */ `
precision highp float;
uniform float uLow;
uniform float uHigh;
varying vec2 vUv;
varying vec3 vNormalView;
varying float vChemistry;
void main() {
  vec3 paper = vec3(0.9137, 0.8941, 0.8471);
  vec3 ink = vec3(0.051, 0.051, 0.059);
  vec3 signal = vec3(1.0, 0.231, 0.122);
  float diffuse = 0.28 + max(dot(normalize(vNormalView), normalize(vec3(-0.4, 0.6, 0.8))), 0.0) * 0.72;
  vec3 color = mix(paper, ink, smoothstep(0.08, 0.42, vChemistry));
  color = mix(color, signal, smoothstep(0.46, 0.82, vChemistry) * (0.18 + uHigh * 0.5));
  color *= diffuse * (0.92 + uLow * 0.08);
  gl_FragColor = vec4(color, 1.0);
}`;

function createFallbackMaskData(side) {
  const data = new Uint8Array(side * side * 4);
  const center = (side - 1) / 2;
  const radius = Math.max(1, side * 0.13);
  for (let y = 0; y < side; y += 1) {
    for (let x = 0; x < side; x += 1) {
      const distance = Math.hypot(x - center, y - center);
      const value = distance < radius ? 255 : 0;
      const offset = (y * side + x) * 4;
      data[offset] = value;
      data[offset + 1] = value;
      data[offset + 2] = value;
      data[offset + 3] = 255;
    }
  }
  return data;
}

function createRenderTargets(THREE, renderer, track) {
  const gl = renderer.getContext();
  const previous = renderer.getRenderTarget();
  const maxSide = renderer.capabilities?.maxTextureSize ?? SIMULATION_SIDE;
  let side = SIMULATION_SIDE;
  let fallbackReason = '';
  while (side >= MIN_SIMULATION_SIDE) {
    if (side > maxSide) {
      fallbackReason = 'texture-size-limit';
      side = Math.floor(side / 2);
      continue;
    }
    const targets = [];
    try {
      for (let index = 0; index < 2; index += 1) {
        const target = new THREE.WebGLRenderTarget(side, side, {
          type: THREE.HalfFloatType,
          format: THREE.RGBAFormat,
          minFilter: THREE.LinearFilter,
          magFilter: THREE.LinearFilter,
          wrapS: THREE.ClampToEdgeWrapping,
          wrapT: THREE.ClampToEdgeWrapping,
          depthBuffer: false,
          stencilBuffer: false,
        });
        targets.push(target);
        renderer.setRenderTarget(target);
        if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
          throw new Error('incomplete-framebuffer');
        }
      }
      targets.forEach(track);
      renderer.setRenderTarget(previous);
      return { side, targets, fallbackReason };
    } catch (error) {
      targets.forEach((target) => target.dispose());
      renderer.setRenderTarget(previous);
      if (side === MIN_SIMULATION_SIDE) throw new Error('Unable to allocate Gray-Scott targets.', { cause: error });
      fallbackReason = error.message === 'incomplete-framebuffer'
        ? 'incomplete-framebuffer' : 'target-allocation-failed';
      side = Math.max(MIN_SIMULATION_SIDE, Math.floor(side / 2));
    }
  }
  throw new Error('Unable to allocate Gray-Scott targets.');
}

function trackResource(context, owned, resource) {
  if (context.resources?.track) return context.resources.track(resource);
  owned.push(resource);
  return resource;
}

function makeTexture(THREE, data, side, type, context, owned) {
  const texture = trackResource(context, owned,
    new THREE.DataTexture(data, side, side, THREE.RGBAFormat, type));
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.needsUpdate = true;
  return texture;
}

function makeFullscreenPass(THREE, geometry, fragmentShader, uniforms, context, owned) {
  const material = trackResource(context, owned, new THREE.ShaderMaterial({
    uniforms,
    vertexShader: FULLSCREEN_VERTEX,
    fragmentShader,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
  }));
  const scene = new THREE.Scene();
  scene.add(new THREE.Mesh(geometry, material));
  return { material, scene };
}

function buildAct4(context, state) {
  const { THREE, renderer } = context;
  const track = (resource) => trackResource(context, state.owned, resource);
  const { side, targets, fallbackReason } = createRenderTargets(THREE, renderer, track);
  const initial = makeTexture(THREE, createGrayScottSeedData(side, context.seed ?? 0x47f411),
    side, THREE.FloatType, context, state.owned);
  // Keep visual seeding deterministic until the app injects its shared glyph atlas.
  const glyphTexture = context.glyphSdfTexture
    ?? makeTexture(THREE, createFallbackMaskData(side), side, THREE.UnsignedByteType, context, state.owned);
  const quad = track(new THREE.PlaneGeometry(2, 2));
  const terrainGeometry = track(new THREE.PlaneGeometry(1024, 1024, 192, 192));
  const simulation = makeFullscreenPass(THREE, quad, GRAY_SCOTT_FRAGMENT, {
    uState: { value: initial },
    uSeedMask: { value: glyphTexture },
    uTexel: { value: { x: 1 / side, y: 1 / side } },
    uLow: { value: 0 }, uMid: { value: 0 }, uHigh: { value: 0 }, uKick: { value: 0 },
  }, context, state.owned);
  const terrainMaterial = track(new THREE.ShaderMaterial({
    uniforms: {
      uState: { value: initial },
      uTexel: { value: { x: 1 / side, y: 1 / side } },
      uLow: { value: 0 }, uMid: { value: 0 }, uHigh: { value: 0 },
    },
    vertexShader: TERRAIN_VERTEX,
    fragmentShader: TERRAIN_FRAGMENT,
    depthWrite: true,
    toneMapped: false,
  }));
  const simulationScene = simulation.scene;
  const terrainScene = new THREE.Scene();
  terrainScene.add(new THREE.Mesh(terrainGeometry, terrainMaterial));
  const camera = new THREE.PerspectiveCamera(56, 1, 1, 3000);
  const screenCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  state.side = side;
  state.targets = targets;
  state.texture = initial;
  state.nextTarget = 0;
  state.simulation = simulation;
  state.terrainMaterial = terrainMaterial;
  state.simulationScene = simulationScene;
  state.terrainScene = terrainScene;
  state.camera = camera;
  state.screenCamera = screenCamera;
  state.seedTexture = glyphTexture;
  state.diagnostics = {
    simulation: 'gpu',
    resolution: side,
    iterationsPerFrame: SIMULATION_ITERATIONS,
    fallback: side !== SIMULATION_SIDE,
    fallbackReason,
    seedSource: context.glyphSdfTexture ? 'glyph-sdf' : 'deterministic-radial-fallback',
  };
}

function updateAct4(state, frame) {
  if (!state.simulation) return;
  const time = frame.t ?? frame.time ?? ACT4_START_SECONDS;
  const bands = frame.bands ?? frame.audioFeatures ?? state.context.audioFeatures ?? EMPTY_FEATURES;
  const kick = frame.kick ?? bands.kick ?? 0;
  const progress = act4Progress(time);
  act4CameraAt(time, state.cameraPose);
  const pose = state.cameraPose;
  state.camera.position.set(pose.x, pose.y, pose.z);
  state.camera.lookAt(pose.targetX, pose.targetY, pose.targetZ);
  const uniforms = state.simulation.material.uniforms;
  uniforms.uLow.value = bands.low ?? 0;
  uniforms.uMid.value = bands.mid ?? 0;
  uniforms.uHigh.value = bands.high ?? 0;
  uniforms.uKick.value = kick;
  const terrain = state.terrainMaterial.uniforms;
  terrain.uLow.value = bands.low ?? 0;
  terrain.uMid.value = bands.mid ?? 0;
  terrain.uHigh.value = bands.high ?? 0;
  state.progress = progress;
}

function renderAct4(state, renderer, target) {
  if (!state.simulation) return;
  const previous = renderer.getRenderTarget();
  const autoClear = renderer.autoClear;
  renderer.autoClear = false;
  for (let iteration = 0; iteration < SIMULATION_ITERATIONS; iteration += 1) {
    const output = state.targets[state.nextTarget];
    renderer.setRenderTarget(output);
    state.simulation.material.uniforms.uState.value = state.texture;
    renderer.render(state.simulationScene, state.screenCamera);
    state.texture = output.texture;
    state.nextTarget = 1 - state.nextTarget;
  }
  state.terrainMaterial.uniforms.uState.value = state.texture;
  renderer.setRenderTarget(target ?? null);
  renderer.clear?.(true, true, true);
  renderer.render(state.terrainScene, state.camera);
  renderer.setRenderTarget(previous);
  renderer.autoClear = autoClear;
}

function resizeAct4(state, width, height) {
  if (state.camera) {
    state.camera.aspect = Math.max(1, width) / Math.max(1, height);
    state.camera.updateProjectionMatrix();
  }
}

function disposeAct4(state) {
  if (!state.context?.resources?.track) {
    for (let index = state.owned.length - 1; index >= 0; index -= 1) state.owned[index].dispose();
  }
  state.owned.length = 0;
  state.context = undefined;
  state.targets = undefined;
  state.texture = undefined;
  state.simulation = undefined;
  state.terrainMaterial = undefined;
  state.simulationScene = undefined;
  state.terrainScene = undefined;
  state.camera = undefined;
  state.screenCamera = undefined;
  state.seedTexture = undefined;
}

/**
 * Create the Act Four scene; simulation resources are owned by the injected registry.
 * @returns {import('../core/contracts.js').Scene & { diagnostics: object }} Scene and live simulation diagnostics.
 */
export function createAct4() {
  const state = {
    owned: [],
    cameraPose: { x: 0, y: 0, z: 0, targetX: 0, targetY: 0, targetZ: 0 },
    diagnostics: {
      simulation: 'uninitialized',
      resolution: 0,
      iterationsPerFrame: SIMULATION_ITERATIONS,
      fallback: false,
      fallbackReason: '',
      seedSource: 'pending',
    },
  };
  return {
    id: 'act4',
    get diagnostics() { return state.diagnostics; },
    init(context) {
      if (state.context) throw new Error('Act Four is already initialized.');
      state.context = context;
      try {
        buildAct4(context, state);
      } catch (error) {
        if (!context.resources?.track) {
          for (let index = state.owned.length - 1; index >= 0; index -= 1) state.owned[index].dispose();
        }
        state.owned.length = 0;
        state.context = undefined;
        throw error;
      }
    },
    update(frame) { updateAct4(state, frame); },
    render(renderer, target) { renderAct4(state, renderer, target); },
    resize(width, height) { resizeAct4(state, width, height); },
    dispose() { disposeAct4(state); },
  };
}
