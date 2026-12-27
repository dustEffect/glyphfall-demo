// Act 2 scene-local setup: the presentation constants (single source, the
// scene module re-exports the tested ones), the orbit-trap palette texture,
// the raymarch uniform map and the fullscreen-quad material.

import { PALETTE } from "../config.js";
import { buildCosinePaletteLut, PALETTE_LUT_SIZE } from "../assets/palette.js";
import { QUAD_VERTEX } from "./act2-shaders.js";

/** Spec morph: power 8 at the drop, eased down to 3.2 by the act end. */
export const POWER_START = 8;
export const POWER_END = 3.2;
/** Fly-in: dolly from far to just outside the bulb while the FOV widens. */
export const CAMERA_DISTANCE_START = 3.6;
export const CAMERA_DISTANCE_END = 1.2;
export const CAMERA_FOV_START = 42; // degrees
export const CAMERA_FOV_END = 78; // degrees

// Slightly off the fractal's Z axis so the dive shows parallax.
const CAMERA_AXIS = [0.35, 0.25, 1.0];
const CAMERA_AXIS_LENGTH = Math.hypot(...CAMERA_AXIS);
/** Unit camera axis for the fly-in dolly (shared by uniforms and update). */
export const CAMERA_AXIS_UNIT = CAMERA_AXIS.map((value) => value / CAMERA_AXIS_LENGTH);
/** Render target scale: spec half resolution plus bilinear upsample. */
export const RENDER_SCALE = 0.5;
/** World units of camera shake at full kick. */
export const KICK_SHAKE = 0.02;
/** Shake frequencies in rad/s, incommensurate so the shake never loops. */
export const SHAKE_FREQUENCIES = [31.0, 41.0, 47.0];

/**
 * Wraps the shared orbit-trap palette LUT (assets/palette.js) as an sRGB
 * DataTexture so three decodes it to linear light on sample.
 * @param {object} THREE three.js module namespace
 * @returns {object} the palette texture
 */
export function createPaletteTexture(THREE) {
  const lut = buildCosinePaletteLut(PALETTE_LUT_SIZE);
  const rgba = new Uint8Array(PALETTE_LUT_SIZE * 4);
  for (let i = 0; i < PALETTE_LUT_SIZE; i += 1) {
    rgba[i * 4] = lut[i * 3];
    rgba[i * 4 + 1] = lut[i * 3 + 1];
    rgba[i * 4 + 2] = lut[i * 3 + 2];
    rgba[i * 4 + 3] = 255;
  }
  const texture = new THREE.DataTexture(rgba, PALETTE_LUT_SIZE, 1, THREE.RGBAFormat);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

/**
 * Builds the raymarch uniform map. Palette colors go in as sRGB hex from
 * config; THREE.Color converts them to the linear working space.
 * @param {object} THREE three.js module namespace
 * @param {object} paletteTexture orbit-trap LUT texture
 * @returns {object} uniforms for the raymarch material
 */
export function createUniforms(THREE, paletteTexture) {
  return {
    uCamPos: {
      value: new THREE.Vector3(CAMERA_AXIS_UNIT[0], CAMERA_AXIS_UNIT[1], CAMERA_AXIS_UNIT[2]).multiplyScalar(CAMERA_DISTANCE_START),
    },
    uCamTarget: { value: new THREE.Vector3(0, 0, 0) },
    uFovTan: { value: Math.tan((CAMERA_FOV_START * Math.PI) / 360) },
    uAspect: { value: 1 },
    uPower: { value: POWER_START },
    uTime: { value: 0 },
    uPalette: { value: paletteTexture },
    uBackdrop: { value: new THREE.Color(PALETTE.ink) },
    uHalo: { value: new THREE.Color(PALETTE.gold) },
  };
}

/**
 * Fullscreen-quad material, shared by the raymarch and upsample passes.
 * @param {object} THREE three.js module namespace
 * @param {object} uniforms the pass uniforms
 * @param {string} fragmentShader GLSL fragment source
 * @returns {object} the shader material
 */
export function createQuadMaterial(THREE, uniforms, fragmentShader) {
  return new THREE.ShaderMaterial({
    uniforms,
    vertexShader: QUAD_VERTEX,
    fragmentShader,
    depthTest: false,
    depthWrite: false,
  });
}