// Postfx chain: bloom over the HDR target, then the custom final pass
// (ACES/CA/vignette/grain/scanlines+glitch) into the UnsignedByte output.

import * as THREE from 'three';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { CONFIG } from '../core/config.js';
import { GLSL_MATH, GLSL_HASH, GLSL_ACES } from './glsl/chunks.js';

const FINAL_VERTEX = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

// Effect order per the contract list. The glitch block shift must precede
// the channel taps (it moves WHERE pixels are sampled), everything after
// ACES follows the listed order exactly.
const FINAL_FRAGMENT = /* glsl */ `
#define CA_MAX 0.006
#define VIGNETTE_INNER 0.45
#define VIGNETTE_SPAN 0.55
#define VIGNETTE_STRENGTH 0.42
#define GRAIN_AMOUNT 0.05
#define GRAIN_TIME_R 61.7
#define GRAIN_TIME_G 43.1
#define SCANLINE_AMOUNT 0.12
#define GLITCH_BLOCKS 24.0
#define GLITCH_THRESHOLD 0.75
#define GLITCH_SHIFT 0.08
#define GLITCH_TIME_STEP 24.0

uniform sampler2D uInput;
uniform float uKick;
uniform float uDrop;   // 1 on drop bars, 0 otherwise
uniform float uTime;
uniform vec2 uResolution;
varying vec2 vUv;

void main() {
  vec2 uv = vUv;
  // Scanlines + horizontal block glitch: ONLY on drops with a strong kick.
  float glitchActive = step(0.8, uKick) * step(0.5, uDrop);
  if (glitchActive > 0.5) {
    float timeBlock = floor(uTime * GLITCH_TIME_STEP);
    float block = floor(uv.y * GLITCH_BLOCKS);
    float pick = hash21(vec2(block, timeBlock));
    float shift = hash21(vec2(block * 1.7, timeBlock));
    uv.x += step(GLITCH_THRESHOLD, pick) * (shift - 0.5) * GLITCH_SHIFT;
  }

  // Radial chromatic aberration proportional to uKick.
  vec2 radial = uv - 0.5;
  float ca = CA_MAX * uKick;
  vec3 color;
  color.r = texture2D(uInput, uv + radial * ca).r;
  color.g = texture2D(uInput, uv).g;
  color.b = texture2D(uInput, uv - radial * ca).b;

  // ACES right after bloom: whites cannot blow out (contract).
  color = acesFilm(color);

  // Vignette.
  float vignette = smoothstep(VIGNETTE_INNER, VIGNETTE_INNER + VIGNETTE_SPAN,
    length(radial));
  color *= 1.0 - vignette * VIGNETTE_STRENGTH;

  // Film grain, hash varying in time.
  float grain = hash21(uv * uResolution
    + vec2(uTime * GRAIN_TIME_R, uTime * GRAIN_TIME_G)) - 0.5;
  color += grain * GRAIN_AMOUNT;

  // Scanlines on the same drop gate as the glitch.
  float scanline = 0.5 + 0.5 * sin(uv.y * uResolution.y * PI);
  color *= 1.0 - glitchActive * SCANLINE_AMOUNT * scanline;

  gl_FragColor = vec4(max(color, 0.0), 1.0);
}
`;

/**
 * Creates the postfx chain over the shared target set.
 * @param {object} deps {registry, targets}.
 * @param {object} deps.registry Resource registry (disposes pass resources).
 * @param {object} deps.targets Target set from gfx/targets.js.
 * @returns {{render: (renderer: object, kick: number, drop: number,
 *   time: number, low: number) => void,
 *   setSize: (width: number, height: number) => void}}
 *   render() consumes targets.scene (scene or blended transition) and leaves
 *   the finished image in targets.output.
 */
export function createPostfx({ registry, targets }) {
  // Initial size is a placeholder; setSize() rebuilds the mip chain.
  const bloom = new UnrealBloomPass(
    new THREE.Vector2(256, 256),
    CONFIG.postfx.bloomStrengthBase,
    CONFIG.postfx.bloomRadius,
    CONFIG.postfx.bloomThreshold,
  );
  registry.register(bloom); // UnrealBloomPass.dispose() frees its targets

  const finalMaterial = registry.register(new THREE.ShaderMaterial({
    uniforms: {
      uInput: { value: null },
      uKick: { value: 0 },
      uDrop: { value: 0 },
      uTime: { value: 0 },
      uResolution: { value: new THREE.Vector2(1, 1) },
    },
    vertexShader: FINAL_VERTEX,
    fragmentShader: GLSL_MATH + GLSL_HASH + GLSL_ACES + FINAL_FRAGMENT,
    depthTest: false,
    depthWrite: false,
  }));
  const finalScene = new THREE.Scene();
  const finalCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const finalQuad = new THREE.Mesh(
    registry.register(new THREE.PlaneGeometry(2, 2)),
    finalMaterial,
  );
  finalQuad.frustumCulled = false;
  finalScene.add(finalQuad);

  /**
   * Runs the chain for one frame. All arguments are scalars: the uniform
   * objects are preallocated, nothing allocates per frame (contract).
   * @param {THREE.WebGLRenderer} renderer The three renderer.
   * @param {number} kick uKick envelope value (0..1+).
   * @param {number} drop 1 when the current bar is a drop, else 0.
   * @param {number} time Timeline seconds (grain/glitch animation).
   * @param {number} low features.low (0..1), modulates bloom strength.
   */
  function render(renderer, kick, drop, time, low) {
    const sceneTarget = targets.scene;
    // Bloom reads the scene target and blends additively over it, so after
    // this call the target holds scene + bloom (r170 UnrealBloomPass).
    bloom.strength = CONFIG.postfx.bloomStrengthBase
      + low * CONFIG.postfx.bloomStrengthRange;
    bloom.render(renderer, null, sceneTarget, 0, false);

    // Final pass into the 8-bit output target (D9/D17).
    finalMaterial.uniforms.uInput.value = sceneTarget.texture;
    finalMaterial.uniforms.uKick.value = kick;
    finalMaterial.uniforms.uDrop.value = drop;
    finalMaterial.uniforms.uTime.value = time;
    renderer.setRenderTarget(targets.output);
    renderer.render(finalScene, finalCamera);
  }

  /**
   * Updates bloom mip sizes and the final-pass resolution uniform.
   * @param {number} width Buffer pixels.
   * @param {number} height Buffer pixels.
   */
  function setSize(width, height) {
    bloom.setSize(width, height);
    finalMaterial.uniforms.uResolution.value.set(width, height);
  }

  return { render, setSize };
}