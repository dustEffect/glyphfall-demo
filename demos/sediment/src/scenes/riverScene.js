// Act 2: dissolution. The nave is gone; the dust flows as a river
// under curl noise toward a moving attractor, with 20 000 sparks.
// Camera orbits with a shrinking radius, following the river.

import * as THREE from 'three';
import { lerp } from '../core/easing.js';
import { GROUND_SIZE } from '../config.js';
import { createCamera, makeGround } from './sceneContract.js';

export function createRiverScene() {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0a0b0d);
  const camera = createCamera(55);
  const attractor = new THREE.Vector3(0, 4, 0);
  const lookTarget = new THREE.Vector3();

  return {
    id: 'river',
    scene,
    camera,
    init(ctx) {
      const { registry, materials, particles, sparks } = ctx;
      const groundMaterial = materials.steel.clone();
      groundMaterial.map = materials.steel.map;
      scene.add(makeGround(registry, groundMaterial, GROUND_SIZE));
      scene.add(particles.makePoints());
      scene.add(sparks.mesh);
      const sun = new THREE.DirectionalLight(0xff9b2f, 1.6);
      sun.position.set(10, 20, -10);
      scene.add(sun, new THREE.HemisphereLight(0x7fd0ff, 0x1b1c1e, 0.5));
    },
    update(frame) {
      const angle = frame.progress * Math.PI * 2;
      const radius = lerp(38, 22, frame.progress);
      camera.position.set(Math.cos(angle) * radius, lerp(10, 7, frame.progress), Math.sin(angle) * radius);
      attractor.set(Math.sin(frame.time * 0.3) * 25, 3 + Math.sin(frame.time * 0.2) * 2, Math.cos(frame.time * 0.23) * 25);
      lookTarget.copy(attractor);
      camera.lookAt(lookTarget);
      frame.uniforms.uDissolve.value = 1;
      frame.particles.update({ mode: 1, delta: frame.delta, time: frame.time, attractor });
      frame.sparks.update(frame.delta, true);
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
