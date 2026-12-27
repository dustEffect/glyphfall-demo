// Act 1 "descida": full-screen procedural deep-water column (gradient,
// Beer-Lambert absorption, god rays) with the shared snow and slow descent.

import * as THREE from 'three';
import { CONFIG } from '../core/config.js';
import { actByScene } from '../core/timeline.js';
import { GLSL_MATH, GLSL_HASH, GLSL_NOISE } from '../gfx/glsl/chunks.js';

const DESCENT_VERTEX = /* glsl */ `
varying vec2 vNdc;
void main() {
  vNdc = position.xy;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

// All tuning constants are named (contract rule 5); depths, absorption and
// fov arrive as uniforms from CONFIG, so nothing numeric hides in the body.
const DESCENT_FRAGMENT = /* glsl */ `
#define RAMP_MID_END 0.5
#define RAMP_ABYSS_START 0.4
#define FOG_MIX 0.5
#define COARSE_SCROLL_TIME 0.01
#define COARSE_SCROLL_DEPTH 0.05
#define FINE_SCROLL_TIME 0.03
#define FINE_SCROLL_DEPTH 0.11
#define FINE_SCALE 2.7
#define COARSE_AMOUNT 0.3
#define FINE_AMOUNT 0.15
#define GLOW_FALLOFF 0.6
#define GODRAY_SHAFT_SCALE 2.6
#define GODRAY_SHAFT_DRIFT 0.05
#define GODRAY_SHAFT_TIME 0.03
#define GODRAY_WAVE_SCALE 5.0
#define GODRAY_WAVE_SPEED 0.9
#define GODRAY_WAVE_WARP 4.0
#define GODRAY_RIDGE 3.0

uniform float uTime;          // seconds
uniform float uCameraDepth;   // metres below the surface
uniform float uMaxDepth;      // metres mapped to full darkness
uniform float uColumnReach;   // extra metres oblique rays cross
uniform vec3 uAbsorption;     // Beer-Lambert per channel: R decays fastest
uniform float uFogDensity;    // 1/metres
uniform vec3 uSurfaceColor;   // surface light tint (linear)
uniform vec3 uMidColor;       // mid-water tint (linear)
uniform vec3 uAbyssColor;     // deep abyss tint (linear)
uniform float uNoiseScale;
uniform float uGlowDecay;     // 1/metres
uniform float uGlowStrength;
uniform float uGodRayStrength;
uniform float uGodRayDepthFalloff;
uniform float uTanHalfFov;
uniform float uAspect;

varying vec2 vNdc;

