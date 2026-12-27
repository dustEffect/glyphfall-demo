// Fish school: 4096 instanced fish with GPU boids and a vertex-shader swim
// wave; degrades to its static spawn when the compute cannot be allocated.

import * as THREE from 'three';
import { buildComputeCandidate } from '../../gfx/gpuCompute.js';
import { attractorAt } from '../../core/timeline.js';
import { waterTintAtDepth } from '../../core/water.js';
import {
  BOIDS_VELOCITY_FRAGMENT, BOIDS_POSITION_FRAGMENT, FISH_VERTEX, FISH_FRAGMENT,
} from './fishShaders.js';

/** {name: value} map -> THREE uniform objects (init-time only, not per frame). */
function toUniforms(pairs) {
  const uniforms = {};
  for (const name in pairs) uniforms[name] = { value: pairs[name] };
  return uniforms;
}

/** Fills the spawn cloud (uniform-ish ball around the attractor center). */
function fillSpawn(posData, velData, rng, fishConfig, center) {
  const boids = fishConfig.boids;
  for (let i = 0; i < fishConfig.count; i += 1) {
    const theta = rng() * Math.PI * 2;
    const phi = Math.acos(rng() * 2 - 1);
    const radius = fishConfig.spawnRadius * Math.cbrt(rng());
    posData[i * 4] = center[0] + radius * Math.sin(phi) * Math.cos(theta);
    posData[i * 4 + 1] = Math.min(Math.max(center[1] + radius * Math.cos(phi),
      boids.minY + 1), boids.maxY - 1);
    posData[i * 4 + 2] = center[2] + radius * Math.sin(phi) * Math.sin(theta);
    posData[i * 4 + 3] = 1;
    velData[i * 4] = (rng() - 0.5) * 2 * boids.minSpeed;
    velData[i * 4 + 1] = (rng() - 0.5) * 0.4;
    velData[i * 4 + 2] = (rng() - 0.5) * 2 * boids.minSpeed;
    velData[i * 4 + 3] = 1;
  }
}

/**
 * Creates the fish school.
 * @param {object} deps {registry: object, config: object, rng: () => number,
 *   assets: {fish: loft data}, cameraPath: act-2 cameraPath (attractor),
 *   focus: {x, y, z} published landmark (the attractor, for the director)}.
 * @returns {{mesh: THREE.Mesh, update: (frame: object) => void,
 *   render: (renderer: object) => void, dispose: () => void}} School API.
 */
