// GPU particle system: 1024x1024 position + velocity textures via
// GPUComputationRenderer, pillar-surface and text targets built
// once. Falls back to 512x512 if the texture size fails.

import * as THREE from 'three';
import { GPUComputationRenderer } from 'three/addons/misc/GPUComputationRenderer.js';
import { mulberry32 } from '../core/prng.js';
import { triangleArea } from '../core/sampling.js';
import { particlePositionFrag, particleVelocityFrag } from './shaders/particleSim.js';
import { particleVertex, particleFragment } from './shaders/particleRender.js';
import { PARTICLE_SIZE, PARTICLE_FALLBACK_SIZE, SEED, TEXT_TARGET } from '../config.js';

function extractTriangles(geometry) {
  const source = geometry.index ? geometry.toNonIndexed() : geometry;
  const position = source.attributes.position;
  const triangles = [];
  for (let i = 0; i < position.count; i += 3) {
    triangles.push([
      [position.getX(i), position.getY(i), position.getZ(i)],
      [position.getX(i + 1), position.getY(i + 1), position.getZ(i + 1)],
      [position.getX(i + 2), position.getY(i + 2), position.getZ(i + 2)],
    ]);
  }
  if (source !== geometry) source.dispose();
  return triangles;
}

export function buildPillarSamples(pillarGeometry, pillarMatrices, count, rng) {
  const triangles = extractTriangles(pillarGeometry);
  const areas = triangles.map((triangle) => triangleArea(...triangle));
  const cumulative = [];
  let total = 0;
  for (const area of areas) { total += area; cumulative.push(total); }
  const data = new Float32Array(count * 4);
  const vector = new THREE.Vector3();
  for (let i = 0; i < count; i += 1) {
    let low = 0;
    let high = cumulative.length - 1;
    const pick = rng() * total;
    while (low < high) {
      const mid = Math.floor((low + high) / 2);
      if (cumulative[mid] < pick) low = mid + 1; else high = mid;
    }
    const [a, b, c] = triangles[low];
    const r1 = Math.sqrt(rng());
    const r2 = rng();
    const w1 = 1 - r1;
    const w2 = r1 * (1 - r2);
    const w3 = r1 * r2;
    vector.set(w1 * a[0] + w2 * b[0] + w3 * c[0], w1 * a[1] + w2 * b[1] + w3 * c[1], w1 * a[2] + w2 * b[2] + w3 * c[2]);
    vector.applyMatrix4(pillarMatrices[Math.floor(rng() * pillarMatrices.length)]);
    data[i * 4] = vector.x;
    data[i * 4 + 1] = vector.y;
    data[i * 4 + 2] = vector.z;
    data[i * 4 + 3] = 0;
  }
  return data;
}

export function buildTextTarget(count, rng) {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 256;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  context.fillStyle = '#000';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = '#fff';
  context.font = 'bold 170px monospace';
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.fillText(TEXT_TARGET.word, canvas.width / 2, canvas.height / 2);
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
  const lit = [];
  for (let y = 0; y < canvas.height; y += 2) {
    for (let x = 0; x < canvas.width; x += 2) {
      if (pixels[(y * canvas.width + x) * 4] > 128) lit.push([x, y]);
    }
  }
  const canvasWidth = canvas.width;
  canvas.width = 0;
  canvas.height = 0;
  const data = new Float32Array(count * 4);
  for (let i = 0; i < count; i += 1) {
    const [px, py] = lit[Math.floor(rng() * lit.length)];
    const x = ((px / canvasWidth) * 2 - 1) * TEXT_TARGET.width / 2;
    const y = (1 - (py / 256) * 2) * TEXT_TARGET.height / 2 + 5;
    data[i * 4] = x + (rng() - 0.5) * 0.1;
    data[i * 4 + 1] = y + (rng() - 0.5) * 0.1;
    data[i * 4 + 2] = (rng() - 0.5) * 0.6;
    data[i * 4 + 3] = Math.min(1, Math.hypot(x / 9, (y - 5) / 3));
  }
  return data;
}

function floatTargetTexture(data, size) {
  const texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.FloatType);
  texture.minFilter = THREE.NearestFilter;
  texture.magFilter = THREE.NearestFilter;
  texture.needsUpdate = true;
  return texture;
}

export class ParticleSystem {
  constructor(renderer, registry, uniforms, pillarGeometry, pillarMatrices) {
    this.renderer = renderer;
    this.registry = registry;
    this.uniforms = uniforms;
    this.pillarGeometry = pillarGeometry;
    this.pillarMatrices = pillarMatrices;
    this.size = PARTICLE_SIZE;
    this.mode = 0;
    this.modeTime = 0;
    this.attractor = new THREE.Vector3(0, 4, 0);
  }

