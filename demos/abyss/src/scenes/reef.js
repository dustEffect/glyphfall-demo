// Act 2 "recife": the living reef - sand floor, coral + basalt rocks, kelp
// forest, fish school, caustics and the surface light rig.

import * as THREE from 'three';
import { CONFIG } from '../core/config.js';
import { actByScene } from '../core/timeline.js';
import { waterTintAtDepth } from '../core/water.js';
import { GLSL_MATH, GLSL_CAUSTICS } from '../gfx/glsl/caustics.js';
import { createFishSchool } from './shared/fish.js';
import { createKelpForest } from './reefKelp.js';

const CAUSTICS_VERTEX = /* glsl */ `
varying vec3 vWorldPos;
void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vWorldPos = world.xyz;
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

// Additive caustics sheet over the floor: the tileable chunk, faded by radius
// and by view fog so distance caustics dim with the water.
const CAUSTICS_FRAGMENT = GLSL_MATH + GLSL_CAUSTICS + /* glsl */ `
#define CAUSTIC_FOG_ATTEN 1.5
#define CAUSTIC_FADE_START 0.6

uniform float uTime, uCausticScale, uStrength, uFadeRadius, uDrift;
uniform float uFogDensity, uLightFade;
uniform vec3 uCausticColor;
varying vec3 vWorldPos;

