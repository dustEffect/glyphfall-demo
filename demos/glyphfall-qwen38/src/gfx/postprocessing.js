/**
 * The post-processing chain for the final frame (contract post rule):
 * HDR HalfFloat render targets, then UnrealBloomPass (threshold ~0.85,
 * strength 0.5, radius 0.4) and the final custom ShaderPass (ACES
 * Narkowicz, radial chromatic aberration proportional to uKick,
 * vignette, time-variable-hash film grain, and scanlines + glitch block
 * displacement ONLY when uKick > 0.8 and on a drop bar).
 *
 * The scene contract owns its own render, so the chain's render pass is
 * the scene: every scene draws into the composer's read buffer, then
 * UnrealBloomPass adds the bloom into that same buffer in place
 * (needsSwap false by construction) and the final pass leaves it to the
 * canvas. THREE is injected; this module never imports audio or scenes.
 */
import {
  BLOOM_BAND_SPAN,
  BLOOM_RADIUS,
  BLOOM_STRENGTH,
  BLOOM_STRENGTH_MAX,
  BLOOM_STRENGTH_MIN,
  BLOOM_THRESHOLD,
  GLITCH_KICK_THRESHOLD,
} from '../core/config.js';
import { aces, hash } from './glsl.js';

/**
 * The JS mirror of the final pass's glitch gate, `step(
 * GLITCH_KICK_THRESHOLD, uKick) * uDrop`, so node:test pins the threshold
 * semantics the GLSL cannot be unit-tested for.
 *
 * @param {number} kick The shared uKick envelope value in [0, 1]
 * @param {number} drop 1 on a drop bar, 0 otherwise
 * @returns {boolean} True when scanlines + glitch displacement run
 */
export function glitchGateActive(kick, drop) {
  return kick >= GLITCH_KICK_THRESHOLD && drop > 0;
}

/**
 * The band-driven bloom strength (contract audio rule: the high band
 * drives the bloom intensity): the neutral BLOOM_STRENGTH at band 0.5,
 * pulled by BLOOM_BAND_SPAN as the band climbs, clamped to the
 * contract's 0.4-0.7 range. Pure, so node:test pins the range the GLSL
 * side cannot be unit-tested for.
 *
 * @param {number} high The auto-gained high band in [0, 1]
 * @returns {number} Bloom strength in [BLOOM_STRENGTH_MIN, BLOOM_STRENGTH_MAX]
 */
export function bloomStrengthForBand(high) {
  const strength = BLOOM_STRENGTH + (high - 0.5) * BLOOM_BAND_SPAN;
  return Math.min(BLOOM_STRENGTH_MAX, Math.max(BLOOM_STRENGTH_MIN, strength));
}

const finalVert = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

// The final pass's tuning constants are named here (contract rule 5): the
// config module is frozen for this ticket, so the pass owns its look.
const finalFrag = /* glsl */ `
uniform sampler2D tDiffuse;
uniform vec2 uResolution;
uniform float uTime;
uniform float uKick;
uniform float uDrop;
varying vec2 vUv;

${hash}
${aces}

const float ABERRATION_KICK = 0.004;
const float ABERRATION_FALL_OFF = 1.0;
const float VIGNETTE_START = 0.45;
const float VIGNETTE_END = 0.75;
const float VIGNETTE_AMOUNT = 0.35;
const float GRAIN_AMOUNT = 0.035;
const float GRAIN_RATE = 24.0;
const float GRAIN_SALT_A = 91.7;
const float GRAIN_SALT_B = 47.3;
const float GLITCH_ROWS = 24.0;
const float GLITCH_MAX_SHIFT = 0.05;
const float GLITCH_Y_SHIFT = 0.008;
const float GLITCH_ROW_CHANCE = 0.4;
const float GLITCH_SEED_B = 19.0;
const float GLITCH_SEED_C = 37.0;
const float SCANLINE_SPACING = 3.0;
const float SCANLINE_AMOUNT = 0.06;
const float SCANLINE_HALF_PERIOD = 3.14159265359;
const float GLITCH_KICK_THRESHOLD = ${GLITCH_KICK_THRESHOLD};

void main() {
  vec2 uv = vUv;
  float scanline = 0.0;
  // Scanlines and glitch: only when uKick > threshold and on a drop bar.
  float gate = step(GLITCH_KICK_THRESHOLD, uKick) * uDrop;
  if (gate > 0.5) {
    float row = floor(uv.y * GLITCH_ROWS);
    float tick = floor(uTime * GRAIN_RATE);
    float rowChoice = hash(vec2(row, tick));
    uv = fract(uv + vec2(
      (rowChoice - 0.5) * GLITCH_MAX_SHIFT * uKick * step(1.0 - GLITCH_ROW_CHANCE, rowChoice),
      (hash(vec2(row, tick + GLITCH_SEED_B)) - 0.5) * GLITCH_Y_SHIFT * uKick
        * step(0.92, hash(vec2(row, tick + GLITCH_SEED_C)))
    ));
    scanline = 0.5 + 0.5 * sin(SCANLINE_HALF_PERIOD * (uv.y * uResolution.y / SCANLINE_SPACING));
  }

  vec2 centered = uv - 0.5;
  float radius = length(centered);

  // Radial chromatic aberration, proportional to the shared uKick.
  float shift = ABERRATION_KICK * uKick * radius * radius * ABERRATION_FALL_OFF;
  vec3 color;
  color.r = texture2D(tDiffuse, uv + centered * shift).r;
  color.g = texture2D(tDiffuse, uv).g;
  color.b = texture2D(tDiffuse, uv - centered * shift).b;

  if (scanline > 0.0) {
    color *= 1.0 - SCANLINE_AMOUNT * scanline;
  }

  // Film grain: a hash that changes with both the pixel and the time.
  float grain = hash(floor(uv * uResolution) + vec2(floor(uTime * GRAIN_RATE) * GRAIN_SALT_A, floor(uTime * GRAIN_RATE) * GRAIN_SALT_B));
  color += (grain - 0.5) * GRAIN_AMOUNT;

  // Vignette toward the corners, then the filmic curve.
  float vignette = 1.0 - VIGNETTE_AMOUNT * smoothstep(VIGNETTE_START, VIGNETTE_END, radius);
  gl_FragColor = vec4(aces(color * vignette), 1.0);
}
`;

