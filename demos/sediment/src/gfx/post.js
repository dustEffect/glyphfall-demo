// Post pipeline: RenderPass -> UnrealBloomPass -> final ShaderPass
// (ACES, aberration, vignette, grain, glitch, god rays). During a
// transition the RenderPass is swapped for a pass that renders both
// scenes to render targets and mixes them with the transition
// shader, so no cut or fade to black ever happens.

import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { Pass } from 'three/addons/postprocessing/Pass.js';
import { transitionFrag, finalFrag, quadVertex } from './shaders/post.js';
import { BLOOM } from '../config.js';

class TransitionPass extends Pass {
  constructor(renderer, registry, uniforms) {
    super();
    this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.uniforms = {
      tDiffuseA: { value: null },
      tDiffuseB: { value: null },
      uProgress: { value: 0 },
      uType: { value: 0 },
      uTime: uniforms.uTime,
    };
    this.material = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader: quadVertex,
      fragmentShader: transitionFrag,
      depthTest: false,
      depthWrite: false,
    });
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.material);
    this.quad.frustumCulled = false;
    this.renderTargetA = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType });
    this.renderTargetB = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType });
    registry.register(this.renderTargetA, 'renderTargets');
    registry.register(this.renderTargetB, 'renderTargets');
    registry.register(this.material, 'materials');
    registry.register(this.quad.geometry, 'geometries');
  }

  render(renderer, writeBuffer) {
    renderer.setRenderTarget(writeBuffer);
    renderer.render(this.quad, this.camera);
    renderer.setRenderTarget(null);
  }

  dispose() {
    this.quad.visible = false;
  }
}

export class PostPipeline {
  constructor(renderer, registry, uniforms) {
    this.renderer = renderer;
    this.uniforms = uniforms;
    this.composer = new EffectComposer(renderer);
    this.renderPass = new RenderPass(new THREE.Scene(), new THREE.PerspectiveCamera(50, 1, 0.1, 100));
    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(1, 1), BLOOM.strength, BLOOM.radius, BLOOM.threshold,
    );
    this.finalPass = new ShaderPass({
      uniforms: {
        tDiffuse: { value: null },
        uResolution: { value: new THREE.Vector2(1, 1) },
        uTime: uniforms.uTime,
        uKick: uniforms.uKick,
        uBandMid: uniforms.uBandMid,
        uGlitch: { value: 0 },
        uLightScreen: { value: new THREE.Vector2(0.7, 0.75) },
      },
      vertexShader: quadVertex,
      fragmentShader: finalFrag,
    });
    this.composer.addPass(this.renderPass);
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(this.finalPass);
    this.transitionPass = new TransitionPass(renderer, registry, uniforms);
    registry.register(this.finalPass.material, 'materials');
    registry.register(this.composer.renderTarget1, 'renderTargets');
    registry.register(this.composer.renderTarget2, 'renderTargets');
  }

  useScene(scene) {
    this.renderPass.scene = scene.scene;
    this.renderPass.camera = scene.camera;
  }

  renderTransition(sceneA, sceneB, progress, type) {
    const width = this.renderer.domElement.width;
    const height = this.renderer.domElement.height;
    this.transitionPass.renderTargetA.setSize(width, height);
    this.transitionPass.renderTargetB.setSize(width, height);
    sceneA.render(this.renderer, this.transitionPass.renderTargetA);
    sceneB.render(this.renderer, this.transitionPass.renderTargetB);
    this.transitionPass.uniforms.tDiffuseA.value = this.transitionPass.renderTargetA.texture;
    this.transitionPass.uniforms.tDiffuseB.value = this.transitionPass.renderTargetB.texture;
    this.transitionPass.uniforms.uProgress.value = progress;
    this.transitionPass.uniforms.uType.value = type === 'iris' ? 1 : 0;
    const passes = this.composer.passes;
    const saved = passes[0];
    passes[0] = this.transitionPass;
    this.composer.render();
    passes[0] = saved;
  }

  render() {
    this.composer.render();
  }

  // Renders a scene through its own render() into the composer
  // input (used by the core scene, which renders at half
  // resolution), then runs bloom and the final pass manually.
  renderToBuffer(scene) {
    this.renderer.setRenderTarget(this.composer.renderTarget1);
    scene.render(this.renderer, this.composer.renderTarget1);
    // UnrealBloomPass blends additively over its readBuffer and
    // ignores the writeBuffer, so the final pass reads rt1 again.
    this.bloomPass.renderToScreen = false;
    this.bloomPass.render(this.renderer, this.composer.renderTarget2, this.composer.renderTarget1);
    this.finalPass.renderToScreen = true;
    this.finalPass.render(this.renderer, null, this.composer.renderTarget1);
  }

  setGlitch(active) {
    this.finalPass.material.uniforms.uGlitch.value = active ? 1 : 0;
  }

  resize(width, height, pixelRatio) {
    this.composer.setSize(width, height);
    this.finalPass.material.uniforms.uResolution.value.set(
      Math.floor(width * pixelRatio), Math.floor(height * pixelRatio),
    );
  }

  dispose() {
    this.transitionPass.dispose();
    this.composer.dispose();
  }
}
