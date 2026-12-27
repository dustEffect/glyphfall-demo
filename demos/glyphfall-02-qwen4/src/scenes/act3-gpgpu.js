// Act 3 GPGPU pipeline: fullscreen-quad rig, pass materials, ping-pong
// position/trail targets and the pressure-driven rebuild. three.js is bound
// by the scene's init() (lazy import keeps this module node-loadable).

import { ACCEPTANCE } from "../config.js";
import {
  buildSeedPositions,
  clampCountToMaxTexture,
  createPressureReducer,
  encodeHalfFloats,
  simTextureSize,
} from "./act3-physics.js";

/**
 * Creates the act 3 GPU-state owner (rig, targets, passes, pressure) so
 * act3-attractors.js keeps only the scene body and its wiring. The scene
 * injects three and the rng via bind(); the scene's createMaterials() fills
 * the material slots (shaders stay single-sourced in ./act3-shaders.js).
 * The owner also carries the private GPU state the module-level helpers
 * below mutate; every function stays within the 40-line cap.
 * @returns {object} the owner: methods, material slots, ready/particleCount
 */
export function createAct3Gpgpu() {
  const gpu = {
    // Material slots plus the rig objects the scene wires (its
    // createMaterials() adds the sim mesh); the spread holds the private
    // GPU state.
    simMaterial: null,
    pointsMaterial: null,
    feedbackMaterial: null,
    compositeMaterial: null,
    simScene: null,
    quadGeometry: null,
    bind: (threeModule, rng) => bindGpu(gpu, threeModule, rng),
    buildRig: () => buildRig(gpu),
    ensureGpu: (renderer, particleCount) => ensureGpu(gpu, renderer, particleCount),
    observePressure: (deltaSeconds) => observePressure(gpu, deltaSeconds),
    renderPasses: (renderer, target, camera) => renderPasses(gpu, renderer, target, camera),
    resize: (width, height) => resizeGpu(gpu, width, height),
    dispose: () => disposeGpu(gpu),
    /** True once the first render has built the GPU state. */
    get ready() {
      return gpu.gpuReady;
    },
    /** Current particle count after any auto-reduction. */
    get particleCount() {
      return gpu.pressure ? gpu.pressure.count : 0;
    },
    ...createGpuState(),
  };
  return gpu;
}

// Private GPU state per owner: the three namespace, the seeded rng, the
// pressure/rebuild flags, the viewport, the rig objects and the targets.
function createGpuState() {
  return {
    three: null, // three module namespace; set by bind()
    seededRng: null, // shared seeded rng from the scene ctx
    gpuReady: false,
    needsGpuRebuild: false,
    firstSimPass: true,
    firstTrailPass: true,
    pressure: null, // created with the renderer-known (clamped) count
    viewportWidth: ACCEPTANCE.targetWidth,
    viewportHeight: ACCEPTANCE.targetHeight,
    quadCamera: null,
    quadMesh: null,
    pointsMesh: null,
    quadScene: null,
    pointsScene: null,
    positionTexture: null,
    blackPixelTexture: null,
    simRead: null,
    simWrite: null,
    trailRead: null,
    trailWrite: null,
  };
}

/** Binds the three namespace and the seeded rng (once, from scene init).
 * @param {object} gpu the GPU owner state
 * @param {object} threeModule three module namespace
 * @param {() => number} rng seeded generator (floats in [0, 1)) */
function bindGpu(gpu, threeModule, rng) {
  gpu.three = threeModule;
  gpu.seededRng = rng;
}

// The quad rig draws every pass; the pass scenes hold what each render
// call sees; the black pixel seeds the first trail frame (no history yet).
function buildRig(gpu) {
  gpu.quadCamera = new gpu.three.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  gpu.quadGeometry = new gpu.three.PlaneGeometry(2, 2);
  gpu.quadMesh = new gpu.three.Mesh(gpu.quadGeometry, null); // material swapped per pass
  gpu.quadScene = new gpu.three.Scene();
  gpu.quadScene.add(gpu.quadMesh);
  gpu.simScene = new gpu.three.Scene();
  gpu.pointsScene = new gpu.three.Scene();
  gpu.blackPixelTexture = new gpu.three.DataTexture(
    new Uint8Array([0, 0, 0, 255]),
    1,
    1,
    gpu.three.RGBAFormat,
    gpu.three.UnsignedByteType,
  );
  gpu.blackPixelTexture.needsUpdate = true;
}

