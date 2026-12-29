// Descent scene (act 1): water column + marine snow descending.
// Continuous scene: DESCEND from bright surface to abyss.
import * as THREE from "three";
import { makeWaterColumn } from "./sceneUtils.js";
import { buildParticlesGeometry, buildParticleMaterial } from "../gfx/particles.js";
import { PALETTE, COUNTS } from "../config.js";

export function createDescentScene() {
  const scene = new THREE.Scene();
  const state = { snow: null, bg: null };
  let ctxRef = null;

  async function init(ctx) {
    const bg = makeWaterColumn({
      surface: PALETTE.surfaceLight, abyss: PALETTE.abyss, abyssMid: PALETTE.abyssMid,
      caustics: 0.55,
    });
    scene.add(bg);
    ctx.resources.add(bg.geometry, "descent bg geometry");
    ctx.resources.add(bg.material, "descent bg material");
    state.bg = bg;

    const count = Math.min(COUNTS.snowParticles, 80000);
    const geo = buildParticlesGeometry(count, ctx.rng);
    const mat = buildParticleMaterial({ size: 1.4, color: "#cfeeff", scroll: 0.7 });
    ctx.resources.add(geo, "descent snow geometry");
    ctx.resources.add(mat, "descent snow material");
    const snow = new THREE.Points(geo, mat);
    snow.frustumCulled = false;
    snow.renderOrder = 5;
    if (globalThis.__HIDE_DESCENT_SNOW__ !== true) scene.add(snow);
    state.snow = snow;
    return state;
  }

  function update(frame) {
    state.bg.material.uniforms.uTime.value = frame.time;
    state.bg.material.uniforms.uKick.value = frame.features.kick;
    state.bg.material.uniforms.uDepth.value = frame.cameraDepth;
    state.bg.material.uniforms.uBands.value.set(frame.features.low, frame.features.mid, frame.features.high);
    if (state.snow) {
      state.snow.material.uniforms.uTime.value = frame.time;
      state.snow.material.uniforms.uKick.value = frame.features.kick;
      state.snow.material.uniforms.uBands.value.set(frame.features.low, frame.features.mid, frame.features.high);
    }
  }

  function render(renderer, target) {
    renderer.setRenderTarget(target ?? null);
    renderer.render(scene, ctxRef.camera);
  }

  function resize(w, h) {
    if (state.snow) state.snow.material.uniforms.uResolution.value.set(w, h);
  }

  function dispose() {
    scene.remove(state.bg);
    if (state.snow) scene.remove(state.snow);
  }

  return { id: "descent", scene, async init(ctx) { ctxRef = ctx; return init(ctx); }, update, render, resize, dispose };
}