void main() {
  float radial = length(vWorldPos.xz);
  float fade = 1.0 - smoothstep(uFadeRadius * CAUSTIC_FADE_START, uFadeRadius, radial);
  float viewDepth = length(vWorldPos - cameraPosition);
  float fogAtten = exp(-uFogDensity * viewDepth * CAUSTIC_FOG_ATTEN);
  vec2 driftUv = vec2(uTime * uDrift, -uTime * uDrift * 0.7);
  float c = causticsTileable(vWorldPos.xz * uCausticScale + driftUv, uTime);
  gl_FragColor = vec4(uCausticColor * c * uStrength * uLightFade * fade * fogAtten, 1.0);
}
`;

/**
 * Displacement-deformed rock: icosahedron pushed by deterministic sin-product noise (procedural composition, not bare sphere content), squashed flat.
 * @param {() => number} rng Seeded PRNG (per-variant noise phases).
 * @param {object} rocksConfig CONFIG.reef.rocks block.
 * @returns {THREE.BufferGeometry} Geometry (caller registers it).
 */
function createRockGeometry(rng, rocksConfig) {
  const geometry = new THREE.IcosahedronGeometry(1, 3);
  const positions = geometry.attributes.position;
  const seeds = [rng() * 97, rng() * 97, rng() * 97];
  for (let i = 0; i < positions.count; i += 1) {
    const x = positions.getX(i);
    const y = positions.getY(i);
    const z = positions.getZ(i);
    let noise = 0.5 + 0.5 * Math.sin(x * 1.7 + seeds[0])
      * Math.sin(y * 2.3 + seeds[1]) * Math.sin(z * 1.9 + seeds[2]);
    noise += 0.25 * (0.5 + 0.5 * Math.sin(x * 4.1 + seeds[2])
      * Math.sin(y * 3.7 + seeds[0]) * Math.sin(z * 4.3 + seeds[1]));
    // Noise spans [0, 1.25] around a 0.625 mean; the rock stays chunky.
    const scale = 1 + rocksConfig.deformAmplitude * (noise - 0.625) * 2;
    positions.setXYZ(i, x * scale, y * scale * rocksConfig.squash, z * scale);
  }
  geometry.computeVertexNormals();
  return geometry;
}

/**
 * Scatters one rock group: `variants` deformed geometries x instanced copies (init-time temporaries only; frames allocate nothing).
 */
function scatterRocks(scene, registry, rng, rocksConfig, floorY, material,
  variants, instancesPerVariant) {
  const matrix = new THREE.Matrix4();
  const position = new THREE.Vector3();
  const quaternion = new THREE.Quaternion();
  const euler = new THREE.Euler();
  const scale = new THREE.Vector3();
  for (let variant = 0; variant < variants; variant += 1) {
    const geometry = registry.register(createRockGeometry(rng, rocksConfig));
    const mesh = new THREE.InstancedMesh(geometry, material, instancesPerVariant);
    for (let i = 0; i < instancesPerVariant; i += 1) {
      const angle = rng() * Math.PI * 2;
      const radius = 6 + rng() * (rocksConfig.scatterRadius - 6);
      const size = rocksConfig.minRadius
        + rng() * (rocksConfig.maxRadius - rocksConfig.minRadius);
      position.set(Math.cos(angle) * radius,
        floorY - size * rocksConfig.squash * rocksConfig.sink,
        Math.sin(angle) * radius);
      euler.set(rng() * 0.4, rng() * Math.PI * 2, rng() * 0.4);
      quaternion.setFromEuler(euler);
      scale.setScalar(size);
      matrix.compose(position, quaternion, scale);
      mesh.setMatrixAt(i, matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
    mesh.frustumCulled = false; // instances span the scatter radius
    scene.add(mesh);
  }
}

/**
 * Creates the reef scene (contract: id, init, update, render, resize,
 * dispose).
 * @returns {object} The scene instance.
 */
export function createReefScene() {
  const cameraPath = actByScene('reef').cameraPath; // school + camera source
  let scene = null;
  let camera = null;
  let school = null;
  let kelp = null;
  let causticsMaterial = null;

  return {
    id: 'reef',

    /**
     * Builds the whole reef from the T4 asset store (ctx.assets, D39).
     * @param {object} ctx Scene context { config, rng, registry, assets, ... }.
     */
    init(ctx) {
      const config = ctx.config;
      const reef = config.reef;
      const assets = ctx.assets;
      scene = new THREE.Scene();
      // Water column as background + fog: the shared core water model at the reef depth.
      const tint = waterTintAtDepth(-reef.floorY, { r: 0, g: 0, b: 0 });
      const fogColor = new THREE.Color().setRGB(tint.r, tint.g, tint.b);
      scene.background = fogColor;
      scene.fog = new THREE.FogExp2(fogColor, reef.fog.density);
      camera = new THREE.PerspectiveCamera(
        cameraPath.fov, 1, CONFIG.camera.near, CONFIG.camera.far);
      ctx.camera = camera; // the director places it (T6)
      scene.add(camera);

      // Sand floor: T4 PBR set, gentle deterministic displacement ripples.
      const ripple = reef.ripple;
      const floorGeometry = new THREE.PlaneGeometry(
        reef.floorSize, reef.floorSize, reef.floorSegments, reef.floorSegments);
      floorGeometry.rotateX(-Math.PI / 2);
      const floorPositions = floorGeometry.attributes.position;
      for (let i = 0; i < floorPositions.count; i += 1) {
        const x = floorPositions.getX(i);
        const z = floorPositions.getZ(i);
        const swell = ripple.swell * Math.sin(x * ripple.swellFreq)
          * Math.cos(z * ripple.swellFreq * 1.3);
        const ripples = ripple.ripple * Math.sin(x * ripple.rippleFreq
          + Math.sin(z * ripple.rippleFreq * 0.7) * 2);
        floorPositions.setY(i, swell + ripples);
      }
      floorGeometry.computeVertexNormals();
      for (const texture of [assets.sand.albedo, assets.sand.normal, assets.sand.roughness]) {
        texture.repeat.set(reef.sandRepeat, reef.sandRepeat);
      }
      const floor = new THREE.Mesh(floorGeometry, ctx.registry.register(
        new THREE.MeshStandardMaterial({
          map: assets.sand.albedo,
          normalMap: assets.sand.normal,
          roughnessMap: assets.sand.roughness,
        })));
      floor.position.y = reef.floorY;
      scene.add(floor);

      // Caustics sheet just above the floor (additive; the chunk is shared).
      causticsMaterial = ctx.registry.register(new THREE.ShaderMaterial({
        uniforms: {
          uTime: { value: 0 },
          uCausticScale: { value: reef.caustics.scale },
          uStrength: { value: reef.caustics.strength },
          uFadeRadius: { value: reef.caustics.fadeRadius },
          uDrift: { value: reef.caustics.drift },
          uFogDensity: { value: reef.fog.density },
          uLightFade: { value: reef.caustics.lightFade },
          uCausticColor: { value: new THREE.Color(config.palette.surface) },
        },
        vertexShader: CAUSTICS_VERTEX,
        fragmentShader: CAUSTICS_FRAGMENT,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }));
      const causticsSheet = new THREE.Mesh(
        ctx.registry.register(new THREE.PlaneGeometry(reef.floorSize, reef.floorSize)),
        causticsMaterial);
      causticsSheet.rotation.x = -Math.PI / 2;
      causticsSheet.position.y = reef.floorY + reef.caustics.overlayLift;
      causticsSheet.renderOrder = 1;
      causticsSheet.frustumCulled = false;
      scene.add(causticsSheet);

      // Rocks: Gray-Scott coral albedo + bump, basalt PBR where suited.
      assets.coral.albedo.repeat.set(2, 2);
      assets.coral.bump.repeat.set(2, 2);
      scatterRocks(scene, ctx.registry, ctx.rng, reef.rocks, reef.floorY,
        ctx.registry.register(new THREE.MeshStandardMaterial({
          map: assets.coral.albedo, bumpMap: assets.coral.bump,
          bumpScale: 0.6, roughness: 0.9,
        })), reef.rocks.coralVariants, reef.rocks.coralInstances);
      scatterRocks(scene, ctx.registry, ctx.rng, reef.rocks, reef.floorY,
        ctx.registry.register(new THREE.MeshStandardMaterial({
          map: assets.basalt.albedo, normalMap: assets.basalt.normal,
          roughnessMap: assets.basalt.roughness,
        })), 1, reef.rocks.basaltInstances);

      // Kelp forest + fish school (the school reads the attractor data).
      kelp = createKelpForest({
        registry: ctx.registry, config, rng: ctx.rng, assets,
        floorY: reef.floorY, fogColor,
      });
      scene.add(kelp.mesh);
      school = createFishSchool({
        registry: ctx.registry, config, rng: ctx.rng, assets, cameraPath,
        focus: ctx.focus, // the school publishes its attractor for the director (T6)
      });
      scene.add(school.mesh);

      // Light rig: surface directional + bioluminescence accents (palette).
      const surfaceLight = new THREE.DirectionalLight(
        config.palette.surface, reef.light.surfaceIntensity);
      surfaceLight.position.set(...reef.light.direction);
      scene.add(surfaceLight);
      scene.add(new THREE.AmbientLight(
        config.palette.abyssMid, reef.light.ambientIntensity));
      for (const accent of reef.light.accents) {
        const light = new THREE.PointLight(
          config.palette[accent.colorKey], accent.intensity, accent.distance);
        light.position.set(...accent.position);
        scene.add(light);
      }
    },

    /**
     * Steps the subsystems; the camera placement is the director's (T6) and
     * the school publishes ctx.focus for it.
     * @param {object} frame Frame context; reads frame.t.
     */
    update(frame) {
      causticsMaterial.uniforms.uTime.value = frame.t;
      kelp.update(frame);
      school.update(frame);
    },

    /**
     * Steps the school compute, then draws the reef into the HDR target.
     * @param {THREE.WebGLRenderer} renderer The three renderer.
     * @param {THREE.WebGLRenderTarget} target HDR scene target.
     */
    render(renderer, target) {
      school.render(renderer); // boids step + texture binding (lazy compute)
      renderer.setRenderTarget(target);
      renderer.render(scene, camera);
    },

    /** Updates camera aspect (the systems carry no resolution uniforms). */
    resize(width, height) {
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
    },

    /** Frees the school compute; registered resources go through the registry. */
    dispose() {
      if (school) school.dispose();
      school = null;
      kelp = null;
      causticsMaterial = null;
      scene = null;
      camera = null;
    },
  };
}