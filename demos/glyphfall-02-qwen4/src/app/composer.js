// Post chain: the act draw (scene or transition mix) renders into an HDR
// half-float target, UnrealBloom (threshold 0.85) blends additively over it,
// and a custom final pass applies ACES (Narkowicz), radial chromatic
// aberration proportional to uKick, vignette, time-varying grain, plus
// scanlines and block glitch gated to uKick > 0.8 or drops (contract), and
// the linear-to-sRGB encode the canvas otherwise never receives.
import * as THREE from "three";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { ShaderPass } from "three/addons/postprocessing/ShaderPass.js";
import { acesChunk, hashChunk } from "../gfx/glsl-chunks.js";

const BLOOM_THRESHOLD = 0.85; // contract: whites must not blow out
const BLOOM_STRENGTH_BASE = 0.45; // strength 0.45..0.70 follows the mid band
const BLOOM_STRENGTH_BAND_GAIN = 0.25;
const BLOOM_RADIUS = 0.4;
const KICK_EFFECT_THRESHOLD = 0.8; // scanlines + glitch gate (contract)
const CA_KICK = 0.0035; // radial chromatic aberration per unit of kick
const CA_HIGH_BAND = 0.002; // the high band widens the aberration
const VIGNETTE_START = 0.45;
const VIGNETTE_END = 0.9;
const VIGNETTE_DEPTH = 0.55;
const GRAIN_AMOUNT = 0.05;
const GRAIN_FPS = 24; // the grain hash re-rolls at this rate
const SCANLINE_AMOUNT = 0.1;
const GLITCH_ROWS = 24;
const GLITCH_SHIFT = 0.035; // max horizontal block shift, uv units

const PASS_VERTEX = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

// Final pass: named GLSL constants (contract rule 5); acesChunk and hashChunk
// are composed from the shared chunks (contract rule 6).
const PASS_FRAGMENT =
  acesChunk +
  hashChunk +
  /* glsl */ `
#define CA_KICK ${CA_KICK}
#define CA_HIGH_BAND ${CA_HIGH_BAND}
#define VIGNETTE_START ${VIGNETTE_START}
#define VIGNETTE_END ${VIGNETTE_END}
#define VIGNETTE_DEPTH ${VIGNETTE_DEPTH}
#define GRAIN_AMOUNT ${GRAIN_AMOUNT}
#define GRAIN_FPS ${GRAIN_FPS}.0 // GLSL needs float literals: uTime * 24 is float*int
#define SCANLINE_AMOUNT ${SCANLINE_AMOUNT}
#define GLITCH_ROWS ${GLITCH_ROWS}.0
#define GLITCH_SHIFT ${GLITCH_SHIFT} // max horizontal block shift, uv units
#define PI 3.141592653589793
#define SIGNAL_COLOR vec3(1.0, 0.0437, 0.0137)

// The final pass writes the canvas through a ShaderMaterial, which three does
// not auto-encode: the linear-to-sRGB display encode happens here, once.
vec3 linearToSRGB(vec3 c) {
  vec3 lo = c * 12.92;
  vec3 hi = 1.055 * pow(max(c, vec3(0.0)), vec3(1.0 / 2.4)) - 0.055;
  return mix(hi, lo, vec3(lessThanEqual(c, vec3(0.0031308))));
}

uniform sampler2D tDiffuse;
uniform float uTime;
uniform float uKick;
uniform float uHigh;
uniform float uEffects;
uniform vec2 uResolution;
varying vec2 vUv;

void main() {
  vec2 centered = vUv - 0.5;
  float radial = length(centered);
  float grainTime = floor(uTime * GRAIN_FPS);
  // Block glitch (gated): whole rows shift sideways.
  float row = floor(vUv.y * GLITCH_ROWS);
  float shift = (hash12(vec2(row, grainTime)) - 0.5) * GLITCH_SHIFT * uEffects;
  vec2 uv = vUv + vec2(shift, 0.0);
  // Radial chromatic aberration proportional to uKick, widened by the high band.
  float aberration = (uKick * CA_KICK + uHigh * CA_HIGH_BAND) * radial;
  vec3 color;
  color.r = texture2D(tDiffuse, uv + centered * aberration).r;
  color.g = texture2D(tDiffuse, uv).g;
  color.b = texture2D(tDiffuse, uv - centered * aberration).b;
  color = acesNarkowicz(color);
  color *= 1.0 - smoothstep(VIGNETTE_START, VIGNETTE_END, radial) * VIGNETTE_DEPTH;
  color += (hash12(uv * uResolution + grainTime) - 0.5) * GRAIN_AMOUNT;
  float scanline = sin(uv.y * uResolution.y * PI) * 0.5 + 0.5;
  color *= 1.0 - scanline * SCANLINE_AMOUNT * uEffects;
  gl_FragColor = vec4(linearToSRGB(color), 1.0);
}
`;

