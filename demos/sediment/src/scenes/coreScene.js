// Act 3: the mechanical core. A fullscreen raymarcher quad. In
// render() (transitions and the dedicated composer path) it draws
// at half resolution into its own target and upsampled with a
// luminance-weighted filter; the RenderPass path renders the same
// quad at full resolution.

import * as THREE from 'three';
import { raymarchFrag, upsampleFrag, quadVertex } from '../gfx/shaders/raymarch.js';
import { CAMERA_PATHS } from '../config.js';
import { createCamera, curveFromPoints } from './sceneContract.js';

export function createCoreScene() {
  const scene = new THREE.Scene();
  const camera = createCamera(62);
  const path = curveFromPoints(CAMERA_PATHS.flythrough);
  const scratch = new THREE.Vector3();
  let material;
  let upsampleMaterial;
  let halfTarget;
  let quad;

  return {
    id: 'core',
    scene,
    camera,
    init(ctx) {
      const { registry, uniforms } = ctx;
      material = new THREE.ShaderMaterial({
        vertexShader: quadVertex,
        fragmentShader: raymarchFrag,
        depthTest: false,
        depthWrite: false,
        uniforms: {
          uResolution: { value: new THREE.Vector2(1, 1) },
          uTime: uniforms.uTime,
          uCameraPosition: { value: new THREE.Vector3(0, 0, 14) },
          uCameraFov: { value: 62 * Math.PI / 180 },
          uKick: uniforms.uKick,
          uBandLow: uniforms.uBandLow,
          uBandMid: uniforms.uBandMid,
        },
      });
      upsampleMaterial = new THREE.ShaderMaterial({
        vertexShader: quadVertex,
        fragmentShader: upsampleFrag,
        depthTest: false,
        depthWrite: false,
        uniforms: { tDiffuse: { value: null }, uTexel: { value: new THREE.Vector2(1, 1) } },
      });
      quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
      quad.frustumCulled = false;
      scene.add(quad);
      halfTarget = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType });
      registry.register(material, 'materials');
      registry.register(upsampleMaterial, 'materials');
      registry.register(quad.geometry, 'geometries');
      registry.register(halfTarget, 'renderTargets');
    },
    update(frame) {
      path.getPointAt(frame.progress, scratch);
      camera.position.copy(scratch);
      camera.lookAt(0, 0, -20);
      material.uniforms.uCameraPosition.value.copy(scratch);
    },
    render(renderer, target) {
      const width = renderer.domElement.width;
      const height = renderer.domElement.height;
      halfTarget.setSize(Math.max(1, Math.floor(width / 2)), Math.max(1, Math.floor(height / 2)));
      material.uniforms.uResolution.value.set(halfTarget.width, halfTarget.height);
      renderer.setRenderTarget(halfTarget);
      renderer.clear();
      renderer.render(scene, camera);
      upsampleMaterial.uniforms.tDiffuse.value = halfTarget.texture;
      upsampleMaterial.uniforms.uTexel.value.set(1 / halfTarget.width, 1 / halfTarget.height);
      const previousMaterial = quad.material;
      quad.material = upsampleMaterial;
      renderer.setRenderTarget(target);
      renderer.clear();
      renderer.render(scene, camera);
      quad.material = previousMaterial;
      renderer.setRenderTarget(null);
    },
    resize(width, height) {
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
      material.uniforms.uResolution.value.set(Math.max(1, Math.floor(width / 2)), Math.max(1, Math.floor(height / 2)));
    },
    dispose() {
      scene.traverse((child) => { if (child.visible !== undefined) child.visible = false; });
    },
  };
}
