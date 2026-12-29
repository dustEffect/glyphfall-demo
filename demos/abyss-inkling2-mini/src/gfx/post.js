// Post-processing pipeline: HDR render targets -> transition mix -> bloom -> final.
// Scene A and scene B render into separate HDR targets and are blended in a
// transition shader (voronoi or iris). Then UnrealBloomPass and a final custom
// pass (ACES, radial chromatic aberration ~ uKick, vignette, grain, scanlines).
import * as THREE from "three";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { ShaderPass } from "three/addons/postprocessing/ShaderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { Pass } from "three/addons/postprocessing/Pass.js";
import { CHUNK_HASH, CHUNK_ACES } from "./chunks.js";

const HDR = THREE.HalfFloatType;

// Fullscreen quad helper.
function fullscreenQuad(material) {
  const geo = new THREE.PlaneGeometry(2, 2);
  const mesh = new THREE.Mesh(geo, material);
  mesh.frustumCulled = false;
  return mesh;
}

// Transition shader: mixes two scenes with Voronoi cells or an iris wipe.
// NOT a direct cut and never fades to black.
// @param {{ mix: number, mode: number }} params mode 0 = voronoi, 1 = iris
export function makeTransitionMaterial({ mix = 0, mode = 0 } = {}) {
  const uniforms = {
    tA: { value: null },
    tB: { value: null },
    tColor: { value: null },
    uMix: { value: mix },
    uMode: { value: mode },
    uTime: { value: 0 },
    uResolution: { value: new THREE.Vector2(1, 1) },
  };
  const frag = /* glsl */ `
    precision highp float;
    uniform sampler2D tA;
    uniform sampler2D tB;
    uniform float uMix;
    uniform float uMode;
    uniform float uTime;
    uniform vec2 uResolution;
    ${CHUNK_HASH}
    float voronoi(vec2 p, out float F2) {
      vec2 i = floor(p);
      vec2 f = fract(p);
      float f1 = 1e9; F2 = 1e9;
      for (int y = -1; y <= 1; y++) {
        for (int x = -1; x <= 1; x++) {
          vec2 cell = vec2(x, y);
          vec2 r = hash2(i + cell) * vec2(0.8, 0.8) + 0.1;
          vec2 d = cell + r - f;
          float dist = length(d);
          if (dist < f1) { F2 = f1; f1 = dist; }
          else if (dist < F2) { F2 = dist; }
        }
      }
      return f1;
    }
    void main() {
      vec2 uv = gl_FragCoord.xy / uResolution;
      float m = clamp(uMix, 0.0, 1.0);
      vec3 A = texture2D(tA, uv).rgb;
      vec3 B = texture2D(tB, uv).rgb;
      if (uMode > 0.5) {
        // iris: B expands from the center; at mix=1 everything shows B
        float d = distance(uv, vec2(0.5, 0.45));
        float edge = m * 1.3;
        float t = 1.0 - smoothstep(edge, edge + 0.06, d);
        gl_FragColor = vec4(mix(A, B, t), 1.0);
        return;
      }
      // voronoi: cells close around the center; luminous edge
      float F2;
      float f1 = voronoi(uv * 6.0, F2);
      float edge = uMix * 1.0;
      float t = smoothstep(edge - 0.06, edge + 0.06, f1);
      // luminous rim where the cell boundary is near
      float rim = smoothstep(0.10, 0.0, abs(f1 - edge)) * smoothstep(0.95, 0.0, m);
      vec3 col = mix(A, B, t);
      col += vec3(1.0, 0.88, 0.45) * rim * 3.4;
      gl_FragColor = vec4(col, 1.0);
    }
  `;
  return new THREE.ShaderMaterial({ uniforms, vertexShader: "varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }", fragmentShader: frag, depthTest: false, depthWrite: false });
}

