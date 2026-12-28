// Act 4: reconstruction. The dust springs back to the SEDIMENT
// text target with a distance-staggered delay while the camera
// pulls back slowly to frame the title.

import * as THREE from 'three';
import { GROUND_SIZE, CAMERA_PATHS } from '../config.js';
import { createCamera, curveFromPoints, makeGround } from './sceneContract.js';

export function createTitleScene() {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0d0e10);
  const camera = createCamera(50);
  const path = curveFromPoints(CAMERA_PATHS.pullback);
  const scratch = new THREE.Vector3();

  return {
    id: 'title',
    scene,
    camera,
    init(ctx) {
      const { registry, materials, particles } = ctx;
      scene.add(makeGround(registry, materials.ground, GROUND_SIZE));
      scene.add(particles.makePoints());
      const sun = new THREE.DirectionalLight(0xff9b2f, 1.4);
      sun.position.set(10, 20, 10);
      scene.add(sun, new THREE.HemisphereLight(0x7fd0ff, 0x1b1c1e, 0.6));
    },
    update(frame) {
      path.getPointAt(frame.progress, scratch);
      camera.position.copy(scratch);
      camera.lookAt(0, 5, 0);
      frame.uniforms.uDissolve.value = 1;
      frame.particles.update({ mode: 2, delta: frame.delta, time: frame.time, attractor: null, modeTime: frame.actDurationSeconds * frame.progress });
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
