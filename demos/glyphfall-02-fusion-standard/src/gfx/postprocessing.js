// HDR composer with the required bloom and beat-reactive final treatment.
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { updatePostEffects } from './postprocessing-effects.js';

const FINAL_SHADER = {
  uniforms: {
    tDiffuse: { value: null },
    uTime: { value: 0 },
    uKick: { value: 0 },
    uBandEnergy: { value: 0 },
    uDrop: { value: 0 },
    uResolution: { value: null },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
  `,
  fragmentShader: /* glsl */ `
    precision highp float;
    varying vec2 vUv;
    uniform sampler2D tDiffuse;
    uniform float uTime;
    uniform float uKick;
    uniform float uBandEnergy;
    uniform float uDrop;
    uniform vec2 uResolution;
    float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
    vec3 aces(vec3 x) {
      const float a = 2.51, b = 0.03, c = 2.43, d = 0.59, e = 0.14;
      return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
    }
    void main() {
      vec2 centered = vUv - 0.5;
      float radius = length(centered);
      float glitchOn = step(0.8, uKick) * step(0.5, uDrop);
      float block = floor(vUv.y * 42.0);
      float shift = glitchOn * step(0.82, hash(vec2(block, floor(uTime * 12.0))))
        * (hash(vec2(block, uTime)) - 0.5) * 0.025;
      vec2 direction = normalize(centered + vec2(0.00001));
      float aberration = (uKick + uBandEnergy) * 0.0025 * radius;
      vec3 color;
      color.r = texture2D(tDiffuse, vUv + direction * aberration + vec2(shift, 0.0)).r;
      color.g = texture2D(tDiffuse, vUv + vec2(shift, 0.0)).g;
      color.b = texture2D(tDiffuse, vUv - direction * aberration + vec2(shift, 0.0)).b;
      color = aces(color);
      float vignette = 1.0 - smoothstep(0.18, 0.9, radius);
      float grain = (hash(gl_FragCoord.xy + floor(uTime * 60.0)) - 0.5) * 0.025;
      float scanline = mix(1.0, 0.97 + 0.03 * sin(gl_FragCoord.y * 2.3), glitchOn);
      gl_FragColor = vec4(max(color * vignette * scanline + grain, 0.0), 1.0);
    }
  `,
};

/** Create the scene render, HDR bloom, and custom final pass chain. */
export function createPostProcessing(THREE, renderer, scene, camera, width, height) {
  const target = new THREE.WebGLRenderTarget(width, height, {
    type: THREE.HalfFloatType,
    format: THREE.RGBAFormat,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    depthBuffer: false,
    stencilBuffer: false,
  });
  const composer = new EffectComposer(renderer, target);
  const renderPass = new RenderPass(scene, camera);
  const bloomPass = new UnrealBloomPass(new THREE.Vector2(width, height), 0.55, 0.4, 0.85);
  const finalPass = new ShaderPass({
    ...FINAL_SHADER,
    uniforms: { ...FINAL_SHADER.uniforms, uResolution: { value: new THREE.Vector2(width, height) } },
  });
  composer.addPass(renderPass);
  composer.addPass(bloomPass);
  composer.addPass(finalPass);
  return {
    setEffects(time, kick, bands, drop) {
      updatePostEffects(finalPass.uniforms, bloomPass, time, kick, bands, drop);
      finalPass.uniforms.uResolution.value.set(width, height);
    },
    render() { composer.render(); },
    resize(nextWidth, nextHeight) {
      composer.setSize(nextWidth, nextHeight);
      bloomPass.setSize(nextWidth, nextHeight);
      width = nextWidth;
      height = nextHeight;
    },
    dispose() {
      composer.dispose();
      bloomPass.dispose();
      finalPass.dispose?.();
    },
  };
}