// The bloom pass at the config's neutral strength (setHighBand drives
// it per frame inside the contract's 0.4-0.7 range).
function buildBloomPass(THREE, UnrealBloomPass) {
  return new UnrealBloomPass(
    new THREE.Vector2(1, 1),
    BLOOM_STRENGTH,
    BLOOM_RADIUS,
    BLOOM_THRESHOLD,
  );
}

// The final pass: the grain/scanline/glitch stage to the canvas.
function buildFinalPass(THREE, ShaderPass) {
  return new ShaderPass({
    name: 'glyphfall-final-pass',
    uniforms: {
      tDiffuse: { value: null },
      uResolution: { value: new THREE.Vector2(1, 1) },
      uTime: { value: 0 },
      uKick: { value: 0 },
      uDrop: { value: 0 },
    },
    vertexShader: finalVert,
    fragmentShader: finalFrag,
  });
}

/**
 * Create the post chain.
 *
 * @param {object} THREE The injected three.js namespace (Vector2)
 * @param {object} renderer The WebGL2 renderer
 * @returns {Promise<{{
 *   readBuffer: () => object,
 *   render: (deltaTime: number) => void,
 *   setHighBand: (high: number) => void,
 *   resize: (width: number, height: number) => void,
 *   uniforms: object,
 *   dispose: () => void,
 * }}>} readBuffer() is the target every scene renders into (the chain's
 *   render pass); render(deltaTimeSeconds) runs bloom and the final pass
 *   to the canvas; resize takes drawing-buffer pixels and updates every
 *   target and the resolution uniform; setHighBand(high) is fed the
 *   auto-gained high band once per frame (band-driven bloom intensity,
 *   contract audio rule) and keeps the pass inside the contract's
 *   0.4-0.7 strength range. The three addons load lazily so
 *   the pure glitchGateActive mirror stays importable under node:test.
 */
export async function createPostChain(THREE, renderer) {
  const [{ EffectComposer }, { ShaderPass }, { UnrealBloomPass }] = await Promise.all([
    import('three/addons/postprocessing/EffectComposer.js'),
    import('three/addons/postprocessing/ShaderPass.js'),
    import('three/addons/postprocessing/UnrealBloomPass.js'),
  ]);
  const composer = new EffectComposer(renderer);
  // The composer is driven in raw drawing-buffer pixels, not CSS size.
  composer.setPixelRatio(1);
  const bloomPass = buildBloomPass(THREE, UnrealBloomPass);
  const finalPass = buildFinalPass(THREE, ShaderPass);
  composer.addPass(bloomPass);
  composer.addPass(finalPass);
  return {
    readBuffer: () => composer.readBuffer,
    render: (deltaTime) => composer.render(deltaTime),
    setHighBand: (high) => {
      bloomPass.strength = bloomStrengthForBand(high);
    },
    resize: (width, height) => {
      composer.setSize(width, height);
      finalPass.uniforms.uResolution.value.set(width, height);
    },
    uniforms: finalPass.uniforms,
    dispose: () => {
      composer.dispose();
      bloomPass.dispose();
      finalPass.dispose();
    },
  };
}