// Final pass: ACES, radial chromatic aberration + vignette + grain + scanlines/glitch.
export function makeFinalMaterial(opts = {}) {
  const uniforms = {
    tDiffuse: { value: null },
    uTime: { value: 0 },
    uKick: { value: 0 },
    uResolution: { value: new THREE.Vector2(1, 1) },
    uGrain: { value: opts.grain ?? 0.06 },
    uVignette: { value: opts.vignette ?? 0.45 },
    uCA: { value: opts.ca ?? 0.0035 },
    uScanlineThreshold: { value: opts.scanlineThreshold ?? 0.8 },
    uGlitchMax: { value: opts.glitchMax ?? 0.012 },
  };
  const frag = /* glsl */ `
    precision highp float;
    uniform sampler2D tDiffuse;
    uniform float uTime;
    uniform float uKick;
    uniform vec2 uResolution;
    uniform float uGrain;
    uniform float uVignette;
    uniform float uCA;
    uniform float uScanlineThreshold;
    uniform float uGlitchMax;
    ${CHUNK_HASH}
    ${CHUNK_ACES}
    float blockHash(vec2 p) { return hash2(floor(p * 60.0)); }
    void main() {
      vec2 uv = gl_FragCoord.xy / uResolution;
      vec2 dir = uv - vec2(0.5);
      float kick = clamp(uKick, 0.0, 1.0);
      // chromatic aberration radial
      float ca = uCA * kick * length(dir);
      vec2 uvRed = uv - dir * ca;
      vec2 uvBlue = uv + dir * ca;
      float r = texture2D(tDiffuse, uvRed).r;
      float g = texture2D(tDiffuse, uv).g;
      float b = texture2D(tDiffuse, uvBlue).b;
      vec3 col = vec3(r, g, b);
      // vignette
      float vig = smoothstep(1.25, 0.35, length(dir));
      col *= mix(1.0, vig, uVignette);
      // film grain
      float g2 = hash2(gl_FragCoord.xy + mod(uTime * 60.0, 1000.0));
      col += (g2 - 0.5) * uGrain;
      // scanlines + glitch ONLY above threshold
      if (kick > uScanlineThreshold) {
        float scan = 0.85 + 0.15 * sin(gl_FragCoord.y * 0.55);
        col *= scan;
        float glitch = step(0.92, hash2(vec2(floor(gl_FragCoord.y / 4.0), floor(uTime * 10.0))));
        int block = int(floor(gl_FragCoord.y / 8.0));
        float disp = (blockHash(vec2(block, floor(uTime * 8.0))) - 0.5) * uGlitchMax * 12.0 * glitch;
        vec2 uv2 = vec2(uv.x + disp, uv.y);
        col = texture2D(tDiffuse, uv2).rgb;
        col *= mix(1.0, scan, 0.7);
      }
      gl_FragColor = vec4(aces(col), 1.0);
    }
  `;
  const mat = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: "varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }",
    fragmentShader: frag,
    depthTest: false, depthWrite: false,
  });
  return mat;
}

// Custom pass: renders both scenes and blends them into writeBuffer.
export class TransitionPass extends Pass {
  constructor(sceneA, sceneB, camera, options = {}) {
    super();
    this.sceneA = sceneA; this.sceneB = sceneB; this.camera = camera;
    this.options = options;
    this.targets = { A: null, B: null };
    this.material = makeTransitionMaterial({ mix: 0, mode: 0 });
    this.quad = fullscreenQuad(this.material);
    this.needsSwap = true;
  }
  setScene(sceneA, sceneB) {
    this.sceneA = sceneA;
    this.sceneB = sceneB;
  }
  setTransition(mix, mode, resolution) {
    this.material.uniforms.uMix.value = mix;
    this.material.uniforms.uMode.value = mode;
    this.material.uniforms.uResolution.value.set(resolution.x, resolution.y);
  }
  render(renderer, writeBuffer, readBuffer) {
    const w = writeBuffer.width, h = writeBuffer.height;
    if (!this.targets.A || this.targets.A.width !== w) {
      this.targets.A = new THREE.WebGLRenderTarget(w, h, { type: HDR });
    }
    if (this.sceneB && (!this.targets.B || this.targets.B.width !== w)) {
      this.targets.B = new THREE.WebGLRenderTarget(w, h, { type: HDR });
    }
    // render scene A (scene objects manage their own render target + camera)
    this.sceneA.render(renderer, this.targets.A);
    // render scene B if transitioning
    if (this.sceneB) {
      this.sceneB.render(renderer, this.targets.B);
      this.material.uniforms.tB.value = this.targets.B.texture;
    } else {
      this.material.uniforms.tB.value = this.targets.A.texture;
    }
    this.material.uniforms.tA.value = this.targets.A.texture;
    // blend into writeBuffer
    renderer.setRenderTarget(writeBuffer);
    renderer.render(this.quad, this._screenCam ?? (this._screenCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1)));
  }
  dispose() { this.targets.A?.dispose(); this.targets.B?.dispose(); this.quad.geometry.dispose(); this.material.dispose(); }
}

