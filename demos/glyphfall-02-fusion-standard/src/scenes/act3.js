// GPU attractor particles and their deterministic scene controls.
import { attractorMorph } from '../core/act3.js';
const PARTICLE_SIDE = 708;
const FALLBACK_SIDE = 512;
const MIN_SIDE = 64;
const TRAIL_FADE = 0.96;
const quadVertex = /* glsl */ `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;
const simulateFragment = /* glsl */ `
uniform sampler2D state;
uniform float morph, stepSize;
varying vec2 vUv;
vec3 lorenz(vec3 p) {
  p = p * 18.0 + vec3(0.0, 0.0, 25.0);
  return vec3(10.0 * (p.y - p.x), p.x * (28.0 - p.z) - p.y,
    p.x * p.y - (8.0 / 3.0) * p.z) / 18.0; }
vec3 aizawa(vec3 p) {
  p *= 2.0;
  return vec3((p.z - 0.7) * p.x - 3.5 * p.y,
    3.5 * p.x + (p.z - 0.7) * p.y,
    0.6 + 0.95 * p.z - p.z * p.z * p.z / 3.0
      - (p.x * p.x + p.y * p.y) * (1.0 + 0.25 * p.z)
      + 0.1 * p.z * p.x * p.x * p.x) / 2.0; }
vec3 thomas(vec3 p) {
  p *= 4.0;
  return vec3(sin(p.y) - 0.1325 * p.x, sin(p.z) - 0.1325 * p.y,
    sin(p.x) - 0.1325 * p.z) / 4.0; }