export function createFishSchool({ registry, config, rng, assets, cameraPath, focus }) {
  const fishConfig = config.fish;
  const reefConfig = config.reef;
  const grid = fishConfig.grid;
  const count = fishConfig.count;
  const boids = fishConfig.boids;

  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setIndex(new THREE.BufferAttribute(assets.fish.indices, 1));
  geometry.setAttribute('position', new THREE.BufferAttribute(assets.fish.positions, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(assets.fish.normals, 3));
  geometry.setAttribute('axial', new THREE.BufferAttribute(assets.fish.axial, 1));
  const refs = new Float32Array(count * 2);
  for (let i = 0; i < count; i += 1) {
    refs[i * 2] = ((i % grid) + 0.5) / grid;
    refs[i * 2 + 1] = (Math.floor(i / grid) + 0.5) / grid;
  }
  geometry.setAttribute('aRef', new THREE.InstancedBufferAttribute(refs, 2));
  geometry.instanceCount = count;
  registry.register(geometry);

  const fogTint = waterTintAtDepth(-reefConfig.floorY, { r: 0, g: 0, b: 0 });
  const material = registry.register(new THREE.ShaderMaterial({
    uniforms: toUniforms({
      uPositions: null, uVelocities: null, uTime: 0,
      uFishScale: fishConfig.scale,
      uSwimFrequency: fishConfig.swim.frequency, uSwimSpeed: fishConfig.swim.speed,
      uSwimAmplitude: fishConfig.swim.amplitude, uCruiseSpeed: fishConfig.swim.cruiseSpeed,
      uColorFrom: new THREE.Color(config.palette[fishConfig.colorFromKey]),
      uColorTo: new THREE.Color(config.palette[fishConfig.colorToKey]),
      uColorVariation: fishConfig.colorVariation,
      uLightDir: new THREE.Vector3(...reefConfig.light.direction).normalize(),
      uLightColor: new THREE.Color(config.palette.surface),
      uAmbientColor: new THREE.Color(config.palette.abyssMid),
      uCausticColor: new THREE.Color(config.palette.surface),
      uCausticScale: fishConfig.caustics.scale,
      uCausticStrength: fishConfig.caustics.strength,
      uFogColor: new THREE.Color().setRGB(fogTint.r, fogTint.g, fogTint.b),
      uFogDensity: reefConfig.fog.density,
    }),
    vertexShader: FISH_VERTEX,
    fragmentShader: FISH_FRAGMENT,
    side: THREE.DoubleSide, // T4 note: winding is arbitrary (face-accumulated)
  }));
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  registry.countInstances(count); // D15 acceptance counter

  let gpuCompute = null;
  let velocityVariable = null;
  let positionVariable = null;
  let spawnTextures = null; // kept for the static-degrade path
  const attractor = { x: 0, y: 0, z: 0 }; // preallocated (zero per-frame allocs)
  const spawnCenter = { x: 0, y: 0, z: 0 };
  let spawnTime = 0; // timeline seconds at the first compute (spawn place)

  /** Builds the boids compute; false when the GL stack cannot host it. */
  function setupCompute(renderer) {
    const built = buildComputeCandidate({
      renderer, gridX: grid, gridY: grid, halfFloat: false,
      variables: [
        {
          name: 'textureVelocity', fragment: BOIDS_VELOCITY_FRAGMENT,
          dependencies: [0, 1],
          uniforms: {
            uDelta: 0, uTime: 0, uAttractor: new THREE.Vector3(),
            uNeighborRadius: boids.neighborRadius, uSeparationRadius: boids.separationRadius,
            uWSeparation: boids.wSeparation, uWAlignment: boids.wAlignment,
            uWCohesion: boids.wCohesion, uWAttractor: boids.wAttractor, UWander: boids.wander,
            uMaxSpeed: boids.maxSpeed, uMinSpeed: boids.minSpeed,
            uDrag: (1 - boids.damping) * 60,
            uBoundary: new THREE.Vector4(boids.halfWidth, boids.minY, boids.maxY,
              boids.boundarySoftness),
          },
        },
        {
          name: 'texturePosition', fragment: BOIDS_POSITION_FRAGMENT,
          dependencies: [0, 1], uniforms: { uDelta: 0 },
        },
      ],
      // Spawn around the attractor POSITION at spawn time (D41 source), not
      // the loop center: headless runs step the boids ~once, so a fixed spawn
      // point leaves the school far from the followed camera (capture-verified T6).
      fillInitial: ([pos0, vel0]) => {
        attractorAt(cameraPath, spawnTime, spawnCenter);
        fillSpawn(pos0.image.data, vel0.image.data, rng, fishConfig,
          [spawnCenter.x, spawnCenter.y, spawnCenter.z]);
        spawnTextures = [pos0, vel0];
      },
    });
    if (!built) return false;
    gpuCompute = built.gpu;
    velocityVariable = built.variables[0];
    positionVariable = built.variables[1];
    return true;
  }

  /** Sets the JS-side uniforms; the compute step happens in render(). */
  function update(frame) {
    attractorAt(cameraPath, frame.t, attractor);
    focus.x = attractor.x; focus.y = attractor.y; focus.z = attractor.z; // T6 publish
    spawnTime = frame.t; // the lazy compute spawns here on the first render
    material.uniforms.uTime.value = frame.t;
    if (!gpuCompute) return;
    const velUniforms = velocityVariable.material.uniforms;
    velUniforms.uDelta.value = frame.dt;
    velUniforms.uTime.value = frame.t;
    velUniforms.uAttractor.value.set(attractor.x, attractor.y, attractor.z);
    positionVariable.material.uniforms.uDelta.value = frame.dt;
  }

  /** Steps the boids (lazily built) and binds the live textures. */
  function render(renderer) {
    if (!gpuCompute && !spawnTextures && !setupCompute(renderer)) {
      console.warn('fish: GPU boids unavailable; school rendered statically');
    }
    if (gpuCompute) {
      const posTexture = gpuCompute.getCurrentRenderTarget(positionVariable).texture;
      const velTexture = gpuCompute.getCurrentRenderTarget(velocityVariable).texture;
      material.uniforms.uPositions.value = posTexture;
      material.uniforms.uVelocities.value = velTexture;
    } else {
      material.uniforms.uPositions.value = spawnTextures[0];
      material.uniforms.uVelocities.value = spawnTextures[1];
    }
  }

  /** Frees the compute targets; registered resources go through the registry. */
  function dispose() {
    if (gpuCompute) gpuCompute.dispose();
    gpuCompute = null;
  }

  return { mesh, update, render, dispose };
}