// Per-composer state: created once by createComposer and read by the
// module-level helpers below, so no factory body exceeds the size cap.
function createComposerState(canvas, width, height, drawInto) {
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: false,
    alpha: false,
    powerPreference: "high-performance",
  });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NoToneMapping; // ACES lives in the final pass
  // One reset per frame: info.render then counts every draw of the chain.
  renderer.info.autoReset = false;

  const target = new THREE.WebGLRenderTarget(width, height, {
    type: THREE.HalfFloatType, // HDR (contract)
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    stencilBuffer: false,
  });
  const bloom = new UnrealBloomPass(new THREE.Vector2(width, height), BLOOM_STRENGTH_BASE, BLOOM_RADIUS, BLOOM_THRESHOLD);
  const finalPass = new ShaderPass({
    uniforms: {
      tDiffuse: { value: null },
      uTime: { value: 0 },
      uKick: { value: 0 },
      uHigh: { value: 0 },
      uEffects: { value: 0 },
      uResolution: { value: new THREE.Vector2(width, height) },
    },
    vertexShader: PASS_VERTEX,
    fragmentShader: PASS_FRAGMENT,
  });
  finalPass.renderToScreen = true;
  return { renderer, target, bloom, finalPass, drawInto, midBand: 0, highBand: 0 };
}

/**
 * Renders one frame: reset counters, act draw into the HDR target, bloom
 * blended over it, final pass tone-mapped to the canvas.
 * @param {object} composer per-composer state
 * @param {number} deltaSeconds seconds since the previous frame
 * @param {number} timeSeconds piece time in seconds
 * @param {object} features AudioFeatures (kick, mid, high)
 * @param {boolean} onDrop true while the piece is on a drop bar
 */
function renderComposer(composer, deltaSeconds, timeSeconds, features, onDrop) {
  composer.renderer.info.reset();
  composer.drawInto(composer.renderer, composer.target);
  composer.bloom.strength = BLOOM_STRENGTH_BASE + composer.midBand * BLOOM_STRENGTH_BAND_GAIN;
  composer.bloom.render(composer.renderer, composer.target, composer.target, deltaSeconds);
  composer.finalPass.uniforms.uTime.value = timeSeconds;
  composer.finalPass.uniforms.uKick.value = features.kick;
  composer.finalPass.uniforms.uHigh.value = composer.highBand;
  // Scanlines + glitch only when uKick > 0.8 or on drops (contract).
  composer.finalPass.uniforms.uEffects.value = features.kick > KICK_EFFECT_THRESHOLD || onDrop ? 1 : 0;
  composer.finalPass.render(composer.renderer, composer.target, composer.target, deltaSeconds);
}

/**
 * Reads the mid and high bands into the state, in place.
 * @param {object} composer per-composer state
 * @param {object} features AudioFeatures read in place (mid, high)
 */
function setComposerBands(composer, features) {
  composer.midBand = features.mid;
  composer.highBand = features.high;
}

/**
 * Resizes the HDR target, the bloom and the final pass resolution uniform.
 * @param {object} composer per-composer state
 * @param {number} width buffer width in px
 * @param {number} height buffer height in px
 */
function setComposerSize(composer, width, height) {
  composer.target.setSize(width, height);
  composer.bloom.setSize(width, height);
  composer.finalPass.uniforms.uResolution.value.set(width, height);
}

/**
 * Disposes the target, the passes and the renderer.
 * @param {object} composer per-composer state
 */
function disposeComposer(composer) {
  composer.target.dispose();
  composer.bloom.dispose();
  composer.finalPass.dispose();
  composer.renderer.dispose();
}

/**
 * Creates the renderer and the post chain. drawInto(renderer, target) is the
 * chain's render pass: the app draws the current act (or the transition mix)
 * into the HDR target; bloom and the final pass then run to the canvas.
 * @param {HTMLCanvasElement} canvas the page canvas
 * @param {object} options composer options
 * @param {number} options.width initial buffer width in px
 * @param {number} options.height initial buffer height in px
 * @param {(renderer: object, target: object) => void} options.drawInto act draw callback
 * @returns {{ renderer: object, render: (deltaSeconds: number, timeSeconds: number, features: object, onDrop: boolean) => void, setBands: (features: object) => void, setSize: (width: number, height: number) => void, dispose: () => void }}
 */
export function createComposer(canvas, { width, height, drawInto }) {
  const composer = createComposerState(canvas, width, height, drawInto);
  return {
    renderer: composer.renderer,
    /** Renders one frame: act draw into the HDR target, bloom, final pass. */
    render(deltaSeconds, timeSeconds, features, onDrop) {
      renderComposer(composer, deltaSeconds, timeSeconds, features, onDrop);
    },
    /** @param {object} features AudioFeatures read in place (mid, high) */
    setBands(features) {
      setComposerBands(composer, features);
    },
    /** @param {number} width buffer width in px @param {number} height buffer height in px */
    setSize(width, height) {
      setComposerSize(composer, width, height);
    },
    /** Disposes the target, the passes and the renderer. */
    dispose() {
      disposeComposer(composer);
    },
  };
}