  init() {
    let lastError = null;
    for (const size of [PARTICLE_SIZE, PARTICLE_FALLBACK_SIZE]) {
      try {
        this.build(size);
        this.size = size;
        return size;
      } catch (error) {
        lastError = error;
        console.error(`particle init failed at size ${size}:`, error);
        this.size = size;
      }
    }
    throw new Error(`particle texture size failed at both sizes: ${lastError && lastError.message}`);
  }

  build(size) {
    const count = size * size;
    const rng = mulberry32(SEED + 21);
    const initialPositions = buildPillarSamples(this.pillarGeometry, this.pillarMatrices, count, rng);
    const pillarTarget = floatTargetTexture(initialPositions.slice(), size);
    const textTarget = floatTargetTexture(buildTextTarget(count, rng), size);
    this.pillarTarget = this.registry.register(pillarTarget, 'textures');
    this.textTarget = this.registry.register(textTarget, 'textures');
    const gpu = new GPUComputationRenderer(size, size, this.renderer);
    const positionTexture = gpu.createTexture();
    positionTexture.image.data.set(initialPositions);
    positionTexture.needsUpdate = true;
    const velocityTexture = gpu.createTexture();
    const positionVariable = gpu.addVariable('texPosition', particlePositionFrag, positionTexture);
    const velocityVariable = gpu.addVariable('texVelocity', particleVelocityFrag, velocityTexture);
    gpu.setVariableDependencies(positionVariable, [velocityVariable]);
    gpu.setVariableDependencies(velocityVariable, [positionVariable]);
    const shared = {
      uTime: this.uniforms.uTime, uKick: this.uniforms.uKick, uBandLow: this.uniforms.uBandLow,
      uPillarTarget: { value: pillarTarget }, uTextTarget: { value: textTarget },
      uResolution: { value: new THREE.Vector2(size, size) },
      uDeltaTime: { value: 0.016 }, uModeTime: { value: 0 }, uMode: { value: 0 },
      uAttractor: { value: this.attractor },
    };
    Object.assign(positionVariable.material.uniforms, shared);
    Object.assign(velocityVariable.material.uniforms, shared);
    const initError = gpu.init();
    if (initError) throw new Error(initError);
    this.gpu = gpu;
    this.positionVariable = positionVariable;
    this.shared = shared;
    this.createPoints(size);
  }

  createPoints(size) {
    const count = size * size;
    const indexData = new Float32Array(count * 2);
    for (let i = 0; i < count; i += 1) {
      indexData[i * 2] = i % size;
      indexData[i * 2 + 1] = Math.floor(i / size);
    }
    const geometry = new THREE.BufferGeometry();
    // Dummy position attribute: three derives the draw count from it.
    // The real positions come from the GPU texture in the vertex shader.
    geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
    geometry.setAttribute('aParticleIndex', new THREE.BufferAttribute(indexData, 2));
    this.material = new THREE.ShaderMaterial({
      vertexShader: particleVertex,
      fragmentShader: particleFragment,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      uniforms: {
        tPosition: { value: this.gpu.getCurrentRenderTarget(this.positionVariable).texture },
        uParticleSize: { value: size },
        uTime: this.uniforms.uTime, uKick: this.uniforms.uKick,
        uBandHigh: this.uniforms.uBandHigh, uBandLow: this.uniforms.uBandLow,
        uDissolve: this.uniforms.uDissolve,
      },
    });
    this.geometry = geometry;
    this.points = this.makePoints();
    this.registry.register(geometry, 'geometries');
    this.registry.register(this.material, 'materials');
  }

  // Each scene gets its own Points object sharing the same geometry
  // and material, so transitions render the dust in both scenes.
  makePoints() {
    const points = new THREE.Points(this.geometry, this.material);
    points.frustumCulled = false;
    return points;
  }

  update(frame) {
    if (frame.mode !== this.mode) {
      this.mode = frame.mode;
      this.modeTime = 0;
    }
    this.modeTime = frame.modeTime !== undefined ? frame.modeTime : this.modeTime + frame.delta;
    this.shared.uDeltaTime.value = Math.min(frame.delta, 0.05);
    this.shared.uMode.value = frame.mode;
    this.shared.uModeTime.value = this.modeTime;
    if (frame.attractor) this.attractor.copy(frame.attractor);
    this.gpu.compute();
    this.material.uniforms.tPosition.value = this.gpu.getCurrentRenderTarget(this.positionVariable).texture;
  }

  get count() {
    return this.size * this.size;
  }

  dispose() {
    if (this.points) this.points.visible = false;
  }
}