void main() {
  vec3 p = texture2D(state, vUv).xyz;
  vec3 velocity = mix(lorenz(p) * 0.35, aizawa(p), min(morph, 1.0));
  velocity = mix(velocity, thomas(p) * 2.0, max(morph - 1.0, 0.0));
  p += velocity * stepSize;
  if (length(p) > 3.0) p = vec3(vUv - 0.5, 0.0) * 0.2;
  gl_FragColor = vec4(p, min(length(velocity), 4.0)); }`;
const particleVertex = /* glsl */ `
uniform sampler2D state; uniform float high;
uniform sampler2D glyphSdf;
varying float speed;
void main() {
  vec4 particle = texture2D(state, position.xy);
  particle.z += (texture2D(glyphSdf, position.xy).r - 0.5) * 0.012;
  speed = particle.w; gl_PointSize = 2.0 + high * 2.0;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(particle.xyz, 1.0); }`;
const particleFragment = /* glsl */ `
uniform float intensity;
varying float speed;
void main() {
  float dotShape = max(0.0, 1.0 - length(gl_PointCoord - 0.5) * 2.0);
  gl_FragColor = vec4(dotShape * 0.025 * intensity,
    dotShape * 0.025 * intensity * clamp(speed * 0.7, 0.0, 1.0), 0.0, 1.0); }`;
const fadeFragment = /* glsl */ `
uniform sampler2D image;
uniform float fade;
varying vec2 vUv;
void main() { gl_FragColor = texture2D(image, vUv) * fade; }`;
const outputFragment = /* glsl */ `
uniform sampler2D image;
varying vec2 vUv;
void main() {
  vec2 ink = clamp(texture2D(image, vUv).rg, 0.0, 1.0);
  vec3 paper = vec3(0.9137, 0.8941, 0.8471);
  vec3 darkInk = vec3(0.051, 0.051, 0.059);
  vec3 signal = vec3(1.0, 0.231, 0.122);
  gl_FragColor = vec4(mix(paper, mix(darkInk, signal, ink.y), ink.x), 1.0); }`;
function createTargets(THREE, renderer, track) {
  const gl = renderer.getContext();
  const previous = renderer.getRenderTarget();
  let side = PARTICLE_SIDE;
  while (side >= MIN_SIDE) {
    const targets = [];
    try {
      if (side > renderer.capabilities.maxTextureSize) throw new Error('Texture size unsupported');
      for (let index = 0; index < 2; index += 1) {
        const target = new THREE.WebGLRenderTarget(side, side, {
          type: THREE.HalfFloatType, minFilter: THREE.NearestFilter,
          magFilter: THREE.NearestFilter, depthBuffer: false, stencilBuffer: false,
        });
        targets.push(target);
        renderer.setRenderTarget(target);
        if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
          throw new Error('Particle framebuffer incomplete');
        }
      }
      targets.forEach(track);
      renderer.setRenderTarget(previous);
      return { side, targets };
    } catch (error) {
      targets.forEach((target) => target.dispose());
      if (side === MIN_SIDE) {
        renderer.setRenderTarget(previous);
        throw new Error('Unable to allocate particle targets', { cause: error });
      }
      side = side === PARTICLE_SIDE ? FALLBACK_SIDE : side / 2;
    }
  }
}
function createInitialState(THREE, side, seed, track) {
  const data = new Float32Array(side * side * 4);
  let state = seed >>> 0;
  for (let i = 0; i < data.length; i += 4) {
    for (let axis = 0; axis < 3; axis += 1) {
      state = (state + 0x6d2b79f5) >>> 0;
      let value = state;
      value = Math.imul(value ^ (value >>> 15), value | 1);
      value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
      data[i + axis] = (((value ^ (value >>> 14)) >>> 0) / 4294967296 - 0.5) * 0.35;
    }
  }
  const texture = track(new THREE.DataTexture(data, side, side, THREE.RGBAFormat, THREE.FloatType));
  texture.needsUpdate = true;
  return texture;
}
function createParticles(THREE, side, track) {
  const coordinates = new Float32Array(side * side * 3);
  for (let i = 0; i < side * side; i += 1) {
    coordinates[i * 3] = (i % side + 0.5) / side;
    coordinates[i * 3 + 1] = (Math.floor(i / side) + 0.5) / side;
  }
  const geometry = track(new THREE.BufferGeometry());
  geometry.setAttribute('position', new THREE.BufferAttribute(coordinates, 3));
  const material = track(new THREE.ShaderMaterial({
    uniforms: { state: { value: null }, high: { value: 0 }, intensity: { value: 1 }, glyphSdf: { value: null } },
    vertexShader: particleVertex, fragmentShader: particleFragment,
    transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false,
  }));
  const scene = new THREE.Scene();
  const points = new THREE.Points(geometry, material);
  points.frustumCulled = false;
  scene.add(points);
  return { scene, material };
}
function makePass(THREE, geometry, fragmentShader, uniforms, track) {
  const material = track(new THREE.ShaderMaterial({
    uniforms, vertexShader: quadVertex, fragmentShader, depthTest: false, depthWrite: false,
  }));
  const scene = new THREE.Scene();
  scene.add(new THREE.Mesh(geometry, material));
  return { scene, material };
}
/**
 * Create an uninitialized scene; init receives THREE, renderer, seed and audio features.
 * @returns {object} Scene lifecycle and particle diagnostics.
 */
export function createAct3() {
  let scene;
  return {
    id: 'act3',
    get diagnostics() { return scene?.diagnostics; },
    init(context) {
      if (scene) throw new Error('Act 3 is already initialized');
      const owned = [];
      const track = (resource) => { owned.push(resource); return resource; };
      let disposed = false;
      const release = () => {
        if (disposed) return;
        disposed = true;
        for (let index = owned.length - 1; index >= 0; index -= 1) owned[index].dispose();
      };
      try {
        scene = buildScene(context.THREE, context.renderer, context.seed ?? 1, track, release);
        scene.init(context);
        if (scene.diagnostics.fallback) {
          context.onWarning?.(`Particle allocation reduced the scene to ${scene.diagnostics.particles.toLocaleString()} particles.`);
        }
      } catch (error) {
        release();
        scene = undefined;
        throw error;
      }
    },
    update(frame) { scene.update(frame); },
    render(renderer, target) { scene.render(renderer, target); },
    resize(width, height) { scene.resize(width, height); },
    dispose() { scene?.dispose(); },
  };
}
function buildScene(THREE, renderer, seed, track, release) {
  const { side, targets } = createTargets(THREE, renderer, track);
  const initial = createInitialState(THREE, side, seed, track);
  const quad = track(new THREE.PlaneGeometry(2, 2));
  const screenCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const camera = new THREE.PerspectiveCamera(45, 1, 0.01, 100);
  const particles = createParticles(THREE, side, track);
  const simulation = makePass(THREE, quad, simulateFragment, {
    state: { value: initial }, morph: { value: 0 }, stepSize: { value: 0 },
  }, track);
  const fade = makePass(THREE, quad, fadeFragment, {
    image: { value: null }, fade: { value: TRAIL_FADE },
  }, track);
  const output = makePass(THREE, quad, outputFragment, { image: { value: null } }, track);
  const trails = [0, 1].map(() => track(new THREE.WebGLRenderTarget(1, 1, {
    type: THREE.HalfFloatType, depthBuffer: false, stencilBuffer: false,
  })));
  return sceneLifecycle({ camera, screenCamera, particles, simulation,
    fade, output, targets, trails, initial, side, release });
}
function sceneLifecycle({ camera, screenCamera, particles, simulation, fade, output,
  targets, trails, initial, side, release }) {
  let state = initial;
  let simulationIndex = 0;
  let trailIndex = 0;
  let clearTrails = true;
  let registered = false;
  let audioFeatures;
  return {
    id: 'act3',
    diagnostics: { particles: side * side, fallback: side !== PARTICLE_SIDE },
    init(context) {
      audioFeatures = context.audioFeatures;
      particles.material.uniforms.glyphSdf.value = context.glyphSdfAtlasTexture ?? initial;
      if (!registered && context?.resources) {
        context.resources.track({ dispose: release });
        registered = true;
      }
    },
    update(frame) {
      simulation.material.uniforms.morph.value = attractorMorph(frame.progress);
      simulation.material.uniforms.stepSize.value = Math.min(Math.max(frame.delta, 0), 0.033);
      particles.material.uniforms.high.value = frame.bands.high;
      particles.material.uniforms.intensity.value = 0.8 + 0.2 * frame.transition;
      const angle = frame.time * 0.13 + Math.sin(frame.time * 0.08) * 0.35;
      const radius = 4.5 + frame.bands.mid * 0.8;
      const shake = (audioFeatures?.kick || 0) * 0.06;
      camera.position.set(Math.cos(angle) * radius + shake * Math.sin(frame.time * 37),
        1.4 + Math.sin(angle * 0.7) + shake * Math.cos(frame.time * 29), Math.sin(angle) * radius * 0.75);
      camera.lookAt(0, 0, 0);
    },
    render(activeRenderer, target) {
      const previous = activeRenderer.getRenderTarget();
      const autoClear = activeRenderer.autoClear;
      activeRenderer.autoClear = false;
      if (clearTrails) {
        fade.material.uniforms.image.value = initial;
        fade.material.uniforms.fade.value = 0;
        for (let index = 0; index < trails.length; index += 1) {
          activeRenderer.setRenderTarget(trails[index]);
          activeRenderer.render(fade.scene, screenCamera);
        }
        fade.material.uniforms.fade.value = TRAIL_FADE;
        clearTrails = false;
      }
      simulation.material.uniforms.state.value = state;
      activeRenderer.setRenderTarget(targets[simulationIndex]);
      activeRenderer.render(simulation.scene, screenCamera);
      state = targets[simulationIndex].texture;
      simulationIndex = 1 - simulationIndex;
      fade.material.uniforms.image.value = trails[trailIndex].texture;
      trailIndex = 1 - trailIndex;
      activeRenderer.setRenderTarget(trails[trailIndex]);
      activeRenderer.render(fade.scene, screenCamera);
      particles.material.uniforms.state.value = state;
      activeRenderer.render(particles.scene, camera);
      output.material.uniforms.image.value = trails[trailIndex].texture;
      activeRenderer.setRenderTarget(target);
      activeRenderer.render(output.scene, screenCamera);
      activeRenderer.setRenderTarget(previous);
      activeRenderer.autoClear = autoClear;
    },
    resize(width, height) {
      camera.aspect = width / Math.max(1, height);
      camera.updateProjectionMatrix();
      for (const trail of trails) trail.setSize(Math.max(1, width), Math.max(1, height));
      clearTrails = true;
    },
    dispose() { if (!registered) release(); },
  };
}