void main() {
  // View ray through this pixel; the camera looks straight down (-Y world).
  vec3 viewRay = normalize(vec3(
    vNdc.x * uTanHalfFov * uAspect,
    vNdc.y * uTanHalfFov,
    -1.0));
  // Oblique rays cross more water: effective depth grows with ray length.
  float pixelDepth = uCameraDepth + uColumnReach * length(viewRay);
  float depth01 = clamp(pixelDepth / uMaxDepth, 0.0, 1.0);

  // Vertical ramp: surface light tint -> mid water -> abyss.
  vec3 water = mix(uSurfaceColor, uMidColor, smoothstep(0.0, RAMP_MID_END, depth01));
  water = mix(water, uAbyssColor, smoothstep(RAMP_ABYSS_START, 1.0, depth01));

  // Beer-Lambert attenuation per channel and in-scattering fog feel.
  water *= exp(-pixelDepth * uAbsorption);
  float fog = 1.0 - exp(-pixelDepth * uFogDensity);
  water = mix(water, uMidColor, fog * FOG_MIX);

  // Two drifting fbm layers: the column modulates and scrolls as we descend.
  float coarse = fbm2(vNdc * uNoiseScale
    + vec2(uTime * COARSE_SCROLL_TIME, uCameraDepth * COARSE_SCROLL_DEPTH)) - 0.5;
  float fine = fbm2(vNdc * uNoiseScale * FINE_SCALE
    - vec2(uTime * FINE_SCROLL_TIME, uCameraDepth * FINE_SCROLL_DEPTH)) - 0.5;
  water *= 1.0 + coarse * COARSE_AMOUNT + fine * FINE_AMOUNT;

  // Surface glow from above, fading quickly with depth.
  float glow = exp(-uCameraDepth * uGlowDecay) * (1.0 - GLOW_FALLOFF * length(vNdc));
  water += uSurfaceColor * max(glow, 0.0) * uGlowStrength;

  // God rays: ridged shafts from the surface, modulated by wave interference
  // and fading much faster with depth than the ambient glow.
  float shafts = fbm2(vec2(vNdc.x * uNoiseScale * GODRAY_SHAFT_SCALE
    + uCameraDepth * GODRAY_SHAFT_DRIFT, uTime * GODRAY_SHAFT_TIME));
  shafts = pow(max(shafts, 0.0), GODRAY_RIDGE);
  float waveWarp = fbm2(vNdc * 2.0 + uTime * 0.1) * GODRAY_WAVE_WARP;
  float waves = 0.5 + 0.5 * sin(vNdc.x * uNoiseScale * GODRAY_WAVE_SCALE
    + uTime * GODRAY_WAVE_SPEED + waveWarp);
  float rayFalloff = exp(-uCameraDepth * uGlowDecay * uGodRayDepthFalloff);
  water += uSurfaceColor * shafts * waves * rayFalloff * uGodRayStrength;

  gl_FragColor = vec4(max(water, 0.0), 1.0);
}
`;

/**
 * Builds the water-column shader material from the act's camera data.
 * @param {object} act Timeline act entry (cameraPath.fovFrom seeds the fov).
 * @returns {THREE.ShaderMaterial} The material (caller registers it).
 */
function buildMaterial(act) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uCameraDepth: { value: 0 },
      uMaxDepth: { value: CONFIG.water.maxDepth },
      uColumnReach: { value: CONFIG.water.columnReach },
      uAbsorption: { value: new THREE.Vector3(...CONFIG.water.absorption) },
      uFogDensity: { value: CONFIG.water.fogDensity },
      uSurfaceColor: { value: new THREE.Color(CONFIG.palette.surface) },
      uMidColor: { value: new THREE.Color(CONFIG.palette.abyssMid) },
      uAbyssColor: { value: new THREE.Color(CONFIG.palette.abyss) },
      uNoiseScale: { value: CONFIG.water.noiseScale },
      uGlowDecay: { value: CONFIG.water.glowDecay },
      uGlowStrength: { value: CONFIG.water.glowStrength },
      uGodRayStrength: { value: CONFIG.water.godRays.strength },
      uGodRayDepthFalloff: { value: CONFIG.water.godRays.depthFalloff },
      uTanHalfFov: {
        value: Math.tan(THREE.MathUtils.degToRad(act.cameraPath.fovFrom) * 0.5),
      },
      uAspect: { value: 1 },
    },
    vertexShader: DESCENT_VERTEX,
    fragmentShader: GLSL_MATH + GLSL_HASH + GLSL_NOISE + DESCENT_FRAGMENT,
    depthTest: false,
    depthWrite: false,
  });
}

/**
 * Creates the descent scene (contract: id, init, update, render, resize,
 * dispose).
 * @returns {object} The scene instance.
 */
export function createDescentScene() {
  let scene = null;
  let camera = null;
  let quad = null;
  let material = null;
  let sceneCtx = null;

  /** Scales the camera-attached quad to cover the frustum at its distance. */
  function fitQuadToFrustum() {
    const halfHeight = Math.tan(THREE.MathUtils.degToRad(camera.fov) * 0.5);
    quad.scale.set(halfHeight * camera.aspect, halfHeight, 1);
  }

  return {
    id: 'descent',

    /**
     * Builds scene, camera and the water-column quad.
     * @param {object} ctx Scene context { config, rng, registry, uKick, ... }.
     */
    init(ctx) {
      sceneCtx = ctx;
      const act = actByScene('descent');
      scene = new THREE.Scene();
      camera = new THREE.PerspectiveCamera(
        act.cameraPath.fovFrom, 1, CONFIG.camera.near, CONFIG.camera.far,
      );
      ctx.camera = camera; // the director places it (T6)
      scene.add(camera);

      material = ctx.registry.register(buildMaterial(act));
      quad = new THREE.Mesh(
        ctx.registry.register(new THREE.PlaneGeometry(2, 2)),
        material,
      );
      quad.position.z = -1; // camera-attached: real matrix pipeline, fullscreen
      quad.frustumCulled = false;
      camera.add(quad);
    },

    /**
     * Advances the column uniforms; the camera depth is director-owned
     * (T6), so the column reads the camera's real depth.
     * @param {object} frame Frame context; reads frame.t (seconds).
     */
    update(frame) {
      material.uniforms.uTime.value = frame.t;
      material.uniforms.uCameraDepth.value = -camera.position.y;
      // The shared snow advances with the descent (decision D8).
      if (sceneCtx.snow) sceneCtx.snow.update(frame);
    },

    /**
     * Draws the water column into the given HDR target (scene contract).
     * The director owns the fov curve (T6), so the camera-attached quad and
     * the ray uniforms are refit to the current projection here, after the
     * director has placed the camera.
     * @param {THREE.WebGLRenderer} renderer The three renderer.
     * @param {THREE.WebGLRenderTarget} target HDR scene target.
     */
    render(renderer, target) {
      fitQuadToFrustum();
      material.uniforms.uTanHalfFov.value =
        Math.tan(THREE.MathUtils.degToRad(camera.fov) * 0.5);
      material.uniforms.uAspect.value = camera.aspect;
      renderer.setRenderTarget(target);
      renderer.render(scene, camera);
      // Snow draws over the column into the same target (no clear).
      if (sceneCtx.snow) sceneCtx.snow.render(renderer, target, camera);
    },

    /**
     * Updates camera aspect and the ray uniforms.
     * @param {number} width CSS pixels.
     * @param {number} height CSS pixels.
     */
    resize(width, height) {
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
      material.uniforms.uAspect.value = camera.aspect;
      material.uniforms.uTanHalfFov.value =
        Math.tan(THREE.MathUtils.degToRad(camera.fov) * 0.5);
      fitQuadToFrustum();
    },

    /** Geometry/material live in the registry; nothing else to free here. */
    dispose() {
      scene = null;
      camera = null;
      quad = null;
      material = null;
      sceneCtx = null;
    },
  };
}