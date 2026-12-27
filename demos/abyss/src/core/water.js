// Pure water-column optics: the Beer-Lambert water tint as a function of
// depth, shared by the descent GLSL model and the reef background/fog.

import { CONFIG } from './config.js';

/**
 * Parses '#rrggbb' to linear-light rgb via the sRGB transfer (IEC 61966-2-1).
 * Local on purpose: core sits below assets in the dependency graph and may
 * not import from it.
 */
function hexToLinearRgb(hex) {
  const int = Number.parseInt(hex.slice(1), 16);
  const channels = [((int >> 16) & 255) / 255, ((int >> 8) & 255) / 255, (int & 255) / 255];
  return channels.map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
}

// Palette parsed once at module load (module scope, never per frame).
const surface = hexToLinearRgb(CONFIG.palette.surface);
const mid = hexToLinearRgb(CONFIG.palette.abyssMid);
const abyss = hexToLinearRgb(CONFIG.palette.abyss);
const [absorbR, absorbG, absorbB] = CONFIG.water.absorption;

/** Smoothstep on [0,1] (mirrors the GLSL smoothstep used by the descent). */
function smooth01(t) {
  const clamped = Math.min(Math.max(t, 0), 1);
  return clamped * clamped * (3 - 2 * clamped);
}

/**
 * Water tint at a depth, in linear-light rgb. Mirrors the act-1 descent
 * shader: surface -> mid -> abyss ramp (same stops), per-channel Beer-Lambert
 * absorption, then fog in-scattering that keeps deep water off pure black.
 * Mutates `out` in place (zero allocations per call).
 * @param {number} depth Metres below the surface.
 * @param {{r: number, g: number, b: number}} out Output color, mutated in place.
 * @returns {{r: number, g: number, b: number}} The same `out` object.
 */
export function waterTintAtDepth(depth, out) {
  const depth01 = depth / CONFIG.water.maxDepth;
  const toMid = smooth01(depth01 / 0.5);
  const toAbyss = smooth01((depth01 - 0.4) / 0.6);
  let r = surface[0] + (mid[0] - surface[0]) * toMid;
  let g = surface[1] + (mid[1] - surface[1]) * toMid;
  let b = surface[2] + (mid[2] - surface[2]) * toMid;
  r = r + (abyss[0] - r) * toAbyss;
  g = g + (abyss[1] - g) * toAbyss;
  b = b + (abyss[2] - b) * toAbyss;
  // Beer-Lambert attenuation per channel (R decays fastest).
  r *= Math.exp(-depth * absorbR);
  g *= Math.exp(-depth * absorbG);
  b *= Math.exp(-depth * absorbB);
  // In-scattering fog toward mid water (descent shader FOG_MIX 0.5).
  const fog = (1 - Math.exp(-depth * CONFIG.water.fogDensity)) * 0.5;
  out.r = r + (mid[0] - r) * fog;
  out.g = g + (mid[1] - g) * fog;
  out.b = b + (mid[2] - b) * fog;
  return out;
}