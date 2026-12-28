// Act 1: the brutalist nave. 240 fluted pillars, 16 vaults, 24
// monoliths in instanced meshes, emissive rune strips, ground and
// the particle dust that clings to the pillar surfaces.

import * as THREE from 'three';
import { mulberry32 } from '../core/prng.js';
import { lerp, smoothstep } from '../core/easing.js';
import { PILLAR_COUNT, VAULT_COUNT, MONOLITH_COUNT, NAVE_RADIUS, PILLAR_HEIGHT, GROUND_SIZE, SEED, CAMERA_PATHS } from '../config.js';
import { createCamera, curveFromPoints, makeGround } from './sceneContract.js';

export function buildPillarPlacements(count, height, radius) {
  const rng = mulberry32(SEED + 41);
  const matrices = [];
  const dummy = new THREE.Object3D();
  for (let i = 0; i < count; i += 1) {
    const angle = (i / count) * Math.PI * 2 * 5 + rng() * 0.2;
    const ring = 10 + (i % 6) * 5.5;
    dummy.position.set(Math.cos(angle) * ring, 0, Math.sin(angle) * ring);
    dummy.rotation.set(0, rng() * Math.PI * 2, 0);
    dummy.scale.setScalar(0.85 + rng() * 0.3);
    dummy.updateMatrix();
    matrices.push(dummy.matrix.clone());
  }
  void height;
  void radius;
  return matrices;
}

export function createNaveScene() {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0d0e10);
  const camera = createCamera(38);
  const dolly = curveFromPoints(CAMERA_PATHS.dolly);
  const lookAhead = curveFromPoints(CAMERA_PATHS.lookAhead);
  const scratch = new THREE.Vector3();
  const scratchTarget = new THREE.Vector3();

  return {
    id: 'nave',
    scene,
    camera,
    init(ctx) {
      const { registry, materials, pillarGeometry, vaultGeometry, monolithGeometry, particles, pillarMatrices } = ctx;
      const pillarMesh = new THREE.InstancedMesh(pillarGeometry, materials.concrete, PILLAR_COUNT);
      for (let i = 0; i < PILLAR_COUNT; i += 1) pillarMesh.setMatrixAt(i, pillarMatrices[i]);
      pillarMesh.instanceMatrix.needsUpdate = true;
      const vaultMesh = new THREE.InstancedMesh(vaultGeometry, materials.steel, VAULT_COUNT);
      const dummy = new THREE.Object3D();
      for (let i = 0; i < VAULT_COUNT; i += 1) {
        dummy.position.set(0, 9, -36 + i * 4.8);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.setScalar(1);
        dummy.updateMatrix();
        vaultMesh.setMatrixAt(i, dummy.matrix);
      }
      const monolithMesh = new THREE.InstancedMesh(monolithGeometry, materials.steel, MONOLITH_COUNT);
      const rng = mulberry32(SEED + 43);
      for (let i = 0; i < MONOLITH_COUNT; i += 1) {
        const angle = (i / MONOLITH_COUNT) * Math.PI * 2;
        dummy.position.set(Math.cos(angle) * 48, 4.5, Math.sin(angle) * 48);
        dummy.rotation.set(0, rng() * Math.PI, 0);
        dummy.scale.setScalar(0.8 + rng() * 0.5);
        dummy.updateMatrix();
        monolithMesh.setMatrixAt(i, dummy.matrix);
      }
      const stripGeometry = new THREE.BoxGeometry(2.2, 0.35, 0.12);
      const strips = new THREE.InstancedMesh(stripGeometry, materials.emissive, 48);
      for (let i = 0; i < 48; i += 1) {
        const angle = (i / 48) * Math.PI * 2;
        dummy.position.set(Math.cos(angle) * 16, 12 + (i % 4) * 3, Math.sin(angle) * 16);
        dummy.rotation.set(0, -angle, 0);
        dummy.scale.setScalar(1);
        dummy.updateMatrix();
        strips.setMatrixAt(i, dummy.matrix);
      }
      registry.register(stripGeometry, 'geometries');
      scene.add(pillarMesh, vaultMesh, monolithMesh, strips, makeGround(registry, materials.ground, GROUND_SIZE));
      scene.add(particles.makePoints());
      const sun = new THREE.DirectionalLight(0xff9b2f, 2.8);
      sun.position.set(20, 30, 10);
      const sky = new THREE.HemisphereLight(0x7fd0ff, 0x1b1c1e, 1.2);
      scene.add(sun, sky);
    },
    update(frame) {
      dolly.getPointAt(frame.progress, scratch);
      camera.position.copy(scratch);
      lookAhead.getPointAt(frame.progress, scratchTarget);
      camera.lookAt(scratchTarget);
      const fov = lerp(38, 62, smoothstep(0.85, 1, frame.progress));
      if (Math.abs(camera.fov - fov) > 0.01) {
        camera.fov = fov;
        camera.updateProjectionMatrix();
      }
      frame.uniforms.uDissolve.value = smoothstep(0.75, 1, frame.progress) * 0.9;
      frame.particles.update({ mode: 0, delta: frame.delta, time: frame.time, attractor: null });
    },
    render(renderer, target) {
      renderer.setRenderTarget(target);
      renderer.clear();
      renderer.render(scene, camera);
      renderer.setRenderTarget(null);
    },
    resize(width, height) {
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
    },
    dispose() {
      scene.traverse((child) => { if (child.visible !== undefined) child.visible = false; });
    },
  };
}