// Simulation state: the seeded position texture (float, or the half-float
// fallback when EXT_color_buffer_float is missing) and the two ping-pong
// targets the integration passes alternate between.
function buildSimState(gpu, renderer, count) {
  const size = simTextureSize(count);
  const seeds = buildSeedPositions(size.width * size.height, gpu.seededRng);
  const floatOk = renderer.extensions.has("EXT_color_buffer_float");
  const textureType = floatOk ? gpu.three.FloatType : gpu.three.HalfFloatType;
  gpu.positionTexture = new gpu.three.DataTexture(
    floatOk ? seeds : encodeHalfFloats(seeds),
    size.width,
    size.height,
    gpu.three.RGBAFormat,
    textureType,
  );
  gpu.positionTexture.magFilter = gpu.three.NearestFilter;
  gpu.positionTexture.minFilter = gpu.three.NearestFilter;
  gpu.positionTexture.generateMipmaps = false;
  gpu.positionTexture.needsUpdate = true;
  const options = {
    type: textureType,
    minFilter: gpu.three.NearestFilter,
    magFilter: gpu.three.NearestFilter,
    depthBuffer: false,
    stencilBuffer: false,
  };
  gpu.simRead = new gpu.three.WebGLRenderTarget(size.width, size.height, options);
  gpu.simWrite = new gpu.three.WebGLRenderTarget(size.width, size.height, options);
  gpu.firstSimPass = true;
  return size;
}

// Trail targets (screen-sized HDR accumulation) and the points geometry:
// its position attribute carries the simulation-texture reference (u, v).
function buildTrailAndPoints(gpu, size) {
  const options = {
    type: gpu.three.HalfFloatType, // HDR accumulation for the trails
    minFilter: gpu.three.LinearFilter,
    magFilter: gpu.three.LinearFilter,
    depthBuffer: false,
    stencilBuffer: false,
  };
  gpu.trailRead = new gpu.three.WebGLRenderTarget(gpu.viewportWidth, gpu.viewportHeight, options);
  gpu.trailWrite = new gpu.three.WebGLRenderTarget(gpu.viewportWidth, gpu.viewportHeight, options);
  const texelCount = size.width * size.height;
  const references = new Float32Array(texelCount * 3);
  for (let i = 0; i < texelCount; i += 1) {
    references[i * 3] = ((i % size.width) + 0.5) / size.width;
    references[i * 3 + 1] = (Math.floor(i / size.width) + 0.5) / size.height;
  }
  const geometry = new gpu.three.BufferGeometry();
  geometry.setAttribute("position", new gpu.three.BufferAttribute(references, 3));
  if (gpu.pointsMesh) {
    gpu.pointsMesh.geometry.dispose();
    gpu.pointsMesh.geometry = geometry;
  } else {
    gpu.pointsMesh = new gpu.three.Points(geometry, gpu.pointsMaterial);
    gpu.pointsMesh.frustumCulled = false; // positions come from the sim texture
    gpu.pointsScene.add(gpu.pointsMesh);
  }
}

// GPU resources need the renderer (capabilities, extensions), so they are
// built on the first render, or rebuilt after an auto-reduction.
function buildGpuState(gpu, renderer, count) {
  const size = buildSimState(gpu, renderer, count);
  buildTrailAndPoints(gpu, size);
}

function disposeGpuBuffers(gpu) {
  for (const resource of [gpu.positionTexture, gpu.simRead, gpu.simWrite]) {
    if (resource) {
      resource.dispose();
    }
  }
  gpu.positionTexture = null;
  gpu.simRead = null;
  gpu.simWrite = null;
}

/** GPU state is built on the first render (the renderer carries the
 * capabilities and extensions) and rebuilt after an auto-reduction.
 * @param {object} gpu the GPU owner state
 * @param {object} renderer three renderer (capabilities, extensions)
 * @param {number} particleCount the act's particle budget (acceptance floor) */
