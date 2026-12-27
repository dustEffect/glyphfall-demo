// The two scene transitions (voronoiClose, pressureDissolve) as pure GLSL
// composed from the shared chunks; neither cuts nor fades to black.

import * as THREE from 'three';
import { CONFIG } from '../core/config.js';
import { GLSL_MATH, GLSL_HASH } from './glsl/chunks.js';

const TRANSITION_VERTEX = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

// Voronoi cells close one by one: each cell gets a random close time, its
// A-side iris shrinks to nothing, and the shrinking border carries a
// luminous edge. GLSL-only tuning lives in named #defines (contract rule 5).
const VORONOI_FRAGMENT = /* glsl */ `
#define VORONOI_GRID 5.0
#define VORONOI_STAGGER 0.55
#define VORONOI_IRIS 0.75
#define VORONOI_EDGE 0.04
#define VORONOI_GLOW 2.2

uniform sampler2D tA;
uniform sampler2D tB;
uniform float progress;
uniform vec2 resolution;
uniform vec3 uGlowColor;
varying vec2 vUv;

void main() {
  // Square cells regardless of aspect.
  vec2 gridUv = vUv * vec2(resolution.x / resolution.y, 1.0) * VORONOI_GRID;
  vec2 cell = floor(gridUv);
  vec2 local = fract(gridUv) - 0.5;
  // Per-cell close time: cells close one by one across the window.
  float closeAt = hash21(cell);
  float closed = clamp(
    (progress - closeAt * VORONOI_STAGGER) / (1.0 - VORONOI_STAGGER), 0.0, 1.0);
  float iris = VORONOI_IRIS * (1.0 - closed);
  float dist = length(local);
  float mask = smoothstep(iris - VORONOI_EDGE, iris + VORONOI_EDGE, dist);
  vec3 color = mix(texture2D(tA, vUv).rgb, texture2D(tB, vUv).rgb, mask);
  // Luminous edge on the closing border, only while the cell is moving.
  float edge = 1.0 - smoothstep(0.0, VORONOI_EDGE * 1.5, abs(dist - iris));
  float moving = step(0.001, closed) * (1.0 - step(0.999, closed));
  color += uGlowColor * edge * moving * VORONOI_GLOW;
  gl_FragColor = vec4(color, 1.0);
}
`;

// Radial pressure wave from the center: a wavefront carries a luminance-
// weighted reveal (bright pixels reveal earlier) and a pressure distortion
// that samples both A and B. Never a cut, never a fade to black.
const PRESSURE_FRAGMENT = /* glsl */ `
#define PRESSURE_WAVE_MAX 1.45
#define PRESSURE_PAD 0.16
#define PRESSURE_WIDTH 0.16
#define PRESSURE_PUSH 0.035
#define PRESSURE_LUMA_BIAS 0.12
#define PRESSURE_LUMA_MID 0.35
#define PRESSURE_PULSES 2.0
#define PRESSURE_RIPPLE 9.0

uniform sampler2D tA;
uniform sampler2D tB;
uniform float progress;
uniform vec2 resolution;
varying vec2 vUv;

void main() {
  // Aspect-corrected distance and direction from the screen center.
  vec2 centered = (vUv - 0.5) * vec2(resolution.x / resolution.y, 1.0);
  float dist = length(centered);
  vec2 radial = dist > EPSILON ? centered / dist : vec2(0.0);

  // Luminance-weighted reveal carried by the radial wavefront. The wave
  // starts one pad behind the screen so progress 0 is fully A.
  float luma = dot(texture2D(tA, vUv).rgb, vec3(0.2126, 0.7152, 0.0722));
  // Bright pixels reveal earlier: a negative bias pulls their front inward.
  float bias = (PRESSURE_LUMA_MID - luma) * PRESSURE_LUMA_BIAS;
  float wave = progress * (PRESSURE_WAVE_MAX + PRESSURE_PAD) - PRESSURE_PAD;
  // The front uncovers B: reveal is 1 behind the wavefront, 0 ahead of it
  // (T5a fix: the original smoothstep ran the dissolve backwards, ending
  // the window on A and cutting to B at window close).
  float reveal = 1.0 - smoothstep(wave - PRESSURE_WIDTH, wave + PRESSURE_WIDTH,
    dist + bias);

  // Pressure distortion near the wavefront: a rippling push, sampled from
  // opposite sides for A and B so the dissolve shears instead of cutting.
  float front = 1.0 - smoothstep(0.0, PRESSURE_WIDTH * 1.5, abs(dist - wave));
  float ripple = sin(dist * PRESSURE_RIPPLE - progress * TAU * PRESSURE_PULSES);
  vec2 push = radial * front * PRESSURE_PUSH * (0.6 + 0.4 * ripple);
  vec3 colorA = texture2D(tA, vUv + push).rgb;
  vec3 colorB = texture2D(tB, vUv - push * 0.5).rgb;

  gl_FragColor = vec4(mix(colorA, colorB, reveal), 1.0);
}
`;

const TRANSITION_TYPES = ['voronoiClose', 'pressureDissolve'];

/**
 * Creates both blend materials once (the single blend material factory).
 * @param {object} registry Resource registry (disposes the materials).
 * @returns {{material: (type: string) => object|null,
 *   types: string[], setSize: (width: number, height: number) => void}}
 *   material() returns the blend material for a transition id, or null.
 */
export function createTransitions(registry) {
  // One shared resolution vector: both materials read the same buffer size.
  const resolution = new THREE.Vector2(1, 1);
  const materials = {};
  for (const type of TRANSITION_TYPES) {
    const fragment = type === 'voronoiClose'
      ? GLSL_MATH + GLSL_HASH + VORONOI_FRAGMENT
      : GLSL_MATH + PRESSURE_FRAGMENT;
    const uniforms = {
      tA: { value: null },
      tB: { value: null },
      progress: { value: 0 },
      resolution: { value: resolution },
    };
    // The voronoi edge glow is palette-sourced (rule 5): no color literal
    // in the shader, so AD4's "every color from CONFIG.palette" stays true.
    if (type === 'voronoiClose') {
      uniforms.uGlowColor = { value: new THREE.Color(CONFIG.palette.bioluminescence) };
    }
    materials[type] = registry.register(new THREE.ShaderMaterial({
      uniforms,
      vertexShader: TRANSITION_VERTEX,
      fragmentShader: fragment,
      depthTest: false,
      depthWrite: false,
    }));
  }

  /**
   * Updates the resolution uniform shared by both materials.
   * @param {number} width Buffer pixels.
   * @param {number} height Buffer pixels.
   */
  function setSize(width, height) {
    resolution.set(width, height);
  }

  /**
   * Blend material factory.
   * @param {string} type Transition id from the timeline act data.
   * @returns {object|null} The material, or null for an unknown id.
   */
  function material(type) {
    return materials[type] || null;
  }

  return { material, types: TRANSITION_TYPES, setSize };
}