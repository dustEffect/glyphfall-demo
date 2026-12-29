// Reef scene (act 2): kelp forest + coral rocks (Gray-Scott) + fish school.
import * as THREE from "three";
import { makeWaterColumn, makeGroundPlane } from "./sceneUtils.js";
import { buildKelpGeometry, buildFishGeometry } from "../gfx/geometry.js";
import { GrayScottGPU } from "../gfx/grayScottGPU.js";
import { PALETTE, COUNTS } from "../config.js";
import { kelpVert, kelpFrag, fishVert, fishFrag, coralVert, coralFrag } from "./reefShaders.js";

const KELP_INSTANCES = COUNTS.kelp; // full spec count (3000)
const FISH_INSTANCES = COUNTS.fish;
const ROCK_INSTANCES = 28;
const FISHERY_HINT = 46; // school radius (units)

export function createReefScene() {
  const scene = new THREE.Scene();
  let ctxRef = null;
  const state = { kelp: null, kelpMat: null, fish: null, fishMat: null, coral: null, coralMat: null, grayScott: null, bg: null, centroid: new THREE.Vector3(0, 4, 0), centroidTarget: new THREE.Vector3(0, 4, 0) };

  // per-instance attributes, computed on CPU once (deterministic)
  function buildKelpAttributes(rng) {
    const n = KELP_INSTANCES;
    const aPos = new Float32Array(n * 3);
    const aRot = new Float32Array(n);
    const aScale = new Float32Array(n);
    const aSeed = new Float32Array(n);
    const aHeight = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      // distribute on reef floor (y = 0), radius ~ 40
      const a = rng() * Math.PI * 2;
      const r = 8 + 34 * Math.pow(rng(), 0.9);
      aPos[i * 3] = Math.cos(a) * r;
      aPos[i * 3 + 1] = 0;
      aPos[i * 3 + 2] = Math.sin(a) * r;
      aRot[i] = rng() * Math.PI * 2;
      aHeight[i] = 2.8 + rng() * 3.4;
      aScale[i] = 0.55 + rng() * 0.65;
      aSeed[i] = rng() * 100;
    }
    return { aPos, aRot, aScale, aSeed, aHeight, n };
  }

  function buildFishAttributes(rng) {
    const n = FISH_INSTANCES;
    const aPos = new Float32Array(n * 3);
    const aInfo = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) {
      const a = rng() * Math.PI * 2;
      const r = Math.pow(rng(), 0.6) * FISHERY_HINT * 0.5;
      const y = 5 + rng() * 10;
      aPos[i * 3] = Math.cos(a) * r;
      aPos[i * 3 + 1] = y;
      aPos[i * 3 + 2] = Math.sin(a) * r;
      aInfo[i * 4] = 0.5 + rng() * 0.9;    // speed
      aInfo[i * 4 + 1] = rng() * Math.PI * 2; // phase
      aInfo[i * 4 + 2] = rng();            // hue
      aInfo[i * 4 + 3] = 0.30 + rng() * 0.28; // size
    }
    return { aPos, aInfo, n };
  }

  async function init(ctx) {
    ctxRef = ctx;
    const bg = makeWaterColumn({ surface: PALETTE.surfaceLight, abyss: PALETTE.abyss, abyssMid: PALETTE.abyssMid, caustics: 1 });
    scene.add(bg);
    ctx.resources.add(bg.geometry, "reef bg geometry");
    ctx.resources.add(bg.material, "reef bg material");
    state.bg = bg;

    // sand seabed with anisotropic ripples
    if (ctx.textures?.sand) {
      const ground = makeGroundPlane(ctx.textures.sand, { radius: 85, segments: 64, repeat: 9, displacement: 0.7, seed: 11, ripple: true, caustics: 1 });
      ground.position.y = -2.5;
      scene.add(ground);
      ctx.resources.add(ground.geometry, "reef ground geometry");
      ctx.resources.add(ground.material, "reef ground material");
      state.ground = ground;
    }

    // kelp
    const kelpGeoBase = buildKelpGeometry(12);
    const { aPos, aRot, aScale, aSeed, aHeight, n: kelpN } = buildKelpAttributes(ctx.rng);
    const geo = new THREE.InstancedBufferGeometry();
    geo.index = kelpGeoBase.getIndex();
    geo.setAttribute("position", kelpGeoBase.getAttribute("position"));
    geo.setAttribute("uv", kelpGeoBase.getAttribute("uv"));
    geo.setAttribute("normal", kelpGeoBase.getAttribute("normal"));
    geo.setAttribute("aPos", new THREE.InstancedBufferAttribute(aPos, 3));
    geo.setAttribute("aRot", new THREE.InstancedBufferAttribute(aRot, 1));
    geo.setAttribute("aScale", new THREE.InstancedBufferAttribute(aScale, 1));
    geo.setAttribute("aSeed", new THREE.InstancedBufferAttribute(aSeed, 1));
    geo.setAttribute("aHeight", new THREE.InstancedBufferAttribute(aHeight, 1));
    geo.instanceCount = kelpN;
    const kelpMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 }, uBands: { value: new THREE.Vector3(0.5, 0.5, 0.5) },
        uAbyss: { value: new THREE.Color(PALETTE.abyss) },
      },
      vertexShader: kelpVert, fragmentShader: kelpFrag, side: THREE.DoubleSide,
    });
    ctx.resources.add(geo, "reef kelp geometry");
    ctx.resources.add(kelpMat, "reef kelp material");
    state.kelp = new THREE.Mesh(geo, kelpMat);
    state.kelp.frustumCulled = false;
    state.kelp.renderOrder = 3;
    scene.add(state.kelp);
    state.kelpMat = kelpMat;

    // fish school
    const fishGeoBase = buildFishGeometry({ rings: 24, segments: 12 }, ctx.rng);
    const { aPos: fPos, aInfo, n: fishN } = buildFishAttributes(ctx.rng);
    const fishGeo = new THREE.InstancedBufferGeometry();
    fishGeo.index = fishGeoBase.getIndex();
    fishGeo.setAttribute("position", fishGeoBase.getAttribute("position"));
    fishGeo.setAttribute("normal", fishGeoBase.getAttribute("normal"));
    fishGeo.setAttribute("uv", fishGeoBase.getAttribute("uv"));
    fishGeo.setAttribute("aPos", new THREE.InstancedBufferAttribute(fPos, 3));
    fishGeo.setAttribute("aInfo", new THREE.InstancedBufferAttribute(aInfo, 4));
    fishGeo.setAttribute("aSeed", new THREE.InstancedBufferAttribute(new Float32Array(fishN).fill(0), 1));
    fishGeo.instanceCount = fishN;
    const fishMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 }, uHeading: { value: 0 }, uBands: { value: new THREE.Vector3(0.5, 0.5, 0.5) },
        uMagenta: { value: new THREE.Color(PALETTE.magenta) },
      },
      vertexShader: fishVert, fragmentShader: fishFrag, side: THREE.DoubleSide,
    });
    ctx.resources.add(fishGeo, "reef fish geometry");
    ctx.resources.add(fishMat, "reef fish material");
    state.fish = new THREE.Mesh(fishGeo, fishMat);
    state.fish.frustumCulled = false;
    state.fish.renderOrder = 4;
    scene.add(state.fish);
    state.fishMat = fishMat;

    // coral rocks with Gray-Scott texture
    const gs = new GrayScottGPU(ctx.renderer, 256, 800, ctx.onProgress ?? null);
    gs.init();
    state.grayScott = gs;
    // run to completion; several iterations per frame keep the load loop responsive
    while (!gs.done) {
      for (let i = 0; i < 8 && !gs.done; i++) gs.step();
      // setTimeout (not rAF): headless virtual-time verification does not fire
      // requestAnimationFrame; both yield the event loop.
      await new Promise((r) => setTimeout(r, 0));
    }
    const coralTex = gs.finalTexture();
    ctx.resources.add(coralTex, "reef coral texture");
    const coralGeoBase = new THREE.IcosahedronGeometry(1.15, 3);
    const rockN = ROCK_INSTANCES;
    const aRockSeed = new Float32Array(rockN * 3);
    const aRockScale = new Float32Array(rockN);
    const aRockRot = new Float32Array(rockN);
    for (let i = 0; i < rockN; i++) {
      const a = ctx.rng() * Math.PI * 2;
      const r = 10 + 30 * Math.pow(ctx.rng(), 0.9);
      aRockSeed[i * 3] = ctx.rng() * 100;
      aRockSeed[i * 3 + 1] = Math.cos(a) * r;
      aRockSeed[i * 3 + 2] = Math.sin(a) * r;
      aRockScale[i] = 1.6 + ctx.rng() * 2.8;
      aRockRot[i] = ctx.rng() * Math.PI * 2;
    }
    const rockGeo = new THREE.InstancedBufferGeometry();
    rockGeo.index = coralGeoBase.getIndex();
    rockGeo.setAttribute("position", coralGeoBase.getAttribute("position"));
    rockGeo.setAttribute("normal", coralGeoBase.getAttribute("normal"));
    rockGeo.setAttribute("uv", coralGeoBase.getAttribute("uv"));
    rockGeo.setAttribute("aSeed", new THREE.InstancedBufferAttribute(aRockSeed, 3));
    rockGeo.setAttribute("aScale", new THREE.InstancedBufferAttribute(aRockScale, 1));
    rockGeo.setAttribute("aRot", new THREE.InstancedBufferAttribute(aRockRot, 1));
    rockGeo.instanceCount = rockN;
    const coralMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 }, uBands: { value: new THREE.Vector3(0.5, 0.5, 0.5) }, uMap: { value: coralTex },
      },
      vertexShader: coralVert, fragmentShader: coralFrag,
    });
    ctx.resources.add(rockGeo, "reef coral geometry");
    ctx.resources.add(coralMat, "reef coral material");
    state.coral = new THREE.Mesh(rockGeo, coralMat);
    state.coral.frustumCulled = false;
    state.coral.renderOrder = 2;
    scene.add(state.coral);
    state.coralMat = coralMat;
    state.grayScott.dispose();
    return state;
  }

  function update(frame) {
    const t = frame.time;
    const cp = frame.cameraDepth ?? 0;
    state.bg.material.uniforms.uTime.value = t;
    state.bg.material.uniforms.uKick.value = frame.features.kick;
    state.bg.material.uniforms.uDepth.value = cp;
    state.bg.material.uniforms.uBands.value.set(frame.features.low, frame.features.mid, frame.features.high);
    if (state.ground) {
      state.ground.material.uniforms.uTime.value = t;
      state.ground.material.uniforms.uBands.value.set(frame.features.low, frame.features.mid, frame.features.high);
    }

    if (state.kelpMat) {
      state.kelpMat.uniforms.uTime.value = t;
      state.kelpMat.uniforms.uBands.value.set(frame.features.low, frame.features.mid, frame.features.high);
    }
    // school centroid: leads the camera down the reef
    const cam = ctxRef?.camera?.position;
    state.centroidTarget.set(
      (cam ? cam.x * 0.6 : 0) + Math.sin(frame.actProgress * 2.2) * 6,
      6.5 + Math.sin(frame.actProgress * 3.0) * 1.2,
      (cam ? cam.z * 0.5 : 16) - 18
    );
    state.centroid.lerp(state.centroidTarget, 0.02);
    if (state.fish) {
      state.fish.position.copy(state.centroid);
      state.fishMat.uniforms.uTime.value = t;
      state.fishMat.uniforms.uHeading.value = frame.actProgress * 2.35;
      state.fishMat.uniforms.uBands.value.set(frame.features.low, frame.features.mid, frame.features.high);
    }
    if (state.coralMat) {
      state.coralMat.uniforms.uTime.value = t;
      state.coralMat.uniforms.uBands.value.set(frame.features.low, frame.features.mid, frame.features.high);
    }
  }

  function render(renderer, target) {
    renderer.setRenderTarget(target ?? null);
    renderer.render(scene, ctxRef.camera);
  }

  function resize(w, h) {
    // texture-size-dependent things (none) - camera is handled by app
  }

  function dispose() {
    scene.remove(state.bg);
    if (state.kelp) scene.remove(state.kelp);
    if (state.fish) scene.remove(state.fish);
    if (state.coral) scene.remove(state.coral);
  }

  return { id: "reef", scene, async init(ctx) { ctxRef = ctx; return init(ctx); }, update, render, resize, dispose };
}