function ensureGpu(gpu, renderer, particleCount) {
  if (!gpu.gpuReady) {
    const bootCount = clampCountToMaxTexture(
      particleCount,
      renderer.capabilities.maxTextureSize,
    );
    gpu.pressure = createPressureReducer(bootCount);
    buildGpuState(gpu, renderer, bootCount);
    gpu.gpuReady = true;
    return;
  }
  if (gpu.needsGpuRebuild) {
    gpu.needsGpuRebuild = false;
    disposeGpuBuffers(gpu);
    buildGpuState(gpu, renderer, gpu.pressure.count);
  }
}

/** Auto-reduce rule 2 (runtime): feeds one frame duration; sustained slow
 * frames halve the count down to the floor and mark the GPU state for
 * rebuild. @param {object} gpu the GPU owner state
 * @param {number} deltaSeconds seconds since the previous frame
 * @returns {boolean} true when this frame triggered a reduction */
function observePressure(gpu, deltaSeconds) {
  if (deltaSeconds <= 0 || !gpu.pressure) {
    return false;
  }
  if (gpu.pressure.observe(deltaSeconds * 1000, deltaSeconds)) {
    gpu.needsGpuRebuild = true;
    return true;
  }
  return false;
}

/** Runs the three GPU passes: position integration, trail feedback with the
 * points on top, then the composite into the composer's HDR target.
 * @param {object} gpu the GPU owner state
 * @param {object} renderer three renderer
 * @param {object} target the composer's HDR render target
 * @param {object} camera the scene's perspective camera (draws the points) */
function renderPasses(gpu, renderer, target, camera) {
  // 1. Integrate the blended attractor field into the next position texture.
  gpu.simMaterial.uniforms.uPositions.value = gpu.firstSimPass ? gpu.positionTexture : gpu.simRead.texture;
  renderer.setRenderTarget(gpu.simWrite);
  renderer.render(gpu.simScene, gpu.quadCamera);
  gpu.firstSimPass = false;
  const simSwap = gpu.simRead;
  gpu.simRead = gpu.simWrite;
  gpu.simWrite = simSwap;

  // 2. Fade the previous trail into the other target, then add the points
  //    on top: the ping-pong feedback (no history buffers, spec).
  gpu.feedbackMaterial.uniforms.uTrail.value = gpu.firstTrailPass ? gpu.blackPixelTexture : gpu.trailRead.texture;
  gpu.firstTrailPass = false;
  renderer.setRenderTarget(gpu.trailWrite);
  gpu.quadMesh.material = gpu.feedbackMaterial;
  renderer.render(gpu.quadScene, gpu.quadCamera);
  // Points read the integrated positions: after the swap simRead is newest.
  gpu.pointsMaterial.uniforms.uPositions.value = gpu.simRead.texture;
  renderer.render(gpu.pointsScene, camera);
  const trailSwap = gpu.trailRead;
  gpu.trailRead = gpu.trailWrite;
  gpu.trailWrite = trailSwap;

  // 3. Composite the accumulated trail into the composer's HDR target.
  gpu.compositeMaterial.uniforms.uTrail.value = gpu.trailRead.texture;
  gpu.quadMesh.material = gpu.compositeMaterial;
  renderer.setRenderTarget(target);
  renderer.render(gpu.quadScene, gpu.quadCamera);
}

/** Resizes the trail targets after a viewport change.
 * @param {object} gpu the GPU owner state
 * @param {number} width viewport width in px
 * @param {number} height viewport height in px */
function resizeGpu(gpu, width, height) {
  gpu.viewportWidth = width;
  gpu.viewportHeight = height;
  gpu.trailRead.setSize(width, height);
  gpu.trailWrite.setSize(width, height);
}

/** Disposes every GPU resource the owner created. */
function disposeGpu(gpu) {
  const resources = [
    gpu.positionTexture,
    gpu.blackPixelTexture,
    gpu.simRead,
    gpu.simWrite,
    gpu.trailRead,
    gpu.trailWrite,
    gpu.quadGeometry,
    gpu.pointsMesh ? gpu.pointsMesh.geometry : null,
    gpu.simMaterial,
    gpu.pointsMaterial,
    gpu.feedbackMaterial,
    gpu.compositeMaterial,
  ];
  for (const resource of resources) {
    if (resource) {
      resource.dispose(); // three dispose() is idempotent
    }
  }
}