export class PostPipeline {
  /**
   * @param {THREE.WebGLRenderer} renderer
   * @param {THREE.Scene} sceneA current scene
   * @param {THREE.Scene} sceneB scene being revealed (null when no transition)
   * @param {THREE.Camera} camera
   * @param {object} opts { width, height, bloomStrength }
   */
  constructor(renderer, sceneA, sceneB, camera, opts = {}) {
    this.renderer = renderer;
    this.width = opts.width ?? 1280;
    this.height = opts.height ?? 720;
    this.composer = new EffectComposer(renderer);
    this.transitionPass = new TransitionPass(sceneA, sceneB, camera, opts);
    this.bloom = new UnrealBloomPass(
      new THREE.Vector2(this.width, this.height),
      opts.bloomStrength ?? 0.55, opts.bloomRadius ?? 0.4, opts.bloomThreshold ?? 0.85
    );
    this.finalMaterial = makeFinalMaterial({ grain: opts.grain, vignette: opts.vignette, ca: opts.ca, scanlineThreshold: opts.scanlineThreshold, glitchMax: opts.glitchMax });
    this.finalPass = new ShaderPass(this.finalMaterial);
    this.sceneB = sceneB;
    this.applyScene(sceneA, sceneB, camera);
    // rebuild the composer passes in order
    this.composer.passes = [];
    this.composer.addPass(this.transitionPass);
    this.composer.addPass(this.bloom);
    this.composer.addPass(this.finalPass);
  }
  applyScene(sceneA, sceneB, camera) {
    this.transitionPass.setScene(sceneA, sceneB);
    this.transitionPass.camera = camera;
  }
  // @param {number} mix 0..1 transition progress
  // @param {number} mode 0 = voronoi, 1 = iris
  setTransition(mix, mode) {
    const canvas = this.renderer.domElement;
    this.transitionPass.setTransition(mix, mode, { x: canvas.width, y: canvas.height });
  }
  // @param {{ kick: number, time: number, resolution: {x,y} }} params
  setUniforms({ kick = 0, time = 0, resolution = { x: 1280, y: 720 } }) {
    this.finalPass.material.uniforms.uKick.value = kick;
    this.finalPass.material.uniforms.uTime.value = time;
    this.finalPass.material.uniforms.uResolution.value.set(resolution.x, resolution.y);
  }
  resize(width, height, renderScale = 1) {
    this.width = Math.round(width * renderScale);
    this.height = Math.round(height * renderScale);
    this.composer.setSize(this.width, this.height);
    const canvas = this.renderer.domElement;
    this.transitionPass.material.uniforms.uResolution.value.set(canvas.width, canvas.height);
    this.finalPass.material.uniforms.uResolution.value.set(canvas.width, canvas.height);
  }
  render() { this.composer.render(); }
  dispose() {
    this.transitionPass.dispose();
    this.bloom.dispose();
    this.finalPass.dispose();
    this.composer.dispose();
  }
}
