// Gray-Scott reaction-diffusion, GPU ping-pong (spec: 800 iterations at load,
// 1 step per frame to keep the loading loop responsive).
import * as THREE from "three";
import { GRAY_SCOTT_SIZE, GRAY_SCOTT_ITERATIONS } from "../config.js";

// One iteration: reads the current U/V field, writes the next.
// @param {number} size grid size (256)
// @returns {{ material: THREE.ShaderMaterial, uniforms: object, seedTexture: THREE.DataTexture }}
function makeMaterial(size) {
  const uniforms = {
    uPrev: { value: null },
    uIteration: { value: 0 },
    uResolution: { value: new THREE.Vector2(size, size) },
    uDu: { value: 0.2 },
    uDv: { value: 0.05 },
    uF: { value: 0.0545 },
    uK: { value: 0.062 },
    uDt: { value: 1.0 },
  };
  const frag = /* glsl */ `
    precision highp float;
    uniform sampler2D uPrev;
    uniform float uIteration;
    uniform vec2 uResolution;
    uniform float uDu;
    uniform float uDv;
    uniform float uF;
    uniform float uK;
    uniform float uDt;
    varying vec2 vUv;
    void main() {
      vec2 uv = gl_FragCoord.xy / uResolution;
      vec2 eps = 1.0 / uResolution;
      vec2 up = fract(uv + vec2(0.0, eps.y));
      vec2 dn = fract(uv - vec2(0.0, eps.y));
      vec2 lf = fract(uv - vec2(eps.x, 0.0));
      vec2 rt = fract(uv + vec2(eps.x, 0.0));
      vec2 prev = texture2D(uPrev, uv).rg;
      vec2 prevU = texture2D(uPrev, up).rg;
      vec2 prevD = texture2D(uPrev, dn).rg;
      vec2 prevL = texture2D(uPrev, lf).rg;
      vec2 prevR = texture2D(uPrev, rt).rg;
      float u = prev.r, v = prev.g;
      float uUp = prevU.r, uDn = prevD.r, uLf = prevL.r, uRt = prevR.r;
      float vUp = prevU.g, vDn = prevD.g, vLf = prevL.g, vRt = prevR.g;
      float lapU = uUp + uDn + uLf + uRt - 4.0 * u;
      float lapV = vUp + vDn + vLf + vRt - 4.0 * v;
      // (no normalization: Du absorbs the grid scale, as in the classic form)
      // seed spot on iteration 0: center seed (classic reproduction)
      float seed = 1.0 - smoothstep(0.02, 0.10, length(uv - vec2(0.5, 0.5)));
      if (uIteration < 0.5) {
        u = mix(1.0, 0.15, seed);
        v = mix(0.1, 0.9, seed);
      }
      float uv2 = u * v * v;
      float nu = u + (uDu * lapU - uv2 + uF * (1.0 - u)) * uDt;
      float nv = v + (uDv * lapV + uv2 - (uF + uK) * v) * uDt;
      gl_FragColor = vec4(nu, nv, 0.5, 1.0);
    }
  `;
  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: "varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }",
    fragmentShader: frag,
    depthTest: false, depthWrite: false,
  });
  return material;
}

export class GrayScottGPU {
  /**
   * @param {THREE.WebGLRenderer} renderer
   * @param {number} size ping-pong grid size
   * @param {number} iterations total iterations (default 800)
   * @param {(progress: number) => void} onProgress called once per iteration
   */
  constructor(renderer, size = GRAY_SCOTT_SIZE, iterations = GRAY_SCOTT_ITERATIONS, onProgress = null) {
    this.renderer = renderer;
    this.size = size;
    this.iterations = iterations;
    this.onProgress = onProgress;
    this.ping = null; this.pong = null;
    this.material = makeMaterial(size);
    this.quad = null;
    this.count = 0;
    this.done = false;
    this._lastWrite = null;
  }

  init() {
    const size = this.size;
    const opts = { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false, type: THREE.UnsignedByteType, format: THREE.RGBAFormat };
    this.ping = new THREE.WebGLRenderTarget(size, size, opts);
    this.pong = new THREE.WebGLRenderTarget(size, size, opts);
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.material);
    this.quad.frustumCulled = false;
  }

  render(target) {
    const r = this.renderer;
    r.setRenderTarget(target);
    r.render(this.quad, new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1));
  }

  // One iteration. The seed spot lives in the shader at count === 0.
  // @returns {boolean} true when done
  step() {
    const write = this.count % 2 === 0 ? this.pong : this.ping;
    const read = this.count % 2 === 0 ? this.ping : this.pong;
    this.material.uniforms.uIteration.value = this.count;
    this.material.uniforms.uPrev.value = read.texture;
    this.render(write);
    this.count++;
    this._lastWrite = write;
    if (this.onProgress) this.onProgress(this.count / this.iterations);
    if (this.count >= this.iterations) this.done = true;
    return this.count >= this.iterations;
  }

  // Advance one step with a rAF yield (for the loading loop).
  // @returns {Promise<boolean>} resolves true when done
  async runOne() {
    const done = this.step();
    if (done) this.done = true;
    await new Promise((resolve) => setTimeout(resolve, 0));
    return done;
  }

  // The final V field (used as coral albedo + bump).
  finalTexture() {
    return this._lastWrite ? this._lastWrite.texture : null;
  }

  dispose() {
    this.ping?.dispose(); this.pong?.dispose();
    this.quad?.geometry.dispose(); this.material?.dispose();
  }
}
